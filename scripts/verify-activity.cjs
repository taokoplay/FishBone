/* Run with ELECTRON_RUN_AS_NODE=1 electron scripts/verify-activity.cjs after build. */
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js')
const { ActivityFeed } = require('../dist/main/activity-feed')
const { ProjectDatabase } = require('../dist/main/db/project-database')
const { VaultService } = require('../dist/main/vault/vault-service')
const { VaultPermissionService } = require('../dist/main/vault/vault-permissions')
const root = path.resolve(__dirname, '..')

async function main() {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'fishbone-activity-'))
  const vaultPath = path.join(profile, 'private-vault-marker')
  await fs.mkdir(vaultPath)
  await fs.writeFile(path.join(profile, 'mcp.json'), JSON.stringify({ enabled: true, allowWrite: true }))
  const db = new ProjectDatabase(path.join(profile, 'fishbone.sqlite'))
  const project = db.createProject({ name: 'private-project-marker' }, { seedSampleData: false })
  await new VaultService(db).bind(project.id, vaultPath)
  await fs.writeFile(path.join(vaultPath, 'private-hidden-marker.md'), '')
  await new VaultPermissionService(db).set(project.id, 'private-hidden-marker.md', 'file', {
    denyWrite: true,
  })
  const reader = new ActivityFeed(profile, 'gui')
  const transports = []
  try {
    // Delay the second stage of a real create_document so started operations from all three
    // stdio processes overlap. Inject failure after creation for one named test fixture.
    const shim = path.join(profile, 'inject.cjs')
    await fs.writeFile(
      shim,
      `const C=require(${JSON.stringify(path.join(root, 'dist/main/vault/vault-service.js'))}).VaultService;const save=C.prototype.writeDocument;C.prototype.writeDocument=async function(...args){await new Promise(r=>setTimeout(r,400));if(args[2]==='private-partial-marker')throw Error('fixture failure');return save.apply(this,args)}`,
    )
    const clients = await Promise.all(
      [0, 1, 2].map(async (n) => {
        const transport = new StdioClientTransport({
          command: process.execPath,
          args: ['-r', shim, path.join(root, 'dist/main/mcp/mcp-entry.js')],
          cwd: root,
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', FISHBONE_USER_DATA: profile },
          stderr: 'pipe',
        })
        transports.push(transport)
        const client = new Client({ name: `fixture-${n}`, version: '1' })
        await client.connect(transport)
        return client
      }),
    )
    const call = (index, name, args) =>
      clients[index].callTool({ name, arguments: { project: project.id, ...args } })
    const pending = clients.map((_, index) =>
      call(index, 'create_document', {
        path: `private-doc-marker-${index}`,
        content: 'private-content-marker',
      }),
    )
    let concurrent = false
    for (let i = 0; i < 40; i++) {
      const s = reader.snapshot()
      if (s.activeSessions === 3) {
        concurrent = true
        break
      }
      await new Promise((r) => setTimeout(r, 25))
    }
    const results = await Promise.all(pending)
    assert.ok(concurrent, 'three actual concurrent sessions')
    assert.ok(results.every((r) => !r.isError))
    const last = reader.snapshot()
    assert.equal(last.active.length, 0)
    assert.equal(last.recent.length, 3)
    await call(0, 'append_to_document', {
      path: 'private-doc-marker-0.md',
      content: 'private-content-marker',
    })
    await call(1, 'list_documents', {})
    await call(2, 'create_version', { version: '2.0.1' })
    assert.equal(
      (await call(0, 'write_document', { path: 'private-hidden-marker.md', content: 'x' })).isError,
      true,
    )
    assert.equal(
      (await call(1, 'create_document', { path: 'partial.md', content: 'private-partial-marker' }))
        .isError,
      true,
    )
    assert.equal(await fs.readFile(path.join(vaultPath, 'partial.md'), 'utf8'), '')
    const snapshot = reader.snapshot()
    const items = snapshot.recent
    assert.equal(items.length, 8)
    assert.equal(new Set(items.map((i) => i.id)).size, 8)
    assert.equal(items.filter((i) => i.phase === 'failed').length, 1)
    assert.equal(items.filter((i) => i.phase === 'partial').length, 1)
    assert.equal(items.find((i) => i.phase === 'failed').resourceKey, null)
    assert.ok(items.some((i) => i.action === 'read' && i.phase === 'succeeded'))
    assert.ok(
      items.some((i) => i.domain === 'version' && i.action === 'create' && i.phase === 'succeeded'),
    )
    const append = items.find((i) => i.action === 'append')
    assert.ok(
      append.resourceKey &&
        items.some((i) => i.action === 'create' && i.resourceKey === append.resourceKey),
    )
    const changes = reader.since(last.cursor)
    assert.equal(changes.length, 10)
    assert.equal(changes.filter((event) => event.phase === 'started').length, 5)
    assert.deepEqual(
      changes.map((event) => event.seq),
      changes.map((event) => event.seq).sort((a, b) => a - b),
    )
    assert.equal(reader.snapshot(snapshot.cursor), null)
    // Expired writer, late event reconciliation and idempotent duplicate terminal.
    const op = reader.start({ domain: 'version', subject: 'version', action: 'create' }, 100)
    assert.equal(reader.snapshot(undefined, 62000).recent.find((i) => i.id === op).phase, 'unknown')
    reader.finish(op, 'succeeded', undefined, 63000)
    const ok = reader.snapshot()
    reader.finish(op, 'failed')
    assert.equal(reader.snapshot(ok.cursor), null)
    const restarted = new ActivityFeed(profile, 'gui')
    assert.equal(restarted.snapshot().cursor, ok.cursor)
    restarted.close()
    assert.ok(!JSON.stringify(items).includes('private-'))
    for (const suffix of ['', '-wal']) {
      const bytes = await fs.readFile(path.join(profile, `activity.sqlite${suffix}`))
      assert.ok(!bytes.includes(Buffer.from('private-')))
    }
    console.log(
      'PASS live MCP 3-process concurrency, real creates/append/read/version, fail/partial, resource grouping, cursor/restart, expiry/idempotence and persisted privacy',
    )
  } finally {
    await Promise.all(transports.map((t) => t.close()))
    reader.close()
  }
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
