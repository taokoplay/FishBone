/**
 * 收藏 → 项目收藏（App Store 排行与收录）的共享类型。
 * 全局收藏数据，不按项目隔离；与素材收藏同属「收藏」板块。
 */

export const SAVED_APP_CHARTS = ['top-free', 'top-paid', 'top-grossing'] as const
export type SavedAppChartType = (typeof SAVED_APP_CHARTS)[number]

export const SAVED_APP_CHART_LABELS: Record<SavedAppChartType, readonly [string, string]> = {
  'top-free': ['免费榜', 'Top Free'],
  'top-paid': ['付费榜', 'Top Paid'],
  'top-grossing': ['畅销榜', 'Top Grossing'],
}

/** 榜单来源：官方 Marketing Tools RSS（免费 / 付费）与旧版 iTunes RSS（畅销，实验性）。 */
export type SavedAppChartSource = 'marketing-tools' | 'legacy-rss'

export type SavedAppSourceType = 'chart' | 'link' | 'search'

/** 导入来源：从哪国哪个榜第几名、链接或搜索收藏。 */
export interface SavedAppSource {
  type: SavedAppSourceType
  country?: string
  chart?: SavedAppChartType
  rank?: number
}

/** 收藏的 App（全局一条，appleId 唯一）。 */
export interface SavedApp {
  /** 本地记录 id */
  id: string
  /** App Store trackId（数字字符串，全局唯一） */
  appleId: string
  bundleId: string
  /** 详情默认国家（通常是导入来源国） */
  primaryStorefront: string
  /** 列表展示名（主国家快照的名称） */
  name: string
  developer: string
  iconUrl: string
  note: string
  tags: string[]
  source: SavedAppSource
  addedAt: string
  updatedAt: string
  /** 上次抓取完成时间；null = 还没抓到过 */
  lastSyncedAt: string | null
  /** 最近一次抓取失败原因；null = 没有失败 */
  syncError: string | null
}

/** 每个国家 / 地区的商店快照（当前值）。available=false 表示该地区未上架。 */
export interface SavedAppStorefrontSnapshot {
  appleId: string
  country: string
  available: boolean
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
  fetchedAt: string
}

/** 当前榜单快照里出现过的名次（由已加载的榜单缓存写入）。 */
export interface SavedAppRank {
  country: string
  chart: SavedAppChartType
  rank: number
  fetchedAt: string
}

/** 列表用的摘要：不含 description / screenshots 等大字段。 */
export interface SavedAppSummary extends SavedApp {
  /** 已确认上架的国家（available=true） */
  storefronts: string[]
  /** 已尝试抓取的国家（含未上架） */
  attemptedCountries: string[]
  /** 已加载榜单里的当前排名 */
  ranks: SavedAppRank[]
  /** 主进程正在抓取这个 App 的商店信息 */
  syncing: boolean
  /** 以下为列表筛选 / 排序用的主国家快照字段（主国家未上架时取第一个可用国家；都没抓到时为空 / 0） */
  primaryGenre: string
  rating: number
  ratingCount: number
  price: number
  priceText: string
  version: string
  /** 快照的 currentVersionReleaseDate（YYYY-MM-DD） */
  primaryUpdatedAt: string
  /** 各已抓取国家的名称（去重，用于跨多国名称搜索） */
  names: string[]
}

/** 详情：摘要 + 全部已抓取的 storefront 快照（含 available=false 的未上架记录）。 */
export interface SavedAppDetail extends SavedAppSummary {
  snapshots: SavedAppStorefrontSnapshot[]
}

/** 榜单条目（已用同国 lookup 补齐评分 / 分类 / 价格）。 */
export interface SavedAppChartEntry {
  mapped?: Record<string, unknown>
  appleId: string
  rank: number
  name: string
  developer: string
  iconUrl: string
  /** Apple 英文分类名（primaryGenreName） */
  genre: string
  rating: number
  ratingCount: number
  price: number
  priceText: string
  releaseDate: string
  storeUrl: string
}

export interface SavedAppChartResult {
  country: string
  chart: SavedAppChartType
  entries: SavedAppChartEntry[]
  fetchedAt: string
  source: SavedAppChartSource
  fromCache: boolean
}

/** 搜索 / 链接预览用的小卡片数据。 */
export interface SavedAppSearchResult {
  mapped?: Record<string, unknown>
  appleId: string
  name: string
  developer: string
  iconUrl: string
  genre: string
  rating: number
  ratingCount: number
  price: number
  priceText: string
  storeUrl: string
}

export type SavedAppLinkErrorCode = 'unrecognized' | 'duplicate' | 'notFound'

