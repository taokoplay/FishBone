/** token 生成与扫描的公共工具 */

import type { TextToken, TextTokenKind } from './types'

export function plainLine(line: string): TextToken[] {
  return line ? [{ text: line, kind: 'plain' }] : []
}

export function pushToken(tokens: TextToken[], text: string, kind: TextTokenKind = 'plain'): void {
  if (!text) return
  const last = tokens[tokens.length - 1]
  if (last && last.kind === kind) {
    last.text += text
    return
  }
  tokens.push({ text, kind })
}

/** 空白间隔保持普通文本；非空白的 YAML 裸标量按字符串着色 */
export function pushScalarGap(tokens: TextToken[], text: string): void {
  if (!text) return
  pushToken(tokens, text, /^\s*$/.test(text) ? 'plain' : 'string')
}

/**
 * 拆出行内注释：引号内的注释符不算注释，注释符前必须是行首或空白。
 * `#` 给 YAML，`//` 给 JSONC。
 */
export function splitComment(text: string, marker: '#' | '//'): [string, string] {
  let quote: '"' | "'" | null = null
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (quote === '"' && char === '\\') { index += 1; continue }
      if (char === quote) {
        // YAML 单引号字符串用 '' 表示一个单引号
        if (quote === "'" && text[index + 1] === "'") { index += 1; continue }
        quote = null
      }
      continue
    }
    if (char === '"' || char === "'") { quote = char; continue }
    if (text.startsWith(marker, index) && (index === 0 || /\s/.test(text[index - 1]))) {
      return [text.slice(0, index), text.slice(index)]
    }
  }
  return [text, '']
}

/** 返回闭合定界符之后的位置；-1 表示本行未闭合。continued 表示起始定界符在上一行 */
export function findStringEnd(
  text: string,
  start: number,
  quote: string,
  doubledSingleQuote = false,
  continued = false,
): number {
  let index = continued ? start : start + quote.length
  while (index < text.length) {
    if (text[index] === '\\') { index += 2; continue }
    if (doubledSingleQuote && quote === "'" && text.startsWith("''", index)) { index += 2; continue }
    if (text.startsWith(quote, index)) return index + quote.length
    index += 1
  }
  return -1
}
