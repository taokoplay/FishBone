import { useState } from 'react'
import {
  AI_MODEL_PROTOCOLS,
  MODEL_PROVIDER_CATALOG_GENERATED_AT,
  MODEL_PROVIDER_PRESETS,
  modelProviderPreset,
  modelProviderPresetByBaseUrl,
  type AiConfigSnapshot,
  type AiModelChannel,
  type AiModelEntry,
  type AiModelProtocol,
} from '../../../shared/ai-config'
import { aiChannelsT as t } from '../../messages/aiChannels'
import { confirmDialog } from '../common/confirm'
import { useDrawerTabReporter } from '../common/DrawerTabContext'
import { DrawerShell } from '../common/DrawerShell'
import { useDrawerResize } from '../common/useDrawerResize'
import { Select } from '../common/Select'
import { Icon, Switch } from '../common/ui'
import { AiSecretInput } from './AiSecretInput'
import { OfficialModelsDialog } from './OfficialModelsDialog'
import { ProviderLogo } from './ProviderLogo'
import { useDrawerOutsideClose } from '../common/useDrawerOutsideClose'
import {
  aiErrorText,
  credentialPayload,
  isHttpEndpoint,
  newRowKey,
  protocolLabel,
  type CredentialAction,
} from './ai-utils'

interface ModelRow {
  key: string
  id: string
  name: string
  contextWindow: string
}

type ProviderMode = 'preset' | 'custom'

function modelRowsFromEntries(entries: readonly AiModelEntry[]): ModelRow[] {
  return entries.map((model) => ({
    key: newRowKey(),
    id: model.id,
    name: model.name === model.id ? '' : model.name,
    contextWindow: model.contextWindow === undefined ? '' : String(model.contextWindow),
  }))
}

/** 309 个服务商选项常驻，避免每次抽屉内输入都重新生成选项数组。 */
const PROVIDER_PRESET_OPTIONS = MODEL_PROVIDER_PRESETS.map((preset) => ({
  value: preset.id,
  label: preset.name,
  icon: <ProviderLogo logo={preset.logo} name={preset.name} />,
}))

