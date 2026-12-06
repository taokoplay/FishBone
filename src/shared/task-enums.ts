/**
 * 任务（需求 / BUG）的枚举值与显示标签：主进程解析、渲染层展示共用这一份。
 * 原则：**枚举值管判断，标签管显示**——两套取值互不影响。
 * - 需求用 P0-P3 表达业务价值；
 * - BUG 用 blocker/critical/major/minor 表达技术后果，标签只写「致命/严重/一般/轻微」，
 *   不再借 P0-P3 的字母，避免和需求优先级串档；
 * - 两套枚举的先后顺序即严重程度顺序，排序取下标即可，不需要额外 rank。
 */

export type TaskKind = 'requirements' | 'bugs'

/** [枚举值, 显示标签]：值进数据库与 MCP，标签只进界面 */
export type TaskOption = readonly [string, string]

export const REQUIREMENT_STATUS_OPTIONS: ReadonlyArray<TaskOption> = [
  ['inbox', '收集箱'],
  ['evaluating', '待评估'],
  ['planned', '待排期'],
  ['doing', '进行中'],
  ['verifying', '待验证'],
  ['done', '已完成'],
  ['dropped', '已放弃'],
]

export const BUG_STATUS_OPTIONS: ReadonlyArray<TaskOption> = [
  ['open', '待修复'],
  ['in_progress', '修复中'],
  ['pending_verify', '待验证'],
  ['verified', '已验证关闭'],
  ['cannot_repro', '无法复现'],
  ['wontfix', '不修复'],
]

export const REQUIREMENT_PRIORITY_OPTIONS: ReadonlyArray<TaskOption> = [
  ['P0', 'P0 立即做'],
  ['P1', 'P1 本版本'],
  ['P2', 'P2 常规'],
  ['P3', 'P3 以后再说'],
]

export const BUG_SEVERITY_OPTIONS: ReadonlyArray<TaskOption> = [
  ['blocker', '致命'],
  ['critical', '严重'],
  ['major', '一般'],
  ['minor', '轻微'],
]

export const REPRO_RATE_OPTIONS: ReadonlyArray<TaskOption> = [
  ['always', '必现 100%'],
  ['high', '高频 >50%'],
  ['low', '偶现 <50%'],
  ['once', '仅出现一次'],
]

/* 历史中文值：老数据与老客户端可能把中文当值写进来，解析与排序都认 */
export const PRIORITY_ALIASES: Record<string, string> = { 紧急: 'P0', 高: 'P1', 中: 'P2', 低: 'P3' }
export const SEVERITY_ALIASES: Record<string, string> = { 致命: 'blocker', 严重: 'critical', 一般: 'major', 轻微: 'minor' }

/**
 * 值 → 档位 0–3（越小越重要）。排序与「未填沉底」共用这一处推导：
 * 认枚举值、认中文别名、认标签、认 P0-P3；认不出返回 null，由调用方决定兜底。
 */
export function rankOfValue(value?: string | null): number | null {
  if (!value) return null
  const text = String(value).trim()
  if (!text) return null
  const lowered = text.toLowerCase()
  const priority = PRIORITY_ALIASES[text] ?? text
  const severity = SEVERITY_ALIASES[text] ?? text
  const byValue = (options: ReadonlyArray<TaskOption>, candidate: string) =>
    options.findIndex(([key]) => key.toLowerCase() === candidate.toLowerCase())
  const priorityIndex = byValue(REQUIREMENT_PRIORITY_OPTIONS, priority)
  if (priorityIndex >= 0) return priorityIndex
  const severityIndex = byValue(BUG_SEVERITY_OPTIONS, severity)
  if (severityIndex >= 0) return severityIndex
  // 标签也认：界面文案与旧数据可能是「P0 立即做」「致命」这类写法
  const byLabel = (options: ReadonlyArray<TaskOption>) =>
    options.findIndex(([, label]) => label.toLowerCase() === lowered)
  const priorityLabel = byLabel(REQUIREMENT_PRIORITY_OPTIONS)
  if (priorityLabel >= 0) return priorityLabel
  const severityLabel = byLabel(BUG_SEVERITY_OPTIONS)
  if (severityLabel >= 0) return severityLabel
  const matched = /^P(\d)$/i.exec(text)
  return matched ? Number(matched[1]) : null
}

/** 值 → 标签：查不到时原样返回，避免界面出现空白 */
export function optionLabel(options: ReadonlyArray<TaskOption>, value: string): string {
  return options.find(([key]) => key === value)?.[1] ?? value
}