export interface SavedAppLinkPreview {
  raw: string
  appleId?: string
  country?: string
  status: 'ok' | 'invalid'
  errorCode?: SavedAppLinkErrorCode
  app?: SavedAppSearchResult
}

/** 导入条目：由排行榜 / 链接 / 搜索发起。 */
export interface SavedAppImportItem {
  appleId: string
  /** 来源国家：作为主国家并优先抓取 */
  country: string
  source: SavedAppSource
}

export interface SavedAppImportResult {
  added: number
  skipped: number
  addedIds: string[]
}

export const SAVED_APP_REVIEW_SORTS = ['recent', 'helpful', 'favorable', 'critical'] as const
export type SavedAppReviewSort = (typeof SAVED_APP_REVIEW_SORTS)[number]

export const SAVED_APP_REVIEW_SORT_LABELS: Record<SavedAppReviewSort, readonly [string, string]> = {
  recent: ['最新', 'Newest'],
  helpful: ['最有帮助', 'Most helpful'],
  favorable: ['好评优先', 'Most favorable'],
  critical: ['差评优先', 'Most critical'],
}

/** 一条 App Store 用户评价（来自网页端 catalog 代理，字段为 Apple 当前返回的子集）。 */
export interface SavedAppReview {
  mapped?: Record<string, unknown>
  id: string
  author: string
  rating: number
  title: string
  content: string
  /** ISO 8601 时间（如 2026-12-20T02:11:25Z） */
  date: string
  isEdited: boolean
}

export interface SavedAppReviewsResult {
  /** 当前离线或刷新失败，显示上次保存的数据。 */
  stale?: boolean
  appleId: string
  country: string
  sort: SavedAppReviewSort
  offset: number
  /** null = 没有下一页 */
  nextOffset: number | null
  reviews: SavedAppReview[]
}

/** 一条版本历史（来自 App Store 网页端 catalog 代理的 versionHistory）。 */
export interface SavedAppVersionEntry {
  mapped?: Record<string, unknown>
  version: string
  /** YYYY-MM-DD */
  releaseDate: string
  releaseNotes: string
}

export interface SavedAppVersionsResult {
  stale?: boolean
  appleId: string
  country: string
  versions: SavedAppVersionEntry[]
}

/** 是否合法的评价排序。 */
export function isSavedAppReviewSort(value: unknown): value is SavedAppReviewSort {
  return typeof value === 'string' && (SAVED_APP_REVIEW_SORTS as readonly string[]).includes(value)
}

/** Apple 英文分类名 → 中文（界面展示用；未知分类原样显示）。 */
const GENRE_ZH: Record<string, string> = {
  'Entertainment': '娱乐',
  'Productivity': '效率',
  'Photo & Video': '摄影与录像',
  'Utilities': '工具',
  'Shopping': '购物',
  'Social Networking': '社交',
  'Games': '游戏',
  'Education': '教育',
  'Lifestyle': '生活',
  'Music': '音乐',
  'Travel': '旅游',
  'Food & Drink': '美食佳饮',
  'Book': '图书',
  'Books': '图书',
  'Finance': '财务',
  'Navigation': '导航',
  'Business': '商务',
  'Graphics & Design': '图形与设计',
  'Sports': '体育',
  'Health & Fitness': '健康健身',
  'Medical': '医疗',
  'Developer Tools': '开发者工具',
  'News': '新闻',
  'Reference': '参考',
  'Weather': '天气',
  'Magazines & Newspapers': '杂志与报纸',
  'Kids': '儿童',
  'Stickers': '贴纸',
}

export function savedAppGenreLabel(genre: string, locale: string): string {
  if (!genre) return '—'
  return locale === 'en-US' ? genre : (GENRE_ZH[genre] ?? genre)
}

/** 是否合法的榜单类型。 */
export function isSavedAppChartType(value: unknown): value is SavedAppChartType {
  return typeof value === 'string' && (SAVED_APP_CHARTS as readonly string[]).includes(value)
}

/** 由 App Store 链接 / App ID 解析出 trackId 与国家（主进程和渲染层都可复用）。 */
export function parseSavedAppInputLine(line: string, defaultCountry: string): { appleId?: string; country?: string; errorCode?: 'unrecognized' } {
  const text = line.trim()
  if (!text) return { errorCode: 'unrecognized' }
  const idMatch = /id(\d{5,})/i.exec(text) ?? /^(\d{5,})$/.exec(text)
  if (!idMatch) return { errorCode: 'unrecognized' }
  const countryMatch = /(?:apps|itunes)\.apple\.com\/([a-z]{2})\//i.exec(text)
  const country = countryMatch ? countryMatch[1].toLowerCase() : defaultCountry.toLowerCase()
  return { appleId: idMatch[1], country }
}
