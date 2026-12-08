/* 项目图标双写验证：ELECTRON_RUN_AS_NODE=1 electron scripts/verify-mcp-project-icon.js */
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

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const payload = (result) => JSON.parse(result.content.filter((item) => item.type === 'text').map((item) => item.text).join('\n'))

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fishbone-project-icon-'))
  await fs.writeFile(path.join(root, 'mcp.json'), JSON.stringify({ enabled: true, allowWrite: true }), { mode: 0o600 })
  setMcpRuntime({ version: 'verify', userDataDir: root, exit: (code) => process.exit(code) })

  const projectDir = path.join(root, '项目')
  await fs.mkdir(projectDir, { recursive: true })
  const db = new ProjectDatabase(path.join(root, 'fishbone.sqlite'))
  const project = db.createProject({ name: '图标验证项目', directory: projectDir })
  const vault = new VaultService(db)
  const permissions = new VaultPermissionService(db)

  const server = createFishboneMcpServer(db, vault, permissions)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'icon-verification', version: '1.0.0' })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  const call = (name, args) => client.callTool({ name, arguments: args })

  // 设置图标：数据库与目录文件都要落
  const set = payload(await call('update_project', {
    project: project.id, name: '图标验证项目（改名）', icon: `data:image/png;base64,${PNG}`,
  }))
  assert.equal(set.updated, true)
  assert.equal(set.name, '图标验证项目（改名）', '改名应生效')
  assert.equal(set.icon, '已设置')
  assert.equal(set.iconFile, 'written', '图标文件应写入项目目录')
  const iconPath = path.join(projectDir, '.fishbone', 'icon.png')
  const bytes = await fs.readFile(iconPath)
  assert.deepEqual(bytes, Buffer.from(PNG, 'base64'), '目录图标内容应与 data URL 一致')
  /* Project.icon 对外是 fishbone-icon:// URL（图标不走 IPC 传整张图）；
   * 原始 data URL 由 projectIconData 提供，协议处理据此返回字节 */
  const wireIcon = db.getProject(project.id).icon
  assert(wireIcon?.startsWith('fishbone-icon://'), `Project.icon 应为协议 URL，实际 ${wireIcon}`)
  assert.equal(db.projectIconData(project.id), `data:image/png;base64,${PNG}`, '原始图标应仍以 data URL 存库')

  // 清除图标：数据库与文件都要清
  const cleared = payload(await call('update_project', { project: project.id, icon: '' }))
  assert.equal(cleared.icon, null)
  assert.equal(cleared.iconFile, 'removed')
  await assert.rejects(fs.access(iconPath), '清除后图标文件应被删除')
  assert.equal(db.getProject(project.id).icon, undefined, '清除后 Project.icon 应为空（协议 URL 只在有图标时生成）')
  assert.equal(db.projectIconData(project.id), undefined, '原始图标也应清空')

  // 无目录项目：只写数据库，文件同步记为 skipped
  const bare = db.createProject({ name: '无目录项目' })
  const bareResult = payload(await call('update_project', { project: bare.id, icon: `data:image/png;base64,${PNG}` }))
  assert.equal(bareResult.iconFile, 'skipped')
  assert.equal(db.projectIconData(bare.id), `data:image/png;base64,${PNG}`, '原始图标存库')
  assert(bareResult && db.getProject(bare.id).icon?.startsWith('fishbone-icon://'), '对外应是协议 URL')

  await client.close()
  await server.close()
  db.close?.()
  assert.equal(path.dirname(root), path.resolve(os.tmpdir()))
  await fs.rm(root, { recursive: true, force: true })
  console.log('project icon verified: data URL in DB + fishbone-icon:// on the wire, .fishbone/icon.png on disk, clear removes both, no-directory project degrades to DB-only')
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
