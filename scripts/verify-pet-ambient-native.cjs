// Desktop-only integration probe. Host clock offsets exist exclusively in this test process.
const { app, BrowserWindow, screen } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const profile = fs.mkdtempSync(path.join(os.tmpdir(),'fishbone-ambient-'))
const output = process.env.FISHBONE_AMBIENT_CAPTURE || path.join(profile,'captures')
fs.mkdirSync(output,{recursive:true})
app.setPath('userData',profile)
process.env.FISHBONE_USER_DATA = profile
process.env.FISHBONE_ALLOW_MULTI = '1'
delete process.env.VITE_DEV_SERVER_URL
let advance = 0
const { AmbientClock } = require('../dist/shared/pet-ambient.js')
for (const name of ['sample','reset']) {
  const fn = AmbientClock.prototype[name]
  AmbientClock.prototype[name] = function(now,...args) { return fn.call(this, now + advance,...args) }
}
require('../dist/main/main.js')
const wait = ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function until(name, check) {
  const deadline=Date.now()+15000
  do { if (await check()) return; await wait(35) } while(Date.now()<deadline)
  throw Error('Timed out: '+name)
}
const page = filename=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith(filename+'.html'))
async function verify() {
  await app.whenReady()
  await until('main',()=>page('index'))
  await page('index').webContents.executeJavaScript('desktopApi.pet.set(true)')
  await until('pet',()=>page('pet'))
  const pet=page('pet'), js=source=>pet.webContents.executeJavaScript(source)
  pet.webContents.on('console-message', (_e,level,message)=>{if(level>=2) console.error('[pet]',message)})
  const at=name=>js(`document.body.dataset.pose===${JSON.stringify(name)}`)
  const area=screen.getDisplayMatching(pet.getBounds()).workArea
  const cursor=screen.getCursorScreenPoint()
  // Keep the OS cursor untouched while making this probe's input deterministic.
  screen.getCursorScreenPoint = () => cursor
  const dbg = pet.webContents.debugger
  dbg.attach('1.3')
  await dbg.sendCommand('Input.setIgnoreInputEvents', { ignore: true })
  const x=cursor.x>area.x+area.width/2 ? area.x+30 : area.x+area.width-210
  pet.setPosition(x,area.y+45)
  async function capture(name) {
    await until(name,()=>at(name))
    const pixels=(await js(`(()=>{const c=document.querySelector('canvas[data-layer=ambient]');return c && !c.hidden && c.getContext('2d').getImageData(0,0,c.width,c.height).data.filter((v,i)=>i%4===3&&v>150).length})()`))
    assert.ok(pixels>2000, name+' must paint character pixels')
    const shot=await pet.webContents.capturePage()
    fs.writeFileSync(path.join(output,name+'.png'),shot.toPNG())
  }
  await capture('ambient-gentle').catch(async error => {
    console.error('Ambient startup', await js(`({pose:document.body.dataset.pose,visibility:document.visibilityState,reduced:matchMedia('(prefers-reduced-motion:reduce)').matches,canvas:!!document.querySelector('[data-layer=ambient]')})`))
    throw error
  })
  const first=await js(`document.querySelector('[data-layer=ambient]').dataset.frame`)
  await until('gentle advances',()=>js(`document.querySelector('[data-layer=ambient]').dataset.frame!==${JSON.stringify(first)}`))
  const stillBounds = pet.getBounds()
  await js(`(() => {
    const trace = []
    const stats = { paints: 0, nearby: 0, firstAt: performance.now(), lastAt: 0, trace }
    window.__petIdleProbe = stats
    window.fishbonePet.onNearbyPointer(point => { if (point) stats.nearby++ })
    window.addEventListener('pet-painted', () => {
      const pose = document.body.dataset.pose
      const frame = Number(document.querySelector('[data-layer=ambient]').dataset.frame)
      stats.paints++
      stats.lastAt = performance.now()
      if (trace.at(-1)?.pose !== pose) trace.push({ pose, frame })
    })
  })()`)
  try {
    for (const key of ['hairpin', 'notebook', 'peek']) {
      const pose = `ambient-${key}`
      await until(pose, () => js(`document.body.dataset.pose === '${pose}' && Number(document.querySelector('[data-layer=ambient]').dataset.frame) >= 20`))
      await capture(pose)
      await until(`${pose} returns to H3`, () => at('ambient-gentle'))
    }
  } catch (error) {
    console.error('Idle motion trace', await js(`({ ...window.__petIdleProbe, now: performance.now(), visibility: document.visibilityState, work: document.body.dataset.workState, pose: document.body.dataset.pose, frame: document.querySelector('[data-layer=ambient]').dataset.frame })`))
    throw error
  }
  const { trace } = await js('window.__petIdleProbe')
  assert.deepEqual(trace.slice(1), ['hairpin', 'gentle', 'notebook', 'gentle', 'peek', 'gentle']
    .map(key => ({ pose: `ambient-${key}`, frame: 0 })))
  assert.deepEqual(pet.getBounds(), stillBounds, 'Idle fidgets keep the native window anchored')
  console.log('PASS native H3 idle and all three one-shots return to frame zero')
  advance+=91_000
  await capture('ambient-affection')
  advance+=310_000
  await until('corner walk',()=>at('ambient-corner-walk'))
  const anchor=pet.getBounds()
  const recording=[]
  async function record() {
    const pose=await js(`({name:document.body.dataset.pose,frame:Number(document.querySelector('[data-layer=ambient]').dataset.frame)})`)
    const filename=`transition-${String(recording.length).padStart(3,'0')}.png`
    const time=Date.now(); fs.writeFileSync(path.join(output,filename),(await pet.webContents.capturePage()).toPNG())
    recording.push({...pose,time,filename})
  }
  for(let i=0;i<5;i++){await record();await wait(35)}
  advance+=45_000
  await until('corner settle',()=>at('ambient-settle'))
  while(await at('ambient-settle')) {await record();await wait(25)}
  const observed=recording.filter(f=>f.name==='ambient-settle').map(f=>f.frame)
  assert.ok(new Set(observed).size>=6 && observed.every((v,i)=>i===0 || v>=observed[i-1]),'settling pose advances once')
  await capture('ambient-twig')
  for(let i=0;i<42;i++){await record();await wait(40)}
  const rubFrames = recording.filter(f=>f.name==='ambient-twig').map(f=>f.frame)
  assert.equal(new Set(rubFrames).size,6)
  assert.ok(rubFrames.some((v,i)=>i>0 && v===0 && rubFrames[i-1]===5),'rub loops without standing')
  fs.writeFileSync(path.join(output,'transition.json'),JSON.stringify(recording))
  const corner=pet.getBounds()
  assert.ok(corner.y>anchor.y && corner.y+corner.height<=area.y+area.height)
  assert.ok(Math.min(corner.x-area.x,area.x+area.width-corner.x-corner.width)<=16)
  const { ActivityFeed }=require('../dist/main/activity-feed.js')
  const feed=new ActivityFeed(profile,'mcp')
  const op=feed.start({domain:'knowledge',subject:'document',action:'append'})
  await until('writing interrupts twig',()=>at('knowledge-writing'))
  advance+=320_000;await wait(240);assert.deepEqual(pet.getBounds(),corner)
  feed.finish(op,'succeeded'); feed.close()
  await until('receipt ends',()=>js(`document.body.dataset.workState==='idle'`))
  await dbg.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
  await until('reduced',()=>js(`matchMedia('(prefers-reduced-motion:reduce)').matches && document.querySelector('canvas[data-layer=ambient]').hidden`))
  advance+=320_000;await wait(250);assert.deepEqual(pet.getBounds(),corner);assert.ok(await at('rest'))
  dbg.detach();console.log('PASS ambient native movement, artwork, work priority, reduced motion',{anchor,corner,output})
}
verify().then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1)})
