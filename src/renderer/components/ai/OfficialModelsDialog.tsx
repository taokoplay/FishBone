import { useEffect, useMemo, useRef, useState } from 'react'
import type { AiModelEntry, ModelProviderPreset } from '../../../shared/ai-config'
import { aiChannelsT as t } from '../../messages/aiChannels'
import { Modal } from '../Modal'

const ROW_HEIGHT = 48
const VIEWPORT_HEIGHT = 384
const OVERSCAN = 3

function formatContextWindow(value: number): string {
  if (value >= 1_000_000) {
    const millions = value / 1_000_000
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`
  }
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`
  return String(value)
}

/**
 * 「官方模型」弹窗：按需读取 provider-models/{provider}.json（models.dev 完整对话模型目录），
 * 支持搜索、多选和虚拟列表；切换搜索时重建窗口，不随目录大小创建全部 DOM。
 */
export function OfficialModelsDialog({ provider, existingIds, onAdd, onClose }: {
  provider: ModelProviderPreset
  existingIds: string[]
  onAdd: (models: AiModelEntry[]) => void
  onClose: () => void
}) {
  const [models, setModels] = useState<AiModelEntry[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [scrollTop, setScrollTop] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const existing = useMemo(() => new Set(existingIds.filter(Boolean)), [existingIds])

  useEffect(() => {
    let alive = true
    setModels(null)
    setLoadFailed(false)
    setQuery('')
    setSelected(new Set())
    setScrollTop(0)
    fetch(`./provider-models/${provider.id}.json`)
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status))
        return response.json() as Promise<unknown>
      })
      .then((value) => {
        if (!alive) return
        if (!Array.isArray(value)) throw new Error('invalid model catalog')
        const list: AiModelEntry[] = []
        for (const item of value) {
          if (!item || typeof item !== 'object') continue
          const raw = item as Record<string, unknown>
          const id = typeof raw.id === 'string' ? raw.id.trim() : ''
          if (!id) continue
          const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name : id
          const contextWindow = typeof raw.contextWindow === 'number' && Number.isFinite(raw.contextWindow) ? raw.contextWindow : undefined
          list.push(contextWindow === undefined ? { id, name } : { id, name, contextWindow })
        }
        setModels(list)
      })
      .catch(() => { if (alive) setLoadFailed(true) })
    return () => { alive = false }
  }, [provider.id, reloadToken])

  const filtered = useMemo(() => {
    if (!models) return []
    const keyword = query.trim().toLowerCase()
    if (!keyword) return models
    return models.filter((model) => model.id.toLowerCase().includes(keyword) || model.name.toLowerCase().includes(keyword))
  }, [models, query])

  const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN)
  const end = Math.min(filtered.length, Math.ceil((scrollTop + VIEWPORT_HEIGHT) / ROW_HEIGHT) + OVERSCAN)
  const visible = filtered.slice(start, end)

  function toggle(id: string): void {
    if (existing.has(id)) return
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function changeQuery(value: string): void {
    setQuery(value)
    setScrollTop(0)
    if (listRef.current) listRef.current.scrollTop = 0
  }

  function submit(): void {
    if (!models || selected.size === 0) return
    onAdd(models.filter((model) => selected.has(model.id)))
  }

  const footer = (
    <>
      <span className="ai-official-selected">{t('officialModelsSelected', { count: selected.size })}</span>
      <button type="button" className="btn-ghost" onClick={onClose}>{t('cancel')}</button>
      <button type="button" className="btn-primary" onClick={submit} disabled={selected.size === 0 || !models}>
        {t('officialModelsAdd', { count: selected.size })}
      </button>
    </>
  )

  return (
    <Modal open title={t('officialModelsTitle', { name: provider.name })} onClose={onClose} width={680} footer={footer}>
      {models ? <p className="ai-official-hint">{t('officialModelsHint', { count: models.length })}</p> : null}
      {loadFailed ? (
        <div className="ai-official-state" role="alert">
          <span>{t('officialModelsLoadFailed')}</span>
          <button type="button" className="set-btn" onClick={() => setReloadToken((value) => value + 1)}>{t('retry')}</button>
        </div>
      ) : models === null ? (
        <div className="ai-official-state" role="status">{t('officialModelsLoading')}</div>
      ) : models.length === 0 ? (
        <div className="ai-official-state">{t('officialModelsNoModels')}</div>
      ) : (
        <>
          <div className="ai-official-toolbar">
            <input
              className="ai-input ai-official-search"
              value={query}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              placeholder={t('officialModelsSearch')}
              aria-label={t('officialModelsSearch')}
              onChange={(event) => changeQuery(event.target.value)}
            />
            <span className="ai-official-count">{t('modelCount', { count: filtered.length })}</span>
          </div>
          {filtered.length === 0 ? (
            <div className="ai-official-state">{t('officialModelsEmpty')}</div>
          ) : (
            <div
              className="ai-official-list"
              ref={listRef}
              role="group"
              aria-label={t('officialModels')}
              style={{ height: Math.min(VIEWPORT_HEIGHT, filtered.length * ROW_HEIGHT) }}
              onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
            >
              <div className="ai-official-list-inner" style={{ height: filtered.length * ROW_HEIGHT }}>
                {visible.map((model, index) => {
                  const added = existing.has(model.id)
                  return (
                    <label
                      key={model.id}
                      className={`ai-official-row${added ? ' is-added' : ''}`}
                      style={{ top: (start + index) * ROW_HEIGHT }}
                      title={model.id}
                    >
                      <input
                        type="checkbox"
                        checked={added || selected.has(model.id)}
                        disabled={added}
                        onChange={() => toggle(model.id)}
                      />
                      <span className="ai-official-row-main">
                        <span className="ai-official-row-name">{model.name || model.id}</span>
                        {model.name && model.name !== model.id ? <code className="ai-official-row-id">{model.id}</code> : null}
                      </span>
                      <span className="ai-official-row-side">
                        {added ? <span className="ai-chip ai-chip-muted">{t('officialModelsAdded')}</span> : null}
                        {model.contextWindow ? (
                          <span className="ai-official-row-context" title={t('contextWindow')}>{formatContextWindow(model.contextWindow)}</span>
                        ) : null}
                      </span>
                    </label>
                  )
                })}
              </div>
            </div>
          )}
        </>
      )}
    </Modal>
  )
}
