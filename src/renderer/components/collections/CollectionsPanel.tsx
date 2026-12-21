import { assetError, assetsMessages as t } from '../../messages/assets'
import { getLocale } from '../../i18n'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Material, MaterialDetails, MaterialFolder, MaterialKind, MaterialMetadata } from '../../../shared/models'
import { MATERIAL_STATUS_ARCHIVED, MATERIAL_STATUS_DEFAULT, MATERIAL_STATUS_SELECTED, MATERIAL_STATUS_TODO } from '../../../shared/models'
import { extName } from '../knowledge/format'
import { useArmedAction } from '../common/useArmedAction'
import { Dropdown } from '../common/Dropdown'
import { DrawerShell } from '../common/DrawerShell'
import { useDrawerResize } from '../common/useDrawerResize'
import { useDrawerTabReporter } from '../common/DrawerTabContext'
import { toast } from '../common/Toast'
import { ContextMenu } from '../common/ContextMenu'
import { Popover } from '../common/Popover'
import { MediaLightbox } from '../inspirations/pendingMedia'
import { importMaterials, isFileDrag, materialDragPayload, MATERIAL_DND_MIME, MATERIALS_MOVED_EVENT, useMaterialDragPreview, useMaterialDrop } from './useMaterialDrop'
import { emitMaterialsChanged, useMaterialMedia } from './useMaterialLibrary'
import { MoveMaterialModal } from './MoveMaterialModal'
import { COVER_RATIO_CSS, loadPrefs, SIZE_COLUMNS, type MaterialViewPrefs } from './MaterialPrefsPanel'
import { MaterialPrefsPanel } from './MaterialPrefsPanel'
import { MaterialFilterPanel } from './MaterialFilterPanel'
import {
  applyFilter, applySort, KIND_OPTIONS, loadFilter, loadSort, RATING_OPTIONS, saveFilter, saveSort, SORT_OPTIONS,
  type MaterialFilter, type MaterialSort, type MaterialSortKey,
} from './materialFilters'
import { SavedAppsPanel } from './saved-apps/SavedAppsPanel'

/** 网格卡片与抽屉里按类型显示的小图标（不依赖 Icon 注册表，避免漏注册） */
const KIND_GLYPH: Record<Exclude<MaterialKind, 'image'>, { label: string; path: string }> = {
  video: { get label() { return t('video') }, path: 'M8 5.5v13l11-6.5-11-6.5z' },
  audio: { get label() { return t('audio') }, path: 'M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z' },
  pdf: { label: 'PDF', path: 'M6 2h9l5 5v15H6V2zm8 1.5V8h4.5L14 3.5zM8 12h8v2H8v-2zm0 4h8v2H8v-2z' },
  other: { get label() { return t('file') }, path: 'M6 2h9l5 5v15H6V2zm8 1.5V8h4.5L14 3.5z' },
}

/** 类型值保持原样，标签读取时翻译，避免模块加载时固定成首次语言。 */
const KIND_LABEL: Record<MaterialKind, string> = {
  get image() { return t('image') }, get video() { return t('video') }, get audio() { return t('audio') }, get pdf() { return t('pDFDocument') }, get other() { return t('file') },
}

const DAY = 86400000

/** 素材卡片每批渲染数量：首屏只挂前 N 张，滚到列表底部附近再追加，避免上万素材一次挂满 DOM。 */
const MATERIAL_PAGE = 120

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / 昨天 / 日期 */
function relativeTime(ts?: number): string {
  if (!ts) return '—'
  const diff = Date.now() - ts
  if (diff < 60_000) return t('justNow')
  if (diff < 3600_000) return t('minutesAgo', { count: Math.floor(diff / 60_000) })
  if (diff < 86400_000) return t('hoursAgo', { count: Math.floor(diff / 3600_000) })
  if (diff < 2 * DAY) return t('yesterday')
  const d = new Date(ts)
  return d.toLocaleDateString(getLocale())
}

const pad2 = (value: number) => String(value).padStart(2, '0')

