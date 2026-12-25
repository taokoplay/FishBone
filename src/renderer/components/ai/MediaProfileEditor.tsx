import { useState } from 'react'
import {
  MEDIA_PROVIDER_PRESETS,
  mediaProviderPreset,
  type AiConfigSnapshot,
  type MediaAuthKind,
  type MediaKind,
  type MediaModelEntry,
  type MediaProfile,
  type MediaProviderId,
} from '../../../shared/ai-config'
import { aiChannelsT as t } from '../../messages/aiChannels'
import { confirmDialog } from '../common/confirm'
import { useDrawerTabReporter } from '../common/DrawerTabContext'
import { DrawerShell } from '../common/DrawerShell'
import { useDrawerResize } from '../common/useDrawerResize'
import { Select } from '../common/Select'
import { Icon, Switch } from '../common/ui'
import { AiSecretInput } from './AiSecretInput'
import { ProviderLogo } from './ProviderLogo'
import { useDrawerOutsideClose } from '../common/useDrawerOutsideClose'
import {
  aiErrorText,
  credentialPayload,
  isHttpEndpoint,
  kindLabel,
  newRowKey,
  providerHint,
  providerLabel,
  type CredentialAction,
} from './ai-utils'

interface MediaRow {
  key: string
  id: string
  name: string
  kind: MediaKind
}

function toRows(models: readonly MediaModelEntry[]): MediaRow[] {
  return models.map((model) => ({
    key: newRowKey(),
    id: model.id,
    name: model.name === model.id ? '' : model.name,
    kind: model.kind,
  }))
}

function authLabel(kind: MediaAuthKind): string {
  if (kind === 'none') return t('authNone')
  if (kind === 'bearer') return t('authBearer')
  return t('authHeader')
}

