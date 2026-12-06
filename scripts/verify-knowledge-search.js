'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')

/** Run in the same isolated MCP/SQLite host as the ranking baseline. */
module.exports = async function verifySearchPermissions({ client, database, vault, permissions, profile }) {
  async function projectWithDocs(name, documents) {
    const project = database.createProject({ name }, { seedSampleData: false })
    const root = path.join(profile, name)
    for (const [relative, content] of Object.entries(documents)) {
      const target = path.join(root, relative)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, `# ${content}\n`, { flag: 'wx' })
    }
    await vault.bind(project.id, root)
    return project.id
  }

  async function call(name, args, expectError = false) {
    const response = await client.callTool({ name, arguments: args })
    const value = response.content.filter((part) => part.type === 'text').map((part) => part.text).join('\n')
    assert.equal(Boolean(response.isError), expectError, `${name}: ${value}`)
    return expectError ? value : response.structuredContent ?? JSON.parse(value)
  }
  async function search(project, query) {
    const result = await call('search_documents', { project, query })
    assert.equal(result.hits.length, result.count)
    return result.hits
  }

  const common = '基线共同词'
  const a = await projectWithDocs('项目甲', {
    '说明.md': `${common} ALPHA-VISIBLE`,
    '可读.md': `${common} WRITE-LOCK-READABLE`,
    '单文件.md': `${common} FILE-ONLY`,
    '受限/说明.md': `${common} FOLDER-ONLY`,
    '受限/子目录/细节.md': `${common} NESTED-ONLY`,
  })
  const b = await projectWithDocs('项目乙', {
    '说明.md': `${common} BRAVO-VISIBLE`,
    '仅乙.md': `${common} BRAVO-OTHER`,
  })
  assert.equal((await search(a, common)).length, 5)
  assert.equal((await search(b, common)).length, 2)
  await permissions.set(a, '单文件.md', 'file', { denyRead: true })
  await permissions.set(a, '受限', 'dir', { denyRead: true })
  await permissions.set(a, '可读.md', 'file', { denyWrite: true })

  for (const marker of ['FILE-ONLY', 'FOLDER-ONLY', 'NESTED-ONLY', 'BRAVO-OTHER']) {
    assert.deepEqual(await search(a, marker), [], marker)
  }
  const visible = await search(a, common)
  assert.deepEqual(visible.map((hit) => hit.path).sort(), ['可读.md', '说明.md'].sort())
  assert.doesNotMatch(JSON.stringify(visible), /FILE-ONLY|FOLDER-ONLY|NESTED-ONLY|BRAVO-|单文件|受限|仅乙/)
  assert.match(visible.find((hit) => hit.path === '说明.md').snippet, /ALPHA-VISIBLE/)
  assert.match(visible.find((hit) => hit.path === '可读.md').snippet, /WRITE-LOCK-READABLE/)
  const other = await search(b, common)
  assert.equal(other.length, 2)
  assert.match(other.find((hit) => hit.path === '说明.md').snippet, /BRAVO-VISIBLE/)
  assert.doesNotMatch(JSON.stringify(other), /ALPHA-VISIBLE|WRITE-LOCK-READABLE|FILE-ONLY|FOLDER-ONLY|NESTED-ONLY/)
  assert.deepEqual(await search(a, 'NO-HIT-024'), [])

  const missing = await call('read_document', { project: a, path: '原本就不存在.md' }, true)
  for (const relative of ['单文件.md', '受限/说明.md', '受限/子目录/细节.md']) {
    assert.equal(await call('read_document', { project: a, path: relative }, true), missing)
  }
  const readable = await call('read_document', { project: a, path: '可读.md' })
  assert.match(readable.content, /WRITE-LOCK-READABLE/)
  return { status: 'passed', fixtures: { projects: 2, markdownFiles: 7 },
    passed: ['无锁正向对照', '文件读锁', '目录与嵌套继承读锁', '仅写锁可检索可读', '跨项目同名文件与相同关键词', '无命中', '读锁回读与文件缺失一致'] }
}
