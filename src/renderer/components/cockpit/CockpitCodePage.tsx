import { useEffect, useMemo, useState } from 'react'
import type { Project } from '../../../shared/models'
import { HomeTrendChart, type TrendDay } from '../HomeTrendChart'
import { GroupedStatsTable, type GroupedColumn, type GroupedRow } from '../common/GroupedStatsTable'

interface RepoSummary {
  path: string
  name: string
  branch: string | null
  ahead: number | null
  behind: number | null
  today: { commits: number; additions: number; deletions: number }
  commits30d: number
  lastCommitAt: number | null
  uncommitted: { additions: number; deletions: number; files: number }
}
interface MultiStats {
  today: { commits: number; additions: number; deletions: number }
  days: Array<{ day: string; commits: number; additions: number; deletions: number }>
  commits30d: number
  uncommitted: { additions: number; deletions: number; files: number }
  lastCommitAt: number | null
  repos: RepoSummary[]
  errors: Array<{ path: string; error: string }>
}
interface HistoryPoint {
  key: string
  label: string
  weekday?: string
  commits: number
  additions: number
  deletions: number
}

interface Props {
  /** 全部项目：收集它们绑定的仓库做跨项目汇总 */
  projects: Project[]
}

const fmtLines = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))

function relativeTime(ts: number | null): string {
  if (!ts) return '—'
  const diff = Date.now() - ts
  if (diff < 3600000) return `${Math.max(1, Math.floor(diff / 60000))} 分钟前`
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`
  return `${Math.floor(diff / 86400000)} 天前`
}

const DAY_LABEL = ['日', '一', '二', '三', '四', '五', '六']
const CODE_SERIES = [
  { key: 'commits', label: '提交', unit: '次' },
  { key: 'additions', label: '新增', unit: '行', axis: 'right' },
  { key: 'deletions', label: '删除', unit: '行', axis: 'right' },
] as const

const TREND_RANGES = [
  { days: 1, label: '1 天' },
  { days: 7, label: '7 天' },
  { days: 30, label: '30 天' },
] as const
type TrendDays = (typeof TREND_RANGES)[number]['days']

/** repoPath → 所属项目名（表格里显示「项目 / 仓库」两行） */
function projectOfRepos(projects: Project[]): Map<string, Project> {
  const map = new Map<string, Project>()
  for (const project of projects) for (const repo of project.gitRepos ?? []) map.set(repo.path, project)
  return map
}

/**
 * 首页「代码」视图：跨项目汇总全部绑定仓库的代码统计。
 * KPI 行（今日提交/新增/删除、近 30 天、仓库数）→ 代码趋势（1/7/30 天，
 * 1 天 = 小时点）→ 仓库明细表（项目 × 仓库，全列可排序）。
 * 没有任何项目绑定仓库时收起为一行引导。
 */
export function CockpitCodePage({ projects }: Props) {
  const [stats, setStats] = useState<MultiStats | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [hiddenSeries, setHiddenSeries] = useState<readonly string[]>([])
  const [trendDays, setTrendDays] = useState<TrendDays>(7)
  const [historyPoints, setHistoryPoints] = useState<HistoryPoint[] | null>(null)

  /* 全部项目仓库去重：同一路径被两个项目绑定只算一次 */
  const repoPaths = useMemo(() => {
    const set: string[] = []
    for (const project of projects) for (const repo of project.gitRepos ?? []) {
      if (!set.includes(repo.path)) set.push(repo.path)
    }
    return set
  }, [projects])
  const repoKey = repoPaths.join('\n')
  const projectByRepo = useMemo(() => projectOfRepos(projects), [projects])

  useEffect(() => {
    const paths = repoKey ? repoKey.split('\n') : []
    if (paths.length === 0) { setStats(null); setLoading(false); return }
    let alive = true
    setLoading(true)
    window.desktopApi?.git.stats(paths)
      .then((result) => {
        if (!alive) return
        if (result?.ok && result.stats) { setStats(result.stats); setError('') }
        else { setStats(null); setError(result?.error ?? '读取失败') }
      })
      .catch(() => { if (alive) { setStats(null); setError('读取失败') } })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [repoKey])

  /* 1/30 天走快照 history（回退 git log）；7 天直接用实时 stats.days */
  useEffect(() => {
    const paths = repoKey ? repoKey.split('\n') : []
    if (paths.length === 0 || trendDays === 7) { setHistoryPoints(null); return }
    let alive = true
    window.desktopApi?.git.history(paths, trendDays)
      .then((result) => { if (alive) setHistoryPoints(result?.ok ? result.points : null) })
      .catch(() => { if (alive) setHistoryPoints(null) })
    return () => { alive = false }
  }, [repoKey, trendDays])

  const toggleSeries = (key: string) => setHiddenSeries((prev) => {
    const next = prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    return next.length >= CODE_SERIES.length ? prev : next
  })

  /* 未绑定任何仓库：一行引导 */
  if (repoPaths.length === 0) {
    return (
      <section className="dash-panel dash-code-empty">
        <div className="dash-git-bind">
          <span>在项目「编辑项目 → 开发配置」里绑定本地 Git 仓库后，这里汇总所有项目的提交与代码量。</span>
        </div>
      </section>
    )
  }

  if (loading && !stats) return <p className="dash-git-hint">正在汇总各项目代码…</p>

  if (error || !stats) {
    return (
      <section className="dash-panel">
        <div className="dash-git-bind">
          <span className="dash-git-error">{error || '仓库不可用'}</span>
          <span>到各项目的「编辑项目 → 开发配置」检查仓库路径。</span>
        </div>
      </section>
    )
  }

  const uncommittedRepos = stats.repos.filter((repo) => repo.uncommitted.files > 0)
  const spark = stats.days.map((d) => d.commits)
  const boundProjects = new Set(repoPaths.map((p) => projectByRepo.get(p)?.id).filter(Boolean)).size

  const trendChartData: TrendDay[] = trendDays === 7
    ? stats.days.map((d) => {
        const date = new Date(`${d.day}T00:00:00`)
        return {
          key: d.day, label: d.day.slice(5).replace('-', '/'), weekday: `周${DAY_LABEL[date.getDay()]}`,
          commits: d.commits, additions: d.additions, deletions: d.deletions,
        }
      })
    : (historyPoints ?? []).map((p) => ({
        key: p.key, label: p.label, weekday: p.weekday ?? '',
        commits: p.commits, additions: p.additions, deletions: p.deletions,
      }))

  /* 仓库明细表：项目 × 仓库 |（分隔）| 已提交组 |（分隔）| 未提交组 |（分隔）| 最近提交 */
  const columns: GroupedColumn[] = [
    { key: 'name', label: '项目 / 仓库', width: 'minmax(170px, 1.4fr)', align: 'left', sortable: true },
    { key: 'todayCommits', label: '今日提交（次）', width: 'minmax(84px, 0.9fr)', sortable: true },
    { key: 'todayAdd', label: '今日新增（行）', width: 'minmax(88px, 1fr)', sortable: true },
    { key: 'todayDel', label: '今日删除（行）', width: 'minmax(88px, 1fr)', sortable: true },
    { key: 'commits30d', label: '30 天提交（次）', width: 'minmax(88px, 0.9fr)', sortable: true },
    { key: 'dirtyFiles', label: '未提交文件（个）', width: 'minmax(92px, 0.9fr)', sortable: true },
    { key: 'dirtyAdd', label: '其中新增（行）', width: 'minmax(92px, 0.9fr)', sortable: true },
    { key: 'dirtyDel', label: '其中删除（行）', width: 'minmax(92px, 0.9fr)', sortable: true },
    { key: 'last', label: '最近提交', width: 'minmax(96px, 1fr)', sortable: true },
  ]
  const separatorsBefore = ['todayCommits', 'dirtyFiles', 'last']

  const rows: GroupedRow[] = [
    ...stats.repos.map((repo) => {
      const dirty = repo.uncommitted.files > 0
      const project = projectByRepo.get(repo.path)
      return {
        key: repo.path,
        title: repo.path,
        sortValues: {
          name: `${project?.name ?? ''}/${repo.name}`,
          todayCommits: repo.today.commits,
          todayAdd: repo.today.additions,
          todayDel: repo.today.deletions,
          commits30d: repo.commits30d,
          dirtyFiles: repo.uncommitted.files,
          dirtyAdd: repo.uncommitted.additions,
          dirtyDel: repo.uncommitted.deletions,
          last: repo.lastCommitAt ?? 0,
        },
        cells: {
          name: (
            <span className="dash-code-cell-name">
              <b>{repo.name}</b>
              <span className="dash-code-branch">
                <em>{project?.name ? `${project.name} · ` : ''}{repo.branch ?? '—'}</em>
                {repo.ahead != null && repo.ahead > 0 && <i className="up" title={`本地领先上游 ${repo.ahead} 个提交未推送`}>↑{repo.ahead}</i>}
                {repo.behind != null && repo.behind > 0 && <i className="down" title={`上游有 ${repo.behind} 个提交未拉取`}>↓{repo.behind}</i>}
              </span>
            </span>
          ),
          todayCommits: repo.today.commits,
          todayAdd: `+${fmtLines(repo.today.additions)}`,
          todayDel: `−${fmtLines(repo.today.deletions)}`,
          commits30d: repo.commits30d,
          dirtyFiles: dirty ? repo.uncommitted.files : '—',
          dirtyAdd: dirty ? `+${fmtLines(repo.uncommitted.additions)}` : '—',
          dirtyDel: dirty ? `−${fmtLines(repo.uncommitted.deletions)}` : '—',
          last: relativeTime(repo.lastCommitAt),
        },
        cellClass: {
          todayAdd: 'is-add',
          todayDel: 'is-del',
          dirtyFiles: dirty ? 'is-warn strong' : 'is-zero',
          dirtyAdd: dirty ? 'is-add' : 'is-zero',
          dirtyDel: dirty ? 'is-del' : 'is-zero',
          last: 'is-zero',
        },
      }
    }),
    ...stats.errors.map((item) => ({
      key: `error-${item.path}`,
      title: item.path,
      className: 'is-error',
      sortValues: { name: item.path },
      cells: {
        name: (
          <span className="dash-code-cell-name">
            <b>{item.path.split('/').pop() || item.path}</b>
            <em className="dash-code-branch-err">不可用 · {item.error}</em>
          </span>
        ),
      },
    })),
  ]

  return (
    <>
      {/* KPI 行：跨项目汇总 */}
      <section className="dash-kpis">
        {[
          { key: 'commit', label: '今日提交（次）', num: String(stats.today.commits), sub: `近 7 天 ${stats.days.reduce((sum, d) => sum + d.commits, 0)} 次`, spark },
          { key: 'add', label: '今日新增（行）', num: `+${fmtLines(stats.today.additions)}`, sub: `${uncommittedRepos.length ? `${uncommittedRepos.length} 个仓库有未提交` : '工作区干净'}`, spark: null },
          { key: 'del', label: '今日删除（行）', num: `−${fmtLines(stats.today.deletions)}`, sub: '按行统计，不含二进制', spark: null },
          { key: '30d', label: '近 30 天提交（次）', num: String(stats.commits30d), sub: `平均 ${(stats.commits30d / 30).toFixed(1)} 次/天`, spark: null },
          { key: 'repo', label: '仓库（个）', num: String(stats.repos.length), sub: `${boundProjects} 个项目${stats.errors.length ? ` · ${stats.errors.length} 个不可用` : ' · 全部可用'}`, spark: null },
        ].map((kpi) => (
          <div className={`dash-kpi dash-kpi--${kpi.key} is-static`} key={kpi.key}>
            <span className="dash-kpi-label">{kpi.label}</span>
            <strong className={`dash-kpi-num${kpi.key === 'add' ? ' is-add' : kpi.key === 'del' ? ' is-del' : ''}`}>{kpi.num}</strong>
            <em className="dash-kpi-sub">{kpi.sub}</em>
            {kpi.spark && kpi.spark.some((v) => v > 0) && (
              <div className="dash-spark">
                {kpi.spark.map((v, idx) => (
                  <i key={idx} style={{ height: `${Math.max(8, (v / Math.max(1, ...kpi.spark!)) * 100)}%` }} />
                ))}
              </div>
            )}
          </div>
        ))}
      </section>

      {/* 代码趋势：时间窗 1 天（小时点）/ 7 天 / 30 天 */}
      <section className="dash-main dash-code-main">
        <div className="dash-panel dash-panel--wide">
          <div className="dash-panel-head">
            <span className="dash-panel-title">代码趋势</span>
            <span className="dash-panel-tools dash-trend-tools">
              <span className="dash-range" role="group" aria-label="趋势时间窗">
                {TREND_RANGES.map((item) => (
                  <button
                    type="button"
                    key={item.days}
                    className={trendDays === item.days ? 'active' : ''}
                    aria-pressed={trendDays === item.days}
                    onClick={() => setTrendDays(item.days)}
                  >{item.label}</button>
                ))}
              </span>
              <em className="dash-git-meta">最近提交 {relativeTime(stats.lastCommitAt)}</em>
            </span>
          </div>
          <HomeTrendChart
            days={trendChartData}
            series={CODE_SERIES}
            noun="代码活动"
            rangeLabel={trendDays === 1 ? '最近 24 小时' : `最近 ${trendDays} 天`}
            emptyHint="这个时间窗内没有提交，提交后这里会画出曲线"
            hiddenKeys={hiddenSeries}
            onToggleKey={toggleSeries}
          />
        </div>
      </section>

      {/* 仓库明细：项目 × 仓库，全列可排序 */}
      <GroupedStatsTable
        columns={columns}
        separatorsBefore={separatorsBefore}
        rows={rows}
        ariaLabel="各项目仓库的提交与未提交统计"
        className="dash-code-repos"
        emptyText="没有可统计的仓库"
        defaultSort={{ key: 'commits30d', dir: 'desc' }}
      />
    </>
  )
}
