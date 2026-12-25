'use strict'

// After tsc: node scripts/verify-ai-config.cjs
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const out = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, '../dist')
const { AiConfigStore } = require(path.join(out, 'main/ai-config-store.js'))
const {
  AI_MODEL_PROTOCOLS,
  MEDIA_PROVIDER_PRESETS,
  MODEL_PROVIDER_PRESETS,
  modelProviderPreset,
  modelProviderPresetByBaseUrl,
} = require(path.join(out, 'shared/ai-config.js'))

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-ai-config-'))
const dir = path.join(tempRoot, 'profile')
fs.mkdirSync(dir)

let available = true
const safeStorage = {
  isEncryptionAvailable: () => available,
  encryptString: (value) => Buffer.from('test-safe:' + value, 'utf8'),
  decryptString: (buffer) => {
    const value = buffer.toString('utf8')
    assert.ok(value.startsWith('test-safe:'))
    return value.slice('test-safe:'.length)
  },
}

const store = new AiConfigStore({ dir, safeStorage })
const file = path.join(dir, 'ai-config.json')

const channelInput = (extra = {}) => ({
  expectedRevision: 0,
  name: 'DeepSeek',
  protocol: 'openai-chat',
  baseUrl: 'https://api.deepseek.com/v1/',
  enabled: true,
  models: [
    { id: 'deepseek-chat', name: '' },
    { id: 'deepseek-reasoner', name: 'Reasoner', contextWindow: 128000 },
  ],
  credential: { action: 'replace', value: 'sk-deepseek-secret' },
  ...extra,
})

function ok(result, label) {
  assert.equal(result.ok, true, label + ' → ' + JSON.stringify(result))
  return result.snapshot
}
function fails(result, code, label) {
  assert.equal(result.ok, false, label + ' should fail')
  assert.equal(result.code, code, label + ' code')
}

/* 初始空态：读取不创建文件，也不能把默认服务自动塞进去。 */
const empty = ok(store.snapshot(), 'empty snapshot')
assert.equal(empty.revision, 0)
assert.deepEqual(empty.modelChannels, [])
assert.deepEqual(empty.mediaProfiles, [])
assert.deepEqual(empty.mediaDefaults, { image: null, video: null, audio: null })
assert.equal('defaultModel' in empty, false, 'model channels no longer expose a default model')
assert.equal(fs.existsSync(file), false, 'read must not write config')

/* 模型渠道：凭据只落密文，公开快照无明文/密文。 */
const first = ok(store.upsertModelChannel(channelInput()), 'create channel')
assert.equal(first.revision, 1)
assert.equal(first.modelChannels.length, 1)
const channelId = first.modelChannels[0].id
assert.match(channelId, /^[A-Za-z0-9-]+$/)
assert.equal(first.modelChannels[0].baseUrl, 'https://api.deepseek.com/v1')
assert.equal(first.modelChannels[0].credentialConfigured, true)
assert.deepEqual(first.modelChannels[0].models, [
  { id: 'deepseek-chat', name: 'deepseek-chat' },
  { id: 'deepseek-reasoner', name: 'Reasoner', contextWindow: 128000 },
])
assert.equal(JSON.stringify(first).includes('sk-deepseek-secret'), false)
assert.equal(JSON.stringify(first).includes('credential"'), false)
assert.equal('credential' in first.modelChannels[0], false)

const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'))
assert.equal(JSON.stringify(onDisk).includes('sk-deepseek-secret'), false)
assert.ok(onDisk.modelChannels[0].credential.startsWith('s1:'))
assert.equal(onDisk.modelChannels[0].name, 'DeepSeek')
if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600)
assert.equal(store.readModelChannelCredential(channelId), 'sk-deepseek-secret')

/* 旧 revision 拒绝；preserve 保留密钥；replace/clear 更新且不泄露。 */
fails(store.upsertModelChannel(channelInput({ name: 'Conflict' })), 'conflict', 'stale channel revision')
assert.equal(ok(store.snapshot()).modelChannels[0].name, 'DeepSeek')
const preserved = ok(store.upsertModelChannel(channelInput({ expectedRevision: 1, id: channelId, name: 'DeepSeek R1' })), 'preserve credential')
assert.equal(preserved.revision, 2)
assert.equal(preserved.modelChannels[0].name, 'DeepSeek R1')
assert.equal(preserved.modelChannels[0].credentialConfigured, true)
assert.equal(store.readModelChannelCredential(channelId), 'sk-deepseek-secret')

