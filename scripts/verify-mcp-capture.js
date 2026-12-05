/* Capture inbox 端到端验证：ELECTRON_RUN_AS_NODE=1 electron scripts/verify-mcp-capture.js */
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
const { CaptureInbox } = require('../dist/main/capture/capture-inbox.js')
const { createCapturedItem } = require('../dist/main/capture/capture-actions.js')

const text = (result) => result.content.filter((item) => item.type === 'text').map((item) => item.text).join('\n')
const payload = (result) => JSON.parse(text(result))

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fishbone-capture-'))
  await fs.writeFile(path.join(root, 'mcp.json'), JSON.stringify({ enabled: true, allowWrite: true }), { mode: 0o600 })
  setMcpRuntime({ version: 'verify', userDataDir: root, exit: (code) => process.exit(code) })

  const projectDir = path.join(root, '项目')
  await fs.mkdir(projectDir, { recursive: true })
  const db = new ProjectDatabase(path.join(root, 'fishbone.sqlite'))
  const project = db.createProject({ name: '收录验证项目', directory: projectDir }, { seedSampleData: false })
  const vault = new VaultService(db)
  const permissions = new VaultPermissionService(db)
  await vault.createInProject(project.id)
  const projectWithVault = db.getProject(project.id)
  assert.ok(projectWithVault && projectWithVault.vaultRoot, '项目应绑定知识库')

  const inbox = new CaptureInbox(root, (item) => createCapturedItem(db, vault, item))
  const server = createFishboneMcpServer(db, vault, permissions, { clientName: 'verify-agent' }, inbox)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'capture-verification', version: '1.0.0' })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  const call = (name, args) => client.callTool({ name, arguments: args })

  // 1. 需求提议：提交后不写库，确认后才创建
  const proposed = payload(await call('propose_capture', {
    kind: 'requirement',
    title: '会话收尾自动收录',
    summary: '讨论确认后弹卡片，用户确认才写入 FishBone。',
    project: project.id,
    priority: 'P1',
  }))
  assert.equal(proposed.status, 'pending', '提交后应为 pending')
  assert.equal(inbox.count(), 1, '待确认队列应有 1 条')
  assert.equal(db.listRequirements(project.id).length, 0, '用户确认前不应写库')

  const duplicate = payload(await call('propose_capture', {
    kind: 'requirement',
    title: '会话收尾自动收录',
    summary: '讨论确认后弹卡片，用户确认才写入 FishBone。',
    project: project.id,
  }))
  assert.equal(duplicate.duplicate, true, '重复提议应被去重')
  assert.equal(inbox.count(), 1, '去重后队列仍为 1 条')

  const approved = await inbox.approve(proposed.proposalId)
  assert.equal(approved.ok, true, `确认应成功：${approved.message}`)
  assert.equal(inbox.count(), 0, '确认后队列应清空')
  const requirements = db.listRequirements(project.id)
  assert.equal(requirements.length, 1, '确认后应创建 1 条需求')
  assert.equal(requirements[0].status, 'inbox', '需求应进入收集箱')
  assert.match(requirements[0].description, /## 背景/, '需求描述应带背景段')
  assert.match(requirements[0].description, /Agent 讨论 · verify-agent/, '需求描述应带来源')

  // 2. 关闭提议：确认后把需求置为已完成
  const closeProposed = payload(await call('propose_close', {
    taskId: approved.taskId,
    status: 'auto',
    title: requirements[0].title,
  }))
  const closed = await inbox.approve(closeProposed.proposalId)
  assert.equal(closed.ok, true, `关闭应成功：${closed.message}`)
  assert.equal(db.listRequirements(project.id)[0].status, 'done', '需求应变为已完成')

  // 3. BUG：确认后写 BUG 字段
  const bugProposed = payload(await call('propose_capture', {
    kind: 'bug',
    title: '启动时偶发白屏',
    summary: '冷启动后窗口 2 秒白屏，期望直接显示列表。',
    project: project.id,
    severity: 'major',
    repro: '1. 退出应用\n2. 重新打开',
  }))
  const bugApproved = await inbox.approve(bugProposed.proposalId)
  assert.equal(bugApproved.ok, true, `BUG 确认应成功：${bugApproved.message}`)
  const bugs = db.listBugs(project.id)
  assert.equal(bugs.length, 1, '应创建 1 条 BUG')
  assert.equal(bugs[0].severity, 'major', 'BUG 严重程度应落库')
  assert.match(bugs[0].reproSteps ?? '', /重新打开/, '复现步骤应落库')

  // 4. 知识库文档：按分组写入 Markdown
  const docProposed = payload(await call('propose_capture', {
    kind: 'document',
    title: '收录确认交互',
    summary: '左上角浮层展示待确认提议，确认后写库。',
    project: project.id,
    docGroup: '技术方案',
  }))
  const docApproved = await inbox.approve(docProposed.proposalId)
  assert.equal(docApproved.ok, true, `文档确认应成功：${docApproved.message}`)
  const doc = await fs.readFile(path.join(projectWithVault.vaultRoot, '技术方案', '收录确认交互.md'), 'utf8')
  assert.match(doc, /适用范围：/, '文档应有适用范围')
  assert.match(doc, /左上角浮层/, '文档应包含摘要')

  // 5. 忽略：不写库，只移除待确认
  const ignored = payload(await call('propose_capture', {
    kind: 'inspiration',
    title: '一个暂时不做的想法',
    summary: '只是先记一下。',
    project: project.id,
  }))
  assert.equal(inbox.dismiss(ignored.proposalId), true, '忽略应移除提议')
  assert.equal(inbox.count(), 0, '忽略后队列应为空')
  assert.equal(db.listInspirations().length, 0, '忽略不应写灵感')

  await client.close()
  await server.close()
  await fs.rm(root, { recursive: true, force: true })
  console.log('capture verification passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
