import { PROJECT_TYPES } from '../../shared/models'
import type { ProjectType } from '../../shared/models'

/**
 * 任务清单（需求 / BUG）MCP 写入字段的校验与归一化。
 * 枚举与渲染层 TaskEditor 保持一致（models.ts 中的旧注释枚举已废弃，以 TaskEditor 为准）：
 * - 需求状态：inbox / evaluating / planned / doing / verifying / done / dropped
 * - BUG 状态：open / in_progress / pending_verify / verified / cannot_repro / wontfix
 * 本模块保持纯数据、零 Electron 依赖，可被 ELECTRON_RUN_AS_NODE 冒烟脚本直接加载。
 */

export type TaskKind = 'requirements' | 'bugs'

export const REQUIREMENT_STATUS_OPTIONS: ReadonlyArray<readonly [string, string]> = [
  ['inbox', '收集箱'],
  ['evaluating', '待评估'],
  ['planned', '待排期'],
  ['doing', '进行中'],
  ['verifying', '待验证'],
  ['done', '已完成'],
  ['dropped', '已放弃'],
]

export const BUG_STATUS_OPTIONS: ReadonlyArray<readonly [string, string]> = [
  ['open', '待修复'],
  ['in_progress', '修复中'],
  ['pending_verify', '待验证'],
  ['verified', '已验证关闭'],
  ['cannot_repro', '无法复现'],
  ['wontfix', '不修复'],
]

export const REQUIREMENT_PRIORITY_OPTIONS: ReadonlyArray<readonly [string, string]> = [
  ['P0', 'P0 立即做'],
  ['P1', 'P1 本版本'],
  ['P2', 'P2 常规'],
  ['P3', 'P3 以后再说'],
]

export const BUG_SEVERITY_OPTIONS: ReadonlyArray<readonly [string, string]> = [
  ['blocker', 'P0 致命'],
  ['critical', 'P1 严重'],
  ['major', 'P2 一般'],
  ['minor', 'P3 轻微'],
]

export const REPRO_RATE_OPTIONS: ReadonlyArray<readonly [string, string]> = [
  ['always', '必现 100%'],
  ['high', '高频 >50%'],
  ['low', '偶现 <50%'],
  ['once', '仅出现一次'],
]

/** 项目类型子集校验：不在 PROJECT_TYPES 内即拒绝 */
export function validateProjectTypes(raw: unknown): { ok: true; types: ProjectType[] } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, types: [] }
  if (!Array.isArray(raw)) return { ok: false, error: 'types 应为字符串数组' }
  const types = raw.map((item) => String(item)) as ProjectType[]
  const invalid = types.filter((item) => !(PROJECT_TYPES as readonly string[]).includes(item))
  if (invalid.length > 0) {
    return { ok: false, error: `项目类型不支持：${invalid.join('、')}（可选：${PROJECT_TYPES.join('、')}）` }
  }
  return { ok: true, types }
}

/** kind 归一化：requirement(s)/需求 → requirements；bug(s)/BUG/缺陷 → bugs */
export function normalizeTaskKind(raw: unknown): TaskKind | null {
  const value = String(raw ?? '').trim().toLowerCase()
  if (['requirement', 'requirements', '需求'].includes(value)) return 'requirements'
  if (['bug', 'bugs', '缺陷'].includes(value)) return 'bugs'
  return null
}

const statusIndex = (options: ReadonlyArray<readonly [string, string]>) => {
  const byValue = new Map<string, string>()
  const byLabel = new Map<string, string>()
  for (const [value, label] of options) {
    byValue.set(value.toLowerCase(), value)
    byLabel.set(label, value)
  }
  return { byValue, byLabel }
}

const STATUS_INDEX = {
  requirements: statusIndex(REQUIREMENT_STATUS_OPTIONS),
  bugs: statusIndex(BUG_STATUS_OPTIONS),
} as const

const PRIORITY_INDEX = statusIndex(REQUIREMENT_PRIORITY_OPTIONS)
const SEVERITY_INDEX = statusIndex(BUG_SEVERITY_OPTIONS)
const REPRO_RATE_INDEX = statusIndex(REPRO_RATE_OPTIONS)

/** 中文旧值兼容：与 TaskEditor 的旧值映射一致 */
const PRIORITY_ALIASES: Record<string, string> = { 紧急: 'P0', 高: 'P1', 中: 'P2', 低: 'P3' }
const SEVERITY_ALIASES: Record<string, string> = { 致命: 'blocker', 严重: 'critical', 一般: 'major', 轻微: 'minor' }

function resolveStatus(kind: TaskKind, raw: string): string | null {
  const value = raw.trim()
  if (!value) return null
  const { byValue, byLabel } = STATUS_INDEX[kind]
  return byValue.get(value.toLowerCase()) ?? byLabel.get(value) ?? null
}

function resolvePriority(raw: string): string | null {
  const value = raw.trim()
  if (!value) return null
  return PRIORITY_INDEX.byValue.get(value.toLowerCase()) ?? PRIORITY_INDEX.byLabel.get(value) ?? PRIORITY_ALIASES[value] ?? null
}

