import { memo, useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import {
  mediaProviderPreset,
  modelProviderPresetByBaseUrl,
  type AiChannelUsage,
  type AiConfigResult,
  type AiConfigSnapshot,
  type AiModelChannel,
  type AiUsageErrorCode,
  type AiUsageWindow,
  type MediaKind,
  type MediaProfile,
} from '../../../shared/ai-config'
import { aiChannelsT as t } from '../../messages/aiChannels'
import { getLanguage, subscribeLocale } from '../../i18n'
import { confirmDialog } from '../common/confirm'
import { toast } from '../common/Toast'
import { Icon, Switch } from '../common/ui'
import { ModelChannelEditor } from './ModelChannelEditor'
import { MediaProfileEditor } from './MediaProfileEditor'
import { ProviderLogo } from './ProviderLogo'
import { aiErrorText, kindLabel, protocolLabel, providerLabel } from './ai-utils'
import './ai-channels.css'

type Tab = 'model' | 'media'
type EditorTarget = { kind: 'model'; channel: AiModelChannel | null } | { kind: 'media'; profile: MediaProfile | null }
interface UsageViewState {
  open: boolean
  loading: boolean
  usage?: AiChannelUsage
  error?: { code: AiUsageErrorCode; status?: number; detail?: string }
}

function usageWindowLabel(id: AiUsageWindow['id']): string {
  if (id === 'fiveHour') return t('usageWindowFiveHour')
  if (id === 'weekly') return t('usageWindowWeekly')
  if (id === 'monthly') return t('usageWindowMonthly')
  return t('usageWindowCredits')
}

function usageErrorMessage(error: NonNullable<UsageViewState['error']>): string {
  switch (error.code) {
    case 'unsupported': return t('usageErrorUnsupported')
    case 'no-credential': return t('usageErrorNoCredential')
    case 'invalid-key': return t('usageErrorInvalidKey')
    case 'no-plan': return t('usageErrorNoPlan')
    case 'timeout': return t('usageErrorTimeout')
    case 'network': return t('usageErrorNetwork')
    case 'http-error': return t('usageErrorHttp', { status: error.status ?? 0 })
    case 'bad-response': return t('usageErrorBadResponse')
    case 'not-found': return t('usageErrorNotFound')
    case 'unavailable': return t('usageErrorUnavailable')
    default: return t('usageErrorGeneric')
  }
}

function usageNumber(value: number, digits = 2): string {
  return value.toLocaleString(undefined, { maximumFractionDigits: digits })
}

function usageTime(value: number): string {
  return new Date(value).toLocaleString(undefined, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function ChannelUsagePanel({ state, onRefresh }: { state: UsageViewState; onRefresh: () => void }) {
  const hasContent = Boolean(state.usage && ((state.usage.balances?.length ?? 0) > 0 || (state.usage.windows?.length ?? 0) > 0))
  return (
    <div className="ai-usage" role="region" aria-label={t('usage')}>
      <div className="ai-usage-head">
        <span className="ai-usage-title">{t('usage')}</span>
        <span className="ai-usage-shared">{t('usageSharedNote')}</span>
        {state.usage && !state.loading ? (
          <span className="ai-usage-time">{t('usageUpdatedAt', { time: usageTime(state.usage.fetchedAt) })}</span>
        ) : null}
        <button type="button" className="ai-usage-refresh" onClick={onRefresh} disabled={state.loading}>{t('usageRefresh')}</button>
      </div>
      {state.loading ? (
        <div className="ai-usage-state" role="status">{t('usageLoading')}</div>
      ) : state.error ? (
        <div className="ai-usage-state ai-usage-error" role="alert">
          <span>{usageErrorMessage(state.error)}</span>
          {state.error.detail ? <span className="ai-usage-detail">{state.error.detail}</span> : null}
        </div>
      ) : hasContent && state.usage ? (
        <div className="ai-usage-metrics">
          {state.usage.balances?.map((balance, index) => (
            <span className="ai-usage-metric" key={`balance-${balance.currency}-${index}`}>
              <span className="ai-usage-metric-label">{t('usageBalance')}</span>
              <span className="ai-usage-value">{usageNumber(balance.remaining)} {balance.currency}</span>
            </span>
          ))}
          {state.usage.windows?.map((window) => {
            let value = ''
            if (window.unit === 'credits' && window.remaining !== undefined) {
              value = window.total !== undefined
                ? t('usageCreditsRemaining', { remaining: usageNumber(window.remaining), total: usageNumber(window.total) })
                : t('usageCreditsRemainingNoTotal', { remaining: usageNumber(window.remaining) })
            } else {
              const remaining = window.remainingPercent ?? (window.usedPercent === undefined ? undefined : 100 - window.usedPercent)
              if (remaining === undefined) return null
              value = t('usageRemainingPercent', { percent: usageNumber(Math.max(0, Math.min(100, remaining)), 1) })
            }
            const resetsAt = window.resetsAt !== undefined && window.resetsAt > Date.now() ? usageTime(window.resetsAt) : null
            return (
              <span className="ai-usage-metric" key={`window-${window.id}`}>
                <span className="ai-usage-metric-label">{usageWindowLabel(window.id)}</span>
                <span className="ai-usage-value">{value}</span>
                {resetsAt ? <span className="ai-usage-reset">{t('usageResetAt', { time: resetsAt })}</span> : null}
              </span>
            )
          })}
        </div>
      ) : (
        <div className="ai-usage-state">{t('usageErrorNoPlan')}</div>
      )}
    </div>
  )
}

function AiChannelsSettingsContent() {
  useSyncExternalStore(subscribeLocale, getLanguage)
  const api = window.desktopApi?.ai
  const [snapshot, setSnapshot] = useState<AiConfigSnapshot | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'error' | 'unavailable'>('loading')
  const [notice, setNotice] = useState('')
  const [tab, setTab] = useState<Tab>('model')
  const [editor, setEditor] = useState<EditorTarget | null>(null)
  const [busy, setBusy] = useState(false)
  const [usageById, setUsageById] = useState<Record<string, UsageViewState>>({})

  const load = useCallback(() => {
    if (!api) { setState('unavailable'); return }
    setState('loading')
    setNotice('')
    void api.get().then((result) => {
      if (result.ok) {
        setSnapshot(result.snapshot)
        setState('ready')
      } else {
        setNotice(aiErrorText(result.code))
        setState('error')
      }
    }).catch(() => {
      setNotice(t('readFailed'))
      setState('error')
    })
  }, [api])

  useEffect(() => { load() }, [load])

  async function loadUsage(channelId: string): Promise<void> {
    if (!api) return
    setUsageById((current) => ({
      ...current,
      [channelId]: { ...(current[channelId] ?? { open: true }), open: true, loading: true },
    }))
    try {
      const result = await api.queryModelUsage(channelId)
      setUsageById((current) => {
        const previous = current[channelId]
        return {
          ...current,
          [channelId]: result.ok
            ? { open: previous?.open ?? true, loading: false, usage: result.usage }
            : { open: previous?.open ?? true, loading: false, error: { code: result.code, status: result.status, detail: result.detail } },
        }
      })
    } catch {
      setUsageById((current) => {
        const previous = current[channelId]
        return { ...current, [channelId]: { open: previous?.open ?? true, loading: false, error: { code: 'unavailable' } } }
      })
    }
  }

  function toggleUsage(channelId: string): void {
    const current = usageById[channelId]
    if (current?.open) {
      setUsageById((previous) => ({ ...previous, [channelId]: { ...current, open: false, loading: false } }))
      return
    }
    void loadUsage(channelId)
  }

  async function run(action: () => Promise<AiConfigResult>): Promise<boolean> {
    if (!api || busy) return false
    setBusy(true)
    setNotice('')
    try {
      const result = await action()
      if (result.ok) {
        setSnapshot(result.snapshot)
        return true
      }
      setNotice(aiErrorText(result.code))
      return false
    } catch {
      setNotice(t('saveFailed'))
      return false
    } finally {
      setBusy(false)
    }
  }

  async function toggleChannel(channel: AiModelChannel, enabled: boolean): Promise<void> {
    if (!api || !snapshot) return
    await run(() => api.saveModelChannel({
      expectedRevision: snapshot.revision,
      id: channel.id,
      name: channel.name,
      protocol: channel.protocol,
      baseUrl: channel.baseUrl,
      enabled,
      models: channel.models.map((model) => ({
        id: model.id,
        name: model.name,
        ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
      })),
      credential: { action: 'preserve' },
    }))
  }

  async function removeChannel(channel: AiModelChannel): Promise<void> {
    if (!api || !snapshot) return
    const confirmed = await confirmDialog({
      title: t('deleteChannelTitle'),
      message: t('deleteChannelMessage', { name: channel.name }),
      confirmLabel: t('deleteConfirm'),
      danger: true,
    })
    if (!confirmed) return
    if (await run(() => api.deleteModelChannel({ expectedRevision: snapshot.revision, id: channel.id }))) {
      toast(t('deleted'))
    }
  }

  async function toggleMedia(profile: MediaProfile, enabled: boolean): Promise<void> {
    if (!api || !snapshot) return
    await run(() => api.saveMediaProfile({
      expectedRevision: snapshot.revision,
      id: profile.id,
      name: profile.name,
      provider: profile.provider,
      enabled,
      baseUrl: profile.baseUrl,
      models: profile.models.map((model) => ({ ...model })),
      modelId: profile.modelId,
      voice: profile.voice,
      format: profile.format,
      cliPath: profile.cliPath,
      comfyUser: profile.comfyUser,
      authKind: profile.authKind,
      headerName: profile.headerName,
      credential: { action: 'preserve' },
    }))
  }

  async function removeMedia(profile: MediaProfile): Promise<void> {
    if (!api || !snapshot) return
    const confirmed = await confirmDialog({
      title: t('deleteMediaTitle'),
      message: t('deleteMediaMessage', { name: profile.name }),
      confirmLabel: t('deleteConfirm'),
      danger: true,
    })
    if (!confirmed) return
    if (await run(() => api.deleteMediaProfile({ expectedRevision: snapshot.revision, id: profile.id }))) {
      toast(t('deleted'))
    }
  }

  /** 同一媒体类型的当前默认服务再次点击会取消；类型按服务卡片支持的 kinds 展示。 */
  async function toggleMediaDefault(profile: MediaProfile, kind: MediaKind): Promise<void> {
    if (!api || !snapshot) return
    const isCurrent = snapshot.mediaDefaults[kind] === profile.id
    const mediaDefaults = { ...snapshot.mediaDefaults, [kind]: isCurrent ? null : profile.id }
    await run(() => api.setMediaDefaults({ expectedRevision: snapshot.revision, mediaDefaults }))
  }

  if (!snapshot) {
    return (
      <div className="ai-channels">
        <h4>{t('title')}</h4>
        <p className="set-hint">{t('pageHint')}</p>
        {state === 'error' ? (
          <div className="ai-state" role="alert">
            <p className="form-error">{notice || t('readFailed')}</p>
            <button type="button" className="set-btn" onClick={load}>{t('retry')}</button>
          </div>
        ) : (
          <p className="ai-state">{state === 'unavailable' ? t('desktopUnavailable') : t('loading')}</p>
        )}
      </div>
    )
  }

  return (
    <>
      <div className="ai-channels" inert={editor ? true : undefined} aria-hidden={editor ? true : undefined}>
        <h4>{t('title')}</h4>
        <p className="set-hint">{t('pageHint')}</p>

        <div className="set-tabs" role="tablist" aria-label={t('title')}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'model'}
            className={`set-tab${tab === 'model' ? ' active' : ''}`}
            onClick={() => { setTab('model'); setNotice('') }}
          >{t('tabModels')}</button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'media'}
            className={`set-tab${tab === 'media' ? ' active' : ''}`}
            onClick={() => { setTab('media'); setNotice('') }}
          >{t('tabMedia')}</button>
        </div>

        {notice ? <p className="form-error ai-notice" role="alert">{notice}</p> : null}

        {tab === 'model' ? (
          <div className="ai-panel">
            <div className="ai-section-head">
              <div className="set-caption">{t('modelChannels')}</div>
              <button
                type="button"
                className="set-btn"
                disabled={busy}
                onClick={() => setEditor({ kind: 'model', channel: null })}
              >{t('addChannel')}</button>
            </div>

            {snapshot.modelChannels.length === 0 ? (
              <div className="ai-empty">
                <div className="ai-empty-title">{t('noChannels')}</div>
                <p className="hint">{t('noChannelsHint')}</p>
                <button
                  type="button"
                  className="set-btn"
                  disabled={busy}
                  onClick={() => setEditor({ kind: 'model', channel: null })}
                >{t('addChannel')}</button>
              </div>
            ) : (
              <div className="ai-cards">
                {snapshot.modelChannels.map((channel) => (
                  <article className="ai-card" key={channel.id}>
                    <div className="ai-card-main">
                      <ProviderLogo logo={modelProviderPresetByBaseUrl(channel.baseUrl)?.logo} name={channel.name} size={32} />
                      <div className="ai-card-body">
                        <div className="ai-card-titleline">
                          <strong className="ai-card-title">{channel.name}</strong>
                          <span className="ai-chip">{protocolLabel(channel.protocol)}</span>
                          {!channel.enabled ? <span className="ai-chip ai-chip-muted">{t('disabled')}</span> : null}
                        </div>
                        <div className="ai-card-url" title={channel.baseUrl}>{channel.baseUrl || t('noBaseUrl')}</div>
                        <div className="ai-card-meta">
                          <span>{channel.models.length > 0 ? t('modelCount', { count: channel.models.length }) : t('noModelsYet')}</span>
                          <span aria-hidden="true">·</span>
                          <span>{channel.credentialConfigured ? t('credentialSet') : t('credentialUnset')}</span>
                        </div>
                        {usageById[channel.id]?.open ? (
                          <ChannelUsagePanel state={usageById[channel.id]} onRefresh={() => { void loadUsage(channel.id) }} />
                        ) : null}
                      </div>
                    </div>
                    <div className="ai-card-side">
                      <Switch
                        checked={channel.enabled}
                        disabled={busy}
                        aria-label={t('enableChannel', { name: channel.name })}
                        onChange={(next) => { void toggleChannel(channel, next) }}
                      />
                      <button
                        type="button"
                        className="set-btn"
                        aria-expanded={usageById[channel.id]?.open === true}
                        disabled={busy}
                        onClick={() => toggleUsage(channel.id)}
                      >{t('usage')}</button>
                      <button
                        type="button"
                        className="set-btn"
                        disabled={busy}
                        onClick={() => setEditor({ kind: 'model', channel })}
                      >{t('edit')}</button>
                      <button
                        type="button"
                        className="ai-row-remove"
                        disabled={busy}
                        aria-label={`${t('delete')} ${channel.name}`}
                        title={t('delete')}
                        onClick={() => void removeChannel(channel)}
                      ><Icon name="trash" size={15} /></button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="ai-panel">
            <div className="ai-section-head">
              <div className="set-caption">{t('mediaServices')}</div>
              <button
                type="button"
                className="set-btn"
                disabled={busy}
                onClick={() => setEditor({ kind: 'media', profile: null })}
              >{t('addMedia')}</button>
            </div>

            {snapshot.mediaProfiles.length === 0 ? (
              <div className="ai-empty">
                <div className="ai-empty-title">{t('noMedia')}</div>
                <p className="hint">{t('noMediaHint')}</p>
                <button
                  type="button"
                  className="set-btn"
                  disabled={busy}
                  onClick={() => setEditor({ kind: 'media', profile: null })}
                >{t('addMedia')}</button>
              </div>
            ) : (
              <div className="ai-cards">
                {snapshot.mediaProfiles.map((profile) => {
                  const preset = mediaProviderPreset(profile.provider)
                  const endpoint = profile.provider === 'dreamina' ? (profile.cliPath || 'CLI') : (profile.baseUrl || t('noBaseUrl'))
                  return (
                    <article className="ai-card" key={profile.id}>
                      <div className="ai-card-main">
                        <ProviderLogo logo={profile.provider} name={profile.name} size={32} />
                        <div className="ai-card-body">
                          <div className="ai-card-titleline">
                            <strong className="ai-card-title">{profile.name}</strong>
                            <span className="ai-chip">{providerLabel(profile.provider)}</span>
                            {!profile.enabled ? <span className="ai-chip ai-chip-muted">{t('disabled')}</span> : null}
                          </div>
                          <div className="ai-card-url" title={endpoint}>{endpoint}</div>
                          <div className="ai-card-meta">
                            <span>{profile.models.length > 0 ? t('modelCount', { count: profile.models.length }) : t('noModelsYet')}</span>
                            <span aria-hidden="true">·</span>
                            <span>{profile.credentialConfigured ? t('credentialSet') : t('credentialUnset')}</span>
                          </div>
                          {preset ? (
                            <div className="ai-default-actions">
                              {preset.kinds.map((kind) => {
                                const isDefault = snapshot.mediaDefaults[kind] === profile.id
                                const kindName = kindLabel(kind)
                                return (
                                  <button
                                    key={kind}
                                    type="button"
                                    className="ai-default-btn"
                                    aria-pressed={isDefault}
                                    aria-label={isDefault
                                      ? t('clearKindDefaultFor', { name: profile.name, kind: kindName })
                                      : t('setKindDefaultFor', { name: profile.name, kind: kindName })}
                                    disabled={busy || !profile.enabled}
                                    onClick={() => { void toggleMediaDefault(profile, kind) }}
                                  >{isDefault ? t('defaultKindBadge', { kind: kindName }) : t('setKindDefault', { kind: kindName })}</button>
                                )
                              })}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      <div className="ai-card-side">
                        <Switch
                          checked={profile.enabled}
                          disabled={busy}
                          aria-label={t('enableService', { name: profile.name })}
                          onChange={(next) => { void toggleMedia(profile, next) }}
                        />
                        <button
                          type="button"
                          className="set-btn"
                          disabled={busy}
                          onClick={() => setEditor({ kind: 'media', profile })}
                        >{t('edit')}</button>
                        <button
                          type="button"
                          className="ai-row-remove"
                          disabled={busy}
                          aria-label={`${t('delete')} ${profile.name}`}
                          title={t('delete')}
                          onClick={() => void removeMedia(profile)}
                        ><Icon name="trash" size={15} /></button>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {editor?.kind === 'model' && (
        <ModelChannelEditor
          key={editor.channel?.id ?? 'new-model-channel'}
          initial={editor.channel}
          revision={snapshot.revision}
          onCancel={() => setEditor(null)}
          onSaved={(next) => { setSnapshot(next); setEditor(null); toast(t('saved')) }}
        />
      )}
      {editor?.kind === 'media' && (
        <MediaProfileEditor
          key={editor.profile?.id ?? 'new-media-profile'}
          initial={editor.profile}
          revision={snapshot.revision}
          onCancel={() => setEditor(null)}
          onSaved={(next) => { setSnapshot(next); setEditor(null); toast(t('saved')) }}
        />
      )}
    </>
  )
}

/** 抽屉打开/关闭会触发主壳重渲染；订阅语言后，用 memo 避免为抽屉标签再渲染整张设置页。 */
export const AiChannelsSettings = memo(AiChannelsSettingsContent)
