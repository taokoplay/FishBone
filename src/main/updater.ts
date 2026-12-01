import { app, BrowserWindow, ipcMain, net, shell } from 'electron'
import type { UpdateChannel, UpdateState } from '../shared/desktop-api'

const REPO = 'taokoplay/FishBone'
const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`

/**
 * 应用更新。
 *
 * 渠道决定能力，不是开关：
 * - auto：直发版（Windows NSIS / Linux AppImage），走 electron-updater 下载并安装
 * - manual：直发但当前构建未签名（macOS），Squirrel.Mac 会拒绝替换，只能引导去发布页
 * - app-store / microsoft-store：更新由商店负责，这里只提供说明（Apple 2.4.5(vii) 不允许自更新）
 * - development：未打包运行，不检查更新
 *
 * 注意：electron-updater 只在 auto 渠道里按需 require —— MAS 构建禁用了 autoUpdater 模块，
 * 顶层 import 会直接把应用带崩。
 */
const state: UpdateState = {
  channel: 'development',
  currentVersion: app.getVersion(),
  status: 'idle',
}

type AutoUpdater = typeof import('electron-updater').autoUpdater
let engine: AutoUpdater | null = null

function detectChannel(): UpdateChannel {
  const flags = process as NodeJS.Process & { mas?: boolean; windowsStore?: boolean }
  if (flags.mas === true) return 'app-store'
  if (flags.windowsStore === true) return 'microsoft-store'
  if (!app.isPackaged) return 'development'
  // 未签名构建无法通过 Squirrel.Mac 的签名校验，自动安装会失败
  if (process.platform === 'darwin') return 'manual'
  return 'auto'
}

function publish(patch: Partial<UpdateState>): UpdateState {
  Object.assign(state, patch)
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('updater:state', state)
  }
  return state
}

/** 逐段比较 x.y.z，返回 1 / 0 / -1 */
function compareVersions(a: string, b: string): number {
  const parse = (value: string) => value.replace(/^v/i, '').split(/[.+-]/).slice(0, 3).map((part) => Number.parseInt(part, 10) || 0)
  const left = parse(a)
  const right = parse(b)
  for (let i = 0; i < 3; i += 1) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1
  }
  return 0
}

function autoUpdater(): AutoUpdater {
  if (engine) return engine
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { autoUpdater } = require('electron-updater') as typeof import('electron-updater')
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('checking-for-update', () => publish({ status: 'checking', message: undefined }))
  autoUpdater.on('update-available', (info) => publish({ status: 'available', version: info.version, message: undefined }))
  autoUpdater.on('update-not-available', () => publish({ status: 'none', version: undefined, message: undefined }))
  autoUpdater.on('download-progress', (progress) => publish({ status: 'downloading', progress: Math.round(progress.percent) }))
  autoUpdater.on('update-downloaded', (info) => publish({ status: 'downloaded', version: info.version, progress: 100 }))
  autoUpdater.on('error', (error) => publish({ status: 'error', message: error?.message ?? '更新出错' }))
  engine = autoUpdater
  return autoUpdater
}

/** macOS 直发渠道：查 GitHub 最新 Release 并引导下载 */
async function checkGitHubRelease(): Promise<UpdateState> {
  publish({ status: 'checking', message: undefined })
  try {
    const response = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' },
    })
    if (!response.ok) throw new Error(`更新服务返回 ${response.status}`)
    const data = (await response.json()) as { tag_name?: string; html_url?: string }
    const version = (data.tag_name ?? '').replace(/^v/i, '')
    const releaseUrl = data.html_url ?? RELEASES_PAGE
    if (!version) throw new Error('没有可用的版本信息')
    if (compareVersions(version, state.currentVersion) > 0) return publish({ status: 'available', version, releaseUrl, message: undefined })
    return publish({ status: 'none', version: undefined, releaseUrl, message: undefined })
  } catch (error) {
    return publish({ status: 'error', message: (error as Error).message || '检查更新失败' })
  }
}

async function check(): Promise<UpdateState> {
  switch (state.channel) {
    case 'auto':
      publish({ status: 'checking', message: undefined })
      try {
        await autoUpdater().checkForUpdates()
      } catch (error) {
        publish({ status: 'error', message: (error as Error).message || '检查更新失败' })
      }
      return state
    case 'manual':
      return checkGitHubRelease()
    case 'app-store':
      return publish({ status: 'none', message: '更新由 Mac App Store 提供' })
    case 'microsoft-store':
      return publish({ status: 'none', message: '更新由 Microsoft Store 提供' })
    default:
      return publish({ status: 'none', message: '开发模式不检查更新' })
  }
}

async function download(): Promise<UpdateState> {
  if (state.channel !== 'auto' || state.status !== 'available') return state
  publish({ status: 'downloading', progress: 0 })
  try {
    await autoUpdater().downloadUpdate()
  } catch (error) {
    publish({ status: 'error', message: (error as Error).message || '下载更新失败' })
  }
  return state
}

function install(): void {
  if (state.channel !== 'auto' || state.status !== 'downloaded') return
  autoUpdater().quitAndInstall()
}

export function registerUpdater(): void {
  state.channel = detectChannel()
  ipcMain.handle('updater:get', () => state)
  ipcMain.handle('updater:check', () => check())
  ipcMain.handle('updater:download', () => download())
  ipcMain.handle('updater:install', () => install())
  // 只做引导下载，不代替系统打开商店
  ipcMain.handle('updater:open-release', () => shell.openExternal(state.releaseUrl ?? RELEASES_PAGE))
  if (state.channel === 'auto') {
    // 首屏之后再静默探测一次，失败不打扰用户
    setTimeout(() => {
      if (state.status === 'idle') void check()
    }, 8000)
  }
}
