import type {
  AiConfigErrorCode,
  AiCredentialUpdate,
  AiModelProtocol,
  MediaKind,
  MediaProviderId,
} from '../../../shared/ai-config'
import { aiChannelsT as t } from '../../messages/aiChannels'

export type CredentialAction = 'preserve' | 'clear' | 'replace'

export function aiErrorText(code: AiConfigErrorCode | string): string {
  switch (code) {
    case 'conflict': return t('conflict')
    case 'invalid': return t('invalid')
    case 'storage-failed': return t('storageFailed')
    case 'credential-failed': return t('credentialFailed')
    case 'not-found': return t('notFound')
    case 'corrupt': return t('readFailed')
    default: return t('saveFailed')
  }
}

/** 与主进程同样拒绝内嵌账号、查询串与片段的 http(s) 地址；更细的规则由主进程复核。 */
export function isHttpEndpoint(value: string): boolean {
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    if (url.username || url.password || url.search || url.hash) return false
    return Boolean(url.hostname)
  } catch {
    return false
  }
}

export function kindLabel(kind: MediaKind): string {
  switch (kind) {
    case 'image': return t('kindImage')
    case 'video': return t('kindVideo')
    default: return t('kindAudio')
  }
}

export function protocolLabel(protocol: AiModelProtocol): string {
  switch (protocol) {
    case 'openai-chat': return t('protocolOpenaiChat')
    case 'openai-responses': return t('protocolOpenaiResponses')
    case 'anthropic': return t('protocolAnthropic')
    case 'gemini': return t('protocolGemini')
  }
}

export function providerLabel(provider: MediaProviderId): string {
  switch (provider) {
    case 'openai': return t('provider_openai')
    case 'minimax': return t('provider_minimax')
    case 'xiaomi': return t('provider_xiaomi')
    case 'dreamina': return t('provider_dreamina')
    case 'comfyui': return t('provider_comfyui')
    case 'libtv': return t('provider_libtv')
  }
}

export function providerHint(provider: MediaProviderId): string {
  switch (provider) {
    case 'openai': return t('providerHint_openai')
    case 'minimax': return t('providerHint_minimax')
    case 'xiaomi': return t('providerHint_xiaomi')
    case 'dreamina': return t('providerHint_dreamina')
    case 'comfyui': return t('providerHint_comfyui')
    case 'libtv': return t('providerHint_libtv')
  }
}

export function credentialPayload(action: CredentialAction, value: string): AiCredentialUpdate {
  if (action === 'replace') return { action: 'replace', value: value.trim() }
  if (action === 'clear') return { action: 'clear' }
  return { action: 'preserve' }
}

let rowSeq = 0
/** 模型编辑行的本地 React key；不进入持久化配置。 */
export function newRowKey(): string {
  rowSeq += 1
  return `ai-row-${Date.now().toString(36)}-${rowSeq}`
}
