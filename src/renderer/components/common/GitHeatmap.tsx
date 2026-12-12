import { useEffect, useMemo, useState } from 'react'

interface HeatmapPoint {
  day: string
  commits: number
  additions: number
  deletions: number
}

interface Props {
  /** 项目绑定的仓库路径（去重） */
  repoPaths: string[]
}

const DAY_LABEL = ['日', '一', '二', '三', '四', '五', '六']
const MONTH_LABEL = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']

/** 色阶阈值（按当日提交数的四分位计算） */
function levelOf(commits: number, thresholds: [number, number, number]): 0 | 1 | 2 | 3 | 4 {
  if (commits === 0) return 0
  if (commits <= thresholds[0]) return 1
  if (commits <= thresholds[1]) return 2
  if (commits <= thresholds[2]) return 3
  return 4
}

/**
 * GitHub 风贡献热力图：列=周（一列七天，周一在顶），行=周几，
 * 格子色阶按当日提交数分 5 档；月份标签锚定每月首日所在周列；
 * hover 出卡片（日期/提交数/增删行）。数据走 git:heatmap（快照优先回退 git）。
 */
export function GitHeatmap({ repoPaths }: Props) {
  const [total, setTotal] = useState(0)
  const [daily, setDaily] = useState<HeatmapPoint[]>([])
  const [source, setSource] = useState<'snapshot' | 'git'>('snapshot')
  const [range, setRange] = useState<90 | 365>(365)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [hover, setHover] = useState<{ point: HeatmapPoint; x: number; y: number } | null>(null)
  const repoKey = repoPaths.join('\n')

  useEffect(() => {
    const paths = repoKey ? repoKey.split('\n') : []
    if (paths.length === 0) { setDaily([]); setLoading(false); return }
    let alive = true
    setLoading(true)
    /* 延迟一帧再请求：让 KPI/趋势（git.summary）先走，热力图不抢首屏 */
    const timer = setTimeout(() => {
    window.desktopApi?.git.heatmap(paths, range)
      .then((result) => {
        if (!alive) return
        if (result?.ok) {
          setTotal(result.total); setDaily(result.daily); setError('')
          setSource(result.source ?? 'git')
        } else { setDaily([]); setError(result?.error ?? '读取失败') }
      })
      .catch(() => { if (alive) { setDaily([]); setError('读取失败') } })
      .finally(() => { if (alive) setLoading(false) })
    }, 60)
    return () => { alive = false; clearTimeout(timer) }
  }, [repoKey, range])

  /* 布局：格子按周分列。第一列对齐到第一个周一之前的补位 */
  const weeks = useMemo(() => {
    if (daily.length === 0) return []
    const out: Array<Array<{ point: HeatmapPoint; level: 0 | 1 | 2 | 3 | 4 } | null>> = []
    let current: NonNullable<(typeof out)[number]> = []
    const counts = daily.map((d) => d.commits).filter((c) => c > 0).sort((a, b) => a - b)
    const q = (p: number) => counts[Math.floor(counts.length * p)] ?? 1
    const thresholds: [number, number, number] = [q(0.25), q(0.5), q(0.75)]
    for (const point of daily) {
      const date = new Date(`${point.day}T00:00:00`)
      const dow = date.getDay() // 0=周日
      if (current.length === 0 && dow !== 1 && out.length === 0) {
        /* 首列补位：周一之前的位置留 null */
        for (let i = 0; i < (dow === 0 ? 6 : dow - 1); i += 1) current.push(null)
      }
      current.push({ point, level: levelOf(point.commits, thresholds) })
      if (current.length === 7) { out.push(current); current = [] }
    }
    if (current.length > 0) {
      while (current.length < 7) current.push(null)
      out.push(current)
    }
    return out
  }, [daily])

  /* 月份标签：锚定每月首日所在的周列（grid-column-start），与格子共用同一套列宽 */
  const monthMarks = useMemo(() => {
    const marks: Array<{ label: string; col: number }> = []
    let lastMonth = -1
    for (const entry of daily) {
      const month = Number(entry.day.slice(5, 7)) - 1
      if (month !== lastMonth) {
        const col = weeks.findIndex((week) => week.some((c) => c && c.point.day === entry.day))
        if (col >= 0) marks.push({ label: MONTH_LABEL[month], col })
        lastMonth = month
      }
    }
    return marks
  }, [daily, weeks])

  if (repoPaths.length === 0) return null

  return (
    <section className="dash-panel dash-heatmap">
      <div className="dash-panel-head">
        <span className="dash-panel-title">
          提交热力图
          <em className="dash-heatmap-total">近 {range === 90 ? '90' : '365'} 天 {total} 次提交</em>
        </span>
        <span className="dash-panel-tools dash-range" role="group" aria-label="热力图时间窗">
          {([90, 365] as const).map((value) => (
            <button
              type="button"
              key={value}
              className={range === value ? 'active' : ''}
              aria-pressed={range === value}
              onClick={() => setRange(value)}
            >{value === 90 ? '90 天' : '1 年'}</button>
          ))}
        </span>
      </div>

      {loading ? (
        <p className="dash-git-hint">正在统计…</p>
      ) : error && daily.length === 0 ? (
        <p className="dash-git-hint">{error}</p>
      ) : (
        <div className="dash-heatmap-scroll">
          <div className="dash-heatmap-grid" role="img" aria-label={`近 ${range} 天 ${total} 次提交的热力图`}>
            {/* 月份标签行：与格子行同一套列宽，标签落在每月首日所在列（左对齐 = 对齐月起点） */}
            <div className="dash-heatmap-row is-months" style={{ gridTemplateColumns: `34px repeat(${weeks.length}, 1fr)` }}>
              <span className="dash-heatmap-dow" />
              {monthMarks.map((mark, idx) => (
                <span
                  className="dash-heatmap-month"
                  key={`${mark.label}-${idx}`}
                  style={{ gridColumnStart: mark.col + 1 + 1 }}
                >{mark.label}</span>
              ))}
            </div>
            {/* 七行：周几标签 + 每周列的格子（repeat(周数, 1fr) 强制均分铺满） */}
            {[1, 2, 3, 4, 5, 6, 0].map((dow, row) => (
              <div
                className="dash-heatmap-row"
                key={dow}
                style={{ gridTemplateColumns: `34px repeat(${weeks.length}, 1fr)` }}
              >
                {(row % 2 === 0) && <span className="dash-heatmap-dow">周{DAY_LABEL[dow]}</span>}
                {(row % 2 !== 0) && <span className="dash-heatmap-dow" />}
                {weeks.map((week, col) => {
                  const cell = week.find((c) => c && new Date(`${c.point.day}T00:00:00`).getDay() === dow)
                  if (!cell) return <span className="dash-heatmap-cell l0" key={`${dow}-${col}`} />
                  const { point, level } = cell
                  return (
                    <span
                      className={`dash-heatmap-cell l${level}`}
                      key={`${dow}-${col}`}
                      onMouseEnter={(e) => {
                        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
                        setHover({ point, x: rect.left + rect.width / 2, y: rect.top })
                      }}
                      onMouseLeave={() => setHover(null)}
                    />
                  )
                })}
              </div>
            ))}
            {/* 图例 */}
            <div className="dash-heatmap-legend">
              <span>少</span>
              {[0, 1, 2, 3, 4].map((level) => (
                <span className={`dash-heatmap-cell l${level}`} key={level} />
              ))}
              <span>多</span>
            </div>
          </div>
        </div>
      )}

      {/* hover 卡片：fixed 定位跟鼠标所在格子的位置 */}
      {hover && (
        <div
          className="dash-heatmap-tip"
          style={{ left: hover.x, top: hover.y }}
          role="tooltip"
        >
          <div className="dash-heatmap-tip-day">{hover.point.day} 周{DAY_LABEL[new Date(`${hover.point.day}T00:00:00`).getDay()]}</div>
          <div className="dash-heatmap-tip-num">
            {hover.point.commits} 次提交
            {hover.point.additions > 0 || hover.point.deletions > 0 ? (
              <span className="dash-heatmap-tip-delta">
                <em className="is-add">+{hover.point.additions}</em>
                <em className="is-del">−{hover.point.deletions}</em>
              </span>
            ) : null}
          </div>
        </div>
      )}
    </section>
  )
}
