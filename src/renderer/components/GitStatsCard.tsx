import { useEffect, useState } from 'react'
import type { ProjectRepo } from '../../shared/models'
import { HomeTrendChart, type TrendDay, type TrendSeriesDef } from './HomeTrendChart'

interface DayStats { day: string; commits: number; additions: number; deletions: number }
interface RepoSummary {
  path: string
  name: string
  branch: string | null
  today: { commits: number; additions: number; deletions: number }
  commits30d: number
  lastCommitAt: number | null
  uncommitted: { additions: number; deletions: number; files: number }
}
interface MultiStats {
  today: { commits: number; additions: number; deletions: number }
  days: DayStats[]
  commits30d: number
  uncommitted: { additions: number; deletions: number; files: number }
  lastCommitAt: number | null
  repos: RepoSummary[]
  errors: Array<{ path: string; error: string }>
}

interface Props {
  /** 项目绑定的仓库列表；空 = 未绑定 */
  repos: ProjectRepo[]
  /** 未绑定时点「去绑定」：打开编辑弹窗的开发配置 tab */
  onBind: () => void
}

const fmtLines = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))

/** 相对时间：最近提交的「x 分钟前」 */
function relativeTime(ts: number | null): string {
  if (!ts) return '—'
  const diff = Date.now() - ts
  if (diff < 3600000) return `${Math.max(1, Math.floor(diff / 60000))} 分钟前`
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`
  return `${Math.floor(diff / 86400000)} 天前`
}

const DAY_LABEL = ['日', '一', '二', '三', '四', '五', '六']
/* 代码曲线的三维度：提交次数量纲小走左轴，新增/删除行数走右轴 */
const CODE_SERIES: readonly TrendSeriesDef[] = [
  { key: 'commits', label: '提交', unit: '次' },
  { key: 'additions', label: '新增', unit: '行', axis: 'right' },
  { key: 'deletions', label: '删除', unit: '行', axis: 'right' },
]

/** 把 git 日统计转成 HomeTrendChart 需要的行：label 月/日、weekday 周几 */
function toTrendDays(days: DayStats[]): TrendDay[] {
  return days.map((d) => {
    const date = new Date(`${d.day}T00:00:00`)
    return {
      key: d.day,
      label: d.day.slice(5).replace('-', '/'),
      weekday: `周${DAY_LABEL[date.getDay()]}`,
      commits: d.commits,
      additions: d.additions,
      deletions: d.deletions,
    }
  })
}

/**
 * 项目概况「代码」页签：布局与「数据」模块同构——
 * KPI 行（今日提交/新增/删除、近 30 天、仓库数）→ 主工作面（7 天代码趋势 | 各仓库表 + 未提交改动）
 * → 页尾统计说明。未绑定时收起为一行引导；仓库失效时给出重新绑定入口。
 */
export function CodeStatsPage({ repos, onBind }: Props) {
  const [stats, setStats] = useState<MultiStats | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(repos.length > 0)
  /* 曲线图例开关：默认三维度全显示；「至少留一条」由图例自身禁用最后一条保证 */
  const [hiddenSeries, setHiddenSeries] = useState<readonly string[]>([])
  const toggleSeries = (key: string) => setHiddenSeries((prev) => (
    prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
  ))
  /* repoPaths 拼成 key：列表变了才重拉，避免每次渲染重算 */
  const repoKey = repos.map((repo) => repo.path).join('\n')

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

  /* 未绑定：一行引导，不占页面空间 */
  if (repos.length === 0) {
    return (
      <section className="dash-panel dash-code-empty">
        <div className="dash-git-bind">
          <span>绑定本地 Git 仓库后，这里显示今日提交与代码量；支持一个项目多个仓库。</span>
          <button type="button" className="btn-soft" onClick={onBind}>去绑定</button>
        </div>
      </section>
    )
  }

  if (loading) {
    return <p className="dash-git-hint">正在统计代码…</p>
  }

  if (error || !stats) {
    return (
      <section className="dash-panel">
        <div className="dash-git-bind">
          <span className="dash-git-error">{error || '仓库不可用'}</span>
          <button type="button" className="btn-soft" onClick={onBind}>重新绑定</button>
        </div>
      </section>
    )
  }

  const hasUncommitted = stats.uncommitted.files > 0
  const uncommittedRepos = stats.repos.filter((repo) => repo.uncommitted.files > 0)
  /* KPI 的 7 天迷你柱：只有提交量适合做火花线 */
  const spark = stats.days.map((d) => d.commits)

  return (
    <>
      {/* KPI 行：与数据页同款大数字卡；纯展示因此不带点击 */}
      <section className="dash-kpis">
        {[
          { key: 'commit', label: '今日提交', num: String(stats.today.commits), unit: '次', sub: `近 7 天 ${stats.days.reduce((sum, d) => sum + d.commits, 0)} 次`, spark },
          { key: 'add', label: '今日新增', num: `+${fmtLines(stats.today.additions)}`, unit: '行', sub: `${uncommittedRepos.length ? `${uncommittedRepos.length} 个仓库有未提交` : '工作区干净'}`, spark: null },
          { key: 'del', label: '今日删除', num: `−${fmtLines(stats.today.deletions)}`, unit: '行', sub: '按行统计，不含二进制', spark: null },
          { key: '30d', label: '近 30 天提交', num: String(stats.commits30d), unit: '次', sub: `平均 ${(stats.commits30d / 30).toFixed(1)} 次/天`, spark: null },
          { key: 'repo', label: '仓库', num: String(stats.repos.length), unit: '个', sub: stats.errors.length ? `${stats.errors.length} 个不可用` : '全部可用', spark: null },
        ].map((kpi) => (
          <div className={`dash-kpi dash-kpi--${kpi.key} is-static`} key={kpi.key}>
            <span className="dash-kpi-label">{kpi.label}</span>
            <strong className={`dash-kpi-num${kpi.key === 'add' ? ' is-add' : kpi.key === 'del' ? ' is-del' : ''}`}>
              {kpi.num}<em className="dash-kpi-unit">{kpi.unit}</em>
            </strong>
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

      {/* 主工作面：7 天提交曲线（与数据页趋势图同款）| 各仓库 */}
      <section className="dash-main dash-code-main">
        <div className="dash-panel">
          <div className="dash-panel-head">
            <span className="dash-panel-title">
              近 7 天代码趋势
              <em className="dash-panel-note">左轴提交 · 右轴行数</em>
            </span>
            <span className="dash-panel-tools dash-git-meta">最近提交 {relativeTime(stats.lastCommitAt)}</span>
          </div>
          <HomeTrendChart
            days={toTrendDays(stats.days)}
            series={CODE_SERIES}
            noun="代码活动"
            rangeLabel="最近 7 天"
            emptyHint="近 7 天没有提交，提交后这里会画出曲线"
            hiddenKeys={hiddenSeries}
            onToggleKey={toggleSeries}
          />
        </div>

        <div className="dash-code-side">
          <div className="dash-panel dash-code-repos">
          <div className="dash-panel-head">
            <span className="dash-panel-title">各仓库</span>
            <button type="button" className="dash-panel-link" onClick={onBind}>管理仓库</button>
          </div>
          {/* 表格化：表头列名 + 每仓一行，数字列右对齐便于扫读 */}
          <div className="dash-code-table is-repos" role="table" aria-label="各仓库今日与累计代码统计">
            <div className="dash-code-tr is-head" role="row">
              <span role="columnheader">仓库</span>
              <span role="columnheader">今日</span>
              <span role="columnheader">增删</span>
              <span role="columnheader">30 天</span>
              <span role="columnheader">未提交</span>
              <span role="columnheader">最近</span>
            </div>
            {stats.repos.map((repo) => (
              <div className="dash-code-tr" key={repo.path} role="row" title={repo.path}>
                <span className="dash-code-cell-name" role="cell">
                  <b>{repo.name}</b>
                  {repo.branch && <em>{repo.branch}</em>}
                </span>
                <span className="dash-code-num" role="cell">{repo.today.commits}<em>次</em></span>
                <span className="dash-code-lines" role="cell">
                  <b>+{fmtLines(repo.today.additions)}</b><span>/</span><b className="del">−{fmtLines(repo.today.deletions)}</b>
                </span>
                <span className="dash-code-num" role="cell">{repo.commits30d}<em>次</em></span>
                <span className={`dash-code-num${repo.uncommitted.files > 0 ? ' is-dirty' : ''}`} role="cell">
                  {repo.uncommitted.files > 0 ? repo.uncommitted.files : '—'}
                </span>
                <span className="dash-code-num is-muted" role="cell">{relativeTime(repo.lastCommitAt)}</span>
              </div>
            ))}
            {stats.errors.map((item) => (
              <div className="dash-code-tr is-error" key={item.path} role="row" title={item.path}>
                <span className="dash-code-cell-name" role="cell"><b>{item.path.split('/').pop() || item.path}</b><em>不可用</em></span>
                <span className="dash-code-err" role="cell">{item.error}</span>
              </div>
            ))}
          </div>
        </div>

          {/* 未提交改动贴着各仓库表放在同一列：两者都是按仓拆的明细 */}
          <div className="dash-panel dash-code-dirty">
            <div className="dash-panel-head">
              <span className="dash-panel-title">未提交改动</span>
              {hasUncommitted && (
                <span className="dash-panel-tools dash-code-dirty-sum">
                  <b className="is-add">+{fmtLines(stats.uncommitted.additions)}</b>
                  <b className="is-del">−{fmtLines(stats.uncommitted.deletions)}</b>
                </span>
              )}
            </div>
            {hasUncommitted ? (
              <div className="dash-code-table is-dirty" role="table" aria-label="未提交改动按仓库拆分">
                <div className="dash-code-tr is-head" role="row">
                  <span role="columnheader">仓库</span>
                  <span role="columnheader">文件</span>
                  <span role="columnheader">新增</span>
                  <span role="columnheader">删除</span>
                </div>
                {uncommittedRepos.map((repo) => (
                  <div className="dash-code-tr" key={repo.path} role="row" title={repo.path}>
                    <span className="dash-code-cell-name" role="cell"><b>{repo.name}</b></span>
                    <span className="dash-code-num" role="cell">{repo.uncommitted.files}</span>
                    <span className="dash-code-num is-add" role="cell">+{fmtLines(repo.uncommitted.additions)}</span>
                    <span className="dash-code-num is-del" role="cell">−{fmtLines(repo.uncommitted.deletions)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="dash-git-hint">工作区干净，没有未提交的改动。</p>
            )}
          </div>
        </div>
      </section>

      {/* 统计说明：口径说明放页尾整宽一行，两列排开后不占高度 */}
      <section className="dash-panel dash-code-notes-panel">
        <div className="dash-panel-head"><span className="dash-panel-title">统计说明</span></div>
        <ul className="dash-code-notes">
          <li>按本机时区划分自然日，只统计近 30 天内的非合并提交。</li>
          <li>增删行取自 git numstat，二进制文件不计入。</li>
          <li>仓库路径只存在于本机，不随项目文件夹同步。</li>
          <li>一个项目可绑定多个仓库，上方数字为全部仓库汇总。</li>
        </ul>
      </section>
    </>
  )
}
