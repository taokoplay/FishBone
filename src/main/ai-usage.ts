import { net } from 'electron'
import type {
  AiChannelUsage,
  AiUsageBalance,
  AiUsageErrorCode,
  AiUsageResult,
  AiUsageWindow,
} from '../shared/ai-config'

/**
 * 模型渠道用量查询（国内服务商）。
 *
 * 这些接口返回的是账号余额 / Key 额度 / 套餐时间窗百分比，并非单个模型独立的剩余 token；
 * 同一渠道下的模型共用这一份额度。适配器只按渠道 baseUrl 的域名 + 路径白名单命中，
 * 不向用户填写的任意地址发送 API Key。
 */

const REQUEST_TIMEOUT_MS = 15_000
const FIVE_HOUR = 'fiveHour'
const WEEKLY = 'weekly'
const MONTHLY = 'monthly'
const CREDITS = 'credits'

type JsonObject = Record<string, unknown>

type FetchOutcome =
  | { ok: true; body: unknown }
  | { ok: false; code: AiUsageErrorCode; status?: number; detail?: string }

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim())
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

function percentValue(value: unknown): number | undefined {
  if (typeof value === 'string') {
    const clean = value.trim().replace(/%$/, '')
    if (clean === '') return undefined
    const parsed = Number(clean)
    return Number.isFinite(parsed) ? clampPercent(parsed) : undefined
  }
  const parsed = numberValue(value)
  return parsed === undefined ? undefined : clampPercent(parsed)
}

function ratioPercent(value: unknown): number | undefined {
  const ratio = numberValue(value)
  if (ratio === undefined) return undefined
  return clampPercent(ratio <= 1 ? ratio * 100 : ratio)
}

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, value))
}

function timestampValue(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value
  if (typeof value === 'string' && value.trim() !== '') {
    const raw = value.trim()
    if (/^\d+$/.test(raw)) {
      const parsed = Number(raw)
      return parsed < 1e12 ? parsed * 1000 : parsed
    }
    const hasZone = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(raw)
    const normalized = hasZone ? raw : `${raw.replace(' ', 'T')}Z`
    const parsed = Date.parse(normalized)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

function fail(code: AiUsageErrorCode, extra?: { status?: number; detail?: string }): AiUsageResult {
  return { ok: false, code, ...(extra?.status === undefined ? {} : { status: extra.status }), ...(extra?.detail ? { detail: extra.detail } : {}) }
}

function success(adapter: string, data: Pick<AiChannelUsage, 'balances' | 'windows'>): AiUsageResult {
  return {
    ok: true,
    usage: {
      adapter,
      fetchedAt: Date.now(),
      ...(data.balances && data.balances.length ? { balances: data.balances } : {}),
      ...(data.windows && data.windows.length ? { windows: data.windows } : {}),
    },
  }
}

function windowOf(
  id: AiUsageWindow['id'],
  usedPercent: number | undefined,
  resetsAt?: number,
  extra?: Pick<AiUsageWindow, 'remaining' | 'total' | 'unit'>,
): AiUsageWindow | null {
  const validReset = resetsAt !== undefined && Number.isFinite(resetsAt) ? { resetsAt } : {}
  if (usedPercent !== undefined) {
    return { id, usedPercent: clampPercent(usedPercent), ...validReset, ...(extra ?? {}) }
  }
  if (extra?.remaining !== undefined && extra.total !== undefined) {
    return { id, remainingPercent: extra.total > 0 ? clampPercent((extra.remaining / extra.total) * 100) : undefined, ...validReset, ...extra }
  }
  return null
}

function pushWindow(windows: AiUsageWindow[], window: AiUsageWindow | null): void {
  if (!window) return
  if (windows.some((item) => item.id === window.id)) return
  windows.push(window)
}

function balanceFilter(balances: AiUsageBalance[]): AiUsageBalance[] {
  // DeepSeek 等账号同时有 CNY / USD 钱包时，只展示有钱的钱包；全为 0 时仍全部展示。
  if (balances.some((item) => item.remaining > 0)) return balances.filter((item) => item.remaining > 0)
  return balances
}

function detailFromBody(body: unknown): string | undefined {
  if (!isObject(body)) return undefined
  for (const key of ['msg', 'message', 'error', 'detail']) {
    const value = body[key]
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 240)
    if (isObject(value) && typeof value.message === 'string') return value.message.trim().slice(0, 240)
  }
  return undefined
}

/** baseUrl → 适配器白名单。路径和 host 都精确判断，不把 Key 发到用户自填的第三方主机。 */
export function detectUsageAdapter(baseUrl: string): string | null {
  let url: URL
  try { url = new URL(baseUrl.trim()) } catch { return null }
  if (url.protocol !== 'https:') return null
  const host = url.hostname.toLowerCase()
  const path = url.pathname.replace(/\/+$/, '')

  if (host === 'api.deepseek.com') return 'deepseek-balance'
  if (host === 'api.moonshot.cn') return 'moonshot-balance'
  if (host === 'api.stepfun.com') return 'stepfun-balance'
  if (host === 'open.bigmodel.cn') return path.includes('/api/coding/') ? 'zhipu-plan' : 'zhipu-balance'
  if (host === 'api.xiaomimimo.com') return 'mimo-balance'
  if (host === 'token-plan-cn.xiaomimimo.com') return 'mimo-token-plan'
  if (host === 'api.kimi.com') return path.includes('/coding') ? 'kimi-plan' : null
  if (host === 'api.minimax.cn') return 'minimax-plan'
  if (host === 'api.302.ai') return '302ai-balance'
  return null
}

async function requestJson(url: string, headers: Record<string, string>): Promise<FetchOutcome> {
  let response: Response
  try {
    response = await net.fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json', ...headers },
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    const name = isObject(error) && typeof error.name === 'string' ? error.name : ''
    if (name === 'TimeoutError' || name === 'AbortError') return { ok: false, code: 'timeout' }
    return { ok: false, code: 'network' }
  }

  let text = ''
  try { text = await response.text() } catch { return { ok: false, code: 'network' } }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) return { ok: false, code: 'invalid-key', status: response.status }
    let detail: string | undefined
    try { detail = detailFromBody(JSON.parse(text)) } catch { /* ignore */ }
    return { ok: false, code: 'http-error', status: response.status, ...(detail ? { detail } : {}) }
  }
  try {
    return { ok: true, body: JSON.parse(text) }
  } catch {
    return { ok: false, code: 'bad-response' }
  }
}

