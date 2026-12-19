import { assetsMessages as t } from '../../messages/assets'
import type { Material, MaterialKind } from '../../../shared/models'

/** 素材排序键：网格与列表共用同一份排序状态 */
export type MaterialSortKey = 'name' | 'collected' | 'modified' | 'size' | 'rating'
export type MaterialSortDir = 'asc' | 'desc'
export interface MaterialSort { key: MaterialSortKey; dir: MaterialSortDir }

/** 筛选条件：标签多选（取并集）、资产类型多选、最低评分（0 = 不限） */
export interface MaterialFilter {
  tags: string[]
  kinds: MaterialKind[]
  minRating: number
}

export const DEFAULT_SORT: MaterialSort = { key: 'collected', dir: 'desc' }
export const DEFAULT_FILTER: MaterialFilter = { tags: [], kinds: [], minRating: 0 }

const SORT_KEY = 'fb.materialSort'
const FILTER_KEY = 'fb.materialFilter'

const STORAGE_OK = (() => { try { return typeof localStorage !== 'undefined' } catch { return false } })()

export function loadSort(): MaterialSort {
  if (!STORAGE_OK) return DEFAULT_SORT
  try {
    const raw = JSON.parse(localStorage.getItem(SORT_KEY) ?? 'null')
    if (raw && typeof raw.key === 'string' && (raw.dir === 'asc' || raw.dir === 'desc')) return raw as MaterialSort
  } catch { /* 坏数据回默认 */ }
  return DEFAULT_SORT
}

export function saveSort(sort: MaterialSort): void {
  if (!STORAGE_OK) return
  localStorage.setItem(SORT_KEY, JSON.stringify(sort))
}

export function loadFilter(): MaterialFilter {
  if (!STORAGE_OK) return DEFAULT_FILTER
  try {
    const raw = JSON.parse(localStorage.getItem(FILTER_KEY) ?? 'null')
    if (raw && typeof raw === 'object') {
      return {
        tags: Array.isArray(raw.tags) ? raw.tags.filter((x: unknown) => typeof x === 'string') : [],
        kinds: Array.isArray(raw.kinds) ? raw.kinds.filter((x: unknown) => typeof x === 'string') as MaterialKind[] : [],
        minRating: typeof raw.minRating === 'number' ? Math.min(5, Math.max(0, Math.round(raw.minRating))) : 0,
      }
    }
  } catch { /* 坏数据回默认 */ }
  return DEFAULT_FILTER
}

export function saveFilter(filter: MaterialFilter): void {
  if (!STORAGE_OK) return
  localStorage.setItem(FILTER_KEY, JSON.stringify(filter))
}

/** 应用筛选：标签并集 → 类型 → 最低评分 */
export function applyFilter(items: Material[], filter: MaterialFilter): Material[] {
  let out = items
  if (filter.tags.length > 0) out = out.filter((m) => m.tags.some((tag) => filter.tags.includes(tag)))
  if (filter.kinds.length > 0) out = out.filter((m) => filter.kinds.includes(m.kind))
  if (filter.minRating > 0) out = out.filter((m) => (m.rating ?? 0) >= filter.minRating)
  return out
}

/** 应用排序：字符串走本地化比较，数字/时间按数值 */
export function applySort(items: Material[], sort: MaterialSort): Material[] {
  const dir = sort.dir === 'asc' ? 1 : -1
  const valueOf = (m: Material): string | number => {
    switch (sort.key) {
      case 'size': return m.size
      case 'rating': return m.rating ?? 0
      case 'collected': return m.createdAt
      case 'modified': return m.mtimeMs ?? 0
      default: return m.name.toLocaleLowerCase()
    }
  }
  return [...items].sort((a, b) => {
    const va = valueOf(a)
    const vb = valueOf(b)
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir
    return String(va).localeCompare(String(vb), undefined, { numeric: true }) * dir
  })
}

/** 排序选项（Dropdown items 用）；label 读取时翻译 */
export const SORT_OPTIONS: Array<{ key: MaterialSortKey; label: () => string }> = [
  { key: 'collected', label: () => t('sortCollected') },
  { key: 'modified', label: () => t('sortModified') },
  { key: 'name', label: () => t('sortName') },
  { key: 'size', label: () => t('sortSize') },
  { key: 'rating', label: () => t('sortRating') },
]

/** 资产类型选项；与卡片类型图标同一套集合 */
export const KIND_OPTIONS: Array<{ key: MaterialKind; label: () => string }> = [
  { key: 'image', label: () => t('image') },
  { key: 'video', label: () => t('video') },
  { key: 'audio', label: () => t('audio') },
  { key: 'pdf', label: () => t('pDFDocument') },
  { key: 'other', label: () => t('file') },
]

/** 最低评分选项（单选）：0 = 不限 */
export const RATING_OPTIONS: Array<{ value: number; label: () => string }> = [
  { value: 0, label: () => t('ratingAny') },
  { value: 1, label: () => `≥ ★` },
  { value: 2, label: () => `≥ ★★` },
  { value: 3, label: () => `≥ ★★★` },
  { value: 4, label: () => `≥ ★★★★` },
  { value: 5, label: () => `≥ ★★★★★` },
]
