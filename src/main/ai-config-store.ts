import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { isIP } from 'node:net'
import path from 'node:path'
import {
  isAiModelProtocol,
  isMediaKind,
  isMediaProviderId,
  mediaProviderPreset,
  MEDIA_KINDS,
  type AiConfigErrorCode,
  type AiConfigResult,
  type AiConfigSnapshot,
  type AiCredentialUpdate,
  type AiModelChannel,
  type AiModelEntry,
  type MediaAuthKind,
  type MediaDefaults,
  type MediaKind,
  type MediaModelEntry,
  type MediaProfile,
  type MediaProviderPreset,
} from '../shared/ai-config'

/**
 * 模型渠道配置存储：userData/ai-config.json。
 *
 * 与 PI-Desktop 的 AI 媒体服务插件一致：凭据不进入公开快照，仅保存密文；
 * 快照只告诉界面“是否已设置”。写入前先校验全部字段，成功后整体原子替换，
 * 并通过 revision 拒绝基于过期快照的保存。
 */

interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
}

export interface AiConfigStoreOptions {
  dir: string
  safeStorage: SafeStorageLike
}

interface StoredModelChannel extends Omit<AiModelChannel, 'credentialConfigured'> {
  /** s1:/l1: 开头的密文；不写明文。 */
  credential?: string
}

interface StoredMediaProfile extends Omit<MediaProfile, 'credentialConfigured'> {
  credential?: string
}

interface StoredAiConfig {
  version: number
  revision: number
  modelChannels: StoredModelChannel[]
  mediaProfiles: StoredMediaProfile[]
  mediaDefaults: MediaDefaults
}

const STORAGE_VERSION = 1
const MAX_ENTRIES = 32
const MAX_MODELS = 100
const MAX_KEY_LENGTH = 8192
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/
const ENTITY_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const HEADER_NAME = /^(?:x-[a-z0-9-]+|authorization)$/i
const BLOCKED_HOSTS = new Set([
  'metadata', 'metadata.google.internal', 'instance-data', '169.254.169.254',
  '100.100.100.200', '0.0.0.0', '::', '[::]', 'fd00:ec2::254',
])

function invalid(): never {
  throw new Error('invalid-ai-config')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) invalid()
  return value
}

/** 文本字段：去掉首尾空白后检查；空值只允许出现在可选字段。 */
function text(value: unknown, max: number, required = true): string {
  if (typeof value !== 'string') invalid()
  const trimmed = value.trim()
  if (required && !trimmed) invalid()
  if (trimmed.length > max || CONTROL_CHARS.test(trimmed)) invalid()
  return trimmed
}

function optionalText(value: unknown, max: number): string {
  if (value === undefined || value === null) return ''
  return text(value, max, false)
}

function entityId(value: unknown): string {
  if (typeof value !== 'string' || !ENTITY_ID.test(value)) invalid()
  return value
}

function expectedRevision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) invalid()
  return value
}

