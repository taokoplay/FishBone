import type { VaultDocEntry } from '../../../shared/models'

/** 双链索引：路径(去扩展名) → 文档，文件名/标题 → 文档 */
export interface WikiIndex {
  byPath: Map<string, string>
  byName: Map<string, string>
}

/** 只索引 Markdown 文档；同名时保留先出现的条目 */
export function buildWikiIndex(entries: VaultDocEntry[]): WikiIndex {
  const byPath = new Map<string, string>()
  const byName = new Map<string, string>()
  for (const entry of entries) {
    if ((entry.kind ?? 'doc') !== 'doc') continue
    const noExt = entry.path.replace(/\.md$/i, '')
    byPath.set(noExt.toLowerCase(), entry.path)
    const base = noExt.split('/').pop() ?? ''
    for (const name of [base, entry.title]) {
      const key = name.trim().toLowerCase()
      if (key && !byName.has(key)) byName.set(key, entry.path)
    }
  }
  return { byPath, byName }
}

/**
 * 把 [[目标]] 解析成文档路径：完整路径 → 同目录相对 → 文件名/标题 → 唯一后缀。
 * 同目录优先，避免不同目录里的同名文档互相抢占；仍有歧义时返回 null（不跳转）。
 */
export function resolveWikiTarget(index: WikiIndex, target: string, currentPath: string | null): string | null {
  const clean = target.trim().replace(/^\.\//, '').replace(/\.md$/i, '').toLowerCase()
  if (!clean) return null

  const direct = index.byPath.get(clean)
  if (direct) return direct

  const dir = currentPath && currentPath.includes('/') ? currentPath.slice(0, currentPath.lastIndexOf('/')) : ''
  if (dir) {
    const sibling = index.byPath.get(`${dir.toLowerCase()}/${clean}`)
    if (sibling) return sibling
  }

  const byName = index.byName.get(clean)
  if (byName) return byName

  const suffix = [...index.byPath.entries()].filter(([key]) => key.endsWith(`/${clean}`))
  return suffix.length === 1 ? suffix[0][1] : null
}