const replaced = ok(store.upsertModelChannel(channelInput({
  expectedRevision: 2, id: channelId, name: 'DeepSeek R1', credential: { action: 'replace', value: 'sk-replaced' },
})), 'replace credential')
assert.equal(store.readModelChannelCredential(channelId), 'sk-replaced')
assert.equal(replaced.modelChannels[0].credentialConfigured, true)
assert.equal(JSON.stringify(replaced).includes('sk-replaced'), false)

const cleared = ok(store.upsertModelChannel(channelInput({
  expectedRevision: 3, id: channelId, name: 'DeepSeek R1', credential: { action: 'clear' },
})), 'clear credential')
assert.equal(cleared.modelChannels[0].credentialConfigured, false)
assert.equal(store.readModelChannelCredential(channelId), null)
assert.equal('credential' in JSON.parse(fs.readFileSync(file, 'utf8')).modelChannels[0], false)

/* 无效输入全部拒绝，且不修改 revision。 */
let revision = cleared.revision
const bad = [
  ['bad protocol', { protocol: 'grpc' }],
  ['empty name', { name: '   ' }],
  ['empty url', { baseUrl: '' }],
  ['ftp url', { baseUrl: 'ftp://example.com/v1' }],
  ['url credentials', { baseUrl: 'https://user:pass@example.com/v1' }],
  ['url query', { baseUrl: 'https://example.com/v1?x=1' }],
  ['metadata host', { baseUrl: 'http://169.254.169.254/latest' }],
  ['duplicate model', { models: [{ id: 'same', name: 'a' }, { id: 'same', name: 'b' }] }],
  ['empty model id', { models: [{ id: '  ', name: 'x' }] }],
  ['bad context window', { models: [{ id: 'm', name: 'm', contextWindow: 0 }] }],
  ['too large context window', { models: [{ id: 'm', name: 'm', contextWindow: 100000000 }] }],
  ['bad credential action', { credential: { action: 'erase' } }],
  ['empty replacement key', { credential: { action: 'replace', value: '   ' } }],
]
for (const [label, patch] of bad) {
  const result = store.upsertModelChannel({ ...channelInput({ expectedRevision: revision, id: channelId }), ...patch })
  fails(result, 'invalid', label)
}
assert.equal(ok(store.snapshot()).revision, revision)
fails(store.upsertModelChannel({ ...channelInput({ expectedRevision: revision }), id: 'missing-channel' }), 'not-found', 'missing channel id')

/* 媒体服务：沿用插件预设（OpenAI 图片 / MiniMax / 小米 MiMo / ComfyUI / 即梦 / LibTV）。 */
const profileBase = (extra = {}) => ({
  expectedRevision: revision,
  name: '传贝 GPT',
  provider: 'openai',
  enabled: true,
  baseUrl: 'https://gateway.example.com/v1/',
  models: [{ id: 'gpt-image-2', name: 'GPT Image 2', kind: 'image' }],
  modelId: '',
  voice: '',
  format: '',
  cliPath: '',
  comfyUser: '',
  authKind: '',
  headerName: '',
  credential: { action: 'replace', value: 'sk-image-secret' },
  ...extra,
})
let media = ok(store.upsertMediaProfile(profileBase()), 'create media profile')
revision = media.revision
const imageId = media.mediaProfiles[0].id
assert.equal(media.mediaProfiles[0].baseUrl, 'https://gateway.example.com/v1')
assert.equal(media.mediaProfiles[0].authKind, 'bearer')
assert.equal(media.mediaProfiles[0].credentialConfigured, true)
assert.equal(media.mediaProfiles[0].voice, '')
assert.equal(JSON.stringify(media).includes('sk-image-secret'), false)
assert.equal(store.readMediaProfileCredential(imageId), 'sk-image-secret')
assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).mediaProfiles[0].credential.startsWith('s1:'), true)

