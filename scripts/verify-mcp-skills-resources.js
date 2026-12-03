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
  // 只有目录没有 SKILL.md 的应被忽略
  await fs.mkdir(path.join(skillsDir, 'empty-dir'), { recursive: true })
  await fs.writeFile(path.join(root, 'mcp.json'), JSON.stringify({ enabled: true, allowWrite: false }), { mode: 0o600 })
  setMcpRuntime({ version: 'verify', userDataDir: root, exit: (code) => process.exit(code) })

  const db = new ProjectDatabase(path.join(root, 'fishbone.sqlite'))
  const server = createFishboneMcpServer(db, new VaultService(db), new VaultPermissionService(db), { skillsDir })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'skills-resources-verification', version: '1.0.0' })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])

  const listed = await client.listResources({}, { timeout: 10_000 })
  assert.equal(listed.resources.length, 1, '只有带 SKILL.md 的目录才是技能')
  assert.equal(listed.resources[0].uri, 'fishbone://skills/demo-skill')
  assert.match(listed.resources[0].description, /演示技能/, '描述取自 frontmatter')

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
