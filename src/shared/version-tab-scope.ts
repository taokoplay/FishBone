import type { ReleaseVersionStatus, ReleaseVersionWithBuilds, VersionBuild } from './models'

/**
 * 版本列表「状态页」口径（全部 / 进行中 / 已发布 / 已废弃）。
 *
 * 列表是两层结构（版本行 + 内测/公测行），两层各按**自己那一行**的状态归页；
 * tab 上的数字 = 该状态页真正渲染的行数（版本行 + 测试包行），
 * 这样不会再出现「全部 46」却看到两百多行、或「进行中 21」满屏都是开发中行的情况。
 *
 * 纯函数模块：计数逻辑离开组件，便于 scripts/verify-version-tabs.js 直接断言。
 */

/** 「进行中」= 规划中 / 开发中 / 测试中；其余状态页按状态值精确匹配 */
export const OPEN_STATUSES: readonly ReleaseVersionStatus[] = ['planning', 'developing', 'testing']

export function statusMatchesTab(status: ReleaseVersionStatus | undefined, tab: string): boolean {
  if (tab === 'all') return true
  if (!status) return false
  if (tab === 'open') return OPEN_STATUSES.includes(status)
  return status === tab
}

/**
 * 测试包是否属于某个状态页：正式包即版本本身，由版本行代表，不在发布记录里重复出现。
 * 没有记录状态的旧包只在「全部」里出现，不冒充进行中 / 已发布。
 */
export function buildInTab(build: VersionBuild, tab: string): boolean {
  if (build.kind === 'production') return false
  if (tab === 'all') return true
  return statusMatchesTab(build.status, tab)
}

/** 该版本在当前状态页要渲染的测试包行（状态页 + 类型/关键词筛选同时生效） */
export function testBuildsInTab(
  container: ReleaseVersionWithBuilds,
  tab: string,
  isBuildVisible: (container: ReleaseVersionWithBuilds, build: VersionBuild) => boolean,
): VersionBuild[] {
  return container.builds.filter((build) => buildInTab(build, tab) && isBuildVisible(container, build))
}

/**
 * 当前状态页要渲染的版本分组：
 * 版本自己命中状态页 → 整组展示；只有测试包命中 → 该版本仅作为这些包的归属出现。
 */
export function groupsInTab(
  containers: ReleaseVersionWithBuilds[],
  tab: string,
  isBuildVisible: (container: ReleaseVersionWithBuilds, build: VersionBuild) => boolean,
): ReleaseVersionWithBuilds[] {
  return containers.filter((container) => (
    statusMatchesTab(container.status, tab) || testBuildsInTab(container, tab, isBuildVisible).length > 0
  ))
}

/** 某个状态页的行数（版本行 + 测试包行），即 tab 上显示的数字 */
export function countTabRows(
  containers: ReleaseVersionWithBuilds[],
  tab: string,
  isBuildVisible: (container: ReleaseVersionWithBuilds, build: VersionBuild) => boolean,
): number {
  return containers.reduce((total, container) => (
    total
    + (statusMatchesTab(container.status, tab) ? 1 : 0)
    + testBuildsInTab(container, tab, isBuildVisible).length
  ), 0)
}

/**
 * 分页窗口：按行数算总页数，并把越界页码收敛到有效范围。
 * 列表一次只渲染 start..end 这一页的行（版本行 + 内测/公测行），
 * 几百行的项目也不会把整张表铺进 DOM。
 */
export function pageWindow(
  total: number,
  pageSize: number,
  page: number,
): { totalPages: number; currentPage: number; start: number; end: number } {
  const safeTotal = Math.max(0, Math.floor(total) || 0)
  const size = Math.max(1, Math.floor(pageSize) || 1)
  const totalPages = Math.max(1, Math.ceil(safeTotal / size))
  const currentPage = Math.min(Math.max(1, Math.floor(page) || 1), totalPages)
  return {
    totalPages,
    currentPage,
    start: (currentPage - 1) * size,
    end: Math.min(safeTotal, currentPage * size),
  }
}

/** 状态页渲染序列里的一行：版本行（分组头）或内测/公测行 */
export type VersionListEntry =
  | { key: string; kind: 'version'; container: ReleaseVersionWithBuilds }
  | { key: string; kind: 'build'; container: ReleaseVersionWithBuilds; build: VersionBuild }

/**
 * 某个状态页的完整渲染序列（未分页）：版本行命中时先出分组头，再跟它的测试包行。
 * 分页直接按这个序列切，所以「行数」「计数」「实际渲染」用的是同一份数据。
 */
export function listEntriesInTab(
  containers: ReleaseVersionWithBuilds[],
  tab: string,
  isBuildVisible: (container: ReleaseVersionWithBuilds, build: VersionBuild) => boolean,
): VersionListEntry[] {
  const entries: VersionListEntry[] = []
  for (const container of containers) {
    if (statusMatchesTab(container.status, tab)) {
      entries.push({ key: `${container.id}::version`, kind: 'version', container })
    }
    for (const build of testBuildsInTab(container, tab, isBuildVisible)) {
      entries.push({ key: build.id, kind: 'build', container, build })
    }
  }
  return entries
}
