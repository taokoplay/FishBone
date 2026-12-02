'use strict'

/* 只读自检规则断言：node scripts/verify-document-audit.js（需先 build） */
const assert = require('assert')
const { auditDocument, findDuplicates, findBrokenLinks, auditDocuments } = require('../dist/main/mcp/mcp-document-audit.js')

const today = new Date('2026-12-02T00:00:00Z')
const options = { staleDays: 180, today }
const codes = (issues) => issues.map((issue) => issue.code)

// 1. 合规文档：不缺任何项
const good = `# 数据库设计 · 任务

> 适用范围：任务、版本与附件读写　适用版本：v0.1.9　最后核验：2026-11-30

## 1. 概览
- 存储：SQLite

| 字段 | 类型 | 说明 |
|---|---|---|
| id | TEXT | 主键 |
`
assert.deepStrictEqual(codes(auditDocument({ path: '技术方案/数据库设计.md', title: '数据库设计 · 任务', content: good }, options)), [])

// 2. 空壳
assert.ok(codes(auditDocument({ path: 'a.md', title: 'a', content: '# a' }, options)).includes('empty'))

// 3. 缺三件元信息
const bare = '# 随便写写\n\n## 一节\n这段说明有点短。'.repeat(6)
assert.deepStrictEqual(
  codes(auditDocument({ path: 'b.md', title: 'b', content: bare }, options)).filter((code) => code.startsWith('missing')),
  ['missing_scope', 'missing_version', 'missing_verified'],
)

// 4. 日期格式错误 + 过期
const badDate = `# 复盘\n\n> 适用范围：发版　适用版本：v1　最后核验：2026/11/30\n\n## 结论\n${'内容。'.repeat(40)}`
assert.ok(codes(auditDocument({ path: 'c.md', title: 'c', content: badDate }, options)).includes('invalid_verified'))
const stale = `# 旧复盘\n\n> 适用范围：发版　适用版本：v1　最后核验：2026-01-01\n\n## 结论\n${'内容。'.repeat(40)}`
assert.ok(codes(auditDocument({ path: 'd.md', title: 'd', content: stale }, options)).includes('stale'))

// 5. 结构化内容但没有表格
const noTable = `# 接口说明\n\n> 适用范围：接口　适用版本：v1　最后核验：2026-12-01\n\n## 请求参数\n这里有字段说明但没有表格。${'补充。'.repeat(20)}`
assert.ok(codes(auditDocument({ path: 'e.md', title: 'e', content: noTable }, options)).includes('missing_table'))

// 6. 超长 + 代码过多
const longContent = `# 长文\n\n> 适用范围：x　适用版本：v1　最后核验：2026-12-01\n\n${'| a | b |\n|---|---|\n'.repeat(4)}${'正文。\n'.repeat(520)}\`\`\`js\n${'const a = 1\n'.repeat(70)}\`\`\``
const longCodes = codes(auditDocument({ path: 'f.md', title: 'f', content: longContent }, options))
assert.ok(longCodes.includes('too_long'))
assert.ok(longCodes.includes('code_flood'))

// 7. 重复：同名不同路径 + 开头一致
const shared = `# 同一篇\n\n> 适用范围：x　适用版本：v1　最后核验：2026-12-01\n\n## 结论\n${'重复的开头内容。'.repeat(20)}`
const duplicates = findDuplicates([
  { path: '需求说明/同一篇.md', title: '同一篇', content: shared },
  { path: '技术方案/同一篇.md', title: '同一篇', content: shared },
])
assert.ok(duplicates.some((group) => group.reason === 'same_title'))
assert.ok(duplicates.some((group) => group.reason === 'same_opening'))

// 8. 断链：只认库内标题/路径，外链与非文档名不误报
const linker = `# 链接页\n\n> 适用范围：x　适用版本：v1　最后核验：2026-12-01\n\n## 引用\n- [[需求说明/同一篇]]\n- [[不存在的文档]]\n- [[https://example.com|外链]]\n`
const broken = findBrokenLinks([
  { path: '需求说明/同一篇.md', title: '同一篇', content: shared },
  { path: '链接页.md', title: '链接页', content: linker },
])
assert.deepStrictEqual(broken, [{ from: '链接页.md', target: '不存在的文档' }])

// 9. 汇总：计数与只列有问题的文档
const report = auditDocuments([
  { path: '需求说明/同一篇.md', title: '同一篇', content: shared },
  { path: '空.md', title: '空', content: '# 空' },
], options)
assert.equal(report.scanned, 2)
assert.ok(report.counts.error >= 1)
assert.equal(report.documents.length, 1, '合规文档不应出现在 documents 里')
assert.equal(report.documents[0].path, '空.md')

console.log('document audit rules passed: meta, empty, table, stale, long, code, duplicates, broken links, summary')