/* 媒体默认服务必须显式选择，类型不匹配拒绝。 */
assert.deepEqual(media.mediaDefaults, { image: null, video: null, audio: null })
fails(store.setMediaDefaults({ expectedRevision: revision, mediaDefaults: { image: imageId, video: imageId, audio: null } }), 'invalid', 'unsupported media kind default')
media = ok(store.setMediaDefaults({ expectedRevision: revision, mediaDefaults: { image: imageId, video: null, audio: null } }), 'set image default')
revision = media.revision
assert.deepEqual(media.mediaDefaults, { image: imageId, video: null, audio: null })

media = ok(store.upsertMediaProfile(profileBase({
  expectedRevision: revision,
  name: 'MiniMax',
  provider: 'minimax',
  baseUrl: 'https://api.minimax.cn/v1',
  models: [
    { id: 'image-01', name: 'image-01', kind: 'image' },
    { id: 'MiniMax-Hailuo-2.3', name: '', kind: 'video' },
    { id: 'speech-2.6-hd', name: '', kind: 'audio' },
  ],
  modelId: 'MiniMax-Hailuo-2.3',
  credential: { action: 'replace', value: 'mm-secret' },
})), 'create minimax profile')
revision = media.revision
const minimaxId = media.mediaProfiles.find((profile) => profile.provider === 'minimax').id
assert.equal(media.mediaProfiles.find((profile) => profile.provider === 'minimax').models[1].name, 'MiniMax-Hailuo-2.3')

media = ok(store.setMediaDefaults({ expectedRevision: revision, mediaDefaults: { image: imageId, video: minimaxId, audio: minimaxId } }), 'set video/audio defaults')
revision = media.revision
// audio 属于 minimax 的 kinds，允许。
assert.deepEqual(media.mediaDefaults, { image: imageId, video: minimaxId, audio: minimaxId })

/* 小米 MiMo 默认音色、音频字段；模型 kind 必须在 provider 支持范围。 */
media = ok(store.upsertMediaProfile(profileBase({
  expectedRevision: revision,
  name: '小米语音',
  provider: 'xiaomi',
  baseUrl: 'https://api.xiaomimimo.com/v1',
  models: [{ id: 'mimo-v2.5-tts', name: '', kind: 'audio' }],
  voice: 'mimo_default',
  format: 'mp3',
  credential: { action: 'replace', value: 'xiaomi-secret' },
})), 'create xiaomi profile')
revision = media.revision
const xiaomiId = media.mediaProfiles.find((profile) => profile.provider === 'xiaomi').id
assert.equal(media.mediaProfiles.find((profile) => profile.provider === 'xiaomi').voice, 'mimo_default')
media = ok(store.setMediaDefaults({ expectedRevision: revision, mediaDefaults: { image: imageId, video: minimaxId, audio: xiaomiId } }), 'set audio default')
revision = media.revision
fails(store.upsertMediaProfile(profileBase({
  expectedRevision: revision,
  provider: 'xiaomi',
  baseUrl: 'https://api.xiaomimimo.com/v1',
  models: [{ id: 'bad-kind', name: 'bad', kind: 'video' }],
})), 'invalid', 'model kind not supported by provider')

/* 停用/删除后，引用它的默认服务自动清空；其他不受影响。 */
media = ok(store.upsertMediaProfile({
  ...profileBase({
    expectedRevision: revision,
    provider: 'minimax',
    baseUrl: 'https://api.minimax.cn/v1',
    models: [{ id: 'MiniMax-Hailuo-2.3', name: '', kind: 'video' }],
  }),
  id: minimaxId,
  credential: { action: 'preserve' },
  enabled: false,
}), 'disable minimax profile')
revision = media.revision
assert.deepEqual(media.mediaDefaults, { image: imageId, video: null, audio: xiaomiId })
media = ok(store.deleteMediaProfile({ expectedRevision: revision, id: xiaomiId }), 'delete xiaomi profile')
revision = media.revision
assert.deepEqual(media.mediaDefaults, { image: imageId, video: null, audio: null })
assert.equal(media.mediaProfiles.some((profile) => profile.id === xiaomiId), false)
fails(store.deleteMediaProfile({ expectedRevision: revision, id: xiaomiId }), 'not-found', 'delete missing profile')

