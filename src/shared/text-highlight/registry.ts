/**
 * 高亮语言注册表：新增一门语言时，
 * 1) 在 types.ts 的 TextLanguage 里加 id；
 * 2) 在 yaml/json/markup/css/key-value 或 code-profiles 里补实现；
 * 3) 在这里挂到 LINE_HIGHLIGHTERS（逐行）或 BLOCK_HIGHLIGHTERS（需要跨行状态）。
 */

import type { TextLanguage, TextToken } from './types'
import { plainLine } from './tokens'
import { highlightYamlLine } from './yaml'
import { highlightJsonLine } from './json'
import { highlightCodeLines } from './code'
import { CODE_PROFILES } from './code-profiles'
import { highlightMarkupLines } from './markup'
import { highlightCssLines } from './css'
import { highlightKeyValueLine } from './key-value'

export type LineHighlighter = (line: string) => TextToken[]
export type BlockHighlighter = (lines: string[]) => TextToken[][]

/** 不需要跨行状态的语言按行处理 */
export const LINE_HIGHLIGHTERS: Partial<Record<TextLanguage, LineHighlighter>> = {
  yaml: highlightYamlLine,
  json: highlightJsonLine,
  toml: (line) => highlightKeyValueLine(line, 'toml'),
  ini: (line) => highlightKeyValueLine(line, 'ini'),
  text: plainLine,
}

/** C-like / HTML / CSS 需要块注释或多行字符串状态，按整段处理 */
const codeHighlighter = (language: TextLanguage): BlockHighlighter => (lines) => {
  const profile = CODE_PROFILES[language]
  return profile ? highlightCodeLines(lines, profile) : lines.map(plainLine)
}

export const BLOCK_HIGHLIGHTERS: Partial<Record<TextLanguage, BlockHighlighter>> = {
  html: highlightMarkupLines,
  css: highlightCssLines,
  swift: codeHighlighter('swift'),
  javascript: codeHighlighter('javascript'),
  python: codeHighlighter('python'),
  ruby: codeHighlighter('ruby'),
  shell: codeHighlighter('shell'),
  sql: codeHighlighter('sql'),
  clike: codeHighlighter('clike'),
}
