#!/usr/bin/env node
/* 版本内容介绍摘要与去格式（dist/shared/version-notes.js）：
   Obsidian 原文 / 三段式 / 纯标题 / HTML 图片 / 截断 都要能出一行可读摘要 */
const assert = require('node:assert')
const { summarizeVersionNotes, stripNotesFormatting } = require('../dist/shared/version-notes.js')

/* 1. Obsidian 原文：跳过标题与表格，取首段正文 */
const obsidian = [
  '## 主 App 工程记录',
  '',
  '主目标 Release 配置的 Bundle ID 为 `com.app.parsingbook`。日期为对应构建号首次出现的提交日期。发布记录待 App Store Connect 核验。',
  '',
  '| Build | 提交日期 | Git 提交 |',
  '| --- | --- | --- |',
  '| 4 | 2026-02-27 | `b4bb960ef` |',
].join('\n')
const summary = summarizeVersionNotes(obsidian)
assert(summary.startsWith('主目标 Release 配置'), `摘要应取正文，实际：${summary}`)
assert(!summary.includes('|'), '摘要不应包含表格')
assert(!summary.includes('#'), '摘要不应包含标题符号')

/* 2. 三段式：标签 + 第一条 */
assert.equal(summarizeVersionNotes('新增\n- 增加自定义字体\n\n优化\n- 排版更快'), '新增：增加自定义字体')

/* 3. 只有标题时退回标题文字 */
assert.equal(summarizeVersionNotes('## App Store 发布核对'), 'App Store 发布核对')

/* 4. frontmatter / HTML / 图片 / 链接 / 双链 都不该出现在摘要里 */
const noisy = [
  '---',
  'tags: [版本]',
  '---',
  '<img src="https://example.com/a.png">',
  '![封面](cover.png)',
  '见 [商品页](https://apps.apple.com/x) 与 [[版本管理/2.6.x|2.6.x 记录]]',
].join('\n')
const clean = summarizeVersionNotes(noisy)
assert(!/tags:|<img|!\[|\]\(|\[\[/.test(clean), `摘要仍带结构：${clean}`)
assert(clean.includes('商品页') && clean.includes('2.6.x 记录'), `摘要应保留链接文字：${clean}`)

/* 5. 超长截断 */
const long = '极长的版本说明'.repeat(40)
const truncated = summarizeVersionNotes(long, 20)
assert(truncated.length <= 20 && truncated.endsWith('…'), `截断异常：${truncated}`)

/* 6. 空值 */
assert.equal(summarizeVersionNotes(''), '')
assert.equal(summarizeVersionNotes(null), '')
assert.equal(summarizeVersionNotes('   \n\n '), '')

/* 7. 去格式保留段落结构，只去掉链接/图片/HTML；行内标记由摘要函数再清 */
const stripped = stripNotesFormatting('## 标题\n\n正文 [链接](https://a.com) 与 <b>标签</b>')
assert(stripped.includes('## 标题') && stripped.includes('链接') && !stripped.includes('https://') && !stripped.includes('<b>'), '去格式应保留标题与文字、去掉链接与 HTML')
assert.equal(summarizeVersionNotes('**重要** 更新'), '重要 更新', '摘要应去掉行内强调标记')

console.log('version notes summary passed')
