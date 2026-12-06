'use strict'

// From desktop-client: pnpm exec tsc -p tsconfig.json && node scripts/verify-knowledge-lexical.js
const assert = require('node:assert/strict')
const { splitMarkdown, indexTokens, queryTokens, matchSnippet } = require('../dist/main/search/lexical.js')
const { collectMarkdownHeadings, collectMarkdownHeadingsWithLines } = require('../dist/shared/markdown-outline.js')

function checkLineCoverage(lines, sections, first = 1, eol = '\n') {
  let next = first
  for (const section of sections) {
    assert.equal(section.lineStart, next)
    assert.ok(section.lineEnd >= next)
    assert.equal(section.text, lines.slice(next - 1, section.lineEnd).join(eol))
    next = section.lineEnd + 1
  }
  assert.equal(next, lines.length + 1)
}

// Frontmatter, preamble, skipped levels and slug collisions all share one source coordinate system.
const lines = [
  '\uFEFF---', 'title: |', '  ---', '# 元数据注释', '...',
  '  导言  ', '', '# **雨表**', '  正文\t', '### [[记录|风向]]', '北风。',
  '## 风向', '## 风向-2', '# 终章', '结论', '',
]
const source = lines.join('\r\n')
const outline = [
  { id: 'h-雨表', level: 1, text: '雨表', line: 8 },
  { id: 'h-风向', level: 3, text: '风向', line: 10 },
  { id: 'h-风向-2', level: 2, text: '风向', line: 12 },
  { id: 'h-风向-2-2', level: 2, text: '风向-2', line: 13 },
  { id: 'h-终章', level: 1, text: '终章', line: 14 },
]
assert.deepEqual(collectMarkdownHeadingsWithLines(source), outline)
assert.deepEqual(collectMarkdownHeadings(source), outline.map(({ id, level, text }) => ({ id, level, text })))
const sections = splitMarkdown(source)
checkLineCoverage(lines, sections, 6, '\r\n')
assert.deepEqual(sections.map(s => [s.headingPath, s.headingId, s.lineStart]), [
  [[], null, 6], [['雨表'], 'h-雨表', 8], [['雨表', '风向'], 'h-风向', 10],
  [['雨表', '风向'], 'h-风向-2', 12], [['雨表', '风向-2'], 'h-风向-2-2', 13], [['终章'], 'h-终章', 14],
])
for (const empty of ['', ' \t\r\n', '---\ntags: [rain]\n---\n']) assert.deepEqual(splitMarkdown(empty), [])
for (const body of ['---\ntags: [rain]\n# 有效标题', '序\n---\n横线之间的正文\n---\n# 有效标题']) {
  checkLineCoverage(body.split('\n'), splitMarkdown(body))
  assert.deepEqual(collectMarkdownHeadings(body).map(h => h.text), ['有效标题'])
}

// Force each protected block past a chunk limit. A shorter run, different marker or suffix cannot close it.
const backticks = [
  '  ````ts filename=example', '# 内部标题', '```', '~~~~~', '```` trailing', '',
  ...Array.from({ length: 90 }, (_, i) => `  const value${i} = ${i}`), '   `````\t',
]
const tildes = ['~~~~~ data', '~~~', '``````', '# 仍在围栏中', '  ~~~~~~ ']
const table = [
  '名称\\|别名 | 读数', ':--- | ---:', '# 单元格 | 一',
  ...Array.from({ length: 100 }, (_, i) => `| 观测 ${i} | ${i} |`),
]
const blocks = ['# 观测', '导言', ...backticks, '## 记录', ...tildes, '', ...table, '## 收尾',
  '```invalid`info', '# 在无效围栏之后', '~~~open', '# 未闭合的围栏直至文末']
const blockSource = blocks.join('\n')
const pieces = splitMarkdown(blockSource)
checkLineCoverage(blocks, pieces)
assert.deepEqual(collectMarkdownHeadings(blockSource).map(h => h.text), ['观测', '记录', '收尾', '在无效围栏之后'])
for (const [block, id] of [[backticks, 'h-观测'], [tildes, 'h-记录'], [table, 'h-记录']]) {
  const owners = pieces.filter(s => s.text.includes(block.join('\n')))
  assert.equal(owners.length, 1)
  assert.equal(owners[0].headingId, id)
}

