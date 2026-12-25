/*
 * Apple App Store 数据客户端（主进程；只用全局 fetch，不依赖 electron，Node 侧可测）。
 *
 * - 免费 / 付费榜：Marketing Tools RSS v2（官方）
 * - 畅销榜：旧版 iTunes RSS（未文档化，实验性）
 * - lookup / search：iTunes Search API
 *
 * 请求串行排队；默认每次请求最小间隔 1500ms、60s 滑动窗口最多 18 次；
 * 429 / 5xx / 网络错误重试 3 次（1s / 4s / 10s，优先尊重 Retry-After 秒数）。
 */

import { setTimeout as sleep } from 'node:timers/promises'
import type { DiscoveryRuleContext } from '../../shared/discovery-runtime'
import { appleRows, catalogHeaders, lookupScope, planAppleRequest, type AppleRow } from './apple-rule-adapter'
import type {
  SavedAppChartEntry,
  SavedAppChartSource,
  SavedAppChartType,
  SavedAppReview,
  SavedAppReviewSort,
  SavedAppReviewsResult,
  SavedAppSearchResult,
  SavedAppVersionEntry,
  SavedAppVersionsResult,
} from '../../shared/saved-apps'
import { isSavedAppChartType, isSavedAppReviewSort } from '../../shared/saved-apps'

export interface AppleLookupApp {
  mapped?: Record<string, unknown>
  appleId: string
  bundleId: string
  name: string
  developer: string
  description: string
  releaseNotes: string
  rating: number
  ratingCount: number
  price: number
  currency: string
  priceText: string
  genres: string[]
  primaryGenre: string
  ageRating: string
  version: string
  releaseDate: string
  updatedAt: string
  sizeBytes: number
  minOS: string
  languageCodes: string[]
  screenshotUrls: string[]
  ipadScreenshotUrls: string[]
  artworkUrl: string
  trackViewUrl: string
  sellerName: string
}

export interface AppleStoreEndpoints {
  marketingBase?: string
  legacyBase?: string
  lookupBase?: string
  /** App Store 网页端 catalog 代理（评价用） */
  reviewsBase?: string
}

export interface AppleStoreClientOptions {
  /** 两次请求起点之间的最小间隔（毫秒），默认 1500 */
  minIntervalMs?: number
  /** 60s 滑动窗口内最多请求次数，默认 18 */
  maxPerMinute?: number
  /** 单次请求超时（毫秒），默认 20000 */
  timeoutMs?: number
  /** 测试用：替换全局 fetch */
  fetchImpl?: typeof fetch
  /** 测试用：替换 Apple API 根地址 */
  endpoints?: AppleStoreEndpoints
  /** 测试用：覆盖 3 次重试等待（默认 [1000, 4000, 10000]） */
  retryDelaysMs?: number[]
  /** lookup 结果内存缓存时长（毫秒）；0 关闭，默认 10 分钟（供 previewApp 复用榜单 lookup） */
  lookupCacheTtlMs?: number
}

export interface AppleLookupOptions {
  /** 跳过内存缓存，强制重新请求（同步 / 刷新用） */
  fresh?: boolean
  context?: DiscoveryRuleContext
}

export interface AppleChartData {
  entries: SavedAppChartEntry[]
  source: SavedAppChartSource
}

/** 限流参数可通过环境变量覆盖（原生端到端探针用极短间隔，避免 1.5s/次把测试拖到几分钟）。 */
function envNumber(name: string, fallback: number): number {
  const raw = Number(process.env[name])
  return Number.isFinite(raw) && raw >= 0 ? raw : fallback
}
const DEFAULT_MIN_INTERVAL_MS = envNumber('FISHBONE_APPSTORE_MIN_INTERVAL_MS', 1500)
const DEFAULT_MAX_PER_MINUTE = envNumber('FISHBONE_APPSTORE_MAX_PER_MINUTE', 18)
const DEFAULT_TIMEOUT_MS = 20_000
const DEFAULT_RETRY_DELAYS_MS = [1000, 4000, 10000]
const RATE_WINDOW_MS = 60_000
const LOOKUP_BATCH_SIZE = 200
const MAX_RETRY_AFTER_MS = 60_000
const DEFAULT_LOOKUP_CACHE_TTL_MS = 10 * 60_000
const DEFAULT_MARKETING_BASE = 'https://rss.marketingtools.apple.com/api/v2'
const DEFAULT_LEGACY_BASE = 'https://itunes.apple.com'
const DEFAULT_LOOKUP_BASE = 'https://itunes.apple.com'
const DEFAULT_REVIEWS_BASE = 'https://apps.apple.com/api/apps'

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function toText(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function toNumber(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(num) ? num : 0
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item !== '')
}

