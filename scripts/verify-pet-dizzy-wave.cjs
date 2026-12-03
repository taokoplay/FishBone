/* Native artist review: use the real desktop pet with an isolated profile. */
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const run = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-dizzy-wave-'))
const output = path.resolve(process.env.FISHBONE_ACTION_PROOF || run)
fs.mkdirSync(output, { recursive: true })
app.setPath('userData', run)
process.env.FISHBONE_USER_DATA = run
process.env.FISHBONE_ALLOW_MULTI = '1'
delete process.env.VITE_DEV_SERVER_URL
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(label, read) {
  const limit = Date.now() + 10000
  do { const value = await read(); if (value) return value; await wait(20) } while (Date.now() < limit)
  throw Error('Timeout: ' + label)
}
const page = name => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/' + name + '.html'))
async function verify() {
  require(path.resolve(__dirname, '../dist/main/main.js'))
  await app.whenReady()
  const main = await until('main', () => page('index'))
  await main.webContents.executeJavaScript('desktopApi.pet.set(true)')
  const pet = await until('pet', () => page('pet'))
  const js = text => pet.webContents.executeJavaScript(text)
  const visiblePlate = file => js(`Array.from(document.querySelectorAll('.layers img')).some(i => !i.hidden && i.src.includes('/${file}-'))`)
  async function snap(name) { fs.writeFileSync(path.join(output, name+'.png'), (await pet.webContents.capturePage()).toPNG()) }
  await until('standing, input ready', () => js(`document.body.dataset.pose==='rest' && document.body.dataset.petInput==='ready'`))
  assert.equal(await js(`matchMedia('(prefers-reduced-motion: reduce)').matches`),false,'Requires normal system motion setting')
  await wait(250)
  await snap('idle')
  const b=pet.getBounds()
  for (const type of ['mouseMove','mouseDown','mouseUp']) {
    pet.webContents.sendInputEvent({ type, x:90, y:77, globalX:b.x+90, globalY:b.y+77, button:'left', clickCount:1 })
    await wait(25)
  }
  await until('peak palm visible', () => js(`document.body.dataset.pose === 'wave' && Number(document.body.dataset.waveFrame) >= 18 && Number(document.body.dataset.waveFrame) <= 35 && document.querySelector('canvas[data-layer="greetingWave"]')?.hidden === false`))
  await snap('greeting')
  await until('wave recovers',() => js(`document.body.dataset.pose==='rest'`))
  pet.webContents.send('pet:nearby-pointer',null)
  for (const x of [42,112,42,112,42,112,42,112]) { pet.webContents.send('pet:nearby-pointer',{x,y:75}); await wait(55) }
  await until('forehead contact plate',() => visiblePlate('dizzy-hold'))
  const start=Date.now();await snap('dizzy')
  await wait(210);assert.ok(await visiblePlate('dizzy-hold'),'contact must be visibly held')
  assert.equal(await js(`document.body.dataset.blink`),'closed')
  assert.deepEqual(pet.getBounds(),b,'dizziness must not move the window')
  await until('dizziness recovers',()=>js(`document.body.dataset.pose==='rest'`))
  await main.webContents.executeJavaScript('desktopApi.pet.set(false)')
  console.log('PASS click → broad palm, nearby reversals → closed-eye forehead hold → rest; fixed window. Captures:',output,'observed recovery ms:',Date.now()-start)
}
verify().then(()=>app.exit(0)).catch(error=>{console.error(error);app.exit(1)})
