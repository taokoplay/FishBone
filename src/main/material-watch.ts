import fs from 'node:fs'
import { ignoreMaterialEntry } from './material-tree'

/** Finder 常把一次保存拆成数个文件事件。事件只标记失效，实际目录变化由完整快照判定。 */
export function watchMaterialLibrary(root: string, notify: () => void): () => void {
  let watcher: fs.FSWatcher | undefined
  let timer: NodeJS.Timeout | undefined
  let fallback: NodeJS.Timeout | undefined
  let closed = false
  const changed = (_event: string, filename: string | null) => {
    if (closed || filename?.split(/[\\/]/).some(ignoreMaterialEntry)) return
    clearTimeout(timer)
    timer = setTimeout(notify, 300)
    timer.unref()
  }
  const unavailable = () => {
    if (closed || fallback) return
    watcher?.close()
    // 部分网络卷不支持递归 watch。只有订阅期间才定时对账。
    fallback = setInterval(notify, 15_000)
    fallback.unref()
  }
  try {
    watcher = fs.watch(root, { recursive: true, persistent: false }, changed)
    watcher.on('error', unavailable)
    watcher.on('close', unavailable)
  } catch { unavailable() }
  return () => {
    closed = true
    clearTimeout(timer)
    clearInterval(fallback)
    watcher?.close()
  }
}
