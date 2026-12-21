/**
 * 版本列表「数据层分页」契约（B 方案：版本行 + 测试包子行拍平成一条行序列再分页）。
 *
 * 为什么放在 shared：
 * - SQLite 侧用 SQL 实现同一套语义（main/db/project-database.ts 的 pageVersions）
 * - 内存兜底与校验脚本用这里的纯函数实现，两边结果必须逐行一致
 *
 * 语义链路（与改造前的界面一致）：
 *   容器级筛选 → 状态页 → 行展开（版本行 / 测试包子行）→ 排序 → 切片。
 * 排序键必须是 SQL 也能比较的形式，所以版本号用零填充的 versionSortKey。
 */
import {
  buildDisplayName,
  VERSION_BUILD_KIND_LABELS,
  type ReleaseVersionWithBuilds,
  type VersionBuild,
} from './models'
import { buildInTab, statusMatchesTab, type VersionListEntry } from './version-tab-scope'
import { compareBuildNumbers, compareVersionNumbers, versionSortKey } from './version-order'

export type VersionPageTab = 'all' | 'open' | 'released' | 'deprecated'
export type VersionPageSortKey = 'version' | 'created' | 'released'
export type VersionPageSortDir = 'asc' | 'desc'
export type VersionPageTypeFilter = '' | 'formal' | 'internal' | 'beta'

/** 设备筛选「未设置」的哨兵值（空值不能直接作为下拉选中值） */
export const VERSION_DEVICE_EMPTY = '__empty__'
export const VERSION_PAGE_DEFAULT_SIZE = 30

export interface VersionPageQuery {
  tab: VersionPageTab
  sortKey: VersionPageSortKey
  sortDir: VersionPageSortDir
  limit: number
  offset: number
  /** 搜索版本号 / 更新内容 / 测试包 */
  search?: string
  type?: VersionPageTypeFilter
  /** 按需求筛选：需求所属版本容器 */
  requirementId?: string
  /** 按 BUG 筛选：BUG 所属版本容器 */
  bugId?: string
  /** 设备类型筛选（VERSION_DEVICE_EMPTY 表示未设置设备） */
  device?: string
  channel?: string
}

/** 筛选候选值与列宽所需的聚合：不再需要把全量容器读进内存 */
export interface VersionFilterOptions {
  /** 版本与测试包用过的设备类型（去重、排序） */
  devices: string[]
  /** 版本与测试包用过的分发渠道（去重、排序） */
  channels: string[]
  /** 单个版本最多配了几个设备：设备列宽按它算 */
  maxDeviceCount: number
  /** 是否存在「未设置设备」的版本（筛选下拉的「未设置」项） */
  hasEmptyDevice: boolean
  /** 全部版本（id + 版本号），用于「测试包换个所属版本」的下拉 */
  versions: Array<{ id: string; version: string }>
}

export interface VersionPageCounts {
  all: number
  open: number
  released: number
  deprecated: number
}

export interface VersionPageResult {
  rows: VersionListEntry[]
  total: number
  counts: VersionPageCounts
}

/** 需求 / BUG 落到版本容器上要用到的反查（versionId 优先，其次经 buildId 找所属容器） */
export interface VersionPageResolvers {
  containerIdOfRequirement?: (id: string) => string | undefined
  containerIdOfBug?: (id: string) => string | undefined
}

/* ── 与 SQL 必须逐字对齐的取值函数 ─────────────────────── */

/** 容器里出现过的设备类型：内测包整体继承容器，故只并上非内测包的设备 */
export function containerDeviceValues(container: ReleaseVersionWithBuilds): string[] {
  return [...new Set([
    ...(container.deviceTypes ?? []),
    ...container.builds.filter((build) => build.kind !== 'internal').flatMap((build) => build.deviceTypes ?? []),
  ])]
}

