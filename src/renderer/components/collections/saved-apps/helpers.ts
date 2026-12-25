import { getLocale } from '../../../i18n'
import { toast } from '../../common/Toast'
import { savedAppsMessages as t } from '../../../messages/savedApps'
import { storefrontName } from '../../../../shared/appstore-storefronts'
import type { DiscoveryParam, DiscoveryParamOption } from '../../../../shared/discovery'
import {
  SAVED_APP_CHART_LABELS,
  savedAppGenreLabel,
  type SavedAppChartType,
  type SavedAppLinkErrorCode,
  type SavedAppSource,
  type SavedAppStorefrontSnapshot,
  type SavedAppSummary,
} from '../../../../shared/saved-apps'

/** 共享 storefront 工具使用 en-US / zh-CN；界面语种用 en / zh-CN。 */
export function uiLocale(): 'en-US' | 'zh-CN' {
  return getLocale() === 'en' ? 'en-US' : 'zh-CN'
}

export function countryParamLabel(param?: DiscoveryParam): string | undefined {
  return getLocale() === 'en' ? param?.labelEn || param?.label : param?.label
}

/** 规则里的自定义地区名也用于按钮、提示和详情；历史地区仍可按原名展示。 */
export function countryName(code: string, options?: DiscoveryParamOption[]): string {
  const option = options?.find(item => item.value === code)
  const label = option ? (getLocale() === 'en' && option.labelEn) || option.label || option.value : storefrontName(code, uiLocale())
  return label.replace(/&#39;/g, "'").replace(/&amp;/g, '&')
}

/** 快捷选项只取规则范围内的置顶和指定项，两组内部都按规则顺序。 */
export function countryChips(options: DiscoveryParamOption[], extra: string[]): string[] {
  const included = new Set(extra)
  return [
    ...options.filter(option => option.pinned),
    ...options.filter(option => !option.pinned && included.has(option.value)),
  ].map(option => option.value)
}

export function countryFlag(code: string): string {
  const cc = (code || '').trim().toLowerCase()
  if (!/^[a-z]{2}$/.test(cc)) return cc.toUpperCase()
  return String.fromCodePoint(...[...cc].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 97))
}

/** 榜单名走词表，避免把共享数据里的中文字符串直接塞进英文界面。 */
export function chartLabel(chart: SavedAppChartType): string {
  switch (chart) {
    case 'top-free': return t('chartTopFree')
    case 'top-paid': return t('chartTopPaid')
    case 'top-grossing': return t('chartTopGrossing')
  }
}

export function chartShortLabel(chart: SavedAppChartType): string {
  switch (chart) {
    case 'top-free': return t('chartShortFree')
    case 'top-paid': return t('chartShortPaid')
    case 'top-grossing': return t('chartShortGross')
  }
}

/** 兜底：未知 chart 值直接返回原值（数据异常时不至于显示空）。 */
export function chartLabelOf(chart: string): string {
  if (chart === 'top-free' || chart === 'top-paid' || chart === 'top-grossing') return chartLabel(chart)
  return SAVED_APP_CHART_LABELS[chart as SavedAppChartType]?.[getLocale() === 'en' ? 1 : 0] ?? chart
}

export function genreLabel(genre: string): string {
  return savedAppGenreLabel(genre, uiLocale())
}

export function sourceTypeLabel(type: SavedAppSource['type']): string {
  switch (type) {
    case 'chart': return t('sourceChart')
    case 'link': return t('sourceLink')
    case 'search': return t('sourceSearch')
  }
}

/** 完整来源文案：榜单 → 「美国 · 免费榜 #4」；链接 / 搜索 → 「链接导入 · 美国」。 */
export function sourceLabel(source: SavedAppSource | null | undefined, fallbackCountry?: string, options?: DiscoveryParamOption[]): string {
  if (!source) return t('sourceNotRecorded')
  if (source.type === 'chart') {
    const country = countryName(source.country || fallbackCountry || '', options)
    const chart = source.chart ? chartLabel(source.chart) : '—'
    const rank = source.rank != null ? source.rank : '—'
    return t('sourceChartFmt', { country, chart, rank })
  }
  const country = countryName(source.country || fallbackCountry || 'us', options)
  return source.type === 'link' ? t('sourceLinkFmt', { country }) : t('sourceSearchFmt', { country })
}

export function linkErrorText(code: SavedAppLinkErrorCode | undefined): string {
  switch (code) {
    case 'duplicate': return t('linkErrorDuplicate')
    case 'notFound': return t('linkErrorNotFound')
    case 'unrecognized': return t('linkErrorUnrecognized')
    default: return t('linkErrorGeneric')
  }
}

/** 去掉 Electron 的 "Error invoking remote method 'savedApps:xxx': Error: " 前缀。 */
export function savedAppsError(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : String(error ?? '')
  let message = raw.trim()
  let previous = ''
  while (message !== previous) {
    previous = message
    message = message.replace(/^Error invoking remote method '[^']*':\s*/i, '')
    message = message.replace(/^Error:\s*/i, '')
  }
  message = message.trim()
  return message && message !== '[object Object]' ? message : fallback
}

const trimZero = (value: string) => value.replace(/\.0$/, '')