export function MediaProfileEditor({ initial, revision, onCancel, onSaved }: {
  initial: MediaProfile | null
  revision: number
  onCancel: () => void
  onSaved: (snapshot: AiConfigSnapshot) => void
}) {
  const initialProvider: MediaProviderId = initial?.provider ?? 'openai'
  const initialPreset = mediaProviderPreset(initialProvider)!
  const [provider, setProvider] = useState<MediaProviderId>(initialProvider)
  const [name, setName] = useState(initial?.name ?? providerLabel(initialProvider))
  const [enabled, setEnabled] = useState(initial?.enabled ?? true)
  const [baseUrl, setBaseUrl] = useState(initial ? initial.baseUrl : initialPreset.defaultBaseUrl)
  const [models, setModels] = useState<MediaRow[]>(() => toRows(initial ? initial.models : initialPreset.defaultModels))
  const [modelId, setModelId] = useState(initial?.modelId ?? '')
  const [voice, setVoice] = useState(initial ? initial.voice : initialPreset.defaultVoice)
  const [format, setFormat] = useState(initial?.format ?? '')
  const [cliPath, setCliPath] = useState(initial?.cliPath ?? '')
  const [comfyUser, setComfyUser] = useState(initial?.comfyUser ?? '')
  const [authKind, setAuthKind] = useState<MediaAuthKind>(initial ? initial.authKind : initialPreset.defaultAuthKind)
  const [headerName, setHeaderName] = useState(initial?.headerName ?? '')
  const [credentialAction, setCredentialAction] = useState<CredentialAction>('preserve')
  const [credentialValue, setCredentialValue] = useState('')
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const preset = mediaProviderPreset(provider)!
  const configured = initial?.credentialConfigured ?? false
  const audioProvider = provider === 'xiaomi' || provider === 'minimax'
  const editorTitle = initial ? t('editMedia') : t('newMedia')
  const { width: drawerWidth, resizing, startResize } = useDrawerResize({
    storageKey: 'fb.aiChannelDrawerWidth',
    defaultWidth: 680,
    min: 480,
  })
  useDrawerTabReporter(
    { label: editorTitle, kind: t('tabMedia'), pushContent: true, close: () => { void leave() } },
    drawerWidth,
  )
  useDrawerOutsideClose(() => { void leave() })

  function touch(): void {
    setDirty(true)
    setError('')
  }

  function changeProvider(next: MediaProviderId): void {
    if (initial || next === provider) return
    const nextPreset = mediaProviderPreset(next)!
    setProvider(next)
    if (!name.trim() || name === providerLabel(provider)) setName(providerLabel(next))
    setBaseUrl(nextPreset.defaultBaseUrl)
    setModels(toRows(nextPreset.defaultModels))
    setModelId('')
    setVoice(nextPreset.defaultVoice)
    setFormat('')
    setCliPath('')
    setComfyUser('')
    setAuthKind(nextPreset.defaultAuthKind)
    setHeaderName('')
    setCredentialAction('preserve')
    setCredentialValue('')
    touch()
  }

  function changeAuthKind(next: MediaAuthKind): void {
    setAuthKind(next)
    if (next === 'none') {
      setCredentialAction('preserve')
      setCredentialValue('')
      setHeaderName('')
    }
    touch()
  }

  function changeCredentialValue(value: string): void {
    setCredentialValue(value)
    setCredentialAction((current) => {
      if (value !== '') return 'replace'
      return current === 'replace' ? 'preserve' : current
    })
    touch()
  }

  function addModel(): void {
    setModels((current) => [...current, { key: newRowKey(), id: '', name: '', kind: preset.kinds[0] }])
    touch()
  }

  function changeModel(key: string, patch: Partial<MediaRow>): void {
    const current = models.find((model) => model.key === key)
    if (current && patch.id !== undefined && modelId === current.id) setModelId(patch.id.trim())
    setModels((rows) => rows.map((model) => model.key === key ? { ...model, ...patch } : model))
    touch()
  }

  function removeModel(key: string): void {
    const removed = models.find((model) => model.key === key)
    if (removed && modelId === removed.id) setModelId('')
    setModels((current) => current.filter((model) => model.key !== key))
    touch()
  }

  function validationError(): string | null {
    if (!name.trim()) return t('nameRequired')
    if (provider !== 'dreamina') {
      if (!baseUrl.trim()) return t('needMediaEndpoint')
      if (!isHttpEndpoint(baseUrl)) return t('endpointInvalid')
    }
    const seen = new Set<string>()
    for (const model of models) {
      const id = model.id.trim()
      if (!id) return t('invalidModelId')
      if (seen.has(id)) return t('duplicateModelId')
      seen.add(id)
      if (!preset.kinds.includes(model.kind)) return t('invalid')
    }
    if (modelId && !models.some((model) => model.id.trim() === modelId)) return t('defaultModelMissing')
    if (provider === 'comfyui' && authKind === 'header') {
      const value = headerName.trim()
      if (!value) return t('headerNameRequired')
      if (!/^(?:x-[a-z0-9-]+|authorization)$/i.test(value)) return t('headerNameInvalid')
    }
    if (credentialAction === 'replace' && !credentialValue.trim()) return t('keyRequired')
    return null
  }

  async function leave(): Promise<void> {
    if (busy) return
    if (dirty) {
      const confirmed = await confirmDialog({
        title: t('discardTitle'),
        message: t('discardMessage'),
        confirmLabel: t('discardConfirm'),
        cancelLabel: t('keepEditing'),
        danger: true,
      })
      if (!confirmed) return
    }
    onCancel()
  }

  async function submit(): Promise<void> {
    if (busy) return
    const problem = validationError()
    if (problem) { setError(problem); return }
    const api = window.desktopApi?.ai
    if (!api) { setError(t('desktopUnavailable')); return }
    const payloadModels: MediaModelEntry[] = models.map((model) => {
      const id = model.id.trim()
      return { id, name: model.name.trim() || id, kind: model.kind }
    })
    const usesCredentialField = preset.allowsCredential && (provider !== 'comfyui' || authKind !== 'none')
    setBusy(true)
    setError('')
    try {
      const result = await api.saveMediaProfile({
        expectedRevision: revision,
        ...(initial ? { id: initial.id } : {}),
        name: name.trim(),
        provider,
        enabled,
        baseUrl: provider === 'dreamina' ? '' : baseUrl.trim(),
        models: payloadModels,
        modelId,
        voice: audioProvider ? voice.trim() : '',
        format: audioProvider ? format.trim() : '',
        cliPath: provider === 'dreamina' ? cliPath.trim() : '',
        comfyUser: provider === 'comfyui' ? comfyUser.trim() : '',
        authKind: provider === 'comfyui' ? authKind : preset.defaultAuthKind,
        headerName: provider === 'comfyui' && authKind === 'header' ? headerName.trim() : '',
        credential: credentialPayload(usesCredentialField ? credentialAction : 'preserve', credentialValue),
      })
      if (result.ok) { onSaved(result.snapshot); return }
      setError(aiErrorText(result.code))
    } catch {
      setError(t('saveFailed'))
    } finally {
      setBusy(false)
    }
  }

  const endpointLabel = provider === 'comfyui' ? t('comfyEndpoint') : provider === 'libtv' ? t('mcpEndpoint') : t('mediaEndpoint')

  return (
    <DrawerShell width={drawerWidth} resizing={resizing} onResizeStart={startResize} className="ai-drawer ai-channels">
      <div className="task-drawer-body ai-drawer-body">
        <h4 className="ai-drawer-title">{editorTitle}</h4>

        <div className="ai-group">
          <div className="ai-field">
            <label className="ai-field-label" htmlFor="ai-media-name">{t('serviceName')}</label>
            <input
              id="ai-media-name"
              className="ai-input"
              value={name}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              placeholder={t('serviceNamePlaceholder')}
              onChange={(event) => { setName(event.target.value); touch() }}
            />
          </div>

          <div className="ai-field">
            <div className="ai-field-label">{t('serviceType')}</div>
            {initial ? (
              <div className="ai-static-value ai-static-value-with-icon">
                <ProviderLogo logo={provider} name={providerLabel(provider)} />
                <span>{providerLabel(provider)}</span>
              </div>
            ) : (
              <Select
                id="ai-media-provider"
                aria-label={t('serviceType')}
                value={provider}
                options={MEDIA_PROVIDER_PRESETS.map((item) => ({
                  value: item.id,
                  label: providerLabel(item.id),
                  icon: <ProviderLogo logo={item.id} name={providerLabel(item.id)} />,
                }))}
                onChange={(value) => changeProvider(value as MediaProviderId)}
                disabled={busy}
                menuWidth={230}
                align="left"
              />
            )}
            <div className="hint">{providerHint(provider)}</div>
          </div>

          {provider === 'dreamina' ? (
            <div className="ai-field">
              <label className="ai-field-label" htmlFor="ai-media-cli-path">{t('cliPath')}</label>
              <input
                id="ai-media-cli-path"
                className="ai-input"
                value={cliPath}
                autoComplete="off"
                spellCheck={false}
                placeholder={t('cliPathPlaceholder')}
                onChange={(event) => { setCliPath(event.target.value); touch() }}
              />
              <div className="hint">{t('cliPathHint')}</div>
            </div>
          ) : (
            <div className="ai-field">
              <label className="ai-field-label" htmlFor="ai-media-base-url">{endpointLabel}</label>
              <input
                id="ai-media-base-url"
                className="ai-input"
                value={baseUrl}
                autoComplete="off"
                spellCheck={false}
                placeholder={preset.defaultBaseUrl}
                onChange={(event) => { setBaseUrl(event.target.value); touch() }}
              />
            </div>
          )}

          {provider === 'comfyui' ? (
            <>
              <div className="ai-field">
                <div className="ai-field-label">{t('comfyAuth')}</div>
                <Select
                  id="ai-media-auth-kind"
                  aria-label={t('comfyAuth')}
                  value={authKind}
                  options={(['none', 'bearer', 'header'] as const).map((kind) => ({ value: kind, label: authLabel(kind) }))}
                  onChange={(value) => changeAuthKind(value as MediaAuthKind)}
                  disabled={busy}
                  menuWidth={180}
                  align="left"
                />
              </div>
              {authKind === 'header' ? (
                <div className="ai-field">
                  <label className="ai-field-label" htmlFor="ai-media-header-name">{t('headerName')}</label>
                  <input
                    id="ai-media-header-name"
                    className="ai-input"
                    value={headerName}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={t('headerNamePlaceholder')}
                    onChange={(event) => { setHeaderName(event.target.value); touch() }}
                  />
                </div>
              ) : null}
              <div className="ai-field">
                <label className="ai-field-label" htmlFor="ai-media-comfy-user">{t('comfyUser')}</label>
                <input
                  id="ai-media-comfy-user"
                  className="ai-input"
                  value={comfyUser}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => { setComfyUser(event.target.value); touch() }}
                />
                <div className="hint">{t('comfyUserHint')}</div>
              </div>
            </>
          ) : null}

          {preset.allowsCredential ? (
            provider === 'comfyui' && authKind === 'none' ? (
              <div className="ai-field">
                <div className="ai-field-label">{t('credential')}</div>
                <div className="hint">{t('credentialNoneHint')}</div>
              </div>
            ) : (
              <AiSecretInput
                id="ai-media-key"
                label={t('credential')}
                configured={configured}
                action={credentialAction}
                value={credentialValue}
                hint={t('credentialHint')}
                disabled={busy}
                onChange={changeCredentialValue}
                onClear={() => { setCredentialValue(''); setCredentialAction('clear'); touch() }}
                onRestore={() => { setCredentialAction('preserve'); touch() }}
              />
            )
          ) : (
            <div className="ai-field">
              <div className="ai-field-label">{t('credential')}</div>
              <div className="hint">{provider === 'dreamina' ? t('credentialCliHint') : t('credentialMcpHint')}</div>
            </div>
          )}

          <div className="ai-switch-row">
            <div><div className="ai-field-label">{t('enabled')}</div></div>
            <Switch checked={enabled} disabled={busy} aria-label={t('enabled')} onChange={(next) => { setEnabled(next); touch() }} />
          </div>
        </div>

        <section className="ai-section">
          <div className="ai-section-head">
            <div>
              <div className="set-caption">{t('models')}</div>
              <div className="hint">{t('mediaModelsHint')}</div>
            </div>
            <button type="button" className="set-btn" onClick={addModel} disabled={busy}>{t('addModel')}</button>
          </div>
          <div className="ai-group ai-model-group">
            {models.length === 0 ? (
              <p className="hint ai-model-empty">{t('noMediaModels')}</p>
            ) : (
              <>
                <div className="ai-model-row ai-model-row-media ai-model-head" aria-hidden="true">
                  <span>{t('modelId')}</span>
                  <span>{t('modelName')}</span>
                  <span>{t('modelKind')}</span>
                  <span>{t('defaultBadge')}</span>
                  <span />
                </div>
                {models.map((model, index) => {
                  const trimmedId = model.id.trim()
                  const modelName = model.name.trim() || trimmedId
                  const isDefault = trimmedId !== '' && modelId === trimmedId
                  return (
                    <div className="ai-model-row ai-model-row-media" key={model.key}>
                      <input
                        className="ai-input"
                        value={model.id}
                        autoComplete="off"
                        spellCheck={false}
                        aria-label={`${t('modelId')} ${index + 1}`}
                        placeholder="gpt-image-2"
                        onChange={(event) => changeModel(model.key, { id: event.target.value })}
                      />
                      <input
                        className="ai-input"
                        value={model.name}
                        autoComplete="off"
                        spellCheck={false}
                        aria-label={`${t('modelName')} ${index + 1}`}
                        placeholder={model.id || undefined}
                        onChange={(event) => changeModel(model.key, { name: event.target.value })}
                      />
                      <Select
                        aria-label={`${t('modelKind')} ${index + 1}`}
                        value={model.kind}
                        options={preset.kinds.map((kind) => ({ value: kind, label: kindLabel(kind) }))}
                        onChange={(value) => changeModel(model.key, { kind: value as MediaKind })}
                        disabled={busy}
                        menuWidth={120}
                        align="left"
                      />
                      <button
                        type="button"
                        className="ai-default-btn"
                        aria-pressed={isDefault}
                        aria-label={isDefault
                          ? t('clearDefaultFor', { name: modelName || t('models') })
                          : t('setAsDefaultFor', { name: modelName || t('models') })}
                        disabled={busy || trimmedId === ''}
                        onClick={() => {
                          if (!trimmedId) return
                          setModelId(isDefault ? '' : trimmedId)
                          touch()
                        }}
                      >{isDefault ? t('defaultBadge') : t('setAsDefault')}</button>
                      <button
                        type="button"
                        className="ai-row-remove"
                        aria-label={`${t('removeModel')} ${model.id || index + 1}`}
                        title={t('delete')}
                        onClick={() => removeModel(model.key)}
                        disabled={busy}
                      >
                        <Icon name="trash" size={15} />
                      </button>
                    </div>
                  )
                })}
              </>
            )}
          </div>
        </section>

        {audioProvider ? (
          <section className="ai-section">
            <div className="set-caption">{t('speechSection')}</div>
            <div className="ai-group">
              <div className="ai-field">
                <label className="ai-field-label" htmlFor="ai-media-voice">{t('voice')}</label>
                <input
                  id="ai-media-voice"
                  className="ai-input"
                  value={voice}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={preset.defaultVoice || undefined}
                  onChange={(event) => { setVoice(event.target.value); touch() }}
                />
                <div className="hint">{t('voiceHint')}</div>
              </div>
              <div className="ai-field">
                <label className="ai-field-label" htmlFor="ai-media-format">{t('format')}</label>
                <input
                  id="ai-media-format"
                  className="ai-input"
                  value={format}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="mp3"
                  onChange={(event) => { setFormat(event.target.value); touch() }}
                />
                <div className="hint">{t('formatHint')}</div>
              </div>
            </div>
          </section>
        ) : null}

        {error ? <p className="form-error" role="alert">{error}</p> : null}
        </div>
      <footer className="task-drawer-foot ai-drawer-foot">
        <button type="button" className="btn-ghost" onClick={() => void leave()} disabled={busy}>{t('cancel')}</button>
        <button type="button" className="btn-primary" onClick={() => void submit()} disabled={busy}>
          {busy ? t('saving') : t('save')}
        </button>
      </footer>
    </DrawerShell>
  )
}
