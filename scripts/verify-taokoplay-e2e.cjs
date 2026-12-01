// Run after compiling: node scripts/verify-taokoplay-e2e.cjs [--one-live-login] [--executable=/path/to/FishBone]
// Default mode reads live data and verifies feedback validation. The opt-in flag creates one production login per invocation.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const flags = process.argv.slice(2)
assert(flags.every(arg => arg === '--one-live-login' || arg.startsWith('--executable=')), 'Unknown argument')
const liveLogin = flags.includes('--one-live-login')
const executable = flags.find(arg => arg.startsWith('--executable='))?.slice('--executable='.length)
const root = path.resolve(__dirname, '..')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-taokoplay-e2e-'))
// Keep ordinary smoke tests offline for statistics; the live case exercises the fresh default.
if (!liveLogin) fs.writeFileSync(path.join(profile, 'taokoplay-reporting.json'), 'false')
const ledgerDir = path.join(profile, 'taokoplay')
function ledger() {
  const name = fs.existsSync(ledgerDir) && fs.readdirSync(ledgerDir).find(f => f.endsWith('.login.json'))
  return name ? JSON.parse(fs.readFileSync(path.join(ledgerDir, name), 'utf8')) : null
}
const env = { ...process.env, FISHBONE_USER_DATA: profile, FISHBONE_ALLOW_MULTI: '1' }
delete env.VITE_DEV_SERVER_URL
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(executable || require('electron'), [ ...(executable ? [] : [root]), `--user-data-dir=${profile}`, '--remote-debugging-pipe'], { env, stdio: ['ignore', 'ignore', process.env.FISHBONE_SMOKE_DEBUG ? 'inherit' : 'ignore', 'pipe', 'pipe'] })
let launchError
child.on('error', e => { launchError = e })
async function until(label, condition, timeout = 25000) {
  const deadline = Date.now() + timeout
  do {
    if (launchError) throw launchError
    assert(child.exitCode === null && child.signalCode === null, `Electron exited before ${label} (${child.exitCode || child.signalCode})`)
    const result = await condition()
    if (result) return result
    await delay(70)
  } while (Date.now() < deadline)
  throw Error(`Timed out waiting for ${label}`)
}
let sequence = 0
const pending = new Map()
let buffer = ''
child.stdio[4].setEncoding('utf8').on('data', chunk => {
  buffer += chunk
  let boundary
  while ((boundary = buffer.indexOf('\0')) !== -1) {
    const packet = JSON.parse(buffer.slice(0, boundary)); buffer = buffer.slice(boundary + 1)
    const callback = pending.get(packet.id)
    if (callback) callback(packet)
  }
})
function command(method, params = {}, sessionId) {
  const id = ++sequence
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(Error(`Timed out: ${method}`)) }, 30000)
    pending.set(id, packet => {
      clearTimeout(timer); pending.delete(id)
      if (packet.error) reject(Error(packet.error.message)); else resolve(packet.result)
    })
    child.stdio[3].write(JSON.stringify({id, method, params, sessionId}) + '\0')
  })
}
async function run() {
  const target = await until('FishBone built renderer', async () => {
    const {targetInfos} = await command('Target.getTargets')
    return targetInfos.find(page => page.type === 'page' && page.url === 'app://bundle/index.html')
  })
  const {sessionId} = await command('Target.attachToTarget', {targetId: target.targetId, flatten:true})
  async function evaluate(expression) {
    const response = await command('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true}, sessionId)
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || 'Renderer evaluation failed')
    return response.result.value
  }
  const button = label => `Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === ${JSON.stringify(label)})`
  async function click(label) { await until(label, () => evaluate(`!!(${button(label)})`)); await evaluate(`(${button(label)}).click()`) }
  const toggle = `document.querySelector('.tp-settings [role=switch]')`
  const state = `desktopApi.taokoplay.reportingEnabled()`
  await until('settings entry', () => evaluate(`!!document.querySelector('.fn-settings')`))
  await evaluate(`document.querySelector('.fn-settings').click()`)
  await click('关于')
  await until('reporting switch', () => evaluate(`!!${toggle}`))
  assert.equal(await evaluate(state), liveLogin)
  assert.equal(await evaluate(`${toggle}.getAttribute('aria-checked')`), String(liveLogin))
  assert.equal(await evaluate(`(${button('发送反馈')}).disabled`), true)
  assert.match(await evaluate(`desktopApi.taokoplay.feedback({content:'',authorName:''}).then(() => 'ACCEPTED', e => String(e.message))`), /反馈内容无效/)
  await click('查看文章')
  await until('article list success', () => evaluate(`!!(${button('刷新文章')})`))
  const articles = await evaluate(`document.querySelectorAll('.tp-settings button[aria-label^="阅读："]').length`)
  if (articles) {
    await evaluate(`document.querySelector('.tp-settings button[aria-label^="阅读："]').click()`)
    await until('article detail', () => evaluate(`!!document.querySelector('.tp-settings article h3')`))
    await click('返回列表')
  }
  await click('查看产品')
  await until('product list success', () => evaluate(`!!(${button('刷新产品')})`))
  const products = await evaluate(`(${button('刷新产品')}).closest('.set-group').querySelectorAll('.set-item').length - 1`)
  if (!liveLogin) assert.equal(ledger(), null, 'Explicit opt-out must prevent startup reporting')
  console.log(JSON.stringify({ui:target.url,reportingEnabled:liveLogin,articles,articleDetailTested:articles>0,products,invalidFeedbackRejected:true}))
  if (liveLogin) {
    const started = new Date().toISOString()
    try {
      await until('opted-in switch', () => evaluate(`${toggle}.getAttribute('aria-checked') === 'true' && !${toggle}.disabled`))
      assert.equal(await evaluate(state), true)
      // A fresh ledger only exists after enqueue. Before opting out, an empty queue means that the SDK consumed the matching server ACK.
      await until('login acknowledgement', () => {
        const records = ledger()?.records
        if (records?.some(record => record.blocked)) {
          throw Error('SDK blocked the login event. Check the SDK diagnostic code in the main-process log (FISHBONE_SMOKE_DEBUG=1).')
        }
        return records?.length === 0
      }, 65000)
      console.log(JSON.stringify({defaultStartup:1,started,acknowledged:new Date().toISOString()}))
    } finally {
      if (await evaluate(state)) await evaluate(`desktopApi.taokoplay.setReportingEnabled(false)`)
    }
    assert.equal(await evaluate(state), false)
    assert.equal(JSON.parse(fs.readFileSync(path.join(profile,'taokoplay-reporting.json'),'utf8')), false)
    assert.deepEqual(ledger().records, [])
  }
  console.log(JSON.stringify({finalEnabled:false,pass:true,liveLogin}))
}
run().catch(error => { console.error(error.message); process.exitCode = 1 }).finally(() => { child.kill() })
