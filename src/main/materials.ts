import { promises as fsp } from 'node:fs'
import fs from 'node:fs'
import path from 'node:path'
import type { ProjectDatabase } from './db/project-database'
import type { Material, MaterialInput, MaterialKind } from '../shared/models'

/** 素材库默认目录名：收藏模块使用应用级目录，不跟随项目移动。 */
export const MATERIAL_DIR_NAME = 'FishboneLib'
/** 上一版本的全局素材库目录名，仅用于启动时兼容迁移。 */
const LEGACY_MATERIAL_DIR_NAME = '素材库'

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.heic', '.heif', '.avif', '.bmp', '.svg'])
const VIDEO_EXTS = new Set(['.mp4', '.m4v', '.mov', '.webm', '.ogv', '.mkv'])
const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.wav', '.aac', '.ogg', '.flac'])

/** 按扩展名归类素材类型；未知类型归 other（网格里用通用文件卡）。 */
export function materialKindFromName(name: string): MaterialKind {
  const ext = path.extname(name).toLowerCase()
  if (IMAGE_EXTS.has(ext)) return 'image'
  if (VIDEO_EXTS.has(ext)) return 'video'
  if (AUDIO_EXTS.has(ext)) return 'audio'
  if (ext === '.pdf') return 'pdf'
  return 'other'
}

/** 返回素材库根目录；有配置时使用配置路径，否则使用 userData/FishboneLib。 */
export function materialLibraryRoot(userDataDir: string, configuredPath?: string): string {
  const configured = typeof configuredPath === 'string' ? configuredPath.trim() : ''
  return configured ? path.resolve(configured) : path.join(userDataDir, MATERIAL_DIR_NAME)
}

/** 将设置页选择的父目录转换为素材库实际目录，避免出现 FishboneLib/FishboneLib。 */
export function materialLibraryDestination(selectedBase: string): string {
  const raw = String(selectedBase ?? '').trim()
  if (!raw) throw new Error('请选择素材库迁移位置')
  const base = path.resolve(raw)
  return path.basename(base).toLowerCase() === MATERIAL_DIR_NAME.toLowerCase()
    ? base
    : path.join(base, MATERIAL_DIR_NAME)
}

/** 把相对路径安全拼到素材库根目录，阻止历史脏数据逃出素材库。 */
function safeMaterialPath(root: string, relPath: string): string | null {
  const resolvedRoot = path.resolve(root)
  const target = path.resolve(root, relPath)
  /* 防拼接逃逸：relPath 必须还在素材库内。 */
  return target.startsWith(`${resolvedRoot}${path.sep}`) ? target : null
}

/** 判断文件或目录是否位于指定根目录内（不含根目录本身）。 */
function isPathInside(target: string, root: string): boolean {
  const resolvedTarget = path.resolve(target)
  const resolvedRoot = path.resolve(root)
  return resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)
}

