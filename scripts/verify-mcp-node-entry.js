/* Windows 式 MCP 入口（ELECTRON_RUN_AS_NODE + mcp-entry.js）冒烟：先 pnpm build 再运行 */
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js')
const { ProjectDatabase } = require('../dist/main/db/project-database.js')
const { VaultService } = require('../dist/main/vault/vault-service.js')
const { VaultPermissionService } = require('../dist/main/vault/vault-permissions.js')

const appPath = path.resolve(__dirname, '..')
const entry = path.join(appPath, 'dist/main/mcp/mcp-entry.js')
const requestOptions = { timeout: 12_000 }

function resultText(result) {
  return result.content.filter((item) => item.type === 'text').map((item) => item.text).join('\n')
}
async function call(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args }, undefined, requestOptions)
  assert.notEqual(result.isError, true, `${name} failed: ${resultText(result)}`)
  return result.structuredContent ?? JSON.parse(resultText(result))
}

async function main() {
  await fs.access(entry)
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'fishbone-mcp-node-entry-'))
  const vaultDir = path.join(profile, 'vault')
  await fs.mkdir(path.join(vaultDir, '01 需求'), { recursive: true })
  await fs.writeFile(path.join(vaultDir, '01 需求/入口.md'), '# 入口\n\nNode 模式入口验证。\n', 'utf8')
  await fs.writeFile(path.join(profile, 'mcp.json'), JSON.stringify({ enabled: true, allowWrite: true }), { mode: 0o600 })

  const database = new ProjectDatabase(path.join(profile, 'fishbone.sqlite'))
  const project = database.createProject({ name: 'Node 入口验证项目' })
  const vault = new VaultService(database)
  await vault.bind(project.id, vaultDir)
  const permissions = new VaultPermissionService(database)
  await permissions.set(project.id, '01 需求/入口.md', 'file', { denyRead: true })

  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    FISHBONE_USER_DATA: profile,
  }
  delete env.VITE_DEV_SERVER_URL
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    env,
    cwd: appPath,
    stderr: 'pipe',
  })
  const protocolErrors = []
  const client = new Client({ name: 'fishbone-node-entry-verification', version: '1.0.0' })
  client.onerror = (error) => protocolErrors.push(error.message)
  transport.stderr.setEncoding('utf8').on('data', () => undefined)

  try {
    await client.connect(transport, requestOptions)
    assert.equal(client.getServerVersion()?.name, 'fishbone')
    const { tools } = await client.listTools({}, requestOptions)
    assert.ok(tools.length >= 30, 'node entry exposes the same tool set')
    assert.ok(tools.some((tool) => tool.name === 'list_documents'))
    const projects = await call(client, 'list_projects')
    assert.deepEqual(projects.map((item) => item.name), ['Node 入口验证项目'])
    const listed = await call(client, 'list_documents', { project: project.id })
    assert.ok(listed.documents.every((entry) => entry.path !== '01 需求/入口.md'), 'permission locks apply in node mode')
    const written = await call(client, 'create_document', { project: project.id, path: '01 需求/新文档.md', content: '# 新文档\n' })
    assert.equal(written.created, '01 需求/新文档.md')
    const hidden = await client.callTool(
      { name: 'read_document', arguments: { project: project.id, path: '01 需求/入口.md' } },
      undefined,
      requestOptions,
    )
    assert.equal(hidden.isError, true, 'read-locked file must be hidden in node mode')
    assert.match(resultText(hidden), /找不到该文档/)
    assert.deepEqual(protocolErrors, [], 'stdout must contain only MCP frames')
    console.log(`MCP node entry verified: handshake, ${tools.length} tools, project/vault access, permission locks, clean stdout.`)
  } finally {
    await transport.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
