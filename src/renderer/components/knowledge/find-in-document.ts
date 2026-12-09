/**
 * 单文档查找的 DOM 侧工具：把视图里的文本节点映射成一维字符串，
 * 让「匹配偏移」能在跨节点的段落上生效（Markdown 里 **加粗**、代码高亮都会拆节点）。
 * 高亮用 CSS Custom Highlight API，不改 DOM，React 重渲染不会把标记冲掉。
 */
import type { TextMatch } from '../../../shared/text-find'

/** 不参与查找的装饰/隐藏区域：行号、语法栏、右侧导航、被隐藏的备用视图、aria-hidden 内容 */
const SKIP_SELECTOR = [
  'script', 'style', 'noscript', 'template',
  '[aria-hidden="true"]',
  '.kb-outline', '.dbml-outline', '.kb-view-muted', '.kb-text-bar', '.kb-text-ln',
].join(', ')

export interface TextMap {
  nodes: Text[]
  /** 每个节点在合并字符串里的起始偏移 */
  starts: number[]
  text: string
}

/** 按文档顺序收集可读文本节点并拼成一个字符串 */
export function collectTextMap(root: HTMLElement): TextMap {
  const nodes: Text[] = []
  const starts: number[] = []
  let text = ''
  const visit = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.nodeValue
      if (!value) return
      nodes.push(node as Text)
      starts.push(text.length)
      text += value
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const element = node as Element
    if (element.matches(SKIP_SELECTOR)) return
    for (let child = element.firstChild; child; child = child.nextSibling) visit(child)
  }
  visit(root)
  return { nodes, starts, text }
}

/** 把合并字符串上的偏移还原成可高亮的 Range；跨节点也支持 */
export function rangeFromMatch(map: TextMap, match: TextMatch): Range | null {
  const { nodes, starts } = map
  if (nodes.length === 0) return null
  let from = 0
  while (from + 1 < nodes.length && starts[from + 1] <= match.start) from += 1
  const startNode = nodes[from]
  const startOffset = match.start - starts[from]
  if (startOffset < 0 || startOffset > (startNode.nodeValue?.length ?? 0)) return null
  let to = from
  while (to + 1 < nodes.length && starts[to + 1] < match.end) to += 1
  const endNode = nodes[to]
  const endOffset = Math.min(Math.max(match.end - starts[to], 0), endNode.nodeValue?.length ?? 0)
  const range = document.createRange()
  range.setStart(startNode, startOffset)
  range.setEnd(endNode, endOffset)
  return range
}

const ALL_NAME = 'kb-find-all'
const CURRENT_NAME = 'kb-find-current'

function highlightRegistry(): HighlightRegistry | null {
  return typeof Highlight === 'undefined' ? null : (CSS.highlights ?? null)
}

/** 全部命中淡底 + 当前命中实底；current 越界时按最后一个算 */
export function paintFindHighlights(ranges: Range[], current: number): void {
  const registry = highlightRegistry()
  if (!registry) return
  if (ranges.length === 0) {
    clearFindHighlights()
    return
  }
  registry.set(ALL_NAME, new Highlight(...ranges))
  registry.set(CURRENT_NAME, new Highlight(ranges[Math.min(Math.max(current, 0), ranges.length - 1)]))
}

export function clearFindHighlights(): void {
  const registry = highlightRegistry()
  if (!registry) return
  registry.delete(ALL_NAME)
  registry.delete(CURRENT_NAME)
}

/** 把命中滚到最近的滚动容器可视区（偏上三分之一，留出上下文） */
export function revealFindRange(range: Range): void {
  const node = range.startContainer
  const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
  if (!element) return
  const rect = range.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) {
    element.scrollIntoView({ block: 'center' })
    return
  }
  let scroller: HTMLElement | null = null
  for (let cursor: HTMLElement | null = element as HTMLElement; cursor; cursor = cursor.parentElement) {
    const style = getComputedStyle(cursor)
    if (!/(auto|scroll)/.test(style.overflowY)) continue
    if (cursor.scrollHeight <= cursor.clientHeight + 1) continue
    scroller = cursor
    break
  }
  if (!scroller) return
  const box = scroller.getBoundingClientRect()
  const top = scroller.scrollTop + (rect.top - box.top) - Math.max(0, box.height / 3)
  scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
}
