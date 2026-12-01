'use strict'

const assert = require('assert')
const { resolveMediaCandidates } = require('../dist/shared/media-path.js')

assert.deepStrictEqual(
  resolveMediaCandidates('01 产品/FishBone 产品说明.md', 'assets/screenshots/01-overview.png'),
  ['01 产品/assets/screenshots/01-overview.png', 'assets/screenshots/01-overview.png'],
  '文档相对路径优先，同时保留 Vault 根回退',
)
assert.deepStrictEqual(
  resolveMediaCandidates('A/B/doc.md', '../assets/x.png'),
  ['A/assets/x.png', 'assets/x.png'],
  '支持 ../ 相对路径',
)
assert.deepStrictEqual(
  resolveMediaCandidates('README.md', 'assets/x.png'),
  ['assets/x.png'],
  '根目录文档去重',
)
assert.deepStrictEqual(
  resolveMediaCandidates('01 产品/doc.md', '/assets/x.png'),
  ['assets/x.png'],
  '以 / 开头只按 Vault 根解析',
)
assert.deepStrictEqual(
  resolveMediaCandidates('01 产品/doc.md', 'assets\\shots\\a%20b.png'),
  ['01 产品/assets/shots/a b.png', 'assets/shots/a b.png'],
  '反斜杠与 URL 编码兼容',
)
assert.deepStrictEqual(
  resolveMediaCandidates('A/doc.md', '../../../etc/passwd'),
  ['etc/passwd'],
  '../ 不会越出 Vault 根',
)
console.log('Media paths verified: document-relative first, vault root fallback, ../ clamped, encoding normalized.')
