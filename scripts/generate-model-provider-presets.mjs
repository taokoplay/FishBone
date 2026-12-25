#!/usr/bin/env node
/**
 * 从 models.dev 官方快照生成 FishBone 的「模型渠道 → 服务商预设」。
 *
 * 数据源：@opencode-ai/models/snapshot（MIT，https://models.dev）。快照随依赖锁定，
 * 生成结果随仓库提交，渲染层不加载 9MB 的全量目录，也没有运行时网络依赖。
 *
 *   pnpm generate:model-presets          重新生成
 *   pnpm verify:model-presets            校验生成文件与当前快照一致
 *
 * 只收录 FishBone 当前协议（OpenAI Chat / OpenAI Responses / Anthropic / Gemini）可直接配置、
 * 且提供公开 API 地址的服务商；Azure / Bedrock / Vertex 等需要专用认证或部署地址的未收录。
 * 每家服务商带最多 6 个常用对话模型（每个家族取最新一个），用户仍可在表单中自行增删。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { generatedAt, providers as catalogProviders } from '@opencode-ai/models/snapshot'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const TARGET = path.resolve(SCRIPT_DIR, '../src/shared/model-provider-presets.generated.ts')
const LOGO_DIR = path.resolve(SCRIPT_DIR, '../src/renderer/public/provider-logos')
const MODELS_DIR = path.resolve(SCRIPT_DIR, '../src/renderer/public/provider-models')

/** 与 FishBone 的四类接口协议对应的 models.dev adapter。 */
const ADAPTER_PROTOCOLS = {
  '@ai-sdk/openai-compatible': 'openai-chat',
  '@ai-sdk/openai': 'openai-responses',
  '@ai-sdk/anthropic': 'anthropic',
  '@ai-sdk/google': 'gemini',
}

/**
 * 这些服务商使用专用 SDK 包，但官方提供 OpenAI 兼容（或对应协议）的公开接口。
 * 地址来自官方文档 / PI-Desktop 的内置供应商列表（2026-12-24 核对）。
 */
const EXTRA_COMPATIBLE = {
  openrouter: { protocol: 'openai-chat', baseUrl: 'https://openrouter.ai/api/v1' },
  groq: { protocol: 'openai-chat', baseUrl: 'https://api.groq.com/openai/v1' },
  xai: { protocol: 'openai-chat', baseUrl: 'https://api.x.ai/v1' },
  mistral: { protocol: 'openai-chat', baseUrl: 'https://api.mistral.ai/v1' },
  togetherai: { protocol: 'openai-chat', baseUrl: 'https://api.together.xyz/v1' },
  cerebras: { protocol: 'openai-chat', baseUrl: 'https://api.cerebras.ai/v1' },
  deepinfra: { protocol: 'openai-chat', baseUrl: 'https://api.deepinfra.com/v1/openai' },
  vercel: { protocol: 'openai-chat', baseUrl: 'https://ai-gateway.vercel.sh/v1' },
  aihubmix: { protocol: 'openai-chat', baseUrl: 'https://aihubmix.com/v1' },
}

/** models.dev 的 api 字段缺省时，使用官方文档里的固定地址。 */
const BASE_URL_FALLBACKS = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  google: 'https://generativelanguage.googleapis.com/v1beta',
  ...Object.fromEntries(Object.entries(EXTRA_COMPATIBLE).map(([id, preset]) => [id, preset.baseUrl])),
}

/** 常用服务商排在预设列表前面，也作为下拉菜单的首屏。 */
const FEATURED = [
  'openai', 'anthropic', 'google', 'deepseek', 'openrouter', 'xai', 'alibaba-cn', 'moonshotai-cn',
  'zhipuai', 'minimax-cn', 'siliconflow-cn', 'volcengine', 'groq', 'mistral', 'togetherai', 'fireworks-ai',
  'cerebras', 'nvidia', 'huggingface', 'github-copilot', 'vercel', 'opencode', 'lmstudio', 'ollama-local',
  'stepfun', 'xiaomi', 'qiniu-ai', 'modelscope', '302ai', 'aihubmix', 'zai', 'alibaba',
  'moonshotai', 'siliconflow', 'minimax', 'stepfun-ai', 'baseten', 'ollama-cloud', 'tencent-tokenhub',
  'opencode-go', 'perplexity-agent', 'deepinfra',
]

/** 本地推理入口不来自 models.dev 的云端目录，单独补一个。 */
const MANUAL = [
  {
    id: 'ollama-local',
    name: 'Ollama (Local)',
    protocol: 'openai-chat',
    baseUrl: 'http://127.0.0.1:11434/v1',
    models: [],
  },
]

