import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocale } from '../../../use-locale'
import { savedAppsMessages as t } from '../../../messages/savedApps'
import type { SavedAppChartEntry, SavedAppSource } from '../../../../shared/saved-apps'
import type { DiscoveryPage } from '../../../../shared/discovery'
import { SourceLayoutControl, SourcePageHeader } from '../../discovery/SourcePage'
import { SaIcon } from './icons'
import { ImportAppModal } from './ImportAppModal'
import { RankingView, type RankingOptions } from './RankingView'
import { SavedAppDrawer, type SavedAppDrawerTarget, type SavedAppDrawerTabs } from './SavedAppDrawer'
import { SavedView } from './SavedView'
import { openAllSaved, openRankings, patchSavedAppsList, useSavedAppsStore } from './store'
import { savedAppsError } from './helpers'

/**
 * 收藏 → 项目收藏的内容区（替换原占位）：
 * 首次挂载加载收藏列表，订阅主进程 savedApps.onChanged 重新加载；排行榜 / 我的收藏共用 store。
 */
export function SavedAppsPanel({ title, ranking, drawerTabs }: {
  title?: ReactNode
  ranking?: RankingOptions
  drawerTabs?: SavedAppDrawerTabs
} = {}) {
  useLocale()
  const state = useSavedAppsStore()
  const { saved } = state
  const page = ranking?.page
  // The collection store selects saved vs ranking; source pages expose no view tabs.
  const view = state.view === 'ranking' ? 'browse' : 'saved'
  const [layoutChoice, setLayoutChoice] = useState<DiscoveryPage['layout']>()
  const allowLayout = page?.toolbar.includes('layout')
  const layout = (allowLayout && layoutChoice) || page?.layout || 'list'
  useEffect(() => setLayoutChoice(undefined), [page?.layout, allowLayout])
  const layoutControl = allowLayout && <SourceLayoutControl value={layout} onChange={setLayoutChoice} />
  const country = ranking?.country ?? state.country
  const countryParam = ranking?.countryParam
  const [drawer, setDrawer] = useState<SavedAppDrawerTarget | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const loadSeqRef = useRef(0)
  const reloadTimer = useRef(0)

  const loadList = useCallback(async (silent = false) => {
    // 操作完成后主动重载即可覆盖先发到的 onChanged 通知。
    window.clearTimeout(reloadTimer.current)
    const api = window.desktopApi?.savedApps
    if (!api) {
      patchSavedAppsList({ listLoaded: true, listLoading: false, listError: t('savedLoadFailed') })
      return
    }
    const seq = ++loadSeqRef.current
    if (!silent) patchSavedAppsList({ listLoading: true })
    try {
      const list = await api.list()
      if (seq !== loadSeqRef.current) return
      patchSavedAppsList({ saved: list, listLoaded: true, listLoading: false, listError: null })
    } catch (err) {
      if (seq !== loadSeqRef.current) return
      patchSavedAppsList({ listLoaded: true, listLoading: false, listError: savedAppsError(err, t('savedLoadFailed')) })
    }
  }, [])

  useEffect(() => {
    void loadList(false)
    const api = window.desktopApi?.savedApps
    if (!api?.onChanged) return
    const off = api.onChanged(() => {
      window.clearTimeout(reloadTimer.current)
      reloadTimer.current = window.setTimeout(() => { void loadList(true) }, 160)
    })
    return () => {
      loadSeqRef.current += 1
      window.clearTimeout(reloadTimer.current)
      off?.()
    }
  }, [loadList])

  const onListChanged = useCallback(() => loadList(true), [loadList])
  const openSavedDetail = useCallback((id: string, country?: string) => {
    setDrawer({ kind: 'saved', id, initialCountry: country })
  }, [])
  const openPreview = useCallback((entry: SavedAppChartEntry, country: string, source: SavedAppSource) => {
    setDrawer({ kind: 'preview', appleId: entry.appleId, country, source })
  }, [])
  const openImport = useCallback(() => setImportOpen(true), [])
  const handleSwitchToSaved = useCallback((savedId: string, _appleId: string, country: string) => {
    setDrawer({ kind: 'saved', id: savedId, initialCountry: country })
  }, [])
  const handleRemoved = useCallback((savedId: string) => {
    setDrawer((current) => (current && current.kind === 'saved' && current.id === savedId ? null : current))
    void loadList(true)
  }, [loadList])

  const browse = openRankings
  const showSaved = openAllSaved
  const header = ranking ? (
    <SourcePageHeader rule={ranking.rule} page={ranking.page}
      onEdit={ranking.edit} accountControl={ranking.accountControl}
      onAdd={openImport} addLabel={t('importApp')} />
  ) : (
    <header className="sa-page-head">
      {title ?? <div>
        <h1 className="sa-page-title">
          {t(view === 'browse' ? 'rankingsTitle' : 'mySavedTitle')}
          {view === 'saved' && <span className="sa-count-badge">{saved.length}</span>}
        </h1>
        <p className="sa-page-lead">{t(view === 'browse' ? 'rankingsLead' : 'savedLead')}</p>
      </div>}
      <div className="sa-page-actions">
        <button type="button" className="sa-btn sa-btn-primary" onClick={openImport}>
          <SaIcon name="plus" size={13} />{t('importApp')}
        </button>
      </div>
    </header>
  )

  const drawerKey = drawer
    ? (drawer.kind === 'saved' ? `saved:${drawer.id}:${drawer.initialCountry ?? ''}` : `preview:${drawer.appleId}:${drawer.country}`)
    : 'none'

  return (
    <div className="collections collections-projects sa-root">
      {view === 'browse' ? (
        <RankingView
          header={header}
          options={ranking}
          layout={layout}
          layoutControl={layoutControl}
          saved={saved}
          onOpenSaved={openSavedDetail}
          onOpenPreview={openPreview}
          onViewSaved={showSaved}
          onListChanged={onListChanged}
        />
      ) : (
        <SavedView
          countryOptions={countryParam?.options}
          header={header}
          options={ranking}
          layout={layout}
          layoutControl={layoutControl}
          onBrowse={browse}
          saved={saved}
          loading={state.listLoading}
          loaded={state.listLoaded}
          error={state.listError}
          onRetry={() => void loadList(false)}
          onOpenDetail={(id) => openSavedDetail(id)}
          onOpenImport={openImport}
          onListChanged={onListChanged}
        />
      )}

      {drawer && (
        <SavedAppDrawer
          key={drawerKey}
          target={drawer}
          tabs={drawerTabs}
          countryParam={countryParam}
          defaultCountry={country}
          onClose={() => setDrawer(null)}
          onSwitchToSaved={handleSwitchToSaved}
          onRemoved={handleRemoved}
          onListChanged={onListChanged}
        />
      )}

      {importOpen && (!page || page.actions.includes('add')) && (
        <ImportAppModal
          defaultCountry={country}
          countryParam={countryParam}
          rule={ranking?.rule}
          query={ranking?.query}
          params={ranking?.params}
          saved={saved}
          onClose={() => setImportOpen(false)}
          onImported={onListChanged}
          onViewSaved={showSaved ?? ranking?.showLibrary ?? openAllSaved}
        />
      )}
    </div>
  )
}
