import { assetsMessages as t } from '../../messages/assets'
import { buildTree, type TreeDir } from '../knowledge/tree'
import { CreateEntryModal } from '../knowledge/CreateEntryModal'
import { FolderOption } from '../knowledge/TreeView'
import { TreeDirs, TREE_GUIDE } from '../common/TreeDirs'
import { folderSmall } from '../knowledge/icons'
import { ContextMenu } from '../common/ContextMenu'
import { Modal } from '../Modal'
import { useArmedAction } from '../common/useArmedAction'
import { toast } from '../common/Toast'
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import type { Material, MaterialFolder } from '../../../shared/models'

/** 素材内部拖拽使用独立 MIME，避免被外部文件导入逻辑误判。 */
export const MATERIAL_DND_MIME = 'application/x-fishbone-material'
const ROOT_DROP_TARGET = '__root__'

/** 树节点事件：面板据此切换选中文件夹 / 触发上传 */
export const MATERIAL_TREE_EVENT = 'fb:material-tree-action'
export const MATERIALS_CHANGED_EVENT = 'fb:materials-changed'
export const emitMaterialsChanged = () => window.dispatchEvent(new Event(MATERIALS_CHANGED_EVENT))

/** 把扁平文件夹列表转成 TreeDir 树（folderId 路径用 id 编码：「/」+ id） */
function folderTree(folders: MaterialFolder[]): TreeDir {
  const root: TreeDir = { name: '', path: '', dirs: [], files: [] }
  const byId = new Map(folders.map((f) => [f.id, f]))
  const dirOf = (id: string): TreeDir => {
    const cached = root.dirs.find((d) => d.path === id)
    if (cached) return cached
    const f = byId.get(id)
    if (!f) return root
    const node: TreeDir = { name: f.name, path: id, dirs: [], files: [] }
    return node
  }
  /* 两遍：先建节点，再按 parentId 挂树 */
  const nodes = new Map<string, TreeDir>()
  for (const f of folders) nodes.set(f.id, { name: f.name, path: f.id, dirs: [], files: [] })
  for (const f of folders) {
    const node = nodes.get(f.id)!
    const parent = f.parentId ? nodes.get(f.parentId) : root
    ;(parent ?? root).dirs.push(node)
  }
  void dirOf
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
  onMoveMaterial,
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
  /** 把素材移动到目标文件夹；folderId 为 null 表示回到所有素材。 */
  onMoveMaterial: (materialId: string, folderId: string | null) => Promise<void>
  /** 右键「新建子文件夹」：打开新建弹窗并预选所在目录 */
  onCreateSubfolder: (parentFolderId: string) => void
  /** 右键「导入素材到此文件夹」：走文件选择器导入 */
  onImportInto: (folderId: string) => void
}) {
  const tree = folderTree(folders)
  /* FolderOption 用 path 做选中比对，直接用文件夹 id 作为 path */
  const selected = activeFolder ?? ''
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null)
  /** 折叠的文件夹 id；默认全展开（与改造前行为一致），新建的文件夹也自动展开 */
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    setCollapsed((current) => {
      /* 进入某文件夹时保证它的祖先链是展开的，否则选中行看不见 */
      const chain = new Set<string>()
      let cursor = folders.find((f) => f.id === activeFolder)
      while (cursor?.parentId) {
        chain.add(cursor.parentId)
        cursor = folders.find((f) => f.id === cursor!.parentId)
      }
      let changed = false
      const next = new Set(current)
      for (const id of chain) if (next.delete(id)) changed = true
      return changed ? next : current
    })
  }, [activeFolder, folders])
  const countOf = (id: string) => materials.filter((m) => m.folderId === id).length
  const toggle = (id: string) => setCollapsed((current) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  const createDirLabel = (() => {
    if (!createDir) return ''
    const byId = new Map(folders.map((f) => [f.id, f]))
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
  const menuFolder = folderMenu ? folders.find((f) => f.id === folderMenu.id) ?? null : null
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [renamingBusy, setRenamingBusy] = useState(false)
  /* 移动到：目标文件夹 id；'' 表示移到根级 */
  const [moving, setMoving] = useState<{ id: string; target: string } | null>(null)

  /** 自己和自己的子孙不能作为移动目标（会成环） */
  const descendantsOf = (id: string): Set<string> => {
    const out = new Set<string>([id])
    let grew = true
    while (grew) {
      grew = false
      for (const f of folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) { out.add(f.id); grew = true }
    }
    return out
  }
  /* 移动弹窗用的候选树：剔除自己子树后的文件夹树 */
  const moveTree = useMemo(() => {
    if (!moving) return null
    const blocked = descendantsOf(moving.id)
    return folderTree(folders.filter((f) => !blocked.has(f.id)))
  }, [folders, moving])

  const submitMove = async () => {
    if (!moving) return
    const ok = await window.desktopApi?.materials.foldersMove(moving.id, moving.target || null)
    if (!ok) toast(t('moveFolderFailed'))
    setMoving(null)
    emitMaterialsChanged()
  }

  const submitRename = async () => {
    if (!renaming) return
    const name = renaming.name.trim()
    if (!name) return
    setRenamingBusy(true)
    try {
      const ok = await window.desktopApi?.materials.foldersRename(renaming.id, name)
      if (ok === false) toast(t('renameFolderFailed'))
      setRenaming(null)
      emitMaterialsChanged()
    } finally {
      setRenamingBusy(false)
    }
  }

  const deleteFolder = async (id: string) => {
    await window.desktopApi?.materials.foldersDelete(id)
    if (activeFolder === id) onFolder(null)
    emitMaterialsChanged()
  }

  /** 判断当前拖入的是收藏页内部素材，而不是 Finder 文件。 */
  const isMaterialDrag = (event: React.DragEvent) => event.dataTransfer.types.includes(MATERIAL_DND_MIME)

  /** 文件夹行进入拖放状态时阻止浏览器默认行为并显示高亮。 */
  const handleDragOver = (folderId: string | null, event: React.DragEvent<HTMLButtonElement>) => {
    if (!isMaterialDrag(event)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'move'
    setDragOverFolder(folderId ?? ROOT_DROP_TARGET)
  }

  /** 文件夹行离开时清理高亮；内部子元素移动不会闪退高亮。 */
  const handleDragLeave = (folderId: string | null, event: React.DragEvent<HTMLButtonElement>) => {
    if (!isMaterialDrag(event)) return
    const nextTarget = event.relatedTarget
    if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return
    if (dragOverFolder === (folderId ?? ROOT_DROP_TARGET)) setDragOverFolder(null)
  }

  /** 读取素材 id 并提交移动；无效拖放保持安静，不触发导入。 */
  const handleDrop = (folderId: string | null, event: React.DragEvent<HTMLButtonElement>) => {
    if (!isMaterialDrag(event)) return
    event.preventDefault()
    event.stopPropagation()
    setDragOverFolder(null)
    const materialId = event.dataTransfer.getData(MATERIAL_DND_MIME)
    if (!materialId) return
    void onMoveMaterial(materialId, folderId)
  }

  return (
    <nav
      className="mat-tree"
      role="tree"
      aria-label={t('assetFolderTree')}
      style={{ '--kb-tree-guide': `${TREE_GUIDE}px` } as CSSProperties}
    >
      {/* 根级「所有素材」：与目录行同款，但不在树里（没有箭头） */}
      <button
        type="button"
        className={`kb-dir mat-tree-root${selected === '' ? ' active' : ''}${dragOverFolder === ROOT_DROP_TARGET ? ' drop-target' : ''}`}
        onClick={() => onFolder(null)}
        onDragOver={(event) => handleDragOver(null, event)}
        onDragLeave={(event) => handleDragLeave(null, event)}
        onDrop={(event) => handleDrop(null, event)}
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
          setFolderMenu({ id, x: event.clientX, y: event.clientY })
        }}
        leafCompact
        nodeProps={(id) => ({
          active: selected === id,
          tail: countOf(id) > 0 ? <em className="mat-tree-badge">{countOf(id)}</em> : null,
          rowProps: {
            className: dragOverFolder === id ? 'drop-target' : undefined,
            onDragOver: (event) => handleDragOver(id, event),
            onDragLeave: (event) => handleDragLeave(id, event),
            onDrop: (event) => handleDrop(id, event),
          },
        })}
      />
      {folders.length === 0 && <div className="mat-tree-empty">{t('noFoldersYet')}</div>}

      {/* 目录右键菜单：与知识库树节点菜单同一套公共 ContextMenu，删除走两步确认 */}
      <ContextMenu
        open={folderMenu != null}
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
        </>)}
      </ContextMenu>

      {/* 移动到：公共 Modal + 目录选择列表（与新建文件夹的「所在目录」同一套 kb-dir-picker） */}
      <Modal
        open={moving != null}
        title={t('moveTo')}
        onClose={() => setMoving(null)}
        width={460}
        footer={<>
          <button type="button" className="btn-ghost" onClick={() => setMoving(null)}>{t('cancel')}</button>
          <button type="button" className="btn-primary" onClick={() => void submitMove()}>{t('moveHere')}</button>
        </>}
      >
        {moving && moveTree && (
          <div className="field">
            <span>{t('targetFolder')}</span>
            <div className="kb-dir-picker">
              <button
                type="button"
                className={`kb-dir-option${moving.target === '' ? ' active' : ''}`}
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
                  onSelect={(id: string) => setMoving({ id: moving.id, target: id })}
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
        onClose={() => { if (!renamingBusy) setRenaming(null) }}
        closable={!renamingBusy}
        width={420}
        footer={<>
          <button type="button" className="btn-ghost" onClick={() => setRenaming(null)} disabled={renamingBusy}>{t('cancel')}</button>
          <button type="button" className="btn-primary" onClick={() => void submitRename()} disabled={renamingBusy || !renaming?.name.trim()}>{t('save')}</button>
        </>}
      >
        <label className="field">
          <span>{t('folderName')}</span>
          <input
            autoFocus
            value={renaming?.name ?? ''}
            onChange={(event) => setRenaming((prev) => (prev ? { ...prev, name: event.target.value } : prev))}
            onKeyDown={(event) => { if (event.key === 'Enter') void submitRename() }}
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
        busy={creating}
        folderTree={tree}
        onClose={onCreateClose}
        onNameChange={onCreateName}
        onDirChange={onCreateDir}
        onCreate={onCreate}
      />
    </nav>
  )
}

export { buildTree }
