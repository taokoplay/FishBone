/**
 * 项目概况「新增趋势」的数据装配：把需求 / BUG / 灵感的创建时间按时间窗聚合成曲线点。
 * 7 / 14 / 30 天按日，90 天按周（13 个点，最旧一周不足 7 天按实际天数算），
 * 独立成纯函数便于用固定 now 做边界验证，主组件只负责渲染。
 */
import type { TrendDay } from './components/HomeTrendChart'

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export interface TrendSeriesInput {
  reqTimes: Array<string | undefined>
  bugTimes: Array<string | undefined>
  insTimes: Array<string | undefined>
  /** 时间窗天数：7 / 14 / 30 / 90（其他值按非法输入回退到 14） */
  windowDays: number
  /** 计算基准（测试可注入固定时间） */
  now?: number
}

export interface TrendSeries {
  trend: TrendDay[]
  /** KPI 卡片近 7 天迷你柱：固定取近 7 天，不跟随图表时间窗 */
  spark7: { req: number[]; bug: number[]; ins: number[] }
}

const dayKeyOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

function countByDay(times: Array<string | undefined>): Map<string, number> {
  const counts = new Map<string, number>()
  for (const iso of times) {
    if (!iso) continue
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) continue
    const key = dayKeyOf(d)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

export function buildTrendSeries({ reqTimes, bugTimes, insTimes, windowDays, now = Date.now() }: TrendSeriesInput): TrendSeries {
  const reqByDay = countByDay(reqTimes)
  const bugByDay = countByDay(bugTimes)
  const insByDay = countByDay(insTimes)

  const spanDays = [7, 14, 30, 90].includes(windowDays) ? windowDays : 14
  /* 90 天点位太密：按 7 天合并 */
  const bucketSize = spanDays > 30 ? 7 : 1
  const dayFromToday = (offset: number) => {
    const d = new Date(now)
    d.setDate(d.getDate() - offset)
    return d
  }

  const trend: TrendDay[] = []
  for (let bucket = Math.ceil(spanDays / bucketSize) - 1; bucket >= 0; bucket -= 1) {
    const newestOffset = bucket * bucketSize
    const oldestOffset = Math.min(newestOffset + bucketSize - 1, spanDays - 1)
    let req = 0
    let bug = 0
    let ins = 0
    for (let offset = newestOffset; offset <= oldestOffset; offset += 1) {
      const key = dayKeyOf(dayFromToday(offset))
      req += reqByDay.get(key) ?? 0
      bug += bugByDay.get(key) ?? 0
      ins += insByDay.get(key) ?? 0
    }
    const oldest = dayFromToday(oldestOffset)
    trend.push({
      key: bucketSize === 1 ? dayKeyOf(oldest) : `w-${dayKeyOf(oldest)}`,
      label: `${oldest.getMonth() + 1}/${oldest.getDate()}`,
      weekday: bucketSize === 1 ? WEEKDAYS[oldest.getDay()] : '当周合计',
      req, bug, ins,
    })
  }

  const spark7 = { req: [] as number[], bug: [] as number[], ins: [] as number[] }
  for (let offset = 6; offset >= 0; offset -= 1) {
    const key = dayKeyOf(dayFromToday(offset))
    spark7.req.push(reqByDay.get(key) ?? 0)
    spark7.bug.push(bugByDay.get(key) ?? 0)
    spark7.ins.push(insByDay.get(key) ?? 0)
  }

  return { trend, spark7 }
}
