/**
 * Xiaohongshu requests use the site's signed web API. The rule still declares
 * endpoints, payload and parsers; this adapter only adds the request signature
 * and validates which Xiaohongshu endpoints a rule is allowed to call.
 */
import { CryptoConfig, Xhshow } from '@ikenxuan/xhshow-ts'
import { createHash, randomBytes, randomInt } from 'node:crypto'
import type { DiscoveryRequest } from '../../shared/discovery'
import { publicJson } from './public-http'

type Row = Record<string, unknown>
type QueryKind = 'list' | 'search' | 'lookup' | 'tab'
type TabKind = string | undefined

export const XHS_API_HOST = 'edith.xiaohongshu.com'
export const XHS_APP_ID = 'xhs-pc-web'
// specs observed in October 2026: the signed web client reports webBuild 6.57.6.
// A logged-in cookie's own webBuild value still wins inside xhshow-ts.
const xhsConfig = new CryptoConfig().withOverrides({ DATA_WEB_BUILD: '6.57.6' })
export const XHS_USER_AGENT = xhsConfig.PUBLIC_USERAGENT

const endpoints: Record<string, { method: 'GET' | 'POST'; kinds: QueryKind[]; tabs?: TabKind[] }> = {
  '/api/sns/web/v1/search/notes': { method: 'POST', kinds: ['search'] },
  '/api/sns/web/v2/search/notes': { method: 'POST', kinds: ['search'] },
  '/api/sns/web/v1/feed': { method: 'POST', kinds: ['lookup', 'tab'], tabs: ['body', 'article', 'gallery'] },
  '/api/sns/web/v1/homefeed': { method: 'POST', kinds: ['list'] },
  '/api/sns/web/v2/comment/page': { method: 'GET', kinds: ['tab'], tabs: ['comments'] },
  '/api/sns/web/v2/note/collect/page': { method: 'GET', kinds: ['list'] },
  '/api/sns/web/v1/note/like/page': { method: 'GET', kinds: ['list'] },
  '/api/sns/web/v1/board/user': { method: 'GET', kinds: ['list'] },
  '/api/sns/web/v1/board/note': { method: 'GET', kinds: ['list'] },
}

/** These account-scoped read endpoints need the signed-in user's numeric id. */
const selfScopedPaths = new Set(['/api/sns/web/v2/note/collect/page', '/api/sns/web/v1/note/like/page', '/api/sns/web/v1/board/user'])
export function xhsNeedsSelfUserId(pathname: string): boolean { return selfScopedPaths.has(pathname) }

let client: Xhshow | undefined
const signer = () => client ??= new Xhshow(xhsConfig)

export interface XhsSignedRequest {
  method: 'GET' | 'POST'
  headers: Record<string, string>
  body?: string
}

/** Accept only the read endpoints the built-in Xiaohongshu rule needs. */
export function checkXhsRequest(ruleId: string, request: DiscoveryRequest, target: URL, method: string, kind: QueryKind, tabKind?: TabKind): void {
  if (ruleId !== 'red') throw new Error('该请求仅属于小红书来源')
  if (target.protocol !== 'https:' || target.hostname !== XHS_API_HOST) throw new Error('小红书请求只能访问 edith.xiaohongshu.com')
  if (request.auth && request.auth !== 'none') throw new Error('小红书使用来源账号 Cookie，不支持请求级鉴权')
  if (request.credential) throw new Error('小红书请求不能填写请求级凭证')
  if (Object.keys(request.headers ?? {}).length) throw new Error('小红书请求头由签名器生成，请移除自定义请求头')
  const allowed = endpoints[target.pathname]
  if (!allowed) throw new Error('小红书规则只能使用内置的只读接口')
  if (!allowed.kinds.includes(kind)) throw new Error('小红书规则把接口用到了不支持的模块')
  if (kind === 'tab' && allowed.tabs && !allowed.tabs.includes(tabKind)) throw new Error('小红书详情页签使用了不匹配的接口')
  if (method !== allowed.method) throw new Error('小红书接口请求方法不匹配')
  if (allowed.method === 'POST' && target.search) throw new Error('小红书 POST 请求不能携带查询参数')
  if (request.method !== allowed.method) throw new Error('小红书请求方法配置不匹配')
  if (request.path !== target.pathname) throw new Error('小红书请求路径配置不匹配')
}

