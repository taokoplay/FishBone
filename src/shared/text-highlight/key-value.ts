/** TOML / INI：section、键值、字符串、数字、布尔与注释 */

import type { TextToken, TextLanguage } from './types'
import { pushToken } from './tokens'

export function highlightKeyValueLine(line: string, language: TextLanguage): TextToken[] {
  const tokens: TextToken[] = []
  const commentMarkers = language === 'ini' ? ['#', ';'] : ['#']
  const commentIndex = findCommentStart(line, commentMarkers)
  const code = commentIndex >= 0 ? line.slice(0, commentIndex) : line
  const comment = commentIndex >= 0 ? line.slice(commentIndex) : ''

  // [section]
  const section = /^(\s*)\[([^\]]+)\](\s*)$/.exec(code)
  if (section) {
    pushToken(tokens, section[1])
    pushToken(tokens, '[', 'punct')
    pushToken(tokens, section[2], 'key')
    pushToken(tokens, ']', 'punct')
    pushToken(tokens, section[3])
    pushToken(tokens, comment, 'comment')
    return tokens
  }

  // key = value / key: value
  const keyValue = /^(\s*)([^=:\s][^=:]*?)(\s*)([=:])(\s*)(.*)$/.exec(code)
  if (keyValue) {
    pushToken(tokens, keyValue[1])
    pushToken(tokens, keyValue[2].trim(), 'key')
    pushToken(tokens, keyValue[3])
    pushToken(tokens, keyValue[4], 'punct')
    pushToken(tokens, keyValue[5])
    pushKeyValueScalar(tokens, keyValue[6])
    pushToken(tokens, comment, 'comment')
    return tokens
  }

  pushToken(tokens, code)
  pushToken(tokens, comment, 'comment')
  return tokens
}

/** 找注释起点：引号内不算；注释符必须在行首或空白后 */
function findCommentStart(text: string, markers: string[]): number {
  let quote: '"' | "'" | null = null
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (quote === '"' && char === '\\') { index += 1; continue }
      if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") { quote = char; continue }
    if ((index === 0 || /\s/.test(text[index - 1])) && markers.some((marker) => text.startsWith(marker, index))) {
      return index
    }
  }
  return -1
}

function pushKeyValueScalar(tokens: TextToken[], value: string): void {
  const token = /("(?:[^"\\]|\\.)*"|'[^']*')|(-?\b\d+(?:\.\d+)?\b)|\b(true|false)\b|([{}[\],])/g
  let cursor = 0
  for (const match of value.matchAll(token)) {
    const index = match.index ?? 0
    pushToken(tokens, value.slice(cursor, index))
    const text = match[0]
    pushToken(tokens, text, match[1] ? 'string' : match[2] ? 'number' : match[3] ? 'keyword' : 'punct')
    cursor = index + text.length
  }
  pushToken(tokens, value.slice(cursor))
}