/* ── DeepSeek：GET /user/balance ─────────────────────────────── */

export function parseDeepSeekUsage(body: unknown): AiUsageResult {
  if (!isObject(body) || !Array.isArray(body.balance_infos)) return fail('bad-response')
  const balances: AiUsageBalance[] = []
  for (const raw of body.balance_infos) {
    if (!isObject(raw)) continue
    const remaining = numberValue(raw.total_balance)
    if (remaining === undefined) continue
    const granted = numberValue(raw.granted_balance)
    const toppedUp = numberValue(raw.topped_up_balance)
    balances.push({
      currency: typeof raw.currency === 'string' ? raw.currency : 'CNY',
      remaining,
      ...(granted === undefined ? {} : { granted }),
      ...(toppedUp === undefined ? {} : { toppedUp }),
    })
  }
  if (balances.length === 0) return fail('bad-response')
  return success('deepseek-balance', { balances: balanceFilter(balances) })
}

/* ── Moonshot / Kimi：GET /v1/users/me/balance ───────────────── */

export function parseMoonshotUsage(body: unknown): AiUsageResult {
  if (!isObject(body)) return fail('bad-response')
  if (body.code !== undefined && body.code !== 0) return fail('bad-response', { detail: detailFromBody(body) })
  if (!isObject(body.data)) return fail('bad-response')
  const remaining = numberValue(body.data.available_balance)
  if (remaining === undefined) return fail('bad-response')
  const balance: AiUsageBalance = { currency: 'CNY', remaining }
  const voucher = numberValue(body.data.voucher_balance)
  const cash = numberValue(body.data.cash_balance)
  if (voucher !== undefined) balance.voucher = voucher
  if (cash !== undefined) balance.cash = cash
  return success('moonshot-balance', { balances: [balance] })
}

