import type { DiscoveryRequest } from './discovery'
import { checkData, checkText, choice, credentialRef, decode, fieldPath, object, readMapped, reserved, scalar, sensitive, text } from './discovery-parser'
import type { Dict } from './discovery-parser'

export function host(value: unknown): string {
  const domain = text(value, '域名', 253).toLowerCase()
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) throw Error('请填写纯域名，如 example.org')
  return domain
}

const variable = /\{([\w$\p{L}.\[\]-]+)\}/gu
function variablePath(key: string): string {
  const path = fieldPath(key)
  if (path.split(/[.\[\]]/).some(sensitive)) throw Error('请求变量不能引用敏感字段')
  return path
}

function template(value: string, inPath = false) {
  checkText(value)
  const literal = value.replace(variable, (token, key) => {
    if (credentialRef.test(token)) {
      if (inPath) throw Error('请求路径不能引用凭据')
    } else variablePath(key)
    return ''
  })
  if (/[{}]/.test(literal)) throw Error('请求变量无效')
}

function parameter(key: string, header = false) {
  if (!key || key.trim() !== key || reserved(decode(key)) || /[\x00-\x1f\x7f{}]/.test(key)
    || (header && !/^[!#$%&'*+.^_`|~\w-]+$/.test(key))) throw Error('参数名无效')
}

function checkPath(path: string) {
  const decoded = decode(path)
  if (!/^\/(?!\/)/.test(path) || /^\/\//.test(decoded) || /[\\\x00-\x1f\x7f]/.test(decoded) || /(?:^|\/)\.{1,2}(?:\/|$)/.test(decoded)) {
    throw Error('请求路径须以 / 开头，不能含域名或跳转目录')
  }
}

function requestPath(raw: unknown): string {
  const path = text(raw, '请求路径')
  if (!path) return ''
  const [base, ...rest] = path.split('?')
  checkPath(base)
  if (path.includes('#')) throw Error('请求路径不能包含锚点')
  template(decode(path), true)
  for (const [key, value] of new URLSearchParams(rest.join('?'))) {
    parameter(key)
    if (sensitive(key)) throw Error('路径的查询参数不能包含凭据')
    template(value, true)
  }
  return path
}

function headers(value: unknown): Record<string, string> {
  const result: Record<string, string> = {}
  const seen = new Set<string>()
  for (const [key, v] of Object.entries(object(value, '请求头'))) {
    parameter(key, true)
    const lower = key.toLowerCase()
    if (seen.has(lower)) throw Error('请求头名称重复')
    if (['host', 'connection', 'content-length', 'transfer-encoding', 'upgrade', 'proxy-authorization'].includes(lower)) throw Error('禁止覆盖传输请求头')
    seen.add(lower)
    const s = String(scalar(v))
    if (/[\x00-\x1f\x7f]/.test(s)) throw Error('请求头必须为单行文本')
    template(s)
    result[key] = s
  }
  return result
}

// Preserve the JSON type of a whole placeholder. Interpolation always produces text.
function walk(value: unknown, resolve?: (token: string, key: string) => unknown): unknown {
  if (Array.isArray(value)) return value.map(v => walk(v, resolve))
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, v]) => {
      parameter(key)
      return [key, walk(v, resolve)]
    }))
  }
  if (typeof value !== 'string') return value === null ? null : scalar(value)
  if (!resolve) { template(value); return value }
  const full = value.match(/^\{([^{}]+)\}$/)
  return full ? resolve(full[0], full[1]) : value.replace(variable, (token, key) => String(resolve(token, key)))
}

export function integer(value: unknown, min: number, max: number, label: string): number {
  if (!(typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) || !Number.isSafeInteger(Number(value))
    || Number(value) < min || Number(value) > max) throw Error(`${label}应为 ${min} 至 ${max} 的整数`)
  return Number(value)
}

