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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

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

function mapLookupApp(raw: unknown): AppleLookupApp | null {
  const row = asRecord(raw)
  if (!row) return null
  const appleId = toText(row.trackId).trim()
  if (!appleId) return null
  return {
    appleId,
    bundleId: toText(row.bundleId),
    name: toText(row.trackName),
    developer: toText(row.artistName),
    description: toText(row.description),
    releaseNotes: toText(row.releaseNotes),
    rating: toNumber(row.averageUserRating),
    ratingCount: toNumber(row.userRatingCount),
    price: toNumber(row.price),
    currency: toText(row.currency),
    priceText: toText(row.formattedPrice),
    genres: toStringArray(row.genres),
    primaryGenre: toText(row.primaryGenreName),
    ageRating: toText(row.contentAdvisoryRating),
    version: toText(row.version),
    releaseDate: dateOnly(row.releaseDate),
    updatedAt: dateOnly(row.currentVersionReleaseDate),
    sizeBytes: toNumber(row.fileSizeBytes),
    minOS: toText(row.minimumOsVersion),
    languageCodes: toStringArray(row.languageCodesISO2A),
    screenshotUrls: toStringArray(row.screenshotUrls),
    ipadScreenshotUrls: toStringArray(row.ipadScreenshotUrls),
    artworkUrl: toText(row.artworkUrl512) || toText(row.artworkUrl100) || toText(row.artworkUrl60),
    trackViewUrl: stripTracking(toText(row.trackViewUrl)),
    sellerName: toText(row.sellerName) || toText(row.artistName),
  }
}

interface FeedChartEntry {
  appleId: string
  name: string
  developer: string
  iconUrl: string
  genre: string
  releaseDate: string
  storeUrl: string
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
  private readonly marketingBase: string
  private readonly legacyBase: string
  private readonly lookupBase: string
  private readonly reviewsBase: string
  private readonly retryDelaysMs: number[]
  private readonly lookupCacheTtlMs: number

  /** 串行队列：所有请求（含重试）逐个执行 */
  private queue: Promise<void> = Promise.resolve()
  private readonly pendingRequests = new Map<string, Promise<unknown>>()
  private lastRequestAt = 0
  private readonly requestStarts: number[] = []
  /** lookup 内存缓存：`${country}:${appleId}` → 结果 */
  private readonly lookupCache = new Map<string, { app: AppleLookupApp; at: number }>()

  constructor(options: AppleStoreClientOptions = {}) {
    this.minIntervalMs = Math.max(0, options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS)
    this.maxPerMinute = Math.max(0, options.maxPerMinute ?? DEFAULT_MAX_PER_MINUTE)
    this.timeoutMs = Math.max(1, options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    const globalFetch = globalThis.fetch
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalFetch(input, init))
    this.marketingBase = (options.endpoints?.marketingBase ?? DEFAULT_MARKETING_BASE).replace(/\/+$/, '')
    this.legacyBase = (options.endpoints?.legacyBase ?? DEFAULT_LEGACY_BASE).replace(/\/+$/, '')
    this.lookupBase = (options.endpoints?.lookupBase ?? DEFAULT_LOOKUP_BASE).replace(/\/+$/, '')
    this.reviewsBase = (options.endpoints?.reviewsBase ?? DEFAULT_REVIEWS_BASE).replace(/\/+$/, '')
    const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS
    this.retryDelaysMs = retryDelays.map((ms) => Math.max(0, ms))
    this.lookupCacheTtlMs = Math.max(0, options.lookupCacheTtlMs ?? DEFAULT_LOOKUP_CACHE_TTL_MS)
  }

  /** 免费 / 付费榜走 Marketing Tools RSS v2；畅销榜走旧版 iTunes RSS（实验性）。 */
  async chart(country: string, chart: SavedAppChartType): Promise<AppleChartData> {
    if (!isSavedAppChartType(chart)) throw new Error(`未知的榜单类型：${String(chart)}`)
    const cc = String(country ?? '').trim().toLowerCase()
    if (!cc) throw new Error('缺少 App Store 国家 / 地区代码')
    if (chart === 'top-grossing') return this.legacyChart(cc)
    return this.marketingChart(cc, chart)
  }

