'use strict'

/**
 * 纯文本 / 源码预览的纯逻辑验证：
 * 扩展名分类、多语言 token 不丢字符、YAML/JSON/Swift/HTML 等关键语法识别。
 * 运行前先 `pnpm run build`（需要 dist/shared/text-highlight/ 与 dist/shared/file-types.js）。
 */

const assert = require('assert')
const {
  highlightTextLine, highlightTextLines,
  TEXT_PREVIEW_MAX_BYTES, TEXT_PREVIEW_MAX_LINES,
} = require('../dist/shared/text-highlight/index.js')
const {
  fileKindForExt, isTextFileExt, previewModeForPath, textLanguage,
  VAULT_FILE_TYPES, vaultFileTypeForExt, vaultFileTypeForPath,
} = require('../dist/shared/file-types.js')

/* ── 扩展名分类 ── */
const TEXT_EXTS = [
  '.yaml', '.yml', '.json', '.jsonc', '.json5', '.jsonl', '.ndjson',
  '.toml', '.ini', '.conf', '.cfg', '.properties', '.xml', '.txt', '.log',
  '.html', '.htm', '.xhtml', '.css', '.scss', '.less',
  '.swift', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py', '.rb',
  '.sh', '.bash', '.zsh', '.sql', '.c', '.h', '.cc', '.cpp', '.hpp', '.m', '.mm',
  '.cs', '.java', '.kt', '.kts', '.go', '.rs', '.dart', '.scala', '.php',
  '.YAML', '.SWIFT', '.HTML',
]
for (const ext of TEXT_EXTS) {
  assert.strictEqual(isTextFileExt(ext), true, `${ext} 应可预览`)
}
for (const ext of ['.md', '.png', '.jpg', '.jpeg', '.mp4', '.pdf', '.exe', '', '.mdown', '.svg', '.heic', '.woff2']) {
  assert.strictEqual(isTextFileExt(ext), false, `${ext} 不应归为文本预览`)
}

/* ── 语言映射 ── */
const LANGUAGE_PAIRS = {
  '.yaml': 'yaml', '.yml': 'yaml',
  '.json': 'json', '.jsonc': 'json',
  '.html': 'html', '.htm': 'html', '.xml': 'html',
  '.css': 'css', '.scss': 'css',
  '.swift': 'swift',
  '.js': 'javascript', '.ts': 'javascript', '.tsx': 'javascript',
  '.py': 'python', '.rb': 'ruby', '.sh': 'shell', '.sql': 'sql',
  '.c': 'clike', '.cpp': 'clike', '.java': 'clike', '.go': 'clike', '.rs': 'clike',
  '.toml': 'toml', '.ini': 'ini', '.conf': 'ini',
  '.txt': 'text', '.log': 'text',
}
for (const [ext, language] of Object.entries(LANGUAGE_PAIRS)) {
  assert.strictEqual(textLanguage(ext), language, `${ext} 应使用 ${language} 高亮`)
}
assert.strictEqual(textLanguage('.YML'), 'yaml')
assert.strictEqual(textLanguage('.unknown'), 'text')
assert.strictEqual(TEXT_PREVIEW_MAX_BYTES, 2 * 1024 * 1024)
assert.strictEqual(TEXT_PREVIEW_MAX_LINES, 3000)

/* ── 文件类型注册表：扩展名唯一、种类/预览模式可查 ── */
const seenExtensions = new Map()
for (const type of VAULT_FILE_TYPES) {
  for (const ext of type.extensions) {
    assert.ok(!seenExtensions.has(ext), `扩展名 ${ext} 被重复注册`)
    seenExtensions.set(ext, type.id)
  }
}
assert.strictEqual(vaultFileTypeForExt('.HTML')?.id, 'html', '扩展名大小写归一')
assert.strictEqual(vaultFileTypeForPath('a/b/ProjectCard.swift')?.id, 'swift')
assert.strictEqual(vaultFileTypeForPath('a\\b\\index.html')?.id, 'html', '兼容 Windows 路径')
assert.strictEqual(vaultFileTypeForPath('README.md')?.preview, 'markdown')
assert.strictEqual(previewModeForPath('x/index.html'), 'page')
assert.strictEqual(previewModeForPath('x/config.yaml'), 'text')
assert.strictEqual(fileKindForExt('.png'), 'image')
assert.strictEqual(fileKindForExt('.mp4'), 'video')
assert.strictEqual(fileKindForExt('.md'), 'doc')
assert.strictEqual(fileKindForExt('.unknown'), 'other')
assert.strictEqual(isTextFileExt('.xhtml'), true)

