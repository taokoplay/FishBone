import { useMemo } from 'react'
import type { CallStats } from '../../shared/activity'
import { isProjectIconUrl, type Project } from '../../shared/models'
import { ACTION_LABELS, DOMAIN_LABELS } from './CallRecordStats.labels'

interface Props {
  stats: CallStats | null
  projects: Project[]
}

const formatDuration = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`)
const percent = (ok: number, total: number) => (total > 0 ? Math.round((ok / total) * 1000) / 10 : 0)

/**
 * 分析：按项目的调用统计，套用控制舱「项目进度」表的视觉（项目图标 + 行分隔 + 悬浮底色）。
 * 列：项目 | 领域组 | ‖ 分隔 ‖ | 动作组 | ‖ 分隔 ‖ | 汇总（调用/成功/失败/成功率/耗时）。
 * 分隔用 40px 空列：线画在列正中，两侧各 20px，内容列保持普通宽度不骑线。
 * 维度列取总量前 4 的项。
 */
export function CallRecordProjectStats({ stats, projects }: Props) {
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
  const { domains, actions, rows } = view

  /* 列模板：项目 | 领域列… | [分隔 40px] | 动作列… | [分隔 40px] | 调用 成功 失败 成功率 耗时
     数字列统一 52px，分隔列 40px 专画竖线 */
  /* 总宽控制在 1084px（卡片可用宽）内：52px 数字列 + 36px 分隔列（线居中，两侧各 18px） */
  const columns = [
    'minmax(140px, 1.3fr)',
    ...domains.map(() => '52px'),
    '36px',
    ...actions.map(() => '52px'),
    '36px',
    '56px', '52px', '52px', '62px', '70px',
  ].join(' ')

  return (
    <section className="cockpit-card calls-project-card">
      <div className="cockpit-hrow head calls-project-grid" style={{ gridTemplateColumns: columns }}>
        <span>项目</span>
        {domains.map((name) => <span className="num center" key={`d-${name}`} title="领域">{DOMAIN_LABELS[name] ?? name}</span>)}
        <span className="col-sep" aria-hidden="true" />
        {actions.map((name) => <span className="num center" key={`a-${name}`} title="动作">{ACTION_LABELS[name] ?? name}</span>)}
        <span className="col-sep" aria-hidden="true" />
        <span className="num center">调用</span>
        <span className="num center">成功</span>
        <span className="num center">失败</span>
        <span className="num center">成功率</span>
        <span className="num center">平均耗时</span>
      </div>
      {rows.length === 0 ? (
        <div className="cockpit-empty-row" role="status">当前筛选条件下没有调用记录</div>
      ) : rows.map((row) => (
        <div className="cockpit-hrow calls-project-grid" key={row.key} style={{ gridTemplateColumns: columns }}>
          <span className="hname">
            <span className="h-icon">
              {row.project && isProjectIconUrl(row.project.icon)
                ? <img src={row.project.icon} alt="" />
                : ((row.project?.icon?.trim() || row.name.slice(0, 1)) || '项')}
            </span>
            <span className="h-name">{row.name}</span>
          </span>
          {row.domainCounts.map((count, index) => (
            <span className={`num center${count === 0 ? ' is-zero' : ''}`} key={`d-${domains[index]}`}>{count || '—'}</span>
          ))}
          <span className="col-sep" aria-hidden="true" />
          {row.actionCounts.map((count, index) => (
            <span className={`num center${count === 0 ? ' is-zero' : ''}`} key={`a-${actions[index]}`}>{count || '—'}</span>
          ))}
          <span className="col-sep" aria-hidden="true" />
          <span className="num center strong">{row.totals.total}</span>
          <span className="num center">{row.totals.ok}</span>
          <span className={`num center${row.totals.failed > 0 ? ' is-warn' : ''}`}>{row.totals.failed || '—'}</span>
          <span className={`num center${row.rate < 90 ? ' is-warn' : ''}`}>{row.totals.total > 0 ? `${row.rate}%` : '—'}</span>
          <span className="num center">{row.totals.total > 0 ? formatDuration(row.avg) : '—'}</span>
        </div>
      ))}
    </section>
  )
}
