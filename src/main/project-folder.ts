import { constants as fsConstants, promises as fsp, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Project } from '../shared/models'
import type { ProjectDatabase, ProjectInput } from './db/project-database'
import type { VaultPermissionService } from './vault/vault-permissions'

const samePath = (left: string, right: string): boolean => {
  const a = path.resolve(left)
  const b = path.resolve(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

/** child 是否在 parent 内（不含相等） */
const isInside = (child: string, parent: string): boolean => {
  const from = process.platform === 'win32' ? path.resolve(parent).toLowerCase() : path.resolve(parent)
  const to = process.platform === 'win32' ? path.resolve(child).toLowerCase() : path.resolve(child)
  const relative = path.relative(from, to)
  return Boolean(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

const folderName = (name: string): string => {
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim()
  const normalized = process.platform === 'win32' ? safe.replace(/[. ]+$/, '') : safe
  return !normalized || normalized === '.' || normalized === '..' ? '未命名项目' : normalized
}

export async function ensureProjectFolder(
  base: string,
  projectName: string,
  authorization?: {
    choose: (defaultPath?: string) => Promise<string | null>
    firstUse: boolean
  },
): Promise<{ path: string; created: boolean; selectedBase?: string } | { canceled: true }> {
  const safe = folderName(projectName)
  const create = async (root: string) => {
    const target = path.basename(root) === safe ? root : path.join(root, safe)
    const created = !!(await fsp.mkdir(target, { recursive: true }))
    if (authorization && !created) await fsp.access(target, fsConstants.W_OK)
    return { path: target, created }
  }

  if (!authorization?.firstUse) {
    try {
      return await create(base)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (!authorization || (code !== 'EPERM' && code !== 'EACCES')) throw error
    }
  }

  const selectedBase = await authorization.choose(authorization.firstUse ? undefined : base)
  if (!selectedBase) return { canceled: true }
  return { ...await create(selectedBase), selectedBase }
}

export function projectManifestContents(manifest: Record<string, unknown>): string {
  const payload = { app: 'FishBone', schemaVersion: 1, ...manifest, updatedAt: new Date().toISOString() }
  return JSON.stringify(payload, null, 2)
}

/** 默认建档会新建子目录，复用已有目录须由调用方明确指定。 */
export async function createProjectInDefaultFolder(
  database: ProjectDatabase,
  base: string,
  input: ProjectInput & { name: string },
): Promise<Project> {
  const directory = path.join(base, folderName(input.name))
  await fsp.mkdir(base, { recursive: true })
  try {
    await fsp.mkdir(directory)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error('默认存储目录下已存在同名文件夹，请更换项目名称或明确指定项目目录')
    }
    throw error
  }

  const manifestFolder = path.join(directory, '.fishbone')
  const manifestFile = path.join(manifestFolder, 'project.json')
  let project: Project | undefined
  try {
    await fsp.mkdir(manifestFolder)
    return database.withTaskWrite(() => {
      project = database.createProject({ ...input, directory }, { seedSampleData: false })
      const contents = projectManifestContents({ id: project.id, name: project.name, types: project.types })
      writeFileSync(manifestFile, contents, { encoding: 'utf8', flag: 'wx' })
      return project
    })
  } catch (error) {
    // SQLite 回滚项目记录。内存存储没有事务，在这里撤销刚创建的记录。
    if (project && database.getProject(project.id)) database.deleteProject(project.id)
    if (project && (error as NodeJS.ErrnoException).code !== 'EEXIST') {
      await fsp.unlink(manifestFile).catch(() => undefined)
    }
    await fsp.rmdir(manifestFolder).catch(() => undefined)
    await fsp.rmdir(directory).catch(() => undefined)
    throw error
  }
}

/**
 * 把项目文件夹整体移动到目标父目录：目标为 <targetBase>/<项目名>。
 * 若 Vault 根在项目目录内，会一起迁移数据库里的 vaultRoot 和权限快照。
 */
export async function moveProjectFolder(
  project: Project,
  targetBase: string,
  database: ProjectDatabase,
  permissions: VaultPermissionService,
): Promise<Project> {
  const source = project.directory?.trim()
  if (!source) throw new Error('项目还没有文件夹，无法移动')
  const sourceAbs = path.resolve(source)
  const sourceStat = await fsp.stat(sourceAbs).catch(() => null)
  if (!sourceStat?.isDirectory()) throw new Error('项目目录不存在，请先修复目录')

  const base = String(targetBase ?? '').trim()
  if (!base) throw new Error('请选择目标位置')
  const baseAbs = path.resolve(base)
  const name = folderName(project.name)
  const target = path.basename(baseAbs) === name ? baseAbs : path.join(baseAbs, name)
  if (samePath(sourceAbs, target)) return project
  if (isInside(target, sourceAbs)) throw new Error('不能把项目移动到自己的子目录')

  const occupied = database.findProjectByDirectory(target, project.id)
  if (occupied) throw new Error(`目标文件夹已被项目「${occupied.name}」使用`)
  const targetStat = await fsp.stat(target).catch(() => null)
  if (targetStat) throw new Error('目标位置已存在同名文件夹，请选择其他位置')

  await fsp.mkdir(path.dirname(target), { recursive: true })
  try {
    await fsp.rename(sourceAbs, target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
    // 跨磁盘：复制完成后再删源；失败时清理半成品
    try {
      await fsp.cp(sourceAbs, target, { recursive: true, errorOnExist: true, force: false })
      await fsp.rm(sourceAbs, { recursive: true, force: true })
    } catch (copyError) {
      await fsp.rm(target, { recursive: true, force: true }).catch(() => undefined)
      throw copyError
    }
  }

  let nextVaultRoot = project.vaultRoot ?? null
  if (project.vaultRoot && samePath(project.vaultRoot, sourceAbs)) {
    nextVaultRoot = target
  } else if (project.vaultRoot && isInside(project.vaultRoot, sourceAbs)) {
    nextVaultRoot = path.join(target, path.relative(sourceAbs, project.vaultRoot))
  }

  try {
    return database.withTaskWrite(() => {
      const updated = database.updateProjectPath(project.id, target, nextVaultRoot)
      if (!updated) throw new Error('项目不存在')
      permissions.rebaseRoot(project.id, project.vaultRoot, nextVaultRoot)
      return updated
    })
  } catch (error) {
    // 数据库失败时尽量把文件系统恢复原状
    try {
      await fsp.rename(target, sourceAbs)
    } catch {
      await fsp.cp(target, sourceAbs, { recursive: true, force: true }).catch(() => undefined)
      await fsp.rm(target, { recursive: true, force: true }).catch(() => undefined)
    }
    throw error
  }
}
