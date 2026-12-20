import { assetError, assetsMessages as t } from '../../messages/assets'
import { IconFolderOpen } from '@tabler/icons-react'
import type { TreeDir } from '../knowledge/tree'
import { CreateEntryModal } from '../knowledge/CreateEntryModal'
import { FolderOption } from '../knowledge/TreeView'
import { TreeDirs, TREE_GUIDE } from '../common/TreeDirs'
import { folderSmall } from '../knowledge/icons'
import { ContextMenu } from '../common/ContextMenu'
import { Modal } from '../Modal'
import { useArmedAction } from '../common/useArmedAction'
import { toast } from '../common/Toast'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { Material, MaterialFolder } from '../../../shared/models'
import { useMaterialDrop } from './useMaterialDrop'
import { emitMaterialsChanged } from './useMaterialLibrary'

/** 移动时不挂接源节点，它的后代仍挂在源节点下，整棵子树都不会出现在候选目录中。 */
export function folderTree(folders: MaterialFolder[], excludeId?: string): TreeDir {
  const root: TreeDir = { name: '', path: '', dirs: [], files: [] }
  const nodes = new Map<string, TreeDir>()
  for (const f of folders) nodes.set(f.id, { name: f.name, path: f.id, dirs: [], files: [] })
  for (const f of folders) {
    if (f.id === excludeId) continue
    const node = nodes.get(f.id)!
    const parent = f.parentId ? nodes.get(f.parentId) : root
    ;(parent ?? root).dirs.push(node)
  }
  return root
}

/** 素材收藏第二栏的文件夹树：目录行复用公共 TreeDirs（箭头 / 引导线 / 展开态与知识库同一套），
    点行进入文件夹、点箭头切换展开；「所有素材」是树外的根行。 */