function normalizeBaseUrl(value: unknown): string {
  const raw = text(value, 2048)
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    invalid()
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') invalid()
  if (url.username || url.password || url.search || url.hash || /[?#]/.test(raw)) invalid()
  const host = url.hostname.toLowerCase()
  const ip = host.replace(/^\[|\]$/g, '')
  if (BLOCKED_HOSTS.has(host) || host.endsWith('.') || host.includes('*') || host.includes('metadata') || host.startsWith('instance-data.')) invalid()
  if (isIP(ip) === 4) {
    const [first, second] = ip.split('.').map(Number)
    if (first === 0 || first >= 224 || (first === 169 && second === 254)) invalid()
  }
  if (isIP(ip) === 6 && (ip === '::' || ip === 'fd00:ec2::254' || /^(?:fe[89ab]|ff|::ffff:)/.test(ip))) invalid()
  return raw.replace(/\/+$/, '')
}

function normalizeContextWindow(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > 10_000_000) invalid()
  return value
}

function normalizeModelEntries(value: unknown): AiModelEntry[] {
  if (!Array.isArray(value) || value.length > MAX_MODELS) invalid()
  const seen = new Set<string>()
  return value.map((item) => {
    const raw = asRecord(item)
    const id = text(raw.id, 128)
    if (seen.has(id)) invalid()
    seen.add(id)
    const name = optionalText(raw.name, 128) || id
    const contextWindow = normalizeContextWindow(raw.contextWindow)
    return contextWindow === undefined ? { id, name } : { id, name, contextWindow }
  })
}

function normalizeMediaModels(value: unknown, kinds: readonly MediaKind[]): MediaModelEntry[] {
  if (!Array.isArray(value) || value.length > MAX_MODELS) invalid()
  const seen = new Set<string>()
  return value.map((item) => {
    const raw = asRecord(item)
    const id = text(raw.id, 128)
    if (seen.has(id)) invalid()
    seen.add(id)
    if (!isMediaKind(raw.kind) || !kinds.includes(raw.kind)) invalid()
    return { id, name: optionalText(raw.name, 128) || id, kind: raw.kind }
  })
}

function normalizeCredentialUpdate(value: unknown): AiCredentialUpdate {
  if (value === undefined) return { action: 'preserve' }
  const raw = asRecord(value)
  if (raw.action === 'preserve') return { action: 'preserve' }
  if (raw.action === 'clear') return { action: 'clear' }
  if (raw.action === 'replace') {
    return { action: 'replace', value: text(raw.value, MAX_KEY_LENGTH) }
  }
  invalid()
}

function normalizeChannelFields(raw: Record<string, unknown>): Pick<StoredModelChannel, 'name' | 'protocol' | 'baseUrl' | 'enabled' | 'models'> {
  if (!isAiModelProtocol(raw.protocol)) invalid()
  if (typeof raw.enabled !== 'boolean') invalid()
  return {
    name: text(raw.name, 128),
    protocol: raw.protocol,
    baseUrl: normalizeBaseUrl(raw.baseUrl),
    enabled: raw.enabled,
    models: normalizeModelEntries(raw.models),
  }
}

function normalizeComfyAuth(value: unknown): MediaAuthKind {
  if (value === undefined || value === null || value === '') return 'none'
  if (value === 'none' || value === 'bearer' || value === 'header') return value
  invalid()
}

function normalizeMediaFields(raw: Record<string, unknown>): Omit<StoredMediaProfile, 'id' | 'credential'> {
  if (!isMediaProviderId(raw.provider)) invalid()
  const provider = raw.provider
  const preset: MediaProviderPreset = mediaProviderPreset(provider)!
  if (typeof raw.enabled !== 'boolean') invalid()
  const baseUrl = provider === 'dreamina' ? '' : normalizeBaseUrl(raw.baseUrl)
  const models = normalizeMediaModels(raw.models, preset.kinds)
  const modelId = optionalText(raw.modelId, 128)
  if (modelId && !models.some((item) => item.id === modelId)) invalid()
  let authKind: MediaAuthKind
  let headerName = ''
  if (provider === 'comfyui') {
    authKind = normalizeComfyAuth(raw.authKind)
    if (authKind === 'header') {
      headerName = text(raw.headerName, 80)
      if (!HEADER_NAME.test(headerName)) invalid()
    }
  } else {
    authKind = provider === 'openai' || provider === 'minimax' || provider === 'xiaomi' ? 'bearer' : 'none'
  }
  return {
    name: text(raw.name, 128),
    provider,
    enabled: raw.enabled,
    baseUrl,
    models,
    modelId,
    voice: optionalText(raw.voice, 128),
    format: optionalText(raw.format, 64),
    cliPath: optionalText(raw.cliPath, 2048),
    comfyUser: optionalText(raw.comfyUser, 128),
    authKind,
    headerName,
  }
}

function storedCredential(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || !value || value.length > 100_000) invalid()
  return value
}

function parseStoredChannel(value: unknown): StoredModelChannel {
  const raw = asRecord(value)
  const id = entityId(raw.id)
  const fields = normalizeChannelFields(raw)
  const credential = storedCredential(raw.credential)
  return credential ? { id, ...fields, credential } : { id, ...fields }
}

function parseStoredProfile(value: unknown): StoredMediaProfile {
  const raw = asRecord(value)
  const id = entityId(raw.id)
  const fields = normalizeMediaFields(raw)
  const credential = storedCredential(raw.credential)
  return credential ? { id, ...fields, credential } : { id, ...fields }
}

