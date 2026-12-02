/**
 * 知识库文本 / 源码高亮公共入口。
 * 具体语言实现拆在 yaml/json/markup/css/key-value/code 模块里，由 registry 分派。
 */

import type { TextLanguage, TextToken } from './types'
import { MAX_HIGHLIGHT_LINE_CHARS } from './limits'
import { BLOCK_HIGHLIGHTERS, LINE_HIGHLIGHTERS } from './registry'
import { plainLine } from './tokens'

export type { TextLanguage, TextToken, TextTokenKind } from './types'
export { TEXT_PREVIEW_MAX_BYTES, TEXT_PREVIEW_MAX_LINES } from './limits'

/** 单行高亮；需要跨行状态的语言会临时起一段扫描 */
export function highlightTextLine(line: string, language: TextLanguage): TextToken[] {
  if (!line) return []
  if (line.length > MAX_HIGHLIGHT_LINE_CHARS) return plainLine(line)

  const lineHighlighter = LINE_HIGHLIGHTERS[language]
  if (lineHighlighter) return lineHighlighter(line)

  const blockHighlighter = BLOCK_HIGHLIGHTERS[language]
  return blockHighlighter ? blockHighlighter([line])[0] ?? [] : plainLine(line)
}

/** 多行高亮：块注释 / 多行字符串在整段扫描里保持状态 */
export function highlightTextLines(lines: string[], language: TextLanguage): TextToken[][] {
  const blockHighlighter = BLOCK_HIGHLIGHTERS[language]
  if (blockHighlighter) return blockHighlighter(lines)

  const lineHighlighter = LINE_HIGHLIGHTERS[language]
  return lines.map((line) => (
    line.length > MAX_HIGHLIGHT_LINE_CHARS
      ? plainLine(line)
      : (lineHighlighter ?? plainLine)(line)
  ))
}
