/**
 * 设置 → 模型渠道：AI 模型渠道与媒体服务的共享契约。
 * 主进程把配置落在 userData/ai-config.json；凭据只以密文保存，不进入公开快照。
 */
import {
  MODEL_PROVIDER_CATALOG_GENERATED_AT as GENERATED_CATALOG_GENERATED_AT,
  MODEL_PROVIDER_PRESETS as GENERATED_MODEL_PROVIDER_PRESETS,
} from './model-provider-presets.generated'

/** 模型渠道支持的接口协议。 */
export const AI_MODEL_PROTOCOLS = ['openai-chat', 'openai-responses', 'anthropic', 'gemini'] as const
export type AiModelProtocol = (typeof AI_MODEL_PROTOCOLS)[number]

export interface AiModelEntry {
  id: string
  /** 展示名称；保存时为空会回落为模型 ID。 */
  name: string
  contextWindow?: number
}

/** 新建模型渠道时可一键套用的服务商预设（数据来自 models.dev 快照）。 */
export interface ModelProviderPreset {
  id: string
  name: string
  protocol: AiModelProtocol
  baseUrl: string
  models: AiModelEntry[]
  /** 内置的 models.dev logo 资源 id（对应 renderer/public/provider-logos/{logo}.svg）。 */
  logo?: string
  /** 常用服务商排在预设列表前面。 */
  featured?: boolean
}

export interface AiModelChannel {
  id: string
  name: string
  protocol: AiModelProtocol
  baseUrl: string
  enabled: boolean
  models: AiModelEntry[]
  credentialConfigured: boolean
}

/** 渠道级用量：服务商们的额度通常是账号 / Key 级，不是单个模型独立额度。 */
export type AiUsageWindowId = 'fiveHour' | 'weekly' | 'monthly' | 'credits'

export interface AiUsageBalance {
  currency: string
  remaining: number
  granted?: number
  toppedUp?: number
  voucher?: number
  cash?: number
}

export interface AiUsageWindow {
  id: AiUsageWindowId
  /** 已用百分比 0-100；与 remainingPercent 二选一，渲染时按实际提供的字段展示。 */
  usedPercent?: number
  remainingPercent?: number
  /** 有明确总额的单位额度（目前用于套餐积分）。 */
  remaining?: number
  total?: number
  unit?: 'credits'
  resetsAt?: number
}

export interface AiChannelUsage {
  adapter: string
  fetchedAt: number
  balances?: AiUsageBalance[]
  windows?: AiUsageWindow[]
}

export type AiUsageErrorCode =
  | 'unsupported'
  | 'unavailable'
  | 'no-credential'
  | 'not-found'
  | 'invalid-key'
  | 'no-plan'
  | 'timeout'
  | 'network'
  | 'http-error'
  | 'bad-response'

export type AiUsageResult =
  | { ok: true; usage: AiChannelUsage }
  | { ok: false; code: AiUsageErrorCode; status?: number; detail?: string }

export const MEDIA_KINDS = ['image', 'video', 'audio'] as const
export type MediaKind = (typeof MEDIA_KINDS)[number]

export const MEDIA_PROVIDER_IDS = ['openai', 'minimax', 'xiaomi', 'dreamina', 'comfyui', 'libtv'] as const
export type MediaProviderId = (typeof MEDIA_PROVIDER_IDS)[number]

export type MediaTransport = 'http' | 'cli' | 'mcp'
export type MediaAuthKind = 'none' | 'bearer' | 'header'

export interface MediaModelEntry {
  id: string
  /** 展示名称；保存时为空会回落为模型 ID。 */
  name: string
  kind: MediaKind
}

export interface MediaProfile {
  id: string
  name: string
  provider: MediaProviderId
  enabled: boolean
  baseUrl: string
  models: MediaModelEntry[]
  /** 该服务自己的默认模型；空字符串表示不设置。 */
  modelId: string
  /** 语音默认音色（小米 MiMo 默认 mimo_default）。 */
  voice: string
  /** 语音输出格式；可留空。 */
  format: string
  /** 即梦 CLI 路径。 */
  cliPath: string
  comfyUser: string
  authKind: MediaAuthKind
  headerName: string
  credentialConfigured: boolean
}

export interface MediaProviderPreset {
  id: MediaProviderId
  kinds: readonly MediaKind[]
  transport: MediaTransport
  defaultBaseUrl: string
  defaultModels: readonly MediaModelEntry[]
  defaultAuthKind: MediaAuthKind
  allowsCredential: boolean
  defaultVoice: string
}

const model = (id: string, name: string, kind: MediaKind): MediaModelEntry => ({ id, name, kind })

/**
 * 媒体服务预设，参考 PI-Desktop 的 AI 媒体服务插件（bone.aimedia.services）
 * 的供应商目录与默认模型。默认模型只是配置起点，不代表账号一定可用。
 */
