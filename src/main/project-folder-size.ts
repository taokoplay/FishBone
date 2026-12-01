import { lstat, readdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import type { ProjectFolderSize } from '../shared/desktop-api'

function rootError(error: unknown): ProjectFolderSize {
  const code = (error as NodeJS.ErrnoException).code
  return { status: code === 'ENOENT' ? 'missing' : 'unavailable', bytes: null }
}

/** 汇总普通文件的逻辑字节数；允许绑定符号链接目录，但不遍历其中的链接。 */
export async function measureProjectFolder(directory?: string): Promise<ProjectFolderSize> {
  if (!directory) return { status: 'missing', bytes: null }
  if (!path.isAbsolute(directory)) return { status: 'unavailable', bytes: null }
  let root: string
  try {
    root = await realpath(directory)
  } catch (error) {
    return rootError(error)
  }

  const pending = [root]
  let bytes = 0
  let partial = false
  while (pending.length) {
    const current = pending.pop()!
    try {
      // 检查等待遍历时被替换为链接的目录（包括其祖先）。
      if (current !== root && await realpath(current) !== current) {
        partial = true
        continue
      }
      const entries = await readdir(current, { withFileTypes: true })
      const files: string[] = []
      for (const entry of entries) {
        if (entry.isDirectory()) pending.push(path.join(current, entry.name))
        else if (entry.isFile()) files.push(path.join(current, entry.name))
      }
      // 限制同时进行的系统调用，避免大目录一次性排队数万次 stat。
      for (let start = 0; start < files.length; start += 16) {
        const stats = await Promise.allSettled(files.slice(start, start + 16).map(file => lstat(file)))
        for (const result of stats) {
          if (result.status === 'rejected') partial = true
          else if (result.value.isFile()) bytes += result.value.size
        }
      }
    } catch (error) {
      if (current === root) return rootError(error)
      partial = true
    }
  }
  return { status: partial ? 'partial' : 'ok', bytes }
}
