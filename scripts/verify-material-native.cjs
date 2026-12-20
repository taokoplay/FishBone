'use strict'

// 构建后运行。仅使用临时目录，复用真实主进程、preload、渲染层和目录监听。
const { app, BrowserWindow, session, shell } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-material-native-'))
const profile = path.join(tmp, 'profile')
const projects = path.join(tmp, 'projects')
const root = path.join(projects, 'Asset', 'Collect')
fs.mkdirSync(profile)
fs.mkdirSync(root, { recursive: true })
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ defaultProjectDir: projects, language: 'zh-CN' }))
fs.writeFileSync(path.join(profile, 'mcp.json'), JSON.stringify({ enabled: false, http: { enabled: false } }))
app.setPath('userData', profile)
Object.assign(process.env, { HOME: profile, USERPROFILE: profile, FISHBONE_USER_DATA: profile, FISHBONE_ALLOW_MULTI: '1', FISHBONE_TELEMETRY: 'off' })
delete process.env.VITE_DEV_SERVER_URL
if (process.platform === 'darwin') app.setActivationPolicy('prohibited')
let revealed
shell.showItemInFolder = (target) => { revealed = target }
app.on('browser-window-created', (_event, win) => {
  win.hide()
  win.show = win.focus = win.moveTop = () => {}
  win.webContents.setBackgroundThrottling(false)
})
app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['https://*/*', 'http://*/*'] }, (_details, done) => done({ cancel: true }))
})

const mainReady = new Promise((resolve) => {
  app.on('browser-window-created', (_event, win) => {
    win.webContents.once('did-finish-load', () => {
      if (win.webContents.getURL().endsWith('/index.html')) resolve(win)
    })
  })
})
require('../dist/main/main.js')

async function exercise() {
  const main = await mainReady
  const ui = (script) => main.webContents.executeJavaScript(script)
  // 等待 React 提交 DOM 变化，不靠固定延迟放行。
  const until = (expr) => ui(`new Promise((resolve, reject) => {
    const observer = new MutationObserver(check)
    const timeout = setTimeout(() => { observer.disconnect(); reject(new Error(${JSON.stringify(expr)})) }, 8000)
    function check() { if (${expr}) { clearTimeout(timeout); observer.disconnect(); resolve(true) } }
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true })
    check()
  })`)
  const click = async (selector) => {
    const node = `document.querySelector(${JSON.stringify(selector)})`
    await until(`${node} && !${node}.disabled`)
    await ui(`${node}.click()`)
  }
  await click('.fn-collections')
  await click('.collections-new-btn')
  await click('.dropdown-menu .menu-item')
  await until(`document.querySelector('.modal .field input')`)
  await ui(`(() => {
    const input = document.querySelector('.modal .field input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '新建的目录')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await click('.modal-actions .btn-primary')
  await until(`document.querySelector('.mat-tree .kb-dir.active .kb-dir-name')?.textContent === '新建的目录'`)
  const folder = path.join(root, '新建的目录')
  assert.ok(fs.statSync(folder).isDirectory())
  await ui(`document.querySelector('.mat-tree .kb-dir.active').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 220, clientY: 110 }))`)
  const reveal = `[...document.querySelectorAll('.kb-node-menu .menu-item')].find(b => b.textContent.includes('打开文件位置'))`
  await until(reveal)
  await ui(`${reveal}.click()`)
  // 同一 IPC 队列上的下一请求返回时，定位入口已经完成。这里不触发额外扫描。
  const id = await ui(`window.desktopApi.materials.folders().then(rows => rows.find(row => row.name === '新建的目录').id)`)
  await ui(`window.desktopApi.materials.foldersCreate('子目录', ${JSON.stringify(id)})`)
  assert.equal(revealed, folder)
  assert.ok(fs.statSync(path.join(folder, '子目录')).isDirectory())
  console.log('PASS Electron: create dialog, physical directory, reveal path and nested IPC')

  const renamed = path.join(root, '磁盘改名')
  fs.renameSync(folder, renamed)
  fs.writeFileSync(path.join(renamed, '外部.txt'), 'from Finder')
  await until(`document.querySelector('.mat-tree .kb-dir.active .kb-dir-name')?.textContent === '磁盘改名'`)
  await until(`document.querySelector('.mat-name')?.textContent === '外部.txt'`)
  fs.renameSync(path.join(renamed, '外部.txt'), path.join(renamed, '子目录', '移动后.txt'))
  await until(`!document.querySelector('.mat-name') && document.querySelector('.mat-folder-title')?.textContent === '子目录'`)
  await click('.mat-folder-card')
  await until(`document.querySelector('.mat-name')?.textContent === '移动后.txt'`)
  fs.renameSync(renamed, path.join(tmp, 'outside'))
  await until(`document.querySelector('.mat-tree-root.active') && !document.querySelector('.mat-tree .kb-dir-group') && !document.querySelector('.mat-name')`)
  console.log('PASS Electron: automatic external rename, file discovery, move and removal reflected in both panels')
}

app.on('quit', () => {
  assert.equal(path.dirname(tmp), path.resolve(os.tmpdir()))
  assert.match(path.basename(tmp), /^fishbone-material-native-[a-zA-Z0-9]+$/)
  fs.rmSync(tmp, { recursive: true, force: true })
})
const timeout = setTimeout(() => { console.error('Electron material verification timed out'); app.exit(1) }, 40000)
exercise().then(() => { clearTimeout(timeout); app.exit(0) }).catch((error) => { console.error(error); app.exit(1) })
