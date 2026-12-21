import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale } from '../../../use-locale'
import { savedAppsMessages as t } from '../../../messages/savedApps'
import type { SavedAppChartEntry, SavedAppSource } from '../../../../shared/saved-apps'
import { ImportAppModal } from './ImportAppModal'
import { RankingView } from './RankingView'
import { SavedAppDrawer, type SavedAppDrawerTarget } from './SavedAppDrawer'
import { SavedView } from './SavedView'
import { openAllSaved, patchSavedAppsList, useSavedAppsStore } from './store'
import { savedAppsError } from './helpers'

/**
 * 收藏 → 项目收藏的内容区（替换原占位）：
 * 首次挂载加载收藏列表，订阅主进程 savedApps.onChanged 重新加载；排行榜 / 我的收藏共用 store。
 */
export function SavedAppsPanel() {
  useLocale()
  const state = useSavedAppsStore()
  const { saved, view } = state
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


  const drawerKey = drawer
    ? (drawer.kind === 'saved' ? `saved:${drawer.id}:${drawer.initialCountry ?? ''}` : `preview:${drawer.appleId}:${drawer.country}`)
    : 'none'

  return (
    <div className="collections collections-projects sa-root">
      {view === 'ranking' ? (
        <RankingView
          saved={saved}
          onOpenSaved={openSavedDetail}
          onOpenPreview={openPreview}
          onOpenImport={openImport}
          onListChanged={onListChanged}
        />
      ) : (
        <SavedView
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
          onClose={() => setDrawer(null)}
          onSwitchToSaved={handleSwitchToSaved}
          onRemoved={handleRemoved}
          onListChanged={onListChanged}
        />
      )}

      {importOpen && (
        <ImportAppModal
          defaultCountry={state.country}
          saved={saved}
          onClose={() => setImportOpen(false)}
          onImported={onListChanged}
          onViewSaved={openAllSaved}
        />
      )}
    </div>
  )
}
