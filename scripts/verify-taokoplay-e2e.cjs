// Run after compiling: node scripts/verify-taokoplay-e2e.cjs [--one-live-login] [--executable=/path/to/FishBone]
// FISHBONE_SMOKE_ARGS adds Chromium flags such as "--no-sandbox --disable-gpu" for restricted environments.
// Default mode runs with FISHBONE_TELEMETRY=off so smoke runs stay offline, then verifies the settings page
// has no statistics switch and the feedback flow still works. The opt-in flag sends one production startup report.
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
const smokeArgs = (process.env.FISHBONE_SMOKE_ARGS ?? '').split(/\s+/).filter(Boolean)
const root = path.resolve(__dirname, '..')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-taokoplay-e2e-'))
const ledgerDir = path.join(profile, 'taokoplay')
function ledger() {
  const name = fs.existsSync(ledgerDir) && fs.readdirSync(ledgerDir).find(f => f.endsWith('.login.json'))
  return name ? JSON.parse(fs.readFileSync(path.join(ledgerDir, name), 'utf8')) : null
}
const env = { ...process.env, FISHBONE_USER_DATA: profile, FISHBONE_ALLOW_MULTI: '1' }
// Statistics are always on in the app; the smoke test keeps its isolated profile off the production endpoint.
if (!liveLogin) env.FISHBONE_TELEMETRY = 'off'
delete env.VITE_DEV_SERVER_URL
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(executable || require('electron'), [ ...(executable ? [] : [root]), ...smokeArgs, `--user-data-dir=${profile}`, '--remote-debugging-pipe'], { env, stdio: ['ignore', 'ignore', process.env.FISHBONE_SMOKE_DEBUG ? 'inherit' : 'ignore', 'pipe', 'pipe'] })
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
  await until('settings entry', () => evaluate(`!!document.querySelector('.fn-settings')`))
  await evaluate(`document.querySelector('.fn-settings').click()`)
  await until('general settings', () => evaluate(`document.querySelector('.settings-content h4')?.textContent === '常规'`))
  const generalText = `document.querySelector('.settings-content').innerText`
  assert.equal(await evaluate(`${generalText}.includes('发送使用统计')`), false, 'The statistics switch must be removed')
  assert.equal(await evaluate(`${generalText}.includes('隐私')`), false, 'The privacy section must be removed')
  assert.equal(await evaluate(`typeof desktopApi.taokoplay.reportingEnabled`), 'undefined', 'The reporting IPC must be removed')

  await click('关于')
  await until('about page', () => evaluate(`!!document.querySelector('.tp-settings')`))
  assert.equal(await evaluate(`document.querySelector('.set-about-footer')?.textContent.includes('基本运行统计')`), true)
  await click('填写反馈')
  await until('feedback form', () => evaluate(`!!(${button('发送反馈')})`))
  assert.equal(await evaluate(`(${button('发送反馈')}).disabled`), true)
  assert.equal(await evaluate(`!!document.querySelector('.modal-close')`), true)
  assert.match(await evaluate(`desktopApi.taokoplay.feedback({content:'',authorName:''}).then(() => 'ACCEPTED', e => String(e.message))`), /反馈内容无效/)

  if (liveLogin) {
    const started = new Date().toISOString()
    await until('login acknowledgement', () => {
      const records = ledger()?.records
      if (records?.some(record => record.blocked)) {
        throw Error('SDK blocked the login event. Check the SDK diagnostic code in the main-process log (FISHBONE_SMOKE_DEBUG=1).')
      }
      return records?.length === 0
    }, 65000)
    const page = await evaluate(`desktopApi.taokoplay.articles(1)`)
    assert.ok(Array.isArray(page.list), 'Article list should be an array')
    console.log(JSON.stringify({defaultStartup:1,started,acknowledged:new Date().toISOString(),articles:page.list.length}))
  } else {
    // The preference file was removed; FISHBONE_TELEMETRY=off must keep the ledger empty.
    await delay(1000)
    assert.equal(ledger(), null, 'Smoke runs must not write startup statistics')
  }
  console.log(JSON.stringify({ui:target.url,privacySectionRemoved:true,statisticsSwitchRemoved:true,feedbackValidated:true,liveLogin}))
}
run().catch(error => { console.error(error.message); process.exitCode = 1 }).finally(() => { child.kill() })
