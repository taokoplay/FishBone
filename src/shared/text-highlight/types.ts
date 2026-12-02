/** 语法高亮支持的语言与 token 类型 */

export type TextLanguage =
  | 'yaml'
  | 'json'
  | 'html'
  | 'css'
  | 'toml'
  | 'ini'
  | 'swift'
  | 'javascript'
  | 'python'
  | 'ruby'
  | 'shell'
  | 'sql'
  | 'clike'
  | 'text'

export type TextTokenKind =
  | 'plain'
  | 'comment'
  | 'key'
  | 'punct'
  | 'string'
  | 'number'
  | 'keyword'
  | 'anchor'
  | 'tag'
  | 'type'
  | 'variable'

export interface TextToken {
  text: string
  kind: TextTokenKind
}
