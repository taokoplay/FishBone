/** 各源码语言的关键字与扫描配置；新增语言从这里开始 */

import type { TextLanguage } from './types'
import type { CodeProfile } from './code'

const SWIFT_KEYWORDS = new Set([
  'associatedtype', 'class', 'deinit', 'enum', 'extension', 'fileprivate', 'func', 'import', 'init',
  'inout', 'internal', 'let', 'var', 'open', 'operator', 'private', 'protocol', 'public', 'rethrows', 'static',
  'struct', 'subscript', 'typealias', 'break', 'case', 'catch', 'continue', 'default', 'defer', 'do',
  'else', 'fallthrough', 'for', 'guard', 'if', 'in', 'repeat', 'return', 'switch', 'throw', 'where',
  'while', 'as', 'is', 'nil', 'self', 'super', 'true', 'false', 'try', 'throws', 'async', 'await',
  'actor', 'some', 'any', 'weak', 'unowned', 'lazy', 'final', 'override', 'required', 'convenience',
  'mutating', 'nonmutating', 'dynamic', 'indirect', 'infix', 'postfix', 'prefix', 'get', 'set',
  'willSet', 'didSet', 'precedencegroup',
])

const JAVASCRIPT_KEYWORDS = new Set([
  'as', 'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger',
  'default', 'delete', 'do', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'for', 'from',
  'function', 'get', 'if', 'implements', 'import', 'in', 'instanceof', 'interface', 'let', 'new',
  'null', 'of', 'package', 'private', 'protected', 'public', 'readonly', 'return', 'set', 'static',
  'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'undefined', 'var', 'void', 'while',
  'with', 'yield', 'abstract', 'any', 'asserts', 'bigint', 'boolean', 'declare', 'infer', 'keyof',
  'module', 'namespace', 'never', 'number', 'object', 'override', 'satisfies', 'string', 'symbol',
  'type', 'unknown', 'unique',
])

const PYTHON_KEYWORDS = new Set([
  'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif',
  'else', 'except', 'False', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is',
  'lambda', 'None', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'True', 'try', 'while',
  'with', 'yield', 'self', 'match', 'case',
])

const RUBY_KEYWORDS = new Set([
  'alias', 'and', 'begin', 'break', 'case', 'class', 'def', 'do', 'else', 'elsif', 'end', 'ensure',
  'false', 'for', 'if', 'in', 'module', 'next', 'nil', 'not', 'or', 'redo', 'rescue', 'retry',
  'return', 'self', 'super', 'then', 'true', 'undef', 'unless', 'until', 'when', 'while', 'yield',
  'require', 'require_relative', 'attr_accessor', 'attr_reader', 'attr_writer', 'include', 'extend',
  'new',
])

const SHELL_KEYWORDS = new Set([
  'if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'do', 'done', 'case', 'esac', 'function',
  'in', 'select', 'until', 'return', 'exit', 'local', 'export', 'readonly', 'declare', 'unset',
  'shift', 'source', 'alias', 'set', 'echo', 'cd', 'printf', 'read', 'test',
])

const SQL_KEYWORDS = new Set([
  'select', 'from', 'where', 'join', 'inner', 'left', 'right', 'full', 'outer', 'on', 'group', 'by',
  'order', 'having', 'limit', 'offset', 'insert', 'into', 'values', 'update', 'set', 'delete',
  'create', 'table', 'alter', 'add', 'drop', 'index', 'view', 'as', 'and', 'or', 'not', 'null',
  'is', 'in', 'like', 'between', 'distinct', 'union', 'all', 'case', 'when', 'then', 'else', 'end',
  'asc', 'desc', 'primary', 'key', 'foreign', 'references', 'default', 'constraint', 'exists',
  'count', 'sum', 'avg', 'min', 'max', 'begin', 'commit', 'rollback',
])

const CLIKE_KEYWORDS = new Set([
  'auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum',
  'extern', 'float', 'for', 'goto', 'if', 'inline', 'int', 'long', 'register', 'restrict', 'return',
  'short', 'signed', 'sizeof', 'static', 'struct', 'switch', 'typedef', 'union', 'unsigned', 'void',
  'volatile', 'while', 'class', 'public', 'private', 'protected', 'virtual', 'override', 'final',
  'abstract', 'interface', 'extends', 'implements', 'import', 'package', 'namespace', 'using', 'new',
  'delete', 'this', 'super', 'null', 'true', 'false', 'instanceof', 'throws', 'throw', 'try',
  'catch', 'finally', 'synchronized', 'native', 'transient', 'strictfp', 'assert', 'fn', 'let',
  'mut', 'pub', 'use', 'mod', 'crate', 'impl', 'trait', 'match', 'loop', 'where', 'async', 'await',
  'dyn', 'move', 'ref', 'type', 'as', 'box', 'var', 'val', 'fun', 'when', 'object', 'companion',
  'data', 'sealed', 'open', 'internal', 'suspend', 'string', 'bool', 'boolean', 'byte', 'sbyte',
  'decimal', 'params', 'out', 'readonly', 'partial', 'echo', 'foreach', 'elseif', 'endif',
  'function', 'global', 'include', 'require', 'isset', 'unset', 'empty', 'array', 'list', 'yield',
  'print',
])

export const CODE_PROFILES: Partial<Record<TextLanguage, CodeProfile>> = {
  swift: {
    lineComments: ['//'],
    blockComment: { start: '/*', end: '*/' },
    quotes: ['"""', '"'],
    keywords: SWIFT_KEYWORDS,
    annotations: true,
    hashDirective: true,
  },
  javascript: {
    lineComments: ['//'],
    blockComment: { start: '/*', end: '*/' },
    quotes: ['`', '"', "'"],
    keywords: JAVASCRIPT_KEYWORDS,
    annotations: true,
  },
  python: {
    lineComments: ['#'],
    quotes: ['"""', "'''", '"', "'"],
    keywords: PYTHON_KEYWORDS,
    annotations: true,
  },
  ruby: {
    lineComments: ['#'],
    quotes: ['"', "'"],
    keywords: RUBY_KEYWORDS,
  },
  shell: {
    lineComments: ['#'],
    quotes: ['"', "'"],
    keywords: SHELL_KEYWORDS,
    variables: true,
  },
  sql: {
    lineComments: ['--'],
    blockComment: { start: '/*', end: '*/' },
    quotes: ["'", '"'],
    keywords: SQL_KEYWORDS,
    caseInsensitiveKeywords: true,
    doubledSingleQuote: true,
  },
  clike: {
    lineComments: ['//'],
    blockComment: { start: '/*', end: '*/' },
    quotes: ['"', "'"],
    keywords: CLIKE_KEYWORDS,
    variables: true,
    annotations: true,
    hashDirective: true,
  },
}