/* PDF / Office：二进制 page 预览，不按文本读取 */
for (const ext of ['.pdf', '.docx', '.xlsx', '.xls', '.pptx']) {
  const type = vaultFileTypeForExt(ext)
  assert.ok(type, `${ext} 应已注册`)
  assert.strictEqual(type.kind, 'other', `${ext} 不应进入文本阅读器`)
  assert.strictEqual(type.preview, 'page', `${ext} 应走 page 预览`)
  assert.strictEqual(type.source, false, `${ext} 不提供源码视图`)
  assert.strictEqual(isTextFileExt(ext), false, `${ext} 不是文本文件`)
  assert.strictEqual(previewModeForPath(`a/b${ext}`), 'page')
}
assert.strictEqual(fileKindForExt('.pdf'), 'other')
assert.strictEqual(textLanguage('.pdf'), 'text')

/* ── 所有语言：高亮只做标记，绝不丢字符 ── */
const FIXTURES = {
  yaml: [
    '# 部署配置',
    'name: fishbone',
    '- name: build',
    '  version: 1.0.0',
    '  port: 8080',
    '  enabled: true',
    'url: https://example.com/path#anchor',
    'quote: "a # b" # 行内注释',
    "single: 'it''s ok'",
    'description: |',
    '12:30 会议',
    'http://example.com:8080',
    '---',
    '...',
    '',
    '   ',
    'key:',
    '  - - nested: value',
  ],
  json: [
    '  "name": "fishbone",',
    '  "count": 3,',
    '  "url": "https://example.com/a//b",',
    '  "enabled": true, // 行内注释',
    '  "nested": { "a": "b // c" }',
    '  // 整行注释',
    '  "empty": ""',
    '{',
    '}',
    '',
  ],
  swift: [
    'import SwiftUI',
    '',
    'struct ProjectView: View {',
    '  @State private var count = 0',
    '  let name = "FishBone" // 名称',
    '  /* 多行注释',
    '     第二行',
    '     结束 */ let url = "https://example.com"',
    '  #if DEBUG',
    '  print("debug")',
    '  #endif',
    '}',
  ],
  html: [
    '<!DOCTYPE html>',
    '<div class="card" data-id="1">',
    '  <!-- 配置',
    '       第二行 -->',
    '  <p>Fish &amp; Bone</p>',
    '  <br />',
    '</div>',
  ],
  css: [
    '/* 主题',
    '   第二行 */',
    '.card:hover {',
    '  color: #fff;',
    '  width: 100px;',
    '  background: url("a.png");',
    '}',
    '@media (min-width: 600px) {',
    '  .card { display: none !important; }',
    '}',
  ],
  javascript: [
    'const answer = 42;',
    '// 行注释',
    '/* 块注释',
    '   第二行 */',
    'const url = "https://example.com/a//b";',
    'const tpl = `hello',
    'world`;',
    'export default function main() {',
    '  return answer;',
    '}',
  ],
  python: [
    'import os',
    'def greet(name):',
    '    """多行字符串',
    '    第二行"""',
    '    return f"hi {name}"  # 注释',
  ],
  ruby: [
    'class Project',
    '  def initialize(name)',
    '    @name = name # 名称',
    '  end',
    'end',
  ],
  shell: [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    'export path=$PATH:/usr/bin',
    'echo "hello $USER"',
  ],
  sql: [
    'SELECT id, name FROM users WHERE id = 1;',
    "INSERT INTO users (name) VALUES ('it''s ok');",
    '-- 注释',
  ],
  clike: [
    '#include <stdio.h>',
    'class Project {',
    '  public static void main(String[] args) {',
    '    printf("hi");',
    '  }',
    '}',
  ],
  toml: [
    '# 配置',
    '[server]',
    'port = 8080',
    'name = "fishbone" # 名称',
  ],
  ini: [
    '; 配置',
    '[server]',
    'port = 8080',
    'name: fishbone ; 名称',
  ],
  text: ['普通文本', 'https://example.com/a//b'],
}