function profileSupportsKind(profile: Pick<MediaProfile, 'provider'>, kind: MediaKind): boolean {
  return Boolean(mediaProviderPreset(profile.provider)?.kinds.includes(kind))
}

function mediaDefaultValid(profileId: string | null, kind: MediaKind, profiles: StoredMediaProfile[]): boolean {
  if (profileId === null) return true
  const profile = profiles.find((item) => item.id === profileId)
  return Boolean(profile?.enabled && profileSupportsKind(profile, kind))
}

function normalizeStoredDefaults(value: unknown, profiles: StoredMediaProfile[]): MediaDefaults {
  const raw = isRecord(value) ? value : {}
  const pick = (kind: MediaKind): string | null => {
    const candidate = raw[kind]
    if (candidate === undefined || candidate === null) return null
    if (typeof candidate !== 'string' || !mediaDefaultValid(candidate, kind, profiles)) return null
    return candidate
  }
  return { image: pick('image'), video: pick('video'), audio: pick('audio') }
}

function emptyConfig(): StoredAiConfig {
  return {
    version: STORAGE_VERSION,
    revision: 0,
    modelChannels: [],
    mediaProfiles: [],
    mediaDefaults: { image: null, video: null, audio: null },
  }
}

function parseStoredConfig(value: unknown): StoredAiConfig {
  const raw = asRecord(value)
  if (raw.version !== STORAGE_VERSION) invalid()
  const revision = expectedRevision(raw.revision)
  if (!Array.isArray(raw.modelChannels) || raw.modelChannels.length > MAX_ENTRIES) invalid()
  if (!Array.isArray(raw.mediaProfiles) || raw.mediaProfiles.length > MAX_ENTRIES) invalid()
  const modelChannels = raw.modelChannels.map(parseStoredChannel)
  const mediaProfiles = raw.mediaProfiles.map(parseStoredProfile)
  if (new Set(modelChannels.map((item) => item.id)).size !== modelChannels.length) invalid()
  if (new Set(mediaProfiles.map((item) => item.id)).size !== mediaProfiles.length) invalid()
  return {
    version: STORAGE_VERSION,
    revision,
    modelChannels,
    mediaProfiles,
    mediaDefaults: normalizeStoredDefaults(raw.mediaDefaults, mediaProfiles),
  }
}

function publicChannel(channel: StoredModelChannel): AiModelChannel {
  const { credential, ...rest } = channel
  return { ...rest, models: rest.models.map((model) => ({ ...model })), credentialConfigured: Boolean(credential) }
}

function publicProfile(profile: StoredMediaProfile): MediaProfile {
  const { credential, ...rest } = profile
  return { ...rest, models: rest.models.map((model) => ({ ...model })), credentialConfigured: Boolean(credential) }
}

function publicSnapshot(config: StoredAiConfig): AiConfigSnapshot {
  return {
    revision: config.revision,
    modelChannels: config.modelChannels.map(publicChannel),
    mediaProfiles: config.mediaProfiles.map(publicProfile),
    mediaDefaults: { ...config.mediaDefaults },
  }
}

/* ── 凭据加密 ─────────────────────────────────────────────────────────── */

function localCipher(dir: string) {
  const file = path.join(dir, 'ai-config.key')
  let key: Buffer | undefined
  function readKey(): Buffer {
    try {
      const existing = fs.readFileSync(file)
      if (existing.length === 32) return existing
    } catch { /* 首次使用创建密钥 */ }
    fs.mkdirSync(dir, { recursive: true })
    const next = randomBytes(32)
    fs.writeFileSync(file, next, { mode: 0o600 })
    try { fs.chmodSync(file, 0o600) } catch { /* Windows 不暴露 POSIX 权限位。 */ }
    return next
  }
  const getKey = () => key ??= readKey()
  return {
    seal(value: string): string {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', getKey(), iv)
      const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
      return `l1:${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${data.toString('base64')}`
    },
    unseal(value: string): string {
      const [ivText, tagText, dataText] = value.slice(3).split('.')
      if (!ivText || !tagText || !dataText) throw new Error('invalid ciphertext')
      const decipher = createDecipheriv('aes-256-gcm', getKey(), Buffer.from(ivText, 'base64'))
      decipher.setAuthTag(Buffer.from(tagText, 'base64'))
      return Buffer.concat([decipher.update(Buffer.from(dataText, 'base64')), decipher.final()]).toString('utf8')
    },
  }
}