/** 容器里出现过的渠道（同上，内测包不重复计） */
export function containerChannelValues(container: ReleaseVersionWithBuilds): string[] {
  const values = [
    container.channelType,
    ...container.builds.filter((build) => build.kind !== 'internal').map((build) => build.channelType),
  ]
  return [...new Set(values.filter((value): value is string => Boolean(value)))]
}

/** 发布时间：优先正式包的上线时间，其次容器自己的发布时间 */
export function containerReleaseIso(container: ReleaseVersionWithBuilds): string {
  return container.builds.find((build) => build.kind === 'production')?.releasedAt || container.releaseAt || ''
}

/** 排序取值：版本号用零填充键，保证 JS 字符串比较与 SQL ORDER BY 得到同一顺序 */
export function containerSortValue(container: ReleaseVersionWithBuilds, sortKey: VersionPageSortKey): string {
  if (sortKey === 'version') return versionSortKey(container.version)
  if (sortKey === 'released') return containerReleaseIso(container)
  return container.createdAt
}

/** 容器级搜索文本：版本号 + 内容介绍 */
export function containerSearchText(container: ReleaseVersionWithBuilds): string {
  return `v${container.version} ${container.notes ?? ''}`.toLowerCase()
}

/** 测试包子行搜索文本：包名 + 说明 + 类型 + 下载地址 */
export function buildSearchText(container: ReleaseVersionWithBuilds, build: VersionBuild): string {
  return `${buildDisplayName(container.version, build.kind, build.buildNumber)} ${build.notes ?? ''} ${VERSION_BUILD_KIND_LABELS[build.kind]} ${build.downloadUrl ?? ''}`
    .toLowerCase()
}

/* ── 筛选与展开 ───────────────────────────────────────── */

/**
 * 测试包是否命中「类型 + 关键词」筛选。
 * 正式版本行本身命中关键词时，它的测试包不跟着被过滤掉（否则版本下看起来没有包）。
 */
export function buildMatchesScope(
  container: ReleaseVersionWithBuilds,
  build: VersionBuild,
  keyword: string,
  type: VersionPageTypeFilter,
): boolean {
  if (build.kind === 'production') return false
  if (type === 'formal') return false
  if (type === 'internal' && build.kind !== 'internal') return false
  if (type === 'beta' && build.kind !== 'beta') return false
  if (!keyword) return true
  if (containerSearchText(container).includes(keyword)) return true
  return buildSearchText(container, build).includes(keyword)
}

/** 容器级筛选：搜索 / 需求 / BUG / 类型 / 设备 / 渠道（状态页在行展开阶段处理） */
export function containerMatchesScope(
  container: ReleaseVersionWithBuilds,
  query: VersionPageQuery,
  resolved: { requirementContainerId: string; bugContainerId: string },
): boolean {
  const keyword = (query.search ?? '').trim().toLowerCase()
  const type = query.type ?? ''
  if (keyword
    && !containerSearchText(container).includes(keyword)
    && !container.builds.some((build) => buildMatchesScope(container, build, keyword, type))) return false
  if (query.requirementId && resolved.requirementContainerId !== container.id) return false
  if (query.bugId && resolved.bugContainerId !== container.id) return false
  if (type === 'internal' && !container.builds.some((build) => build.kind === 'internal')) return false
  if (type === 'beta' && !container.builds.some((build) => build.kind === 'beta')) return false
  if (query.device) {
    const devices = containerDeviceValues(container)
    if (query.device === VERSION_DEVICE_EMPTY) {
      if (devices.length > 0) return false
    } else if (!devices.includes(query.device)) return false
  }
  if (query.channel && !containerChannelValues(container).includes(query.channel)) return false
  return true
}

