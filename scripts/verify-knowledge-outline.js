'use strict'

const assert = require('assert')
const { collectMarkdownHeadings } = require('../dist/shared/markdown-outline.js')

const source = [
  '# 一级标题',
  '',
  '```js',
  '# 代码块里的井号不是标题',
  '```',
  '',
  '## 二级 **强调** 与 [[目标|别名]]',
  '',
  '### `code` 标题',
  '',
  '## 二级 **强调** 与 [[目标|别名]]',
  '',
  '## 未命名 ###',
  '',
  '## ',
].join('\n')

const headings = collectMarkdownHeadings(source)
assert.deepStrictEqual(headings, [
  { id: 'h-一级标题', level: 1, text: '一级标题' },
  { id: 'h-二级-强调-与-别名', level: 2, text: '二级 强调 与 别名' },
  { id: 'h-code-标题', level: 3, text: 'code 标题' },
  { id: 'h-二级-强调-与-别名-2', level: 2, text: '二级 强调 与 别名' },
  { id: 'h-未命名', level: 2, text: '未命名' },
  { id: 'h-未命名标题', level: 2, text: '未命名标题' },
])

assert.deepStrictEqual(collectMarkdownHeadings('正文没有标题'), [])
console.log('Knowledge outline verified: fenced code ignored, inline markdown stripped, duplicate ids suffixed, empty headings safely named.')