/** 与 discovery 账号凭据同一策略：优先 Electron safeStorage，不可用时用本机 0600 密钥文件加密。 */
function createCredentialCipher(dir: string, safeStorage: SafeStorageLike) {
  let system: boolean | undefined
  const available = (): boolean => {
    if (system === undefined) {
      try { system = safeStorage.isEncryptionAvailable() } catch { system = false }
    }
    return system
  }
  const fallback = localCipher(dir)
  return {
    seal(value: string): string {
      if (available()) {
        try { return 's1:' + safeStorage.encryptString(value).toString('base64') } catch { /* 回退本机加密 */ }
      }
      return fallback.seal(value)
    },
    unseal(value: string): string {
      if (value.startsWith('s1:')) {
        if (!available()) throw new Error('system credential storage unavailable')
        return safeStorage.decryptString(Buffer.from(value.slice(3), 'base64'))
      }
      if (value.startsWith('l1:')) return fallback.unseal(value)
      throw new Error('invalid credential format')
    },
  }
}

/* ── 输入解析 ─────────────────────────────────────────────────────────── */

interface ParsedChannelInput {
  expectedRevision: number
  id?: string
  fields: Pick<StoredModelChannel, 'name' | 'protocol' | 'baseUrl' | 'enabled' | 'models'>
  credential: AiCredentialUpdate
}

function parseChannelInput(input: unknown): ParsedChannelInput {
  const raw = asRecord(input)
  const id = raw.id === undefined || raw.id === null || raw.id === '' ? undefined : entityId(raw.id)
  return {
    expectedRevision: expectedRevision(raw.expectedRevision),
    ...(id ? { id } : {}),
    fields: normalizeChannelFields(raw),
    credential: normalizeCredentialUpdate(raw.credential),
  }
}

interface ParsedMediaInput {
  expectedRevision: number
  id?: string
  fields: Omit<StoredMediaProfile, 'id' | 'credential'>
  credential: AiCredentialUpdate
}

function parseMediaInput(input: unknown): ParsedMediaInput {
  const raw = asRecord(input)
  const id = raw.id === undefined || raw.id === null || raw.id === '' ? undefined : entityId(raw.id)
  return {
    expectedRevision: expectedRevision(raw.expectedRevision),
    ...(id ? { id } : {}),
    fields: normalizeMediaFields(raw),
    credential: normalizeCredentialUpdate(raw.credential),
  }
}

export class AiConfigStore {
  private readonly file: string
  private readonly cipher: ReturnType<typeof createCredentialCipher>
  private config: StoredAiConfig | null = null
  private loadFailure: AiConfigErrorCode | null = null

  constructor(options: AiConfigStoreOptions) {
    this.file = path.join(options.dir, 'ai-config.json')
    this.cipher = createCredentialCipher(options.dir, options.safeStorage)
  }

  /** 只返回公开快照：凭据仅以 credentialConfigured 表示。 */
  snapshot(): AiConfigResult {
    const state = this.read()
    if (!state.ok) return state
    return { ok: true, snapshot: publicSnapshot(state.config) }
  }

  upsertModelChannel(input: unknown): AiConfigResult {
    const state = this.read()
    if (!state.ok) return state
    let parsed: ParsedChannelInput
    try { parsed = parseChannelInput(input) } catch { return { ok: false, code: 'invalid' } }
    if (parsed.expectedRevision !== state.config.revision) return { ok: false, code: 'conflict' }
    const existingIndex = parsed.id ? state.config.modelChannels.findIndex((item) => item.id === parsed.id) : -1
    if (parsed.id && existingIndex < 0) return { ok: false, code: 'not-found' }
    if (!parsed.id && state.config.modelChannels.length >= MAX_ENTRIES) return { ok: false, code: 'invalid' }
    const existing = existingIndex >= 0 ? state.config.modelChannels[existingIndex] : undefined
    const sealed = this.nextCredential(existing?.credential, parsed.credential)
    if (!sealed.ok) return { ok: false, code: 'credential-failed' }
    const id = parsed.id ?? randomUUID()
    const channel: StoredModelChannel = { id, ...parsed.fields, ...(sealed.credential ? { credential: sealed.credential } : {}) }
    const modelChannels = existingIndex >= 0
      ? state.config.modelChannels.map((item, index) => index === existingIndex ? channel : item)
      : [...state.config.modelChannels, channel]
    return this.commit({ ...state.config, revision: state.config.revision + 1, modelChannels })
  }

