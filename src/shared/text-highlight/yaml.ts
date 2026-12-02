/** YAML：键、字符串、数字、布尔、锚点/标签、注释与块标量 */

import type { TextToken, TextTokenKind } from './types'
import { pushScalarGap, pushToken, splitComment } from './tokens'

/** YAML：缩进后的 `键:`、列表符号、文档分隔符与键值两侧的注释 */
export function highlightYamlLine(line: string): TextToken[] {
  const tokens: TextToken[] = []
  const indent = /^\s*/.exec(line)?.[0] ?? ''
  pushToken(tokens, indent)
  let rest = line.slice(indent.length)

  // 文档分隔符 --- / ...、指令 %YAML
  if (/^(---|\.\.\.)(\s|$)/.test(rest)) {
    pushToken(tokens, rest, 'punct')
    return tokens
  }
  if (rest.startsWith('%')) {
    pushToken(tokens, rest, 'tag')
    return tokens
  }

  // 行首注释
  if (rest.startsWith('#')) {
    pushToken(tokens, rest, 'comment')
    return tokens
  }

  // 只有列表符号、没有内容的一行
  if (/^-\s*$/.test(rest)) {
    pushToken(tokens, rest, 'punct')
    return tokens
  }

  // 列表符号（可能连续：- - 键: 值）
  const marker = /^(?:-\s+)+/.exec(rest)
  if (marker) {
    pushToken(tokens, marker[0], 'punct')
    rest = rest.slice(marker[0].length)
    if (rest.startsWith('#')) {
      pushToken(tokens, rest, 'comment')
      return tokens
    }
  }

  if (!rest) return tokens

  // 键：普通标量或引号包裹；冒号后必须是空白或行尾，避免把 http://x、12:30 误判成键
  const key = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^#'"][^:]*?):(?=\s|$)/.exec(rest)
  if (key) {
    pushToken(tokens, key[1], 'key')
    pushToken(tokens, ':', 'punct')
    rest = rest.slice(key[0].length)
  }

  pushYamlScalar(tokens, rest)
  return tokens
}

/** 值部分：块标量指示符、引号字符串、数字、布尔、锚点/别名、标签、流式符号与注释 */
function pushYamlScalar(tokens: TextToken[], value: string): void {
  if (!value) return
  const [code, comment] = splitComment(value, '#')

  // 块标量指示符：| / >，可带缩进与 chomping 修饰
  const block = /^(\s*)([|>][+-]?\d*)(\s*)$/.exec(code)
  if (block) {
    pushToken(tokens, block[1])
    pushToken(tokens, block[2], 'keyword')
    pushToken(tokens, block[3])
    pushToken(tokens, comment, 'comment')
    return
  }

  let cursor = 0
  for (const match of code.matchAll(YAML_SCALAR_TOKEN)) {
    const index = match.index ?? 0
    pushScalarGap(tokens, code.slice(cursor, index))
    const text = match[0]
    const kind: TextTokenKind = match[1]
      ? 'string'
      : match[2]
        ? 'tag'
        : match[3]
          ? 'anchor'
          : match[4]
            ? 'keyword'
            : match[5]
              ? 'number'
              : 'punct'
    pushToken(tokens, text, kind)
    cursor = index + text.length
  }
  pushScalarGap(tokens, code.slice(cursor))
  pushToken(tokens, comment, 'comment')
}

/**
 * YAML 值里的 token。顺序即优先级：
 * 引号字符串 → 标签 → 锚点/别名 → 布尔/null → 数字 → 流式符号。
 * 数字两侧的 lookaround 避免把 1.2.3、v1、30s 拆成数字。
 */
const YAML_SCALAR_TOKEN =
  /("(?:[^"\\]|\\.)*"?|'(?:[^']|'')*'?)|(![!<]?[^\s{}[\],]+)|([&*][A-Za-z0-9_-]+)|(\b(?:true|false|null|yes|no|on|off)\b|~)|((?<![\w.-])-?(?:0x[0-9a-fA-F]+|0o[0-7]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![\w.]))|([{}[\],])/gi