const cookieMap = (value: string): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const part of value.split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const key = part.slice(0, index).trim()
    if (key) out[key] = part.slice(index + 1).trim()
  }
  return out
}

export function validateXhsCredential(value: string): string {
  const cookie = value.trim().replace(/^cookie\s*:\s*/i, '')
  if (!cookie || cookie.length > 65536 || /[\r\n]/.test(cookie)) throw new Error('账号凭据无效或已过期：小红书 Cookie 格式无效')
  const parsed = cookieMap(cookie)
  if (!parsed.a1 || !parsed.web_session) throw new Error('账号凭据无效或已过期：小红书 Cookie 需包含 a1 和 web_session，请在账号管理里粘贴登录后的完整 Cookie')
  return cookie
}

/** Add the browser signature headers without ever logging or exposing the cookie. */
export function signXhsRequest(target: URL, method: 'GET' | 'POST', body: Row | null | undefined, credential: string): XhsSignedRequest {
  const cookie = validateXhsCredential(credential)
  const sign = signer()
  let dynamic: Record<string, string>
  if (method === 'POST') {
    if (target.search) throw new Error('小红书 POST 请求不能携带查询参数')
    dynamic = sign.signHeadersPost(target.pathname, cookie, XHS_APP_ID, body ?? {}, undefined, undefined, 'xys', undefined, true)
  } else {
    const params = Object.fromEntries(target.searchParams.entries())
    dynamic = sign.signHeadersGet(target.pathname, cookie, XHS_APP_ID, params, undefined, undefined, 'xys', undefined, false)
  }
  // Static browser headers mirror a logged-in XHS web session. Signature fields
  // are appended by xhshow-ts above; Content-Type is only meaningful for POST.
  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    'User-Agent': XHS_USER_AGENT,
    Origin: 'https://www.xiaohongshu.com',
    Referer: 'https://www.xiaohongshu.com/',
    Cookie: cookie,
    ...(method === 'POST' ? { 'Content-Type': 'application/json;charset=UTF-8' } : {}),
    ...dynamic,
  }
  return { method, headers, ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}) }
}

function fail(message: string): never { throw new Error(message) }

/** Map XHS envelope failures to actionable UI errors. Session errors mark the account expired. */
export function assertXhsPayload(payload: unknown): void {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('小红书返回的数据格式不符')
  const row = payload as Row
  const numeric = typeof row.code === 'number' ? row.code : Number(row.code)
  const code = Number.isFinite(numeric) ? numeric : undefined
  const ok = row.success === true || (row.success === undefined && (code === 0 || code === 1000))
  if (ok && (code === undefined || code === 0 || code === 1000)) return
  const server = typeof row.msg === 'string' ? row.msg.trim().slice(0, 120) : ''
  if (code === -101 || code === -100 || code === -3) fail('账号凭据无效或已过期：小红书登录已失效，请在账号管理中重新登录并粘贴完整 Cookie')
  if (code === -1) fail('小红书请求校验失败（签名或请求已过期），请稍后重试')
  if (code === 461 || code === 471) fail('小红书触发了安全验证，请先在浏览器打开小红书完成验证后再试')
  if (code === 429 || /频繁|限流|风控/.test(server)) fail('小红书请求受限，请稍后再试')
  fail(`小红书请求失败：${server || (code !== undefined ? `code ${code}` : '未知错误')}`)
}

export function xhsSearchId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = randomBytes(21)
  let out = ''
  for (const byte of bytes) out += alphabet[byte % alphabet.length]
  return out
}

export function xhsRequestId(): string {
  return `${randomInt(1, 0x7ffffffe)}-${Date.now()}`
}

export function xhsSearchSource(kind: QueryKind): string {
  if (kind === 'list') return 'pc_feed'
  if (kind === 'search') return 'pc_search'
  return 'pc_search'
}

/** Only return a token from the URL the user explicitly pasted; never accepts a missing/invalid one. */
export function xhsLinkToken(url: URL): { xsec_token: string; xsec_source: string } | null {
  const token = url.searchParams.get('xsec_token') ?? ''
  const source = url.searchParams.get('xsec_source') ?? 'pc_search'
  if (!token) return null
  if (token.length > 512 || /[\s\x00-\x1f\x7f]/.test(token) || !/^[a-z][a-z0-9_]{1,20}$/i.test(source)) return null
  return { xsec_token: token, xsec_source: source }
}

