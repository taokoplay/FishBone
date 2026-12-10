import { useMemo } from 'react'
import type { CallStats } from '../../shared/activity'
import { HomeTrendChart, type TrendDay, type TrendSeriesDef } from './HomeTrendChart'
import { ACTION_LABELS, DOMAIN_LABELS } from './CallRecordStats.labels'

interface Props {
  stats: CallStats | null
  /** cards = 只出 4 张指标卡（概况页），charts = 只出分布图（分析页），省略两者都出 */
  view?: 'cards' | 'charts'
  /** 曲线图的空态与读屏文案（如「最近 7 天」） */
  rangeLabel?: string
  /** day = X 轴按天；hour = X 轴按小时（「今天」视图） */
  granularity?: 'day' | 'hour'
}

/** 曲线配色沿用趋势图那三个 key（req / bug / ins 已有曲线、面积、点的样式） */
const PALETTE = ['req', 'bug', 'ins'] as const
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

const formatDuration = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`)

/** 按维度列全部项的次数（曲线只画前三，这里补齐其余）；项目表上方用 */
export function AllItems({ rows, labels }: {
  rows: Array<{ key: string; total: number }>
  labels: Record<string, string>
}) {
  if (rows.length === 0) return null
  return (
    <div className="calls-stat-items">
      {rows.map((row) => (
        <span className="calls-stat-item" key={row.key}>
          <span>{labels[row.key] ?? row.key}</span>
          <em>{row.total}</em>
        </span>
      ))}
    </div>
  )
}

/**
 * 调用统计：4 个指标 + 按领域 / 按动作两张分布。
 * 数据来自预聚合的日统计表，筛选器与列表共用；清理明细不影响这里的数字。
 */
/**
 * 把「日 × 维度」的统计压成趋势图数据。
 * 取每个维度按总量前 3 名各画一条线，其余并成「其他」，最多四条线（配色只有三档，其他用中性色）。
 */
interface DimRow { key: string; total: number; domain?: string; action?: string }

function toTrendDays(
  rows: DimRow[],
  dimension: 'domain' | 'action',
  labels: Record<string, string>,
): { days: TrendDay[]; series: TrendSeriesDef[] } {
  if (rows.length === 0) return { days: [], series: [] }
  /* 各维度总量排名，取前 3 */
  const totals = new Map<string, number>()
  for (const row of rows) {
    const name = String(row[dimension] ?? '')
    if (!name) continue
    totals.set(name, (totals.get(name) ?? 0) + row.total)
  }
  const top = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name]) => name)
  const series: TrendSeriesDef[] = top.map((name, index) => ({ key: PALETTE[index], label: labels[name] ?? name }))

  /* 按天汇总：只累加进前 3，其余丢弃（曲线只展示主要来源） */
  const byDay = new Map<string, TrendDay>()
  for (const row of rows) {
    const name = String(row[dimension] ?? '')
    const index = top.indexOf(name)
    if (index < 0) continue
    const day = byDay.get(row.key) ?? (() => {
      /* key 可能是「YYYY-MM-DD」（按天）或「YYYY-MM-DD HH」（按小时） */
      const [datePart, hourPart] = row.key.split(' ')
      const date = new Date(`${datePart}T00:00:00`)
      const hourly = hourPart !== undefined
      const entry: TrendDay = {
        key: row.key,
        label: hourly ? `${hourPart}:00` : `${date.getMonth() + 1}/${date.getDate()}`,
        weekday: hourly ? `${hourPart} 点` : WEEKDAYS[date.getDay()],
      }
      for (const item of PALETTE) entry[item] = 0
      byDay.set(row.key, entry)
      return entry
    })()
    const key = PALETTE[index]
    day[key] = (Number(day[key]) || 0) + row.total
  }
  const days = [...byDay.values()].sort((a, b) => a.key.localeCompare(b.key))
  /* 按小时视图：把没有调用的小时补 0，X 轴才是完整的 0-23 点 */
  if (days.length > 0 && days[0].key.includes(' ')) {
    const datePart = days[0].key.split(' ')[0]
    for (let hour = 0; hour < 24; hour += 1) {
      const key = `${datePart} ${String(hour).padStart(2, '0')}`
      if (byDay.has(key)) continue
      const entry: TrendDay = { key, label: `${String(hour).padStart(2, '0')}:00`, weekday: `${String(hour).padStart(2, '0')} 点` }
      for (const item of PALETTE) entry[item] = 0
      days.push(entry)
    }
    days.sort((a, b) => a.key.localeCompare(b.key))
  }
  return { days, series }
}

export function CallRecordStats({ stats, view, rangeLabel = '选中时间范围' }: Props) {
  const domainTrend = useMemo(
    () => (stats ? toTrendDays(stats.byDayDomain ?? [], 'domain', DOMAIN_LABELS) : { days: [], series: [] }),
    [stats],
  )
  const actionTrend = useMemo(
    () => (stats ? toTrendDays(stats.byDayAction ?? [], 'action', ACTION_LABELS) : { days: [], series: [] }),
    [stats],
  )
  if (!stats) return null
  const successRate = stats.total > 0 ? Math.round((stats.ok / stats.total) * 1000) / 10 : 0
  const avgDuration = stats.total > 0 ? stats.durationMs / stats.total : 0
  const showCards = view !== 'charts'
  const showCharts = view !== 'cards'
  return (
    <div className={`calls-stats${view ? ` is-${view}` : ''}`}>
      {showCards && <div className="calls-stat-cards">
        <div className="calls-stat-card">
          <span className="calls-stat-label">调用次数</span>
          <strong className="calls-stat-value">{stats.total}</strong>
          <em className="calls-stat-sub">
            成功 {stats.ok}{stats.failed > 0 && ` · 失败 ${stats.failed}`}{stats.partial > 0 && ` · 部分 ${stats.partial}`}
          </em>
        </div>
        <div className="calls-stat-card">
          <span className="calls-stat-label">成功率</span>
          <strong className={`calls-stat-value${successRate < 90 && stats.total > 0 ? ' is-warn' : ''}`}>
            {stats.total > 0 ? `${successRate}%` : '—'}
          </strong>
          <em className="calls-stat-sub">失败与部分成功都算未成功</em>
        </div>
        <div className="calls-stat-card">
          <span className="calls-stat-label">平均耗时</span>
          <strong className="calls-stat-value">{stats.total > 0 ? formatDuration(avgDuration) : '—'}</strong>
          <em className="calls-stat-sub">从开始到结束</em>
        </div>
        <div className="calls-stat-card">
          <span className="calls-stat-label">活跃凭证</span>
          <strong className="calls-stat-value">{stats.clients}</strong>
          <em className="calls-stat-sub">不含桌面端</em>
        </div>
      </div>}
      {showCharts && (
        <div className="calls-stat-charts">
          <div className="calls-stat-chart">
            <div className="calls-stat-chart-title">按领域</div>
            <div className="calls-stat-plot">
              <HomeTrendChart
                days={domainTrend.days}
                series={domainTrend.series}
                noun="调用"
                rangeLabel={rangeLabel}
                emptyHint="选中时间范围内没有调用记录"
              />
            </div>
          </div>
          <div className="calls-stat-chart">
            <div className="calls-stat-chart-title">按动作</div>
            <div className="calls-stat-plot">
              <HomeTrendChart
                days={actionTrend.days}
                series={actionTrend.series}
                noun="调用"
                rangeLabel={rangeLabel}
                emptyHint="选中时间范围内没有调用记录"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