/** Apple 日期统一取 YYYY-MM-DD；无法解析时回退空串。 */
function dateOnly(value: unknown): string {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (!text) return ''
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(text)
  if (match) return match[1]
  const date = new Date(text)
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10)
}

/** 去掉 App Store 链接上的 `uo` 跟踪参数（其余参数保留）。 */
function stripTracking(url: string): string {
  const text = url.trim()
  if (!text) return ''
  try {
    const parsed = new URL(text)
    if (!parsed.searchParams.has('uo')) return text
    parsed.searchParams.delete('uo')
    return parsed.toString()
  } catch {
    const [base, query] = text.split('?')
    if (query === undefined) return text
    const kept = query.split('&').filter((part) => part && !part.startsWith('uo='))
    return kept.length ? `${base}?${kept.join('&')}` : base
  }
}

function labelOf(value: unknown): string {
  if (typeof value === 'string') return value
  const record = asRecord(value)
  return record ? toText(record.label) : ''
}

/** 解析 Retry-After：秒数或 HTTP 日期；最长等待 60s，避免异常值把队列卡死。 */
function parseRetryAfterMs(value: string | null): number | null {
  if (!value) return null
  const text = value.trim()
  if (!text) return null
  if (/^\d+(?:\.\d+)?$/.test(text)) return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, Math.round(Number(text) * 1000)))
  const at = Date.parse(text)
  if (Number.isNaN(at)) return null
  return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, at - Date.now()))
}

function firstGenreName(value: unknown): string {
  if (!Array.isArray(value)) return ''
  for (const item of value) {
    if (typeof item === 'string' && item) return item
    const record = asRecord(item)
    if (record && typeof record.name === 'string' && record.name) return record.name
  }
  return ''
}

function mapLookupApp(item: AppleRow): AppleLookupApp | null {
  const { raw, mapped } = item
  const row = { ...raw, ...mapped }
  const card = appCard(item)
  if (!card.appleId) return null
  return {
    appleId: card.appleId,
    ...(mapped && { mapped }),
    bundleId: toText(row.bundleId),
    name: card.name,
    developer: card.developer,
    description: toText(row.description),
    releaseNotes: toText(mapped?.notes ?? row.releaseNotes),
    rating: card.rating,
    ratingCount: card.ratingCount,
    price: card.price,
    currency: toText(row.currency),
    priceText: card.priceText,
    genres: toStringArray(row.genres),
    primaryGenre: card.genre,
    ageRating: toText(mapped?.ageRating ?? row.contentAdvisoryRating),
    version: toText(row.version),
    releaseDate: appReleaseDate(item),
    updatedAt: dateOnly(mapped?.updatedAt ?? row.currentVersionReleaseDate),
    sizeBytes: toNumber(mapped?.sizeBytes ?? row.fileSizeBytes),
    minOS: toText(mapped?.minOS ?? row.minimumOsVersion),
    languageCodes: toStringArray(mapped?.languageCodes ?? row.languageCodesISO2A),
    screenshotUrls: toStringArray(row.screenshotUrls),
    ipadScreenshotUrls: toStringArray(row.ipadScreenshotUrls),
    artworkUrl: card.iconUrl,
    trackViewUrl: card.storeUrl,
    sellerName: toText(row.sellerName) || card.developer,
  }
}

function appId({ raw, mapped }: AppleRow): string {
  const attributes = asRecord(asRecord(raw.id)?.attributes)
  const id = toText(mapped?.id ?? mapped?.appleId ?? raw.trackId ?? attributes?.['im:id'] ?? raw.id).trim()
  if (/^\d+$/.test(id)) return id
  return /id(\d{5,})/i.exec(labelOf(raw.id))?.[1] ?? ''
}

