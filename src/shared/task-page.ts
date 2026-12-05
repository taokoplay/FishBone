/**
 * 任务清单（需求 / BUG）的「数据层分页」契约。
 *
 * 与版本列表同一套做法：SQL 里完成排序 / 筛选 / 分页，这里提供一份纯函数参考实现，
 * 内存兜底与校验脚本用它，SQL 实现必须与它逐行一致。
 */

export type TaskKind = 'requirements' | 'bugs'
export type TaskSortKey = 'priority' | 'created' | 'updated'
export type TaskSortDir = 'asc' | 'desc'
/** 关联灵感筛选：与界面上「有关联灵感 / 无关联灵感」对应，空串不限 */
export type TaskInspirationFilter = '' | 'linked' | 'unlinked'

export const TASK_PAGE_DEFAULT_SIZE = 30

export interface TaskPageQuery {
  kind: TaskKind
  sortKey: TaskSortKey
  sortDir: TaskSortDir
  limit: number
  offset: number
  search?: string
  status?: string
  version?: string
  category?: string
  tag?: string
  inspiration?: TaskInspirationFilter
}

/** 需求 / BUG 行（两者字段不完全相同，界面只读公共部分） */
export interface TaskPageRow {
  id: string
  title: string
  status?: string
  priority?: string
  severity?: string
  category?: string
  tags?: string[]
  version?: string
  fixVersion?: string
  source?: string
  description?: string
  projectTypes?: string[]
  attachments?: Array<{ id: string }>
  createTime?: string
  updateTime?: string
  [key: string]: unknown
}

/** 筛选下拉的候选值：随分页一起返回，界面不必再读全量任务 */
export interface TaskFilterOptions {
  tags: string[]
  versions: string[]
  categories: string[]
}

export interface TaskPageResult {
  rows: TaskPageRow[]
  total: number
}

/* ── 重要程度归一化（历史中文值 / BUG 严重程度都会映射成 P0–P3） ── */

const LEGACY_PRIORITY_RANK: Record<string, number> = { 紧急: 0, 高: 1, 中: 2, 低: 3 }
const SEVERITY_RANK: Record<string, number> = { blocker: 0, critical: 1, major: 2, minor: 3 }

/** 任意历史值 → 0–3 的档位；无法识别返回 null（排序时永远沉底） */
export function taskRankOfValue(value?: string | null): number | null {
  if (!value) return null
  const text = String(value).trim()
  if (!text) return null
  const legacy = LEGACY_PRIORITY_RANK[text]
  if (legacy !== undefined) return legacy
  const severity = SEVERITY_RANK[text]
  if (severity !== undefined) return severity
  const match = /^P(\d)$/i.exec(text)
  return match ? Number(match[1]) : null
}

/** 行自己的档位：需求看 priority，BUG 看 severity */
export function taskRankOfRow(kind: TaskKind, row: TaskPageRow): number | null {
  return taskRankOfValue(kind === 'requirements' ? row.priority : row.severity)
}

/** 排序用的档位：识别不了的按 9 处理（与库里的 priorityRank 兜底值一致，降序时沉底） */
export function taskRankSortOfRow(kind: TaskKind, row: TaskPageRow): number {
  return taskRankOfRow(kind, row) ?? 9
}

/** 归一化后的展示文本：P0–P3；识别不了就原样返回 */
export function taskRankLabel(kind: TaskKind, row: TaskPageRow): string {
  const rank = taskRankOfRow(kind, row)
  if (rank !== null) return `P${rank}`
  const raw = kind === 'requirements' ? row.priority : row.severity
  return raw ? String(raw) : ''
}

/* ── 筛选 / 排序 / 分页的参考实现 ───────────────────── */

export interface TaskPageContext {
  /** 某需求已关联的灵感数量（只有需求有灵感关联） */
  inspirationCountOf?: (requirementId: string) => number
}

/** 单行是否命中筛选（搜索 / 状态 / 版本 / 分类 / 标签 / 关联灵感） */
export function taskMatchesScope(row: TaskPageRow, query: TaskPageQuery, context: TaskPageContext = {}): boolean {
  const keyword = (query.search ?? '').trim().toLowerCase()
  if (keyword && !String(row.title ?? '').toLowerCase().includes(keyword)) return false
  if (query.status && row.status !== query.status) return false
  if (query.version && row.version !== query.version && row.fixVersion !== query.version) return false
  if (query.category && row.category !== query.category) return false
  if (query.tag && !(row.tags ?? []).includes(query.tag)) return false
  if (query.inspiration && context.inspirationCountOf) {
    const count = context.inspirationCountOf(row.id)
    if (query.inspiration === 'linked' && count === 0) return false
    if (query.inspiration === 'unlinked' && count > 0) return false
  }
  return true
}

/** 时间取值：创建看 createTime，更新缺省回退创建时间 */
function taskTimeOf(row: TaskPageRow, key: Exclude<TaskSortKey, 'priority'>): string {
  if (key === 'created') return String(row.createTime ?? '')
  return String(row.updateTime ?? row.createTime ?? '')
}

/**
 * 排序：重要程度（未填永远沉底）/ 创建时间 / 更新时间；
 * 同值按更新时间倒序，再按 id 兜底，保证顺序唯一（SQL 才能对齐）。
 */
export function compareTaskRows(left: TaskPageRow, right: TaskPageRow, query: TaskPageQuery): number {
  if (query.sortKey === 'priority') {
    const a = taskRankSortOfRow(query.kind, left)
    const b = taskRankSortOfRow(query.kind, right)
    if (a !== b) return query.sortDir === 'desc' ? a - b : b - a
  } else {
    const a = taskTimeOf(left, query.sortKey)
    const b = taskTimeOf(right, query.sortKey)
    if (a !== b) return query.sortDir === 'desc' ? b.localeCompare(a) : a.localeCompare(b)
  }
  const byUpdated = taskTimeOf(right, 'updated').localeCompare(taskTimeOf(left, 'updated'))
  if (byUpdated !== 0) return byUpdated
  return left.id.localeCompare(right.id)
}

/** 候选值：标签 / 版本 / 分类（去重排序），供筛选下拉用 */
export function taskFilterOptionsOf(rows: TaskPageRow[]): TaskFilterOptions {
  const tags = new Set<string>()
  const versions = new Set<string>()
  const categories = new Set<string>()
  for (const row of rows) {
    for (const tag of row.tags ?? []) if (tag) tags.add(tag)
    if (row.version) versions.add(row.version)
    if (row.fixVersion) versions.add(row.fixVersion)
    if (row.category) categories.add(row.category)
  }
  return {
    tags: [...tags].sort(),
    versions: [...versions].sort(),
    categories: [...categories].sort(),
  }
}

export function pageTaskRows(rows: TaskPageRow[], query: TaskPageQuery, context: TaskPageContext = {}): TaskPageResult {
  const matched = rows.filter((row) => taskMatchesScope(row, query, context))
  const sorted = [...matched].sort((left, right) => compareTaskRows(left, right, query))
  const limit = Math.max(0, Math.floor(query.limit) || 0)
  const offset = Math.max(0, Math.floor(query.offset) || 0)
  return {
    rows: sorted.slice(offset, offset + limit),
    total: sorted.length,
  }
}