/** 判断两个路径是否指向同一目录，Windows 下忽略大小写。 */
function isSamePath(left: string, right: string): boolean {
  const a = path.resolve(left)
  const b = path.resolve(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

/** 返回历史项目素材库根目录候选；迁移失败时继续支持读取旧收藏。 */
function legacyMaterialRoots(database: ProjectDatabase, material: Material): string[] {
  if (!material.projectId) return []
  const project = database.getProject(material.projectId)
  if (!project?.directory) return []
  return [MATERIAL_DIR_NAME, LEGACY_MATERIAL_DIR_NAME].map((name) => path.join(project.directory!, name))
}

/** 返回历史项目素材的候选路径；迁移失败时继续支持读取旧收藏。 */
function legacyMaterialPaths(database: ProjectDatabase, material: Material): string[] {
  return legacyMaterialRoots(database, material)
    .map((root) => safeMaterialPath(root, material.relPath))
    .filter((value): value is string => Boolean(value))
}

/** 素材文件候选路径；未迁移的旧记录和旧全局目录都继续支持读取。 */
export function materialAbsPath(database: ProjectDatabase, userDataDir: string, material: Material, configuredPath?: string): string | null {
  const roots = [
    ...legacyMaterialPaths(database, material),
    materialLibraryRoot(userDataDir, configuredPath),
    materialLibraryRoot(userDataDir),
    path.join(userDataDir, LEGACY_MATERIAL_DIR_NAME),
  ]
  const seen = new Set<string>()
  for (const root of roots) {
    const candidate = safeMaterialPath(root, material.relPath)
    if (candidate && !seen.has(candidate) && fs.existsSync(candidate)) return candidate
    if (candidate) seen.add(candidate)
  }
  return null
}

/** fishbone-media 协议可用的 URL：HEIC 由协议内部转 JPEG，其余直读。 */
export function materialMediaUrl(database: ProjectDatabase, userDataDir: string, material: Material, configuredPath?: string): string | null {
  const abs = materialAbsPath(database, userDataDir, material, configuredPath)
  return abs ? `fishbone-media://media?path=${encodeURIComponent(abs)}` : null
}

/**
 * 展开素材导入路径：文件直接保留，目录递归收集其中的文件，并记录每个文件相对于拖入根的目录段
 * （拖入的目录本身算第一层，与用户在 Finder 看到的名字一致），供导入时按原目录结构建立逻辑文件夹树。
 * @param filePaths 用户选择或拖入的文件、目录路径
 * @returns 可导入文件列表（含相对目录段），以及无法读取或不支持的路径说明
 */
export async function expandMaterialImportPaths(filePaths: string[]): Promise<{
  files: Array<{ path: string; dir: string[] }>
  skipped: Array<{ name: string; reason: string }>
}> {
  const files: Array<{ path: string; dir: string[] }> = []
  const skipped: Array<{ name: string; reason: string }> = []
  /* 素材导入不读取工程元数据、依赖和应用回收站，避免把项目内容误当成素材。 */
  const skipNames = new Set(['.git', 'node_modules', '.trash', '.obsidian', '.DS_Store'])

  /** 递归读取一个文件或目录，并把异常保留在导入结果中。 */
  const visit = async (candidate: string, dir: string[], isRoot: boolean): Promise<void> => {
    try {
      const stat = await fsp.lstat(candidate)
      if (stat.isFile()) {
        files.push({ path: candidate, dir })
        return
      }
      if (!stat.isDirectory()) {
        skipped.push({ name: path.basename(candidate), reason: '不是文件或目录' })
        return
      }

      const entries = await fsp.readdir(candidate, { withFileTypes: true })
      /* 根目录自身作为第一层目录段；其子目录再逐层追加 */
      const nextDir = isRoot ? [...dir, path.basename(candidate)] : dir
      for (const entry of entries) {
        if (entry.name.startsWith('.') || skipNames.has(entry.name) || entry.isSymbolicLink()) continue
        /* 只有子目录才把名字追加为新的目录段；文件直接归属当前目录 */
        await visit(path.join(candidate, entry.name), entry.isDirectory() ? [...nextDir, entry.name] : nextDir, false)
      }
    } catch (error) {
      skipped.push({ name: path.basename(candidate), reason: (error as Error).message })
    }
  }

  for (const filePath of filePaths) await visit(filePath, [], true)
  return { files, skipped }
}

/**
 * 同步素材库磁盘内容到数据库。
 *
 * 素材库的真实目录是用户可见的来源之一：外部程序/Finder 直接放进 Asset/Collect 的文件，
 * 进入收藏页时也应出现在列表里。已有数据库记录保持原有逻辑分组不改，只补登记缺失文件；
 * 磁盘目录会映射成同名的逻辑文件夹树，隐藏目录、回收站和符号链接跳过。
 */
export async function syncMaterialLibrary(
  database: ProjectDatabase,
  userDataDir: string,
  configuredPath?: string,
): Promise<{ added: Material[]; folders: number }> {
  const root = materialLibraryRoot(userDataDir, configuredPath)
  await fsp.mkdir(root, { recursive: true })
  const existing = new Set(database.listMaterials().map((item) => item.relPath))
  const knownFolders = database.listMaterialFolders()
  const folderIds = new Map(knownFolders.map((folder) => [`${folder.parentId ?? ''}\0${folder.name}`, folder.id]))
  const skipNames = new Set(['.trash', '.obsidian', '.git', 'node_modules', '.DS_Store'])
  let foldersAdded = 0
  const folderIdFor = (name: string, parentId: string | null): string => {
    const key = `${parentId ?? ''}\0${name}`
    const cached = folderIds.get(key)
    if (cached) return cached
    const created = database.createMaterialFolder(name, parentId)
    folderIds.set(key, created.id)
    foldersAdded += 1
    return created.id
  }
  const added: Material[] = []

  const visit = async (directory: string, parentId: string | null, relativeParts: string[]): Promise<void> => {
    let entries
    try {
      entries = await fsp.readdir(directory, { withFileTypes: true })
    } catch (error) {
      console.warn('[materials] 扫描素材库目录失败:', directory, (error as Error).message)
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || skipNames.has(entry.name) || entry.isSymbolicLink()) continue
      const absolute = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        const childId = folderIdFor(entry.name, parentId)
        await visit(absolute, childId, [...relativeParts, entry.name])
        continue
      }
      if (!entry.isFile()) continue
      const relPath = [...relativeParts, entry.name].join('/')
      if (existing.has(relPath)) continue
      try {
        const stat = await fsp.stat(absolute)
        const material = database.createMaterial({
          folderId: parentId,
          relPath,
          name: entry.name,
          kind: materialKindFromName(entry.name),
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          source: 'manual',
        })
        existing.add(relPath)
        added.push(material)
      } catch (error) {
        console.warn('[materials] 登记磁盘素材失败:', absolute, (error as Error).message)
      }
    }
  }

  await visit(root, null, [])
  if (added.length > 0 || foldersAdded > 0) console.log(`[materials] 素材库同步：新增 ${added.length} 个文件，${foldersAdded} 个文件夹`)
  return { added, folders: foldersAdded }
}

