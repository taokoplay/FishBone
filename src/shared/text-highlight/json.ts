/** JSON / JSONC：键、字符串、数字、布尔、注释与结构符 */

import type { TextToken } from './types'
import { pushToken, splitComment } from './tokens'

/** JSON / JSONC：字符串键、字符串值、数字、布尔/null、结构性符号与注释 */
export function highlightJsonLine(line: string): TextToken[] {
  const tokens: TextToken[] = []
  const [code, comment] = splitComment(line, '//')
  let cursor = 0
  for (const match of code.matchAll(JSON_TOKEN)) {
    const index = match.index ?? 0
    pushToken(tokens, code.slice(cursor, index))
    const text = match[0]
    if (match[1]) {
      // 字符串后跟冒号即键；否则是字符串值
      const rest = code.slice(index + text.length)
      pushToken(tokens, text, /^\s*:/.test(rest) ? 'key' : 'string')
    } else if (match[2]) {
      pushToken(tokens, text, 'number')
    } else if (match[3]) {
      pushToken(tokens, text, 'keyword')
    } else {
      pushToken(tokens, text, 'punct')
    }
    cursor = index + text.length
  }
  pushToken(tokens, code.slice(cursor))
  pushToken(tokens, comment, 'comment')
  return tokens
}

/** JSON token：字符串 → 数字 → true/false/null → 括号与冒号 */
const JSON_TOKEN =
  /("(?:[^"\\]|\\.)*")|((?<![\w.])-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?(?![\w.]))|(\b(?:true|false|null)\b)|([{}[\],:])/g