function appReleaseDate({ raw, mapped }: AppleRow, lookup?: AppleLookupApp): string {
  return dateOnly(mapped?.releaseDate ?? mapped?.date) || lookup?.releaseDate || dateOnly(raw.releaseDate ?? labelOf(raw['im:releaseDate']))
}

/** 规则命中的值优先；未映射的原生字段才用同国 lookup 或原始行补齐。 */
function appCard(item: AppleRow, lookup?: AppleLookupApp): SavedAppSearchResult {
  const { raw, mapped: m } = item
  const images = raw['im:image']
  const legacyIcon = labelOf(Array.isArray(images) ? images.at(-1) : images)
  const icon = toText(raw.artworkUrl512) || toText(raw.artworkUrl100) || toText(raw.artworkUrl60) || legacyIcon
  const genre = toText(raw.primaryGenreName) || firstGenreName(raw.genres) || legacyCategoryLabel(raw.category)
  const url = toText(raw.trackViewUrl ?? raw.url) || legacyAlternateLink(raw.link) || labelOf(raw.id)
  return {
    ...(m && { mapped: m }),
    appleId: appId(item),
    name: toText(m?.title ?? m?.name) || lookup?.name || toText(raw.trackName ?? raw.name) || labelOf(raw['im:name']),
    developer: toText(m?.author ?? m?.developer) || lookup?.developer || toText(raw.artistName) || labelOf(raw['im:artist']),
    iconUrl: toText(m?.iconUrl ?? m?.artworkUrl ?? m?.icon) || lookup?.artworkUrl || icon,
    genre: toText(m?.category ?? m?.tag ?? m?.genre ?? m?.primaryGenre) || lookup?.primaryGenre || genre,
    rating: toNumber(m?.rating ?? m?.metric ?? lookup?.rating ?? raw.averageUserRating),
    ratingCount: toNumber(m?.ratingCount ?? m?.count ?? lookup?.ratingCount ?? raw.userRatingCount),
    price: toNumber(m?.price ?? lookup?.price ?? raw.price),
    priceText: toText(m?.priceText ?? m?.formattedPrice ?? lookup?.priceText ?? raw.formattedPrice),
    storeUrl: stripTracking(toText(m?.url ?? m?.storeUrl ?? m?.trackViewUrl) || lookup?.trackViewUrl || url),
  }
}

function legacyCategoryLabel(value: unknown): string {
  if (Array.isArray(value)) {
    for (const item of value) {
      const label = legacyCategoryLabel(item)
      if (label) return label
    }
    return ''
  }
  const record = asRecord(value)
  const attributes = record ? asRecord(record.attributes) : null
  return toText(attributes?.label) || toText(attributes?.term)
}

function legacyAlternateLink(value: unknown): string {
  const links = Array.isArray(value) ? value : value ? [value] : []
  let fallback = ''
  for (const link of links) {
    const attributes = asRecord(asRecord(link)?.attributes)
    const href = toText(attributes?.href)
    if (!href) continue
    if (attributes?.rel === 'alternate') return href
    if (!fallback) fallback = href
  }
  return fallback
}

export class AppleStoreClient {
  private readonly minIntervalMs: number
  private readonly maxPerMinute: number
  private readonly timeoutMs: number
  private readonly fetchImpl: typeof fetch
  private readonly endpoints: Required<AppleStoreEndpoints>
  private readonly retryDelaysMs: number[]
  private readonly lookupCacheTtlMs: number

  /** 串行队列：所有请求（含重试）逐个执行 */
  private queue: Promise<void> = Promise.resolve()
  private readonly pendingRequests = new Map<string, { controller: AbortController; run: Promise<unknown>; consumers: number }>()
  private lastRequestAt = 0
  private readonly requestStarts: number[] = []
  /** lookup 内存缓存以地区、规则与参数隔离。 */
  private readonly lookupCache = new Map<string, { app: AppleLookupApp; at: number }>()