  deleteModelChannel(input: unknown): AiConfigResult {
    const state = this.read()
    if (!state.ok) return state
    let parsed: { expectedRevision: number; id: string }
    try {
      const raw = asRecord(input)
      parsed = { expectedRevision: expectedRevision(raw.expectedRevision), id: entityId(raw.id) }
    } catch { return { ok: false, code: 'invalid' } }
    if (parsed.expectedRevision !== state.config.revision) return { ok: false, code: 'conflict' }
    if (!state.config.modelChannels.some((item) => item.id === parsed.id)) return { ok: false, code: 'not-found' }
    const modelChannels = state.config.modelChannels.filter((item) => item.id !== parsed.id)
    return this.commit({ ...state.config, revision: state.config.revision + 1, modelChannels })
  }

  upsertMediaProfile(input: unknown): AiConfigResult {
    const state = this.read()
    if (!state.ok) return state
    let parsed: ParsedMediaInput
    try { parsed = parseMediaInput(input) } catch { return { ok: false, code: 'invalid' } }
    if (parsed.expectedRevision !== state.config.revision) return { ok: false, code: 'conflict' }
    const existingIndex = parsed.id ? state.config.mediaProfiles.findIndex((item) => item.id === parsed.id) : -1
    if (parsed.id && existingIndex < 0) return { ok: false, code: 'not-found' }
    if (!parsed.id && state.config.mediaProfiles.length >= MAX_ENTRIES) return { ok: false, code: 'invalid' }
    const existing = existingIndex >= 0 ? state.config.mediaProfiles[existingIndex] : undefined
    const preset = mediaProviderPreset(parsed.fields.provider)!
    if (parsed.credential.action === 'replace' && !preset.allowsCredential) return { ok: false, code: 'invalid' }
    const sealed = this.nextCredential(existing?.credential, parsed.credential)
    if (!sealed.ok) return { ok: false, code: 'credential-failed' }
    const id = parsed.id ?? randomUUID()
    const profile: StoredMediaProfile = {
      id, ...parsed.fields,
      ...(preset.allowsCredential && sealed.credential ? { credential: sealed.credential } : {}),
    }
    const mediaProfiles = existingIndex >= 0
      ? state.config.mediaProfiles.map((item, index) => index === existingIndex ? profile : item)
      : [...state.config.mediaProfiles, profile]
    const mediaDefaults = {
      image: mediaDefaultValid(state.config.mediaDefaults.image, 'image', mediaProfiles) ? state.config.mediaDefaults.image : null,
      video: mediaDefaultValid(state.config.mediaDefaults.video, 'video', mediaProfiles) ? state.config.mediaDefaults.video : null,
      audio: mediaDefaultValid(state.config.mediaDefaults.audio, 'audio', mediaProfiles) ? state.config.mediaDefaults.audio : null,
    }
    return this.commit({ ...state.config, revision: state.config.revision + 1, mediaProfiles, mediaDefaults })
  }

