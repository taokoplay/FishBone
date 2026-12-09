'use strict'

/**
 * 文档内查找的纯逻辑验证：大小写、重叠、空查询、中文、上限。
 * 运行前先 `pnpm run build`（需要 dist/shared/text-find.js）。
 */

const assert = require('assert')
const { findMatchOffsets, FIND_MATCH_LIMIT } = require('../dist/shared/text-find.js')

/* 大小写不敏感 */
assert.deepStrictEqual(findMatchOffsets('Hello hello HELLO', 'hello'), [
  { start: 0, end: 5 },
  { start: 6, end: 11 },
  { start: 12, end: 17 },
])

/* 不重叠：「aa」在「aaa」里只算一处，从结尾继续 */
assert.deepStrictEqual(findMatchOffsets('aaa', 'aa'), [{ start: 0, end: 2 }])

/* 空查询 / 纯空白 */
assert.deepStrictEqual(findMatchOffsets('abc', ''), [])
assert.deepStrictEqual(findMatchOffsets('abc', '   '), [])
assert.deepStrictEqual(findMatchOffsets('', 'abc'), [])

/* 中文与跨行 */
assert.deepStrictEqual(findMatchOffsets('车本本的管理后台', '管理'), [{ start: 4, end: 6 }])
assert.deepStrictEqual(findMatchOffsets('foo\nbar', 'o\nb'), [{ start: 2, end: 5 }])

/* 查询词自动去掉首尾空白 */
assert.deepStrictEqual(findMatchOffsets('a b c', ' b '), [{ start: 2, end: 3 }])

/* 命中上限：极端文件不产生无限 Range */
const long = 'a'.repeat(FIND_MATCH_LIMIT + 50)
assert.strictEqual(findMatchOffsets(long, 'a').length, FIND_MATCH_LIMIT)

console.log('verify-find-offsets: OK')