function paging(value: unknown) {
  const p = object(value, '分页配置')
  const kind = choice(p.kind ?? 'none', ['none', 'page', 'offset', 'cursor', 'link'], '分页方式')
  const size = integer(p.size ?? 20, 1, 1000, '每页数量')
  const pageKey = text(p.pageKey, '分页参数') || (kind === 'offset' || kind === 'cursor' ? kind : 'page')
  const sizeKey = text(p.sizeKey, '数量参数') || (kind === 'link' ? 'per_page' : 'limit')
  for (const key of [pageKey, sizeKey]) {
    parameter(key)
    if (sensitive(key) || /[\s?&=#]/.test(key)) throw Error('分页参数名无效')
  }
  if (pageKey === sizeKey) throw Error('分页和数量参数不能重名')
  const nextPath = text(p.nextPath, '下一页路径')
  if (nextPath) variablePath(nextPath)
  return { kind, pageKey, sizeKey, size, nextPath }
}

export function cleanRequest(raw: unknown = {}) {
  checkData(raw)
  const input = object(raw, '请求配置')
  const method = choice(text(input.method ?? 'GET', '请求方法').toUpperCase(), ['GET', 'POST'], '请求方法')
  const path = requestPath(input.path)
  const auth = choice(input.auth ?? 'none', ['none', 'bearer', 'oauth2', 'apiKey'], '鉴权方式')
  const credential = text(input.credential, '凭证别名', 32)
  if (credential ? !/^[a-z\p{L}][\w.\p{L}-]*$/iu.test(credential) || /[a-z0-9]{24}|[a-f0-9]{16}/i.test(credential) : auth !== 'none') {
    throw Error('请填写短凭证别名，不能填写明文凭据')
  }
  const dependsOn = text(input.dependsOn, '依赖字段')
  if (dependsOn) variablePath(dependsOn)
  const pagination = paging(input.pagination === undefined ? {} : input.pagination)
  const h = input.headers ?? {}
  const q = object(input.query ?? {}, '查询参数')
  const b = object(input.body ?? {}, '请求体')
  for (const section of [h, q, b]) checkData(section, 'request')
  if (method === 'GET' && Object.keys(b).length) throw Error('请求体仅适用于 POST')
  return { method, path, headers: headers(h), query: walk(q) as Dict, body: walk(b) as Dict, auth, credential, pagination, dependsOn } satisfies DiscoveryRequest
}

/** Offline only: credential references remain placeholders and are never read from vars. */
export function buildRequestPlan(domain: string, config: DiscoveryRequest, vars: Dict = {}) {
  object(vars, '试算变量')
  const url = new URL(`https://${host(domain)}`)
  const d = cleanRequest(config)
  const p = d.pagination
  const page = integer(readMapped(vars, 'page') ?? 1, 1, Number.MAX_SAFE_INTEGER, '页码')
  const limit = integer(readMapped(vars, 'limit') ?? p.size, 1, 1000, '每页数量')
  const offset = integer(readMapped(vars, 'offset') ?? (page - 1) * limit, 0, Number.MAX_SAFE_INTEGER, '偏移量')
  const cursor = scalar(readMapped(vars, 'cursor') ?? '')
  const [owner, repo] = String(scalar(readMapped(vars, 'id') ?? '')).split('/')
  const context: Dict = { page, limit, offset, cursor }
  if (repo) { context.owner = readMapped(vars, 'owner') ?? owner; context.repo = readMapped(vars, 'repo') ?? repo }
  function read(token: string, key: string) {
    if (credentialRef.test(token)) return token
    const value = Object.hasOwn(context, key) ? context[key] : readMapped(vars, variablePath(key))
    if (value == null || typeof value === 'object') throw Error(`缺少可用的试算变量：${key}`)
    const v = scalar(value)
    checkText(String(v))
    return v
  }
  if (d.dependsOn) {
    const dependency = read('', d.dependsOn)
    if (!String(dependency).trim()) throw Error('缺少前级依赖')
    context.dependency = dependency
  }
  const [base, ...rest] = (d.path || requestPath(readMapped(vars, 'path')) || '/').split('?')
  const pathname = base.replace(variable, (token, key) => encodeURIComponent(String(read(token, key))))
  checkPath(pathname)
  url.pathname = pathname
  const params = url.searchParams
  for (const [key, value] of new URLSearchParams(rest.join('?'))) {
    params.append(key, value.replace(variable, (token, key) => String(read(token, key))))
  }
  const query = walk(d.query, read) as Dict
  checkData(query, 'request')
  for (const [key, value] of Object.entries(query)) {
    params.delete(key)
    for (const v of Array.isArray(value) ? value : [value]) params.append(key, v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''))
  }
  const body = d.method === 'POST' ? walk(d.body, read) as Dict : null
  checkData(body, 'request')
  if (p.kind !== 'none') {
    const bound = (key: string) => params.has(key) || Object.hasOwn(d.body, key)
    const index = p.kind === 'offset' ? offset : p.kind === 'cursor' ? cursor : page
    if (index !== '' && !bound(p.pageKey)) { checkText(String(index)); params.set(p.pageKey, String(index)) }
    if (!bound(p.sizeKey)) params.set(p.sizeKey, String(limit))
  }
  const h = headers(walk(d.headers, read))
  checkData(h, 'request')
  const has = (name: string) => Object.keys(h).some(key => key.toLowerCase() === name)
  if ((d.auth === 'bearer' || d.auth === 'oauth2') && !has('authorization')) h.Authorization = 'Bearer {credential}'
  if (d.auth === 'apiKey' && ![...Object.keys(h), ...Object.keys(query)].some(sensitive)) h['X-API-Key'] = '{credential}'
  if (body && !has('content-type')) h['Content-Type'] = 'application/json'
  return { url: url.href, method: d.method, headers: h, body }
}
