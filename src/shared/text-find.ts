/**
 * 文档内查找：把一段纯文本与查询词转成匹配区间。
 * 纯函数，不依赖 DOM；渲染层与验证脚本共用。
 */

/** 单次查找最多命中的数量：极端文件（几十万字符 + 单字查询）不至于卡住渲染 */
export const FIND_MATCH_LIMIT = 1000

export interface TextMatch {
  start: number
  end: number
}

/** 不区分大小写的全部匹配（不重叠，按出现顺序）；空查询返回空数组 */
export function findMatchOffsets(text: string, query: string, limit = FIND_MATCH_LIMIT): TextMatch[] {
  const needle = query.trim().toLowerCase()
  if (!needle || !text) return []
  const haystack = text.toLowerCase()
  const matches: TextMatch[] = []
  let from = 0
  while (matches.length < limit) {
    const start = haystack.indexOf(needle, from)
    if (start < 0) break
    const end = start + needle.length
    matches.push({ start, end })
    /* 从匹配结尾继续：不产生重叠命中（「aa」在「aaa」里只算一处） */
    from = end
  }
  return matches
}
