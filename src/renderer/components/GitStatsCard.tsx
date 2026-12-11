import { useEffect, useState } from 'react'
import type { ProjectRepo } from '../../shared/models'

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
const dayLabel = (day: string) => {
  const date = new Date(`${day}T00:00:00`)
  return `${day.slice(5)} 周${DAY_LABEL[date.getDay()]}`
}

/**
 * 项目概况「代码」页签：布局与「数据」模块同构——
 * KPI 行（今日提交/新增/删除、近 30 天、仓库数）→ 主工作面（7 天提交图 | 分仓列表）→ 侧栏（未提交改动 | 仓库健康）。
 * 未绑定时收起为一行引导；仓库失效时给出重新绑定入口。
 */
export function CodeStatsPage({ repos, onBind }: Props) {
  const [stats, setStats] = useState<MultiStats | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(repos.length > 0)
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

  const maxCommits = Math.max(1, ...stats.days.map((d) => d.commits))
  const hasUncommitted = stats.uncommitted.files > 0
  const uncommittedRepos = stats.repos.filter((repo) => repo.uncommitted.files > 0)
  /* KPI 的 7 天迷你柱：只有提交量适合做火花线 */
  const spark = stats.days.map((d) => d.commits)

  return (
    <>
      {/* KPI 行：与数据页同款大数字卡；纯展示因此不带点击 */}
      <section className="dash-kpis">
        {[
          { key: 'commit', label: '今日提交', num: String(stats.today.commits), sub: `近 7 天 ${stats.days.reduce((sum, d) => sum + d.commits, 0)} 次`, spark },
          { key: 'add', label: '今日新增', num: `+${fmtLines(stats.today.additions)}`, sub: `${uncommittedRepos.length ? `${uncommittedRepos.length} 个仓库有未提交` : '工作区干净'}`, spark: null },
          { key: 'del', label: '今日删除', num: `−${fmtLines(stats.today.deletions)}`, sub: '按行统计，不含二进制', spark: null },
          { key: '30d', label: '近 30 天提交', num: String(stats.commits30d), sub: `平均 ${(stats.commits30d / 30).toFixed(1)} 次/天`, spark: null },
          { key: 'repo', label: '仓库', num: String(stats.repos.length), sub: stats.errors.length ? `${stats.errors.length} 个不可用` : '全部可用', spark: null },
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

      {/* 主工作面：7 天提交图 | 分仓列表 */}
      <section className="dash-main dash-code-main">
        <div className="dash-panel">
          <div className="dash-panel-head">
            <span className="dash-panel-title">近 7 天提交</span>
            <span className="dash-panel-tools dash-git-meta">最近提交 {relativeTime(stats.lastCommitAt)}</span>
          </div>
          <div className="dash-git-chart is-large" role="img" aria-label="近 7 天每日提交数">
            {stats.days.map((d, idx) => (
              <div
                className="dash-git-col"
                key={d.day}
                title={`${dayLabel(d.day)}：${d.commits} 次提交，+${d.additions} / −${d.deletions} 行`}
              >
                <em className="dash-git-col-num">{d.commits > 0 ? d.commits : ''}</em>
                <i style={{ height: `${Math.max(d.commits > 0 ? 12 : 3, (d.commits / maxCommits) * 100)}%`, opacity: idx === stats.days.length - 1 ? 1 : 0.72 }} />
                <span>{dayLabel(d.day)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="dash-panel dash-code-repos">
          <div className="dash-panel-head">
            <span className="dash-panel-title">各仓库</span>
            <button type="button" className="dash-panel-link" onClick={onBind}>管理仓库</button>
          </div>
          {stats.repos.map((repo) => (
            <div className="dash-code-repo" key={repo.path} title={repo.path}>
              <span className="dash-code-repo-name">{repo.name}</span>
              {repo.branch && <em className="dash-code-repo-branch">{repo.branch}</em>}
              <span className="dash-code-repo-nums">
                今日 {repo.today.commits} 次 · <b>+{fmtLines(repo.today.additions)}</b> / <b className="del">−{fmtLines(repo.today.deletions)}</b>
              </span>
              <span className="dash-code-repo-meta">
                30 天 {repo.commits30d} 次
                {repo.uncommitted.files > 0 && <span className="dash-code-repo-dirty"> · {repo.uncommitted.files} 个未提交</span>}
              </span>
            </div>
          ))}
          {stats.errors.map((item) => (
            <div className="dash-code-repo is-error" key={item.path} title={item.path}>
              <span className="dash-code-repo-name">{item.path.split('/').pop() || item.path}</span>
              <span className="dash-code-repo-meta">{item.error}</span>
            </div>
          ))}
        </div>
      </section>

      {/* 侧栏：未提交改动 | 说明与入口 */}
      <section className="dash-side">
        <div className="dash-panel dash-side-panel">
          <div className="dash-panel-head"><span className="dash-panel-title">未提交改动</span></div>
          {hasUncommitted ? (
            <div className="dash-code-uncommitted">
              <div className="dash-code-uncommitted-nums">
                <strong>{stats.uncommitted.files}</strong><span>个文件</span>
                <strong className="is-add">+{fmtLines(stats.uncommitted.additions)}</strong>
                <strong className="is-del">−{fmtLines(stats.uncommitted.deletions)}</strong>
              </div>
              {uncommittedRepos.length > 0 && (
                <div className="dash-code-uncommitted-repos">
                  {uncommittedRepos.map((repo) => (
                    <span key={repo.path}>{repo.name} {repo.uncommitted.files} 个</span>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="dash-git-hint">工作区干净，没有未提交的改动。</p>
          )}
        </div>

        <div className="dash-panel dash-side-panel">
          <div className="dash-panel-head"><span className="dash-panel-title">统计说明</span></div>
          <ul className="dash-code-notes">
            <li>按本机时区划分自然日，只统计近 30 天内的非合并提交。</li>
            <li>增删行取自 git numstat，二进制文件不计入。</li>
            <li>仓库路径只存在于本机，不随项目文件夹同步。</li>
            <li>一个项目可绑定多个仓库，上方数字为全部仓库汇总。</li>
          </ul>
        </div>
      </section>
    </>
  )
}
