import { createHash } from 'node:crypto'
import type { DiscoveryParser } from '../../shared/discovery'
import { decode, parseResponse, readMapped, sensitive, type Dict } from '../../shared/discovery-parser'
import { planRuleRequest, ruleOperation, type DiscoveryRuleContext } from '../../shared/discovery-runtime'
import type { AppleStoreEndpoints } from './apple-client'

type Operation = 'search' | 'lookup' | 'list' | 'reviews' | 'versions'
export const catalogHeaders = { Accept: 'application/json', Origin: 'https://apps.apple.com', Referer: 'https://apps.apple.com/' }
const catalogConstants = new Map(Object.entries(catalogHeaders).map(([name, value]) => [name.toLowerCase(), value]))

/** Only the official, anonymous read endpoints are configurable. Test bases are substituted after validation. */
export function planAppleRequest(ctx: DiscoveryRuleContext, operation: Operation, vars: Dict, endpoints: Required<AppleStoreEndpoints>) {
  const catalog = operation === 'reviews' || operation === 'versions'
  if (catalog && !ctx.tab) ctx = { ...ctx, tab: ctx.rule.tabs.find(t => t.enabled && t.kind === operation)?.label }
  const kind = catalog ? 'tab' : operation
  const plan = planRuleRequest(ctx, kind, vars)
  const { request, host } = plan
  const target = new URL(plan.url)
  if (plan.method !== 'GET' || plan.body || request.credential || (request.auth && request.auth !== 'none')) {
    throw new Error('App Store 仅允许匿名 GET 请求')
  }
  for (const headers of [request.headers ?? {}, plan.headers]) {
    for (const [name, value] of Object.entries(headers)) {
      if (!catalog || catalogConstants.get(name.toLowerCase()) !== value) throw new Error('App Store 不允许自定义请求头')
    }
  }
  for (const [key, value] of target.searchParams) {
    if (sensitive(key) || /\{(?:credential|token|api[_-]?key|access[_-]?token)\}/i.test(decode(value))) {
      throw new Error('App Store 不允许使用凭据')
    }
  }
  if (target.origin !== `https://${host}` || target.username || target.password || target.hash) {
    throw new Error('App Store 请求地址无效')
  }

  const path = target.pathname
  const { independent, limit } = ruleOperation(ctx, kind)
  let endpoint: keyof AppleStoreEndpoints
  let prefix = ''
  const itunes = operation === 'search' || operation === 'lookup'
  const itunesList = independent && (path === '/search' || path === '/lookup')
  if (host === 'itunes.apple.com' && ((itunes && path === `/${operation}`) || itunesList)) {
    endpoint = 'lookupBase'
  } else if (operation === 'list' && host === 'rss.marketingtools.apple.com'
      && /^\/api\/v2\/[a-z]{2}\/apps\/top-(?:free|paid)\/[1-9]\d{0,2}\/apps\.json$/.test(path)) {
    endpoint = 'marketingBase'
    prefix = '/api/v2'
  } else if (operation === 'list' && host === 'itunes.apple.com'
      && /^\/[a-z]{2}\/rss\/top(?:free|paid|grossing)(?:ipad|mac)?applications\/limit=[1-9]\d{0,2}\/(?:genre=\d+\/)?json$/.test(path)) {
    endpoint = 'legacyBase'
  } else if (catalog && host === 'apps.apple.com' && path === `/api/apps/v1/catalog/${vars.country}/apps/${vars.id}${operation === 'reviews' ? '/reviews' : ''}`) {
    endpoint = 'reviewsBase'
    prefix = '/api/apps'
  } else {
    throw new Error('不支持此 App Store 请求域名或路径')
  }
  const url = endpoints[endpoint] + path.slice(prefix.length) + target.search
  return { url, endpoint, headers: plan.headers, parser: plan.parser, limit }
}

/** Share lookup results with previews, but never across different templates, parser settings or input parameters. */
export function lookupScope(country: string, ctx?: DiscoveryRuleContext): string {
  if (!ctx) return country
  const { id, version, enabled, apiDomain, request, parser, map, params } = ctx.rule
  const key = JSON.stringify([id, version, enabled, apiDomain, request, parser, map, params, ctx.params, ctx.page, ctx.limit, ctx.cursor])
  return `${country}:${createHash('sha256').update(key).digest('hex')}`
}

export interface AppleRow { raw: Dict; mapped?: Dict }

/** Keep the raw row for fields the native card needs but the parser does not map. */
export function appleRows(data: unknown, parser: DiscoveryParser | undefined, nativeRows: unknown, batchKeys?: Set<string>): AppleRow[] {
  const root = parser ? readMapped(data, parser.root) : nativeRows
  const rows = Array.isArray(root) ? root : root == null ? [] : [root]
  if (parser) {
    const { output, sourceIndexes } = parseResponse(parser, data)
    const results = output.map((mapped, i) => ({ raw: rows[sourceIndexes[i]] ?? {}, mapped }))
    const key = parser.dedupeKey
    if (!batchKeys || !key) return results
    // parseResponse 已在单个响应内去重；lookup 拆成多次请求时延续相同的原始字段语义。
    return results.filter(({ raw }) => {
      const value = readMapped(raw, key)
      if (value == null || !String(value).trim()) return true
      if (batchKeys.has(String(value))) return false
      batchKeys.add(String(value))
      return true
    })
  }
  return rows.filter(row => row && typeof row === 'object' && !Array.isArray(row)).map(raw => ({ raw }))
}
