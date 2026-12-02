import type { Inspiration } from '../../../shared/models'

/**
 * 灵感默认排序：已放弃的沉底，其余按最后编辑时间倒序。
 * 只改展示顺序，不动数据库里的更新时间。
 */
export function orderInspirations(rows: Inspiration[]): Inspiration[] {
  const rank = (row: Inspiration) => (row.status === 'dropped' ? 1 : 0)
  return [...rows].sort((a, b) =>
    rank(a) - rank(b)
    || (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')
    || a.id.localeCompare(b.id),
  )
}