  private async marketingChart(country: string, chart: 'top-free' | 'top-paid'): Promise<AppleChartData> {
    const url = `${this.marketingBase}/${encodeURIComponent(country)}/apps/${encodeURIComponent(chart)}/100/apps.json`
    const data = await this.requestJson(url)
    const feed = asRecord(asRecord(data)?.feed)
    const results = feed?.results
    if (!Array.isArray(results)) throw new Error('Apple 榜单返回格式异常：缺少 feed.results')
    const feedEntries: FeedChartEntry[] = []
    for (const raw of results) {
      const item = asRecord(raw)
      if (!item) continue
      const appleId = toText(item.id).trim()
      if (!appleId) continue
      feedEntries.push({
        appleId,
        name: toText(item.name),
        developer: toText(item.artistName),
        iconUrl: toText(item.artworkUrl100),
        genre: firstGenreName(item.genres),
        releaseDate: dateOnly(item.releaseDate),
        storeUrl: stripTracking(toText(item.url)),
      })
    }
    const entries = await this.completeChartEntries(feedEntries, country)
    return { entries, source: 'marketing-tools' }
  }

  private async legacyChart(country: string): Promise<AppleChartData> {
    const url = `${this.legacyBase}/${encodeURIComponent(country)}/rss/topgrossingapplications/limit=100/json`
    const data = await this.requestJson(url)
    const feed = asRecord(asRecord(data)?.feed)
    if (!feed) throw new Error('旧版 RSS 返回格式异常：缺少 feed')
    if (feed.entry === undefined || feed.entry === null) throw new Error('旧版 RSS 返回格式异常：缺少 feed.entry')
    const rawEntries: unknown[] = Array.isArray(feed.entry) ? feed.entry : [feed.entry]
    const feedEntries: FeedChartEntry[] = []
    for (const raw of rawEntries) {
      const item = asRecord(raw)
      if (!item) continue
      const idNode = asRecord(item.id)
      const idAttributes = idNode ? asRecord(idNode.attributes) : null
      let appleId = toText(idAttributes?.['im:id']).trim()
      if (!appleId) {
        const idText = labelOf(item.id) || toText(item.id)
        const match = /id(\d{5,})/i.exec(idText)
        if (match) appleId = match[1]
      }
      if (!appleId) continue
      const images = Array.isArray(item['im:image']) ? item['im:image'] : item['im:image'] ? [item['im:image']] : []
      const lastImage = images[images.length - 1]
      const iconUrl = labelOf(lastImage)
      const releaseDate = dateOnly(labelOf(item['im:releaseDate']))
      const storeUrl = stripTracking(legacyAlternateLink(item.link) || labelOf(item.id))
      feedEntries.push({
        appleId,
        name: labelOf(item['im:name']),
        developer: labelOf(item['im:artist']),
        iconUrl,
        genre: legacyCategoryLabel(item.category),
        releaseDate,
        storeUrl,
      })
    }
    const entries = await this.completeChartEntries(feedEntries, country)
    return { entries, source: 'legacy-rss' }
  }