const prose = Array.from({ length: 250 }, (_, i) => `第 ${i} 行，无标题。`)
const plainSections = splitMarkdown(prose.join('\n'))
assert.ok(plainSections.length > 1)
checkLineCoverage(prose, plainSections)
assert.ok(plainSections.every(s => s.headingPath.length === 0 && s.headingId === null))
const longLine = '甲' + '𠮷'.repeat(4000) + '乙'
const fragments = splitMarkdown(longLine)
assert.ok(fragments.length > 1)
assert.equal(fragments.map(s => s.text).join(''), longLine)
assert.ok(fragments.every(s => s.lineStart === 1 && s.lineEnd === 1 && !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(s.text)))

const indexed = indexTokens('CAFE\u0301 鱼骨鱼，𠮷野API_TraceID v12.3.4 HTMLParser7')
for (const token of ['café', '鱼', '骨', '鱼骨', '骨鱼', '𠮷', '𠮷野', 'api_traceid', 'api', 'traceid', 'trace',
  'id', 'v12.3.4', '12.3.4', 'v12', '12', '3', '4', 'htmlparser7', 'html', 'parser', '7']) {
  assert.ok(indexed.includes(token), `missing index token ${token}`)
}
assert.deepEqual(indexTokens('CAFE\u0301_Rose'), indexTokens('CAFÉ_Rose'))
assert.equal(indexed.filter(t => t === '鱼').length, 2)
const separated = indexTokens('甲X乙，丙\n丁')
assert.ok(['甲乙', '乙丙', '丙丁'].every(t => !separated.includes(t)))
assert.deepEqual(queryTokens('𠮷'), ['𠮷'])
assert.deepEqual(queryTokens('钟表'), ['钟表'])
assert.deepEqual(queryTokens('7'), ['7'])
assert.deepEqual(queryTokens('请问，如何？ what IS the'), [])
const question = '请问鲸鱼的潮汐记录和API_TraceID v12.3.4 有关吗？ What is the API_TraceID?'
const terms = queryTokens(question)
for (const term of ['鲸鱼', '潮汐', 'api_traceid', 'v12.3.4']) assert.ok(terms.includes(term), `missing query token ${term}`)
assert.ok(['请问', '的', '有关', '吗', 'what', 'is', 'the'].every(t => !terms.includes(t)))
assert.equal(terms.length, new Set(terms).size)
assert.ok(terms.every(term => indexTokens(question).includes(term)), 'every OR term must be indexable')
const many = queryTokens(Array.from({ length: 100 }, (_, i) => `Channel_${i}`).join(' '))
assert.ok(many.length > 0 && many.length <= 16)
assert.equal(new Set(many).size, many.length)
assert.ok(queryTokens('x'.repeat(1000)).every(t => t.length <= 80))

// Original text and offsets survive canonical composition, non-BMP characters and clipping mid-line.
const answer = '  ' + 'e\u0301𠮷 '.repeat(110) + '记录写作 Cafe\u0301，于清晨核定。'
const evidence = ['# CAFÉ', '示例：CAFÉ', '~~~', 'CAFÉ', '~~~', '', answer].join('\r\n')
const found = matchSnippet(evidence, 40, queryTokens('CAFÉ'), 'CAFÉ')
assert.equal(found.matchLine, 46)
assert.ok(found.snippet.includes('Cafe\u0301') && found.snippet.length <= 160 && answer.includes(found.snippet))
assert.deepEqual(matchSnippet('airport\nport', 8, ['port'], 'port'), { snippet: 'port', matchLine: 9 })
assert.deepEqual(matchSnippet('无命中\n```\nTraceID\n```', 11, ['traceid'], 'TraceID'), { snippet: 'TraceID', matchLine: 13 })
assert.deepEqual(matchSnippet('导言\n山脊气象站启用。', 2, ['山脊气象站'], '启用哪处站点？'), { snippet: '山脊气象站启用。', matchLine: 3 })
assert.deepEqual(matchSnippet('', 9, [], ''), { snippet: '', matchLine: 9 })
console.log('Knowledge lexical verified: source lines, heading ids, protected blocks, Unicode tokens, bounded queries and excerpts.')
