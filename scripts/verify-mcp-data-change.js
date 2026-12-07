/*
 * MCP 写入 → 界面刷新通知的验证。
 *
 * 场景：用户正开着 FishBone，Agent 通过 MCP 写数据。渲染进程手里的项目 / 任务 /
 * 版本 / 灵感 / 知识库文件树都是 state，只有窗口重新获得焦点才重拉；所以写成功后
 * 主进程必须广播一次变更。
 *
 * 这里验证两件事：
 *   1. 只有「写工具 + 结果无错」才触发 onDataChanged，读工具不触发
 *   2. 工具 → 刷新域（复数）的映射正确，propose_capture 这类 other 域不触发
 */
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js')
const { ProjectDatabase } = require('../dist/main/db/project-database.js')
const { VaultService } = require('../dist/main/vault/vault-service.js')
const { VaultPermissionService } = require('../dist/main/vault/vault-permissions.js')
const { createFishboneMcpServer, setMcpRuntime, writeMcpConfig } = require('../dist/main/mcp/mcp-server.js')
const { classifyTool, dataChangeDomain } = require('../dist/main/mcp/mcp-activity.js')

const ok = (label) => console.log(`  ✓ ${label}`)

/* ── 1. 工具 → 刷新域的映射（不依赖运行时） ── */
{
  const cases = [
    /* 映射只看工具所属域；「读工具不触发」由调用方的 tool.write 闸门保证，
     * 单独在下面第 2 段用真实调用验证，这里不重复表达 */
    ['list_documents', 'knowledge', false, 'knowledge'],
    ['create_document', 'knowledge', true, 'knowledge'],
    ['sync_database_design', 'knowledge', true, 'knowledge'],
    ['sync_api_design', 'knowledge', true, 'knowledge'],
    ['create_task', 'tasks', true, 'tasks'],
    ['update_task', 'tasks', true, 'tasks'],
    ['delete_task', 'tasks', true, 'tasks'],
    ['create_version', 'versions', true, 'versions'],
    ['add_version_build', 'versions', true, 'versions'],
    ['link_build_items', 'versions', true, 'versions'],
    ['create_inspiration', 'inspirations', true, 'inspirations'],
    ['adopt_inspiration', 'inspirations', true, 'inspirations'],
    ['create_project', 'basic', true, 'projects'],
    ['update_project', 'basic', true, 'projects'],
    ['propose_capture', 'capture', true, null],            // 走确认浮窗，不写业务数据
    ['propose_close', 'capture', true, null],
    ['get_skill_manifest', 'basic', false, 'projects'],
  ]
  for (const [name, group, write, expected] of cases) {
    const descriptor = classifyTool(name, group, write)
    const domain = dataChangeDomain(descriptor.domain)
    assert.equal(domain, expected, `${name}(${group}, write=${write}) 应映射到 ${expected}，实际 ${domain}`)
  }
  ok(`工具 → 刷新域映射（${cases.length} 个用例）`)
}

/* ── 2. 真实 MCP 调用：写触发、读不触发 ── */
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-datachange-'))
  setMcpRuntime({ userDataDir: root, version: '0.0.0-verify' })
  const db = new ProjectDatabase(path.join(root, 'db.sqlite'))
  const vault = new VaultService(db)
  const permissions = new VaultPermissionService(db)

  const changes = []
  const projectRoot = path.join(root, 'projects')
  fs.mkdirSync(projectRoot, { recursive: true })
  const server = createFishboneMcpServer(db, vault, permissions, {
    onDataChanged: (domain) => changes.push(domain),
    defaultProjectDir: () => projectRoot,
  })
  const client = new Client({ name: 'data-change-verification', version: '1.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()

  ;(async () => {
    await writeMcpConfig({ enabled: true, allowWrite: true })
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])

    const call = async (name, args) => {
      const result = await client.callTool({ name, arguments: args })
      return { failed: result.isError === true, text: result.content?.[0]?.text ?? '' }
    }

    /* 读工具：不应产生任何刷新通知 */
    changes.length = 0
    await call('list_projects', {})
    assert.deepEqual(changes, [], '读工具不应触发刷新')
    ok('读工具不触发刷新')

    /* 建项目：projects 域 */
    changes.length = 0
    const created = await call('create_project', { name: '变更通知验证', types: ['SDK'] })
    assert.equal(created.failed, false, `建项目应成功：${created.text}`)
    assert.deepEqual(changes, ['projects'], `建项目应触发 projects，实际 ${JSON.stringify(changes)}`)
    ok('create_project → projects')

    const projectId = JSON.parse(created.text).id

    /* 建需求：tasks 域 */
    changes.length = 0
    const task = await call('create_task', {
      project: projectId, kind: 'requirement', title: '验证写入通知',
    })
    assert.equal(task.failed, false, `建需求应成功：${task.text}`)
    assert.deepEqual(changes, ['tasks'], `建需求应触发 tasks，实际 ${JSON.stringify(changes)}`)
    ok('create_task → tasks')

    /* 建版本：versions 域 */
    changes.length = 0
    const version = await call('create_version', { project: projectId, version: '0.0.1' })
    assert.equal(version.failed, false, `建版本应成功：${version.text}`)
    assert.deepEqual(changes, ['versions'], `建版本应触发 versions，实际 ${JSON.stringify(changes)}`)
    ok('create_version → versions')

    /* 失败的写入不应触发（不存在的任务） */
    changes.length = 0
    const bad = await call('update_task', { id: 'not-a-real-id', title: 'x' })
    assert.equal(bad.failed, true, '更新不存在的任务应失败')
    assert.deepEqual(changes, [], '失败的写入不应触发刷新')
    ok('失败的写入不触发刷新')

    /* 删除：同样是 tasks 域 */
    changes.length = 0
    const deletedId = JSON.parse(task.text).id ?? JSON.parse(task.text).task?.id
    if (deletedId) {
      const dropped = await call('delete_task', { id: deletedId })
      assert.equal(dropped.failed, false, `删任务应成功：${dropped.text}`)
      assert.deepEqual(changes, ['tasks'], `删任务应触发 tasks，实际 ${JSON.stringify(changes)}`)
      ok('delete_task → tasks')
    }

    await client.close()
    await server.close()
    fs.rmSync(root, { recursive: true, force: true })
    console.log('MCP 数据变更通知验证通过：读工具静默、写工具按域广播、失败写入不广播 ✓')
  })().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