  constructor(options: AppleStoreClientOptions = {}) {
    this.minIntervalMs = Math.max(0, options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS)
    this.maxPerMinute = Math.max(0, options.maxPerMinute ?? DEFAULT_MAX_PER_MINUTE)
    this.timeoutMs = Math.max(1, options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    const globalFetch = globalThis.fetch
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalFetch(input, init))
    this.endpoints = {
      marketingBase: (options.endpoints?.marketingBase ?? DEFAULT_MARKETING_BASE).replace(/\/+$/, ''),
      legacyBase: (options.endpoints?.legacyBase ?? DEFAULT_LEGACY_BASE).replace(/\/+$/, ''),
      lookupBase: (options.endpoints?.lookupBase ?? DEFAULT_LOOKUP_BASE).replace(/\/+$/, ''),
      reviewsBase: (options.endpoints?.reviewsBase ?? DEFAULT_REVIEWS_BASE).replace(/\/+$/, ''),
    }
    const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS
    this.retryDelaysMs = retryDelays.map((ms) => Math.max(0, ms))
    this.lookupCacheTtlMs = Math.max(0, options.lookupCacheTtlMs ?? DEFAULT_LOOKUP_CACHE_TTL_MS)
  }

  /** 免费 / 付费榜走 Marketing Tools RSS v2；畅销榜走旧版 iTunes RSS（实验性）。 */
  async chart(country: string, chart: SavedAppChartType, context?: DiscoveryRuleContext): Promise<AppleChartData> {
    if (!isSavedAppChartType(chart)) throw new Error(`未知的榜单类型：${String(chart)}`)
    const cc = String(country ?? '').trim().toLowerCase()
    if (!cc) throw new Error('缺少 App Store 国家 / 地区代码')
    if (context && !context.chart) {
      const mode = chart === 'top-grossing' ? 'count' : chart === 'top-free' ? 'free' : 'paid'
      const selected = context.rule.charts.find(c => c.enabled && c.mode === mode)
      if (!selected) throw new Error('站点未配置或已停用该榜单')
      context = { ...context, chart: selected.label }
    }
    const plan = context && planAppleRequest(context, 'list', { country: cc }, this.endpoints)
    const legacy = plan ? plan.endpoint === 'legacyBase' : chart === 'top-grossing'
    const url = plan?.url ?? (legacy
      ? `${this.endpoints.legacyBase}/${encodeURIComponent(cc)}/rss/topgrossingapplications/limit=100/json`
      : `${this.endpoints.marketingBase}/${encodeURIComponent(cc)}/apps/${chart}/100/apps.json`)
    const data = await this.requestJson(url, plan?.headers, context?.signal)
    const feed = asRecord(asRecord(data)?.feed)
    if (!plan) {
      if (!legacy && !Array.isArray(feed?.results)) throw new Error('Apple 榜单返回格式异常：缺少 feed.results')
      if (legacy && feed?.entry == null) throw new Error('旧版 RSS 返回格式异常：缺少 feed.entry')
    }
    const rows = appleRows(data, plan?.parser, legacy ? feed?.entry : feed?.results)
      .filter(row => appId(row)).slice(0, plan?.limit)
    // 独立列表也可以直接返回完整的 iTunes 结果，无需再查一次。
    const apps = rows.length && plan?.endpoint !== 'lookupBase'
      ? await this.lookup(rows.map(appId), cc, { context }) : []
    const byId = new Map(apps.map(app => [app.appleId, app]))
    const entries = rows.map((row, index) => {
      const lookup = byId.get(appId(row))
      return { ...appCard(row, lookup), rank: index + 1, releaseDate: appReleaseDate(row, lookup) }
    })
    return { entries, source: legacy ? 'legacy-rss' : 'marketing-tools' }
  }