export function ModelChannelEditor({ initial, revision, onCancel, onSaved }: {
  initial: AiModelChannel | null
  revision: number
  onCancel: () => void
  onSaved: (snapshot: AiConfigSnapshot) => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [protocol, setProtocol] = useState<AiModelProtocol>(initial?.protocol ?? 'openai-chat')
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? '')
  const [enabled, setEnabled] = useState(initial?.enabled ?? true)
  const [models, setModels] = useState<ModelRow[]>(() => modelRowsFromEntries(initial?.models ?? []))
  const [credentialAction, setCredentialAction] = useState<CredentialAction>('preserve')
  const [credentialValue, setCredentialValue] = useState('')
  const [presetId, setPresetId] = useState('')
  const [providerMode, setProviderMode] = useState<ProviderMode>('preset')
  const [officialOpen, setOfficialOpen] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const configured = initial?.credentialConfigured ?? false
  const editorTitle = initial ? t('editChannel') : t('newChannel')
  const { width: drawerWidth, resizing, startResize } = useDrawerResize({
    storageKey: 'fb.aiChannelDrawerWidth',
    defaultWidth: 680,
    min: 480,
  })
  useDrawerTabReporter(
    { label: editorTitle, kind: t('tabModels'), pushContent: true, close: () => { void leave() } },
    drawerWidth,
  )
  useDrawerOutsideClose(() => { void leave() })

  function touch(): void {
    setDirty(true)
    setError('')
  }

  function applyProviderPreset(id: string): void {
    const preset = modelProviderPreset(id)
    if (!preset) return
    setPresetId(id)
    setName(preset.name)
    setProtocol(preset.protocol)
    setBaseUrl(preset.baseUrl)
    setModels(modelRowsFromEntries(preset.models))
    setCredentialValue('')
    setCredentialAction('preserve')
    touch()
  }

  function changeProviderMode(mode: ProviderMode): void {
    if (mode === providerMode) return
    setProviderMode(mode)
  }

  function changeCredentialValue(value: string): void {
    setCredentialValue(value)
    setCredentialAction((current) => {
      if (value !== '') return 'replace'
      return current === 'replace' ? 'preserve' : current
    })
    touch()
  }

  function clearCredential(): void {
    setCredentialValue('')
    setCredentialAction('clear')
    touch()
  }

  function keepCredential(): void {
    setCredentialAction('preserve')
    touch()
  }

  function addModel(): void {
    setModels((current) => [...current, { key: newRowKey(), id: '', name: '', contextWindow: '' }])
    touch()
  }

  function addOfficialModels(entries: AiModelEntry[]): void {
    const existingIds = new Set(models.map((model) => model.id.trim()).filter(Boolean))
    const additions = modelRowsFromEntries(entries.filter((model) => !existingIds.has(model.id)))
    if (additions.length > 0) {
      setModels((current) => [...current, ...additions])
      touch()
    }
    setOfficialOpen(false)
  }

  function changeModel(key: string, patch: Partial<ModelRow>): void {
    setModels((current) => current.map((model) => model.key === key ? { ...model, ...patch } : model))
    touch()
  }

  function removeModel(key: string): void {
    setModels((current) => current.filter((model) => model.key !== key))
    touch()
  }

  function validationError(): string | null {
    if (!name.trim()) return t('nameRequired')
    if (!baseUrl.trim()) return t('endpointRequired')
    if (!isHttpEndpoint(baseUrl)) return t('endpointInvalid')
    const seen = new Set<string>()
    for (const model of models) {
      const id = model.id.trim()
      if (!id) return t('invalidModelId')
      if (seen.has(id)) return t('duplicateModelId')
      seen.add(id)
      const windowText = model.contextWindow.trim()
      if (windowText) {
        const value = Number(windowText)
        if (!/^\d+$/.test(windowText) || !Number.isSafeInteger(value) || value <= 0 || value > 10_000_000) {
          return t('invalidContextWindow')
        }
      }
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
    const payloadModels: AiModelEntry[] = models.map((model) => {
      const id = model.id.trim()
      const contextWindow = model.contextWindow.trim()
      const entry: AiModelEntry = { id, name: model.name.trim() || id }
      if (contextWindow) entry.contextWindow = Number(contextWindow)
      return entry
    })
    setBusy(true)
    setError('')
    try {
      const result = await api.saveModelChannel({
        expectedRevision: revision,
        ...(initial ? { id: initial.id } : {}),
        name: name.trim(),
        protocol,
        baseUrl: baseUrl.trim(),
        enabled,
        models: payloadModels,
        credential: credentialPayload(credentialAction, credentialValue),
      })
      if (result.ok) { onSaved(result.snapshot); return }
      setError(aiErrorText(result.code))
    } catch {
      setError(t('saveFailed'))
    } finally {
      setBusy(false)
    }
  }

  /* 官方模型按端点优先匹配；选了预设后改成中转地址时仍保留该预设的官方目录。 */
  const officialPreset = modelProviderPresetByBaseUrl(baseUrl) ?? (presetId ? modelProviderPreset(presetId) : undefined)

  return (
    <DrawerShell width={drawerWidth} resizing={resizing} onResizeStart={startResize} className="ai-drawer ai-channels">
      <div className="task-drawer-body ai-drawer-body">
        <h4 className="ai-drawer-title">{editorTitle}</h4>

        <div className="ai-group">
          {initial === null ? (
            <div className="ai-field">
              <div className="ai-provider-mode-row">
                <div className="set-tabs ai-provider-mode-tabs" role="tablist" aria-label={t('providerMode')}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={providerMode === 'preset'}
                    className={`set-tab${providerMode === 'preset' ? ' active' : ''}`}
                    onClick={() => changeProviderMode('preset')}
                  >{t('providerTabPreset')}</button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={providerMode === 'custom'}
                    className={`set-tab${providerMode === 'custom' ? ' active' : ''}`}
                    onClick={() => changeProviderMode('custom')}
                  >{t('providerTabCustom')}</button>
                </div>
                {providerMode === 'preset' ? (
                  <Select
                    id="ai-channel-preset"
                    aria-label={t('providerPreset')}
                    value={presetId}
                    options={PROVIDER_PRESET_OPTIONS}
                    onChange={applyProviderPreset}
                    disabled={busy}
                    menuWidth={320}
                    menuMaxWidth={420}
                    searchable
                    align="left"
                    placeholder={t('providerPresetPlaceholder')}
                  />
                ) : null}
              </div>
              <div className="hint">
                {providerMode === 'preset'
                  ? t('providerPresetHint', {
                    count: MODEL_PROVIDER_PRESETS.length,
                    date: MODEL_PROVIDER_CATALOG_GENERATED_AT.slice(0, 10),
                  })
                  : t('providerCustomHint')}
              </div>
            </div>
          ) : null}
          <div className="ai-field">
            <label className="ai-field-label" htmlFor="ai-channel-name">{t('channelName')}</label>
            <input
              id="ai-channel-name"
              className="ai-input"
              value={name}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              placeholder={t('channelNamePlaceholder')}
              onChange={(event) => { setName(event.target.value); touch() }}
            />
          </div>

          <div className="ai-field">
            <div className="ai-field-label">{t('protocol')}</div>
            <Select
              id="ai-channel-protocol"
              aria-label={t('protocol')}
              value={protocol}
              options={AI_MODEL_PROTOCOLS.map((item) => ({ value: item, label: protocolLabel(item) }))}
              onChange={(value) => { setProtocol(value as AiModelProtocol); touch() }}
              disabled={busy}
              menuWidth={230}
              align="left"
            />
            <div className="hint">{t('protocolHint')}</div>
          </div>

          <div className="ai-field">
            <label className="ai-field-label" htmlFor="ai-channel-base-url">{t('baseUrl')}</label>
            <input
              id="ai-channel-base-url"
              className="ai-input"
              value={baseUrl}
              autoComplete="off"
              spellCheck={false}
              placeholder={t('baseUrlPlaceholder')}
              onChange={(event) => { setBaseUrl(event.target.value); touch() }}
            />
            <div className="hint">{t('baseUrlHint')}</div>
          </div>

          <AiSecretInput
            id="ai-channel-key"
            label={t('apiKey')}
            configured={configured}
            action={credentialAction}
            value={credentialValue}
            hint={t('apiKeyHint')}
            disabled={busy}
            onChange={changeCredentialValue}
            onClear={clearCredential}
            onRestore={keepCredential}
          />

          <div className="ai-switch-row">
            <div>
              <div className="ai-field-label">{t('enabled')}</div>
            </div>
            <Switch checked={enabled} disabled={busy} aria-label={t('enabled')} onChange={(next) => { setEnabled(next); touch() }} />
          </div>
        </div>

        <section className="ai-section">
          <div className="ai-section-head">
            <div>
              <div className="set-caption">{t('models')}</div>
              <div className="hint">{t('modelsHint')}</div>
            </div>
            <div className="ai-section-actions">
              <button
                type="button"
                className="set-btn"
                onClick={() => setOfficialOpen(true)}
                disabled={busy || !officialPreset || officialPreset.models.length === 0}
                title={officialPreset && officialPreset.models.length > 0 ? undefined : t('officialModelsNeedsProvider')}
              >{t('officialModels')}</button>
              <button type="button" className="set-btn" onClick={addModel} disabled={busy}>{t('addModel')}</button>
            </div>
          </div>
          <div className="ai-group ai-model-group">
            <div className="ai-model-row ai-model-head" aria-hidden="true">
              <span>{t('modelId')}</span>
              <span>{t('modelName')}</span>
              <span>{t('contextWindow')}</span>
              <span />
            </div>
            {models.length === 0 ? (
              <p className="hint ai-model-empty">{t('noModels')}</p>
            ) : (
              models.map((model, index) => (
                <div className="ai-model-row" key={model.key}>
                  <input
                    className="ai-input"
                    value={model.id}
                    autoComplete="off"
                    spellCheck={false}
                    aria-label={`${t('modelId')} ${index + 1}`}
                    placeholder="gpt-4.1"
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
                  <input
                    className="ai-input"
                    value={model.contextWindow}
                    inputMode="numeric"
                    aria-label={`${t('contextWindow')} ${index + 1}`}
                    placeholder={t('contextWindowPlaceholder')}
                    onChange={(event) => changeModel(model.key, { contextWindow: event.target.value })}
                  />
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
              ))
            )}
          </div>
        </section>

        {error ? <p className="form-error" role="alert">{error}</p> : null}
        </div>
      <footer className="task-drawer-foot ai-drawer-foot">
        <button type="button" className="btn-ghost" onClick={() => void leave()} disabled={busy}>{t('cancel')}</button>
        <button type="button" className="btn-primary" onClick={() => void submit()} disabled={busy}>
          {busy ? t('saving') : t('save')}
        </button>
      </footer>
      {officialOpen && officialPreset && officialPreset.models.length > 0 ? (
        <OfficialModelsDialog
          provider={officialPreset}
          existingIds={models.map((model) => model.id.trim()).filter(Boolean)}
          onAdd={addOfficialModels}
          onClose={() => setOfficialOpen(false)}
        />
      ) : null}
    </DrawerShell>
  )
}