/* ── StepFun：GET /v1/accounts ──────────────────────────────── */

export function parseStepFunUsage(body: unknown): AiUsageResult {
  if (!isObject(body)) return fail('bad-response')
  const remaining = numberValue(body.balance)
  if (remaining === undefined) return fail('bad-response', { detail: detailFromBody(body) })
  const balance: AiUsageBalance = { currency: 'CNY', remaining }
  const cash = numberValue(body.total_cash_balance)
  const voucher = numberValue(body.total_voucher_balance)
  if (cash !== undefined) balance.cash = cash
  if (voucher !== undefined) balance.voucher = voucher
  return success('stepfun-balance', { balances: [balance] })
}

/* ── 智谱标准 API：账户余额 ─────────────────────────────────── */

export function parseZhipuBalanceUsage(body: unknown): AiUsageResult {
  if (!isObject(body)) return fail('bad-response')
  if (body.success === false) return fail('bad-response', { detail: detailFromBody(body) })
  const data = isObject(body.data) ? body.data : body
  const remaining = numberValue(data.availableBalance) ?? numberValue(data.balance)
  if (remaining === undefined) return fail('bad-response', { detail: detailFromBody(body) })
  return success('zhipu-balance', { balances: [{ currency: 'CNY', remaining }] })
}

/* ── 智谱 GLM Coding Plan：GET /api/monitor/usage/quota/limit ─ */

function zhipuHasNoPlan(body: JsonObject): boolean {
  if (body.success !== false) return false
  const msg = typeof body.msg === 'string' ? body.msg.toLowerCase() : ''
  const compact = msg.replace(/[\s_-]+/g, '')
  return compact.includes('codingplan') && ['不存在', '没有', '未开通', 'not exist', 'not found', 'not have', "doesn't have", 'no coding plan', 'not subscribed'].some((word) => msg.includes(word))
}

export function parseZhipuPlanUsage(body: unknown): AiUsageResult {
  if (!isObject(body)) return fail('bad-response')
  if (zhipuHasNoPlan(body)) return fail('no-plan', { detail: detailFromBody(body) })
  if (body.success === false) return fail('bad-response', { detail: detailFromBody(body) })
  const data = isObject(body.data) ? body.data : null
  if (!data || !Array.isArray(data.limits)) return fail('bad-response')

  const entries = data.limits.filter((item): item is JsonObject => {
    if (!isObject(item)) return false
    const type = typeof item.type === 'string' ? item.type.toLowerCase() : ''
    return type === 'tokens_limit' || type === 'credit_limit'
  })
  let fiveHour: JsonObject | undefined
  let weekly: JsonObject | undefined
  const rest: JsonObject[] = []
  for (const item of entries) {
    const unit = numberValue(item.unit)
    if (unit === 3 && !fiveHour) fiveHour = item
    else if (unit === 6 && !weekly) weekly = item
    else rest.push(item)
  }
  rest.sort((left, right) => (numberValue(left.nextResetTime) ?? Number.MAX_SAFE_INTEGER) - (numberValue(right.nextResetTime) ?? Number.MAX_SAFE_INTEGER))
  if (!fiveHour) fiveHour = rest.shift()
  if (!weekly) weekly = rest.shift()

  const windows: AiUsageWindow[] = []
  for (const [id, entry] of [[FIVE_HOUR, fiveHour], [WEEKLY, weekly]] as const) {
    if (!entry) continue
    const used = numberValue(entry.percentage)
    if (used === undefined) continue
    pushWindow(windows, windowOf(id, used, timestampValue(entry.nextResetTime)))
  }
  if (windows.length === 0) return fail('bad-response')
  return success('zhipu-plan', { windows })
}

/* ── 小米 MiMo 按量余额 & Token Plan 套餐积分 ────────────────── */