/** 固定格式时间：2026-08-07 22:31:19（本地时区） */
function fullTime(value?: number | string): string {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

/** 素材抽屉的体积显示（两位小数，对齐参考稿 949.55 KB） */
function detailSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function detailDuration(seconds?: number): string | undefined {
  if (!seconds || seconds <= 0) return undefined
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`
}

function detailBitrate(bitsPerSecond?: number): string | undefined {
  if (!bitsPerSecond || bitsPerSecond <= 0) return undefined
  if (bitsPerSecond >= 1_000_000) return `${(bitsPerSecond / 1_000_000).toFixed(2)} Mbps`
  return `${(bitsPerSecond / 1000).toFixed(1)} Kbps`
}

function detailFrameRate(value?: number): string | undefined {
  if (!value || value <= 0) return undefined
  return `${value.toFixed(2).replace(/\.?0+$/, '')} fps`
}

function detailSampleRate(value?: number): string | undefined {
  if (!value || value <= 0) return undefined
  if (value >= 1000) return `${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)} kHz`
  return `${value} Hz`
}

function detailCount(value?: number): string | undefined {
  if (value === undefined || value <= 0) return undefined
  return Math.round(value).toLocaleString('en-US')
}

const KIND_LABEL_EVENT = 'fb:material-tag-pick'
const EMPTY_ART = './branding/empty-state.png'

/**
 * 收藏板块主内容区（参考云盘布局）：
 * - 上：文件夹卡片流（点进入该夹；夹卡显示封面拼图与数量）
 * - 下：素材瀑布流（选中文件夹时只显示夹内素材；未选显示全部未分组 + 夹内）
 * - 点击素材开详情抽屉：居中预览 + 基础信息（评分/状态）+ 标签 + 描述
 */
export function CollectionsPanel({ view, tag, onTag, activeFolder, onFolder, folders, materials }: {
  view: 'materials' | 'projects'
  /** 侧栏选中的标签筛选（null = 全部） */
  tag: string | null
  onTag: (tag: string | null) => void
  /** 当前文件夹 id；null = 所有素材 */
  activeFolder: string | null
  onFolder: (id: string | null) => void
  folders: MaterialFolder[]
  materials: Material[]
}) {
  const [keyword, setKeyword] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  /** 当前素材右键菜单的目标与视口坐标。 */
  const [materialMenu, setMaterialMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  /** 右键「移动到」的目标素材；null = 弹窗关闭 */
  const [movingMaterial, setMovingMaterial] = useState<{ ids: string[]; folderId: string | null } | null>(null)
  /** 多选：Shift 选范围、⌘/Ctrl 点选切换；多选期间不打开抽屉 */
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const anchorIdRef = useRef<string | null>(null)
  const { handlePanelDragOver, handleFolderDragOver, handleDragLeave, handleFolderDrop } = useMaterialDrop()
  const { dragStage, setMaterialDragPreview } = useMaterialDragPreview()
  /** 右键删除的两步确认状态，切换素材或关闭菜单时自动复位。 */
  const materialMenuArm = useArmedAction(materialMenu?.id)
  /* 视图偏好（筛选面板）：网格/列表、填充方式、卡片大小、扩展名标签 */
  const [prefs, setPrefs] = useState<MaterialViewPrefs>(loadPrefs)
  const [prefsAnchor, setPrefsAnchor] = useState<HTMLElement | null>(null)
  /** 筛选（标签 / 类型 / 评分）与排序：跨启动保留，网格与列表共用 */
  const [filter, setFilter] = useState<MaterialFilter>(loadFilter)
  const [sort, setSort] = useState<MaterialSort>(loadSort)
  const [filterAnchor, setFilterAnchor] = useState<HTMLElement | null>(null)
  const updateFilter = (next: MaterialFilter) => { setFilter(next); saveFilter(next) }
  const updateSort = (next: MaterialSort) => { setSort(next); saveSort(next) }
  const toggleSortKey = (key: MaterialSortKey) => {
    /* 同一列再点一次翻转方向，不同列首次按该列自然方向排 */
    setSort((prev) => {
      const next: MaterialSort = prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'name' ? 'asc' : 'desc' }
      saveSort(next)
      return next
    })
  }
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const [lightboxId, setLightboxId] = useState<string | null>(null)
  const selectTimerRef = useRef<number | null>(null)
  /** 当前已挂载的素材卡片数（窗口化渲染） */
  const [renderCount, setRenderCount] = useState(MATERIAL_PAGE)
  const scrollRef = useRef<HTMLDivElement>(null)
  /** 列表布局下真正滚动的是 .mat-list 自身（.collections 不滚动），需分别监听 */
  const listRef = useRef<HTMLDivElement>(null)

  const cancelPendingSelect = useCallback(() => {
    if (selectTimerRef.current === null) return
    window.clearTimeout(selectTimerRef.current)
    selectTimerRef.current = null
  }, [])

  useEffect(() => {
    /* 另一处按下就取消待定的单击：比如单击图片后立刻点侧栏，不让迟到的详情抽屉再弹出 */
    window.addEventListener('pointerdown', cancelPendingSelect, true)
    return () => {
      window.removeEventListener('pointerdown', cancelPendingSelect, true)
      cancelPendingSelect()
    }
  }, [cancelPendingSelect])

  useEffect(() => {
    if (!lightboxId) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      setLightboxId(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [lightboxId])

  /* 侧栏标签点击 → 透传成标签筛选 */
  useEffect(() => {
    const onPick = (event: Event) => {
      const name = (event as CustomEvent<string>).detail
      onTag(tag === name ? null : name)
    }
    window.addEventListener(KIND_LABEL_EVENT, onPick)
    return () => window.removeEventListener(KIND_LABEL_EVENT, onPick)
  }, [tag, onTag])

  const byId = useMemo(() => new Map(materials.map((item) => [item.id, item])), [materials])
  const selected = selectedId ? byId.get(selectedId) : null
  const lightboxItem = lightboxId ? byId.get(lightboxId) : null
  useEffect(() => {
    if (selectedId && !selected) setSelectedId(null)
    if (lightboxId && lightboxItem?.kind !== 'image') setLightboxId(null)
    if (materialMenu && !byId.has(materialMenu.id)) setMaterialMenu(null)
  }, [selectedId, selected, lightboxId, lightboxItem, materialMenu, byId])

  /* 当前视图素材：文件夹 + 标签 + 关键词过滤 */
  const visible = useMemo(() => {
    let items = materials
    /* 目录范围：开关开启只看当前这一层；关闭时当前目录连同所有子目录一起显示 */
    if (prefs.currentFolderOnly) {
      items = items.filter((item) => (item.folderId ?? null) === activeFolder)
    } else if (activeFolder) {
      const subtree = new Set([activeFolder])
      for (let grew = true; grew;) {
        grew = false
        for (const folder of folders) {
          if (folder.parentId && subtree.has(folder.parentId) && !subtree.has(folder.id)) { subtree.add(folder.id); grew = true }
        }
      }
      items = items.filter((item) => item.folderId != null && subtree.has(item.folderId))
    }
    if (tag) items = items.filter((item) => item.tags.includes(tag))
    const kw = keyword.trim().toLowerCase()
    if (kw) {
      items = items.filter((item) =>
        item.name.toLowerCase().includes(kw)
        || (item.note ?? '').toLowerCase().includes(kw)
        || item.tags.some((t) => t.toLowerCase().includes(kw)))
    }
    return applySort(applyFilter(items, filter), sort)
  }, [materials, folders, activeFolder, prefs.currentFolderOnly, tag, keyword, filter, sort])

  /* 全部出现过的标签（去重、字母序），供筛选面板展示 */
  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const m of materials) for (const tag of m.tags) set.add(tag)
    return [...set].sort((a, b) => a.localeCompare(b, getLocale()))
  }, [materials])
  const filterCount = filter.tags.length
  const sortLabel = SORT_OPTIONS.find((o) => o.key === sort.key)?.label() ?? ''
  const kindLabel = filter.kinds.length === 0 ? t('filterKind') : filter.kinds.length === 1
    ? (KIND_OPTIONS.find((o) => o.key === filter.kinds[0])?.label() ?? t('filterKind'))
    : `${t('filterKind')} ${filter.kinds.length}`
  const ratingLabel = filter.minRating > 0 ? `≥ ${'★'.repeat(filter.minRating)}` : t('filterMinRating')

  /** 只渲染前 renderCount 条；滚到底部由哨兵自动追加下一批。 */
  const rendered = useMemo(() => visible.slice(0, renderCount), [visible, renderCount])

  /** 单击打开抽屉；Shift 选范围，⌘/Ctrl 点选切换。 */
  const pick = (id: string, event: React.MouseEvent) => {
    cancelPendingSelect()
    const anchor = anchorIdRef.current
    if (event.shiftKey && anchor && anchor !== id) {
      const order = visible.map((item) => item.id)
      const from = order.indexOf(anchor)
      const to = order.indexOf(id)
      if (from >= 0 && to >= 0) {
        setSelectedId(null)
        setSelectedIds(new Set(order.slice(Math.min(from, to), Math.max(from, to) + 1)))
        return
      }
    }
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      setSelectedId(null)
      anchorIdRef.current = anchor ?? id
      setSelectedIds((current) => {
        const next = new Set(current)
        if (next.has(id)) next.delete(id); else next.add(id)
        return next
      })
      return
    }
    anchorIdRef.current = id
    setSelectedIds(new Set())
    setSelectedId(id)
  }
  const clearMultiSelection = useCallback(() => {
    anchorIdRef.current = null
    setSelectedIds((current) => current.size ? new Set<string>() : current)
  }, [])
  const hasSelection = selectedIds.size > 0
  useEffect(() => {
    if (!hasSelection || view !== 'materials') return
    // 只响应完整的空白点击，按下卡片开始拖动、操作菜单和弹窗时保留选择。
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element)) return
      if (event.target.closest('[data-material-id], button, input, [role="menu"], [role="dialog"], .overlay')) return
      clearMultiSelection()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) clearMultiSelection()
    }
    window.addEventListener('click', onClick, true)
    window.addEventListener('keydown', onKey)
    window.addEventListener(MATERIALS_MOVED_EVENT, clearMultiSelection)
    return () => {
      window.removeEventListener('click', onClick, true)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener(MATERIALS_MOVED_EVENT, clearMultiSelection)
    }
  }, [hasSelection, view, clearMultiSelection])
  /* 素材被移出或删除后，多选集合只保留仍存在的条目 */
  useEffect(() => {
    setSelectedIds((current) => {
      const kept = [...current].filter((id) => byId.has(id))
      return kept.length === current.size ? current : new Set(kept)
    })
  }, [byId])

  /* 切换素材范围时不保留上一页的选中项，网格和列表互切除外。 */
  useEffect(() => {
    clearMultiSelection()
    setRenderCount(MATERIAL_PAGE)
  }, [view, activeFolder, tag, keyword, filter, prefs.currentFolderOnly, clearMultiSelection])

  /* 滚到距底部 400px 内就追加下一批。按布局选真正的滚动容器（网格 → .collections-grid-scroll，列表 → .mat-list）；
     只在容器完全没溢出时主动补一屏，否则首屏补屏会和 renderCount 变化互相触发直到全量。 */
  useEffect(() => {
    const el = (prefs.layout === 'list' ? listRef.current : scrollRef.current) ?? null
    if (!el) return
    if (renderCount >= visible.length) return
    const onScroll = () => {
      if (el.scrollHeight - el.scrollTop - el.clientHeight > 400) return
      setRenderCount((count) => Math.min(visible.length, count + MATERIAL_PAGE))
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    /* 内容没撑出滚动条时主动补一屏，避免没有滚动条就加载不出更多 */
    if (el.scrollHeight <= el.clientHeight) onScroll()
    return () => el.removeEventListener('scroll', onScroll)
  }, [visible.length, renderCount, prefs.layout])

  /* 文件夹卡片只显示当前层级的直接子文件夹：根视图 = 顶级文件夹，进入某文件夹 = 它的子文件夹。
     导入时保留了目录结构，面板与侧栏一样可以逐层往下钻。 */
  const visibleFolders = useMemo(() => {
    if (tag) return []
    const parent = activeFolder ?? null
    const kw = keyword.trim().toLowerCase()
    const sameLevel = folders.filter((f) => (f.parentId ?? null) === parent)
    return kw ? sameLevel.filter((f) => f.name.toLowerCase().includes(kw)) : sameLevel
  }, [folders, activeFolder, tag, keyword])

  /* 只为当前窗口、文件夹封面和已选素材取 URL；不要因为库里有 1 万条素材就全量生成 URL。 */
  const neededMediaIds = useMemo(() => {
    const ids = new Set<string>()
    if (view !== 'materials') return []
    for (const item of rendered) if (item.kind === 'image' || item.kind === 'video') ids.add(item.id)
    if (prefs.layout === 'grid') {
      for (const folder of visibleFolders) if (folder.coverMediaId) ids.add(folder.coverMediaId)
    }
    if (selectedId) ids.add(selectedId)
    if (lightboxId) ids.add(lightboxId)
    return [...ids]
  }, [view, prefs.layout, rendered, visibleFolders, selectedId, lightboxId])
  const mediaUrls = useMaterialMedia(byId, neededMediaIds)
  const lightboxUrl = lightboxItem && mediaUrls[lightboxItem.id]

  const [removing, setRemoving] = useState(false)
  const removeMaterial = async (id: string) => {
    if (removing) return
    setRemoving(true)
    try {
      const result = await window.desktopApi?.materials.remove(id)
      if (!result?.ok) return toast(t('deleteAssetFailed'))
      setSelectedId((current) => current === id ? null : current)
      emitMaterialsChanged()
    } catch (error) {
      toast(assetError(error, t('deleteAssetFailed')))
    } finally {
      setRemoving(false)
    }
  }

  const revealMaterial = async (id: string) => {
    try {
      const result = await window.desktopApi?.materials.reveal(id)
      if (!result?.ok) toast(result?.error || t('revealAssetFailed'))
    } catch (error) {
      toast(assetError(error, t('revealAssetFailed')))
    }
  }

  /** 把素材 id 写入内部拖拽数据，避免与 Finder 文件拖入导入混淆。 */
  const startMaterialDrag = (id: string, event: React.DragEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    event.dataTransfer.effectAllowed = 'move'
    /* 拖动已选中的卡片时带上整组多选 */
    const group = selectedIds.size > 1 && selectedIds.has(id) ? selectedIds : null
    const ids = group ? [...group] : [id]
    event.dataTransfer.setData(MATERIAL_DND_MIME, materialDragPayload(ids))
    event.dataTransfer.setData('text/plain', ids.map((item) => byId.get(item)?.name ?? item).join('\n'))
    setMaterialDragPreview(event, group)
  }

  /** 打开素材右键菜单，并取消可能尚未完成的单击选中计时。 */
  const openMaterialMenu = (id: string, event: React.MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    cancelPendingSelect()
    setMaterialMenu({ id, x: event.clientX, y: event.clientY })
  }

  /* ── 项目收藏 ── */
  if (view === 'projects') return <SavedAppsPanel />

  /* ── 素材收藏 ── */
  const activeFolderName = activeFolder ? folders.find((f) => f.id === activeFolder)?.name : null

  return (
    <div
      className="collections"
      data-drop-label={activeFolderName ? t('importIntoFolder', { name: activeFolderName }) : t('dropToImport')}
      onDragOver={handlePanelDragOver}
      onDragLeave={handleDragLeave}
      onDrop={(event) => {
        if (!isFileDrag(event)) return
        event.preventDefault()
        void importMaterials(activeFolder, event.dataTransfer.files)
      }}
    >
      <header className="calls-head cockpit-head-row">
        <div className="calls-actions collections-toolbar">
          <input
            className="collections-search"
            type="search"
            placeholder={t('searchNamesNotesAndTags')}
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <button
            type="button"
            className={`set-btn collections-filter-btn${filterCount > 0 ? ' active' : ''}`}
            onClick={(event) => setFilterAnchor(event.currentTarget)}
            title={t('filterTitle')}
            aria-expanded={filterAnchor != null}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" style={{ marginRight: 4 }}>
              <path d="M4 6h16M7 12h10M10 18h4" />
            </svg>{t('filter')}{filterCount > 0 && <em className="collections-filter-count">{filterCount}</em>}
          </button>
          <Dropdown
            triggerClassName="collections-sort-wrap"
            trigger={(
              <button type="button" className={`set-btn collections-sort-btn${filter.kinds.length > 0 ? ' active' : ''}`} title={t('filterKind')} aria-haspopup="menu">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true" style={{ marginRight: 4 }}>
                  <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
                </svg>
                <span className="collections-sort-label">{kindLabel}</span>
              </button>
            )}
            align="left"
            width={180}
            items={KIND_OPTIONS.map((option) => {
              const on = filter.kinds.includes(option.key)
              return {
                key: option.key,
                label: option.label(),
                checked: on,
                keepOpen: true,
                onSelect: () => updateFilter({ ...filter, kinds: on ? filter.kinds.filter((k) => k !== option.key) : [...filter.kinds, option.key] }),
              }
            })}
          />
          <Dropdown
            triggerClassName="collections-sort-wrap"
            trigger={(
              <button type="button" className={`set-btn collections-sort-btn${filter.minRating > 0 ? ' active' : ''}`} title={t('filterMinRating')} aria-haspopup="menu">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true" style={{ marginRight: 4 }}>
                  <path d="M12 2.5l2.9 6.2 6.6.8-4.9 4.6 1.3 6.5L12 17.3l-5.9 3.3 1.3-6.5L2.5 9.5l6.6-.8L12 2.5z" />
                </svg>
                <span className="collections-sort-label">{ratingLabel}</span>
              </button>
            )}
            align="left"
            width={160}
            items={RATING_OPTIONS.map((option) => ({
              key: String(option.value),
              label: option.label(),
              checked: filter.minRating === option.value,
              onSelect: () => updateFilter({ ...filter, minRating: option.value }),
            }))}
          />
          <Dropdown
            triggerClassName="collections-sort-wrap"
            trigger={(
              <button type="button" className="set-btn collections-sort-btn" title={t('sortTitle')} aria-haspopup="menu">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ marginRight: 4 }}>
                  <path d="M7 4v16m0 0-3-3m3 3 3-3M17 20V4m0 0-3 3m3-3 3 3" />
                </svg>
                <span className="collections-sort-label">{sortLabel}</span>
              </button>
            )}
            align="left"
            width={200}
            items={SORT_OPTIONS.map((option) => ({
              key: option.key,
              /* 当前排序键带方向后缀：工具条不再显示箭头，方向在这里看 */
              label: sort.key === option.key ? `${option.label()} ${sort.dir === 'asc' ? '↑' : '↓'}` : option.label(),
              checked: sort.key === option.key,
              /* 再点当前键 = 翻转方向；换键按该列自然方向 */
              onSelect: () => updateSort({ key: option.key, dir: sort.key === option.key ? (sort.dir === 'asc' ? 'desc' : 'asc') : option.key === 'name' ? 'asc' : 'desc' }),
            }))}
          />
          <button
            type="button"
            className="set-btn"
            onClick={(event) => setPrefsAnchor(event.currentTarget)}
            title={t('viewAndFilterPreferences')}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true" style={{ marginRight: 4 }}>
              <rect x="3.5" y="4.5" width="7" height="6" rx="1.5" /><rect x="13.5" y="4.5" width="7" height="6" rx="1.5" />
              <rect x="3.5" y="13.5" width="7" height="6" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="6" rx="1.5" />
            </svg>{t('view')}
          </button>
          <Dropdown
            triggerClassName="collections-new-wrap"
            trigger={(
              <button
                type="button"
                className="set-btn collections-new-btn"
                title={t('newAssetFolder')}
                aria-haspopup="menu"
                aria-expanded={newMenuOpen}
              >
                {t('newAction')}
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
            )}
            open={newMenuOpen}
            onOpenChange={setNewMenuOpen}
            align="right"
            width={196}
            items={[
              {
                key: 'new-folder',
                label: t('newFolder'),
                disabled: false,
                icon: (
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
                    <path d="M12 10.5v5M9.5 13h5" strokeLinecap="round" />
                  </svg>
                ),
                onSelect: () => window.dispatchEvent(new Event('fb:material-folder-create')),
              },
              {
                key: 'import-assets',
                label: t('importAssets'),
                disabled: false,
                title: activeFolderName ? t('importIntoFolder', { name: activeFolderName }) : t('chooseFilesToImportIntoTheAssetLibrary'),
                icon: (
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                    <path d="M12 16V5m0 0L7.5 9.5M12 5l4.5 4.5" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M4.5 15v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3" strokeLinecap="round" />
                  </svg>
                ),
                onSelect: () => void importMaterials(activeFolder, 'assets'),
              },
            ]}
          />
        </div>
      </header>

      {prefs.layout === 'list' ? (
          visible.length > 0 || visibleFolders.length > 0 ? (
            <MaterialList
              ref={listRef}
              items={visible}
              folders={visibleFolders}
              materials={materials}
              sort={sort}
              onSort={toggleSortKey}
              mediaUrls={mediaUrls}
              selectedId={selectedId}
              selectedIds={selectedIds}
              onSelect={pick}
              onOpenFolder={onFolder}
              onContextMenu={openMaterialMenu}
              onDragStart={startMaterialDrag}
              onFolderDragOver={handleFolderDragOver}
              onFolderDragLeave={handleDragLeave}
              onFolderDrop={handleFolderDrop}
              extLabel={prefs.extLabel}
              limit={renderCount}
            />
          ) : materials.length === 0 && folders.length === 0 ? (
            <div className="collections-empty">
              <img className="collections-empty-art" src={EMPTY_ART} alt="" aria-hidden="true" draggable={false} />
              <h3>{t('yourAssetLibraryIsEmpty')}</h3>
              <p>{t('dropDesignsScreenshotsReferenceImagesOrVideosHere')}</p>
            </div>
          ) : visibleFolders.length === 0 && (
            <div className="collections-empty">
              <img className="collections-empty-art" src={EMPTY_ART} alt="" aria-hidden="true" draggable={false} />
              <h3>{activeFolder ? t('folderIsEmpty') : t('noMatchingAssets')}</h3>
              <p>{tag ? t('emptyTag', { tag: tag }) : activeFolder ? t('folderIsEmptyHint') : t('tryAnotherKeyword')}</p>
            </div>
          )
        ) : (
        <div ref={scrollRef} className="collections-grid-scroll">
          {/* ── 文件夹卡片流：当前层级的直接子文件夹（有标签筛选时不显示） ── */}
          {visibleFolders.length > 0 && (
            <section className="mat-folders-section">
              <h4 className="mat-section-title">{t('folders')}{visibleFolders.length}</h4>
              <div className="mat-folder-grid" role="list" aria-label={t('assetFolders')}>
                {visibleFolders.map((folder) => {
                  const coverUrl = folder.coverMediaId ? mediaUrls[folder.coverMediaId] : null
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      role="listitem"
                      className="mat-folder-card"
                      onClick={() => onFolder(folder.id)}
                      onDragOver={handleFolderDragOver}
                      onDragLeave={handleDragLeave}
                      onDrop={(event) => handleFolderDrop(folder.id, event)}
                      title={t('openFolder', { name: folder.name })}
                    >
                      {/* 文件夹造型（1:1 复刻 one.design 工具卡）：后板 → 纸（封面）→ 玻璃前面板，三层叠出 Tab 缺口与玻璃材质 */}
                      <span className="mat-folder-shape" aria-hidden="true">
                        <span className="mat-folder-art" />
                        <span className={`mat-folder-paper${coverUrl ? ' has-art' : ''}`}>
                          {coverUrl && <span className="mat-folder-paper-img" style={{ backgroundImage: `url(${JSON.stringify(coverUrl)})` }} />}
                        </span>
                        <span className="mat-folder-glass" />
                      </span>
                      <span className="mat-folder-head">
                        <span className="mat-folder-icon" aria-hidden="true">
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
                          </svg>
                        </span>
                      </span>
                      <strong className="mat-folder-title">{folder.name}</strong>
                      <em className="mat-folder-desc">{t(folder.count === 1 ? 'singleItem' : 'itemCount', { count: folder.count ?? 0 })}</em>
                    </button>
                  )
                })}
              </div>
            </section>
          )}

          {/* ── 素材瀑布流 ── */}
          {visible.length > 0 ? (
            <section>
              {!tag && visibleFolders.length > 0 && (
                <h4 className="mat-section-title">{t('assets')}{visible.length}{selectedIds.size > 1 ? ` · ${t('selectedCount', { count: selectedIds.size })}` : ''}</h4>
              )}
              <div className="mat-grid" role="list" aria-label={t('assetGrid')} style={{ columns: SIZE_COLUMNS[prefs.size], '--mat-cover-ratio': COVER_RATIO_CSS[prefs.coverRatio] } as CSSProperties}>
                {rendered.map((item) => {
                  const url = mediaUrls[item.id]
                  const glyph = item.kind !== 'image' ? KIND_GLYPH[item.kind] : null
                  const ext = extName(item.name).slice(1)
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="listitem"
                      className={`mat-card${selectedId === item.id || selectedIds.has(item.id) ? ' selected' : ''}`}
                      data-material-id={item.id}
                      draggable
                      onDragStart={(event) => startMaterialDrag(item.id, event)}
                      onContextMenu={(event) => openMaterialMenu(item.id, event)}
                      onClick={(event) => pick(item.id, event)}
                    >
                      <span className={`mat-thumb${item.kind === 'image' && prefs.fill === 'fit' ? ' natural' : ' cover-mode'}`}>
                        {item.kind === 'image' && url
                          ? <img
                            src={url}
                            alt=""
                            loading="lazy"
                            draggable={false}
                            onClick={(event) => {
                              event.stopPropagation()
                              if (event.detail > 1) return
                              if (event.shiftKey || event.metaKey || event.ctrlKey) { pick(item.id, event); return }
                              cancelPendingSelect()
                              anchorIdRef.current = item.id
                              setSelectedIds(new Set())
                              selectTimerRef.current = window.setTimeout(() => {
                                selectTimerRef.current = null
                                setSelectedId(item.id)
                              }, 260)
                            }}
                            onDoubleClick={(event) => {
                              event.preventDefault()
                              event.stopPropagation()
                              cancelPendingSelect()
                              setLightboxId(item.id)
                            }}
                          />
                          : item.kind === 'video' && url
                            ? <video src={url} muted preload="metadata" />
                            : glyph
                              ? (
                                <svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                  <path d={glyph.path} />
                                </svg>
                              )
                              : <span className="mat-thumb-loading">…</span>}
                        {glyph && <em className="mat-kind-label">{glyph.label}</em>}
                        {prefs.extLabel && ext && <em className="mat-ext-label">{ext.toUpperCase()}</em>}
                      </span>
                      <span className="mat-meta">
                        <span className="mat-name">{item.name}</span>
                        <span className="mat-sub">
                          {item.tags.length > 0 && (
                            <>{item.tags.slice(0, 2).map((t) => `#${t}`).join(' ')} · </>
                          )}
                          {relativeTime(item.mtimeMs)}
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </section>
          ) : (materials.length === 0 && folders.length === 0 ? (
            <div className="collections-empty">
              <img className="collections-empty-art" src={EMPTY_ART} alt="" aria-hidden="true" draggable={false} />
              <h3>{t('yourAssetLibraryIsEmpty')}</h3>
              <p>{t('dropDesignsScreenshotsReferenceImagesOrVideosHere')}</p>
            </div>
          ) : visibleFolders.length === 0 && (
            <div className="collections-empty">
              <img className="collections-empty-art" src={EMPTY_ART} alt="" aria-hidden="true" draggable={false} />
              <h3>{activeFolder ? t('folderIsEmpty') : t('noMatchingAssets')}</h3>
              <p>{tag ? t('emptyTag', { tag: tag }) : activeFolder ? t('folderIsEmptyHint') : t('tryAnotherKeyword')}</p>
            </div>
          ))}
        </div>
        )}

      {dragStage}
      {movingMaterial && movingMaterial.ids.some((id) => byId.has(id)) && (
        <MoveMaterialModal
          materialIds={movingMaterial.ids}
          currentFolderId={movingMaterial.folderId}
          folders={folders}
          onClose={() => setMovingMaterial(null)}
          onMoved={clearMultiSelection}
        />
      )}

      {filterAnchor && (
        <MaterialFilterPanel
          anchor={filterAnchor}
          filter={filter}
          tags={allTags}
          onChange={updateFilter}
          onClose={() => setFilterAnchor(null)}
        />
      )}

      {prefsAnchor && (
        <MaterialPrefsPanel
          anchor={prefsAnchor}
          prefs={prefs}
          onChange={setPrefs}
          onClose={() => setPrefsAnchor(null)}
        />
      )}

      {selected && (
        <MaterialDrawer
          key={selected.id}
          material={selected}
          url={mediaUrls[selected.id]}
          folders={folders}
          allTags={allTags}
          onClose={() => setSelectedId(null)}
          onReveal={() => void revealMaterial(selected.id)}
          onRemove={() => removeMaterial(selected.id)}
          removing={removing}
          onZoomImage={() => setLightboxId(selected.id)}
        />
      )}

      {lightboxItem?.kind === 'image' && lightboxUrl && (
        <MediaLightbox media={{ src: lightboxUrl, kind: 'image', name: lightboxItem.name }} onClose={() => setLightboxId(null)} />
      )}

      <ContextMenu
        open={materialMenu != null}
        point={materialMenu ? { x: materialMenu.x, y: materialMenu.y } : null}
        onClose={() => setMaterialMenu(null)}
        minWidth={180}
        maxWidth={260}
        estimatedHeight={120}
        maxHeight={180}
        className="mat-context-menu"
      >
        {materialMenu && (<>
          <button
            className="menu-item"
            onClick={() => {
              const target = materialMenu.id
              setMaterialMenu(null)
              void revealMaterial(target)
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
              <path d="M3.5 7.5h6l2 2h9v9a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z" />
              <path d="M3.5 7.5V5.8a2 2 0 0 1 2-2h4l2 2h3" />
            </svg>
            <span>{t('showAssetLocation')}</span>
          </button>
          <button
            className="menu-item"
            onClick={() => {
              const target = materialMenu.id
              setMaterialMenu(null)
              const ids = selectedIds.has(target) && selectedIds.size > 1 ? [...selectedIds] : [target]
              setMovingMaterial({ ids, folderId: byId.get(target)?.folderId ?? null })
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
              <path d="M12 10.5v5m0-5-2.5 2.5M12 10.5l2.5 2.5" />
            </svg>
            <span>{t('moveTo')}</span>
          </button>
          <div className="menu-sep" />
          <button
            className={`menu-item danger${materialMenuArm.armedKey === 'delete' ? ' arming' : ''}`}
            disabled={removing}
            onClick={() => {
              if (!materialMenuArm.confirm('delete')) return
              const target = materialMenu.id
              setMaterialMenu(null)
              void removeMaterial(target)
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 7h16M9 7V4.5h6V7m-9 0 .8 13h10.4L18 7M10 11v6m4-6v6" />
            </svg>
            <span>{materialMenuArm.armedKey === 'delete' ? t('confirmDeletion') : t('deleteAsset')}</span>
          </button>
        </>)}
      </ContextMenu>
    </div>
  )
}

/** 列表布局：表头 + 可折叠的「文件夹 / 文件」分组 + 表格行 */
function MaterialList({ ref, items, folders, materials, mediaUrls, selectedId, selectedIds, onSelect, onOpenFolder, onContextMenu, onDragStart, onFolderDragOver, onFolderDragLeave, onFolderDrop, extLabel, limit, sort, onSort }: {
  /** React 19：ref 作为普通 prop 传入，父层用它监听列表自身的滚动 */
  ref?: React.Ref<HTMLDivElement>
  items: Material[]
  folders: MaterialFolder[]
  materials: Material[]
  mediaUrls: Record<string, string | null>
  selectedId: string | null
  /** 多选集合；行高亮时与 selectedId 合并判断 */
  selectedIds: Set<string>
  onSelect: (id: string, event: React.MouseEvent) => void
  onOpenFolder: (id: string) => void
  /** 列表素材行的右键菜单入口。 */
  onContextMenu: (id: string, event: React.MouseEvent) => void
  /** 列表素材行的内部拖拽入口。 */
  onDragStart: (id: string, event: React.DragEvent<HTMLButtonElement>) => void
  /** 列表文件夹行的素材拖放进入回调。 */
  onFolderDragOver: React.DragEventHandler<HTMLButtonElement>
  /** 列表文件夹行的素材拖放离开回调。 */
  onFolderDragLeave: React.DragEventHandler<HTMLButtonElement>
  /** 列表文件夹行接收素材拖放的回调。 */
  onFolderDrop: (id: string, event: React.DragEvent<HTMLButtonElement>) => void
  extLabel: boolean
  /** 排序后只渲染前 limit 条；滚到列表底部附近由父层追加 */
  limit: number
  /** 排序状态与网格布局共用（父层持有，跨布局切换不丢） */
  sort: MaterialSort
  onSort: (key: MaterialSortKey) => void
}) {
  const [closed, setClosed] = useState<{ folders: boolean; files: boolean }>({ folders: false, files: false })

  /* 文件夹行显示总大小：把子文件夹的素材也算进去 */
  const folderSizes = useMemo(() => {
    const parentOf = new Map(folders.map((folder) => [folder.id, folder.parentId ?? null]))
    const totals = new Map<string, number>()
    for (const material of materials) {
      let id = material.folderId ?? null
      const seen = new Set<string>()
      while (id && !seen.has(id)) {
        seen.add(id)
        totals.set(id, (totals.get(id) ?? 0) + material.size)
        id = parentOf.get(id) ?? null
      }
    }
    return totals
  }, [folders, materials])

  /* 父层已按 sort 排好序（与网格共用同一份），这里只按窗口切片 */
  const shown = useMemo(() => items.slice(0, limit), [items, limit])

  /* 表头列：备注列不参与排序；「创建时间 / 修改时间」对应收集时间 / 文件修改时间 */
  const columns: Array<{ key: MaterialSortKey | null; label: string; className: string }> = [
    { key: 'name', label: t('columnName'), className: 'name' },
    { key: 'size', label: t('fileSize'), className: 'size' },
    { key: null, label: t('description'), className: 'note' },
    { key: 'collected', label: t('created'), className: 'created' },
    { key: 'modified', label: t('modified'), className: 'updated' },
  ]

  return (
    <div ref={ref} className="mat-list" role="table" aria-label={t('assetGrid')}>
      <div className="mat-list-head" role="row">
        {columns.map((column) => (
          <button
            key={column.className}
            type="button"
            role="columnheader"
            className={`mat-list-col mat-list-col-${column.className}`}
            aria-label={column.label}
            aria-sort={column.key && sort.key === column.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
            onClick={() => { if (column.key) onSort(column.key) }}
          >
            <span className="mat-list-col-label">{column.label}</span>
            <span className="mat-list-sort" aria-hidden="true">{column.key && sort.key === column.key ? (sort.dir === 'asc' ? '↑' : '↓') : ''}</span>
          </button>
        ))}
      </div>

      {folders.length > 0 && (
        <>
          <button
            type="button"
            className="mat-list-group"
            aria-expanded={!closed.folders}
            onClick={() => setClosed((prev) => ({ ...prev, folders: !prev.folders }))}
          >
            <svg className={`mat-list-caret${closed.folders ? '' : ' open'}`} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
            {t('folders')}{folders.length}
          </button>
          {!closed.folders && folders.map((folder) => (
            <button
              key={folder.id}
              type="button"
              className="mat-list-row mat-list-folder-row"
              title={t('openFolder', { name: folder.name })}
              onClick={() => onOpenFolder(folder.id)}
              onDragOver={onFolderDragOver}
              onDragLeave={onFolderDragLeave}
              onDrop={(event) => onFolderDrop(folder.id, event)}
            >
              <span className="mat-list-name">
                <span className="mat-list-thumb mat-list-folder-glyph" aria-hidden="true">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
                  </svg>
                </span>
                <span className="mat-list-name-text">{folder.name}</span>
              </span>
              <span className="mat-list-size">{detailSize(folderSizes.get(folder.id))}</span>
              <span className="mat-list-note">—</span>
              <span className="mat-list-created">{fullTime(folder.createdAt)}</span>
              <span className="mat-list-updated">—</span>
            </button>
          ))}
        </>
      )}

      <button
        type="button"
        className="mat-list-group"
        aria-expanded={!closed.files}
        onClick={() => setClosed((prev) => ({ ...prev, files: !prev.files }))}
      >
        <svg className={`mat-list-caret${closed.files ? '' : ' open'}`} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
        {t('filesGroup')} · {items.length}
      </button>
      {!closed.files && shown.map((item) => {
        const url = mediaUrls[item.id]
        const glyph = item.kind !== 'image' ? KIND_GLYPH[item.kind] : null
        const ext = extName(item.name).slice(1)
        return (
          <button
            key={item.id}
            type="button"
            className={`mat-list-row${selectedId === item.id || selectedIds.has(item.id) ? ' selected' : ''}`}
            data-material-id={item.id}
            draggable
            onDragStart={(event) => onDragStart(item.id, event)}
            onContextMenu={(event) => onContextMenu(item.id, event)}
            onClick={(event) => onSelect(item.id, event)}
          >
            <span className="mat-list-name">
              <span className="mat-list-thumb">
                {item.kind === 'image' && url
                  ? <img src={url} alt="" loading="lazy" draggable={false} />
                  : item.kind === 'video' && url
                    ? <video src={url} muted preload="metadata" />
                    : glyph
                      ? (
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                          <path d={glyph.path} />
                        </svg>
                      )
                      : <span className="mat-thumb-loading">…</span>}
                {extLabel && ext && <em className="mat-ext-label">{ext.toUpperCase()}</em>}
              </span>
              <span className="mat-list-name-text">{item.name}</span>
            </span>
            <span className="mat-list-size">{detailSize(item.size)}</span>
            <span className="mat-list-note" title={item.note ?? ''}>{item.note || '—'}</span>
            <span className="mat-list-created">{fullTime(item.createdAt)}</span>
            <span className="mat-list-updated">{fullTime(item.updatedAt)}</span>
          </button>
        )
      })}
    </div>
  )
}

/** 评分星条：点击写 1-5，再点同星清零 */
function RatingStars({ value, onChange }: { value: number; onChange: (next: number) => void }) {
  return (
    <span className="mat-rating" role="radiogroup" aria-label={t('rating')}>
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          type="button"
          role="radio"
          aria-checked={value >= star}
          className={`mat-star${value >= star ? ' on' : ''}`}
          onClick={() => onChange(value === star ? 0 : star)}
          title={t('starRating', { count: star })}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 2.5l2.9 6.2 6.6.8-4.9 4.6 1.3 6.5L12 17.3l-5.9 3.3 1.3-6.5L2.5 9.5l6.6-.8L12 2.5z" />
          </svg>
        </button>
      ))}
    </span>
  )
}

type MetaTab = 'basic' | 'video' | 'audio'

/** 素材抽屉分区：标题行 + 可折叠内容（标题行右侧箭头，收起后只剩标题） */
function DrawerSection({ title, collapsed, onToggle, children }: {
  title: string
  collapsed: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <section className={`mat-section${collapsed ? ' collapsed' : ''}`}>
      <button
        type="button"
        className="mat-section-head"
        aria-expanded={!collapsed}
        aria-label={collapsed ? t('expandSection', { name: title }) : t('collapseSection', { name: title })}
        onClick={onToggle}
      >
        <span>{title}</span>
        <svg className="mat-section-chevron" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {!collapsed && <div className="mat-section-body">{children}</div>}
    </section>
  )
}

/** 素材详情抽屉：预览 + 配色 + 基础信息 / 标签 / 描述 / 元数据（按文件格式显示不同字段） */
function MaterialDrawer({ material, url, folders, allTags, onClose, onReveal, onRemove, removing, onZoomImage }: {
  material: Material
  url: string | null | undefined
  folders: MaterialFolder[]
  allTags: string[]
  onClose: () => void
  onReveal: () => void
  onRemove: () => void
  removing: boolean
  onZoomImage: () => void
}) {
  const { width: drawerWidth, resizing, startResize } = useDrawerResize({
    storageKey: 'fb.materialDrawerWidth',
    defaultWidth: 480,
    min: 380,
  })
  useDrawerTabReporter({ label: material.name, close: onClose }, drawerWidth)
  const [tagPickerOpen, setTagPickerOpen] = useState(false)
  const tagAddRef = useRef<HTMLButtonElement>(null)
  const drawerBodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      /* 放大预览在最上层：Esc 先由放大预览处理，不能顺带关闭下面的素材抽屉 */
      if (document.querySelector('.ins-lightbox')) return
      if (tagPickerOpen) {
        setTagPickerOpen(false)
        return
      }
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, tagPickerOpen])

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (event.detail > 1) return
      if (target.closest('.task-drawer, .topbar-task-wrap, .popover-layer, [data-popover], .modal, .overlay, .ins-lightbox')) return
      onClose()
    }
    document.addEventListener('mousedown', onDown, true)
    return () => document.removeEventListener('mousedown', onDown, true)
  }, [onClose])

  const [tags, setTags] = useState<string[]>(material.tags)
  const [note, setNote] = useState(material.note ?? '')
  const [rating, setRating] = useState(material.rating ?? 0)
  const [status, setStatus] = useState(material.status || MATERIAL_STATUS_DEFAULT)
  const [tagDraft, setTagDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState(0)
  const removeArm = useArmedAction(material.id)
  const [details, setDetails] = useState<MaterialDetails | null>(null)
  const [metaTab, setMetaTab] = useState<MetaTab>('basic')
  const [collapsed, setCollapsed] = useState<Record<'basic' | 'tags' | 'description' | 'metadata', boolean>>({
    basic: false,
    tags: true,
    description: false,
    metadata: false,
  })

  /* 原位覆盖或移动也需要重新探测元数据和图片主色。 */
  useEffect(() => {
    let alive = true
    setDetails(null)
    setMetaTab('basic')
    window.desktopApi?.materials.details(material.id)
      .then((next) => { if (alive) setDetails(next) })
      .catch((error) => { if (alive) toast(assetError(error, t('metadataLoadFailed'))) })
    return () => { alive = false }
  }, [material.id, material.relPath, material.mtimeMs, material.size])

  const toggleSection = (key: keyof typeof collapsed) => {
    if (key === 'tags' && !collapsed.tags) setTagPickerOpen(false)
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const folderPath = useMemo(() => {
    if (!material.folderId) return ''
    const byId = new Map(folders.map((folder) => [folder.id, folder]))
    const names: string[] = []
    const seen = new Set<string>()
    let cur = byId.get(material.folderId)
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id)
      names.unshift(cur.name)
      cur = cur.parentId ? byId.get(cur.parentId) : undefined
    }
    return names.join(' / ')
  }, [folders, material.folderId])

  // 每次 IPC 快照都带回新的数组对象，按值判断，避免磁盘通知覆盖未保存的编辑。
  const storedTags = JSON.stringify(material.tags)
  useEffect(() => {
    setTags(material.tags)
    setNote(material.note ?? '')
    setRating(material.rating ?? 0)
    setStatus(material.status || MATERIAL_STATUS_DEFAULT)
  }, [material.id, storedTags, material.note, material.rating, material.status])

  const addTag = (value: string) => {
    const name = value.trim().replace(/^#/, '')
    if (!name) { setTagDraft(''); return }
    setTags((prev) => (prev.includes(name) ? prev : [...prev, name]))
    setTagDraft('')
  }

  /* 已有标签来自整个素材库；当前未保存的新标签也并入候选，便于取消勾选。 */
  const tagChoices = useMemo(() => {
    const names = new Set(allTags)
    for (const tag of tags) names.add(tag)
    return [...names].sort((a, b) => a.localeCompare(b, getLocale()))
  }, [allTags, tags])
  const tagDraftName = tagDraft.trim().replace(/^#/, '')
  const tagQuery = tagDraftName.toLowerCase()
  const visibleTagChoices = tagChoices.filter((tag) => !tagQuery || tag.toLowerCase().includes(tagQuery))

  const save = async () => {
    if (saving || removing) return
    setSaving(true)
    try {
      const next = await window.desktopApi?.materials.update(material.id, { tags, note: note.trim() || undefined, rating, status })
      if (!next) return toast(t('saveAssetFailed'))
      emitMaterialsChanged()
      setSavedAt(Date.now())
    } catch (error) {
      toast(assetError(error, t('saveAssetFailed')))
    } finally {
      setSaving(false)
    }
  }

  const dirty = JSON.stringify(tags) !== storedTags
    || (note.trim() || '') !== (material.note ?? '')
    || rating !== (material.rating ?? 0)
    || status !== (material.status || MATERIAL_STATUS_DEFAULT)

  /* ── 元数据：按文件类型（图片 / 视频 / 音频）给不同的字段表 ── */
  const meta: MaterialMetadata | undefined = details?.metadata
  const hasVideoMeta = Boolean(meta?.videoCodec)
  const hasAudioMeta = Boolean(meta?.audioCodec)
  const tabs: MetaTab[] = ['basic']
  if (hasVideoMeta) tabs.push('video')
  if (hasAudioMeta) tabs.push('audio')
  const activeTab: MetaTab = tabs.includes(metaTab) ? metaTab : 'basic'

  const alphaText = meta?.hasAlpha === undefined ? undefined : meta.hasAlpha ? t('supported') : t('unsupported')
  const resolutionText = meta?.width && meta?.height ? `${meta.width} × ${meta.height}` : undefined
  const videoBitDepthText = meta?.videoBitDepth ? `${meta.videoBitDepth}-bit` : undefined
  const audioBitDepthText = meta?.audioBitDepth ? `${meta.audioBitDepth}-bit` : undefined
  const compressionText = meta?.compressionMode ? t(meta.compressionMode) : undefined

  const basicMetaRows: Array<[string, string | undefined]> = material.kind === 'image'
    ? [
        [t('fileFormat'), meta?.format],
        [t('resolution'), resolutionText],
        [t('aspectRatio'), meta?.aspectRatio],
        [t('dynamicRange'), meta?.dynamicRange],
        [t('alphaChannel'), alphaText],
      ]
    : material.kind === 'video'
      ? [
          [t('fileFormat'), meta?.format],
          [t('duration'), detailDuration(meta?.durationSec)],
          [t('overallBitrate'), detailBitrate(meta?.overallBitrate)],
          [t('videoCodec'), meta?.videoCodec],
          [t('audioCodec'), meta?.audioCodec],
          [t('resolution'), resolutionText],
          [t('frameRate'), detailFrameRate(meta?.frameRate)],
          [t('colorSpace'), meta?.colorSpace],
          [t('dynamicRange'), meta?.dynamicRange],
          [t('alphaChannel'), alphaText],
        ]
      : material.kind === 'audio'
        ? [
            [t('fileFormat'), meta?.format],
            [t('duration'), detailDuration(meta?.durationSec)],
            [t('overallBitrate'), detailBitrate(meta?.overallBitrate)],
            [t('audioCodec'), meta?.audioCodec],
            [t('sampleRate'), detailSampleRate(meta?.sampleRate)],
            [t('channelCount'), meta?.channels ? String(meta.channels) : undefined],
            [t('bitDepth'), audioBitDepthText],
            [t('audioBitrate'), detailBitrate(meta?.audioBitrate)],
            [t('sampleFormat'), meta?.sampleFormat],
            [t('compressionMode'), compressionText],
            [t('totalSamples'), detailCount(meta?.totalSamples)],
          ]
        : [[t('fileFormat'), meta?.format]]

  const videoMetaRows: Array<[string, string | undefined]> = [
    [t('videoCodec'), meta?.videoCodec],
    [t('encodingProfile'), meta?.videoProfile],
    [t('formatLevel'), meta?.videoLevel],
    [t('resolution'), resolutionText],
    [t('frameRate'), detailFrameRate(meta?.frameRate)],
    [t('displayAspectRatio'), meta?.displayAspectRatio],
    [t('chromaSubsampling'), meta?.chromaSubsampling],
    [t('colorSpace'), meta?.colorSpace],
    [t('colorRange'), meta?.colorRange],
    [t('bitDepth'), videoBitDepthText],
    [t('videoBitrate'), detailBitrate(meta?.videoBitrate)],
    [t('totalFrames'), detailCount(meta?.frameCount)],
    [t('alphaChannel'), alphaText],
    [t('streamable'), meta?.streamable === undefined ? undefined : meta.streamable ? t('yes') : t('no')],
  ]

  const audioMetaRows: Array<[string, string | undefined]> = [
    [t('audioCodec'), meta?.audioCodec],
    [t('encodingProfile'), meta?.audioProfile],
    [t('sampleRate'), detailSampleRate(meta?.sampleRate)],
    [t('channelCount'), meta?.channels ? String(meta.channels) : undefined],
    [t('bitDepth'), audioBitDepthText],
    [t('sampleFormat'), meta?.sampleFormat],
    [t('compressionMode'), compressionText],
    [t('audioBitrate'), detailBitrate(meta?.audioBitrate)],
    [t('totalSamples'), detailCount(meta?.totalSamples)],
  ]

  const activeMetaRows = activeTab === 'video' ? videoMetaRows : activeTab === 'audio' ? audioMetaRows : basicMetaRows
  const statusChoices = [
    { value: MATERIAL_STATUS_TODO, label: t('statusToOrganize') },
    { value: MATERIAL_STATUS_SELECTED, label: t('statusSelected') },
    { value: MATERIAL_STATUS_ARCHIVED, label: t('statusArchived') },
  ]
  const statusTabs = status && !statusChoices.some((option) => option.value === status)
    ? [...statusChoices, { value: status, label: status }]
    : statusChoices

  const copyAssetLink = () => {
    if (!url) return
    const api = window.desktopApi
    if (!api) return
    api.copyText(url).then(() => toast(t('linkCopied'))).catch(() => toast(t('copyFailed')))
  }

  return (
    <DrawerShell width={drawerWidth} resizing={resizing} onResizeStart={startResize}>
        <div className="task-drawer-body mat-drawer-body" ref={drawerBodyRef}>
          {/* 居中预览：图片按原比例完整显示 */}
          <div className={`mat-preview${material.kind === 'image' ? ' natural' : ''}`}>
            {material.kind === 'image' && url && <img src={url} alt={material.name} draggable={false} onDoubleClick={onZoomImage} />}
            {material.kind === 'video' && url && <video src={url} controls playsInline />}
            {material.kind === 'audio' && url && <audio src={url} controls style={{ width: '90%' }} />}
            {['image', 'video', 'audio'].includes(material.kind) && url === null && (
              <span className="mat-preview-missing">{t('fileNoLongerExistsOnDisk')}</span>
            )}
            {(material.kind === 'pdf' || material.kind === 'other') && (
              <span className="mat-preview-file">
                <svg width="44" height="44" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d={KIND_GLYPH[material.kind].path} />
                </svg>
                {KIND_LABEL[material.kind]}
              </span>
            )}
          </div>
          <h4 className="mat-drawer-name" title={material.name}>{material.name}</h4>

          {details && details.palette.length > 0 && (
            <div className="mat-palette" role="group" aria-label={t('colorPalette')}>
              {details.palette.map((color, index) => (
                <span
                  key={`${color}-${index}`}
                  className="mat-swatch"
                  style={{ background: color }}
                  title={color}
                  aria-label={color}
                />
              ))}
            </div>
          )}

          {/* 基础信息 */}
          <DrawerSection title={t('basicInformation')} collapsed={collapsed.basic} onToggle={() => toggleSection('basic')}>
            <dl className="mat-info-list">
              <div className="mat-info-row"><dt>{t('created')}</dt><dd>{fullTime(material.createdAt)}</dd></div>
              <div className="mat-info-row"><dt>{t('modified')}</dt><dd>{fullTime(material.updatedAt)}</dd></div>
              <div className="mat-info-row"><dt>{t('type')}</dt><dd>{KIND_LABEL[material.kind]}</dd></div>
              <div className="mat-info-row"><dt>{t('fileSize')}</dt><dd>{detailSize(material.size)}</dd></div>
              <div className="mat-info-row"><dt>{t('filePath')}</dt><dd title={folderPath || t('assetLibrary')}>{folderPath || t('assetLibrary')}</dd></div>
              <div className="mat-info-row">
                <dt>{t('assetLink')}</dt>
                <dd>
                  <button type="button" className="mat-link-copy" disabled={!url} onClick={copyAssetLink} title={t('copyAssetLink')} aria-label={t('copyAssetLink')}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect x="9" y="9" width="11" height="11" rx="2" />
                      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                    </svg>
                  </button>
                </dd>
              </div>
              <div className="mat-info-row"><dt>{t('rating')}</dt><dd><RatingStars value={rating} onChange={setRating} /></dd></div>
              <div className="mat-info-row"><dt>{t('status')}</dt><dd className="mat-status-cell">
                <div className="seg-tabs mat-status-tabs" role="group" aria-label={t('status')}>
                  {statusTabs.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className={status === option.value ? 'active' : ''}
                      aria-pressed={status === option.value}
                      onClick={() => setStatus(option.value)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </dd></div>
            </dl>
          </DrawerSection>

          {/* 标签 */}
          <DrawerSection title={t('tags')} collapsed={collapsed.tags} onToggle={() => toggleSection('tags')}>
            <div className="mat-tags">
              <button
                ref={tagAddRef}
                type="button"
                className="mat-tag-add"
                aria-haspopup="listbox"
                aria-expanded={tagPickerOpen}
                onClick={() => {
                  setTagPickerOpen((open) => !open)
                  setTagDraft('')
                }}
              >{t('addTag')}</button>
              {tags.map((name) => (
                <span key={name} className="mat-tag-chip">
                  #{name}
                  <button type="button" aria-label={t('removeTag', { name: name })} onClick={() => setTags((prev) => prev.filter((t) => t !== name))}>×</button>
                </span>
              ))}
              <Popover
                open={tagPickerOpen}
                anchor={tagAddRef.current}
                width={240}
                estimatedHeight={280}
                maxHeight={280}
                boundaryRef={drawerBodyRef}
                className="tag-picker-popover"
                onOutsideClick={() => { setTagPickerOpen(false); setTagDraft('') }}
              >
                <input
                  className="tag-picker-search"
                  autoFocus
                  value={tagDraft}
                  placeholder={t('tagPlaceholder')}
                  aria-label={t('tags')}
                  onChange={(event) => setTagDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      if (tagDraftName) addTag(tagDraftName)
                    }
                  }}
                />
                <div className="tag-picker-list" role="listbox" aria-multiselectable="true" aria-label={t('tags')}>
                  {visibleTagChoices.map((name) => {
                    const selected = tags.includes(name)
                    return (
                      <button
                        key={name}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        className={`tag-picker-item${selected ? ' selected' : ''}`}
                        onClick={() => {
                          if (selected) setTags((current) => current.filter((tag) => tag !== name))
                          else addTag(name)
                        }}
                      >
                        <span className="tag-picker-check" aria-hidden="true">{selected ? '✓' : ''}</span>
                        <span className="tag-picker-label">{name}</span>
                      </button>
                    )
                  })}
                  {visibleTagChoices.length === 0 && (
                    <div className="tag-picker-empty">
                      {tagDraftName ? t('createTag', { value: tagDraftName }) : t('noExistingTags')}
                    </div>
                  )}
                </div>
              </Popover>
            </div>
          </DrawerSection>

          {/* 描述 */}
          <DrawerSection title={t('description')} collapsed={collapsed.description} onToggle={() => toggleSection('description')}>
            <textarea
              className="mat-note"
              placeholder={t('describeThisAssetAndWhyYouSavedIt')}
              value={note}
              rows={1}
              onChange={(event) => setNote(event.target.value)}
            />
          </DrawerSection>

          {/* 元数据：基础 / 视频 / 音频 三个 tab，只有存在的轨道才有对应 tab */}
          <DrawerSection title={t('metadata')} collapsed={collapsed.metadata} onToggle={() => toggleSection('metadata')}>
            {details ? (
              <>
                {tabs.length > 1 && (
                  <div className="mat-meta-tabs" role="tablist" aria-label={t('metadata')}>
                    {tabs.map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        role="tab"
                        aria-selected={activeTab === tab}
                        className={`mat-meta-tab${activeTab === tab ? ' active' : ''}`}
                        onClick={() => setMetaTab(tab)}
                      >
                        {tab === 'basic' ? t('metadataBasic') : tab === 'video' ? t('video') : t('audio')}
                      </button>
                    ))}
                  </div>
                )}
                <dl className="mat-meta-list">
                  {activeMetaRows.filter(([, value]) => value).map(([label, value]) => (
                    <div key={label} className="mat-meta-row">
                      <dt>{label}</dt>
                      <dd title={value}>{value}</dd>
                    </div>
                  ))}
                </dl>
              </>
            ) : <p className="mat-meta-empty">{t('metadataEmpty')}</p>}
          </DrawerSection>
        </div>

        <footer className="task-drawer-foot">
          <button type="button" className="set-btn" onClick={onReveal}>{t('showInFileManager')}</button>
          <button
            type="button"
            className={`set-btn danger${removeArm.armedKey ? ' armed' : ''}`}
            disabled={removing || saving}
            onClick={() => { if (removeArm.confirm('remove')) onRemove() }}
            title={t('clickAgainToDeleteMovesTheFileTo')}
          >
            {removeArm.armedKey ? t('confirmDeletion') : t('delete')}
          </button>
          <span className="mat-drawer-gap" />
          {savedAt > 0 && !dirty && <em className="mat-saved">{t('saved')}</em>}
          <button type="button" className="set-btn primary" onClick={() => save()} disabled={!dirty || saving || removing}>
            {saving ? t('saving') : t('save')}
          </button>
        </footer>
    </DrawerShell>
  )
}
