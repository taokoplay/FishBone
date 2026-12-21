import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocale } from '../../../use-locale'
import { savedAppsMessages as t } from '../../../messages/savedApps'
import { confirmDialog } from '../../common/confirm'
import { Popover } from '../../common/Popover'
import { toast } from '../../common/Toast'
import type {
  SavedAppChartEntry, SavedAppChartResult, SavedAppImportItem, SavedAppSource, SavedAppSummary,
} from '../../../../shared/saved-apps'
import { AppIcon } from './AppIcon'
import { CountryPicker } from './CountryPicker'
import {
  chartLabel, countryFlag, countryName, formatCount, formatRating, genreLabel, priceLabel,
  relativeTime, savedAppsError,
} from './helpers'
import { SaIcon, SaSpinner } from './icons'
import { openAllSaved, setSavedAppsChart, setSavedAppsCountry, useSavedAppsStore } from './store'

/** 榜单结果在模块级缓存：切换「排行榜 ↔ 我的收藏」回来时不闪骨架屏；主进程仍有 15 分钟缓存。 */
const chartCache = new Map<string, SavedAppChartResult>()

const CHART_TABS = ['top-free', 'top-paid', 'top-grossing'] as const
const BULK_OPTIONS = [10, 20, 50, 100] as const

function sourceOf(country: string, chart: SavedAppChartResult['chart'], rank: number): SavedAppSource {
  return { type: 'chart', country, chart, rank }
}

