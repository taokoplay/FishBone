'use strict'

// After tsc (pnpm build / typecheck): node scripts/verify-ai-usage.cjs
const assert = require('node:assert/strict')
const path = require('node:path')

const {
  detectUsageAdapter,
  queryAiChannelUsage,
  parse302AiUsage,
  parseDeepSeekUsage,
  parseKimiPlanUsage,
  parseMimoBalanceUsage,
  parseMimoTokenPlanUsage,
  parseMiniMaxPlanUsage,
  parseMoonshotUsage,
  parseStepFunUsage,
  parseZhipuBalanceUsage,
  parseZhipuPlanUsage,
} = require(path.join(__dirname, '../dist/main/ai-usage.js'))

/* Adapter detection: exact host/path whitelist, HTTPS only. */
const cases = [
  ['https://api.deepseek.com', 'deepseek-balance'],
  ['https://api.moonshot.cn/v1', 'moonshot-balance'],
  ['https://api.stepfun.com/v1', 'stepfun-balance'],
  ['https://open.bigmodel.cn/api/paas/v4', 'zhipu-balance'],
  ['https://open.bigmodel.cn/api/coding/paas/v4', 'zhipu-plan'],
  ['https://api.xiaomimimo.com/v1', 'mimo-balance'],
  ['https://token-plan-cn.xiaomimimo.com/v1', 'mimo-token-plan'],
  ['https://api.kimi.com/coding/v1', 'kimi-plan'],
  ['https://api.minimax.cn/anthropic/v1', 'minimax-plan'],
  ['https://api.302.ai/v1', '302ai-balance'],
]
for (const [baseUrl, expected] of cases) assert.equal(detectUsageAdapter(baseUrl), expected, 'adapter: ' + baseUrl)
assert.equal(detectUsageAdapter('https://api.example.com/v1'), null)
assert.equal(detectUsageAdapter('http://api.deepseek.com'), null, 'https only')
assert.equal(detectUsageAdapter('https://api.deepseek.com.example.com'), null)
assert.equal(detectUsageAdapter('https://api.kimi.com/v1'), null, 'kimi balance is not coding plan')
assert.equal(detectUsageAdapter('https://api.minimax.io/anthropic/v1'), null, 'not part of the CN first pass')