  /**
   * iTunes lookup：每批最多 200 个 id；无效 id 静默缺失。
   * 默认复用 10 分钟内存缓存（榜单抓取时 lookup 过的同国结果可直接命中）；fresh 强制刷新。
   * 返回顺序与请求 id 顺序一致。
   */
  async lookup(ids: string[], country: string, options: AppleLookupOptions = {}): Promise<AppleLookupApp[]> {
    const cc = String(country ?? '').trim().toLowerCase()
    if (!cc) throw new Error('缺少 App Store 国家 / 地区代码')
    const unique: string[] = []
    const seen = new Set<string>()
    for (const raw of ids) {
      const id = String(raw ?? '').trim()
      if (!/^\d+$/.test(id) || seen.has(id)) continue
      seen.add(id)
      unique.push(id)
    }
    if (unique.length === 0) return []

    const { context } = options
    context?.signal?.throwIfAborted()
    const scope = lookupScope(cc, context)
    // 单条缓存不能判断与同批其他记录是否重复，需将候选交给同一解析器。
    const dedupe = unique.length > 1 && context?.rule.parser?.dedupeKey ? new Set<string>() : undefined
    const fresh = options.fresh === true
    const now = Date.now()
    const found = new Map<string, AppleLookupApp>()
    const missing: string[] = []
    for (const id of unique) {
      const key = `${scope}:${id}`
      const hit = fresh || dedupe || this.lookupCacheTtlMs <= 0 ? undefined : this.lookupCache.get(key)
      if (hit && now - hit.at < this.lookupCacheTtlMs) found.set(id, hit.app)
      else missing.push(id)
    }

    for (let offset = 0; offset < missing.length; offset += LOOKUP_BATCH_SIZE) {
      const chunk = missing.slice(offset, offset + LOOKUP_BATCH_SIZE)
      const id = chunk.join(',')
      const plan = context && planAppleRequest(context, 'lookup', { id, country: cc }, this.endpoints)
      const url = plan?.url ?? `${this.endpoints.lookupBase}/lookup?id=${encodeURIComponent(id)}&country=${encodeURIComponent(cc)}`
      const data = await this.requestJson(url, plan?.headers, context?.signal)
      const results = asRecord(data)?.results
      const returned = new Set<string>()
      for (const item of appleRows(data, plan?.parser, Array.isArray(results) ? results : [], dedupe)) {
        const app = mapLookupApp(item)
        if (!app || !chunk.includes(app.appleId)) continue
        found.set(app.appleId, app)
        returned.add(app.appleId)
        if (this.lookupCacheTtlMs > 0) this.lookupCache.set(`${scope}:${app.appleId}`, { app, at: Date.now() })
      }
      /* fresh 刷新时，确认已下架的 id 不留下过期缓存 */
      if (fresh || this.lookupCacheTtlMs <= 0) {
        for (const id of chunk) if (!returned.has(id)) this.lookupCache.delete(`${scope}:${id}`)
      }
    }

    const out: AppleLookupApp[] = []
    for (const id of unique) {
      const app = found.get(id)
      if (app) out.push(app)
    }
    return out
  }

  /** 读内存 lookup 缓存（不发请求）；供 addMany 预填 / previewApp 复用。 */
  cachedLookup(appleId: string, country: string, context?: DiscoveryRuleContext): AppleLookupApp | null {
    const cc = String(country ?? '').trim().toLowerCase()
    const id = String(appleId ?? '').trim()
    if (!cc || !id) return null
    const hit = this.lookupCache.get(`${lookupScope(cc, context)}:${id}`)
    if (!hit) return null
    if (this.lookupCacheTtlMs <= 0 || Date.now() - hit.at >= this.lookupCacheTtlMs) return null
    return hit.app
  }

  /** 空关键词直接返回 []；无规则时保留 iTunes 默认的 25 条。 */
  async search(term: string, country: string, context?: DiscoveryRuleContext): Promise<SavedAppSearchResult[]> {
    const query = String(term ?? '').trim()
    if (!query) return []
    const cc = String(country ?? '').trim().toLowerCase()
    if (!cc) throw new Error('缺少 App Store 国家 / 地区代码')
    const plan = context && planAppleRequest(context, 'search', { country: cc, keyword: query }, this.endpoints)
    const url = plan?.url ?? `${this.endpoints.lookupBase}/search?term=${encodeURIComponent(query)}&country=${encodeURIComponent(cc)}&media=software&entity=software&limit=25`
    const data = await this.requestJson(url, plan?.headers, context?.signal)
    const results = asRecord(data)?.results
    const rows = appleRows(data, plan?.parser, Array.isArray(results) ? results : [])
    return rows.slice(0, plan ? context?.limit : 25).map(row => appCard(row)).filter(card => card.appleId)
  }