export function isXhsLoginUrl(raw: string | undefined): boolean {
  if (!raw) return false
  try {
    const host = new URL(raw).hostname.toLowerCase()
    return host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com')
  } catch { return false }
}

/** Confirm the browser cookie belongs to a signed-in session before saving the account. */
export async function verifyXhsLogin(cookie: string, fetchImpl?: typeof fetch): Promise<{ username?: string; userId?: string }> {
  const target = new URL(`https://${XHS_API_HOST}/api/sns/web/v2/user/me`)
  const signed = signXhsRequest(target, 'GET', null, cookie)
  const { data } = await publicJson(target, AbortSignal.timeout(12000), fetchImpl, signed.headers, { method: 'GET', site: '小红书' })
  assertXhsPayload(data)
  const envelope = data as Row
  const info = envelope.data && typeof envelope.data === 'object' && !Array.isArray(envelope.data) ? envelope.data as Row : {}
  if (info.guest === true) throw new Error('登录尚未完成')
  const userId = String(info.user_id ?? info.userId ?? info.userid ?? '').trim()
  if (userId) selfUserIds.set(selfUserIdKey(cookie), userId)
  const rawUser = info.user_info ?? info.user ?? info
  const user = rawUser && typeof rawUser === 'object' && !Array.isArray(rawUser) ? rawUser as Row : {}
  const name = [user.nickname, user.nick_name, user.nickName, info.nickname].find(v => typeof v === 'string' && v.trim())
  return { ...(name ? { username: String(name).trim().slice(0, 80) } : {}), ...(userId ? { userId } : {}) }
}

// `/note/collect/page`, `/note/like/page` and `/board/user` need the signed-in numeric user id.
// Cache it per credential so paging and switching account modules do not call /user/me every time.
const selfUserIds = new Map<string, string>()
const selfUserIdKey = (credential: string) => createHash('sha256').update(credential).digest('hex')

export async function xhsSelfUserId(credential: string, fetchImpl?: typeof fetch, signal?: AbortSignal): Promise<string> {
  const key = selfUserIdKey(credential)
  const cached = selfUserIds.get(key)
  if (cached) return cached
  const target = new URL(`https://${XHS_API_HOST}/api/sns/web/v2/user/me`)
  const signed = signXhsRequest(target, 'GET', null, credential)
  const { data } = await publicJson(target, signal ?? AbortSignal.timeout(12000), fetchImpl, signed.headers, { method: 'GET', site: '小红书' })
  assertXhsPayload(data)
  const envelope = data as Row
  const info = envelope.data && typeof envelope.data === 'object' && !Array.isArray(envelope.data) ? envelope.data as Row : {}
  if (info.guest === true) throw new Error('账号凭据无效或已过期：小红书登录已失效，请在账号管理中重新登录')
  const userId = String(info.user_id ?? info.userId ?? info.userid ?? '').trim()
  if (!userId || userId.length > 64) throw new Error('无法获取当前小红书账号 ID，请在账号管理中重新登录')
  selfUserIds.set(key, userId)
  return userId
}

/** Covers are returned as http CDN URLs; only the HTTPS xhscdn origin is trusted for display/cache. */
export function xhsImageUrl(value: unknown): string {
  if (typeof value !== 'string') return ''
  let raw = value.trim()
  if (!raw) return ''
  if (raw.startsWith('//')) raw = 'https:' + raw
  try {
    const url = new URL(raw)
    if (url.protocol === 'http:') url.protocol = 'https:'
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return ''
    const host = url.hostname.toLowerCase()
    if (host !== 'xhscdn.com' && !host.endsWith('.xhscdn.com')) return ''
    return url.href
  } catch { return '' }
}

/** Append the per-note security token to the public link so reopening and refresh keep working. */
export function xhsShareUrl(base: string, raw: Row): string {
  const token = typeof raw.xsec_token === 'string' ? raw.xsec_token : ''
  if (!token) return base
  const url = new URL(base)
  url.searchParams.set('xsec_token', token)
  if (typeof raw.xsec_source === 'string' && raw.xsec_source) url.searchParams.set('xsec_source', raw.xsec_source)
  return url.href
}
