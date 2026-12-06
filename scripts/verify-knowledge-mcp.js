'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')

/** Invoked with the connected MCP client and temporary profile created by eval-search.js. */
async function run({ client, database, vault, permissions, profile }) {
  const fixture = await fs.mkdtemp(path.join(profile, 'knowledge-mcp-'))
  const localRoots = new Set([path.resolve(profile), await fs.realpath(profile)])
  const projects = []
  async function project(name, files) {
    const id = database.createProject({ name }, { seedSampleData: false }).id
    projects.push(id)
    const root = path.join(fixture, id)
    for (const [relative, content] of Object.entries(files)) {
      const target = path.join(root, relative)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, content, { flag: 'wx' })
    }
    await vault.bind(id, root)
    return id
  }
  async function call(name, args, expectError = false) {
    const response = await client.callTool({ name, arguments: args })
    const raw = response.content.filter((part) => part.type === 'text').map((part) => part.text).join('\n')
    for (const root of localRoots) {
      for (const prefix of [root, root.split(path.sep).join('/')]) {
        assert.ok(!raw.includes(prefix) && !raw.includes(JSON.stringify(prefix).slice(1, -1)), `${name} exposed a local path`)
      }
    }
    assert.equal(Boolean(response.isError), expectError, name)
    return expectError ? raw : response.structuredContent ?? JSON.parse(raw)
  }
  async function search(project, query, limit = 8) {
    const result = await call('search_knowledge', { project, query, limit })
    assert.equal(result.count, result.hits.length)
    assert.ok(result.count <= limit)
    for (const hit of result.hits) {
      assert.equal(hit.projectId, project)
      assert.ok(hit.path && !path.posix.isAbsolute(hit.path) && !path.win32.isAbsolute(hit.path))
    }
    return result.hits
  }
  const paths = (hits) => [...new Set(hits.map((hit) => hit.path))].sort()
  async function status(project, expectedDocs) {
    const info = await call('knowledge_index_status', { project })
    assert.ok(['fts5', 'scan'].includes(info.mode))
    if (info.mode === 'fts5') assert.equal(info.docs, expectedDocs)
    else assert.deepEqual([info.docs, info.chunks, info.lastIndexedAt], [0, 0, null])
    return info
  }
  const file = '指南/手册.md'
  const lockedFile = '单篇.md'
  const nested = '归档/子组/明细.md'
  const writeLocked = '可读.md'
  const common = 'vulpecula'
  const lines = [
    '---', 'fixture: sample', '---', '# 发布手册', '```md', '## 围栏里的示例', '```',
    '## 验收步骤', '### 离线回读', '', `limerence ${common} 恢复后应保留书签。`, '下一行是验收结果。',
    '### 离线回读', '第二轮单独记录。', '',
  ]
  const content = lines.join('\r\n')
  try {
    const a = await project('知识 MCP 甲', {
      [file]: content, [lockedFile]: `# 单篇标题\nzirconium ${common}`,
      [nested]: `# 子组标题\nvelarium ${common}`, [writeLocked]: `# 可读标题\npyroxene ${common}`,
    })
    const b = await project('知识 MCP 乙', {
      [file]: `# 乙方手册\norichalcum ${common}`, '乙专篇.md': '# 乙方附录\nquasar',
    })
    const { tools } = await client.listTools()
    for (const name of ['search_knowledge', 'knowledge_index_status', 'outline_document', 'read_document']) {
      assert.equal(tools.find((tool) => tool.name === name)?.annotations?.readOnlyHint, true, name)
    }
    assert.match(client.getInstructions(), /search_knowledge/)
    assert.match(tools.find((tool) => tool.name === 'search_documents').description, /search_knowledge/)

    const [hit] = await search(a, 'limerence', 1)
    assert.equal(hit?.path, file, 'match text appears only in the body')
    assert.deepEqual(hit.headingPath, ['发布手册', '验收步骤', '离线回读'])
    assert.equal(hit.matchLine, 11)
    assert.match(hit.snippet, /limerence/)
    assert.ok(lines[hit.matchLine - 1].includes(hit.snippet))
    const [start, end] = hit.lineRange
    assert.ok(start >= 1 && start <= hit.matchLine && end >= hit.matchLine && end <= lines.length)
    const doc = { project: a, path: file }
    const full = await call('read_document', doc)
    assert.deepEqual(Object.keys(full).sort(), ['content', 'path', 'revision', 'size', 'updatedAt'])
    assert.equal(full.content, content)
    assert.equal(full.revision, hit.revision)
    const outline = await call('outline_document', doc)
    assert.equal(outline.revision, full.revision)
    assert.equal(outline.path, file)
    assert.deepEqual(outline.headings.map(({ level, text, line }) => [level, text, line]), [
      [1, '发布手册', 4], [2, '验收步骤', 8], [3, '离线回读', 9], [3, '离线回读', 13],
    ])
    assert.equal(hit.headingId, outline.headings[2].id)
    assert.notEqual(outline.headings[2].id, outline.headings[3].id)
    const page = await call('read_document', { ...doc, offset: start, limit: end - start + 1, expectedRevision: hit.revision })
    assert.deepEqual(page.lineRange, [start, end])
    assert.equal(page.totalLines, lines.length)
    assert.equal(page.content, lines.slice(start - 1, end).join('\r\n'))
    assert.equal(page.revision, full.revision)
    assert.equal((await call('read_document', { ...doc, limit: 1 })).content, lines[0])
    assert.equal((await call('read_document', { ...doc, offset: 11, limit: 2 })).content, lines.slice(10, 12).join('\r\n'))

    // Pin the literal-search wire format, lowercase/trim behavior and the old excerpt window.
    const at = content.indexOf('limerence')
    assert.deepEqual(await call('search_documents', { project: a, query: '  LiMeRenCe  ' }), {
      query: 'limerence', count: 1, hits: [{ path: file, title: '手册', snippet: content.slice(Math.max(0, at - 60), at + 120).replace(/\s+/g, ' ') }],
    })
    assert.equal((await call('search_documents', { project: a, query: 'limerence 书签' })).count, 0)

    assert.deepEqual(paths(await search(a, common)), [file, lockedFile, nested, writeLocked].sort())
    const before = await status(a, 4)
    await permissions.set(a, lockedFile, 'file', { denyRead: true })
    await permissions.set(a, '归档', 'dir', { denyRead: true })
    await permissions.set(a, writeLocked, 'file', { denyWrite: true })
    const readable = await search(a, common)
    assert.deepEqual(paths(readable), [file, writeLocked].sort())
    assert.doesNotMatch(JSON.stringify(readable), /zirconium|velarium|orichalcum|单篇|归档|乙方/)
    for (const term of ['zirconium', 'velarium', 'orichalcum']) assert.deepEqual(await search(a, term), [])
    const other = await search(b, common)
    assert.deepEqual(paths(other), [file])
    assert.match(other[0].snippet, /orichalcum/)
    const otherDoc = await call('read_document', { project: b, path: file })
    assert.match(otherDoc.content, /orichalcum/)
    assert.equal(other[0].revision, otherDoc.revision)
    assert.notEqual(otherDoc.revision, hit.revision)
    await status(b, 2)
    const after = await status(a, 2)
    assert.equal(after.mode, before.mode)
    if (after.mode === 'fts5') assert.ok(after.chunks > 0 && after.chunks < before.chunks)
    assert.match((await call('read_document', { project: a, path: writeLocked })).content, /pyroxene/)
    for (const name of ['read_document', 'outline_document']) {
      const args = name === 'read_document' ? { offset: 1, limit: 1, expectedRevision: full.revision } : {}
      const missing = await call(name, { ...args, project: a, path: '缺失.md' }, true)
      for (const relative of [lockedFile, nested, '乙专篇.md']) {
        assert.equal(await call(name, { ...args, project: a, path: relative }, true), missing)
      }
      await call(name, { project: a, path: path.join(fixture, b, file) }, true)
    }

    await vault.writeDocument(a, file, `# 修订记录\r\n${content}`, full.revision)
    const conflict = JSON.parse(await call('read_document', { ...doc, offset: start, limit: 1, expectedRevision: hit.revision }, true))
    const current = await call('outline_document', doc)
    assert.equal(conflict.code, 'revision_conflict')
    assert.equal(conflict.currentRevision, current.revision)
    assert.notEqual(current.revision, hit.revision)
    assert.equal(current.headings[0].text, '修订记录')
    assert.equal(Object.hasOwn(conflict, 'content'), false)
    await call('read_document', { ...doc, offset: 0 }, true)
    await call('search_knowledge', { project: a, query: 'x'.repeat(4097) }, true)
    await call('search_knowledge', { project: a, query: common, scope: 'all' }, true)
    await call('search_knowledge', { project: '缺失项目', query: common }, true)
    await call('knowledge_index_status', { project: '缺失项目' }, true)

    await permissions.set(a, file, 'file', { denyRead: true })
    await permissions.set(a, writeLocked, 'file', { denyRead: true })
    const empty = await status(a, 0)
    assert.equal(empty.chunks, 0)
    assert.deepEqual(await search(a, common), [])

    const configFile = path.join(profile, 'mcp.json')
    const original = await fs.readFile(configFile, 'utf8')
    try {
      await fs.writeFile(configFile, JSON.stringify({ ...JSON.parse(original), enabled: false }))
      for (const [name, args] of [
        ['search_knowledge', { query: common }], ['knowledge_index_status', {}],
        ['outline_document', { path: file }], ['read_document', { path: file, limit: 1 }],
      ]) {
        assert.match(await call(name, { project: b, ...args }, true), /MCP 服务已关闭/)
      }
    } finally { await fs.writeFile(configFile, original) }
    return { status: 'passed', mode: before.mode, fixtures: { projects: 2, markdownFiles: 6 },
      passed: ['段落与标题链', '原始行号与片段回读', '当前大纲与版本冲突', '索引预热后文件与继承读锁', '可读统计', '跨项目同名文档', '字面搜索兼容', '全局开关与输入限制'] }
  } finally {
    for (const id of projects) database.deleteProject(id)
    await fs.rm(fixture, { recursive: true, force: true })
  }
}

module.exports = run
module.exports.run = run
