/** 通用源码扫描器：块注释、多行字符串、关键字、类型、变量、注解与数字 */

import type { TextToken } from './types'
import { MAX_HIGHLIGHT_LINE_CHARS } from './limits'
import { findStringEnd, plainLine, pushToken } from './tokens'

export interface CodeProfile {
  lineComments: string[]
  blockComment?: { start: string; end: string }
  /** 长定界符在前，避免 """ 被当成 " */
  quotes: string[]
  keywords: ReadonlySet<string>
  /** SQL 等大小写不敏感的语言 */
  caseInsensitiveKeywords?: boolean
  /** $VAR / ${VAR} */
  variables?: boolean
  /** @available / @Override 之类的注解 */
  annotations?: boolean
  /** #include / #if 之类的行首指令 */
  hashDirective?: boolean
  /** SQL 的 '' 转义 */
  doubledSingleQuote?: boolean
}

interface CodeScanState {
  blockComment: boolean
  stringQuote: string | null
}

/** 逐行扫描源码；块注释和多行字符串的状态跨行保留 */
export function highlightCodeLines(lines: string[], profile: CodeProfile): TextToken[][] {
  const state: CodeScanState = { blockComment: false, stringQuote: null }
  return lines.map((line) => (
    line.length > MAX_HIGHLIGHT_LINE_CHARS ? plainLine(line) : highlightCodeLine(line, profile, state)
  ))
}

function highlightCodeLine(line: string, profile: CodeProfile, state: CodeScanState): TextToken[] {
  if (!line) return []
  const tokens: TextToken[] = []
  let index = 0
  let plainStart = 0
  const flush = (end: number) => {
    if (end > plainStart) pushToken(tokens, line.slice(plainStart, end))
  }

  // 续接上一行未结束的块注释 / 多行字符串
  if (state.blockComment && profile.blockComment) {
    const close = line.indexOf(profile.blockComment.end)
    if (close < 0) {
      pushToken(tokens, line, 'comment')
      return tokens
    }
    const end = close + profile.blockComment.end.length
    pushToken(tokens, line.slice(0, end), 'comment')
    index = end
    plainStart = end
    state.blockComment = false
  }
  if (state.stringQuote) {
    const end = findStringEnd(line, index, state.stringQuote, Boolean(profile.doubledSingleQuote), true)
    if (end < 0) {
      pushToken(tokens, line.slice(index), 'string')
      return tokens
    }
    pushToken(tokens, line.slice(index, end), 'string')
    index = end
    plainStart = end
    state.stringQuote = null
  }

  while (index < line.length) {
    const char = line[index]

    // 行注释
    const lineComment = profile.lineComments.find((marker) => line.startsWith(marker, index))
    if (lineComment) {
      flush(index)
      pushToken(tokens, line.slice(index), 'comment')
      plainStart = line.length
      break
    }

    // 块注释
    if (profile.blockComment && line.startsWith(profile.blockComment.start, index)) {
      flush(index)
      const close = line.indexOf(profile.blockComment.end, index + profile.blockComment.start.length)
      if (close < 0) {
        pushToken(tokens, line.slice(index), 'comment')
        state.blockComment = true
        plainStart = line.length
        break
      }
      const end = close + profile.blockComment.end.length
      pushToken(tokens, line.slice(index, end), 'comment')
      index = end
      plainStart = end
      continue
    }

    // #include / #if 等行首指令
    if (profile.hashDirective && char === '#' && (index === 0 || /\s/.test(line[index - 1]))) {
      const directive = /^#\s*[A-Za-z_]\w*/.exec(line.slice(index))
      if (directive) {
        flush(index)
        pushToken(tokens, directive[0], 'keyword')
        index += directive[0].length
        plainStart = index
        continue
      }
    }

    // 字符串
    const quote = profile.quotes.find((candidate) => line.startsWith(candidate, index))
    if (quote) {
      flush(index)
      const end = findStringEnd(line, index, quote, Boolean(profile.doubledSingleQuote))
      if (end < 0) {
        pushToken(tokens, line.slice(index), 'string')
        state.stringQuote = quote
        plainStart = line.length
        break
      }
      pushToken(tokens, line.slice(index, end), 'string')
      index = end
      plainStart = end
      continue
    }

    // $VAR / ${VAR}
    if (profile.variables && char === '$') {
      const variable = /^\$[A-Za-z_]\w*|^\$\{[^}]*\}/.exec(line.slice(index))
      if (variable) {
        flush(index)
        pushToken(tokens, variable[0], 'variable')
        index += variable[0].length
        plainStart = index
        continue
      }
    }

    // @Annotation / @decorator
    if (profile.annotations && char === '@') {
      const annotation = /^@[A-Za-z_]\w*/.exec(line.slice(index))
      if (annotation) {
        flush(index)
        pushToken(tokens, annotation[0], 'keyword')
        index += annotation[0].length
        plainStart = index
        continue
      }
    }

    // 标识符：关键字或大驼峰类型
    if (/[A-Za-z_$]/.test(char)) {
      const word = /^[A-Za-z_$][\w$]*/.exec(line.slice(index))?.[0]
      if (!word) { index += 1; continue }
      const keyword = profile.caseInsensitiveKeywords
        ? profile.keywords.has(word.toLowerCase())
        : profile.keywords.has(word)
      const typeName = !keyword && /^[A-Z][A-Za-z0-9_]*$/.test(word)
      if (keyword || typeName) {
        flush(index)
        pushToken(tokens, word, keyword ? 'keyword' : 'type')
        index += word.length
        plainStart = index
        continue
      }
      index += word.length
      continue
    }

    // 数字
    if (/\d/.test(char) && (index === 0 || !/[\w.$]/.test(line[index - 1]))) {
      const number = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)(?![\w.])/.exec(line.slice(index))
      if (number) {
        flush(index)
        pushToken(tokens, number[0], 'number')
        index += number[0].length
        plainStart = index
        continue
      }
    }

    // 结构性符号
    if ('{}()[];,'.includes(char)) {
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
}

/** 返回闭合定界符之后的位置；-1 表示本行未闭合。continued 表示起始定界符在上一行 */
