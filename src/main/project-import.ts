/**
 * 拖入文件夹识别为项目：读目录前两层 + 校验 .fishbone/project.json，交给 shared/project-detect 推断。
 * 导入时不复制、不移动，只登记路径；manifest 有效时沿用原 id（换机恢复）。
 */
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { detectProjectFolder, type DetectedProjectFolder, type ProjectFolderEntry, type ProjectManifestLite } from '../shared/project-detect'
import type { Project, ProjectType } from '../shared/models'

/** 只列前两层：识别只需要顶层特征和一层子目录（知识库 / xcodeproj / electron） */
const MAX_ENTRIES = 400

export interface InspectFolderResult {
  ok: true
  directory: string
  detected: DetectedProjectFolder
  /** 该目录已被现有项目登记 */
  alreadyRegistered: { id: string; name: string } | null
  /** manifest 里的 id 在数据库里已存在（可能目录被复制过） */
  idTaken: { id: string; name: string } | null
}

export interface InspectFolderError {
  ok: false
  error: string
}

export async function inspectProjectFolder(
  directory: string,
  database: { findProjectByDirectory(directory: string): Project | null; getProject(id: string): Project | null },
): Promise<InspectFolderResult | InspectFolderError> {
  let stat
  try {
    stat = await fsp.stat(directory)
  } catch (error) {
    return { ok: false, error: `无法访问该文件夹：${(error as Error).message}` }
  }
  if (!stat.isDirectory()) return { ok: false, error: '拖入的不是文件夹' }

  const entries = await listEntries(directory)
  const manifestRaw = await readManifest(directory)

  const detected = detectProjectFolder(directory, entries, manifestRaw)
  const already = database.findProjectByDirectory(directory)
  let idTaken: InspectFolderResult['idTaken'] = null
  if (detected.manifest?.valid) {
    const clash = database.getProject(detected.manifest.id)
    if (clash && clash.directory !== directory) idTaken = { id: clash.id, name: clash.name }
  }
  return {
    ok: true,
    directory,
    detected,
    alreadyRegistered: already ? { id: already.id, name: already.name } : null,
    idTaken,
  }
}

export interface ImportFolderInput {
  directory: string
  /** 用户在确认弹窗里可以改名；空则用 manifest 名或文件夹名 */
  name?: string
  category?: string
  /** 覆盖推断出的支持设备 */
  types?: ProjectType[]
  /** 是否绑定 detected.vault 为知识库 */
  bindVault?: boolean
}

export interface ImportFolderResult {
  project: Project
  /** true = 新建了 .fishbone/project.json；false = 沿用了已有 manifest */
  manifestWritten: boolean
  vaultBound: boolean
}

/**
 * 导入：manifest 有效且 id 未被占用 → 用原 id 恢复；否则新建。
 * 返回值里的 project 已落库，调用方负责渲染层同步。
 */
export async function importProjectFolder(
  input: ImportFolderInput,
  database: {
    importProject(input: { id?: string; name: string; directory: string; types?: ProjectType[]; category?: string }): Project
    findProjectByDirectory(directory: string): Project | null
    getProject(id: string): Project | null
    setVaultRoot(projectId: string, rootPath: string | null): void
  },
  vault: { bind(projectId: string, rootPath: string): Promise<unknown> },
  writeManifest: (directory: string, manifest: { id: string; name: string; types?: ProjectType[] }) => Promise<unknown>,
): Promise<{ ok: true; result: ImportFolderResult } | { ok: false; error: string }> {
  const inspected = await inspectProjectFolder(input.directory, database)
  if (!inspected.ok) return inspected
  if (inspected.alreadyRegistered) return { ok: false, error: `该文件夹已是项目「${inspected.alreadyRegistered.name}」` }

  const manifest = inspected.detected.manifest
  const reuseId = manifest?.valid && !inspected.idTaken ? manifest.id : undefined
  const name = (input.name ?? '').trim() || manifest?.name || inspected.detected.folderName
  const types = input.types && input.types.length ? input.types : inspected.detected.types

  let project: Project
  try {
    project = database.importProject({ id: reuseId, name, directory: input.directory, types, category: input.category })
  } catch (error) {
    return { ok: false, error: (error as Error).message }
  }

  let manifestWritten = false
  if (!manifest?.valid) {
    await writeManifest(input.directory, { id: project.id, name: project.name, types: project.types })
    manifestWritten = true
  }

  let vaultBound = false
  if (input.bindVault && inspected.detected.vault) {
    const root = inspected.detected.vault === '.' ? input.directory : path.join(input.directory, inspected.detected.vault)
    try {
      await vault.bind(project.id, root)
      vaultBound = true
    } catch {
      /* 绑定失败不阻断导入：用户可以稍后在知识库页手动绑 */
    }
  }

  return { ok: true, result: { project: database.getProject(project.id) ?? project, manifestWritten, vaultBound } }
}

async function listEntries(directory: string): Promise<ProjectFolderEntry[]> {
  const out: ProjectFolderEntry[] = []
  const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
    if (out.length >= MAX_ENTRIES) return
    let items
    try {
      items = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const item of items) {
      if (out.length >= MAX_ENTRIES) return
      if (item.name === '.DS_Store' || item.name === 'node_modules' || item.name === '.git') continue
      const relative = `${prefix}${item.name}`
      if (item.isDirectory()) {
        out.push({ path: `${relative}/`, isDirectory: true })
        if (depth < 1) await walk(path.join(dir, item.name), `${relative}/`, depth + 1)
      } else {
        out.push({ path: relative, isDirectory: false })
      }
    }
  }
  await walk(directory, '', 0)
  return out
}

async function readManifest(directory: string): Promise<ProjectManifestLite | null | 'invalid'> {
  const file = path.join(directory, '.fishbone', 'project.json')
  let raw: string
  try {
    raw = await fsp.readFile(file, 'utf8')
  } catch {
    return null
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as ProjectManifestLite) : 'invalid'
  } catch {
    return 'invalid'
  }
}