  deleteMediaProfile(input: unknown): AiConfigResult {
    const state = this.read()
    if (!state.ok) return state
    let parsed: { expectedRevision: number; id: string }
    try {
      const raw = asRecord(input)
      parsed = { expectedRevision: expectedRevision(raw.expectedRevision), id: entityId(raw.id) }
    } catch { return { ok: false, code: 'invalid' } }
    if (parsed.expectedRevision !== state.config.revision) return { ok: false, code: 'conflict' }
    if (!state.config.mediaProfiles.some((item) => item.id === parsed.id)) return { ok: false, code: 'not-found' }
    const mediaProfiles = state.config.mediaProfiles.filter((item) => item.id !== parsed.id)
    const mediaDefaults: MediaDefaults = { image: null, video: null, audio: null }
    for (const kind of MEDIA_KINDS) {
      const candidate = state.config.mediaDefaults[kind]
      mediaDefaults[kind] = mediaDefaultValid(candidate, kind, mediaProfiles) ? candidate : null
    }
    return this.commit({ ...state.config, revision: state.config.revision + 1, mediaProfiles, mediaDefaults })
  }

  setMediaDefaults(input: unknown): AiConfigResult {
    const state = this.read()
    if (!state.ok) return state
    let revision: number
    let mediaDefaults: MediaDefaults
    try {
      const raw = asRecord(input)
      revision = expectedRevision(raw.expectedRevision)
      const defaults = asRecord(raw.mediaDefaults)
      const pick = (kind: MediaKind): string | null => {
        const value = defaults[kind]
        if (value === null || value === undefined || value === '') return null
        if (typeof value !== 'string' || !mediaDefaultValid(value, kind, state.config.mediaProfiles)) invalid()
        return value
      }
      mediaDefaults = { image: pick('image'), video: pick('video'), audio: pick('audio') }
    } catch { return { ok: false, code: 'invalid' } }
    if (revision !== state.config.revision) return { ok: false, code: 'conflict' }
    return this.commit({ ...state.config, revision: revision + 1, mediaDefaults })
  }

  /** 供主进程内的 AI 调用方读取明文；渲染层没有这条通道。 */
  readModelChannelCredential(id: string): string | null {
    const state = this.read()
    if (!state.ok) throw new Error(state.code)
    const channel = state.config.modelChannels.find((item) => item.id === id)
    if (!channel) throw new Error('not-found')
    return channel.credential ? this.cipher.unseal(channel.credential) : null
  }

  /** 供主进程内的 AI 调用方读取明文；渲染层没有这条通道。 */
  readMediaProfileCredential(id: string): string | null {
    const state = this.read()
    if (!state.ok) throw new Error(state.code)
    const profile = state.config.mediaProfiles.find((item) => item.id === id)
    if (!profile) throw new Error('not-found')
    return profile.credential ? this.cipher.unseal(profile.credential) : null
  }

  private nextCredential(existing: string | undefined, update: AiCredentialUpdate): { ok: true; credential?: string } | { ok: false } {
    if (update.action === 'preserve') return existing ? { ok: true, credential: existing } : { ok: true }
    if (update.action === 'clear') return { ok: true }
    try { return { ok: true, credential: this.cipher.seal(update.value) } } catch { return { ok: false } }
  }

  private read(): { ok: true; config: StoredAiConfig } | { ok: false; code: AiConfigErrorCode } {
    if (this.config) return { ok: true, config: this.config }
    if (this.loadFailure) return { ok: false, code: this.loadFailure }
    let raw: string
    try {
      raw = fs.readFileSync(this.file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.config = emptyConfig()
        return { ok: true, config: this.config }
      }
      this.loadFailure = 'corrupt'
      return { ok: false, code: this.loadFailure }
    }
    try {
      this.config = parseStoredConfig(JSON.parse(raw))
      return { ok: true, config: this.config }
    } catch {
      this.loadFailure = 'corrupt'
      return { ok: false, code: this.loadFailure }
    }
  }

  private commit(next: StoredAiConfig): AiConfigResult {
    const temporary = `${this.file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      const fd = fs.openSync(temporary, 'w', 0o600)
      try {
        fs.writeFileSync(fd, JSON.stringify(next, null, 2) + '\n', 'utf8')
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      fs.renameSync(temporary, this.file)
      try { fs.chmodSync(this.file, 0o600) } catch { /* Windows 不暴露 POSIX 权限位。 */ }
    } catch {
      try { fs.rmSync(temporary, { force: true }) } catch { /* 临时文件清理失败不改变结果。 */ }
      return { ok: false, code: 'storage-failed' }
    }
    this.config = next
    this.loadFailure = null
    return { ok: true, snapshot: publicSnapshot(next) }
  }
}
