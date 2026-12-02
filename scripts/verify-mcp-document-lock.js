/* 文档并发保护（乐观锁）端到端断言：ELECTRON_RUN_AS_NODE=1 electron scripts/verify-mcp-document-lock.js */
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js')
const { ProjectDatabase } = require('../dist/main/db/project-database.js')
const { VaultService } = require('../dist/main/vault/vault-service.js')
const { VaultPermissionService } = require('../dist/main/vault/vault-permissions.js')
const { createFishboneMcpServer, setMcpRuntime } = require('../dist/main/mcp/mcp-server.js')

const text = (result) => result.content.filter((item) => item.type === 'text').map((item) => item.text).join('\n')
const payload = (result) => JSON.parse(text(result))

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fishbone-doc-lock-'))
  await fs.writeFile(path.join(root, 'mcp.json'), JSON.stringify({ enabled: true, allowWrite: true }), { mode: 0o600 })
  setMcpRuntime({ version: 'verify', userDataDir: root, exit: (code) => process.exit(code) })

  const projectDir = path.join(root, '项目')
  await fs.mkdir(projectDir, { recursive: true })
  const db = new ProjectDatabase(path.join(root, 'fishbone.sqlite'))
  const project = db.createProject({ name: '并发验证项目', directory: projectDir })
  const vault = new VaultService(db)
  const permissions = new VaultPermissionService(db)
  await vault.createInProject(project.id)
  await vault.createDocument(project.id, '技术方案/并发.md', '# 并发\n\nv1\n')

  const server = createFishboneMcpServer(db, vault, permissions)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'lock-verification', version: '1.0.0' })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  const call = (name, args) => client.callTool({ name, arguments: args })

  // 读取带 revision
  const first = payload(await call('read_document', { project: project.id, path: '技术方案/并发.md' }))
  assert.match(first.revision, /^[0-9a-f]{12}$/, 'read_document 应返回 12 位内容指纹')

  // 正确的 revision 可以写入，并返回新的 revision
  const written = await call('write_document', {
    project: project.id, path: '技术方案/并发.md', content: '# 并发\n\nv2\n', expectedRevision: first.revision,
  })
  assert.notEqual(written.isError, true, `正常写入不应失败：${text(written)}`)
  const second = payload(written)
  assert.notEqual(second.revision, first.revision, '写入后 revision 必须变化')

  // 拿旧 revision 再写：必须拒绝，并回报当前 revision
  const stale = await call('write_document', {
    project: project.id, path: '技术方案/并发.md', content: '# 并发\n\nv3\n', expectedRevision: first.revision,
  })
  assert.equal(stale.isError, true, '过期 revision 必须被拒绝')
  const conflict = payload(stale)
  assert.equal(conflict.code, 'revision_conflict')
  assert.equal(conflict.currentRevision, second.revision, '冲突回报的必须是当前 revision')

  // 内容没有被旧写入覆盖
  const afterConflict = payload(await call('read_document', { project: project.id, path: '技术方案/并发.md' }))
  assert.match(afterConflict.content, /v2/)

  // 不带 expectedRevision 时保持旧行为（向后兼容）
  const legacy = await call('write_document', { project: project.id, path: '技术方案/并发.md', content: '# 并发\n\nv4\n' })
  assert.notEqual(legacy.isError, true)

  // 追加成功并推进 revision
  const beforeAppend = payload(await call('read_document', { project: project.id, path: '技术方案/并发.md' }))
  const appended = await call('append_to_document', { project: project.id, path: '技术方案/并发.md', content: '## 追加一节' })
  assert.notEqual(appended.isError, true, `追加不应失败：${text(appended)}`)
  const afterAppend = payload(await call('read_document', { project: project.id, path: '技术方案/并发.md' }))
  assert.notEqual(afterAppend.revision, beforeAppend.revision)
  assert.match(afterAppend.content, /## 追加一节/)

  // 任务状态并发：expectedStatus 不匹配时拒绝
  const created = payload(await call('create_task', { project: project.id, kind: 'requirement', title: '并发状态验证' }))
  assert.equal(created.status, 'inbox')
  const wrongStatus = await call('update_task', { id: created.id, expectedStatus: 'doing', status: 'done' })
  assert.equal(wrongStatus.isError, true, '状态不一致必须拒绝')
  assert.equal(payload(wrongStatus).code, 'status_conflict')
  const rightStatus = await call('update_task', { id: created.id, expectedStatus: 'inbox', status: 'doing' })
  assert.notEqual(rightStatus.isError, true, `状态一致时应可推进：${text(rightStatus)}`)
  assert.equal(payload(await call('get_task', { id: created.id })).task.status, 'doing')

  await client.close()
  db.close?.()
  assert.equal(path.dirname(root), path.resolve(os.tmpdir()))
  await fs.rm(root, { recursive: true, force: true })
  console.log('document optimistic lock verified: revision on read, conflict on stale write, append CAS, task expectedStatus')
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
