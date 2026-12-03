/**
 * 项目概况：新增趋势面积曲线（时间窗由外部切换，长区间按周聚合）。
 * 需求 / BUG / 灵感 三条曲线 + 曲线下渐变面积 + 空心数据点 + 悬停读数。
 * 纯 SVG 手绘：尺寸跟随容器，Y 轴取整数刻度，曲线用单调三次插值（不过冲、不画到负值）。
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

export interface TrendDay {
  /** 稳定 key：本地年月日，避免跨年同月日串数据 */
  key: string
  /** X 轴刻度：月/日 */
  label: string
  /** 悬浮提示用：周几 */
  weekday: string
  req: number
  bug: number
  ins: number
}

const SERIES = [
  { key: 'req', label: '需求' },
  { key: 'bug', label: 'BUG' },
  { key: 'ins', label: '灵感' },
] as const

type SeriesKey = (typeof SERIES)[number]['key']

/** 面板被拉高时的最小绘图高度；实际高度由容器决定（见 .dash-chart flex:1） */
const MIN_CHART_HEIGHT = 150
const MARGIN = { top: 10, right: 16, bottom: 24, left: 38 }
/** 命中区左右各外扩，补上点位于边缘时的手感 */
const HIT_PAD = 10
/** 曲线下渐变面积：贴着曲线处最浓，落到底部消失（浓度按主题在 CSS 里调，按各自面积 bbox 计算） */
const AREA_STOPS = ['0%', '55%', '100%'] as const

/** 14 天合计（图例与 aria 文案共用） */
export function trendTotals(days: TrendDay[]): Record<SeriesKey, number> {
  return {
    req: days.reduce((sum, day) => sum + day.req, 0),
    bug: days.reduce((sum, day) => sum + day.bug, 0),
    ins: days.reduce((sum, day) => sum + day.ins, 0),
  }
}

/** Y 轴上界与整数刻度：取「刻度数 ≤ 4」的最小步长，避免出现 0.5 这种小数刻度 */
function yScale(max: number): { top: number; ticks: number[] } {
  const target = Math.max(1, max)
  let step = 1
  for (const candidate of [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]) {
    step = candidate
    if (Math.ceil(target / candidate) <= 4) break
  }
  const top = step * Math.max(1, Math.ceil(max / step))
  const ticks: number[] = []
  for (let value = 0; value <= top; value += step) ticks.push(value)
  return { top, ticks }
}

const round = (value: number) => Math.round(value * 100) / 100

/**
 * 单调三次曲线（Fritsch–Carlson）：曲线经过每个数据点，
 * 且相邻点之间不越过两端的值 —— 计数类数据不会画出「负新增」的假波动。
 */
function monotonePath(points: Array<[number, number]>): string {
  if (points.length === 0) return ''
  if (points.length === 1) return `M ${round(points[0][0])} ${round(points[0][1])}`
  const count = points.length
  const dx: number[] = []
  const slope: number[] = []
  for (let i = 0; i < count - 1; i += 1) {
    dx[i] = points[i + 1][0] - points[i][0]
    slope[i] = dx[i] === 0 ? 0 : (points[i + 1][1] - points[i][1]) / dx[i]
  }
  const tangent: number[] = [slope[0]]
  for (let i = 1; i < count - 1; i += 1) {
    if (slope[i - 1] * slope[i] <= 0) tangent[i] = 0
    else {
      const w1 = 2 * dx[i] + dx[i - 1]
      const w2 = dx[i] + 2 * dx[i - 1]
      tangent[i] = (w1 + w2) / (w1 / slope[i - 1] + w2 / slope[i])
    }
  }
  tangent[count - 1] = slope[count - 2]

  let path = `M ${round(points[0][0])} ${round(points[0][1])}`
  for (let i = 0; i < count - 1; i += 1) {
    const c1x = points[i][0] + dx[i] / 3
    const c1y = points[i][1] + (tangent[i] * dx[i]) / 3
    const c2x = points[i + 1][0] - dx[i] / 3
    const c2y = points[i + 1][1] - (tangent[i + 1] * dx[i]) / 3
    path += ` C ${round(c1x)} ${round(c1y)}, ${round(c2x)} ${round(c2y)}, ${round(points[i + 1][0])} ${round(points[i + 1][1])}`
  }
  return path
}