for (const [language, lines] of Object.entries(FIXTURES)) {
  const rows = highlightTextLines(lines, language)
  assert.strictEqual(rows.length, lines.length, `${language} 行数不一致`)
  lines.forEach((line, index) => {
    const tokens = rows[index]
    assert.strictEqual(
      tokens.map((token) => token.text).join(''),
      line,
      `${language} 多行高亮丢字符：${JSON.stringify(line)}`,
    )
    assert.ok(tokens.every((token) => token.text.length > 0), `${language} 出现空 token`)
    assert.strictEqual(
      highlightTextLine(line, language).map((token) => token.text).join(''),
      line,
      `${language} 单行高亮丢字符：${JSON.stringify(line)}`,
    )
  })
}
assert.deepStrictEqual(highlightTextLine('', 'yaml'), [])
assert.deepStrictEqual(highlightTextLine('', 'swift'), [])

/* ── YAML ── */
const kinds = (line) => highlightTextLine(line, 'yaml').map((token) => [token.kind, token.text])
assert.deepStrictEqual(kinds('# 部署配置'), [['comment', '# 部署配置']])
assert.deepStrictEqual(kinds('name: fishbone'), [['key', 'name'], ['punct', ':'], ['string', ' fishbone']])
assert.deepStrictEqual(kinds('- name: build'), [['punct', '- '], ['key', 'name'], ['punct', ':'], ['string', ' build']])
assert.deepStrictEqual(kinds('---'), [['punct', '---']])
assert.deepStrictEqual(kinds('key:'), [['key', 'key'], ['punct', ':']])
assert.deepStrictEqual(kinds('-'), [['punct', '-']])
assert.deepStrictEqual(kinds('version: 1.0.0'), [['key', 'version'], ['punct', ':'], ['string', ' 1.0.0']])
assert.deepStrictEqual(kinds('port: 8080'), [['key', 'port'], ['punct', ':'], ['plain', ' '], ['number', '8080']])
assert.deepStrictEqual(kinds('enabled: true'), [['key', 'enabled'], ['punct', ':'], ['plain', ' '], ['keyword', 'true']])
assert.deepStrictEqual(kinds('debug: "false"'), [['key', 'debug'], ['punct', ':'], ['plain', ' '], ['string', '"false"']])
assert.deepStrictEqual(kinds('image: ghcr.io/taokoplay/fishbone:0.1.7'), [
  ['key', 'image'], ['punct', ':'], ['string', ' ghcr.io/taokoplay/fishbone:0.1.7'],
])
assert.deepStrictEqual(kinds('anchor: &default'), [
  ['key', 'anchor'], ['punct', ':'], ['plain', ' '], ['anchor', '&default'],
])
assert.deepStrictEqual(kinds('alias: *default'), [
  ['key', 'alias'], ['punct', ':'], ['plain', ' '], ['anchor', '*default'],
])
assert.deepStrictEqual(kinds('tagged: !!str 123'), [
  ['key', 'tagged'], ['punct', ':'], ['plain', ' '], ['tag', '!!str'], ['plain', ' '], ['number', '123'],
])
assert.deepStrictEqual(kinds('description: |'), [
  ['key', 'description'], ['punct', ':'], ['plain', ' '], ['keyword', '|'],
])
assert.deepStrictEqual(kinds('flow: [a, b]'), [
  ['key', 'flow'], ['punct', ':'], ['plain', ' '], ['punct', '['], ['string', 'a'],
  ['punct', ','], ['string', ' b'], ['punct', ']'],
])
assert.ok(!kinds('12:30 会议').some(([kind]) => kind === 'key'))
assert.ok(!kinds('http://example.com:8080').some(([kind]) => kind === 'key'))
const quoted = kinds('quote: "a # b" # 行内注释')
assert.deepStrictEqual(quoted.slice(0, 2), [['key', 'quote'], ['punct', ':']])
assert.deepStrictEqual(quoted[3], ['string', '"a # b"'])
assert.deepStrictEqual(quoted[quoted.length - 1], ['comment', '# 行内注释'])
const url = kinds('url: https://example.com/path#anchor')
assert.strictEqual(url[url.length - 1][0], 'string')

