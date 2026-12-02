/** HTML / XML：标签、属性、属性值、实体与注释 */

import type { TextToken } from './types'
import { MAX_HIGHLIGHT_LINE_CHARS } from './limits'
import { findStringEnd, plainLine, pushToken } from './tokens'

export function highlightMarkupLines(lines: string[]): TextToken[][] {
  let inComment = false
  return lines.map((line) => {
    if (line.length > MAX_HIGHLIGHT_LINE_CHARS) return plainLine(line)
    const tokens: TextToken[] = []
    let index = 0
    let plainStart = 0
    const flush = (end: number) => {
      if (end > plainStart) pushToken(tokens, line.slice(plainStart, end))
    }

    if (inComment) {
      const close = line.indexOf('-->')
      if (close < 0) {
        pushToken(tokens, line, 'comment')
        return tokens
      }
      pushToken(tokens, line.slice(0, close + 3), 'comment')
      index = close + 3
      plainStart = index
      inComment = false
    }

    while (index < line.length) {
      if (line.startsWith('<!--', index)) {
        flush(index)
        const close = line.indexOf('-->', index + 4)
        if (close < 0) {
          pushToken(tokens, line.slice(index), 'comment')
          inComment = true
          plainStart = line.length
          break
        }
        pushToken(tokens, line.slice(index, close + 3), 'comment')
        index = close + 3
        plainStart = index
        continue
      }

      if (line[index] === '<') {
        const end = findTagEnd(line, index)
        if (end < 0) {
          flush(index)
          pushToken(tokens, line.slice(index), 'tag')
          plainStart = line.length
          break
        }
        flush(index)
        pushMarkupTag(tokens, line.slice(index, end + 1))
        index = end + 1
        plainStart = index
        continue
      }

      const entity = /^&(?:[A-Za-z][A-Za-z0-9]*|#\d+|#x[0-9a-fA-F]+);/.exec(line.slice(index))
      if (entity) {
        flush(index)
        pushToken(tokens, entity[0], 'anchor')
        index += entity[0].length
        plainStart = index
        continue
      }

      index += 1
    }

    flush(line.length)
    return tokens
  })
}

/** 找本行标签结束的 `>`；引号内的 > 不算 */
function findTagEnd(line: string, start: number): number {
  let quote: '"' | "'" | null = null
  for (let index = start + 1; index < line.length; index += 1) {
    const char = line[index]
    if (quote) {
      if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") { quote = char; continue }
    if (char === '>') return index
  }
  return -1
}

/** 拆一个标签：`<`、标签名、属性名、`=`、属性值、`/>` */
function pushMarkupTag(tokens: TextToken[], tag: string): void {
  const open = /^<(?:\/?|[!?])?/.exec(tag)?.[0] ?? '<'
  pushToken(tokens, open, 'punct')
  let index = open.length

  const name = /^[A-Za-z][\w:.-]*/.exec(tag.slice(index))
  if (name) {
    pushToken(tokens, name[0], 'tag')
    index += name[0].length
  }

  let expectValue = false
  while (index < tag.length) {
    const char = tag[index]
    if (char === '>') {
      pushToken(tokens, '>', 'punct')
      index += 1
      continue
    }
    if (char === '/' && tag[index + 1] === '>') {
      pushToken(tokens, '/>', 'punct')
      index += 2
      continue
    }
    if (/\s/.test(char)) {
      pushToken(tokens, char)
      index += 1
      continue
    }
    if (char === '=') {
      pushToken(tokens, '=', 'punct')
      index += 1
      expectValue = true
      continue
    }
    if (char === '"' || char === "'") {
      const end = findStringEnd(tag, index, char)
      pushToken(tokens, tag.slice(index, end < 0 ? tag.length : end), 'string')
      index = end < 0 ? tag.length : end
      expectValue = false
      continue
    }
    const word = /^[^\s=/>]+/.exec(tag.slice(index))
    if (word) {
      pushToken(tokens, word[0], expectValue ? 'string' : 'key')
      index += word[0].length
      expectValue = false
      continue
    }
    pushToken(tokens, char)
    index += 1
  }
}