  /** 用同国一次批量 lookup 补齐分类 / 评分 / 价格；缺失条目回退 feed 字段。 */
  private async completeChartEntries(feedEntries: FeedChartEntry[], country: string): Promise<SavedAppChartEntry[]> {
    const ids = feedEntries.map((entry) => entry.appleId)
    const lookupApps = ids.length ? await this.lookup(ids, country) : []
    const byId = new Map(lookupApps.map((app) => [app.appleId, app]))
    return feedEntries
      .map((feed, index) => {
        const app = byId.get(feed.appleId)
        return {
          appleId: feed.appleId,
          rank: index + 1,
          name: app?.name || feed.name,
          developer: app?.developer || feed.developer,
          iconUrl: app?.artworkUrl || feed.iconUrl,
          genre: app?.primaryGenre || feed.genre || '',
          rating: app?.rating ?? 0,
          ratingCount: app?.ratingCount ?? 0,
          price: app?.price ?? 0,
          priceText: app?.priceText ?? '',
          releaseDate: app?.releaseDate || feed.releaseDate || '',
          storeUrl: app?.trackViewUrl || feed.storeUrl || '',
        }
      })
      .sort((a, b) => a.rank - b.rank)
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

    const fresh = options.fresh === true
    const now = Date.now()
    const found = new Map<string, AppleLookupApp>()
    const missing: string[] = []
    for (const id of unique) {
      const key = `${cc}:${id}`
      const hit = fresh || this.lookupCacheTtlMs <= 0 ? undefined : this.lookupCache.get(key)
      if (hit && now - hit.at < this.lookupCacheTtlMs) found.set(id, hit.app)
      else missing.push(id)
    }

    for (let offset = 0; offset < missing.length; offset += LOOKUP_BATCH_SIZE) {
      const chunk = missing.slice(offset, offset + LOOKUP_BATCH_SIZE)
      const url = `${this.lookupBase}/lookup?id=${encodeURIComponent(chunk.join(','))}&country=${encodeURIComponent(cc)}`
      const data = await this.requestJson(url)
      const results = asRecord(data)?.results
      const returned = new Set<string>()
      if (Array.isArray(results)) {
        for (const raw of results) {
          const app = mapLookupApp(raw)
          if (!app) continue
          found.set(app.appleId, app)
          returned.add(app.appleId)
          if (this.lookupCacheTtlMs > 0) this.lookupCache.set(`${cc}:${app.appleId}`, { app, at: Date.now() })
        }
      }
      /* fresh 刷新时，确认已下架的 id 不留下过期缓存 */
      if (fresh || this.lookupCacheTtlMs <= 0) {
        for (const id of chunk) if (!returned.has(id)) this.lookupCache.delete(`${cc}:${id}`)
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
  cachedLookup(appleId: string, country: string): AppleLookupApp | null {
    const cc = String(country ?? '').trim().toLowerCase()
    const id = String(appleId ?? '').trim()
    if (!cc || !id) return null
    const hit = this.lookupCache.get(`${cc}:${id}`)
    if (!hit) return null
    if (this.lookupCacheTtlMs <= 0 || Date.now() - hit.at >= this.lookupCacheTtlMs) return null
    return hit.app
  }

  /** iTunes Search：空关键词直接返回 []（不发请求）；最多 25 条。 */
  async search(term: string, country: string): Promise<SavedAppSearchResult[]> {
    const query = String(term ?? '').trim()
    if (!query) return []
    const cc = String(country ?? '').trim().toLowerCase()
    if (!cc) throw new Error('缺少 App Store 国家 / 地区代码')
    const url = `${this.lookupBase}/search?term=${encodeURIComponent(query)}&country=${encodeURIComponent(cc)}&media=software&entity=software&limit=25`
    const data = await this.requestJson(url)
    const results = asRecord(data)?.results
    if (!Array.isArray(results)) return []
    const out: SavedAppSearchResult[] = []
    for (const raw of results.slice(0, 25)) {
      const app = mapLookupApp(raw)
      if (!app) continue
      out.push({
        appleId: app.appleId,
        name: app.name,
        developer: app.developer,
        iconUrl: app.artworkUrl,
        genre: app.primaryGenre,
        rating: app.rating,
        ratingCount: app.ratingCount,
        price: app.price,
        priceText: app.priceText,
        storeUrl: app.trackViewUrl,
      })
    }
    return out
  }

  /**
   * 用户评价：App Store 网页端自己的 catalog 代理
   * （apps.apple.com/api/apps/v1/catalog/{cc}/apps/{id}/reviews）。网页端匿名可读，每页最多 20 条，
   * next 里带下一段 offset。404（该区无评价 / 未上架）按空结果处理，不算错误。
   */
  async reviews(appleId: string, country: string, options: { sort?: SavedAppReviewSort; offset?: number } = {}): Promise<SavedAppReviewsResult> {
    const id = String(appleId ?? '').trim()
    const cc = String(country ?? '').trim().toLowerCase()
    if (!/^\d{5,}$/.test(id)) throw new Error('无效的 App Store ID')
    if (!cc) throw new Error('缺少 App Store 国家 / 地区代码')
    const sort: SavedAppReviewSort = isSavedAppReviewSort(options.sort) ? options.sort : 'recent'
    const offset = Math.max(0, Math.floor(Number(options.offset) || 0))
    const url = `${this.reviewsBase}/v1/catalog/${encodeURIComponent(cc)}/apps/${encodeURIComponent(id)}/reviews?platform=web&limit=20&offset=${offset}&sort=${encodeURIComponent(sort)}`
    let data: unknown
    try {
      data = await this.requestJson(url, {
        Accept: 'application/json',
        Origin: 'https://apps.apple.com',
        Referer: 'https://apps.apple.com/',
      })
    } catch (error) {
      if ((error as { status?: number }).status === 404) {
        return { appleId: id, country: cc, sort, offset, nextOffset: null, reviews: [] }
      }
      throw error
    }
    const body = asRecord(data)
    if (!body || !Array.isArray(body.data)) throw new Error('Apple 评价返回格式异常：缺少 data')
    const reviews: SavedAppReview[] = []
    for (const raw of body.data) {
      const record = asRecord(raw)
      const attrs = record ? asRecord(record.attributes) : null
      if (!record || !attrs) continue
      const reviewId = toText(record.id)
      if (!reviewId) continue
      reviews.push({
        id: reviewId,
        author: toText(attrs.userName),
        rating: Math.max(0, Math.min(5, Math.round(toNumber(attrs.rating)))),
        title: toText(attrs.title),
        content: toText(attrs.review),
        date: toText(attrs.date),
        isEdited: attrs.isEdited === true,
      })
    }
    const nextText = toText(body.next)
    let nextOffset: number | null = null
    if (nextText) {
      const match = /[?&]offset=(\d+)/.exec(nextText)
      nextOffset = match ? Number(match[1]) : offset + reviews.length
    }
    return { appleId: id, country: cc, sort, offset, nextOffset, reviews }
  }

  /**
   * 版本历史：同一条 catalog 代理，extend=versionHistory；iOS 属性在 platformAttributes.ios 下。
   * 通常返回最近 25 条左右；404（未上架）按空列表处理。
   */
  async versions(appleId: string, country: string): Promise<SavedAppVersionsResult> {
    const id = String(appleId ?? '').trim()
    const cc = String(country ?? '').trim().toLowerCase()
    if (!/^\d{5,}$/.test(id)) throw new Error('无效的 App Store ID')
    if (!cc) throw new Error('缺少 App Store 国家 / 地区代码')
    const url = `${this.reviewsBase}/v1/catalog/${encodeURIComponent(cc)}/apps/${encodeURIComponent(id)}?platform=iphone&extend=versionHistory`
    let data: unknown
    try {
      data = await this.requestJson(url, {
        Accept: 'application/json',
        Origin: 'https://apps.apple.com',
        Referer: 'https://apps.apple.com/',
      })
    } catch (error) {
      if ((error as { status?: number }).status === 404) {
        return { appleId: id, country: cc, versions: [] }
      }
      throw error
    }
    const body = asRecord(data)
    const first = Array.isArray(body?.data) ? asRecord((body.data as unknown[])[0]) : null
    const ios = first ? asRecord(asRecord(first.attributes)?.platformAttributes)?.ios : null
    const raw = ios && Array.isArray((ios as Record<string, unknown>).versionHistory)
      ? ((ios as Record<string, unknown>).versionHistory as unknown[])
      : []
    const versions: SavedAppVersionEntry[] = []
    for (const item of raw) {
      const record = asRecord(item)
      if (!record) continue
      const version = toText(record.versionDisplay) || toText(record.externalVersionId)
      if (!version) continue
      versions.push({
        version,
        releaseDate: dateOnly(record.releaseDate),
        releaseNotes: toText(record.releaseNotes).trim(),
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
  private async waitForSlot(): Promise<void> {
    for (;;) {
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
      await sleep(waitMs)
    }
    const now = Date.now()
    this.lastRequestAt = now
    this.requestStarts.push(now)
  }

  /** 串行请求 JSON：429 / 5xx / 网络错误按 retryDelaysMs 重试（优先 Retry-After）。 */
  private requestJson(url: string, headers: Record<string, string> = { Accept: 'application/json' }): Promise<unknown> {
    // 同一个只读 URL（含国家、分页、排序）正在排队或重试时，复用结果而不再占限流名额。
    const pending = this.pendingRequests.get(url)
    if (pending) return pending
    const request = this.enqueue(async () => {
      let lastError: Error = new Error('Apple API 请求失败')
      for (let attempt = 0; attempt <= this.retryDelaysMs.length; attempt += 1) {
        await this.waitForSlot()
        let retryable = false
        let retryAfterMs: number | null = null
        try {
          const controller = new AbortController()
          const timer = setTimeout(() => controller.abort(), this.timeoutMs)
          try {
            const response = await this.fetchImpl(url, {
              method: 'GET',
              headers,
              signal: controller.signal,
            })
            if (response.ok) return (await response.json()) as unknown
            retryable = response.status === 429 || response.status >= 500
            retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
            lastError = new Error(`Apple API 请求失败（HTTP ${response.status}）`)
            ;(lastError as Error & { status?: number }).status = response.status
            /* 吃掉错误响应体，避免 keep-alive 连接被未读 body 占住 */
            await response.text().catch(() => '')
          } finally {
            clearTimeout(timer)
          }
        } catch (error) {
          retryable = true
          const message = error instanceof Error ? error.message : String(error)
          lastError = new Error(`Apple API 网络请求失败：${message}`)
        }
        if (!retryable || attempt >= this.retryDelaysMs.length) throw lastError
        const delayMs = retryAfterMs !== null ? retryAfterMs : this.retryDelaysMs[attempt]
        if (delayMs > 0) await sleep(delayMs)
      }
      throw lastError
    }).finally(() => this.pendingRequests.delete(url))
    this.pendingRequests.set(url, request)
    return request
  }
}