/* ComfyUI：认证方式与 header 名称校验，headerName 仅在自定义请求头时保存。 */
media = ok(store.upsertMediaProfile({
  ...profileBase({
    expectedRevision: revision,
    name: 'ComfyUI 本机',
    provider: 'comfyui',
    baseUrl: 'http://127.0.0.1:8188/',
    models: [],
    authKind: 'header',
    headerName: 'X-API-Key',
    comfyUser: 'tester',
    credential: { action: 'replace', value: 'comfy-secret' },
  }),
}), 'create comfyui profile')
revision = media.revision
const comfy = media.mediaProfiles.find((profile) => profile.provider === 'comfyui')
assert.equal(comfy.baseUrl, 'http://127.0.0.1:8188')
assert.equal(comfy.authKind, 'header')
assert.equal(comfy.headerName, 'X-API-Key')
assert.equal(comfy.credentialConfigured, true)
assert.equal(store.readMediaProfileCredential(comfy.id), 'comfy-secret')
fails(store.upsertMediaProfile({
  ...profileBase({ expectedRevision: revision, provider: 'comfyui', baseUrl: 'http://127.0.0.1:8188', models: [], authKind: 'header', headerName: '' }),
}), 'invalid', 'comfy header without name')
fails(store.upsertMediaProfile({
  ...profileBase({ expectedRevision: revision, provider: 'comfyui', baseUrl: 'http://127.0.0.1:8188', models: [], authKind: 'header', headerName: 'Bad Header' }),
}), 'invalid', 'comfy header invalid name')
media = ok(store.upsertMediaProfile({
  ...profileBase({
    expectedRevision: revision,
    provider: 'comfyui',
    baseUrl: 'http://127.0.0.1:8188',
    models: [],
    authKind: 'header',
    headerName: 'X-API-Key',
  }),
  id: comfy.id,
  credential: { action: 'preserve' },
}), 'preserve comfyui profile')
revision = media.revision
assert.equal(store.readMediaProfileCredential(comfy.id), 'comfy-secret')

/* 即梦/LibTV：不保存密钥，即梦 baseUrl 清空。 */
media = ok(store.upsertMediaProfile({
  ...profileBase({
    expectedRevision: revision,
    provider: 'dreamina',
    baseUrl: 'https://ignored.example.com',
    models: [{ id: '5.0', name: '5.0', kind: 'image' }],
    cliPath: '/opt/dreamina',
    credential: { action: 'preserve' },
  }),
}), 'create dreamina profile')
revision = media.revision
const dreamina = media.mediaProfiles.find((profile) => profile.provider === 'dreamina')
assert.equal(dreamina.baseUrl, '')
assert.equal(dreamina.cliPath, '/opt/dreamina')
assert.equal(dreamina.credentialConfigured, false)
assert.equal(dreamina.authKind, 'none')
fails(store.upsertMediaProfile({
  ...profileBase({ expectedRevision: revision, provider: 'dreamina', baseUrl: '', models: [], credential: { action: 'replace', value: 'nope' } }),
}), 'invalid', 'dreamina credential rejected')
media = ok(store.upsertMediaProfile({
  ...profileBase({
    expectedRevision: revision,
    name: 'LibTV',
    provider: 'libtv',
    baseUrl: 'https://mcp.liblib.tv/mcp',
    models: [],
    credential: { action: 'preserve' },
  }),
}), 'create libtv profile')
revision = media.revision
assert.equal(media.mediaProfiles.find((profile) => profile.provider === 'libtv').credentialConfigured, false)

/* 删除模型渠道。 */
const onlyChannel = ok(store.snapshot()).modelChannels[0]
assert.equal(onlyChannel.id, channelId)
media = ok(store.deleteModelChannel({ expectedRevision: revision, id: channelId }), 'delete model channel')
revision = media.revision
assert.deepEqual(media.modelChannels, [])

