// pnpm build && pnpm exec electron scripts/verify-pet-stroll.cjs (requires desktop session)
const { app, screen, BrowserWindow, Tray } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-pet-stroll-'))
app.setPath('userData', profile)
process.env.FISHBONE_USER_DATA = profile
process.env.FISHBONE_ALLOW_MULTI = '1'
delete process.env.VITE_DEV_SERVER_URL
// Retain the actual native menu so this test can exercise the application's checkbox callbacks.
let trayMenu
const originalSetMenu = Tray.prototype.setContextMenu
Tray.prototype.setContextMenu = function (menu) { trayMenu = menu; return originalSetMenu.call(this, menu) }
require(path.join(__dirname, '../dist/main/main.js'))
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(name, check, timeout = 10000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const result = await check()
    if (result) return result
    await wait(30)
  }
  throw Error('Timed out: ' + name)
}
function toggle(label) {
  const item = trayMenu.items.find(it => it.label === label)
  assert.ok(item?.enabled, label)
  item.click(undefined, undefined, {})
}
const page = name => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith(name + '.html'))
async function verify() {
  await app.whenReady()
  const main = await until('main', () => page('index'))
  await main.webContents.executeJavaScript('desktopApi.pet.set(true)')
  const pet = await until('pet', () => page('pet'))
  const js = script => pet.webContents.executeJavaScript(script)
  await until('standing', () => js(`document.body.dataset.rig==='stand' && document.body.dataset.petInput==='ready'`))
  const anchor = pet.getBounds()
  await js(`window.seen = new Set(); new MutationObserver(() => {seen.add(document.body.dataset.blink); seen.add(document.body.dataset.pose)}).observe(document.body,{attributes:true}); true`)
  assert.equal(trayMenu.items.find(it => it.label === '附近散步').checked, false)
  await until('half and closed lids', () => js(`seen.has('half') && seen.has('closed')`), 15000)
  assert.deepEqual(pet.getBounds(), anchor)
  if (process.env.FISHBONE_PET_PREVIEW) fs.writeFileSync(process.env.FISHBONE_PET_PREVIEW, (await pet.webContents.capturePage()).toPNG())
  toggle('附近散步')
  const prefs = () => JSON.parse(fs.readFileSync(path.join(profile, 'desktop-pet.json'), 'utf8'))
  assert.equal(prefs().stroll, true)
  await until('walk with native movement', async () => pet.getBounds().x !== anchor.x && await js(`seen.has('walk') && seen.has('glance')`), 24000).catch(async error => {
    console.error('Walk diagnostics', { anchor, bounds: pet.getBounds(), prefs: prefs(), cursor: screen.getCursorScreenPoint(), states: await js(`({seen:[...seen], walk:typeof fishbonePet.onWalk, visibility:document.visibilityState, pose:document.body.dataset.pose})`) })
    throw error
  })
  const before = pet.getBounds(); assert.ok(Math.abs(before.x - anchor.x) <= 64)
  const send = (type, x, y) => pet.webContents.sendInputEvent({ type, x, y, globalX: pet.getBounds().x+x, globalY: pet.getBounds().y+y, button: 'left', clickCount: 1 })
  send('mouseMove', 90, 92); await wait(80); send('mouseDown', 90, 92); await wait(80)
  const held = pet.getBounds(); await wait(500); assert.deepEqual(pet.getBounds(), held)
  send('mouseUp', 90, 92)
  assert.deepEqual(prefs().position, { x:anchor.x, y:anchor.y })
  toggle('跟随鼠标'); assert.equal(prefs().follow,true); assert.equal(prefs().stroll,false)
  await main.webContents.executeJavaScript('desktopApi.pet.set(false)')
  console.log('PASS standing, blinking, opt-in stroll, glance, real travel, pause on press, saved anchor and exclusive follow mode', { anchor, before, display:screen.getPrimaryDisplay().id })
}
verify().then(()=>app.exit(0)).catch(error=>{console.error(error);app.exit(1)})