/** 曲线闭合到底线：与曲线同一条描边，保证面积贴边不露缝 */
function areaPath(points: Array<[number, number]>, baseline: number): string {
  if (points.length === 0) return ''
  const first = points[0][0]
  const last = points[points.length - 1][0]
  return `${monotonePath(points)} L ${round(last)} ${round(baseline)} L ${round(first)} ${round(baseline)} Z`
}

export interface HomeTrendChartProps {
  days: TrendDay[]
  /** 时间窗文案（空态与读屏提示）：如「最近 30 天」 */
  rangeLabel?: string
  /** 长区间按周聚合：读屏文案补充「按周汇总」 */
  weekly?: boolean
}

export function HomeTrendChart({ days, rangeLabel = '最近 14 天', weekly = false }: HomeTrendChartProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)
  const [height, setHeight] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  /* 渐变 id 必须全页唯一：项目概况与窗口重挂载时同 id 会互相抢色 */
  const gradientId = `trend-area-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  /* 跟随容器尺寸重算几何：拉伸 viewBox 会把文字和圆点一起拉变形 */
  useEffect(() => {
    const element = wrapRef.current
    if (!element) return
    const measure = () => {
      const rect = element.getBoundingClientRect()
      setWidth(Math.round(rect.width))
      setHeight(Math.round(rect.height))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const count = days.length
  const totals = useMemo(() => trendTotals(days), [days])
  const max = useMemo(
    () => days.reduce((peak, day) => Math.max(peak, day.req, day.bug, day.ins), 0),
    [days],
  )
  const scale = useMemo(() => yScale(max), [max])
  const empty = totals.req + totals.bug + totals.ins === 0

  const chartHeight = Math.max(MIN_CHART_HEIGHT, height)
  const plotWidth = Math.max(1, width - MARGIN.left - MARGIN.right)
  const plotHeight = chartHeight - MARGIN.top - MARGIN.bottom
  const baseline = MARGIN.top + plotHeight
  const xAt = (index: number) => (
    count <= 1 ? MARGIN.left + plotWidth / 2 : MARGIN.left + (plotWidth * index) / (count - 1)
  )
  const yAt = (value: number) => baseline - (Math.max(0, value) / scale.top) * plotHeight
  /** 窄窗口时隔几个点标一次日期，保证日期不叠字；始终保留最后一天（今天） */
  const spacing = count > 1 ? plotWidth / (count - 1) : plotWidth
  const labelStride = Math.max(1, Math.ceil(46 / Math.max(1, spacing)))
  const hasLabel = (index: number) => labelStride === 1 || (count - 1 - index) % labelStride === 0
  const activeSeries = SERIES.filter((series) => days.some((day) => day[series.key] > 0))
  const hoverDay = hover !== null ? days[hover] : undefined
  /* 30 天这种密点位收小圆点，避免点连成串；悬浮点始终比常态大一圈 */
  const dotRadius = count > 18 ? 2.4 : 3.2
  const focusRadius = dotRadius + 1.4
  const rangeText = `${rangeLabel}${weekly ? '（按周汇总）' : ''}`

  const pointerToIndex = (event: ReactPointerEvent<SVGRectElement>) => {
    if (count === 0) return null
    const rect = event.currentTarget.getBoundingClientRect()
    const local = event.clientX - rect.left - HIT_PAD
    const ratio = Math.min(1, Math.max(0, local / plotWidth))
    return Math.round(ratio * (count - 1))
  }

  return (
    <div className="dash-chart" ref={wrapRef}>
      {empty ? (
        <div className="dash-chart-empty" style={{ height: chartHeight }}>
          <img className="dash-chart-empty-art" src="./branding/empty-state.png" alt="" draggable={false} />
          <span>{rangeLabel}暂无新增</span>
          <em>新建需求 / BUG 或记录灵感后，这里会画出趋势</em>
        </div>
      ) : width > 0 && (
        <svg
          className="dash-chart-svg"
          width={width}
          height={chartHeight}
          viewBox={`0 0 ${width} ${chartHeight}`}
          role="img"
          aria-label={`${rangeText}新增：需求 ${totals.req} 条，BUG ${totals.bug} 条，灵感 ${totals.ins} 条`}
        >
          {/* 渐变面积：每个序列一条自上而下淡出的填充（颜色留在 CSS，主题切换不用改这里） */}
          <defs>
            {activeSeries.map((series) => (
              <linearGradient
                id={`${gradientId}-${series.key}`}
                key={`area-${series.key}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                {AREA_STOPS.map((offset, index) => (
                  <stop
                    key={offset}
                    offset={offset}
                    className={`dash-chart-area-stop ${series.key} s${index}`}
                  />
                ))}
              </linearGradient>
            ))}
          </defs>

          {/* 网格：只有淡横线与日期对齐的竖线，不画坐标轴线与刻度短线 */}
          {scale.ticks.map((tick) => (
            <line
              key={`y-${tick}`}
              className="dash-chart-grid"
              x1={MARGIN.left}
              x2={width - MARGIN.right}
              y1={yAt(tick)}
              y2={yAt(tick)}
            />
          ))}
          {days.map((day, index) => (
            hasLabel(index) && index > 0 && index < count - 1 ? (
              <line
                key={`v-${day.key}`}
                className="dash-chart-vgrid"
                x1={xAt(index)}
                x2={xAt(index)}
                y1={MARGIN.top}
                y2={baseline}
              />
            ) : null
          ))}
          {scale.ticks.map((tick) => (
            <text
              key={`tick-${tick}`}
              className="dash-chart-axis"
              x={MARGIN.left - 10}
              y={yAt(tick)}
              textAnchor="end"
              dominantBaseline="middle"
            >{tick}</text>
          ))}
          {days.map((day, index) => (hasLabel(index) ? (
            <text
              key={`x-${day.key}`}
              className="dash-chart-axis"
              x={xAt(index)}
              y={baseline + 18}
              textAnchor="middle"
            >{day.label}</text>
          ) : null))}

          {/* 悬浮竖线：先画在曲线下面，避免压住读数点 */}
          {hover !== null && (
            <line
              className="dash-chart-guide"
              x1={xAt(hover)}
              x2={xAt(hover)}
              y1={MARGIN.top}
              y2={baseline}
            />
          )}

          {/* 先铺所有面积，再画曲线与数据点：后画的面积不会盖住前一条曲线 */}
          {activeSeries.map((series) => (
            <path
              key={`fill-${series.key}`}
              className={`dash-chart-area ${series.key}`}
              fill={`url(#${gradientId}-${series.key})`}
              d={areaPath(days.map((day, index) => [xAt(index), yAt(day[series.key])] as [number, number]), baseline)}
            />
          ))}
          {/* 三条曲线 + 数据点；全 0 的序列不画线，避免三条线在基线上互相遮住 */}
          {activeSeries.map((series) => (
            <g className={`dash-chart-series ${series.key}`} key={series.key}>
              <path
                className="dash-chart-line"
                d={monotonePath(days.map((day, index) => [xAt(index), yAt(day[series.key])]))}
              />
              {days.map((day, index) => {
                const focused = hover === index
                /* 0 值不画点：三条线都贴基线时少一层彩点噪点，读数交给悬浮提示 */
                if (!focused && day[series.key] === 0) return null
                return (
                  <circle
                    key={`${series.key}-${day.key}`}
                    className={`dash-chart-dot${focused ? ' is-focus' : ''}`}
                    cx={xAt(index)}
                    cy={yAt(day[series.key])}
                    r={focused ? focusRadius : dotRadius}
                  />
                )
              })}
            </g>
          ))}

          {/* 命中区盖在最上层：指针移动只改 hover，不做坐标点击 */}
          <rect
            className="dash-chart-hit"
            x={MARGIN.left - HIT_PAD}
            y={MARGIN.top}
            width={plotWidth + HIT_PAD * 2}
            height={plotHeight}
            fill="transparent"
            onPointerMove={(event) => setHover(pointerToIndex(event))}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
      )}

      {hover !== null && hoverDay && (
        <div
          className={`dash-chart-tip${hover > (count - 1) / 2 ? ' is-left' : ' is-right'}`}
          style={{ left: xAt(hover), top: MARGIN.top }}
        >
          <div className="dash-chart-tip-date">
            {hoverDay.label}<span>{hoverDay.weekday}</span>
          </div>
          {SERIES.map((series) => (
            <div className={`dash-chart-tip-row${hoverDay[series.key] === 0 ? ' is-zero' : ''}`} key={series.key}>
              <i className={series.key} />
              <span>{series.label}</span>
              <b>{hoverDay[series.key]}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
