// 用 Electron 离屏渲染把品牌 SVG 转成 1024 PNG，供 electron-builder 生成 icns/ico 使用
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const svg = path.join(root, 'src/renderer/public/branding/fishbone.svg')
const out = path.join(root, 'build/icon.png')

app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1024,
    height: 1024,
    show: false,
    transparent: true,
    frame: false,
    webPreferences: { offscreen: true },
  })
  const svgData = fs.readFileSync(svg, 'utf8')
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;padding:0;width:1024px;height:1024px;overflow:hidden;background:transparent}
    svg{display:block;width:1024px;height:1024px}
  </style></head><body>${svgData}</body></html>`
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
  await new Promise((r) => setTimeout(r, 600))
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 })
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, image.toPNG())
  console.log('[icons] 已生成', out, image.getSize())
  app.quit()
})