/* 重新载入：持久化、revision 与密文可读性。 */
const reloaded = new AiConfigStore({ dir, safeStorage })
const snapshot = ok(reloaded.snapshot(), 'reload snapshot')
assert.equal(snapshot.revision, revision)
assert.equal(snapshot.mediaProfiles.length, 5)
assert.equal(reloaded.readMediaProfileCredential(imageId), 'sk-image-secret')

/* 系统安全存储不可用时：本机 AES-GCM 回退，仍无明文，读取可还原。 */
available = false
const fallbackDir = path.join(tempRoot, 'fallback')
const fallback = new AiConfigStore({ dir: fallbackDir, safeStorage })
const fallbackSaved = ok(fallback.upsertModelChannel({
  ...channelInput({ expectedRevision: 0 }),
  credential: { action: 'replace', value: 'sk-fallback-secret' },
}), 'fallback cipher save')
const fallbackId = fallbackSaved.modelChannels[0].id
const fallbackFile = path.join(fallbackDir, 'ai-config.json')
const fallbackDisk = JSON.parse(fs.readFileSync(fallbackFile, 'utf8'))
assert.ok(fallbackDisk.modelChannels[0].credential.startsWith('l1:'))
assert.equal(fs.readFileSync(fallbackFile, 'utf8').includes('sk-fallback-secret'), false)
assert.equal(fs.existsSync(path.join(fallbackDir, 'ai-config.key')), true)
if (process.platform !== 'win32') {
  assert.equal(fs.statSync(path.join(fallbackDir, 'ai-config.key')).mode & 0o777, 0o600)
  assert.equal(fs.statSync(fallbackFile).mode & 0o777, 0o600)
}
assert.equal(fallback.readModelChannelCredential(fallbackId), 'sk-fallback-secret')
assert.equal(new AiConfigStore({ dir: fallbackDir, safeStorage }).readModelChannelCredential(fallbackId), 'sk-fallback-secret')

/* 损坏文件：报告 corrupt，不重置也不改写原文件。 */
const corruptDir = path.join(tempRoot, 'corrupt')
fs.mkdirSync(corruptDir)
const corruptFile = path.join(corruptDir, 'ai-config.json')
fs.writeFileSync(corruptFile, '{"version": 1, "revision": "nope"}')
const corruptStore = new AiConfigStore({ dir: corruptDir, safeStorage })
fails(corruptStore.snapshot(), 'corrupt', 'corrupt snapshot')
fails(corruptStore.upsertModelChannel(channelInput({ credential: { action: 'preserve' } })), 'corrupt', 'write refused on corrupt state')
assert.equal(fs.readFileSync(corruptFile, 'utf8'), '{"version": 1, "revision": "nope"}')