export function RankingView({ saved, onOpenSaved, onOpenPreview, onOpenImport, onListChanged }: {
  saved: SavedAppSummary[]
  onOpenSaved: (savedId: string, country: string) => void
  onOpenPreview: (entry: SavedAppChartEntry, country: string, source: SavedAppSource) => void
  onOpenImport: () => void
  onListChanged: () => Promise<void> | void
}) {
  useLocale()
  const { country, chart } = useSavedAppsStore()
  const cacheKey = `${country}:${chart}`
  const [resultState, setResultState] = useState<SavedAppChartResult | null>(() => chartCache.get(cacheKey) ?? null)
  const [loading, setLoading] = useState(() => !chartCache.has(cacheKey))
  /* 切国家 / 榜单的首帧：旧 result 仍属于上一组 country+chart，不能拿它当新榜数据。 */
  const result = resultState && resultState.country === country && resultState.chart === chart ? resultState : null
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [adding, setAdding] = useState(false)
  const [countryOpen, setCountryOpen] = useState(false)
  const [countryAnchor, setCountryAnchor] = useState<HTMLElement | null>(null)
  const [bulkAnchor, setBulkAnchor] = useState<HTMLElement | null>(null)
  /** 本榜内搜索：只筛当前已加载的 100 条，不额外请求。 */
  const [query, setQuery] = useState('')
  const seqRef = useRef(0)

  const loadChart = useCallback(async (force = false) => {
    const api = window.desktopApi?.savedApps
    if (!api) {
      setError(t('chartError'))
      setLoading(false)
      return
    }
    const seq = ++seqRef.current
    setError(null)
    if (force) setRefreshing(true)
    else if (!chartCache.has(cacheKey)) setLoading(true)
    try {
      const next = await api.chart(country, chart, force ? { force: true } : undefined)
      if (seq !== seqRef.current) return
      chartCache.set(cacheKey, next)
      setResultState(next)
      // 新榜写入后主进程会推送 onChanged，命中缓存时名次没有变化。
      if (force) toast(t('refreshChartDone', { country: countryName(country), chart: chartLabel(chart) }))
    } catch (err) {
      if (seq !== seqRef.current) return
      const message = savedAppsError(err, t('chartError'))
      setError(message)
      if (force) toast(savedAppsError(err, t('refreshChartFailed')))
    } finally {
      if (seq === seqRef.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [cacheKey, country, chart])

  useEffect(() => {
    setSelected(new Set())
    setQuery('')
    setResultState(chartCache.get(cacheKey) ?? null)
    setLoading(!chartCache.has(cacheKey))
    setError(null)
    void loadChart(false)
    return () => { seqRef.current += 1 }
  }, [cacheKey, loadChart])

  /* 新榜单返回后把已不存在的选择项剔掉。 */
  useEffect(() => {
    if (!result) return
    const ids = new Set(result.entries.map((entry) => entry.appleId))
    setSelected((prev) => {
      const next = new Set([...prev].filter((id) => ids.has(id)))
      return next.size === prev.size ? prev : next
    })
  }, [result])

  useEffect(() => {
    if (selected.size === 0) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      if (document.querySelector('.popover-layer, .overlay')) return
      setSelected(new Set())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected.size])

  const entries = result?.entries ?? []
  const normalizedQuery = query.trim().toLowerCase()
  const visibleEntries = useMemo(() => {
    if (!normalizedQuery) return entries
    return entries.filter((entry) => {
      const genre = genreLabel(entry.genre)
      return [entry.name, entry.developer, entry.genre, genre, entry.appleId]
        .some((text) => (text || '').toLowerCase().includes(normalizedQuery))
    })
  }, [entries, normalizedQuery])
  const savedByAppleId = useMemo(() => new Map(saved.map((app) => [app.appleId, app])), [saved])
  const savedInChart = useMemo(() => entries.filter((entry) => savedByAppleId.has(entry.appleId)).length, [entries, savedByAppleId])
  const selectedEntries = useMemo(() => entries.filter((entry) => selected.has(entry.appleId)), [entries, selected])
  const selectedCount = selectedEntries.length
  const allSelected = visibleEntries.length > 0 && visibleEntries.every((entry) => selected.has(entry.appleId))
  const someSelected = visibleEntries.some((entry) => selected.has(entry.appleId)) && !allSelected

  const toggleSelect = (appleId: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(appleId)) next.delete(appleId); else next.add(appleId)
      return next
    })
  }

  const toggleAll = () => {
    if (allSelected) setSelected(new Set())
    else setSelected((prev) => {
      const next = new Set(prev)
      for (const entry of visibleEntries) next.add(entry.appleId)
      return next
    })
  }

  const importItems = (subset: SavedAppChartEntry[]): SavedAppImportItem[] =>
    subset.map((entry) => ({ appleId: entry.appleId, country, source: sourceOf(country, chart, entry.rank) }))

  const saveOne = async (entry: SavedAppChartEntry) => {
    if (adding) return
    if (savedByAppleId.has(entry.appleId)) { toast(t('alreadySavedToast')); return }
    setAdding(true)
    try {
      const res = await window.desktopApi.savedApps.addMany(importItems([entry]))
      if (res.added > 0) toast(t('savedToast'))
      else toast(t('alreadySavedToast'))
      await onListChanged()
    } catch (err) {
      toast(savedAppsError(err, t('importFailed')))
    } finally {
      setAdding(false)
    }
  }

  const saveSelected = async () => {
    if (adding || selectedCount === 0) return
    const fresh = selectedEntries.filter((entry) => !savedByAppleId.has(entry.appleId))
    const skipped = selectedCount - fresh.length
    if (fresh.length === 0) {
      toast(t('allSelectedAlreadySavedToast'))
      setSelected(new Set())
      return
    }
    setAdding(true)
    try {
      await window.desktopApi.savedApps.addMany(importItems(fresh))
      toast(t('savedSelectedToast', { count: fresh.length, skipped: skipped > 0 ? t('savedSelectedSkipped', { count: skipped }) : '' }))
      setSelected(new Set())
      await onListChanged()
    } catch (err) {
      toast(savedAppsError(err, t('importFailed')))
    } finally {
      setAdding(false)
    }
  }

  const askBulkImport = async (n: number) => {
    setBulkAnchor(null)
    const subset = entries.slice(0, n)
    if (subset.length === 0) return
    const fresh = subset.filter((entry) => !savedByAppleId.has(entry.appleId))
    const skipped = subset.length - fresh.length
    if (fresh.length === 0) { toast(t('importTopAllSavedToast', { count: n })); return }
    const ok = await confirmDialog({
      title: t('importConfirmTitle', { country: countryName(country), chart: chartLabel(chart), count: n }),
      message: skipped > 0
        ? t('importConfirmBody', { newCount: fresh.length, skipped })
        : t('importConfirmBodyNoSkip', { newCount: fresh.length }),
      confirmLabel: t('importConfirmAction', { count: fresh.length }),
      cancelLabel: t('cancel'),
    })
    if (!ok) return
    setAdding(true)
    try {
      await window.desktopApi.savedApps.addMany(importItems(subset))
      toast(t('bulkImportDone', { count: fresh.length }))
      setSelected(new Set())
      await onListChanged()
      openAllSaved()
    } catch (err) {
      toast(savedAppsError(err, t('importFailed')))
    } finally {
      setAdding(false)
    }
  }

  const openRow = (entry: SavedAppChartEntry) => {
    const savedApp = savedByAppleId.get(entry.appleId)
    if (savedApp) onOpenSaved(savedApp.id, country)
    else onOpenPreview(entry, country, sourceOf(country, chart, entry.rank))
  }

  const bulkOptions = useMemo(() => {
    const options: number[] = BULK_OPTIONS.filter((n) => n <= entries.length)
    if (options.length === 0 && entries.length > 0) options.push(entries.length)
    return options
  }, [entries.length])

  const updated = result ? relativeTime(result.fetchedAt) : '—'
  const sourceNote = result?.source === 'legacy-rss' ? t('sourceLegacyRss') : t('sourceMarketingTools')

  return (
    <div className="sa-scroll">
      <section className="sa-page sa-ranking-page" aria-label={t('rankingsTitle')}>
        <header className="sa-page-head">
          <div>
            <h1 className="sa-page-title">{t('rankingsTitle')}</h1>
            <p className="sa-page-lead">{t('rankingsLead')}</p>
          </div>
          <div className="sa-page-actions">
            <button type="button" className="sa-btn sa-btn-primary" onClick={onOpenImport}>
              <SaIcon name="plus" size={13} />{t('importApp')}
            </button>
          </div>
        </header>

        <div className="sa-controls">
          <div className="sa-ctrl-wrap">
            <button
              type="button"
              className="sa-ctrl-country"
              aria-haspopup="listbox"
              aria-expanded={countryOpen}
              aria-label={t('chooseCountry')}
              onClick={(event) => {
                setCountryAnchor(event.currentTarget)
                setCountryOpen((open) => !open)
              }}
            >
              <span className="sa-ctrl-flag" aria-hidden="true">{countryFlag(country)}</span>
              <span>{countryName(country)}</span>
              <span className="sa-chev"><SaIcon name="chevron" size={12} /></span>
            </button>
            <CountryPicker
              open={countryOpen}
              anchor={countryAnchor}
              selected={country}
              onSelect={(code) => setSavedAppsCountry(code)}
              onClose={() => setCountryOpen(false)}
            />
          </div>

          <div className="sa-chart-tabs" role="tablist" aria-label={t('chartTabsLabel')}>
            {CHART_TABS.map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={chart === key}
                className={`sa-chart-tab${chart === key ? ' active' : ''}`}
                onClick={() => setSavedAppsChart(key)}
              >
                {chartLabel(key)}
                {key === 'top-grossing' && <span className="sa-mini-tag">{t('experiment')}</span>}
              </button>
            ))}
          </div>

          <div className="sa-search-box sa-rank-search-box">
            <SaIcon name="search" size={14} />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && query) { event.stopPropagation(); setQuery('') }
              }}
              placeholder={t('chartSearchPlaceholder')}
              aria-label={t('chartSearchLabel')}
              autoComplete="off"
            />
            {query && (
              <button type="button" className="sa-search-clear" aria-label={t('chartSearchClear')} title={t('chartSearchClear')} onClick={() => setQuery('')}>
                <SaIcon name="x" size={12} />
              </button>
            )}
          </div>

          <div className="sa-controls-right">
            <span className="sa-updated">
              {refreshing ? t('refreshing') : result ? t('updatedAgo', { time: updated }) : t('chartLoading')}
            </span>
            <button
              type="button"
              className="sa-icon-btn"
              title={t('refreshChart')}
              aria-label={t('refreshChart')}
              disabled={refreshing || loading}
              onClick={() => void loadChart(true)}
            >
              {refreshing ? <SaSpinner size={14} /> : <SaIcon name="refresh" size={14} />}
            </button>
            <div className="sa-ctrl-wrap">
              <button
                type="button"
                className="sa-btn sa-btn-sm"
                aria-haspopup="menu"
                aria-expanded={bulkAnchor != null}
                disabled={entries.length === 0 || loading || adding}
                onClick={(event) => setBulkAnchor(bulkAnchor ? null : event.currentTarget)}
              >
                {t('importTopNShort')}
                <span className="sa-chev"><SaIcon name="chevron" size={11} /></span>
              </button>
              <Popover
                open={bulkAnchor != null}
                anchor={bulkAnchor}
                align="right"
                width={250}
                estimatedHeight={230}
                maxHeight={360}
                onOutsideClick={() => setBulkAnchor(null)}
                className="sa-pop-layer sa-bulk-layer"
              >
                <div className="sa-bulk-pop" onClick={(event) => event.stopPropagation()}>
                  <div className="sa-pop-head">{t('importTopMenuHead')}</div>
                  {bulkOptions.map((n) => {
                    const subset = entries.slice(0, n)
                    const freshCount = subset.filter((entry) => !savedByAppleId.has(entry.appleId)).length
                    return (
                      <button
                        key={n}
                        type="button"
                        className="sa-pop-item"
                        onClick={() => void askBulkImport(n)}
                      >
                        <span>{t('importTopNOption', { count: n })}</span>
                        <span className="sa-pop-item-meta">
                          {freshCount > 0 ? t('importTopNewCount', { count: freshCount }) : t('importTopAllSaved')}
                        </span>
                      </button>
                    )
                  })}
                  <div className="sa-pop-foot">{t('importTopMenuFoot')}</div>
                </div>
              </Popover>
            </div>
          </div>
        </div>

        <div className="sa-list-meta">
          <button
            type="button"
            className="sa-check-line"
            aria-pressed={allSelected}
            aria-label={t('selectAll')}
            disabled={visibleEntries.length === 0}
            onClick={toggleAll}
          >
            <span className={`sa-cbx${allSelected ? ' on' : someSelected ? ' partial' : ''}`}>
              {allSelected && <SaIcon name="check" size={11} />}
              {someSelected && <span className="sa-cbx-minus" aria-hidden="true" />}
            </span>
            {t('selectAll')}
          </button>
          <span className="sa-list-summary">
            <strong>{countryName(country)} · {chartLabel(chart)}</strong>
            {' · '}{normalizedQuery
              ? t('chartSearchResult', { shown: visibleEntries.length, total: entries.length })
              : t('chartCount', { count: entries.length })}
            {savedInChart > 0 && <span>{' · '}{t('chartSummarySaved', { count: savedInChart })}</span>}
          </span>
          <span className="sa-spacer" />
          <span className="sa-list-source">{sourceNote}</span>
        </div>

        {!result && !error ? (
          <div className="sa-rank-list" aria-busy="true" aria-label={t('chartLoading')} role="status">
            <div className="sa-rank-head">
              <span /><span>{t('colRank')}</span><span /><span>{t('colApp')}</span>
              <span className="sa-col-cat">{t('colCategory')}</span><span>{t('colRating')}</span>
              <span className="sa-col-price">{t('colPrice')}</span><span className="sa-col-save">{t('colSaved')}</span>
            </div>
            {Array.from({ length: 8 }).map((_, index) => (
              <div className="sa-rank-row sa-skel-row" key={index}>
                <span className="sa-skel sa-skel-cbx" />
                <span className="sa-skel sa-skel-rank" />
                <span className="sa-skel sa-skel-icon" />
                <span className="sa-skel-col"><span className="sa-skel sa-skel-name" /><span className="sa-skel sa-skel-dev" /></span>
                <span className="sa-skel sa-skel-cat sa-col-cat" />
                <span className="sa-skel sa-skel-rating" />
                <span className="sa-skel sa-skel-price sa-col-price" />
                <span className="sa-skel sa-skel-btn sa-col-save" />
              </div>
            ))}
          </div>
        ) : error && !result ? (
          <div className="sa-state-card" role="alert">
            <span className="sa-state-ico"><SaIcon name="alert" size={22} /></span>
            <h3>{t('chartError')}</h3>
            <p>{error}</p>
            <button type="button" className="sa-btn sa-btn-primary" onClick={() => void loadChart(false)}>{t('retry')}</button>
          </div>
        ) : entries.length === 0 ? (
          <div className="sa-state-card">
            <span className="sa-state-ico"><SaIcon name="globe" size={22} /></span>
            <h3>{t('chartEmpty')}</h3>
            <p>{t('chartEmptyHint')}</p>
            <button type="button" className="sa-btn sa-btn-primary" onClick={() => void loadChart(true)}>{t('retry')}</button>
          </div>
        ) : visibleEntries.length === 0 ? (
          <div className="sa-state-card sa-search-empty">
            <span className="sa-state-ico"><SaIcon name="search" size={22} /></span>
            <h3>{t('chartSearchEmpty')}</h3>
            <p>{t('chartSearchEmptyHint', { query: query.trim(), total: entries.length })}</p>
            <button type="button" className="sa-btn" onClick={() => setQuery('')}>{t('chartSearchClear')}</button>
          </div>
        ) : (
          <>
            {error && (
              <div className="sa-inline-error" role="alert">
                <SaIcon name="alert" size={14} />
                <span>{error}</span>
                <button type="button" className="sa-linklike" onClick={() => void loadChart(true)}>{t('retry')}</button>
              </div>
            )}
            <div className="sa-rank-list" role="list" aria-label={t('chartListLabel', { country: countryName(country), chart: chartLabel(chart) })}>
              <div className="sa-rank-head" aria-hidden="true">
                <span /><span>{t('colRank')}</span><span /><span>{t('colApp')}</span>
                <span className="sa-col-cat">{t('colCategory')}</span>
                <span>{t('colRating')}</span>
                <span className="sa-col-price">{t('colPrice')}</span>
                <span className="sa-col-save">{t('colSaved')}</span>
              </div>
              {visibleEntries.map((entry) => {
                const savedApp = savedByAppleId.get(entry.appleId)
                const isSaved = Boolean(savedApp)
                const checked = selected.has(entry.appleId)
                return (
                  <div
                    key={entry.appleId}
                    className={`sa-rank-row${checked ? ' selected' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => openRow(entry)}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget) return
                      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openRow(entry) }
                    }}
                  >
                    <button
                      type="button"
                      className={`sa-cbx${checked ? ' on' : ''}`}
                      role="checkbox"
                      aria-checked={checked}
                      aria-label={t('selectRowLabel', { name: entry.name })}
                      onClick={(event) => { event.stopPropagation(); toggleSelect(entry.appleId) }}
                      onKeyDown={(event) => event.stopPropagation()}
                    >
                      {checked && <SaIcon name="check" size={11} />}
                    </button>
                    <span className={`sa-rank-no${entry.rank <= 3 ? ' top' : ''}`}>{entry.rank}</span>
                    <AppIcon src={entry.iconUrl} name={entry.name} size={42} />
                    <div className="sa-rank-app">
                      <div className="sa-rank-name" title={entry.name}>{entry.name}</div>
                      <div className="sa-rank-dev" title={entry.developer}>{entry.developer}</div>
                    </div>
                    <span className="sa-rank-cat sa-col-cat" title={genreLabel(entry.genre)}>{genreLabel(entry.genre)}</span>
                    <span className="sa-rank-rating">
                      {entry.rating > 0 ? (
                        <>
                          <span className="sa-star"><SaIcon name="star" size={11} /></span>
                          {formatRating(entry.rating)}
                          <span className="sa-rank-count">({formatCount(entry.ratingCount)})</span>
                        </>
                      ) : <span className="sa-muted">—</span>}
                    </span>
                    <span className="sa-rank-price sa-col-price">{priceLabel(entry.price, entry.priceText)}</span>
                    <span className="sa-rank-action sa-col-save">
                      <button
                        type="button"
                        className={`sa-save-btn${isSaved ? ' saved' : ''}`}
                        disabled={adding}
                        onClick={(event) => { event.stopPropagation(); void saveOne(entry) }}
                        onKeyDown={(event) => event.stopPropagation()}
                      >
                        {isSaved
                          ? <><SaIcon name="check" size={12} />{t('savedBadge')}</>
                          : <><SaIcon name="plus" size={12} />{t('save')}</>}
                      </button>
                    </span>
                  </div>
                )
              })}
            </div>
          </>
        )}

        {selectedCount > 0 && (
          <div className="sa-selection-bar" role="status" aria-label={t('selectionBarLabel')}>
            <span className="sa-sel-count">{t('selectionCount', { count: selectedCount })}</span>
            <span className="sa-sel-hint">{t('selectionHint', { country: countryName(country), chart: chartLabel(chart) })}</span>
            <button type="button" className="sa-btn sa-btn-primary sa-btn-sm" disabled={adding} onClick={() => void saveSelected()}>
              {t('saveSelected')}
            </button>
            <button type="button" className="sa-btn sa-btn-ghost sa-btn-sm" disabled={adding} onClick={() => setSelected(new Set())}>
              {t('cancel')}
            </button>
          </div>
        )}

        <div className="sa-data-note">
          <SaIcon name="info" size={13} />
          <span>{t('dataNote', { country: countryName(country), chart: chartLabel(chart), time: updated })}</span>
        </div>
      </section>
    </div>
  )
}
