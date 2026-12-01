/** 解析 Markdown 图片/视频引用的候选 Vault 相对路径 */

function decodePath(value: string): string {
  try { return decodeURIComponent(value) } catch { return value }
}

/** 折叠 `.`、`..` 与重复斜杠；`..` 到根后停止，避免越出 Vault */
function normalizeRelative(value: string): string {
  const parts: string[] = []
  for (const part of value.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') { parts.pop(); continue }
    parts.push(part)
  }
  return parts.join('/')
}

/**
 * 返回按优先级排列的候选路径：
 * 1. 文档所在目录的相对路径（Obsidian 默认语义）
 * 2. Vault 根相对路径（编辑器插入的 `assets/...` 使用这种写法）
 * 以 `/` 开头的引用只按 Vault 根解析。
 */
export function resolveMediaCandidates(
  documentPath: string | null | undefined,
  reference: string,
): string[] {
  const raw = decodePath(reference).replace(/\\/g, '/').trim()
  if (!raw) return []

  const rootRelative = normalizeRelative(raw.replace(/^\/+/, ''))
  if (raw.startsWith('/')) return rootRelative ? [rootRelative] : []

  const slash = documentPath?.lastIndexOf('/') ?? -1
  const documentDir = slash > 0 ? documentPath!.slice(0, slash) : ''
  const documentRelative = normalizeRelative(`${documentDir}/${raw}`)
  return [...new Set([documentRelative, rootRelative].filter(Boolean))]
}