/* 模型渠道预设：models.dev 快照生成，覆盖当前主流服务商，全部符合 FishBone 的协议与地址规则。 */
assert.ok(MODEL_PROVIDER_PRESETS.length >= 250, 'broad provider coverage')
assert.ok(MODEL_PROVIDER_PRESETS.filter((preset) => preset.featured).length >= 30, 'featured providers present')
assert.equal(MODEL_PROVIDER_PRESETS[0].id, 'openai', 'featured ordering')
const presetIds = new Set()
for (const preset of MODEL_PROVIDER_PRESETS) {
  assert.ok(preset.id && !presetIds.has(preset.id), 'unique preset id: ' + preset.id)
  presetIds.add(preset.id)
  assert.ok(preset.name && preset.name.length <= 128, 'preset name: ' + preset.id)
  assert.ok(AI_MODEL_PROTOCOLS.includes(preset.protocol), 'protocol: ' + preset.id)
  let url = null
  try { url = new URL(preset.baseUrl) } catch { /* handled below */ }
  assert.ok(url && ['http:', 'https:'].includes(url.protocol), 'preset endpoint: ' + preset.id)
  assert.equal(url.username + url.password + url.search + url.hash, '', 'preset endpoint has no credentials/query: ' + preset.id)
  assert.ok(preset.logo, 'preset has a logo: ' + preset.id)
  const logoFile = path.join(__dirname, '../src/renderer/public/provider-logos', preset.logo + '.svg')
  assert.ok(fs.statSync(logoFile).size > 100, 'logo asset exists: ' + preset.id)
  assert.ok(preset.models.length <= 6, 'preset model cap: ' + preset.id)
  const modelIds = new Set()
  for (const model of preset.models) {
    assert.ok(model.id && !modelIds.has(model.id), 'unique model id: ' + preset.id + ' ' + model.id)
    modelIds.add(model.id)
    if (model.contextWindow !== undefined) assert.ok(Number.isSafeInteger(model.contextWindow) && model.contextWindow > 0, 'context window')
  }
  if (preset.id !== 'ollama-local') assert.ok(preset.models.length > 0, 'preset has models: ' + preset.id)
  if (preset.models.length > 0) {
    const catalogPath = path.join(__dirname, '../src/renderer/public/provider-models', preset.id + '.json')
    assert.ok(fs.existsSync(catalogPath), 'provider model catalog exists: ' + preset.id)
    const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'))
    assert.ok(Array.isArray(catalog) && catalog.length >= preset.models.length, 'provider catalog covers recommended models: ' + preset.id)
    const catalogIds = new Set(catalog.map((model) => model.id))
    for (const recommended of preset.models) assert.ok(catalogIds.has(recommended.id), 'official catalog includes ' + recommended.id)
  }
}
for (const id of [
  'openai', 'anthropic', 'google', 'deepseek', 'openrouter', 'xai', 'alibaba-cn', 'moonshotai-cn',
  'zhipuai', 'minimax-cn', 'siliconflow-cn', 'volcengine', 'groq', 'mistral', 'togetherai',
  'fireworks-ai', 'cerebras', 'nvidia', 'huggingface', 'github-copilot', 'vercel', 'opencode',
  'lmstudio', 'ollama-local', 'stepfun', 'xiaomi', '302ai', 'aihubmix', 'deepinfra',
]) {
  assert.ok(modelProviderPreset(id), 'missing mainstream preset: ' + id)
}
assert.equal(modelProviderPreset('deepseek').baseUrl, 'https://api.deepseek.com')
assert.equal(modelProviderPreset('deepseek').protocol, 'openai-chat')
assert.equal(modelProviderPreset('deepseek').models[0].id, 'deepseek-flash')
assert.equal(modelProviderPreset('anthropic').protocol, 'anthropic')
assert.equal(modelProviderPreset('google').protocol, 'gemini')
assert.equal(modelProviderPreset('openrouter').baseUrl, 'https://openrouter.ai/api/v1')
assert.equal(modelProviderPresetByBaseUrl('https://api.deepseek.com/').id, 'deepseek')
assert.equal(modelProviderPresetByBaseUrl('https://api.openai.com/v1').id, 'openai')
assert.ok(JSON.parse(fs.readFileSync(path.join(__dirname, '../src/renderer/public/provider-models/openrouter.json'), 'utf8')).length > 300, 'large official model catalog present')
for (const preset of MEDIA_PROVIDER_PRESETS) {
  const logoFile = path.join(__dirname, '../src/renderer/public/provider-logos', preset.id + '.svg')
  assert.ok(fs.existsSync(logoFile) && fs.statSync(logoFile).size > 100, 'media provider logo exists: ' + preset.id)
}

const presetStore = new AiConfigStore({ dir: path.join(tempRoot, 'presets'), safeStorage })
let presetRevision = 0
for (const id of ['openai', 'anthropic', 'google', 'deepseek', 'minimax-cn', 'openrouter', 'ollama-local']) {
  const preset = modelProviderPreset(id)
  const saved = presetStore.upsertModelChannel({
    expectedRevision: presetRevision,
    name: preset.name,
    protocol: preset.protocol,
    baseUrl: preset.baseUrl,
    enabled: true,
    models: preset.models,
    credential: { action: 'preserve' },
  })
  assert.equal(saved.ok, true, 'preset accepted by store: ' + id)
  presetRevision = saved.snapshot.revision
}

fs.rmSync(tempRoot, { recursive: true, force: true })
console.log('ai config store: model channels, media profiles, defaults, credentials, conflicts, fallback and corruption OK')
console.log('model provider presets: ' + MODEL_PROVIDER_PRESETS.length + ' providers from models.dev snapshot OK')