/* ── JSON ── */
const jsonKinds = (line) => highlightTextLine(line, 'json').map((token) => [token.kind, token.text])
assert.deepStrictEqual(jsonKinds('  "name": "fishbone",'), [
  ['plain', '  '], ['key', '"name"'], ['punct', ':'], ['plain', ' '], ['string', '"fishbone"'], ['punct', ','],
])
assert.deepStrictEqual(jsonKinds('  "count": 3,'), [
  ['plain', '  '], ['key', '"count"'], ['punct', ':'], ['plain', ' '], ['number', '3'], ['punct', ','],
])
const jsonBool = jsonKinds('  "enabled": true,')
assert.deepStrictEqual(jsonBool[4], ['keyword', 'true'])
const jsonComment = jsonKinds('  "enabled": true, // 行内注释')
assert.deepStrictEqual(jsonComment[jsonComment.length - 1], ['comment', '// 行内注释'])
const jsonInString = jsonKinds('  "url": "https://example.com/a//b",')
assert.ok(jsonInString.every(([kind]) => kind !== 'comment'), '字符串里的 // 不应成为注释')

const minified = '{"a":1,"b":[true,"x"],"c":{"d":null}}'
const minifiedTokens = highlightTextLine(minified, 'json')
assert.strictEqual(minifiedTokens.map((token) => token.text).join(''), minified)
assert.deepStrictEqual(minifiedTokens.filter((token) => token.kind === 'key').map((token) => token.text), ['"a"', '"b"', '"c"', '"d"'])
assert.deepStrictEqual(minifiedTokens.filter((token) => token.kind === 'number').map((token) => token.text), ['1'])
assert.deepStrictEqual(minifiedTokens.filter((token) => token.kind === 'keyword').map((token) => token.text), ['true', 'null'])
assert.deepStrictEqual(minifiedTokens.filter((token) => token.kind === 'string').map((token) => token.text), ['"x"'])

/* ── Swift ── */
const swiftKinds = (line) => highlightTextLine(line, 'swift').map((token) => [token.kind, token.text])
assert.deepStrictEqual(swiftKinds('let name = "FishBone" // 名称'), [
  ['keyword', 'let'], ['plain', ' name = '], ['string', '"FishBone"'], ['plain', ' '], ['comment', '// 名称'],
])
assert.deepStrictEqual(swiftKinds('struct ProjectView: View {'), [
  ['keyword', 'struct'], ['plain', ' '], ['type', 'ProjectView'], ['plain', ': '], ['type', 'View'], ['plain', ' '], ['punct', '{'],
])
assert.deepStrictEqual(swiftKinds('@State private var count = 0'), [
  ['keyword', '@State'], ['plain', ' '], ['keyword', 'private'], ['plain', ' '],
  ['keyword', 'var'], ['plain', ' count = '], ['number', '0'],
])
const swiftComment = highlightTextLines(['/* 开始', '中间', '结束 */ let x = 1'], 'swift')
assert.deepStrictEqual(swiftComment[0].map((token) => [token.kind, token.text]), [['comment', '/* 开始']])
assert.deepStrictEqual(swiftComment[1].map((token) => [token.kind, token.text]), [['comment', '中间']])
assert.deepStrictEqual(swiftComment[2].map((token) => token.kind), ['comment', 'plain', 'keyword', 'plain', 'number'])

/* ── HTML / XML ── */
const htmlKinds = (line) => highlightTextLine(line, 'html').map((token) => [token.kind, token.text])
assert.deepStrictEqual(htmlKinds('<div class="card" data-id="1">'), [
  ['punct', '<'], ['tag', 'div'], ['plain', ' '], ['key', 'class'], ['punct', '='], ['string', '"card"'],
  ['plain', ' '], ['key', 'data-id'], ['punct', '='], ['string', '"1"'], ['punct', '>'],
])
assert.deepStrictEqual(htmlKinds('<br />'), [['punct', '<'], ['tag', 'br'], ['plain', ' '], ['punct', '/>']])
assert.deepStrictEqual(htmlKinds('<!-- 配置 -->'), [['comment', '<!-- 配置 -->']])
const htmlComment = highlightTextLines(['<!-- 开始', '中间的注释', '结束 --><p>x</p>'], 'html')
assert.strictEqual(htmlComment[0].every((token) => token.kind === 'comment'), true)
assert.strictEqual(htmlComment[1].every((token) => token.kind === 'comment'), true)
assert.deepStrictEqual(htmlComment[2].map((token) => token.kind), ['comment', 'punct', 'tag', 'punct', 'plain', 'punct', 'tag', 'punct'])
const htmlEntity = htmlKinds('<p>Fish &amp; Bone</p>')
assert.deepStrictEqual(htmlEntity[4], ['anchor', '&amp;'])

