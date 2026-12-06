/* Native regression for click playback, repeated taps and a midway pickup. Run with the built Electron client. */
const { app, BrowserWindow, screen } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const run = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-final-wave-'))
const output = process.env.FISHBONE_ACTION_PROOF || run
fs.mkdirSync(output, { recursive: true })
app.setPath('userData', run)
process.env.FISHBONE_USER_DATA = run
process.env.FISHBONE_ALLOW_MULTI = '1'
delete process.env.VITE_DEV_SERVER_URL
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(label, check) {
  const deadline = Date.now() + 10000
  do { const value = await check(); if (value) return value; await wait(22) } while (Date.now() < deadline)
  throw new Error('Timed out: ' + label)
}
const page = name => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/'+name+'.html'))
async function verify() {
  require(path.resolve(__dirname, '../dist/main/main.js'))
  await app.whenReady()
  const main = await until('main',() => page('index'))
  await until('main preload bridge', () => main.webContents.executeJavaScript('!!window.desktopApi?.pet'))
  await main.webContents.executeJavaScript('desktopApi.pet.set(true)')
  const pet = await until('pet',() => page('pet'))
  const js = code => pet.webContents.executeJavaScript(code)
  await until('registered artwork',() => js(`document.body.dataset.petInput==='ready' && document.body.dataset.pose==='rest'`))
  if (process.env.FISHBONE_ACTION_PROOF) fs.writeFileSync(path.join(output,'desktop-standing.png'),(await pet.webContents.capturePage()).toPNG())
  await js(`window.reviewFrames=[];new MutationObserver(()=>{ const f=document.body.dataset.waveFrame; if(f!==undefined && reviewFrames.at(-1)?.frame!==Number(f)) reviewFrames.push({frame:Number(f),at:performance.now()}) }).observe(document.body,{attributes:true,attributeFilter:['data-wave-frame']});true`)
  const input = (type, x, y, dragging = false, clickCount = 1) => {
    const b = pet.getBounds()
    pet.webContents.sendInputEvent({ type, x, y, globalX: b.x + x, globalY: b.y + y, button: 'left', clickCount,
      modifiers: dragging ? ['leftButtonDown'] : [] })
  }
  const tap = async (count = 1) => {
    input('mouseMove', 90, 77)
    await wait(25)
    input('mouseDown', 90, 77, false, count)
    await wait(25)
    input('mouseUp', 90, 77, false, count)
  }
  const pose=()=>js('document.body.dataset.pose');const frame=()=>js('Number(document.body.dataset.waveFrame ?? -1)')
  await tap();await until('actual wave frames',async()=>await frame()>=3);await tap();await until('second tap keeps playing',async()=>await frame()>=12)
  fs.writeFileSync(path.join(output,'desktop-greeting.png'),(await pet.webContents.capturePage()).toPNG())
  await until('greeting settles',async()=>await pose()==='rest' && await frame()===-1)
  const records=await js('reviewFrames');assert.ok(records.length>=12);assert.ok(records.every((v,i)=>i===0 || v.frame>records[i-1].frame),'repeat tap restarted playback');const duration=records.at(-1).at-records[0].at;assert.ok(duration>2100 && duration<3200,`actual playback ${duration}ms`)
  main.hide()
  await tap();await until('next greeting',async()=>await frame()>=3);input('mouseDown',90,77);await wait(35);input('mouseMove',70,76,true)
  await until('drag interrupts wave',async()=>await pose()==='held' && await frame()===-1)
  app.emit('activate', {}, true)
  assert.ok(!main.isVisible(), 'App activation during a desktop pet drag must not reveal the main window')
  const getCursorScreenPoint = screen.getCursorScreenPoint
  const dropBounds = pet.getBounds()
  screen.getCursorScreenPoint = () => ({ x: dropBounds.x + 70, y: dropBounds.y + 76 })
  input('mouseUp',70,76)
  await until('drop starts', async () => await pose() === 'settle')
  app.emit('activate', {}, true)
  assert.ok(!main.isVisible(), 'App activation at the pet drop point must not reveal the main window')
  screen.getCursorScreenPoint = () => ({ x: dropBounds.x + 220, y: dropBounds.y + 250 })
  app.emit('activate', {}, true)
  assert.ok(main.isVisible(), 'An app activation elsewhere keeps its normal behavior')
  main.hide()
  screen.getCursorScreenPoint = getCursorScreenPoint
  await until('release returns to rest',async()=>await pose()==='rest')
  await tap(2)
  await wait(150)
  assert.ok(!main.isVisible(), 'Single tap and drag keep the main window hidden')
  await tap(1)
  await tap(2)
  await until('double click reveals main window', () => main.isVisible())
  await main.webContents.executeJavaScript('desktopApi.pet.set(false)')
  console.log('PASS single tap, drag and drop activation guard, normal app activation, double-click open', records.length, 'frames seen,', duration.toFixed(0), 'ms;', output)
}
verify().then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1)})