  /**
   * 用户评价：App Store 网页端自己的 catalog 代理
   * （apps.apple.com/api/apps/v1/catalog/{cc}/apps/{id}/reviews）。网页端匿名可读，每页最多 20 条，
   * next 里带下一段 offset。404（该区无评价 / 未上架）按空结果处理，不算错误。
   */
  async reviews(appleId: string, country: string, options: { sort?: SavedAppReviewSort; offset?: number; context?: DiscoveryRuleContext } = {}): Promise<SavedAppReviewsResult> {
    const id = String(appleId ?? '').trim()
    const cc = String(country ?? '').trim().toLowerCase()
    if (!/^\d{5,}$/.test(id)) throw new Error('无效的 App Store ID')
    if (!cc) throw new Error('缺少 App Store 国家 / 地区代码')
    const sort: SavedAppReviewSort = isSavedAppReviewSort(options.sort) ? options.sort : 'recent'
    const offset = Math.max(0, Math.floor(Number(options.offset) || 0))
    const { context } = options
    const plan = context && planAppleRequest(context, 'reviews', { country: cc, id, offset, sort }, this.endpoints)
    const url = plan?.url ?? `${this.endpoints.reviewsBase}/v1/catalog/${encodeURIComponent(cc)}/apps/${encodeURIComponent(id)}/reviews?platform=web&limit=20&offset=${offset}&sort=${encodeURIComponent(sort)}`
    let data: unknown
    try {
      data = await this.requestJson(url, plan?.headers ?? catalogHeaders, context?.signal)
    } catch (error) {
      if ((error as { status?: number }).status === 404) {
        return { appleId: id, country: cc, sort, offset, nextOffset: null, reviews: [] }
      }
      throw error
    }
    const body = asRecord(data)
    if (!plan && !Array.isArray(body?.data)) throw new Error('Apple 评价返回格式异常：缺少 data')
    const reviews: SavedAppReview[] = []
    for (const { raw, mapped } of appleRows(data, plan?.parser, body?.data)) {
      const attrs = asRecord(raw.attributes)
      const reviewId = toText(mapped?.id ?? raw.id)
      if (!reviewId || (!attrs && !mapped)) continue
      reviews.push({
        ...(mapped && { mapped }),
        id: reviewId,
        author: toText(mapped?.author ?? attrs?.userName),
        rating: Math.max(0, Math.min(5, Math.round(toNumber(mapped?.rating ?? mapped?.stars ?? attrs?.rating)))),
        title: toText(mapped?.title ?? attrs?.title),
        content: toText(mapped?.content ?? attrs?.review),
        date: toText(mapped?.date ?? attrs?.date),
        isEdited: (mapped?.isEdited ?? attrs?.isEdited) === true,
      })
    }
    const nextText = toText(body?.next)
    let nextOffset: number | null = null
    if (nextText) {
      const match = /[?&]offset=(\d+)/.exec(nextText)
      const count = Array.isArray(body?.data) ? body.data.length : reviews.length
      nextOffset = match ? Number(match[1]) : count ? offset + count : null
    }
    return { appleId: id, country: cc, sort, offset, nextOffset, reviews }
  }

  /**
   * 版本历史：同一条 catalog 代理，extend=versionHistory；iOS 属性在 platformAttributes.ios 下。
   * 通常返回最近 25 条左右；404（未上架）按空列表处理。
   */
  async versions(appleId: string, country: string, context?: DiscoveryRuleContext): Promise<SavedAppVersionsResult> {
    const id = String(appleId ?? '').trim()
    const cc = String(country ?? '').trim().toLowerCase()
    if (!/^\d{5,}$/.test(id)) throw new Error('无效的 App Store ID')
    if (!cc) throw new Error('缺少 App Store 国家 / 地区代码')
    const plan = context && planAppleRequest(context, 'versions', { country: cc, id }, this.endpoints)
    const url = plan?.url ?? `${this.endpoints.reviewsBase}/v1/catalog/${encodeURIComponent(cc)}/apps/${encodeURIComponent(id)}?platform=iphone&extend=versionHistory`
    let data: unknown
    try {
      data = await this.requestJson(url, plan?.headers ?? catalogHeaders, context?.signal)
    } catch (error) {
      if ((error as { status?: number }).status === 404) {
        return { appleId: id, country: cc, versions: [] }
      }
      throw error
    }
    const body = asRecord(data)
    const first = Array.isArray(body?.data) ? asRecord(body.data[0]) : null
    const ios = asRecord(asRecord(asRecord(first?.attributes)?.platformAttributes)?.ios)
    const versions: SavedAppVersionEntry[] = []
    const history = Array.isArray(ios?.versionHistory) ? ios.versionHistory : []
    for (const { raw, mapped } of appleRows(data, plan?.parser, history)) {
      const version = toText(mapped?.version ?? raw.versionDisplay) || toText(raw.externalVersionId)
      if (!version) continue
      versions.push({
        ...(mapped && { mapped }),
        version,
        releaseDate: dateOnly(mapped?.date ?? mapped?.releaseDate ?? raw.releaseDate),
        releaseNotes: toText(mapped?.notes ?? mapped?.releaseNotes ?? raw.releaseNotes).trim(),
      })
    }
    return { appleId: id, country: cc, versions }
  }

