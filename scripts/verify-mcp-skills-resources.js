/* 内置技能以 MCP resources 暴露：ELECTRON_RUN_AS_NODE=1 electron scripts/verify-mcp-skills-resources.js */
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

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fishbone-skills-resources-'))
  const skillsDir = path.join(root, 'skills')
  await fs.mkdir(path.join(skillsDir, 'demo-skill'), { recursive: true })
  await fs.writeFile(path.join(skillsDir, 'demo-skill', 'SKILL.md'), [
    '---',
    'name: demo-skill',
    'description: 演示技能，用来验证 resources 暴露',
    '---',
    '',
    '# Demo',
    '',
    '正文内容 marker-42',
    '',
  ].join('\n'))
  const bundledSkill = path.join(__dirname, '../skills/fishbone-skills/SKILL.md')
  await fs.mkdir(path.join(skillsDir, 'fishbone-skills'))
  await fs.copyFile(bundledSkill, path.join(skillsDir, 'fishbone-skills', 'SKILL.md'))
  // 只有目录没有 SKILL.md 的应被忽略
  await fs.mkdir(path.join(skillsDir, 'empty-dir'), { recursive: true })
  await fs.writeFile(path.join(root, 'mcp.json'), JSON.stringify({ enabled: true, allowWrite: false }), { mode: 0o600 })
  setMcpRuntime({ version: 'verify', userDataDir: root, exit: (code) => process.exit(code) })

  const db = new ProjectDatabase(path.join(root, 'fishbone.sqlite'))
  const server = createFishboneMcpServer(db, new VaultService(db), new VaultPermissionService(db), { skillsDir })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'skills-resources-verification', version: '1.0.0' })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])

  const instructions = client.getInstructions()
  assert.match(instructions, /登记需求或 BUG 用 create_task/)
  assert.match(instructions, /整理开发进度、列出需求模块或汇总时，应只读查询/)
  const { tools } = await client.listTools()
  assert.match(tools.find(({ name }) => name === 'create_task').description, /写入需求/)
  assert.match(tools.find(({ name }) => name === 'create_document').description, /用户要求保存为知识库文档/)

  const listed = await client.listResources({}, { timeout: 10_000 })
  assert.deepEqual(listed.resources.map(({ uri }) => uri).sort(), [
    'fishbone://skills/demo-skill', 'fishbone://skills/fishbone-skills',
  ], '只有带 SKILL.md 的目录才是技能')
  assert.match(listed.resources.find(({ uri }) => uri.endsWith('/demo-skill')).description, /演示技能/, '描述取自 frontmatter')

  const bundled = await client.readResource({ uri: 'fishbone://skills/fishbone-skills' })
  assert.equal(bundled.contents[0].text, await fs.readFile(bundledSkill, 'utf8'))
  assert.match(bundled.contents[0].text, /需求模块全部列出来[^\n]*只读查询/)
  assert.match(bundled.contents[0].text, /写入需求[^\n]*create_task（kind=requirement）/)

  const read = await client.readResource({ uri: 'fishbone://skills/demo-skill' }, { timeout: 10_000 })
  assert.match(read.contents[0].text, /marker-42/, '应返回 SKILL.md 全文')

  const missing = await client.readResource({ uri: 'fishbone://skills/not-exist' }, { timeout: 10_000 })
  assert.deepEqual(missing.contents, [], '不存在的技能返回空内容')

  await client.close()
  await server.close()
  db.close?.()
  assert.equal(path.dirname(root), path.resolve(os.tmpdir()))
  await fs.rm(root, { recursive: true, force: true })
  console.log('skills resources verified: list from bundled dir, read full markdown, unknown uri returns empty')
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
