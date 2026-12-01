import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Mac App Store 沙箱：用户在对话框里选过的目录，访问权只延续到本次退出；
 * 重启后要靠 security-scoped bookmark 重新申请，否则项目目录 / Vault 全部 EPERM。
 * 非 MAS 构建下这里全部是空操作，行为与原来一致。
 */
type BookmarkMap = Record<string, string>

/** 只有 MAS 包才启用；模块加载时就能确定 */
const enabled = process.mas
/** 记录已恢复的访问权，退出时统一释放 */
const stopFns: Array<() => void> = []

function storeFile(): string {
  return path.join(app.getPath('userData'), 'security-scoped-bookmarks.json')
}

function readAll(): BookmarkMap {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(storeFile(), 'utf8'))
    return parsed && typeof parsed === 'object' ? (parsed as BookmarkMap) : {}
  } catch {
    return {}
  }
}

function writeAll(map: BookmarkMap): void {
  try {
    fs.writeFileSync(storeFile(), JSON.stringify(map, null, 2), 'utf8')
  } catch (error) {
    console.error('[sandbox] 写入 bookmark 失败:', (error as Error).message)
  }
}

/** 记住用户刚选中的目录；bookmark 为 showOpenDialog({ securityScopedBookmarks: true }) 返回的 base64 */
export function rememberDirectoryBookmark(directory: string | undefined, bookmark: string | undefined): void {
  if (!enabled || !directory || !bookmark) return
  const map = readAll()
  map[directory] = bookmark
  writeAll(map)
}

/** 项目删除后不再需要它的访问权 */
export function forgetDirectoryBookmark(directory: string | undefined): void {
  if (!enabled || !directory) return
  const map = readAll()
  if (!(directory in map)) return
  delete map[directory]
  writeAll(map)
}

/** 启动时（app ready 后、开窗前）恢复所有已记录目录的访问权，持续到应用退出 */
export function restoreDirectoryBookmarks(): void {
  if (!enabled) return
  for (const [directory, bookmark] of Object.entries(readAll())) {
    try {
      // Electron 把返回类型声明成 Function，实际是停止访问的闭包
      stopFns.push(app.startAccessingSecurityScopedResource(bookmark) as unknown as () => void)
    } catch (error) {
      console.error('[sandbox] 恢复目录访问失败:', directory, (error as Error).message)
    }
  }
}