/* DeepSeek: multi-currency wallets, empty wallets hidden when another has balance. */
let result = parseDeepSeekUsage({
  is_available: true,
  balance_infos: [
    { currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00' },
    { currency: 'USD', total_balance: '0.00', granted_balance: '0.00', topped_up_balance: '0.00' },
  ],
})
assert.equal(result.ok, true)
assert.deepEqual(result.usage.balances, [{ currency: 'CNY', remaining: 110, granted: 10, toppedUp: 100 }])
result = parseDeepSeekUsage({
  balance_infos: [
    { currency: 'CNY', total_balance: '0' },
    { currency: 'USD', total_balance: '1.25' },
  ],
})
assert.equal(result.usage.balances.length, 1)
assert.equal(result.usage.balances[0].currency, 'USD')
assert.equal(parseDeepSeekUsage({}).ok, false)

/* Moonshot / Kimi account balance. */
result = parseMoonshotUsage({ code: 0, data: { available_balance: 49.58894, voucher_balance: 46.58893, cash_balance: 3.00001 } })
assert.equal(result.ok, true)
assert.equal(result.usage.balances[0].remaining, 49.58894)
assert.equal(result.usage.balances[0].voucher, 46.58893)
assert.equal(parseMoonshotUsage({ code: 1, message: 'bad' }).ok, false)

/* StepFun balance. */
result = parseStepFunUsage({ balance: 12.5, total_cash_balance: 10, total_voucher_balance: 2.5 })
assert.equal(result.ok, true)
assert.equal(result.usage.balances[0].remaining, 12.5)
assert.equal(result.usage.balances[0].currency, 'CNY')

/* Zhipu pay-as-you-go account balance. */
result = parseZhipuBalanceUsage({ success: true, data: { availableBalance: 42.5 } })
assert.equal(result.ok, true)
assert.equal(result.usage.balances[0].remaining, 42.5)
assert.equal(parseZhipuBalanceUsage({ success: false, msg: 'bad key' }).ok, false)

/* Zhipu Coding Plan: TOKENS_LIMIT / CREDIT_LIMIT, window classification by unit. */
result = parseZhipuPlanUsage({
  code: 200,
  success: true,
  data: {
    level: 'pro',
    limits: [
      { type: 'TIME_LIMIT', unit: 5, percentage: 1, nextResetTime: 1_792_637_746_983 },
      { type: 'TOKENS_LIMIT', unit: 3, percentage: 44, nextResetTime: 1_790_709_437_300 },
      { type: 'TOKENS_LIMIT', unit: 6, percentage: 53, nextResetTime: 1_791_000_000_000 },
    ],
  },
})
assert.equal(result.ok, true)
assert.deepEqual(result.usage.windows.map((item) => [item.id, item.usedPercent]), [['fiveHour', 44], ['weekly', 53]])
result = parseZhipuPlanUsage({ success: true, data: { limits: [{ type: 'CREDIT_LIMIT', unit: 3, percentage: 7 }] } })
assert.equal(result.ok, true)
assert.equal(result.usage.windows[0].usedPercent, 7)
assert.equal(parseZhipuPlanUsage({ success: false, msg: '当前用户不存在coding plan' }).code, 'no-plan')

/* Xiaomi MiMo pay-as-you-go balance. */
result = parseMimoBalanceUsage({ balance_infos: [{ currency: 'CNY', total_available: '20.00', frozen_balance: '2.50' }] })
assert.equal(result.ok, true)
assert.equal(result.usage.balances[0].remaining, 17.5)

/* Xiaomi MiMo Token Plan credits + period end. */
result = parseMimoTokenPlanUsage({
  quota: { total_credits: 1000, used_credits: 200, remaining_credits: 800 },
  period: { start_at: '2026-12-01 00:00:00', end_at: '2027-01-01 00:00:00' },
})
assert.equal(result.ok, true)
assert.equal(result.usage.windows[0].id, 'credits')
assert.equal(result.usage.windows[0].usedPercent, 20)
assert.equal(result.usage.windows[0].remaining, 800)
assert.equal(result.usage.windows[0].total, 1000)
assert.equal(result.usage.windows[0].unit, 'credits')
assert.equal(result.usage.windows[0].resetsAt, Date.UTC(2027, 0, 1, 0, 0, 0))

/* Kimi For Coding: limits[] + usage{} + ratio payload usages{}. */
result = parseKimiPlanUsage({
  limits: [{ detail: { limit: '100', remaining: '91', resetTime: '2026-12-18T12:51:16Z' } }],
  usages: {
    limit_5h: { used_ratio: 0.0892, reset_time: '2026-12-18T12:51:16Z' },
    limit_7d: { used_ratio: 0.25, reset_time: '2026-12-21T12:00:00Z' },
    limit_month_total: { used_ratio: 0.5 },
  },
})
assert.equal(result.ok, true)
assert.deepEqual(result.usage.windows.map((item) => item.id), ['fiveHour', 'weekly', 'monthly'])
assert.equal(result.usage.windows[0].usedPercent, 9)
assert.equal(result.usage.windows[1].usedPercent, 25)
assert.equal(result.usage.windows[2].usedPercent, 50)

/* MiniMax M Plan: current string-percent shape and legacy remaining-percent shape. */
result = parseMiniMaxPlanUsage({
  model_remains: [
    { model_name: 'general', current_interval_used_percent: '8%', current_interval_status: 1, end_time: 1_796_731_215_319, current_weekly_used_percent: '19%', current_weekly_status: 1, weekly_end_time: 1_797_274_352_477 },
    { model_name: 'video', current_interval_used_percent: '100%' },
  ],
  base_resp: { status_code: 0, status_msg: 'success' },
})
assert.equal(result.ok, true)
assert.deepEqual(result.usage.windows.map((item) => item.usedPercent), [8, 19])
result = parseMiniMaxPlanUsage({
  model_remains: [{ model_name: 'general', current_interval_remaining_percent: 98, current_weekly_remaining_percent: 95, current_weekly_status: 1 }],
  base_resp: { status_code: 0 },
})
assert.equal(result.ok, true)
assert.deepEqual(result.usage.windows.map((item) => item.usedPercent), [2, 5])
assert.equal(parseMiniMaxPlanUsage({ base_resp: { status_code: 1016, status_msg: 'invalid api key' } }).code, 'invalid-key')

/* 302.AI balance. */
result = parse302AiUsage({ data: { balance: '1.01' } })
assert.equal(result.ok, true)
assert.deepEqual(result.usage.balances, [{ currency: 'PTC', remaining: 1.01 }])

;(async () => {
  assert.equal((await queryAiChannelUsage({ baseUrl: 'https://api.deepseek.com' }, null)).code, 'no-credential')
  assert.equal((await queryAiChannelUsage({ baseUrl: 'https://api.example.com/v1' }, 'sk-probe')).code, 'unsupported')
  console.log('ai usage adapters: domestic balance / plan parsers OK')
})()