/** 评分人数：中文用万 / 亿，英文用 K / M / B。 */
export function formatCount(value: number): string {
  const n = Number(value) || 0
  if (getLocale() === 'en') {
    if (n >= 1_000_000_000) return t('countBillion', { value: trimZero((n / 1_000_000_000).toFixed(1)) })
    if (n >= 1_000_000) return t('countMillion', { value: trimZero((n / 1_000_000).toFixed(1)) })
    if (n >= 1_000) return t('countThousand', { value: trimZero((n / 1_000).toFixed(1)) })
    return n.toLocaleString('en-US')
  }
  if (n >= 100_000_000) return t('countYi', { value: trimZero((n / 100_000_000).toFixed(1)) })
  if (n >= 10_000) return t('countWan', { value: trimZero((n / 10_000).toFixed(1)) })
  return n.toLocaleString('en-US')
}

export function formatRating(value: number): string {
  return (Number(value) || 0).toFixed(1)
}

export function formatBytes(bytes: number): string {
  const n = Number(bytes) || 0
  if (n <= 0) return '—'
  if (n >= 1_073_741_824) return `${(n / 1_073_741_824).toFixed(1)} GB`
  return `${(n / 1_048_576).toFixed(1)} MB`
}

export function priceLabel(price: number, text: string): string {
  if (price > 0) return text || String(price)
  return t('priceFree')
}

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / 昨天 / 日期。 */
export function relativeTime(value: string | number | null | undefined): string {
  if (value == null || value === '') return '—'
  const time = typeof value === 'number' ? value : Date.parse(value)
  if (!Number.isFinite(time)) return '—'
  const diff = Date.now() - time
  if (diff < 60_000) return t('justNow')
  if (diff < 3_600_000) return t('minutesAgo', { count: Math.floor(diff / 60_000) })
  if (diff < 86_400_000) return t('hoursAgo', { count: Math.floor(diff / 3_600_000) })
  if (diff < 172_800_000) return t('yesterday')
  return new Date(time).toLocaleDateString(uiLocale(), { month: 'short', day: 'numeric' })
}

/** 2026-12-17 → 2026.12.17（中文）/ Dec 17, 2026（英文）；无效返回 —。 */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value)
  if (Number.isNaN(date.getTime())) return value
  if (getLocale() === 'en') return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
  return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')}`
}

/** 12 月 21 日 11:16 / Dec 21, 11:16（本地时区）。 */
export function formatDateTime(value: string | number | null | undefined): string {
  if (value == null || value === '') return '—'
  const time = typeof value === 'number' ? value : Date.parse(value)
  if (!Number.isFinite(time)) return '—'
  return new Intl.DateTimeFormat(uiLocale(), {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(time))
}

/** 首发 / 最近更新只显示日期。 */
export function dayText(value: string | null | undefined): string {
  if (!value) return '—'
  return formatDate(value.slice(0, 10))
}

/** 列表与抽屉里用的简短更新时间：优先「N 分钟前」而不是绝对时间。 */
export function updatedLabel(value: string | null | undefined): string {
  return relativeTime(value)
}

export function hue(seed: string): number {
  let n = 0
  for (let i = 0; i < seed.length; i++) n = (n * 31 + seed.charCodeAt(i)) % 360
  return n
}

export function includesChinese(languageCodes: string[]): boolean {
  return languageCodes.some((code) => code.toLowerCase().startsWith('zh'))
}

export function snapshotGenre(snapshot: SavedAppStorefrontSnapshot): string {
  return snapshot.primaryGenre || snapshot.genres?.[0] || ''
}

export function snapshotPrice(snapshot: SavedAppStorefrontSnapshot): string {
  return priceLabel(snapshot.price, snapshot.priceText)
}

export function appDisplayName(app: Pick<SavedAppSummary, 'name'>, fallback = ''): string {
  const name = app.name?.trim()
  return name || fallback || t('unknownAppName')
}

/** 最近一次更新时间：优先商店快照时间，其次抓取时间，最后本地记录更新时间。 */
/** 列表「更新」列显示上次抓取时间（商店版本更新日期另用 primaryUpdatedAt 排序 / 详情展示）。 */
export function summaryUpdatedAt(app: SavedAppSummary): string {
  return app.lastSyncedAt || app.updatedAt
}

export function summaryCountryCount(app: SavedAppSummary): number {
  return app.storefronts?.length ?? 0
}

/** 按 storefront 常用顺序排序国家代码，其余按字母序。 */
export function sortCountries(codes: string[], common: readonly string[]): string[] {
  const order = new Map(common.map((code, index) => [code, index]))
  return [...new Set(codes)].sort((a, b) => {
    const ai = order.get(a)
    const bi = order.get(b)
    if (ai != null && bi != null) return ai - bi
    if (ai != null) return -1
    if (bi != null) return 1
    return a.localeCompare(b)
  })
}


/** App Store 网页链接兜底：摘要里没有 trackViewUrl 时按 appleId + storefront 拼。 */
export function appStoreUrl(appleId: string, country: string): string {
  return `https://apps.apple.com/${country || 'us'}/app/id${appleId}`
}

/** 用主进程的 openUrl 打开外部链接（窗口内 <a target=_blank> 会另开 Electron 窗口）。 */
export async function openStoreUrl(url: string): Promise<void> {
  if (!url) { toast(t('appStoreLinkUnavailable')); return }
  try {
    const result = await window.desktopApi?.app.openUrl(url)
    if (result && 'error' in result && result.error) toast(result.error || t('openUrlFailed'))
  } catch (error) {
    toast(savedAppsError(error, t('openUrlFailed')))
  }
}

/** 日期时间输入统一成 Date 可解析值。 */
export function parseTime(value: string | null | undefined): number {
  if (!value) return 0
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : 0
}