const MAX_MODELS = 6
const NON_CHAT_ID = /(embed|rerank|moderation|whisper|tts|transcri|audio|realtime|\blive\b|speech|image|dall-e|imagen|ocr|guard|deep-research|computer-use)/i
const SPECIAL_ID = /(healthcare|health|medical|clinical|legal|finance|education|research|codex|computer-use|cyber|defensive)/i

function protocolFor(id, provider) {
  if (EXTRA_COMPATIBLE[id]) return EXTRA_COMPATIBLE[id].protocol
  return ADAPTER_PROTOCOLS[provider.npm] ?? null
}

function baseUrlFor(id, provider) {
  const api = typeof provider.api === 'string' ? provider.api.trim() : ''
  if (api && !api.includes('${')) return api.replace(/\/+$/, '')
  return BASE_URL_FALLBACKS[id] ?? null
}

function contextWindowOf(model) {
  const context = Number(model.limit?.context)
  return Number.isFinite(context) && context > 0 ? context : undefined
}

/**
 * 给新渠道预填的常用模型。模型列表可能包含截图、语音、嵌入、医疗/研究等专用模型；
 * 这里和 PI-Desktop 的推荐模型策略一致：只取可对话、按家族去重的最新稳定模型。
 */
function recommendModels(provider) {
  const candidates = Object.values(provider.models ?? {})
    .filter((model) => {
      if (!model?.id || model.status === 'deprecated' || model.deprecated === true) return false
      if (!(model.modalities?.output ?? []).includes('text')) return false
      if (model.tool_call === false) return false
      return !NON_CHAT_ID.test(model.id)
    })

  candidates.sort(compareModels)

  const families = new Set()
  const picked = []
  for (const model of candidates) {
    const family = String(model.family || model.id).toLowerCase()
    if (families.has(family)) continue
    families.add(family)
    picked.push(modelEntry(model))
    if (picked.length >= MAX_MODELS) break
  }
  return picked
}

function modelEntry(model) {
  const entry = { id: model.id, name: model.name || model.id }
  const contextWindow = contextWindowOf(model)
  if (contextWindow !== undefined) entry.contextWindow = contextWindow
  return entry
}

/** 「官方模型」弹窗使用的完整对话模型目录（每个服务商全部文本输出模型，新/常用优先）。 */
function officialModels(provider) {
  if (!provider) return []
  const seen = new Set()
  const sorted = Object.values(provider.models ?? {})
    .filter((model) => (
      model?.id
      && model.status !== 'deprecated'
      && model.deprecated !== true
      && (model.modalities?.output ?? []).includes('text')
    ))
    .sort(compareModels)
  const list = []
  for (const model of sorted) {
    if (seen.has(model.id)) continue
    seen.add(model.id)
    list.push(modelEntry(model))
  }
  return list
}

function modelDemotions(model) {
  return [
    SPECIAL_ID.test(model.id) ? 1 : 0,
    model.tool_call === true ? 0 : 1,
    (model.cost?.output ?? 0) > 100 ? 1 : 0,
    model.status === 'beta' || model.status === 'alpha' || model.experimental === true ? 1 : 0,
  ]
}

function compareModels(left, right) {
  const leftDemoted = modelDemotions(left)
  const rightDemoted = modelDemotions(right)
  for (let index = 0; index < leftDemoted.length; index += 1) {
    if (leftDemoted[index] !== rightDemoted[index]) return leftDemoted[index] - rightDemoted[index]
  }
  const leftDate = left.release_date || left.last_updated || ''
  const rightDate = right.release_date || right.last_updated || ''
  if (leftDate !== rightDate) return leftDate < rightDate ? 1 : -1
  const leftCost = left.cost?.output ?? -1
  const rightCost = right.cost?.output ?? -1
  if (leftCost !== rightCost) return rightCost - leftCost
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
}

