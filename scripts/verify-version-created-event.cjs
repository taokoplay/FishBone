/* Build before running with ELECTRON_RUN_AS_NODE=1 electron scripts/verify-version-created-event.cjs */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js')
const { ActivityFeed } = require('../dist/main/activity-feed')
const { createFishboneMcpServer, setMcpRuntime } = require('../dist/main/mcp/mcp-server')
const { ProjectDatabase } = require('../dist/main/db/project-database')
const { VaultService } = require('../dist/main/vault/vault-service')
const { VaultPermissionService } = require('../dist/main/vault/vault-permissions')

async function verify() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-pet-version-event-'))
  setMcpRuntime({version:'test', userDataDir:dir, exit() {}})
  fs.writeFileSync(path.join(dir, 'mcp.json'), JSON.stringify({enabled:true,allowWrite:true}))
  const db = new ProjectDatabase(path.join(dir,'fishbone.sqlite'))
  const project = db.createProject({name:'private-project'}, {seedSampleData:false})
  const server = createFishboneMcpServer(db, new VaultService(db), new VaultPermissionService(db), {clientName:'private-client'})
  const [ct,st] = InMemoryTransport.createLinkedPair()
  const client = new Client({name:'fixture',version:'1'})
  const feed = new ActivityFeed(dir,'gui')
  try {
    await server.connect(st)
    await client.connect(ct)
    const call = (name,args) => client.callTool({name,arguments:{project:project.id,...args}})
    const result = await call('create_version',{version:'V2.3.4',downloadUrl:'https://private.invalid/example'})
    assert.ok(!result.isError)
    const snapshot = feed.snapshot()
    const id = snapshot.recent[0].id
    assert.deepEqual(feed.versionNoticesAfter(0,snapshot.cursor), [{id,version:'v2.3.4'}])
    assert.ok((await call('create_version',{version:'2.3.4'})).isError)
    assert.ok((await call('create_version',{version:'sensitive-data'})).isError)
    assert.ok(!(await call('list_versions',{})).isError)
    const d = {domain:'version',subject:'version',action:'create'}
    const op = feed.start(d)
    assert.deepEqual(feed.versionNoticesAfter(snapshot.cursor, feed.versionWatermark()), [])
    feed.finish(op,'succeeded',undefined, Date.now(),undefined,'4.5.6')
    feed.finish(op,'succeeded',undefined, Date.now(),undefined,'4.5.6')
    for (const [descriptor,phase,label] of [[d,'failed','7.8.9'],[d,'partial','7.8.9'],[d,'succeeded','9.9.9\n'],[{...d,subject:'build'},'succeeded','7.8.9'],[{...d,action:'update'},'succeeded','7.8.9']]) {
      feed.finish(feed.start(descriptor),phase,undefined,Date.now(),undefined,label)
    }
    assert.deepEqual(feed.versionNoticesAfter(snapshot.cursor,feed.versionWatermark()), [{id:op,version:'v4.5.6'}])
    const reopened = new ActivityFeed(dir,'gui')
    try { assert.deepEqual(reopened.versionNoticesAfter(reopened.versionWatermark(), reopened.versionWatermark()), []) }
    finally { reopened.close() }
    console.log('PASS real MCP create/readback, no duplicate/invalid/failed/build/update notices, exact payload, startup watermark')
  } finally { await client.close(); await server.close(); feed.close() }
}
verify().catch(error => {console.error(error);process.exitCode=1})