/** 某状态页要渲染的行：版本行命中状态页就出分组头，测试包子行各自按状态页 + 可见性过滤 */
function entriesForTab(
  containers: ReleaseVersionWithBuilds[],
  tab: VersionPageTab,
  keyword: string,
  type: VersionPageTypeFilter,
): VersionListEntry[] {
  const entries: VersionListEntry[] = []
  for (const container of containers) {
    if (statusMatchesTab(container.status, tab)) {
      entries.push({ key: `${container.id}::version`, kind: 'version', container })
    }
    for (const build of container.builds) {
      if (!buildInTab(build, tab)) continue
      if (!buildMatchesScope(container, build, keyword, type)) continue
      entries.push({ key: build.id, kind: 'build', container, build })
    }
  }
  return entries
}

/**
 * 容器排序：排序键 → 空值永远沉底 → 同值按创建时间倒序 → 再按版本号倒序 → 最后按 id，
 * 保证任何数据下顺序唯一，SQL 与参考实现才能逐行对上。
 */
function compareContainers(
  left: ReleaseVersionWithBuilds,
  right: ReleaseVersionWithBuilds,
  query: VersionPageQuery,
): number {
  const leftValue = containerSortValue(left, query.sortKey)
  const rightValue = containerSortValue(right, query.sortKey)
  if (leftValue !== rightValue) {
    if (!leftValue) return 1
    if (!rightValue) return -1
    const compared = query.sortKey === 'version'
      ? compareVersionNumbers(left.version, right.version)
      : leftValue.localeCompare(rightValue)
    return query.sortDir === 'desc' ? -compared : compared
  }
  const byCreated = right.createdAt.localeCompare(left.createdAt)
  if (byCreated !== 0) return byCreated
  const byVersion = compareVersionNumbers(right.version, left.version)
  if (byVersion !== 0) return byVersion
  return left.id.localeCompare(right.id)
}

/**
 * 按版本号排序时，容器里的测试包子行也按 Build 号同向排列（大的在前 / 小的在前）；
 * 其他排序（创建时间 / 发布时间）仍按容器内原有顺序（数据层为创建时间倒序）。
 */
function orderedBuilds(container: ReleaseVersionWithBuilds, query: VersionPageQuery): VersionBuild[] {
  if (query.sortKey !== 'version') return container.builds
  const direction = query.sortDir === 'desc' ? -1 : 1
  return [...container.builds].sort((left, right) => direction * compareBuildNumbers(left.buildNumber, right.buildNumber))
}

/**
 * 纯函数参考实现：内存兜底与 SQL 实现都用它做对照。
 * 返回的行序列 = 当前页的行；total 是当前状态页 + 筛选下的总行数；counts 是四个状态页各自的行数。
 */
export function pageVersionRows(
  containers: ReleaseVersionWithBuilds[],
  query: VersionPageQuery,
  resolvers: VersionPageResolvers = {},
): VersionPageResult {
  const keyword = (query.search ?? '').trim().toLowerCase()
  const type = query.type ?? ''
  const resolved = {
    requirementContainerId: query.requirementId ? resolvers.containerIdOfRequirement?.(query.requirementId) ?? '' : '',
    bugContainerId: query.bugId ? resolvers.containerIdOfBug?.(query.bugId) ?? '' : '',
  }

  const scoped = containers
    .filter((container) => containerMatchesScope(container, query, resolved))
    .sort((left, right) => compareContainers(left, right, query))
    .map((container) => ({ ...container, builds: orderedBuilds(container, query) }))

  const counts: VersionPageCounts = {
    all: entriesForTab(scoped, 'all', keyword, type).length,
    open: entriesForTab(scoped, 'open', keyword, type).length,
    released: entriesForTab(scoped, 'released', keyword, type).length,
    deprecated: entriesForTab(scoped, 'deprecated', keyword, type).length,
  }

  const entries = entriesForTab(scoped, query.tab, keyword, type)
  const limit = Math.max(0, Math.floor(query.limit) || 0)
  const offset = Math.max(0, Math.floor(query.offset) || 0)
  return {
    rows: entries.slice(offset, offset + limit),
    total: entries.length,
    counts,
  }
}
