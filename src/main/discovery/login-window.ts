import { randomUUID } from 'node:crypto'
import { BrowserWindow, session as electronSession, shell } from 'electron'
import type { DiscoveryRule } from '../../shared/discovery'

type Row = Record<string, unknown>

export interface CookieLoginResult {
  cookie: string
  username?: string
}

export interface CookieLoginOptions {
  parent?: BrowserWindow | null
  rule: DiscoveryRule
  title?: string
  timeoutMs?: number
  /** Optional online check; rejecting means the site has not finished signing in yet. */
  verify?: (cookie: string) => Promise<{ username?: string }>
}

function isIpv4(host: string): boolean { return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) }
function isIpv6(host: string): boolean { return host.includes(':') }

/** Reduce a hostname to the cookie scope used by Chromium's login page. */
function cookieRoot(hostname: string): string {
  const host = hostname.toLowerCase()
  if (isIpv4(host) || isIpv6(host) || host === 'localhost') return host
  const parts = host.split('.')
  if (parts.length <= 2) return host
  const lastTwo = parts.slice(-2).join('.')
  const multiPart = new Set(['com.cn', 'net.cn', 'org.cn', 'gov.cn', 'co.uk', 'co.jp', 'com.hk', 'com.tw', 'com.au'])
  return (multiPart.has(lastTwo) ? parts.slice(-3) : parts.slice(-2)).join('.')
}

function allowedRoots(rule: DiscoveryRule): string[] {
  const roots = new Set<string>()
  if (rule.auth?.loginUrl) {
    try { roots.add(cookieRoot(new URL(rule.auth.loginUrl).hostname)) } catch { /* cleanAuth already validated it */ }
  }
  if (rule.domain) roots.add(cookieRoot(rule.domain))
  for (const host of rule.auth?.cookieDomains ?? []) roots.add(cookieRoot(host))
  return [...roots].filter(Boolean)
}

function hostAllowed(hostname: string, roots: string[]): boolean {
  const host = hostname.toLowerCase()
  return roots.some(root => host === root || host.endsWith(`.${root}`))
}

function urlAllowed(raw: string, roots: string[]): boolean {
  try {
    const url = new URL(raw)
    return (url.protocol === 'https:' || url.protocol === 'http:') && hostAllowed(url.hostname, roots)
  } catch { return false }
}

function browserUserAgent(): string {
  if (process.platform === 'darwin') return 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'
  if (process.platform === 'win32') return 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'
  return 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'
}

function cookieHeader(cookies: Electron.Cookie[]): string {
  return [...cookies].sort((a, b) => a.name.localeCompare(b.name)).map(cookie => `${cookie.name}=${cookie.value}`).join('; ')
}

/**
 * Open a sandboxed, in-memory Chromium profile at the source's login page. The user
 * signs in normally (QR code / phone); we read HttpOnly and regular cookies through
 * Electron's session API, then close the window and wipe its browser storage.
 * The cookie is only returned to the main process caller for encrypted account storage.
 */
export async function openCookieLoginWindow(options: CookieLoginOptions): Promise<CookieLoginResult | null> {
  const { rule } = options
  const auth = rule.auth
  if (!auth || auth.type !== 'cookie' || !auth.loginUrl) throw new Error('该来源未配置浏览器登录地址')
  const loginUrl = auth.loginUrl
  const required = [...new Set((auth.cookieNames ?? []).map(name => name.toLowerCase()))]
  if (!required.length) throw new Error('来源规则未声明需要获取的 Cookie 名称')
  const roots = allowedRoots(rule)
  if (!urlAllowed(loginUrl, roots)) throw new Error('登录地址与来源域名不匹配')

  const partition = `discovery-login-${randomUUID()}`
  const ses = electronSession.fromPartition(partition, { cache: false })
  const userAgent = browserUserAgent()
  ses.setUserAgent(userAgent)
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  ses.on('will-download', event => event.preventDefault())

  const win = new BrowserWindow({
    parent: options.parent ?? undefined,
    modal: Boolean(options.parent),
    width: 560, height: 760, show: false, center: true,
    autoHideMenuBar: true, backgroundColor: '#ffffff',
    title: options.title ?? '登录',
    webPreferences: {
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      devTools: false,
    },
  })
  win.setMenuBarVisibility(false)
  const show = () => { if (!win.isDestroyed()) { win.show(); win.focus() } }
  win.once('ready-to-show', show)
  // Some login pages pause before first paint; still make sure the user sees the window.
  const showFallback = setTimeout(show, 1200)

  return await new Promise<CookieLoginResult | null>((resolve, reject) => {
    let settled = false
    let checking = false
    let verifying = false
    let lastVerify = 0
    let pollTimer: NodeJS.Timeout | undefined
    let deadline: NodeJS.Timeout | undefined

    const finish = (value: CookieLoginResult | null, error?: Error) => {
      if (settled) return
      settled = true
      if (pollTimer) clearInterval(pollTimer)
      if (deadline) clearTimeout(deadline)
      clearTimeout(showFallback)
      if (!win.isDestroyed()) win.destroy()
      void ses.clearStorageData().catch(() => {})
      if (error) reject(error); else resolve(value)
    }

    const readCookies = async () => {
      const all = await ses.cookies.get({})
      return all.filter(cookie => hostAllowed((cookie.domain ?? '').replace(/^\./, ''), roots))
    }

    const check = async () => {
      if (settled || checking || verifying) return
      checking = true
      try {
        const cookies = await readCookies()
        const names = new Set(cookies.map(cookie => cookie.name.toLowerCase()))
        if (!required.every(name => names.has(name))) return
        const cookie = cookieHeader(cookies)
        if (!options.verify) { finish({ cookie }); return }
        if (Date.now() - lastVerify < 2500) return
        lastVerify = Date.now()
        verifying = true
        const info = await options.verify(cookie)
        if (!settled) finish({ cookie, ...(info.username ? { username: info.username } : {}) })
      } catch { /* The user is still signing in, or the site is not ready yet. */ }
      finally {
        verifying = false
        checking = false
      }
    }

    win.webContents.on('will-navigate', (event, url) => {
      if (urlAllowed(url, roots)) return
      event.preventDefault()
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    })
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (urlAllowed(url, roots)) void win.loadURL(url).catch(() => {})
      else if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
    win.on('closed', () => { if (!settled) finish(null) })
    win.loadURL(loginUrl).catch(() => { finish(null, new Error('无法打开登录页面，请检查网络后重试')) })
    pollTimer = setInterval(() => { void check() }, 500)
    void check()
    deadline = setTimeout(() => finish(null, new Error('登录超时，请重试')), options.timeoutMs ?? 5 * 60 * 1000)
  })
}