  /** 把任务接到串行队列尾部：前一个任务失败也不影响后面的任务。 */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task)
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  /** 等到限流允许时登记一次请求起点（minIntervalMs + 60s 滑动窗口）。 */
  private async waitForSlot(signal: AbortSignal): Promise<void> {
    for (;;) {
      signal.throwIfAborted()
      const now = Date.now()
      while (this.requestStarts.length > 0 && now - this.requestStarts[0] >= RATE_WINDOW_MS) this.requestStarts.shift()
      let waitMs = 0
      if (this.minIntervalMs > 0 && this.lastRequestAt > 0) {
        waitMs = Math.max(waitMs, this.lastRequestAt + this.minIntervalMs - now)
      }
      if (this.maxPerMinute > 0 && this.requestStarts.length >= this.maxPerMinute) {
        waitMs = Math.max(waitMs, this.requestStarts[0] + RATE_WINDOW_MS - now)
      }
      if (waitMs <= 0) break
      await sleep(waitMs, undefined, { signal })
    }
    const now = Date.now()
    this.lastRequestAt = now
    this.requestStarts.push(now)
  }

  /** 同一 URL 和请求头只占一个名额；最后一位调用者取消时中断排队、退避或网络传输。 */
  private requestJson(url: string, headers: Record<string, string> = { Accept: 'application/json' }, signal?: AbortSignal): Promise<unknown> {
    signal?.throwIfAborted()
    const key = JSON.stringify([url, headers])
    let pending = this.pendingRequests.get(key)
    if (!pending || pending.controller.signal.aborted) {
      const controller = new AbortController()
      const run = this.enqueue(() => this.fetchJson(url, headers, controller.signal)).finally(() => {
        if (this.pendingRequests.get(key)?.controller === controller) this.pendingRequests.delete(key)
      })
      pending = { controller, run, consumers: 0 }
      this.pendingRequests.set(key, pending)
    }
    const shared = pending
    shared.consumers++
    if (!signal) return shared.run
    return new Promise((resolve, reject) => {
      const abort = () => {
        if (--shared.consumers === 0) shared.controller.abort()
        reject(signal.reason)
      }
      signal.addEventListener('abort', abort, { once: true })
      shared.run.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
    })
  }

  /** 429 / 5xx / 网络错误按 retryDelaysMs 重试（优先 Retry-After）。 */
  private async fetchJson(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<unknown> {
    let lastError: Error = new Error('Apple API 请求失败')
    for (let attempt = 0; attempt <= this.retryDelaysMs.length; attempt += 1) {
      await this.waitForSlot(signal)
      signal.throwIfAborted()
      let retryable = false
      let retryAfterMs: number | null = null
      try {
        const response = await this.fetchImpl(url, {
          method: 'GET',
          headers,
          credentials: 'omit',
          redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]),
        })
        if (response.ok) return (await response.json()) as unknown
        retryable = response.status === 429 || response.status >= 500
        retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
        lastError = new Error(`Apple API 请求失败（HTTP ${response.status}）`)
        ;(lastError as Error & { status?: number }).status = response.status
        /* 吃掉错误响应体，避免 keep-alive 连接被未读 body 占住 */
        await response.text().catch(() => '')
      } catch (error) {
        signal.throwIfAborted()
        retryable = true
        const message = error instanceof Error ? error.message : String(error)
        lastError = new Error(`Apple API 网络请求失败：${message}`)
      }
      if (!retryable || attempt >= this.retryDelaysMs.length) throw lastError
      const delayMs = retryAfterMs !== null ? retryAfterMs : this.retryDelaysMs[attempt]
      if (delayMs > 0) await sleep(delayMs, undefined, { signal })
    }
    throw lastError
  }
}