export function MaterialFolderTree({
  folders,
  materials,
  activeFolder,
  onFolder,
  createOpen,
  createName,
  createDir,
  onCreateName,
  onCreateDir,
  onCreate,
  onCreateClose,
  creating,
  onCreateSubfolder,
  onImportInto,
}: {
  folders: MaterialFolder[]
  materials: Material[]
  /** 当前选中文件夹 id；null = 所有素材 */
  activeFolder: string | null
  onFolder: (id: string | null) => void
  /** 新建文件夹弹窗（复用知识库 CreateEntryModal） */
  createOpen: boolean
  createName: string
  createDir: string
  onCreateName: (value: string) => void
  onCreateDir: (value: string) => void
  onCreate: () => void
  onCreateClose: () => void
  creating: boolean
  /** 右键「新建子文件夹」：打开新建弹窗并预选所在目录 */
  onCreateSubfolder: (parentFolderId: string) => void
  /** 右键「导入素材到此文件夹」：走文件选择器导入 */
  onImportInto: (folderId: string) => void
}) {
  const tree = useMemo(() => folderTree(folders), [folders])
  const byId = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders])
  /* FolderOption 用 path 做选中比对，直接用文件夹 id 作为 path */
  const selected = activeFolder ?? ''
  /** 折叠的文件夹 id；默认全展开（与改造前行为一致），新建的文件夹也自动展开 */
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    setCollapsed((current) => {
      /* 进入某文件夹时保证它的祖先链是展开的，否则选中行看不见 */
      const chain = new Set<string>()
      let cursor = activeFolder ? byId.get(activeFolder) : undefined
      while (cursor?.parentId && !chain.has(cursor.parentId)) {
        chain.add(cursor.parentId)
        cursor = byId.get(cursor.parentId)
      }
      let changed = false
      const next = new Set(current)
      for (const id of chain) if (next.delete(id)) changed = true
      return changed ? next : current
    })
  }, [activeFolder, byId])
  const countOf = (id: string) => byId.get(id)?.count ?? 0
  const toggle = (id: string) => setCollapsed((current) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  /* 拖动悬停在折叠目录上约 0.8 秒自动展开（spring-loaded），离开或放下时取消。 */
  const expandTimer = useRef<number | null>(null)
  const cancelExpand = useCallback(() => {
    if (expandTimer.current === null) return
    window.clearTimeout(expandTimer.current)
    expandTimer.current = null
  }, [])
  const { handleFolderDragOver, handleDragLeave, handleFolderDrop } = useMaterialDrop(cancelExpand)
  const scheduleExpand = (id: string) => {
    if (expandTimer.current !== null || !collapsed.has(id)) return
    expandTimer.current = window.setTimeout(() => {
      expandTimer.current = null
      setCollapsed((current) => {
        if (!current.has(id)) return current
        const next = new Set(current)
        next.delete(id)
        return next
      })
    }, 800)
  }
  const createDirLabel = (() => {
    if (!createDir) return ''
    if (!byId.has(createDir)) return t('entryNotFound')
    const parts: string[] = []
    let cur = byId.get(createDir)
    const seen = new Set<string>()
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id)
      parts.unshift(cur.name)
      cur = cur.parentId ? byId.get(cur.parentId) : undefined
    }
    return parts.join('/')
  })()

  /* ── 目录右键菜单（公共 ContextMenu + 两步确认删除，与知识库树节点菜单同一套） ── */
  const [folderMenu, setFolderMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const folderMenuArm = useArmedAction(folderMenu?.id)
  const menuFolder = folderMenu ? byId.get(folderMenu.id) : null
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [busy, setBusy] = useState(false)
  /* 移动到：目标文件夹 id；'' 表示移到根级 */
  const [moving, setMoving] = useState<{ id: string; target: string } | null>(null)

  const movingId = moving?.id
  const moveTree = useMemo(() => movingId ? folderTree(folders, movingId) : null, [folders, movingId])
  useEffect(() => {
    if (folderMenu && !byId.has(folderMenu.id)) setFolderMenu(null)
    if (moving && !byId.has(moving.id)) setMoving(null)
    if (renaming && !byId.has(renaming.id)) setRenaming(null)
  }, [byId, folderMenu, moving, renaming])

  const submitMove = async () => {
    if (!moving || busy) return
    setBusy(true)
    try {
      const ok = await window.desktopApi?.materials.foldersMove(moving.id, moving.target || null)
      if (!ok) return toast(t('moveFolderFailed'))
      setMoving(null)
      emitMaterialsChanged()
    } catch (error) {
      toast(assetError(error, t('moveFolderFailed')))
    } finally {
      setBusy(false)
    }
  }

  const submitRename = async () => {
    if (!renaming || busy) return
    const name = renaming.name.trim()
    if (!name) return
    setBusy(true)
    try {
      const ok = await window.desktopApi?.materials.foldersRename(renaming.id, name)
      if (!ok) return toast(t('renameFolderFailed'))
      setRenaming(null)
      emitMaterialsChanged()
    } catch (error) {
      toast(assetError(error, t('renameFolderFailed')))
    } finally {
      setBusy(false)
    }
  }

  const deleteFolder = async (id: string) => {
    if (busy) return
    if (!window.desktopApi) return toast(t('deleteFolderFailed'))
    setBusy(true)
    try {
      await window.desktopApi.materials.foldersDelete(id)
      emitMaterialsChanged()
    } catch (error) {
      toast(assetError(error, t('deleteFolderFailed')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <nav
      className="mat-tree"
      role="tree"
      aria-label={t('assetFolderTree')}
      style={{ '--kb-tree-guide': `${TREE_GUIDE}px` } as CSSProperties}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && event.nativeEvent.isComposing) event.stopPropagation()
      }}
    >
      {/* 根级「所有素材」：与目录行同款，但不在树里（没有箭头） */}
      <button
        type="button"
        className={`kb-dir mat-tree-root${selected === '' ? ' active' : ''}`}
        onClick={() => onFolder(null)}
        onDragOver={handleFolderDragOver}
        onDragLeave={handleDragLeave}
        onDrop={(event) => void handleFolderDrop(null, event)}
      >
        <span className="kb-node-icon folder">{folderSmall}</span>
        <span className="kb-dir-name">{t('allAssets')}</span>
        <em className="mat-tree-root-count">{materials.length}</em>
      </button>
      <TreeDirs
        node={tree}
        depth={0}
        collapsed={collapsed}
        forceOpen={false}
        onToggle={toggle}
        onSelect={(id) => onFolder(id === activeFolder ? null : id)}
        onContextMenu={(id, event) => {
          event.preventDefault()
          if (busy) return
          setFolderMenu({ id, x: event.clientX, y: event.clientY })
        }}
        leafCompact
        nodeProps={(id) => ({
          active: selected === id,
          tail: countOf(id) > 0 ? <em className="mat-tree-badge">{countOf(id)}</em> : null,
          rowProps: {
            onDragOver: (event) => {
              if (handleFolderDragOver(event)) scheduleExpand(id)
            },
            onDragLeave: handleDragLeave,
            onDrop: (event) => void handleFolderDrop(id, event),
          },
        })}
      />
      {folders.length === 0 && <div className="mat-tree-empty">{t('noFoldersYet')}</div>}

      {/* 目录右键菜单：与知识库树节点菜单同一套公共 ContextMenu，删除走两步确认 */}
      <ContextMenu
        open={menuFolder != null}
        point={folderMenu ? { x: folderMenu.x, y: folderMenu.y } : null}
        onClose={() => setFolderMenu(null)}
        minWidth={180}
        maxWidth={260}
        className="kb-node-menu"
      >
        {folderMenu && (<>
          <button
            className="menu-item"
            onClick={() => { const id = folderMenu.id; setFolderMenu(null); onCreateSubfolder(id) }}
          >
            {folderSmall}
            <span>{t('newSubfolder')}</span>
          </button>
          <button
            className="menu-item"
            onClick={() => { const id = folderMenu.id; setFolderMenu(null); onImportInto(id) }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M12 16V5m0 0L7.5 9.5M12 5l4.5 4.5" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M4.5 15v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>{t('importIntoFolderMenu')}</span>
          </button>
          <button
            className="menu-item"
            onClick={async () => {
              const id = folderMenu.id
              setFolderMenu(null)
              try { await window.desktopApi.materials.foldersReveal(id) }
              catch (error) { toast(assetError(error, t('revealAssetFailed'))) }
            }}
          >
            <IconFolderOpen size={15} stroke={1.7} aria-hidden="true" />
            <span>{t('showAssetLocation')}</span>
          </button>
          <div className="menu-sep" />
          <button
            className="menu-item"
            onClick={() => { const id = folderMenu.id; setFolderMenu(null); setMoving({ id, target: '' }) }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
              <path d="M12 10.5v5m0-5-2.5 2.5M12 10.5l2.5 2.5" />
            </svg>
            <span>{t('moveTo')}</span>
          </button>
          <button
            className="menu-item"
            onClick={() => {
              const target = menuFolder
              setFolderMenu(null)
              if (target) setRenaming({ id: target.id, name: target.name })
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
            <span>{t('renameFolder')}</span>
          </button>
          <div className="menu-sep" />
          <button
            className={`menu-item danger${folderMenuArm.armedKey === 'delete' ? ' arming' : ''}`}
            title={t('deleteFolderHint')}
            onClick={() => {
              if (!folderMenuArm.confirm('delete')) return
              const target = folderMenu.id
              setFolderMenu(null)
              void deleteFolder(target)
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 7h16M9 7V4.5h6V7m-9 0 .8 13h10.4L18 7M10 11v6m4-6v6" />
            </svg>
            <span>
              {folderMenuArm.armedKey === 'delete'
                ? t('confirmDeletion')
                : t('deleteFolderMenu', { count: menuFolder?.count ?? 0 })}
            </span>
          </button>
          {folderMenuArm.armedKey === 'delete' && <div className="menu-note" role="status">{t('deleteFolderHint')}</div>}
        </>)}
      </ContextMenu>

      {/* 移动到：公共 Modal + 目录选择列表（与新建文件夹的「所在目录」同一套 kb-dir-picker） */}
      <Modal
        open={moving != null}
        title={t('moveTo')}
        onClose={() => { if (!busy) setMoving(null) }}
        closable={!busy}
        width={460}
        footer={<>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => setMoving(null)}>{t('cancel')}</button>
          <button type="button" className="btn-primary" disabled={busy || Boolean(moving?.target && !byId.has(moving.target))} onClick={() => void submitMove()}>{t('moveHere')}</button>
        </>}
      >
        {moving && moveTree && (
          <div className="field">
            <span>{t('targetFolder')}</span>
            <div className="kb-dir-picker">
              <button
                type="button"
                className={`kb-dir-option${moving.target === '' ? ' active' : ''}`}
                disabled={busy}
                onClick={() => setMoving({ id: moving.id, target: '' })}
              >
                <span className="kb-dir-option-icon">{folderSmall}</span>{t('rootFolder')}
              </button>
              {moveTree.dirs.map((item) => (
                <FolderOption
                  key={item.path}
                  node={item}
                  depth={1}
                  selected={moving.target}
                  onSelect={(id: string) => { if (!busy) setMoving({ id: moving.id, target: id }) }}
                />
              ))}
            </div>
          </div>
        )}
      </Modal>

      {/* 重命名文件夹：公共 Modal + 单个名称输入 */}
      <Modal
        open={renaming != null}
        title={t('renameFolder')}
        onClose={() => { if (!busy) setRenaming(null) }}
        closable={!busy}
        width={420}
        footer={<>
          <button type="button" className="btn-ghost" onClick={() => setRenaming(null)} disabled={busy}>{t('cancel')}</button>
          <button type="button" className="btn-primary" onClick={() => void submitRename()} disabled={busy || !renaming?.name.trim()}>{t('save')}</button>
        </>}
      >
        <label className="field">
          <span>{t('folderName')}</span>
          <input
            autoFocus
            disabled={busy}
            value={renaming?.name ?? ''}
            onChange={(event) => setRenaming((prev) => (prev ? { ...prev, name: event.target.value } : prev))}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
              event.preventDefault()
              void submitRename()
            }}
          />
        </label>
      </Modal>

      {/* 新建文件夹弹窗：复用知识库 CreateEntryModal（名称 + 所在目录树） */}
      <CreateEntryModal
        open={createOpen}
        kind="folder"
        name={createName}
        dir={createDir}
        dirLabel={createDirLabel}
        busy={creating || Boolean(createDir && !byId.has(createDir))}
        folderTree={tree}
        onClose={onCreateClose}
        onNameChange={onCreateName}
        onDirChange={onCreateDir}
        onCreate={onCreate}
      />
    </nav>
  )
}

export { buildTree } from '../knowledge/tree'