/**
 * 导入文件到配置的素材库，重名自动追加序号，再登记元数据。
 * @param options.folderId 这些文件归属的逻辑文件夹（与 preserveTree 互斥：保留目录树时由拖入根决定）
 * @param options.preserveTree 为 true 时按每个文件的相对目录段建逻辑文件夹树：
 *   拖入根目录 → 顶级文件夹（挂在 parentId 下），子目录 → 子文件夹；同一父级下同名文件夹复用，重复拖入幂等。
 */
export async function importMaterialFiles(
  database: ProjectDatabase,
  userDataDir: string,
  files: Array<{ path: string; dir: string[] }>,
  options: { tags?: string[]; source?: 'manual' | 'agent'; folderId?: string | null; libraryPath?: string; preserveTree?: boolean } = {},
): Promise<{ added: Material[]; skipped: Array<{ name: string; reason: string }> }> {
  const root = materialLibraryRoot(userDataDir, options.libraryPath)
  await fsp.mkdir(root, { recursive: true })

  const added: Material[] = []
  const skipped: Array<{ name: string; reason: string }> = []
  /** 目录段 → 文件夹 id 缓存：同一批导入里同路径目录只建一次 */
  const folderByDir = new Map<string, string>()
  /** 现有文件夹快照（只查一次，新建的追加进去），用于同父级下同名复用 */
  const knownFolders = database.listMaterialFolders()
  /** 按 dir 段逐层找/建逻辑文件夹（同父级下同名则复用） */
  const folderIdFor = (dir: string[]): string | null => {
    if (!options.preserveTree || dir.length === 0) return options.folderId ?? null
    const key = dir.join('/')
    const cached = folderByDir.get(key)
    if (cached) return cached
    const parent = folderIdFor(dir.slice(0, -1))
    const name = dir[dir.length - 1]
    const existing = knownFolders.find((f) => f.name === name && (f.parentId ?? null) === (parent ?? null))
    let id: string
    if (existing) {
      id = existing.id
    } else {
      id = database.createMaterialFolder(name, parent).id
      knownFolders.push({ id, name, parentId: parent ?? null, createdAt: '', count: 0, coverMediaId: null })
    }
    folderByDir.set(key, id)
    return id
  }
  for (const file of files) {
    const filePath = file.path
    try {
      const stat = await fsp.stat(filePath)
      if (!stat.isFile()) { skipped.push({ name: path.basename(filePath), reason: '不是文件' }); continue }
      const name = path.basename(filePath)
      const ext = path.extname(name)
      const stem = ext ? name.slice(0, -ext.length) : name
      const folderId = folderIdFor(file.dir)

      /* 重名自动追加序号：a.png → a-2.png → a-3.png。 */
      let relPath = name
      for (let n = 2; fs.existsSync(path.join(root, relPath)); n += 1) {
        relPath = `${stem}-${n}${ext}`
      }
      const target = path.join(root, relPath)
      await fsp.copyFile(filePath, target)

      const input: MaterialInput = {
        folderId,
        relPath,
        name,
        kind: materialKindFromName(name),
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        tags: options.tags ?? [],
        source: options.source ?? 'manual',
      }
      added.push(database.createMaterial(input))
    } catch (error) {
      skipped.push({ name: path.basename(filePath), reason: (error as Error).message })
    }
  }
  return { added, skipped }
}

