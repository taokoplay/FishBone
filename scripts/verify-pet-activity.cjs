/* Build first, then run from desktop-client:
 * env -u ELECTRON_RUN_AS_NODE node_modules/.bin/electron scripts/verify-pet-activity.cjs
 * FISHBONE_ACTIVITY_QA_OUTPUT can point to a directory for the report and screenshots.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { app, BrowserWindow } = require('electron')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js')

const root = path.resolve(__dirname, '..')
const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-pet-activity-'))
const profile = path.join(runDir, 'profile')
const output = path.resolve(process.env.FISHBONE_ACTIVITY_QA_OUTPUT || path.join(runDir, 'evidence'))
const vault = path.join(runDir, 'vault')
for (const dir of [profile, output, vault]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
app.setPath('userData', profile)
process.env.FISHBONE_USER_DATA = profile
process.env.FISHBONE_ALLOW_MULTI = '1'
delete process.env.VITE_DEV_SERVER_URL
if (!app.requestSingleInstanceLock) throw new Error('Run this regression with the Electron GUI executable')

const secret = 'private-activity-fixture-'
const text = label => secret + label
const docs = [text('first.md'), text('second.md')]
const forbidden = text('restricted.md')
const partial = text('interrupted.md')
const gate = path.join(runDir, 'release-writes')
const transports = []
const protocolErrors = []
const report = { pass: false, platform: process.platform, electron: process.versions.electron, checks: [] }
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const read = (win, script) => win.webContents.executeJavaScript(script)
const page = name => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/' + name + '.html'))
const snapshot = win => read(win, 'desktopApi.activity.get()')
function passed(check) { report.checks.push(check) }
async function until(label, probe, timeout = 12000) {
  const end = Date.now() + timeout
  do { const value = await probe(); if (value) return value; await wait(45) } while (Date.now() < end)
  throw new Error('Timed out waiting for ' + label)
}
async function api(win, expression, ...args) {
  return read(win, `desktopApi.${expression}(...${JSON.stringify(args)})`)
}
async function capture(win, filename) {
  const image = await win.webContents.capturePage()
  assert.ok(!image.isEmpty(), 'Window capture must contain pixels')
  fs.writeFileSync(path.join(output, filename), image.toPNG())
}

// This child-only test fixture lets naturally asynchronous writes overlap deterministically,
// and simulates a body write failing after the empty document has actually been created.
// Every successful request still passes through the actual MCP process, DB, permissions and filesystem.
function writeFaultFixture() {
  const filename = path.join(runDir, 'activity-io-fixture.cjs')
  fs.writeFileSync(filename, `
const { VaultService } = require(${JSON.stringify(path.join(root, 'dist/main/vault/vault-service.js'))})
const original = VaultService.prototype.writeDocument
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
VaultService.prototype.writeDocument = async function (projectId, relativePath, content, ...more) {
  if (content === ${JSON.stringify(text('fail-body'))}) throw Error('injected second-stage write interruption')
  if (content === ${JSON.stringify(text('hold-body'))}) {
    const deadline = Date.now() + 35000
    while (!require('node:fs').existsSync(${JSON.stringify(gate)})) {
      if (Date.now() > deadline) throw Error('activity fixture gate timeout')
      await delay(30)
    }
  }
  return original.call(this, projectId, relativePath, content, ...more)
}
`, { mode: 0o600 })
  return filename
}
async function connect(name, shim) {
  const transport = new StdioClientTransport({ command: process.execPath,
    args: ['-r', shim, path.join(root, 'dist/main/mcp/mcp-entry.js')], cwd: root,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', FISHBONE_USER_DATA: profile }, stderr: 'pipe' })
  transports.push(transport)
  transport.stderr.resume()
  const client = new Client({ name, version: '1.0.0' })
  client.onerror = err => protocolErrors.push(err.name)
  await client.connect(transport, { timeout: 18000 })
  assert.equal(client.getServerVersion().name, 'fishbone')
  return client
}
async function call(client, name, args, success = true) {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 42000 })
  assert.equal(!result.isError, success, name + ' result')
  if (!success) return null
  return result.structuredContent ?? JSON.parse(result.content.filter(i => i.type === 'text').map(i => i.text).join('\n'))
}
function input(pet, type, x, y, modifiers = []) {
  const bounds = pet.getBounds()
  pet.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), globalX: bounds.x + Math.round(x),
    globalY: bounds.y + Math.round(y), button: 'left', clickCount: 1, modifiers })
}
async function bookmarkClick(pet) {
  const point = await read(pet, `(() => { const b = document.querySelector('.activity-bookmark'); if (!b || b.hidden) return null;
    const r = b.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2 } })()`)
  assert.ok(point, 'Actionable bookmark must be visible')
  input(pet, 'mouseMove', point.x, point.y); await wait(100)
  input(pet, 'mouseDown', point.x, point.y); await wait(35); input(pet, 'mouseUp', point.x, point.y)
}
async function gestures(pet) {
  const reduce = await read(pet, `matchMedia('(prefers-reduced-motion: reduce)').matches`)
  report.reducedMotion = reduce
  if (reduce) { report.gestures = 'skipped due to OS reduced motion'; return }
  await read(pet, `window.qaPoses = new Set(); new MutationObserver(() => qaPoses.add(document.body.dataset.pose)).observe(document.body, {attributes:true}); true`)
  // The host-sampled channel avoids moving the desktop user's OS cursor. Real native input is used below for grabbing.
  await wait(450) // let the initial host sample and renderer startup settle
  pet.webContents.send('pet:nearby-pointer', null)
  for (const x of [45,105,45,105,45,105,45,105,45,105]) { pet.webContents.send('pet:nearby-pointer', { x, y: 80 }); await wait(55) }
  await until('dizzy response', () => read(pet, `qaPoses.has('dizzy')`)).catch(async error => {
    console.error('gesture diagnostics', await read(pet, `({states:[...qaPoses],state:{...document.body.dataset},hidden:document.hidden,nearby:typeof fishbonePet?.onNearbyPointer})`)); throw error
  })
  input(pet, 'mouseMove', 90, 88); await wait(60); input(pet, 'mouseDown', 90, 88); await wait(35)
  input(pet, 'mouseMove', 65, 88, ['leftButtonDown'])
  await until('hold interrupts dizzy response', () => read(pet, `document.body.dataset.pose==='held'`))
  input(pet, 'mouseUp', 90, 88)
  await until('settle after hold', () => read(pet, `qaPoses.has('settle')`))
  passed('nearby reversals trigger dizzy; native grab interrupts it and release settles')
}

async function verify() {
  fs.writeFileSync(path.join(profile, 'mcp.json'), JSON.stringify({ enabled: true, allowWrite: true }), { mode: 0o600 })
  require(path.join(root, 'dist/main/main.js'))
  await app.whenReady()
  const main = await until('GUI', () => page('index'))
  await until('activity preload', () => read(main, '!!window.desktopApi?.activity'))
  assert.equal(await api(main, 'storageMode'), 'sqlite')
  const project = await api(main, 'projects.create', { name: text('project'), directory: runDir })
  const target = { project: project.id }
  await api(main, 'vault.bind', project.id, vault)
  fs.writeFileSync(path.join(vault, forbidden), 'protected baseline')
  await api(main, 'vault.setPermission', project.id, forbidden, 'file', { denyRead: true, denyWrite: true })
  const shim = writeFaultFixture()
  // Deliberately share a clientInfo.name: the test should distinguish real sessions independently of display names.
  const [clientA, clientB] = await Promise.all([0,1].map(() => connect(text('client'), shim)))
  const list = await call(clientA, 'list_projects', {})
  assert.ok(list.some(p => p.id === project.id), 'MCP must see the project created in the GUI profile')
  await api(main, 'pet.set', true)
  const pet = await until('pet ready', async () => {
    const w = page('pet'); return w?.isVisible() && await read(w, `!!window.petActivity && document.body.dataset.petInput==='ready'`) && w
  })
  assert.equal(pet.isFocusable(), false)
  await gestures(pet)
  // Inspect data received through the real bridge, plus every visible bookmark variant and its title.
  await read(pet, `window.qaActivity = {snapshots:[], labels:[], gestures:[]};
    petActivity.onChange(v => qaActivity.snapshots.push(JSON.stringify(v)));
    addEventListener('pet-gesture',e=>qaActivity.gestures.push(e.detail));
    const saveLabel=()=>{const b=document.querySelector('.activity-bookmark');qaActivity.labels.push([b?.innerText,b?.title].join(' '))};
    new MutationObserver(saveLabel).observe(document.querySelector('.activity-bookmark'),{attributes:true,characterData:true,childList:true,subtree:true}); true`)
  const requests = Promise.all(docs.map((doc,i) => call(i===0?clientA:clientB, 'create_document', { ...target, path: doc, content: text('hold-body') })))
  requests.catch(() => {}) // Attach immediately since native UI checks precede releasing the gate.
  try {
    const pending = await until('two real concurrent sessions', async () => {
      const s = await snapshot(main); return s.activeSessions === 2 && s.active.filter(row => row.subject==='document' && row.action==='create').length === 2 && s
    })
    assert.equal(new Set(pending.active.map(row=>row.sessionId)).size, 2)
    assert.ok(pending.active.every(row=>row.source==='mcp' && row.projectId===project.id))
    await until('visible write bookmark', () => read(pet, `document.body.dataset.workState==='write' && !document.querySelector('.activity-bookmark').hidden`))
    await capture(pet, 'concurrent-write.png')
    await bookmarkClick(pet)
    await until('activity center opened by physical bookmark click', () => read(main, `!!document.querySelector('dialog.activity-dialog[open]') && document.querySelector('.activity-stats')?.innerText.includes('2 个活跃会话')`))
    assert.equal(await read(pet, 'qaActivity.gestures.length'), 0, 'Clicking a bookmark must not trigger a pet gesture')
    await capture(main, 'activity-center-active.png')
    passed('two concurrent independent stdio sessions and native bookmark click open the live GUI activity center')
  } finally { fs.writeFileSync(gate, 'go') }
  const created = await requests
  assert.deepEqual(created.map(r=>r.created), docs)
  for (const doc of docs) assert.equal(fs.readFileSync(path.join(vault,doc),'utf8'), text('hold-body'))
  await call(clientA,'append_to_document',{...target,path:docs[0],content:text('append')})
  await call(clientB,'append_to_document',{...target,path:docs[0],content:text('append-two')})
  const version = await call(clientB,'create_version',{...target,version:'87.3.19'})
  assert.ok((await api(main,'versions.list',project.id)).some(v=>v.id===version.id))
  await until('deduplicated summary after writes', () => read(pet, `document.querySelector('.activity-bookmark:not([hidden])')?.innerText.includes('文档变更 2 篇')`))
  passed('two document creates + two appends are summarized as two distinct documents; planning version committed')
  const prior = await snapshot(main)
  const mcpRows = prior.recent.filter(r=>r.source==='mcp' && r.projectId===project.id && r.action!=='read')
  assert.equal(mcpRows.length, 5)
  assert.ok(mcpRows.every(row=>row.phase==='succeeded'))
  const appended = mcpRows.filter(row=>row.action==='append')
  assert.equal(appended.length, 2); assert.ok(appended[0].resourceKey)
  assert.equal(appended[0].resourceKey, appended[1].resourceKey)
  assert.ok(mcpRows.some(row=>row.action==='create' && row.resourceKey===appended[0].resourceKey))
  const deniedFile = path.join(vault,forbidden)
  await call(clientA,'write_document',{...target,path:forbidden,content:text('denied-body')},false)
  assert.equal(fs.readFileSync(deniedFile,'utf8'), 'protected baseline')
  await call(clientB,'create_document',{...target,path:text('invalid.md'),content:42},false)
  assert.equal(fs.existsSync(path.join(vault,text('invalid.md'))),false)
  await call(clientB,'create_document',{...target,path:partial,content:text('fail-body')},false)
  assert.equal(fs.readFileSync(path.join(vault,partial),'utf8'),'')
  const final = await until('failed, invalid and partial terminal states', async () => {
    const s=await snapshot(main);const added=s.recent.filter(r=>r.source==='mcp'&&!prior.recent.some(old=>old.id===r.id));
    return added.length===3 && added.every(row=>row.phase!=='started') && {s,added}
  })
  assert.equal(final.s.activeSessions,0); assert.equal(final.s.active.length,0)
  assert.deepEqual(final.added.map(i=>i.phase).sort(),['failed','failed','partial'])
  assert.ok(final.added.filter(i=>i.phase==='failed').every(i=>i.resourceKey===null))
  await until('attention rows rendered', () => read(main, `document.querySelectorAll('.activity-phase-failed').length>=2 && document.querySelectorAll('.activity-phase-partial').length===1`))
  await read(main, `Array.from(document.querySelectorAll('.activity-filter button')).find(el=>el.innerText.includes('待查看')).click(); true`)
  assert.equal(await read(main, `document.querySelectorAll('dialog .activity-phase-succeeded').length`),0)
  const sensitive = await read(pet, `(async () => JSON.stringify({ observer: qaActivity, current: await petActivity.get(), label: document.body.innerText }))()`)
  assert.ok(!sensitive.includes(secret) && !sensitive.includes(profile) && !sensitive.includes(vault),'Pet snapshots, labels and visible details must be sanitized')
  assert.deepEqual(protocolErrors,[],'Both stdio channels remain protocol-clean')
  passed('permissions, malformed input and partial write never counted as success; protected path/title/body absent from actual pet snapshots and labels')
  await capture(main,'activity-center-attention.png')
  report.activeSessions=2; report.confirmedWrites=mcpRows.length; report.failurePhases=final.added.map(i=>i.phase)
  await api(main,'pet.set',false);await until('pet disposed',()=>!page('pet'))
  report.pass=true
}

verify().catch(error=>{report.error=error.stack;console.error(error)}).finally(async()=>{
  fs.writeFileSync(gate,'go')
  await Promise.allSettled(transports.map(t=>t.close()))
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2))
  console.log(`${report.pass?'PASS':'FAIL'} activity regression ${path.join(output,'report.json')}`)
  app.exit(report.pass?0:1)
})