/* ── CSS ── */
const cssKinds = (line) => highlightTextLine(line, 'css').map((token) => [token.kind, token.text])
assert.deepStrictEqual(cssKinds('.card { color: #fff; }'), [
  ['punct', '.'], ['type', 'card'], ['plain', ' '], ['punct', '{'], ['plain', ' '],
  ['key', 'color'], ['punct', ':'], ['plain', ' '], ['number', '#fff'],
  ['punct', ';'], ['plain', ' '], ['punct', '}'],
])
assert.deepStrictEqual(cssKinds('@media (min-width: 600px) {').slice(0, 3), [
  ['keyword', '@media'], ['plain', ' '], ['punct', '('],
])
const cssComment = highlightTextLines(['/* 主题', '第二行 */ .card {'], 'css')
assert.strictEqual(cssComment[0].every((token) => token.kind === 'comment'), true)
assert.strictEqual(cssComment[1][0].kind, 'comment')

/* ── TOML / INI ── */
const tomlKinds = (line) => highlightTextLine(line, 'toml').map((token) => [token.kind, token.text])
assert.deepStrictEqual(tomlKinds('[server]'), [['punct', '['], ['key', 'server'], ['punct', ']']])
assert.deepStrictEqual(tomlKinds('port = 8080'), [
  ['key', 'port'], ['plain', ' '], ['punct', '='], ['plain', ' '], ['number', '8080'],
])
assert.deepStrictEqual(tomlKinds('name = "fishbone" # 名称'), [
  ['key', 'name'], ['plain', ' '], ['punct', '='], ['plain', ' '], ['string', '"fishbone"'], ['plain', ' '], ['comment', '# 名称'],
])
const iniKinds = (line) => highlightTextLine(line, 'ini').map((token) => [token.kind, token.text])
assert.deepStrictEqual(iniKinds('port: 8080 ; 端口'), [
  ['key', 'port'], ['punct', ':'], ['plain', ' '], ['number', '8080'], ['plain', ' '], ['comment', '; 端口'],
])

/* ── JS / Python / Shell / SQL / C-like 基础断言 ── */
const jsKinds = (line) => highlightTextLine(line, 'javascript').map((token) => [token.kind, token.text])
assert.deepStrictEqual(jsKinds('const answer = 42;'), [
  ['keyword', 'const'], ['plain', ' answer = '], ['number', '42'], ['punct', ';'],
])
const pythonKinds = (line) => highlightTextLine(line, 'python').map((token) => [token.kind, token.text])
assert.deepStrictEqual(pythonKinds('def greet(name):')[0], ['keyword', 'def'])
const shellKinds = (line) => highlightTextLine(line, 'shell').map((token) => [token.kind, token.text])
assert.deepStrictEqual(shellKinds('echo "hello $USER"'), [
  ['keyword', 'echo'], ['plain', ' '], ['string', '"hello $USER"'],
])
const sqlKinds = (line) => highlightTextLine(line, 'sql').map((token) => [token.kind, token.text])
assert.strictEqual(sqlKinds('SELECT id FROM users')[0][0], 'keyword')
assert.strictEqual(sqlKinds('select id from users')[0][0], 'keyword')
const cKinds = (line) => highlightTextLine(line, 'clike').map((token) => [token.kind, token.text])
assert.deepStrictEqual(cKinds('class Project {'), [
  ['keyword', 'class'], ['plain', ' '], ['type', 'Project'], ['plain', ' '], ['punct', '{'],
])
assert.strictEqual(cKinds('#include <stdio.h>')[0][0], 'keyword')

console.log('Text preview verified: extensions classified; 14 preview languages keep every character; YAML/JSON/Swift/HTML/CSS/TOML tokens detected; multi-line comments and strings stay colored.')

/* ── 超长单行：退化为普通文本，避免生成上万个 span ── */
const hugeLine = `const value = ${'1'.repeat(20000)};`
assert.deepStrictEqual(highlightTextLine(hugeLine, 'javascript'), [{ text: hugeLine, kind: 'plain' }])
assert.deepStrictEqual(highlightTextLines([hugeLine], 'javascript')[0], [{ text: hugeLine, kind: 'plain' }])
