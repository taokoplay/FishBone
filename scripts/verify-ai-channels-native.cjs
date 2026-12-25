'use strict'

/**
 * 设置 → 模型渠道 的真实 Electron 探针：
 * 真实 preload IPC + React + 加密存储，隔离 profile，不访问任何外部网络。
 * 覆盖：设置导航 → 新建模型渠道（含模型、密钥、用量面板）→ 媒体服务（预设、凭据）→ 默认图片服务 → 重载恢复。
 * 受限环境没有 Chromium sandbox 权限时：ELECTRON_DISABLE_SANDBOX=1 electron --no-sandbox scripts/verify-ai-channels-native.cjs
 */
const { app, BrowserWindow, nativeTheme } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')

const SHOTS = process.env.FISHBONE_AI_SCREENSHOTS || path.join(__dirname, '..', '..', '04-development', 'verification-ai-channels')
const LOG = process.env.FISHBONE_AI_PROBE_LOG || '/tmp/fishbone-ai-channels-probe.log'
fs.writeFileSync(LOG, '')
const log = (message) => fs.appendFileSync(LOG, new Date().toISOString() + ' ' + message + '\n')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-ai-native-'))
const profile = path.join(tmp, 'profile')
const projects = path.join(tmp, 'projects')
fs.mkdirSync(profile, { recursive: true })
fs.mkdirSync(projects, { recursive: true })

if (process.platform === 'darwin') app.setActivationPolicy('prohibited')
app.setPath('userData', profile)
Object.assign(process.env, { FISHBONE_USER_DATA: profile, FISHBONE_ALLOW_MULTI: '1', FISHBONE_TELEMETRY: 'off' })
delete process.env.VITE_DEV_SERVER_URL
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ language: 'zh-CN', defaultProjectDir: projects }))
fs.writeFileSync(path.join(profile, 'mcp.json'), JSON.stringify({ enabled: false, http: { enabled: false } }))

const consoleErrors = []
app.on('browser-window-created', (_event, win) => {
  win.webContents.on('console-message', (...args) => {
    const details = typeof args[1] === 'object' && args[1] !== null ? args[1] : { level: args[1], message: args[2] }
    if (details.level === 'error' || details.level === 3) consoleErrors.push(String(details.message ?? ''))
  })
})

require('../dist/main/main.js')

async function until(label, read, ms = 25000) {
  log('wait: ' + label)
  const deadline = Date.now() + ms
  let lastError = null
  while (Date.now() < deadline) {
    try { const value = await read(); if (value) return value } catch (error) { lastError = error }
    await wait(80)
  }
  throw new Error('TIMEOUT ' + label + (lastError ? ' :: ' + lastError.message : ''))
}

