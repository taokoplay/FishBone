import { useMemo, useState } from 'react'
import type { CallStats } from '../../shared/activity'
import { isProjectIconUrl, type Project } from '../../shared/models'
import { SortGlyph } from './common/SortGlyphs'
import { GroupedStatsTable, type GroupedColumn, type GroupedRow } from './common/GroupedStatsTable'
import { ACTION_LABELS, DOMAIN_LABELS } from './CallRecordStats.labels'

/** 可排序列：领域/动作列用它们的维度名做 key，汇总列用固定 key */
type SortKey = string
type SortDir = 'desc' | 'asc'

interface Props {
  stats: CallStats | null
  projects: Project[]
  /** 点项目行：打开该项目的调用明细抽屉 */
  onOpen?: (project: Project) => void
}

const formatDuration = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`)
const percent = (ok: number, total: number) => (total > 0 ? Math.round((ok / total) * 1000) / 10 : 0)

/** 可排序表头：三态循环（未启用 → 降序 → 升序 → 未启用），样式与版本列表的 table-sort 一致 */
function SortHead({ label, sortKey, sort, onToggle, title }: {
  label: string
  sortKey: SortKey
  sort: { key: SortKey; dir: SortDir } | null
  onToggle: (key: SortKey) => void
  title?: string
}) {
  const active = sort?.key === sortKey
  const dir = active ? sort!.dir : null
  return (
    <button
      type="button"
      className="num center calls-sort-head"
      title={title ? `${title} · ${label}：${dir === null ? '点击按降序排序' : dir === 'desc' ? '点击改为升序' : '点击恢复默认排序'}` : `${label}：${dir === null ? '点击按降序排序' : dir === 'desc' ? '点击改为升序' : '点击恢复默认排序'}`}
      aria-label={`按${label}排序，当前${dir === null ? '未启用' : dir === 'desc' ? '降序' : '升序'}`}
      onClick={() => onToggle(sortKey)}
    >
      {label}
      <SortGlyph state={dir} />
    </button>
  )
}

/**
 * 分析：按项目的调用统计，套用控制舱「项目进度」表的视觉（项目图标 + 行分隔 + 悬浮底色）。
 * 列：项目 | 领域组 | ‖ 分隔 ‖ | 动作组 | ‖ 分隔 ‖ | 汇总（调用/成功/失败/成功率/耗时）。
 * 分隔用 40px 空列：线画在列正中，两侧各 20px，内容列保持普通宽度不骑线。
 * 维度列取总量前 4 的项。
 */
export function CallRecordProjectStats({ stats, projects, onOpen }: Props) {
  /* 排序：null = 没启用（按调用次数降序的默认序）；toggle 循环 无 → 降 → 升 */
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir } | null>(null)
  const toggleSort = (key: SortKey) =>
    setSort((prev) => (prev?.key === key ? (prev.dir === 'desc' ? { key, dir: 'asc' } : null) : { key, dir: 'desc' }))

  const view = useMemo(() => {
    if (!stats) return null
    const byId = new Map(projects.map((project) => [project.id, project]))
    const topOf = (rows: Array<{ domain?: string; action?: string; total: number }>, field: 'domain' | 'action') => {
      const totals = new Map<string, number>()
      for (const row of rows) {
        const name = row[field]
        if (!name) continue
        totals.set(name, (totals.get(name) ?? 0) + row.total)
      }
      return [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name]) => name)
    }
    const domains = topOf(stats.byProjectDomain ?? [], 'domain')
    const actions = topOf(stats.byProjectAction ?? [], 'action')
    const countOf = (
      rows: Array<{ key: string; domain?: string; action?: string; total: number }>,
      projectKey: string,
      field: 'domain' | 'action',
      name: string,
    ) => rows.filter((row) => row.key === projectKey && row[field] === name).reduce((sum, row) => sum + row.total, 0)

    const rows = stats.byProject.map((row) => {
      const project = row.key ? byId.get(row.key) : undefined
      return {
        key: row.key || 'none',
        name: project?.name ?? (row.key ? '已删除的项目' : '无关联项目'),
        project,
        rate: percent(row.ok, row.total),
        avg: row.total > 0 ? row.durationMs / row.total : 0,
        totals: row,
        domainCounts: domains.map((name) => countOf(stats.byProjectDomain ?? [], row.key, 'domain', name)),
        actionCounts: actions.map((name) => countOf(stats.byProjectAction ?? [], row.key, 'action', name)),
      }
    })
    return { domains, actions, rows }
  }, [stats, projects])

  if (!view) return null
  const { domains, actions } = view

  /* 排序：默认按调用次数降序；点列头循环 降 → 升 → 恢复默认。
     维度列的 key 用「dim:<名称>」，汇总列用固定 key，行数据在 render 时取值比较 */
  const valueOf = (row: (typeof view.rows)[number], key: SortKey): number | string => {
    if (key.startsWith('dim:')) {
      const [field, name] = [key.slice(4).split(':')[0], key.slice(5 + key.slice(4).split(':')[0].length)]
      const list = field === 'domain' ? row.domainCounts : row.actionCounts
      const names = field === 'domain' ? domains : actions
      return list[names.indexOf(name)] ?? 0
    }
    switch (key) {
      case 'total': return row.totals.total
      case 'ok': return row.totals.ok
      case 'failed': return row.totals.failed
      case 'rate': return row.rate
      case 'avg': return row.avg
      case 'name': return row.name
      default: return 0
    }
  }
  const sortedRows = (() => {
    if (!sort) return [...view.rows].sort((a, b) => b.totals.total - a.totals.total)
    const factor = sort.dir === 'desc' ? -1 : 1
    return [...view.rows].sort((a, b) => {
      const va = valueOf(a, sort.key)
      const vb = valueOf(b, sort.key)
      if (typeof va === 'string' || typeof vb === 'string') return factor * String(va).localeCompare(String(vb))
      return factor * (va - vb)
    })
  })()
  const rows = sortedRows

  /* 列模板：项目 | 领域列… | [分隔] | 动作列… | [分隔] | 调用 成功 失败 成功率 耗时 */
  const columns: GroupedColumn[] = [
    {
      key: 'name', label: '项目', width: 'minmax(140px, 1.3fr)', align: 'left',
      head: <SortHead label="项目" sortKey="name" sort={sort} onToggle={toggleSort} />,
    },
    ...domains.map((name): GroupedColumn => ({
      key: `domain:${name}`, label: DOMAIN_LABELS[name] ?? name, width: '52px', align: 'center',
      head: <SortHead label={DOMAIN_LABELS[name] ?? name} sortKey={`dim:domain:${name}`} sort={sort} onToggle={toggleSort} title="领域" />,
    })),
    ...actions.map((name): GroupedColumn => ({
      key: `action:${name}`, label: ACTION_LABELS[name] ?? name, width: '52px', align: 'center',
      head: <SortHead label={ACTION_LABELS[name] ?? name} sortKey={`dim:action:${name}`} sort={sort} onToggle={toggleSort} title="动作" />,
    })),
    { key: 'total', label: '调用', width: '56px', align: 'center', head: <SortHead label="调用" sortKey="total" sort={sort} onToggle={toggleSort} /> },
    { key: 'ok', label: '成功', width: '52px', align: 'center', head: <SortHead label="成功" sortKey="ok" sort={sort} onToggle={toggleSort} /> },
    { key: 'failed', label: '失败', width: '52px', align: 'center', head: <SortHead label="失败" sortKey="failed" sort={sort} onToggle={toggleSort} /> },
    { key: 'rate', label: '成功率', width: '62px', align: 'center', head: <SortHead label="成功率" sortKey="rate" sort={sort} onToggle={toggleSort} /> },
    { key: 'avg', label: '平均耗时', width: '70px', align: 'center', head: <SortHead label="平均耗时" sortKey="avg" sort={sort} onToggle={toggleSort} /> },
  ]
  /* 分隔线：动作组之前、汇总组之前 */
  const separatorsBefore = [
    ...(actions.length > 0 ? [`action:${actions[0]}`] : []),
    'total',
  ]

  const tableRows: GroupedRow[] = rows.map((row) => {
    const project = row.key !== 'none' ? projects.find((item) => item.id === row.key) : undefined
    return {
      key: row.key,
      title: onOpen ? `查看 ${row.name} 的调用明细` : undefined,
      onClick: project && onOpen ? () => onOpen(project) : undefined,
      cells: {
        name: (
          <span className="hname">
            <span className="h-icon">
              {row.project && isProjectIconUrl(row.project.icon)
                ? <img src={row.project.icon} alt="" />
                : ((row.project?.icon?.trim() || row.name.slice(0, 1)) || '项')}
            </span>
            <span className="h-name">{row.name}</span>
          </span>
        ),
        ...Object.fromEntries(domains.map((name, index) => [`domain:${name}`, row.domainCounts[index] || '—'])),
        ...Object.fromEntries(actions.map((name, index) => [`action:${name}`, row.actionCounts[index] || '—'])),
        total: row.totals.total,
        ok: row.totals.ok,
        failed: row.totals.failed || '—',
        rate: row.totals.total > 0 ? `${row.rate}%` : '—',
        avg: row.totals.total > 0 ? formatDuration(row.avg) : '—',
      },
      cellClass: {
        ...Object.fromEntries(domains.map((name, index) => [`domain:${name}`, row.domainCounts[index] === 0 ? 'is-zero' : ''])),
        ...Object.fromEntries(actions.map((name, index) => [`action:${name}`, row.actionCounts[index] === 0 ? 'is-zero' : ''])),
        total: 'strong',
        failed: row.totals.failed > 0 ? 'is-warn' : 'is-zero',
        rate: row.rate < 90 && row.totals.total > 0 ? 'is-warn' : '',
      },
    }
  })

  return (
    <GroupedStatsTable
      columns={columns}
      separatorsBefore={separatorsBefore}
      rows={tableRows}
      ariaLabel="按项目的调用统计"
      className="calls-project-card"
      emptyText="当前筛选条件下没有调用记录"
    />
  )
}
