import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Mac App Store 沙箱：用户在对话框里选过的目录，访问权只延续到本次退出；
 * 重启后要靠 security-scoped bookmark 重新申请，否则项目目录 / Vault 全部 EPERM。
 * 非 MAS 构建下这里全部是空操作，行为与原来一致。
 *
 * 启动时 restoreDirectoryBookmarks() 会先恢复一遍；之后新增目录（例如 MCP 进程运行期间
 * 桌面端刚绑定了一个知识库）由 ensureDirectoryAccess() 在真正读盘前按需恢复。
 */
type BookmarkMap = Record<string, string>

/** 只有 MAS 包才启用；模块加载时就能确定 */
const enabled = process.mas
/** 记录已恢复的访问权，退出时统一释放 */
const stopFns: Array<() => void> = []
/** 已经恢复过访问权的目录（path.resolve 归一化），避免重复 startAccessing */
const granted = new Set<string>()
/** 内存缓存：MCP 每次读写都要查一次目录授权，不能每次都读盘 */
let cache: BookmarkMap | null = null

function storeFile(): string {
  return path.join(app.getPath('userData'), 'security-scoped-bookmarks.json')
}

function readAll(): BookmarkMap {
  if (cache) return cache
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(storeFile(), 'utf8'))
    cache = parsed && typeof parsed === 'object' ? (parsed as BookmarkMap) : {}
  } catch {
    cache = {}
  }
  return cache
}

function writeAll(map: BookmarkMap): void {
  cache = map
  try {
    fs.writeFileSync(storeFile(), JSON.stringify(map, null, 2), 'utf8')
  } catch (error) {
    console.error('[sandbox] 写入 bookmark 失败:', (error as Error).message)
  }
}

/** 目录与记录都用绝对路径比较；历史记录里可能有尾斜杠 / `..`，统一归一化 */
function normalized(directory: string): string {
  return path.resolve(directory)
}

/** 记住用户刚选中的目录；bookmark 为 showOpenDialog({ securityScopedBookmarks: true }) 返回的 base64 */
export function rememberDirectoryBookmark(directory: string | undefined, bookmark: string | undefined): void {
  if (!enabled || !directory || !bookmark) return
  const map = { ...readAll(), [directory]: bookmark }
  writeAll(map)
  // 显式启动刚选中的安全作用域，随后即可在当前进程中创建子目录。
  granted.delete(normalized(directory))
  ensureDirectoryAccess(directory)
}

/** 项目删除后不再需要它的访问权 */
export function forgetDirectoryBookmark(directory: string | undefined): void {
  if (!enabled || !directory) return
  const map = readAll()
  if (!(directory in map)) return
  const next = { ...map }
  delete next[directory]
  writeAll(next)
  granted.delete(normalized(directory))
}

/** 按需恢复某个目录的访问权（MAS）。没有记录 / bookmark 失效时静默返回，由调用方按读盘结果处理 */
export function ensureDirectoryAccess(directory: string | undefined): void {
  if (!enabled || !directory) return
  const key = normalized(directory)
  if (granted.has(key)) return

  const map = readAll()
  let bookmark: string | undefined = map[directory]
  if (!bookmark) {
    for (const [saved, value] of Object.entries(map)) {
      if (normalized(saved) === key) { bookmark = value; break }
    }
  }
  if (!bookmark) return

  try {
    // Electron 把返回类型声明成 Function，实际是停止访问的闭包
    stopFns.push(app.startAccessingSecurityScopedResource(bookmark) as unknown as () => void)
    granted.add(key)
  } catch (error) {
    console.error('[sandbox] 恢复目录访问失败:', directory, (error as Error).message)
  }
}

/** 启动时（app ready 后、开窗前 / MCP 读库前）恢复所有已记录目录的访问权，持续到进程退出 */
export function restoreDirectoryBookmarks(): void {
  if (!enabled) return
  for (const directory of Object.keys(readAll())) ensureDirectoryAccess(directory)
}