export const MEDIA_PROVIDER_PRESETS: readonly MediaProviderPreset[] = [
  {
    id: 'openai',
    kinds: ['image'],
    transport: 'http',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModels: [
      model('gpt-image-2', 'GPT Image 2', 'image'),
      model('gpt-image-2.5-flare', 'GPT Image 2.5 Flare', 'image'),
      model('gpt-image-2.5-sunburst', 'GPT Image 2.5 Sunburst', 'image'),
      model('gpt-image-2.5', 'GPT Image 2.5', 'image'),
      model('gpt-image-1', 'GPT Image 1', 'image'),
      model('gpt-image-1-mini', 'GPT Image 1 mini', 'image'),
      model('dall-e-3', 'DALL·E 3', 'image'),
      model('dall-e-2', 'DALL·E 2', 'image'),
    ],
    defaultAuthKind: 'bearer',
    allowsCredential: true,
    defaultVoice: '',
  },
  {
    id: 'minimax',
    kinds: ['image', 'video', 'audio'],
    transport: 'http',
    defaultBaseUrl: 'https://api.minimax.cn/v1',
    defaultModels: [
      model('image-01', 'image-01', 'image'),
      model('MiniMax-Hailuo-2.3', 'MiniMax-Hailuo-2.3', 'video'),
      model('speech-2.6-hd', 'speech-2.6-hd', 'audio'),
    ],
    defaultAuthKind: 'bearer',
    allowsCredential: true,
    defaultVoice: '',
  },
  {
    id: 'xiaomi',
    kinds: ['audio'],
    transport: 'http',
    defaultBaseUrl: 'https://api.xiaomimimo.com/v1',
    defaultModels: [model('mimo-v2.5-tts', 'mimo-v2.5-tts', 'audio')],
    defaultAuthKind: 'bearer',
    allowsCredential: true,
    defaultVoice: 'mimo_default',
  },
  {
    id: 'dreamina',
    kinds: ['image', 'video'],
    transport: 'cli',
    defaultBaseUrl: '',
    defaultModels: [model('5.0', '5.0', 'image'), model('seedance2.0', 'seedance2.0', 'video')],
    defaultAuthKind: 'none',
    allowsCredential: false,
    defaultVoice: '',
  },
  {
    id: 'comfyui',
    kinds: ['image', 'video', 'audio'],
    transport: 'http',
    defaultBaseUrl: 'http://127.0.0.1:8188',
    defaultModels: [],
    defaultAuthKind: 'none',
    allowsCredential: true,
    defaultVoice: '',
  },
  {
    id: 'libtv',
    kinds: ['image', 'video'],
    transport: 'mcp',
    defaultBaseUrl: 'https://mcp.liblib.tv/mcp',
    defaultModels: [],
    defaultAuthKind: 'none',
    allowsCredential: false,
    defaultVoice: '',
  },
]

export function mediaProviderPreset(id: MediaProviderId): MediaProviderPreset | undefined {
  return MEDIA_PROVIDER_PRESETS.find((preset) => preset.id === id)
}

export function isMediaKind(value: unknown): value is MediaKind {
  return typeof value === 'string' && (MEDIA_KINDS as readonly string[]).includes(value)
}

export function isMediaProviderId(value: unknown): value is MediaProviderId {
  return typeof value === 'string' && (MEDIA_PROVIDER_IDS as readonly string[]).includes(value)
}

export function isAiModelProtocol(value: unknown): value is AiModelProtocol {
  return typeof value === 'string' && (AI_MODEL_PROTOCOLS as readonly string[]).includes(value)
}

export const MODEL_PROVIDER_PRESETS: readonly ModelProviderPreset[] = GENERATED_MODEL_PROVIDER_PRESETS
export const MODEL_PROVIDER_CATALOG_GENERATED_AT = GENERATED_CATALOG_GENERATED_AT

const MODEL_PROVIDER_BY_ID = new Map(MODEL_PROVIDER_PRESETS.map((preset) => [preset.id, preset]))
const MODEL_PROVIDER_BY_BASE_URL = new Map<string, ModelProviderPreset>()
for (const preset of MODEL_PROVIDER_PRESETS) {
  const key = preset.baseUrl.replace(/\/+$/, '')
  if (!MODEL_PROVIDER_BY_BASE_URL.has(key)) MODEL_PROVIDER_BY_BASE_URL.set(key, preset)
}

export function modelProviderPreset(id: string): ModelProviderPreset | undefined {
  return MODEL_PROVIDER_BY_ID.get(id)
}

/** 已保存的渠道不一定保留预设名称；按地址回查，用来显示对应的服务商 logo。 */
export function modelProviderPresetByBaseUrl(baseUrl: string): ModelProviderPreset | undefined {
  return MODEL_PROVIDER_BY_BASE_URL.get(baseUrl.trim().replace(/\/+$/, ''))
}

export interface MediaDefaults {
  image: string | null
  video: string | null
  audio: string | null
}

/** 公开快照：不含任何明文或密文凭据。 */
export interface AiConfigSnapshot {
  revision: number
  modelChannels: AiModelChannel[]
  mediaProfiles: MediaProfile[]
  mediaDefaults: MediaDefaults
}

export type AiCredentialUpdate =
  | { action: 'preserve' }
  | { action: 'clear' }
  | { action: 'replace'; value: string }

export interface SaveModelChannelInput {
  expectedRevision: number
  /** 新建时不传；编辑时传已有渠道 ID。 */
  id?: string
  name: string
  protocol: string
  baseUrl: string
  enabled: boolean
  models: AiModelEntry[]
  credential?: AiCredentialUpdate
}

export interface SaveMediaProfileInput {
  expectedRevision: number
  id?: string
  name: string
  provider: string
  enabled: boolean
  baseUrl: string
  models: MediaModelEntry[]
  modelId: string
  voice: string
  format: string
  cliPath: string
  comfyUser: string
  authKind: string
  headerName: string
  credential?: AiCredentialUpdate
}

export interface DeleteAiEntryInput {
  expectedRevision: number
  id: string
}

export interface SetMediaDefaultsInput {
  expectedRevision: number
  mediaDefaults: MediaDefaults
}

export type AiConfigErrorCode =
  | 'invalid'
  | 'conflict'
  | 'not-found'
  | 'corrupt'
  | 'storage-failed'
  | 'credential-failed'

export type AiConfigResult =
  | { ok: true; snapshot: AiConfigSnapshot }
  | { ok: false; code: AiConfigErrorCode }