function resolveSeverity(raw: string): string | null {
  const value = raw.trim()
  if (!value) return null
  return SEVERITY_INDEX.byValue.get(value.toLowerCase()) ?? SEVERITY_INDEX.byLabel.get(value) ?? SEVERITY_ALIASES[value] ?? null
}

function resolveReproRate(raw: string): string | null {
  const value = raw.trim()
  if (!value) return null
  return REPRO_RATE_INDEX.byValue.get(value.toLowerCase()) ?? REPRO_RATE_INDEX.byLabel.get(value) ?? null
}

/** MCP 写入的任务字段补丁（全部可选；update 时只合并出现的字段） */
export interface TaskPatch {
  title?: string
  source?: string
  contact?: string
  description?: string
  priority?: string
  severity?: string
  status?: string
  category?: string
  tags?: string[]
  acceptance?: string
  projectTypes?: string[]
  fixVersion?: string
  reproRate?: string
  environment?: string
  reproSteps?: string
  expected?: string
  actual?: string
  closeReason?: string
  /** 版本文本（归一化去 v 前缀）：'' = 退回未分配池，'0.2.0' = 按文本关联版本容器 */
  version?: string
}

export type TaskPatchResult = { ok: true; patch: TaskPatch } | { ok: false; error: string }

const COMMON_STRING_FIELDS = ['source', 'contact', 'description', 'category', 'acceptance'] as const
const BUG_ONLY_STRING_FIELDS = ['fixVersion', 'environment', 'reproSteps', 'expected', 'actual', 'closeReason'] as const

/**
 * 解析并校验任务写入字段。
 * - create（partial=false）：title 必填，状态/优先级缺省由调用方按 kind 补默认值
 * - update（partial=true）：只解析出现的字段，未出现的由调用方保留现值
 */
export function parseTaskPatch(
  args: Record<string, unknown>,
  kind: TaskKind,
  opts: { partial: boolean },
): TaskPatchResult {
  const isBug = kind === 'bugs'
  const patch: TaskPatch = {}

  const titleRaw = args.title
  if (titleRaw !== undefined) {
    const title = String(titleRaw).trim()
    if (!title) return { ok: false, error: 'title 不能为空' }
    patch.title = title
  } else if (!opts.partial) {
    return { ok: false, error: '请提供 title' }
  }

  for (const field of COMMON_STRING_FIELDS) {
    const raw = args[field]
    if (raw === undefined) continue
    patch[field] = String(raw)
  }
  for (const field of BUG_ONLY_STRING_FIELDS) {
    const raw = args[field]
    if (raw === undefined) continue
    if (!isBug) return { ok: false, error: `需求不支持字段「${field}」（仅 BUG 可用）` }
    patch[field] = String(raw)
  }

  if (args.status !== undefined) {
    const status = resolveStatus(kind, String(args.status))
    if (!status) {
      const allowed = (isBug ? BUG_STATUS_OPTIONS : REQUIREMENT_STATUS_OPTIONS)
        .map(([value, label]) => `${value}(${label})`)
        .join('、')
      return { ok: false, error: `status 不支持：${args.status}（可选：${allowed}）` }
    }
    patch.status = status
  }

  if (args.priority !== undefined) {
    if (isBug) return { ok: false, error: 'BUG 没有 priority，请改用 severity（blocker/critical/major/minor）' }
    const priority = resolvePriority(String(args.priority))
    if (!priority) return { ok: false, error: `priority 不支持：${args.priority}（可选 P0-P3，兼容 紧急/高/中/低）` }
    patch.priority = priority
  }

  if (args.severity !== undefined) {
    if (!isBug) return { ok: false, error: '需求没有 severity，请改用 priority（P0-P3）' }
    const severity = resolveSeverity(String(args.severity))
    if (!severity) return { ok: false, error: `severity 不支持：${args.severity}（可选 blocker/critical/major/minor，兼容 致命/严重/一般/轻微）` }
    patch.severity = severity
  }

  if (args.reproRate !== undefined) {
    if (!isBug) return { ok: false, error: '需求不支持字段「reproRate」（仅 BUG 可用）' }
    const rate = resolveReproRate(String(args.reproRate))
    if (!rate) return { ok: false, error: `reproRate 不支持：${args.reproRate}（可选 always/high/low/once，兼容 必现 100%/高频 >50%/偶现 <50%/仅出现一次）` }
    patch.reproRate = rate
  }

  if (args.tags !== undefined) {
    if (!Array.isArray(args.tags)) return { ok: false, error: 'tags 应为字符串数组' }
    patch.tags = args.tags.map((item) => String(item).trim()).filter(Boolean)
  }

  if (args.projectTypes !== undefined) {
    const checked = validateProjectTypes(args.projectTypes)
    if (!checked.ok) return checked
    patch.projectTypes = checked.types
  }

  if (args.version !== undefined) {
    // 容忍 v 前缀；空串表示退回未分配池（清空版本关联）
    patch.version = String(args.version).trim().replace(/^v/i, '')
  }

  return { ok: true, patch }
}