function build() {
  const included = []
  const skipped = []

  for (const [id, provider] of Object.entries(catalogProviders)) {
    const protocol = protocolFor(id, provider)
    if (!protocol) { skipped.push(`${id}:adapter`); continue }
    const baseUrl = baseUrlFor(id, provider)
    if (!baseUrl) { skipped.push(`${id}:baseUrl`); continue }
    try {
      const parsed = new URL(baseUrl)
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('protocol')
      if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error('credentials')
    } catch {
      skipped.push(`${id}:invalidUrl`)
      continue
    }
    const models = recommendModels(provider)
    if (models.length === 0) { skipped.push(`${id}:noModels`); continue }
    included.push({ id, name: provider.name || id, protocol, baseUrl, models })
  }

  const byId = new Map(included.map((preset) => [preset.id, preset]))
  for (const manual of MANUAL) byId.set(manual.id, manual)

  const ordered = []
  const used = new Set()
  for (const id of FEATURED) {
    const preset = byId.get(id)
    if (preset && !used.has(id)) {
      ordered.push({ ...preset, featured: true })
      used.add(id)
    }
  }
  const rest = [...byId.values()].filter((preset) => !used.has(preset.id))
  rest.sort((left, right) => left.name.localeCompare(right.name, 'en') || left.id.localeCompare(right.id))
  ordered.push(...rest)

  const presets = ordered.map((preset) => (
    existsSync(path.join(LOGO_DIR, `${preset.id}.svg`)) ? { ...preset, logo: preset.id } : preset
  ))
  const missingLogos = presets.filter((preset) => !preset.logo).map((preset) => preset.id)
  const modelCatalogs = new Map()
  for (const preset of presets) {
    const provider = catalogProviders[preset.id]
    if (provider) modelCatalogs.set(preset.id, officialModels(provider))
  }
  return { presets, skipped, included: included.length, missingLogos, modelCatalogs }
}

function render(presets) {
  const rows = presets.map((preset) => `  ${JSON.stringify(preset)},`).join('\n')
  return [
    '// AUTO-GENERATED by scripts/generate-model-provider-presets.mjs. Do not edit by hand.',
    `// Source: models.dev snapshot via @opencode-ai/models (MIT) - generatedAt ${generatedAt}. See NOTICE-models-dev.md.`,
    "import type { ModelProviderPreset } from './ai-config'",
    '',
    `export const MODEL_PROVIDER_CATALOG_GENERATED_AT = ${JSON.stringify(generatedAt)}`,
    '',
    'export const MODEL_PROVIDER_PRESETS: readonly ModelProviderPreset[] = [',
    rows,
    ']',
    '',
  ].join('\n')
}

const { presets, skipped, included, missingLogos, modelCatalogs } = build()
const output = render(presets)
const check = process.argv.includes('--check')
const outputs = new Map([[TARGET, output]])
for (const [id, list] of modelCatalogs) {
  outputs.set(path.join(MODELS_DIR, `${id}.json`), JSON.stringify(list))
}
const expectedModelFiles = new Set([...modelCatalogs.keys()].map((id) => `${id}.json`))
const currentModelFiles = existsSync(MODELS_DIR) ? readdirSync(MODELS_DIR).filter((name) => name.endsWith('.json')) : []
const totalCatalogModels = [...modelCatalogs.values()].reduce((total, list) => total + list.length, 0)

if (check) {
  let stale = false
  for (const [file, content] of outputs) {
    const current = existsSync(file) ? readFileSync(file, 'utf8') : ''
    if (current !== content) {
      console.error('Out of date: ' + path.relative(SCRIPT_DIR, file))
      stale = true
    }
  }
  for (const name of currentModelFiles) {
    if (!expectedModelFiles.has(name)) {
      console.error('Stale model catalog: ' + name)
      stale = true
    }
  }
  if (stale) {
    console.error('Model provider presets are out of date. Run: pnpm generate:model-presets')
    process.exit(1)
  }
  console.log(`Model provider presets: up to date (${presets.length} providers, ${modelCatalogs.size} model catalogs / ${totalCatalogModels} models, snapshot ${generatedAt})`)
} else {
  writeFileSync(TARGET, output)
  mkdirSync(MODELS_DIR, { recursive: true })
  for (const [file, content] of outputs) {
    if (file !== TARGET) writeFileSync(file, content)
  }
  for (const name of currentModelFiles) {
    if (!expectedModelFiles.has(name)) rmSync(path.join(MODELS_DIR, name), { force: true })
  }
  const featured = presets.filter((preset) => preset.featured).length
  console.log(`Wrote ${presets.length} provider presets (${featured} featured, ${included} from models.dev, ${skipped.length} skipped) at ${generatedAt}`)
  console.log(`Wrote ${modelCatalogs.size} provider model catalogs (${totalCatalogModels} chat models)`)
  if (missingLogos.length) console.warn(`Missing provider logos (${missingLogos.length}): ${missingLogos.join(', ')}`)
  const reasonCounts = new Map()
  for (const reason of skipped) {
    const kind = reason.split(':').pop()
    reasonCounts.set(kind, (reasonCounts.get(kind) ?? 0) + 1)
  }
  console.log('Skipped:', Object.fromEntries([...reasonCounts.entries()].sort((a, b) => b[1] - a[1])))
}