;(async () => {
  log('app ready')
  await app.whenReady()
  log('app.whenReady resolved')
  const main = await until('main window', () => BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith('/index.html') && !win.webContents.isLoading()))
  console.log('[ai-probe] main window ready')
  const ui = (script) => main.webContents.executeJavaScript(script)
  const text = async (selector) => (await ui(`document.querySelector(${JSON.stringify(selector)})?.innerText || ''`)).trim()
  const click = async (selector) => {
    const clicked = await ui(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) return false; el.click(); return true })()`)
    assert.ok(clicked, 'could not click ' + selector)
  }
  const clickText = async (selector, label) => {
    const clicked = await ui(`(() => {
      const nodes = [...document.querySelectorAll(${JSON.stringify(selector)})]
      const el = nodes.find((node) => (node.innerText || '').trim() === ${JSON.stringify(label)}) || nodes.find((node) => (node.innerText || '').trim().includes(${JSON.stringify(label)}))
      if (!el || el.disabled) return false
      el.click()
      return true
    })()`)
    assert.ok(clicked, 'could not click text ' + label + ' in ' + selector)
  }
  const setValue = async (selector, value) => {
    const ok = await ui(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)})
      if (!el) return false
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)})
      el.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    })()`)
    assert.ok(ok, 'missing input ' + selector)
  }
  const setNth = async (selector, index, value) => {
    const ok = await ui(`(() => {
      const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]
      if (!el) return false
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)})
      el.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    })()`)
    assert.ok(ok, 'missing nth input ' + selector + '[' + index + ']')
  }
  const chooseOption = async (ariaLabel, optionLabel) => {
    await click('button[aria-label=' + JSON.stringify(ariaLabel) + ']')
    await until('option popover', () => ui('!!document.querySelector(".set-select-popover")'))
    const picked = await ui(`(() => {
      const nodes = [...document.querySelectorAll('.set-select-popover .menu-item')]
      const el = nodes.find((node) => (node.innerText || '').trim() === ${JSON.stringify(optionLabel)}) || nodes.find((node) => (node.innerText || '').trim().includes(${JSON.stringify(optionLabel)}))
      if (!el) return false
      el.click()
      return true
    })()`)
    assert.ok(picked, 'option missing: ' + optionLabel + ' for ' + ariaLabel)
  }
  const shot = async (name) => {
    // 窗口被其他应用遮挡时合成器会停帧；先置顶并请求整页重绘再取图。
    main.show()
    main.setAlwaysOnTop(true)
    main.moveTop()
    main.webContents.invalidate()
    await wait(180)
    await main.webContents.capturePage()
    await wait(220)
    fs.mkdirSync(SHOTS, { recursive: true })
    fs.writeFileSync(path.join(SHOTS, name + '.png'), (await main.webContents.capturePage()).toPNG())
  }
  const snapshot = async () => {
    const result = await ui('window.desktopApi.ai.get()')
    assert.equal(result.ok, true, 'ai.get failed: ' + JSON.stringify(result))
    return result.snapshot
  }

  log('main window selected')
  await until('react shell', () => ui('!!document.querySelector(".fn-settings")'))
  console.log('[ai-probe] renderer ready')
  await click('.fn-settings')
  await until('settings nav', () => ui('!!document.querySelector(".rail-nav-item")'))
  await clickText('.rail-nav-item', '模型渠道')
  await until('ai channels page', () => ui('!!document.querySelector(".ai-channels")'))

  const emptyText = await text('.ai-channels')
  assert.ok(emptyText.includes('模型配置') && emptyText.includes('媒体配置'), 'tabs rendered')
  assert.ok(emptyText.includes('还没有模型渠道'), 'empty model state rendered')
  assert.ok(!emptyText.includes('还没有媒体服务'), 'model tab shows no media content')
  await shot('01-model-empty')
  console.log('[ai-probe] model tab empty state ready')

  /* 服务商预设：从 models.dev 全量目录选择 DeepSeek，自动填入协议、地址与常用模型 */
  await clickText('.ai-channels .set-btn', '新建渠道')
  await until('preset editor', () => ui('!!document.querySelector("#ai-channel-preset")'))
  assert.deepEqual(await ui('[...document.querySelectorAll(".ai-section-actions .set-btn")].map(n => n.innerText.trim())'), ['官方模型', '添加模型'])
  assert.equal(await ui('document.querySelector(".ai-section-actions .set-btn").disabled'), true, 'official models disabled before choosing a provider')
  assert.equal(await ui('document.querySelectorAll(".ai-model-group .ai-model-head").length'), 1, 'empty model list keeps the table header')
  assert.equal(await ui('!!document.querySelector(".ai-model-group .ai-model-empty")'), true)
  await chooseOption('服务商预设', 'DeepSeek')
  await until('preset applied', () => ui('document.querySelector("#ai-channel-name").value === "DeepSeek"'))
  assert.equal(await ui('document.querySelector(".ai-section-actions .set-btn").disabled'), false, 'official models enabled after choosing a provider')
  assert.equal(await ui('document.querySelector("#ai-channel-base-url").value'), 'https://api.deepseek.com')
  assert.equal(await ui('document.querySelectorAll(".ai-model-row:not(.ai-model-head)").length'), 2)
  assert.equal(await ui('document.querySelector(".ai-model-row:not(.ai-model-head) .ai-input").value'), 'deepseek-flash')
  assert.equal(await ui('document.querySelector("#ai-channel-preset").innerText.includes("DeepSeek")'), true)
  assert.equal(await ui('!!document.querySelector("#ai-channel-preset .set-select-label-icon .ai-provider-logo-mask")'), true)
  assert.ok((await ui('document.querySelector("#ai-channel-preset .ai-provider-logo-mask").style.maskImage')).includes('provider-logos/deepseek.svg'))
  await shot('02a-model-channel-preset')

  /* 官方模型弹窗：完整目录、搜索、多选加入模型列表 */
  assert.equal(await ui('[...document.querySelectorAll(".ai-section-actions .set-btn")].some(n => n.innerText.trim() === "官方模型")'), true)
  await chooseOption('服务商预设', 'OpenAI')
  await until('openai preset applied', () => ui('document.querySelector("#ai-channel-name").value === "OpenAI"'))
  await until('openai top models', () => ui('document.querySelectorAll(".ai-model-row:not(.ai-model-head)").length === 6'))
  await clickText('.ai-section-actions .set-btn', '官方模型')
  await until('official dialog open', () => ui('!!document.querySelector(".modal .ai-official-search")'))
  await until('official catalog loaded', () => ui('document.querySelectorAll(".ai-official-row").length > 0'))
  const officialText = await text('.modal')
  assert.ok(officialText.includes('OpenAI 官方模型'), 'official dialog title')
  assert.ok(officialText.includes('个对话模型'), 'official dialog count hint')
  const officialVisibleRows = await ui('document.querySelectorAll(".ai-official-row").length')
  assert.ok(officialVisibleRows < 30, 'official model list is virtualized')
  await shot('02c-official-models')
  await setValue('.ai-official-search', 'gpt-5.2')
  await until('filtered official model', () => ui('!!document.querySelector(\'.ai-official-row[title="gpt-5.2"]\')'))
  await ui('document.querySelector(\'.ai-official-row[title="gpt-5.2"] input\').click()')
  await until('one model selected', () => ui('document.querySelector(".ai-official-selected")?.innerText.trim() === "已选 1 个"'))
  await clickText('.modal .btn-primary', '添加 1 个模型')
  await until('official dialog closed', () => ui('!document.querySelector(".modal")'))
  await until('official model added', () => ui('document.querySelectorAll(".ai-model-row:not(.ai-model-head)").length === 7 && document.querySelectorAll(".ai-model-row:not(.ai-model-head)")[6].querySelector(".ai-input").value === "gpt-5.2"'))
  console.log('[ai-probe] official models dialog added a model')

  await click('.ai-drawer-foot .btn-ghost')
  await until('preset discard modal', () => ui('!!document.querySelector(".modal")'))
  await clickText('.modal .btn-danger', '放弃修改')
  await until('preset drawer closed', () => ui('!document.querySelector(".ai-drawer")'))
  console.log('[ai-probe] provider preset applied')

  /* 新建模型渠道：名称 / 接口 / 密钥 / 模型 / 上下文窗口 */
  await clickText('.ai-channels .set-btn', '新建渠道')
  await until('model editor', () => ui('!!document.querySelector("#ai-channel-name")'))
  assert.equal(await ui('document.querySelectorAll(".set-select-popover").length'), 0, 'closed selects render no option DOM')
  await until('model drawer', () => ui('!!document.querySelector(".ai-drawer") && !!document.querySelector(".topbar-task-close")'))
  assert.equal(await ui('document.querySelector(".ai-channels").inert'), true, 'settings page inert while drawer open')
  assert.ok((await ui('document.querySelector(".ai-drawer").innerText')).includes('新建模型渠道'), 'drawer carries editor title')
  assert.deepEqual(await ui('[...document.querySelectorAll(".ai-provider-mode-tabs .set-tab")].map(n => n.innerText.trim())'), ['服务商', '自定义'])
  assert.equal(await ui('document.querySelector(".ai-provider-mode-tabs .set-tab[aria-selected=true]")?.innerText.trim()'), '服务商')
  await clickText('.ai-provider-mode-tabs .set-tab', '自定义')
  await until('preset selector hidden', () => ui('!document.querySelector("#ai-channel-preset") && document.querySelector(".ai-provider-mode-row").children.length === 1'))
  assert.ok((await ui('document.querySelector(".ai-provider-mode-row").parentElement.querySelector(".hint").innerText')).includes('不套用预设'))
  await shot('02b-provider-custom-tab')
  await clickText('.ai-provider-mode-tabs .set-tab', '服务商')
  await until('preset selector shown', () => ui('!!document.querySelector("#ai-channel-preset")'))
  await clickText('.ai-provider-mode-tabs .set-tab', '自定义')
  await until('custom mode for manual flow', () => ui('!document.querySelector("#ai-channel-preset")'))
  await shot('02-model-channel-editor')
  await ui('document.querySelector("#ai-channel-name").focus()')
  assert.equal(await ui('document.activeElement === document.querySelector("#ai-channel-name")'), true)
  assert.equal(await ui('getComputedStyle(document.querySelector("#ai-channel-name")).outlineStyle'), 'none', 'focused input has no extra focus border')
  await ui('document.querySelector(".module-body").dispatchEvent(new MouseEvent("mousedown", {bubbles: true, cancelable: true, detail: 1}))')
  await until('outside click closes clean drawer', () => ui('!document.querySelector(".ai-drawer") && !document.querySelector(".topbar-task-close")'))
  await clickText('.ai-channels .set-btn', '新建渠道')
  await until('drawer reopened after outside click', () => ui('!!document.querySelector("#ai-channel-name")'))
  await clickText('.ai-provider-mode-tabs .set-tab', '自定义')
  await until('custom mode for manual flow again', () => ui('!document.querySelector("#ai-channel-preset")'))
  await setValue('#ai-channel-name', '原生探针渠道')
  await ui('document.querySelector(".module-body").dispatchEvent(new MouseEvent("mousedown", {bubbles: true, cancelable: true, detail: 1}))')
  await until('outside click discard guard', () => ui('!!document.querySelector(".modal") && document.querySelector(".modal").innerText.includes("放弃未保存的修改")'))
  await clickText('.modal .btn-ghost', '继续编辑')
  await until('outside click cancel keeps editor', () => ui('!!document.querySelector("#ai-channel-name") && !document.querySelector(".modal")'))
  await setValue('#ai-channel-base-url', 'https://api.example.com/v1')
  await setValue('#ai-channel-key', 'sk-native-probe-secret')
  await clickText('.ai-section-head .set-btn', '添加模型')
  await until('model row', () => ui('document.querySelectorAll(".ai-model-row:not(.ai-model-head) .ai-input").length === 3'))
  await setNth('.ai-model-row:not(.ai-model-head) .ai-input', 0, 'probe-model')
  await setNth('.ai-model-row:not(.ai-model-head) .ai-input', 2, '128000')
  await shot('03-model-channel-editor-filled')
  await clickText('.ai-drawer-foot .btn-primary', '保存')
  await until('model saved', () => ui('document.querySelector(".ai-cards .ai-card")?.innerText.includes("原生探针渠道")'))
  await until('model drawer closed', () => ui('!document.querySelector(".ai-drawer") && !document.querySelector(".ai-channels").inert && !document.querySelector(".topbar-task-close")'))
  let snap = await snapshot()
  assert.equal(snap.modelChannels.length, 1)
  assert.equal(snap.modelChannels[0].protocol, 'openai-chat')
  assert.equal(snap.modelChannels[0].baseUrl, 'https://api.example.com/v1')
  assert.equal(snap.modelChannels[0].credentialConfigured, true)
  assert.deepEqual(snap.modelChannels[0].models, [{ id: 'probe-model', name: 'probe-model', contextWindow: 128000 }])
  const channelId = snap.modelChannels[0].id
  assert.equal(JSON.stringify(await ui('window.desktopApi.ai.get()')).includes('sk-native-probe-secret'), false, 'renderer snapshot must not contain secret')
  const configFile = path.join(profile, 'ai-config.json')
  const disk = JSON.parse(fs.readFileSync(configFile, 'utf8'))
  assert.ok(/^[sl]1:/.test(disk.modelChannels[0].credential), 'credential stored encrypted')
  assert.equal(fs.readFileSync(configFile, 'utf8').includes('sk-native-probe-secret'), false, 'config file has no plaintext')
  const savedCard = await text('.ai-cards .ai-card')
  assert.ok(savedCard.includes('1 个模型') && savedCard.includes('已设置密钥'), 'saved model card summary')
  assert.equal(savedCard.includes('probe-model'), false, 'model list is omitted from the channel card')
  const deleteStyle = JSON.parse(await ui('JSON.stringify((() => { const s = getComputedStyle(document.querySelector(".ai-card .ai-row-remove")); return { background: s.backgroundColor, color: s.color } })())'))
  assert.notEqual(deleteStyle.background, 'rgba(0, 0, 0, 0)', 'delete button has a visible background')
  const cardLayout = JSON.parse(await ui('JSON.stringify((() => { const logo = document.querySelector(".ai-card .ai-provider-logo").getBoundingClientRect(); const title = document.querySelector(".ai-card .ai-card-title").getBoundingClientRect(); const url = document.querySelector(".ai-card .ai-card-url").getBoundingClientRect(); return { logoWidth: Math.round(logo.width), logoRight: logo.right, titleLeft: title.left, urlLeft: url.left } })())'))
  assert.equal(cardLayout.logoWidth, 32, 'provider icon enlarged')
  assert.ok(cardLayout.titleLeft > cardLayout.logoRight, 'title sits right of the icon')
  assert.ok(Math.abs(cardLayout.titleLeft - cardLayout.urlLeft) < 1, 'title and endpoint are left-aligned')
  assert.equal(await ui('!!document.querySelector(".ai-cards .ai-card .ai-provider-logo")'), true)
  await shot('04-model-channel-saved')
  console.log('[ai-probe] model channel saved')

  /* 用量：不支持的渠道给出明确说明；点击「用量」再次收起 */
  await clickText('.ai-card-side .set-btn', '用量')
  await until('usage error rendered', () => ui('document.querySelector(".ai-usage")?.innerText.includes("暂不支持通过 API 查询用量")'))
  assert.ok((await text('.ai-usage')).includes('账户级额度'), 'usage panel explains shared account scope')
  assert.equal(await ui('document.querySelector(".ai-card-side .set-btn[aria-expanded=true]")?.innerText.trim()'), '用量')
  await shot('04a-model-usage-unsupported')
  await clickText('.ai-card-side .set-btn', '用量')
  await until('usage panel hidden', () => ui('!document.querySelector(".ai-usage")'))
  console.log('[ai-probe] usage query panel toggles')

  /* 模型渠道不再提供全局默认模型入口。 */
  assert.equal(await ui('document.querySelectorAll(".ai-card .ai-default-btn").length'), 0, 'model channel cards have no default model buttons')
  assert.equal('defaultModel' in (await snapshot()), false, 'snapshot no longer exposes defaultModel')

  /* 媒体配置：空态 → 新建 OpenAI 预设 → 保存 → 编辑加密钥 → 选择默认图片服务 */
  await clickText('.set-tabs .set-tab', '媒体配置')
  await until('media panel', () => ui('document.querySelector(".ai-channels")?.innerText.includes("还没有媒体服务")'))
  await shot('05-media-empty')
  await clickText('.ai-channels .set-btn', '新建媒体服务')
  await until('media editor', () => ui('!!document.querySelector("#ai-media-name")'))
  assert.equal(await ui('document.querySelector("#ai-media-name").value'), 'OpenAI 图片生成')
  assert.equal(await ui('document.querySelector("#ai-media-base-url").value'), 'https://api.openai.com/v1')
  assert.ok((await ui('document.querySelector("#ai-media-provider .ai-provider-logo-mask").style.maskImage')).includes('provider-logos/openai.svg'))
  await ui('document.querySelector("#ai-media-provider").click()')
  await until('media provider options', () => ui('document.querySelectorAll(".set-select-popover .menu-item").length === 6'))
  assert.equal(await ui('document.querySelectorAll(".set-select-popover .ai-provider-logo").length'), 6, 'media service type options carry icons')
  await ui('window.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape"}))')
  await until('media provider popover closed', () => ui('!document.querySelector(".set-select-popover")'))
  assert.equal(await ui('document.querySelectorAll(".ai-model-row:not(.ai-model-head)").length'), 8)
  assert.equal(await ui('document.querySelector(".ai-model-row:not(.ai-model-head) .ai-input").value'), 'gpt-image-2')
  assert.equal(await ui('document.querySelectorAll(".ai-model-row:not(.ai-model-head)")[0].querySelectorAll(".ai-input")[1].value'), 'GPT Image 2')
  await clickText('.ai-model-row-media .ai-default-btn', '设为默认')
  await until('media editor model default', () => ui('document.querySelector(".ai-model-row-media .ai-default-btn")?.getAttribute("aria-pressed") === "true"'))
  await shot('06-media-editor-preset')
  await clickText('.ai-drawer-foot .btn-primary', '保存')
  await until('media saved', () => ui('document.querySelector(".ai-cards .ai-card")?.innerText.includes("OpenAI 图片生成")'))
  assert.ok((await ui('document.querySelector(".ai-cards .ai-card .ai-provider-logo-mask").style.maskImage')).includes('provider-logos/openai.svg'))
  snap = await snapshot()
  assert.equal(snap.mediaProfiles.length, 1)
  assert.equal(snap.mediaProfiles[0].provider, 'openai')
  assert.equal(snap.mediaProfiles[0].modelId, 'gpt-image-2')
  assert.equal(snap.mediaProfiles[0].credentialConfigured, false)
  assert.deepEqual(snap.mediaDefaults, { image: null, video: null, audio: null })
  await shot('07-media-saved')

  await clickText('.ai-card .set-btn', '编辑')
  await until('media editor with credential', () => ui('!!document.querySelector("#ai-media-key")'))
  await setValue('#ai-media-key', 'sk-native-media-secret')
  await clickText('.ai-drawer-foot .btn-primary', '保存')
  await until('media credential saved', async () => (await snapshot()).mediaProfiles[0]?.credentialConfigured === true)
  snap = await snapshot()
  assert.equal(JSON.stringify(await ui('window.desktopApi.ai.get()')).includes('sk-native-media-secret'), false)
  assert.equal(fs.readFileSync(configFile, 'utf8').includes('sk-native-media-secret'), false)
  assert.ok(/^[sl]1:/.test(JSON.parse(fs.readFileSync(configFile, 'utf8')).mediaProfiles[0].credential))

  await clickText('.ai-card .ai-default-btn', '设为默认（图片）')
  await until('image default set', async () => { const next = await snapshot(); return next.mediaDefaults.image === next.mediaProfiles[0].id })
  assert.equal(await ui('document.querySelector(".ai-card .ai-default-btn").getAttribute("aria-pressed")'), 'true')
  assert.equal(await ui('document.querySelector(".ai-card .ai-default-btn").innerText.trim()'), '默认（图片）')
  await clickText('.ai-card .ai-default-btn', '默认（图片）')
  await until('image default cleared', async () => (await snapshot()).mediaDefaults.image === null)
  await clickText('.ai-card .ai-default-btn', '设为默认（图片）')
  await until('image default set again', async () => { const next = await snapshot(); return next.mediaDefaults.image === next.mediaProfiles[0].id })
  await shot('08-media-saved-with-default')
  console.log('[ai-probe] media saved with default')

  /* 服务类型切换：条件字段、预设重置与未保存修改保护 */
  await clickText('.ai-channels .set-btn', '新建媒体服务')
  await until('new media editor', () => ui('!!document.querySelector("#ai-media-name")'))
  await chooseOption('服务类型', 'ComfyUI')
  await until('comfy fields', () => ui('!!document.querySelector("#ai-media-auth-kind")'))
  assert.ok((await ui('document.querySelector("#ai-media-provider .ai-provider-logo-mask").style.maskImage')).includes('provider-logos/comfyui.svg'))
  assert.equal(await ui('document.querySelector("#ai-media-base-url").value'), 'http://127.0.0.1:8188')
  assert.equal(await ui('document.querySelectorAll(".ai-model-row:not(.ai-model-head)").length'), 0)
  assert.ok((await text('.ai-drawer')).includes('当前为无认证方式，不会发送凭据。'))
  await chooseOption('认证方式', 'Bearer Token')
  await until('comfy credential', () => ui('!!document.querySelector("#ai-media-key")'))
  await click('.topbar-task-close')
  await until('discard modal', () => ui('!!document.querySelector(".modal")'))
  assert.ok((await text('.modal')).includes('放弃未保存的修改'))
  await clickText('.modal .btn-ghost', '继续编辑')
  await until('still editing', () => ui('!!document.querySelector("#ai-media-name")'))
  await click('.ai-drawer-foot .btn-ghost')
  await until('discard modal again', () => ui('!!document.querySelector(".modal")'))
  await clickText('.modal .btn-danger', '放弃修改')
  await until('back to media list', () => ui('!!document.querySelector(".ai-cards") && !document.querySelector(".ai-drawer")'))

  await clickText('.ai-channels .set-btn', '新建媒体服务')
  await until('new media editor for xiaomi', () => ui('!!document.querySelector("#ai-media-name")'))
  await chooseOption('服务类型', '小米 MiMo')
  await until('xiaomi fields', () => ui('!!document.querySelector("#ai-media-voice")'))
  assert.ok((await ui('document.querySelector("#ai-media-provider .ai-provider-logo-mask").style.maskImage')).includes('provider-logos/xiaomi.svg'))
  assert.equal(await ui('document.querySelector("#ai-media-voice").value'), 'mimo_default')
  assert.equal(await ui('document.querySelector("#ai-media-base-url").value'), 'https://api.xiaomimimo.com/v1')
  assert.equal(await ui('document.querySelector(".ai-model-row:not(.ai-model-head) .ai-input").value'), 'mimo-v2.5-tts')
  await click('.ai-drawer-foot .btn-ghost')
  await until('xiaomi discard modal', () => ui('!!document.querySelector(".modal")'))
  await clickText('.modal .btn-danger', '放弃修改')
  await until('xiaomi discarded', () => ui('!!document.querySelector(".ai-cards") && !document.querySelector(".ai-drawer")'))

  await clickText('.ai-channels .set-btn', '新建媒体服务')
  await until('new media editor for dreamina', () => ui('!!document.querySelector("#ai-media-name")'))
  await chooseOption('服务类型', '即梦 Dreamina')
  await until('dreamina fields', () => ui('!!document.querySelector("#ai-media-cli-path")'))
  assert.ok((await ui('document.querySelector("#ai-media-provider .ai-provider-logo-mask").style.maskImage')).includes('provider-logos/dreamina.svg'))
  assert.equal(await ui('!!document.querySelector("#ai-media-base-url")'), false)
  assert.ok((await text('.ai-drawer')).includes('即梦使用本机 CLI 的登录状态，这里不保存密钥。'))
  await click('.ai-drawer-foot .btn-ghost')
  await until('dreamina discard modal', () => ui('!!document.querySelector(".modal")'))
  await clickText('.modal .btn-danger', '放弃修改')
  await until('dreamina discarded', () => ui('!!document.querySelector(".ai-cards") && !document.querySelector(".ai-drawer")'))
  console.log('[ai-probe] conditional provider fields and discard guard ready')

  /* 暗色主题下两种配置都能正常阅读 */
  await ui('window.desktopApi.app.setAppearance("dark")')
  await wait(350)
  await shot('09-media-dark')
  await clickText('.set-tabs .set-tab', '模型配置')
  await until('model tab again', () => ui('document.querySelector(".ai-channels")?.innerText.includes("原生探针渠道")'))
  await shot('10-model-dark')
  await ui('window.desktopApi.app.setAppearance("light")')
  await wait(200)
  console.log('[ai-probe] theme screenshots ready')

  /* 重新载入窗口：配置和媒体默认项从磁盘恢复，界面仍可用 */
  const loaded = new Promise((resolve) => main.webContents.once('did-finish-load', resolve))
  main.webContents.reload()
  await loaded
  await until('react after reload', () => ui('!!document.querySelector(".fn-settings")'))
  await click('.fn-settings')
  await until('settings after reload', () => ui('!!document.querySelector(".rail-nav-item")'))
  await clickText('.rail-nav-item', '模型渠道')
  await until('ai page after reload', () => ui('!!document.querySelector(".ai-channels")'))
  await until('model restored', () => ui('document.querySelector(".ai-channels")?.innerText.includes("原生探针渠道")'))
  assert.equal(await ui('document.querySelectorAll(".ai-card .ai-default-btn").length'), 0, 'no default model button after reload')
  await clickText('.set-tabs .set-tab', '媒体配置')
  await until('media restored', () => ui('document.querySelector(".ai-channels")?.innerText.includes("OpenAI 图片生成")'))
  await until('media default restored', () => ui('document.querySelector(".ai-card .ai-default-btn[aria-pressed=true]")?.innerText.trim() === "默认（图片）"'))
  await shot('11-media-restored-after-reload')
  console.log('[ai-probe] reload restore ready')
  snap = await snapshot()
  assert.equal('defaultModel' in snap, false, 'snapshot still has no defaultModel after reload')
  assert.equal(snap.modelChannels.length, 1)
  assert.equal(snap.mediaProfiles.length, 1)
  assert.equal(snap.mediaProfiles[0].credentialConfigured, true)

  /* 浅色主题下复看列表与编辑页（渲染层偏好存 localStorage，重载后生效） */
  await ui('localStorage.setItem("fb.appearance", "light")')
  const loadedLight = new Promise((resolve) => main.webContents.once('did-finish-load', resolve))
  main.webContents.reload()
  await loadedLight
  await until('react light', () => ui('!!document.querySelector(".fn-settings")'))
  await click('.fn-settings')
  await until('settings light', () => ui('!!document.querySelector(".rail-nav-item")'))
  await clickText('.rail-nav-item', '模型渠道')
  await until('ai page light', () => ui('!!document.querySelector(".ai-channels")'))
  await until('light theme applied', () => ui('document.documentElement.dataset.theme === "light" || getComputedStyle(document.body).backgroundColor === "rgb(255, 255, 255)"'))
  await shot('12-model-light')
  await clickText('.set-tabs .set-tab', '媒体配置')
  await until('media light', () => ui('document.querySelector(".ai-channels")?.innerText.includes("OpenAI 图片生成")'))
  await shot('13-media-light')
  await clickText('.ai-card .set-btn', '编辑')
  await until('media editor light', () => ui('!!document.querySelector("#ai-media-name")'))
  await shot('14-media-editor-light')
  main.setAlwaysOnTop(false)
  console.log('[ai-probe] light screenshots ready')

  if (consoleErrors.length) console.warn('renderer console errors:', consoleErrors.slice(0, 10))
  console.log('ai channels native: settings navigation, model editor, media editor, defaults, encrypted IPC and reload OK')
  console.log('screenshots:', SHOTS)
})().then(() => {
  nativeTheme.themeSource = 'system'
  fs.rmSync(tmp, { recursive: true, force: true })
  app.quit()
}).catch((error) => {
  console.error(error)
  fs.rmSync(tmp, { recursive: true, force: true })
  app.exit(1)
})
