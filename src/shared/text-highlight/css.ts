/** CSS / SCSS / LESS：选择器、属性、值、at-rule 与注释 */

import type { TextToken } from './types'
import { MAX_HIGHLIGHT_LINE_CHARS } from './limits'
import { findStringEnd, plainLine, pushToken } from './tokens'

export function highlightCssLines(lines: string[]): TextToken[][] {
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
      const close = line.indexOf('*/')
      if (close < 0) {
        pushToken(tokens, line, 'comment')
        return tokens
      }
      pushToken(tokens, line.slice(0, close + 2), 'comment')
      index = close + 2
      plainStart = index
      inComment = false
    }

    while (index < line.length) {
      const char = line[index]

      if (line.startsWith('/*', index)) {
        flush(index)
        const close = line.indexOf('*/', index + 2)
        if (close < 0) {
          pushToken(tokens, line.slice(index), 'comment')
          inComment = true
          plainStart = line.length
          break
        }
        pushToken(tokens, line.slice(index, close + 2), 'comment')
        index = close + 2
        plainStart = index
        continue
      }

      if (char === '"' || char === "'") {
        flush(index)
        const end = findStringEnd(line, index, char)
        pushToken(tokens, line.slice(index, end < 0 ? line.length : end), 'string')
        index = end < 0 ? line.length : end
        plainStart = index
        continue
      }

      if (char === '@') {
        const atRule = /^@[\w-]+/.exec(line.slice(index))
        if (atRule) {
          flush(index)
          pushToken(tokens, atRule[0], 'keyword')
          index += atRule[0].length
          plainStart = index
          continue
        }
      }

      if (char === '!' && /^!\s*important\b/.test(line.slice(index))) {
        const important = /^!\s*important\b/.exec(line.slice(index))?.[0] ?? '!important'
        flush(index)
        pushToken(tokens, important, 'keyword')
        index += important.length
        plainStart = index
        continue
      }

      // #fff / #ffffff
      if (char === '#') {
        const color = /^#[0-9a-fA-F]{3,8}(?![\w-])/.exec(line.slice(index))
        if (color) {
          flush(index)
          pushToken(tokens, color[0], 'number')
          index += color[0].length
          plainStart = index
          continue
        }
      }

      // .class / #id 选择器
      if ((char === '.' || char === '#') && /[A-Za-z_-]/.test(line[index + 1] ?? '')) {
        const name = /^[A-Za-z_-][\w-]*/.exec(line.slice(index + 1))?.[0]
        if (name) {
          flush(index)
          pushToken(tokens, char, 'punct')
          pushToken(tokens, name, 'type')
          index += 1 + name.length
          plainStart = index
          continue
        }
      }

      // 属性名：identifier 后紧跟冒号（排除 a:hover 这类选择器伪类）
      if (/[A-Za-z_-]/.test(char)) {
        const word = /^-?[A-Za-z_][\w-]*/.exec(line.slice(index))?.[0]
        if (word) {
          const rest = line.slice(index + word.length)
          const isPseudoSelector = /^\s*:[^{]*\{/.test(rest)
          if (!isPseudoSelector && /^\s*:/.test(rest)) {
            flush(index)
            pushToken(tokens, word, 'key')
            index += word.length
            plainStart = index
            continue
          }
          index += word.length
          continue
        }
      }

      if (/\d/.test(char) && (index === 0 || !/[\w.$-]/.test(line[index - 1]))) {
        const number = /^\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|vmin|vmax|ch|ex|s|ms|deg|turn|fr|dpi|dpcm)?/.exec(line.slice(index))
        if (number) {
          flush(index)
          pushToken(tokens, number[0], 'number')
          index += number[0].length
          plainStart = index
          continue
        }
      }

      if ('{}();,:'.includes(char)) {
        flush(index)
        pushToken(tokens, char, 'punct')
        index += 1
        plainStart = index
        continue
      }

      index += 1
    }

    flush(line.length)
    return tokens
  })
}