export function parseMimoBalanceUsage(body: unknown): AiUsageResult {
  if (!isObject(body) || !Array.isArray(body.balance_infos)) return fail('bad-response')
  const balances: AiUsageBalance[] = []
  for (const raw of body.balance_infos) {
    if (!isObject(raw)) continue
    const total = numberValue(raw.total_available)
    if (total === undefined) continue
    const frozen = numberValue(raw.frozen_balance) ?? 0
    balances.push({ currency: typeof raw.currency === 'string' ? raw.currency : 'CNY', remaining: Math.max(0, total - frozen) })
  }
  if (balances.length === 0) return fail('bad-response')
  return success('mimo-balance', { balances: balanceFilter(balances) })
}

export function parseMimoTokenPlanUsage(body: unknown): AiUsageResult {
  if (!isObject(body) || !isObject(body.quota)) return fail('bad-response')
  const total = numberValue(body.quota.total_credits)
  if (total === undefined || total <= 0) return fail('bad-response')
  const used = numberValue(body.quota.used_credits)
    ?? (numberValue(body.quota.remaining_credits) === undefined ? undefined : Math.max(0, total - (numberValue(body.quota.remaining_credits) as number)))
  if (used === undefined) return fail('bad-response')
  const remaining = Math.max(0, total - Math.max(0, used))
  const resetsAt = isObject(body.period) ? timestampValue(body.period.end_at) : undefined
  const window = windowOf(CREDITS, clampPercent((used / total) * 100), resetsAt, { remaining, total, unit: 'credits' })
  return success('mimo-token-plan', { windows: window ? [window] : [] })
}

/* ── Kimi For Coding：GET /coding/v1/usages ─────────────────── */

export function parseKimiPlanUsage(body: unknown): AiUsageResult {
  if (!isObject(body)) return fail('bad-response')
  const windows: AiUsageWindow[] = []

  if (Array.isArray(body.limits)) {
    for (const raw of body.limits) {
      if (!isObject(raw) || !isObject(raw.detail)) continue
      const limit = numberValue(raw.detail.limit)
      const remaining = numberValue(raw.detail.remaining)
      if (limit === undefined || limit <= 0 || remaining === undefined) continue
      pushWindow(windows, windowOf(FIVE_HOUR, ((limit - remaining) / limit) * 100, timestampValue(raw.detail.resetTime)))
    }
  }

  if (isObject(body.usage)) {
    const limit = numberValue(body.usage.limit)
    const remaining = numberValue(body.usage.remaining)
    if (limit !== undefined && limit > 0 && remaining !== undefined) {
      pushWindow(windows, windowOf(WEEKLY, ((limit - remaining) / limit) * 100, timestampValue(body.usage.resetTime)))
    }
  }

  if (isObject(body.usages)) {
    for (const [key, id] of [
      ['limit_5h', FIVE_HOUR],
      ['limit_7d', WEEKLY],
      ['limit_month_total', MONTHLY],
    ] as const) {
      const entry = body.usages[key]
      if (!isObject(entry)) continue
      const used = ratioPercent(entry.used_ratio)
      if (used === undefined) continue
      pushWindow(windows, windowOf(id, used, timestampValue(entry.reset_time)))
    }
  }

  if (windows.length === 0) return fail('bad-response', { detail: detailFromBody(body) })
  return success('kimi-plan', { windows })
}

/* ── MiniMax M Plan / Token Plan：用量百分比 ─────────────────── */

export function parseMiniMaxPlanUsage(body: unknown): AiUsageResult {
  if (!isObject(body)) return fail('bad-response')
  if (isObject(body.base_resp)) {
    const code = numberValue(body.base_resp.status_code)
    if (code !== undefined && code !== 0) {
      const detail = typeof body.base_resp.status_msg === 'string' ? body.base_resp.status_msg : undefined
      if (code === 1016 || code === 1003) return fail('invalid-key', { detail })
      return fail('bad-response', { detail })
    }
  }
  const list = Array.isArray(body.model_remains) ? body.model_remains : []
  const item = list.find((entry) => isObject(entry) && entry.model_name === 'general')
  if (!isObject(item)) return fail('no-plan')

  const windows: AiUsageWindow[] = []
  const intervalStatus = numberValue(item.current_interval_status)
  if (intervalStatus !== 3) {
    let used = percentValue(item.current_interval_used_percent)
    if (used === undefined) {
      const remaining = numberValue(item.current_interval_remaining_percent)
      if (remaining !== undefined) used = 100 - remaining
    }
    pushWindow(windows, windowOf(FIVE_HOUR, used, timestampValue(item.end_time)))
  }
  const weeklyStatus = numberValue(item.current_weekly_status)
  if (weeklyStatus !== 3) {
    let used = percentValue(item.current_weekly_used_percent)
    if (used === undefined) {
      const remaining = numberValue(item.current_weekly_remaining_percent)
      if (remaining !== undefined) used = 100 - remaining
    }
    pushWindow(windows, windowOf(WEEKLY, used, timestampValue(item.weekly_end_time)))
  }
  if (windows.length === 0) return fail('no-plan')
  return success('minimax-plan', { windows })
}