/** 删除素材记录：文件移入素材库/.trash（可手动恢复），不直接销毁。 */
export async function trashMaterialFile(database: ProjectDatabase, userDataDir: string, material: Material, configuredPath?: string): Promise<void> {
  const abs = materialAbsPath(database, userDataDir, material, configuredPath)
  const roots = [
    ...legacyMaterialRoots(database, material),
    materialLibraryRoot(userDataDir, configuredPath),
    materialLibraryRoot(userDataDir),
    path.join(userDataDir, LEGACY_MATERIAL_DIR_NAME),
  ]
  const root = roots.find((candidate) => abs && isPathInside(abs, candidate)) ?? materialLibraryRoot(userDataDir, configuredPath)
  database.deleteMaterial(material.id)
  if (!abs) return
  try {
    await fsp.stat(abs)
  } catch { return /* 文件本来就不在，记录删掉即可。 */ }
  const trashDir = path.join(root, '.trash')
  await fsp.mkdir(trashDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  let movedTo = path.join(trashDir, `${stamp}-${material.name}`)
  let n = 2
  while (fs.existsSync(movedTo)) { movedTo = path.join(trashDir, `${stamp}-${n}-${material.name}`); n += 1 }
  await fsp.rename(abs, movedTo)
}

/** 生成不与数据库记录或磁盘文件冲突的全局文件名。 */
function uniqueMaterialName(root: string, name: string, occupied: Set<string>): string {
  const ext = path.extname(name)
  const stem = ext ? name.slice(0, -ext.length) : name
  let candidate = name
  for (let n = 2; occupied.has(candidate) || fs.existsSync(path.join(root, candidate)); n += 1) {
    candidate = `${stem}-${n}${ext}`
  }
  return candidate
}

/** 跨磁盘移动素材；rename 失败时回退为复制后删除，避免迁移因卷不同中断。 */
async function moveMaterialFile(source: string, target: string): Promise<void> {
  await fsp.mkdir(path.dirname(target), { recursive: true })
  try {
    await fsp.rename(source, target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
    await fsp.copyFile(source, target)
    try {
      await fsp.unlink(source)
    } catch (unlinkError) {
      await fsp.unlink(target).catch(() => undefined)
      throw unlinkError
    }
  }
}

/**
 * 将一个目录下未被记录占用的文件递归合并到目标素材库，保留 .trash。
 * @param moves 追加本次成功搬运的源路径和目标路径，供失败时反向恢复。
 * @returns 实际搬运的文件数量。
 */
async function mergeLibraryContents(source: string, target: string, occupied: Set<string>, moves: Array<{ source: string; target: string }>): Promise<number> {
  if (!fs.existsSync(source) || isSamePath(source, target)) return 0
  let moved = 0
  const entries = await fsp.readdir(source, { withFileTypes: true })
  for (const entry of entries) {
    const sourcePath = path.join(source, entry.name)
    const targetPath = path.join(target, entry.name)
    if (entry.isDirectory()) {
      await fsp.mkdir(targetPath, { recursive: true })
      moved += await mergeLibraryContents(sourcePath, targetPath, new Set(), moves)
      await fsp.rmdir(sourcePath).catch(() => undefined)
      continue
    }
    const relName = uniqueMaterialName(target, entry.name, occupied)
    const destination = path.join(target, relName)
    await moveMaterialFile(sourcePath, destination)
    moves.push({ source: sourcePath, target: destination })
    occupied.add(relName)
    moved += 1
  }
  await fsp.rmdir(source).catch(() => undefined)
  return moved
}

/**
 * 反向恢复本次已搬运的文件；按后进先出避免目录层级互相覆盖。
 * @param moves 已成功搬运的文件路径记录。
 * @returns 所有可回滚文件恢复完成时结束；源路径冲突时抛错。
 */
async function rollbackMaterialMoves(moves: Array<{ source: string; target: string }>): Promise<void> {
  for (const move of [...moves].reverse()) {
    if (!fs.existsSync(move.target)) continue
    if (fs.existsSync(move.source)) throw new Error(`无法回滚素材文件：源文件已存在 ${move.source}`)
    await moveMaterialFile(move.target, move.source)
  }
}

/**
 * 将历史项目目录、旧全局目录和当前自定义目录幂等迁移到目标素材库。
 * 返回实际移动的文件数；文件搬运失败时自动回滚，数据库改写只在所有文件搬运完成后一次性提交。
 */
export async function migrateMaterialsToGlobal(
  database: ProjectDatabase,
  userDataDir: string,
  configuredPath?: string,
  additionalSourceRoots: string[] = [],
): Promise<{ root: string; moved: number }> {
  const rows = database.listMaterials()
  const root = materialLibraryRoot(userDataDir, configuredPath)
  await fsp.mkdir(root, { recursive: true })
  const occupied = new Set(rows.filter((item) => !item.projectId).map((item) => item.relPath))
  const globalOwners = new Map(rows.filter((item) => !item.projectId).map((item) => [item.relPath, item.id]))
  const sourceRoots = [
    root,
    materialLibraryRoot(userDataDir),
    path.join(userDataDir, LEGACY_MATERIAL_DIR_NAME),
    ...additionalSourceRoots,
  ].map((candidate) => path.resolve(candidate))
  const uniqueRoots = [...new Set(sourceRoots)]
  if (uniqueRoots.some((source) => !isSamePath(source, root) && isPathInside(root, source))) {
    throw new Error('素材库目标位置不能位于当前素材库或历史素材库内部')
  }

  let migrated = 0
  const moves: Array<{ source: string; target: string }> = []
  try {
    const updates: Array<{ id: string; relPath: string }> = []
    for (const material of rows) {
      const candidatePaths = [
        ...legacyMaterialPaths(database, material),
        ...uniqueRoots.map((source) => safeMaterialPath(source, material.relPath)).filter((value): value is string => Boolean(value)),
      ]
      const oldPath = candidatePaths.find((candidate) => fs.existsSync(candidate)) ?? null
      const preferredName = path.basename(material.name || path.basename(material.relPath))
      const existingTarget = safeMaterialPath(root, material.relPath)
      const owner = globalOwners.get(material.relPath)
      const ownedByAnother = owner !== undefined && owner !== material.id
      /* 当前全局记录占用的是自己的原相对路径，迁移到空目录时应保留该路径。 */
      if (owner === material.id) occupied.delete(material.relPath)
      const canKeepPath = Boolean(existingTarget && fs.existsSync(existingTarget) && (!oldPath || isSamePath(oldPath, existingTarget)) && !ownedByAnother)
      const relPath = canKeepPath ? material.relPath : uniqueMaterialName(root, preferredName, occupied)
      const target = path.join(root, relPath)
      if (oldPath && !isSamePath(oldPath, target)) {
        await moveMaterialFile(oldPath, target)
        moves.push({ source: oldPath, target })
        migrated += 1
      }
      updates.push({ id: material.id, relPath })
      occupied.add(relPath)
      globalOwners.set(relPath, material.id)
    }

    for (const source of uniqueRoots) {
      migrated += await mergeLibraryContents(source, root, occupied, moves)
    }
    database.migrateMaterialsToGlobal(updates)
    if (migrated > 0) console.log(`[materials] 全局迁移完成：${migrated} 个文件`)
    return { root, moved: migrated }
  } catch (error) {
    try {
      await rollbackMaterialMoves(moves)
    } catch (rollbackError) {
      throw new Error(`${(error as Error).message}；迁移回滚失败：${(rollbackError as Error).message}`)
    }
    throw error
  }
}