/* ── 302.AI：GET /dashboard/balance ─────────────────────────── */

export function parse302AiUsage(body: unknown): AiUsageResult {
  if (!isObject(body) || !isObject(body.data)) return fail('bad-response')
  const remaining = numberValue(body.data.balance)
  if (remaining === undefined) return fail('bad-response', { detail: detailFromBody(body) })
  return success('302ai-balance', { balances: [{ currency: 'PTC', remaining }] })
}

async function runAdapter(adapter: string, apiKey: string): Promise<AiUsageResult> {
  const bearer = { Authorization: `Bearer ${apiKey}` }
  const authJson = { ...bearer, 'Content-Type': 'application/json' }

  const finish = (reply: FetchOutcome, parse: (body: unknown) => AiUsageResult): AiUsageResult => {
    if (!reply.ok) return fail(reply.code, { ...(reply.status === undefined ? {} : { status: reply.status }), ...(reply.detail ? { detail: reply.detail } : {}) })
    try { return parse(reply.body) } catch { return fail('bad-response') }
  }

  switch (adapter) {
    case 'deepseek-balance': {
      return finish(await requestJson('https://api.deepseek.com/user/balance', bearer), parseDeepSeekUsage)
    }
    case 'moonshot-balance': {
      return finish(await requestJson('https://api.moonshot.cn/v1/users/me/balance', bearer), parseMoonshotUsage)
    }
    case 'stepfun-balance': {
      return finish(await requestJson('https://api.stepfun.com/v1/accounts', bearer), parseStepFunUsage)
    }
    case 'zhipu-balance': {
      return finish(await requestJson('https://open.bigmodel.cn/api/biz/account/query-customer-account-report', {
        Authorization: apiKey,
        'Accept-Language': 'en-US,en',
      }), parseZhipuBalanceUsage)
    }
    case 'zhipu-plan': {
      return finish(await requestJson('https://open.bigmodel.cn/api/monitor/usage/quota/limit', {
        Authorization: apiKey,
        'Content-Type': 'application/json',
        'Accept-Language': 'en-US,en',
      }), parseZhipuPlanUsage)
    }
    case 'mimo-balance': {
      return finish(await requestJson('https://api.xiaomimimo.com/v1/platform/balance', bearer), parseMimoBalanceUsage)
    }
    case 'mimo-token-plan': {
      return finish(await requestJson('https://token-plan-cn.xiaomimimo.com/v1/platform/token_plan', bearer), parseMimoTokenPlanUsage)
    }
    case 'kimi-plan': {
      return finish(await requestJson('https://api.kimi.com/coding/v1/usages', bearer), parseKimiPlanUsage)
    }
    case 'minimax-plan': {
      return finish(await requestJson('https://api.minimax.cn/backend/account/token_plan/remains_percent', authJson), parseMiniMaxPlanUsage)
    }
    case '302ai-balance': {
      return finish(await requestJson('https://api.302.ai/dashboard/balance', bearer), parse302AiUsage)
    }
    default:
      return fail('unsupported')
  }
}

/** 由主进程调用；credential 只留在主进程，不进入渲染层。 */
export async function queryAiChannelUsage(channel: { baseUrl: string }, credential: string | null): Promise<AiUsageResult> {
  const adapter = detectUsageAdapter(channel.baseUrl)
  if (!adapter) return fail('unsupported')
  const key = credential?.trim()
  if (!key) return fail('no-credential')
  return runAdapter(adapter, key)
}
