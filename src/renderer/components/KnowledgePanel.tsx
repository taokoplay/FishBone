import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Project, VaultDocEntry, VaultDocument } from '../../shared/models'
import { Modal } from './Modal'
import { Splitter } from './Splitter'
import { renderMarkdown } from './markdown'

interface Props {
  project: Project
  /** 绑定/解绑后同步项目数据到上层 */
  onProjectPatch: (patch: { vaultRoot?: string; directory?: string }) => void
  /** 项目还没有文件夹时，引导用户先设置 */
  onSetupFolder?: (project: Project) => void
  /** 由全局搜索指定要打开的文档路径 */
  focusPath?: string | null
  /** 消费掉 focusPath 后通知上层清空 */
  onFocusConsumed?: () => void
}

interface TreeDir {
  name: string
  path: string
  dirs: TreeDir[]
  files: VaultDocEntry[]
}

/** 把扁平文档列表构建成目录树 */
function buildTree(entries: VaultDocEntry[], folders: string[] = []): TreeDir {
  const root: TreeDir = { name: '', path: '', dirs: [], files: [] }
  const dirMap = new Map<string, TreeDir>([['', root]])

  const ensureDir = (dirPath: string): TreeDir => {
    const cached = dirMap.get(dirPath)
    if (cached) return cached
    const parentPath = dirPath.includes('/') ? dirPath.slice(0, dirPath.lastIndexOf('/')) : ''
    const parent = ensureDir(parentPath)
    const node: TreeDir = { name: dirPath.split('/').pop() ?? dirPath, path: dirPath, dirs: [], files: [] }
    parent.dirs.push(node)
    dirMap.set(dirPath, node)
    return node
  }

  for (const folder of folders) ensureDir(folder)
  for (const entry of entries) ensureDir(entry.dir).files.push(entry)
  return root
}

const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('zh-CN') : '—')

const formatSize = (bytes?: number): string => {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

const vaultGlyph = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <path d="M12 3.2 19.5 7v10L12 20.8 4.5 17V7z" />
    <path d="M12 3.2 12 12m0 0 7.5-5M12 12 4.5 7" />
  </svg>
)

const docSmall = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" />
  </svg>
)

const folderSmall = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5V18a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z" />
  </svg>
)

const imageGlyph = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <rect x="3" y="4.5" width="18" height="15" rx="2.5" /><circle cx="8.5" cy="9.5" r="1.4" /><path d="m4 17 5-5 4 4 3-3 4 4" />
  </svg>
)

const videoGlyph = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <rect x="3" y="5.5" width="13" height="13" rx="2.5" /><path d="m16 10 5-3v10l-5-3z" />
  </svg>
)

const fileGlyph = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" />
  </svg>
)

const trashGlyph = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" />
  </svg>
)

const plusGlyph = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <path d="M12 5.5v13M5.5 12h13" />
  </svg>
)

const folderGlyph = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5V18a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z" />
  </svg>
)

const chevronGlyph = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="m8 9 4-4 4 4M8 15l4 4 4-4" />
  </svg>
)

export function KnowledgePanel({ project, onProjectPatch, onSetupFolder, focusPath, onFocusConsumed }: Props) {
  const api = window.desktopApi
  const [entries, setEntries] = useState<VaultDocEntry[]>([])
  const [folders, setFolders] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [activePath, setActivePath] = useState<string | null>(null)
  const [doc, setDoc] = useState<VaultDocument | null>(null)
  const [docLoading, setDocLoading] = useState(false)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [creating, setCreating] = useState(false)
  const [creatingKind, setCreatingKind] = useState<'doc' | 'folder'>('doc')
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [installTip, setInstallTip] = useState(false)
  const [mode, setMode] = useState<'preview' | 'edit'>('preview')
  const [draft, setDraft] = useState('')
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const draftRef = useRef('')
  const historyRef = useRef<string[]>([])
  const docPathRef = useRef<string | null>(null)
  draftRef.current = draft
  const [dropActive, setDropActive] = useState(false)
  const [lightbox, setLightbox] = useState<{ path: string; kind: 'image' | 'video' } | null>(null)
  const [mediaMenu, setMediaMenu] = useState<{ path: string; x: number; y: number; arming?: boolean } | null>(null)
  const [nodeMenu, setNodeMenu] = useState<{ path: string; kind: 'file' | 'dir'; x: number; y: number; arming: boolean } | null>(null)
  const editorRef = useRef<HTMLTextAreaElement | null>(null)
  const [newDoc, setNewDoc] = useState({ name: '', dir: '' })
  const [busy, setBusy] = useState(false)
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [knownVaults, setKnownVaults] = useState<Array<{ name: string; path: string }>>([])
  const [sideWidth, setSideWidth] = useState(() => {
    const saved = Number(localStorage.getItem('fb.kbSideWidth'))
    return Number.isFinite(saved) && saved >= 200 && saved <= 480 ? saved : 264
  })

  const vaultRoot = project.vaultRoot
  const pendingFocusRef = useRef<string | null>(null)

  /* 全局搜索指定要打开的文档 */
  useEffect(() => {
    if (!focusPath) return
    pendingFocusRef.current = focusPath
    setActivePath(focusPath)
    onFocusConsumed?.()
  }, [focusPath, onFocusConsumed])

  /* 所有浮层统一行为：点击外部收起、Esc 关闭 */
  useEffect(() => {
    const anyOpen = addMenuOpen || moreOpen || switcherOpen || !!mediaMenu || !!nodeMenu || !!lightbox
    if (!anyOpen) return

    const closeAll = () => {
      setAddMenuOpen(false)
      setMoreOpen(false)
      setSwitcherOpen(false)
      setMediaMenu(null)
      setNodeMenu(null)
      setLightbox(null)
    }

    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') closeAll() }
    const onDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('.kb-add-menu') || target?.closest('.kb-add-wrap')) { /* keep */ } else setAddMenuOpen(false)
      if (target?.closest('.kb-more-menu') || target?.closest('.kb-more-wrap')) { /* keep */ } else setMoreOpen(false)
      if (target?.closest('.kb-vault-menu') || target?.closest('.kb-vault-switch')) { /* keep */ } else setSwitcherOpen(false)
      if (target?.closest('.kb-media-menu')) { /* keep */ } else setMediaMenu(null)
      if (target?.closest('.kb-node-menu')) { /* keep */ } else setNodeMenu(null)
      if (target?.closest('.kb-lightbox')) { /* keep */ } else setLightbox(null)
    }

    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onDown)
    }
  }, [addMenuOpen, moreOpen, switcherOpen, mediaMenu, nodeMenu, lightbox])

  const load = useCallback(() => {
    if (!api || !vaultRoot) { setEntries([]); return }
    setLoading(true)
    setError('')
    Promise.all([
      api.vault.listDocs(project.id),
      api.vault.listFolders(project.id).catch(() => [] as string[]),
    ])
      .then(([list, dirs]) => {
        setFolders(dirs)
        const wanted = pendingFocusRef.current
        pendingFocusRef.current = null
        setEntries(list)
        setActivePath((current) => {
          const target = wanted ?? current
          return target && list.some((e) => e.path === target) ? target : (list[0]?.path ?? null)
        })
      })
      .catch((err: Error) => { setEntries([]); setError(err.message || '读取 Vault 失败') })
      .finally(() => setLoading(false))
  }, [api, project.id, vaultRoot])

  useEffect(() => { load() }, [load])

  /* 切换文档时初始化草稿与撤销栈 */
  useEffect(() => {
    if (!doc) return
    if (docPathRef.current === doc.path) return
    docPathRef.current = doc.path
    setDraft(doc.content)
    historyRef.current = []
    setSaveState('idle')
  }, [doc])

  const dirty = Boolean(doc) && draft !== doc?.content

  /* 文档内相对路径 → 自定义协议 URL */
  const mediaUrl = useCallback((relativePath: string) => {
    const clean = relativePath.replace(/^\.\//, '')
    const root = (vaultRoot ?? '').replace(/\/+$/, '')
    if (!root) return relativePath
    return `fishbone-media://file?path=${encodeURIComponent(`${root}/${clean}`)}`
  }, [vaultRoot])

  /* 选中文档后按需读取正文 */
  useEffect(() => {
    if (!api || !activePath) { setDoc(null); return }
    let cancelled = false
    setDocLoading(true)
    api.vault.read(project.id, activePath)
      .then((content) => { if (!cancelled) setDoc(content) })
      .catch((err: Error) => { if (!cancelled) { setDoc(null); setError(err.message) } })
      .finally(() => { if (!cancelled) setDocLoading(false) })
    return () => { cancelled = true }
  }, [api, project.id, activePath])

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return entries
    return entries.filter((entry) => entry.path.toLowerCase().includes(keyword))
  }, [entries, query])

  const tree = useMemo(() => buildTree(filtered, query.trim() ? [] : folders), [filtered, folders, query])
  /* 新建时选目录用的完整目录树（不受搜索影响） */
  const folderTree = useMemo(() => buildTree(entries, folders), [entries, folders])

  /* 所有目录路径（用于全部展开/收起） */
  const allDirPaths = useMemo(() => {
    const paths: string[] = []
    const walk = (node: TreeDir): void => {
      for (const dir of node.dirs) { paths.push(dir.path); walk(dir) }
    }
    walk(tree)
    return paths
  }, [tree])

  const allCollapsed = allDirPaths.length > 0 && allDirPaths.every((p) => collapsed.has(p))

  function toggleAllFolders() {
    setCollapsed(allCollapsed ? new Set() : new Set(allDirPaths))
  }

  function loadKnownVaults() {
    if (!api) return
    api.vault.listKnown(project.id)
      .then((list) => setKnownVaults(list))
      .catch(() => setKnownVaults([]))
  }

  function switchVault(target: string) {
    if (!api) return
    setSwitcherOpen(false)
    if (target === project.vaultRoot) return
    setBusy(true)
    api.vault.bind(project.id, target)
      .then(() => { onProjectPatch({ vaultRoot: target }); setError('') })
      .catch((err: Error) => setError(err.message || '切换失败'))
      .finally(() => setBusy(false))
  }

  /* 立即写入磁盘 */
  function flushSave(targetPath?: string) {
    const current = doc
    if (!api || !current) return
    const pathToSave = targetPath ?? current.path
    const content = draftRef.current
    if (content === current.content) return
    setSaveState('saving')
    api.vault.writeDoc(project.id, pathToSave, content)
      .then((entry) => {
        setDoc((prev) => (prev && prev.path === pathToSave ? { ...prev, content, updatedAt: entry.updatedAt, size: entry.size } : prev))
        setSaveState('saved')
      })
      .catch((err: Error) => { setError(err.message || '保存失败'); setSaveState('idle') })
  }

  /* 编辑时防抖自动保存 */
  useEffect(() => {
    if (mode !== 'edit' || !doc || !api) return
    if (draft === doc.content) return
    setSaveState('saving')
    const timer = window.setTimeout(() => {
      api.vault.writeDoc(project.id, doc.path, draft)
        .then((entry) => {
          setDoc((prev) => (prev && prev.path === doc.path ? { ...prev, content: draft, updatedAt: entry.updatedAt, size: entry.size } : prev))
          setSaveState('saved')
        })
        .catch((err: Error) => { setError(err.message || '保存失败'); setSaveState('idle') })
    }, 600)
    return () => window.clearTimeout(timer)
  }, [draft, mode, doc, api, project.id])

  /* 离开编辑态时保存未写入的改动 */
  function exitEditMode() {
    flushSave()
    setMode('preview')
  }

  /** 把拖入/粘贴的文件导入 Vault 并在光标处插入 Markdown */
  async function insertFiles(files: File[]) {
    if (!api || !doc || files.length === 0) return
    const accepted = files.filter((file) => /^(image|video)\//.test(file.type) || /\.(png|jpe?g|gif|webp|svg|avif|heic|heif|mp4|m4v|mov|webm|mkv)$/i.test(file.name))
    if (accepted.length === 0) { setError('只支持图片或视频文件'); return }

    let snippet = ''
    for (const file of accepted) {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
        reader.onerror = () => reject(new Error('读取文件失败'))
        reader.readAsDataURL(file)
      }).catch(() => '')
      if (!base64) continue
      try {
        const asset = await api.vault.importAsset(project.id, { fileName: file.name, dataBase64: base64 })
        snippet += `${snippet ? '\n' : ''}![${file.name.replace(/\.[^.]+$/, '')}](${asset.path})`
      } catch (err) {
        setError((err as Error).message || '插入失败')
      }
    }
    if (!snippet) return

    const text = draft || doc.content
    const editor = editorRef.current
    if (mode === 'edit' && editor) {
      const start = editor.selectionStart ?? text.length
      const end = editor.selectionEnd ?? text.length
      const next = `${text.slice(0, start)}${text.slice(start, start) === '\n' ? '' : '\n'}${snippet}\n${text.slice(end)}`
      historyRef.current.push(text)
      setDraft(next)
      requestAnimationFrame(() => {
        const pos = start + snippet.length + 2
        editor.focus()
        editor.setSelectionRange(pos, pos)
      })
    } else {
      // 预览模式：追加到文末并切到编辑态，方便继续调整
      historyRef.current.push(text)
      setDraft(`${text.replace(/\s*$/, '')}\n\n${snippet}\n`)
      setMode('edit')
    }
    load()
  }

  /** 按文件类型打开：md 预览、图片/视频放大、其他用系统应用 */
  function openFileEntry(entry: VaultDocEntry) {
    const kind = entry.kind ?? 'doc'
    if (kind === 'doc') { setActivePath(entry.path); return }
    if (kind === 'image' || kind === 'video') {
      setLightbox({ path: entry.path, kind })
      return
    }
    const abs = `${(vaultRoot ?? '').replace(/\/+$/, '')}/${entry.path}`
    api?.fs.openPath(abs).catch(() => undefined)
  }

  function trashNode(target: string, kind: 'file' | 'dir') {
    if (!api) return
    setNodeMenu(null)
    api.vault.trash(project.id, target)
      .then(() => {
        if (kind === 'file' && activePath === target) {
          setActivePath(null)
          setDoc(null)
        }
        load()
      })
      .catch((err: Error) => setError(err.message || '删除失败'))
  }

  function doBind(root: string) {
    if (!api) return
    setBusy(true)
    api.vault.bind(project.id, root)
      .then(() => { onProjectPatch({ vaultRoot: root }); setError('') })
      .catch((err: Error) => setError(err.message || '绑定失败'))
      .finally(() => setBusy(false))
  }

  /** 选择已有的 Vault 目录；若不是 Obsidian 库则询问是否初始化 */
  function pickVault() {
    if (!api) return
    api.dialog.pickDirectory().then((root) => {
      if (!root) return
      setBusy(true)
      api.vault.inspect(root).then((info) => {
        setBusy(false)
        if (info.hasConfig) { doBind(root); return }
        const tip = info.mdCount > 0
          ? `「${info.name}」里已有 ${info.mdCount} 篇 Markdown，但还不是 Obsidian 库。\n\n是否初始化（写入 .obsidian 配置）后绑定？`
          : `「${info.name}」还不是 Obsidian 库。\n\n是否初始化后绑定？`
        if (!window.confirm(tip)) return
        setBusy(true)
        api.vault.initConfig(root)
          .then(() => doBind(root))
          .catch((err: Error) => { setBusy(false); setError(err.message || '初始化失败') })
      }).catch((err: Error) => { setBusy(false); setError(err.message || '目录不可用') })
    })
  }

  /** 在当前项目目录下自动生成一个 Vault */
  function createVaultInProject() {
    if (!api) return
    setBusy(true)
    api.vault.createInProject(project.id)
      .then((binding) => { onProjectPatch({ vaultRoot: binding.rootPath }); setError('') })
      .catch((err: Error) => setError(err.message || '创建失败'))
      .finally(() => setBusy(false))
  }

  function createEntry() {
    const name = newDoc.name.trim()
    if (!api || !name) return
    const target = newDoc.dir ? `${newDoc.dir}/${name}` : name
    setBusy(true)
    const action = creatingKind === 'folder'
      ? api.vault.createFolder(project.id, target).then(() => { load() })
      : api.vault.createDoc(project.id, target).then((entry) => { load(); setActivePath(entry.path) })
    action
      .then(() => { setCreating(false); setNewDoc({ name: '', dir: '' }) })
      .catch((err: Error) => setError(err.message || '新建失败'))
      .finally(() => setBusy(false))
  }

  /* ── 未绑定：两个并排入口 ── */
  if (!vaultRoot) {
    return (
      <div className="kb-onboard">
        <div className="kb-onboard-inner">
          <h4 className="kb-onboard-title">连接知识库</h4>
          <p className="kb-onboard-sub">FishBone 直接读取磁盘上的 Markdown，不复制、不上传。</p>

          <div className="kb-choices">
            <section className="kb-choice">
              <span className="kb-choice-icon">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5V18a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z" />
                </svg>
              </span>
              <h5>选择已有 Vault 目录</h5>
              <p>已经用 Obsidian 写好的库，绑定后立刻可浏览、搜索与预览。</p>
              <button className="btn-primary kb-choice-btn" onClick={pickVault} disabled={busy}>
                {busy ? '处理中…' : '选择目录'}
              </button>
            </section>

            <section className="kb-choice">
              <span className="kb-choice-icon">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5V18a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z" />
                  <path d="M12 11.5v5M9.5 14h5" />
                </svg>
              </span>
              <h5>新建 Vault</h5>
              <p>在当前项目目录下自动建好知识库文件夹与初始文档，随点随用。</p>
              <button
                className="kb-choice-btn outline"
                onClick={createVaultInProject}
                disabled={busy || !project.directory}
                title={project.directory ? `将创建 ${project.directory}/知识库` : '请先为项目设置文件夹'}
              >
                {busy ? '创建中…' : '新建 Vault'}
              </button>
            </section>
          </div>

          {project.directory ? (
            <p className="kb-onboard-note">
              新建位置：<code>{project.directory}/知识库</code>　（含欢迎文档、项目总览与 Obsidian 配置）
            </p>
          ) : (
            <p className="kb-onboard-note warn">
              当前项目还没有文件夹，暂时无法新建 Vault。
              {onSetupFolder && (
                <button className="kb-inline-link" onClick={() => onSetupFolder(project)}>先设置项目文件夹</button>
              )}
            </p>
          )}

          {error && <p className="form-error">{error}</p>}
        </div>
      </div>
    )
  }

  /* ── 已绑定：左右两栏 ── */
  return (
    <div className="kb" style={{ gridTemplateColumns: `${sideWidth}px minmax(0, 1fr)` }}>
      <Splitter
        width={sideWidth}
        min={200}
        max={480}
        onChange={setSideWidth}
        onCommit={(w) => localStorage.setItem('fb.kbSideWidth', String(w))}
        left={sideWidth - 4}
        className="splitter-kb"
      />
      <aside className="kb-side">
        <div className="kb-side-top">
          <div className="kb-side-actions">
          <div className="kb-add-wrap">
            <button className="kb-icon-btn" title="添加" onClick={() => setAddMenuOpen((v) => !v)}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M12 5.5v13M5.5 12h13" />
              </svg>
            </button>
            {addMenuOpen && (
              <div className="menu kb-add-menu">
                <button className="menu-item" onClick={() => { setAddMenuOpen(false); setCreatingKind('doc'); setCreating(true) }}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" /></svg>
                  <span>新建 Markdown</span>
                </button>
                <button className="menu-item" onClick={() => { setAddMenuOpen(false); setCreatingKind('folder'); setCreating(true) }}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5V18a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z" /></svg>
                  <span>新建文件夹</span>
                </button>
              </div>
            )}
          </div>
          <button className="kb-icon-btn" title={allCollapsed ? '全部展开' : '全部收起'} onClick={toggleAllFolders}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              {allCollapsed ? <path d="m7 10 5 5 5-5" /> : <path d="m7 14 5-5 5 5" />}
            </svg>
          </button>
          <button className="kb-icon-btn" title="刷新" onClick={load}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 5v6h-6" />
            </svg>
          </button>
          </div>
          <div className="kb-more-wrap">
            <button className="kb-icon-btn" title="更多" onClick={() => setMoreOpen((v) => !v)}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" />
              </svg>
            </button>
            {moreOpen && (
              <div className="menu kb-more-menu">
                <button
                  className="menu-item"
                  onClick={() => {
                    setMoreOpen(false)
                    api?.vault.openInObsidian(project.id, activePath ?? undefined)
                      .then((res) => {
                        if (res?.needsInstall) { setInstallTip(true); return }
                        if (res?.needsRestart) {
                          window.alert(`已把「${vaultRoot.split('/').pop()}」注册到 Obsidian。\n\n请重启一次 Obsidian，之后就能直接打开文档了。`)
                        }
                      })
                      .catch((e: Error) => setError(e.message))
                  }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="M12 3.2 19.5 7v10L12 20.8 4.5 17V7z" /><path d="M12 3.2V12m0 0 7.5-5M12 12 4.5 7" /></svg>
                  <span>在 Obsidian 打开</span>
                </button>
                <button
                  className="menu-item"
                  onClick={() => { setMoreOpen(false); api?.vault.reveal(project.id, activePath ?? undefined).catch(() => undefined) }}
                >
                  {folderGlyph}
                  <span>在访达显示</span>
                </button>
                <div className="menu-sep" />
                <button
                  className="menu-item"
                  onClick={() => { setMoreOpen(false); if (doc) navigator.clipboard?.writeText(doc.path).catch(() => undefined) }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h8" /></svg>
                  <span>复制文档路径</span>
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="kb-meta-line" title={vaultRoot}>
          <span className="kb-vault-name">{vaultRoot.split('/').pop()}</span>
          <span>
            {entries.filter((entry) => (entry.kind ?? 'doc') === 'doc').length} 篇
            {entries.some((entry) => (entry.kind ?? 'doc') !== 'doc')
              ? ` · ${entries.filter((entry) => (entry.kind ?? 'doc') !== 'doc').length} 个文件`
              : ''}
          </span>
        </div>

        <div className="kb-tree">
          {loading && <p className="kb-hint">加载中…</p>}
          {!loading && entries.length === 0 && <p className="kb-hint">这个 Vault 里还没有 Markdown 文档</p>}
          {!loading && entries.length > 0 && filtered.length === 0 && <p className="kb-hint">没有匹配「{query}」的文档</p>}
          <TreeView
            node={tree}
            depth={0}
            activePath={activePath}
            collapsed={collapsed}
            forceOpen={query.trim().length > 0}
            onToggle={(path) => setCollapsed((current) => {
              const next = new Set(current)
              if (next.has(path)) next.delete(path); else next.add(path)
              return next
            })}
            onPick={setActivePath}
            onPickFile={openFileEntry}
            onContextMenu={(path, kind, event) => {
              event.preventDefault()
              setMediaMenu(null)
              setNodeMenu({
                path,
                kind,
                arming: false,
                x: Math.min(event.clientX, window.innerWidth - 220),
                y: Math.min(event.clientY, window.innerHeight - 190),
              })
            }}
          />
        </div>

        <div className="kb-vault-bar">
          {switcherOpen && (
            <div className="menu kb-vault-menu">
              {knownVaults.map((vault) => (
                <button
                  key={vault.path}
                  className="menu-item"
                  title={vault.path}
                  onClick={() => switchVault(vault.path)}
                >
                  {vaultGlyph}
                  <span className="kb-vault-item-name">{vault.name}</span>
                  {vault.path === project.vaultRoot && <span className="kb-vault-check">✓</span>}
                </button>
              ))}
              {knownVaults.length > 0 && <div className="menu-sep" />}
              <button className="menu-item" onClick={() => { setSwitcherOpen(false); createVaultInProject() }}>
                {plusGlyph}
                <span className="kb-vault-item-name">创建新 Vault</span>
              </button>
              <button className="menu-item" onClick={() => { setSwitcherOpen(false); pickVault() }}>
                {folderGlyph}
                <span className="kb-vault-item-name">打开本地仓库</span>
              </button>
            </div>
          )}
          <button
            className="kb-vault-switch"
            onClick={() => {
              const next = !switcherOpen
              setSwitcherOpen(next)
              if (next) loadKnownVaults()
            }}
          >
            <span className="kb-vault-switch-glyph">{chevronGlyph}</span>
            <span className="kb-vault-switch-name">{vaultRoot.split('/').pop()}</span>
          </button>
        </div>
      </aside>

      <section className="kb-main">
        {doc ? (
          <>
            <header className="kb-doc-head">
              <div>
                <h3>{doc.title}</h3>
                <p className="kb-doc-path">
                  {doc.path} · {formatSize(doc.size)} · 更新于 {day(doc.updatedAt)}{dirty ? ' · 未保存' : ''}
                </p>
              </div>
              <div className="kb-doc-actions">
                {mode === 'edit' ? (
                  <>
                    <span className="kb-save-state">
                      {saveState === 'saving' ? '保存中…' : dirty ? '未保存' : saveState === 'saved' ? '已保存' : ''}
                    </span>
                    <button className="btn-primary" onClick={exitEditMode}>预览</button>
                  </>
                ) : (
                  <button
                    className="btn-ghost"
                    onClick={() => {
                      setDraft(doc.content)
                      setMode('edit')
                      // 进入编辑态时把光标放到文末，避免拖入内容插到开头
                      requestAnimationFrame(() => {
                        const el = editorRef.current
                        if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length) }
                      })
                    }}
                  >编辑</button>
                )}
              </div>
            </header>

            {mode === 'edit' ? (
              <div
                className={`kb-editor${dropActive ? ' drop-active' : ''}`}
                onDragOver={(event) => {
                  if ([...event.dataTransfer.items].some((item) => item.kind === 'file')) {
                    event.preventDefault()
                    setDropActive(true)
                  }
                }}
                onDragLeave={() => setDropActive(false)}
                onDrop={(event) => {
                  event.preventDefault()
                  setDropActive(false)
                  void insertFiles([...event.dataTransfer.files])
                }}
              >
                <textarea
                  ref={editorRef}
                  className="kb-editor-input"
                  value={draft}
                  spellCheck={false}
                  onChange={(event) => {
                    historyRef.current.push(draft)
                    if (historyRef.current.length > 100) historyRef.current.shift()
                    setDraft(event.target.value)
                  }}
                  onKeyDown={(event) => {
                    const meta = event.metaKey || event.ctrlKey
                    if (meta && event.key.toLowerCase() === 's') {
                      event.preventDefault()
                      flushSave()
                      return
                    }
                    if (meta && event.key.toLowerCase() === 'z' && !event.shiftKey) {
                      event.preventDefault()
                      const previous = historyRef.current.pop()
                      if (previous !== undefined) setDraft(previous)
                    }
                  }}
                />
                {dropActive && <div className="kb-drop-hint">松开以插入图片 / 视频</div>}
              </div>
            ) : (
              <article
                className={`md-body${dropActive ? ' drop-active' : ''}`}
                onDragOver={(event) => {
                  if ([...event.dataTransfer.items].some((item) => item.kind === 'file')) {
                    event.preventDefault()
                    setDropActive(true)
                  }
                }}
                onDragLeave={() => setDropActive(false)}
                onDrop={(event) => {
                  event.preventDefault()
                  setDropActive(false)
                  void insertFiles([...event.dataTransfer.files])
                }}
              >
                {docLoading ? <p className="kb-hint">读取中…</p> : renderMarkdown(doc.content, {
                  resolveMedia: mediaUrl,
                  onMediaClick: (path, kind) => setLightbox({ path, kind }),
                  onMediaContextMenu: (path, _kind, event) => {
                    event.preventDefault()
                    const width = 200
                    const height = 150
                    setMediaMenu({
                      path,
                      x: Math.min(event.clientX, window.innerWidth - width - 12),
                      y: Math.min(event.clientY, window.innerHeight - height - 12),
                    })
                  },
                })}
                {dropActive && <div className="kb-drop-hint">松开以插入图片 / 视频</div>}
              </article>
            )}
          </>
        ) : (
          <div className="kb-empty">
            <p>{docLoading ? '读取中…' : '选择左侧文档开始阅读'}</p>
            <span>文档只读展示，编辑请回到 Obsidian</span>
          </div>
        )}
        {error && <p className="form-error kb-error">{error}</p>}
      </section>

      {lightbox && (
        <div className="kb-lightbox" onMouseDown={() => setLightbox(null)}>
          {lightbox.kind === 'video' ? (
            <video
              className="kb-lightbox-media"
              src={mediaUrl(lightbox.path)}
              controls
              autoPlay
              onMouseDown={(event) => event.stopPropagation()}
            />
          ) : (
            <img
              className="kb-lightbox-media"
              src={mediaUrl(lightbox.path)}
              alt={lightbox.path}
              onMouseDown={(event) => event.stopPropagation()}
            />
          )}
          <div className="kb-lightbox-bar">
            <span className="kb-lightbox-path">{lightbox.path}</span>
            <button
              className="kb-lightbox-btn"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={() => api?.vault.reveal(project.id, lightbox.path).catch(() => undefined)}
            >打开文件位置</button>
          </div>
        </div>
      )}

      {nodeMenu && (
        <div
          className="menu kb-node-menu"
          style={{ left: nodeMenu.x, top: nodeMenu.y }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          {nodeMenu.kind === 'dir' && (
            <>
              <button
                className="menu-item"
                onClick={() => {
                  setNewDoc({ name: '', dir: nodeMenu.path })
                  setNodeMenu(null)
                  setCreatingKind('doc')
                  setCreating(true)
                }}
              >
                {docSmall}
                <span>添加 Markdown</span>
              </button>
              <button
                className="menu-item"
                onClick={() => {
                  setNewDoc({ name: '', dir: nodeMenu.path })
                  setNodeMenu(null)
                  setCreatingKind('folder')
                  setCreating(true)
                }}
              >
                {folderSmall}
                <span>添加文件夹</span>
              </button>
              <div className="menu-sep" />
            </>
          )}
          <button
            className="menu-item"
            onClick={() => {
              const target = nodeMenu.path
              setNodeMenu(null)
              api?.vault.reveal(project.id, target).catch(() => undefined)
            }}
          >
            {folderGlyph}
            <span>{nodeMenu.kind === 'dir' ? '打开文件夹位置' : '打开文件位置'}</span>
          </button>
          {nodeMenu.kind === 'file' && !/\.md$/i.test(nodeMenu.path) && (
            <button
              className="menu-item"
              onClick={() => {
                const target = nodeMenu.path
                setNodeMenu(null)
                const abs = `${(vaultRoot ?? '').replace(/\/+$/, '')}/${target}`
                api?.fs.openPath(abs).catch(() => undefined)
              }}
            >
              {fileGlyph}
              <span>用默认应用打开</span>
            </button>
          )}
          {nodeMenu.kind === 'file' && /\.md$/i.test(nodeMenu.path) && (
            <button
              className="menu-item"
              onClick={() => {
                const target = nodeMenu.path
                setNodeMenu(null)
                api?.vault.openInObsidian(project.id, target)
                  .then((res) => {
                    if (res?.needsInstall) { setInstallTip(true); return }
                    if (res?.needsRestart) {
                      window.alert(`已把「${vaultRoot.split('/').pop()}」注册到 Obsidian。\n\n请重启一次 Obsidian，之后就能直接打开文档了。`)
                    }
                  })
                  .catch((err: Error) => setError(err.message))
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="M12 3.2 19.5 7v10L12 20.8 4.5 17V7z" /><path d="M12 3.2V12m0 0 7.5-5M12 12 4.5 7" /></svg>
              <span>在 Obsidian 打开</span>
            </button>
          )}
          <button
            className="menu-item"
            onClick={() => { const target = nodeMenu.path; setNodeMenu(null); navigator.clipboard?.writeText(target).catch(() => undefined) }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h8" /></svg>
            <span>复制{nodeMenu.kind === 'dir' ? '文件夹' : /\.md$/i.test(nodeMenu.path) ? '文件' : '文件'}路径</span>
          </button>
          <div className="menu-sep" />
          <button
            className={`menu-item danger${nodeMenu.arming ? ' arming' : ''}`}
            onClick={() => {
              if (!nodeMenu.arming) {
                setNodeMenu({ ...nodeMenu, arming: true })
                return
              }
              trashNode(nodeMenu.path, nodeMenu.kind)
            }}
          >
            {trashGlyph}
            <span>
              {nodeMenu.arming
                ? '确认删除'
                : nodeMenu.kind === 'dir'
                  ? '删除文件夹'
                  : /\.md$/i.test(nodeMenu.path) ? '删除文档' : '删除文件'}
            </span>
          </button>
        </div>
      )}

      {mediaMenu && (
        <div
          className="menu kb-media-menu"
          style={{ left: mediaMenu.x, top: mediaMenu.y }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button
            className="menu-item"
            onClick={() => { setMediaMenu(null); api?.vault.reveal(project.id, mediaMenu.path).catch(() => undefined) }}
          >
            {folderGlyph}
            <span>打开文件位置</span>
          </button>
          <button
            className="menu-item"
            onClick={() => {
              const target = mediaMenu.path
              setMediaMenu(null)
              api?.vault.openInObsidian(project.id, target)
                .then((res) => {
                  if (res?.needsInstall) { setInstallTip(true); return }
                  if (res?.needsRestart) {
                    window.alert(`已把「${vaultRoot.split('/').pop()}」注册到 Obsidian。\n\n请重启一次 Obsidian，之后就能直接打开文档了。`)
                  }
                })
                .catch((err: Error) => setError(err.message))
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="M12 3.2 19.5 7v10L12 20.8 4.5 17V7z" /><path d="M12 3.2V12m0 0 7.5-5M12 12 4.5 7" /></svg>
            <span>在 Obsidian 打开</span>
          </button>
          <div className="menu-sep" />
          <button
            className="menu-item"
            onClick={() => { const target = mediaMenu.path; setMediaMenu(null); navigator.clipboard?.writeText(target).catch(() => undefined) }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h8" /></svg>
            <span>复制相对路径</span>
          </button>
          <div className="menu-sep" />
          <button
            className={`menu-item danger${mediaMenu.arming ? ' arming' : ''}`}
            onClick={() => {
              if (!api) return
              if (!mediaMenu.arming) { setMediaMenu({ ...mediaMenu, arming: true }); return }
              const target = mediaMenu.path
              setMediaMenu(null)
              api.vault.trash(project.id, target)
                .then(() => load())
                .catch((err: Error) => setError(err.message || '删除失败'))
            }}
          >
            {trashGlyph}
            <span>{mediaMenu.arming ? '确认删除' : '删除素材'}</span>
          </button>
        </div>
      )}

      <Modal
        open={installTip}
        title="未检测到 Obsidian"
        onClose={() => setInstallTip(false)}
        footer={<>
          <button className="btn-ghost" onClick={() => setInstallTip(false)}>稍后</button>
          <button
            className="btn-primary"
            onClick={() => { api?.app.openUrl('https://obsidian.md/download').catch(() => undefined) }}
          >前往下载</button>
        </>}
      >
        <p className="modal-text">打开文档需要本机安装 Obsidian。</p>
        <p className="modal-text muted">
          FishBone 只负责读取你的 Vault，编辑与双链都在 Obsidian 里完成。
          安装后回到这里点「在 Obsidian 打开」即可，Vault 目录无需迁移。
        </p>
      </Modal>

      <Modal
        open={creating}
        title={creatingKind === 'folder' ? '新建文件夹' : '新建 Markdown'}
        onClose={() => setCreating(false)}
        width={460}
        footer={<>
          <button className="btn-ghost" onClick={() => setCreating(false)}>取消</button>
          <button className="btn-primary" onClick={createEntry} disabled={busy || !newDoc.name.trim()}>创建</button>
        </>}
      >
        <label className="field">
          <span>{creatingKind === 'folder' ? '文件夹名称' : '文档名称'}</span>
          <input
            autoFocus
            value={newDoc.name}
            placeholder={creatingKind === 'folder' ? '例如 03 记录' : '例如 需求梳理'}
            onChange={(event) => setNewDoc((current) => ({ ...current, name: event.target.value }))}
          />
        </label>
        <div className="field">
          <span>所在目录</span>
          <div className="kb-dir-picker">
            <button
              type="button"
              className={`kb-dir-option${newDoc.dir === '' ? ' active' : ''}`}
              onClick={() => setNewDoc((current) => ({ ...current, dir: '' }))}
            >
              <span className="kb-dir-option-icon">{folderSmall}</span>
              根目录
            </button>
            {folderTree.dirs.map((dir) => (
              <FolderOption
                key={dir.path}
                node={dir}
                depth={1}
                selected={newDoc.dir}
                onSelect={(path) => setNewDoc((current) => ({ ...current, dir: path }))}
              />
            ))}
          </div>
          <p className="kb-dir-picked">
            创建位置：<code>{newDoc.dir ? `${newDoc.dir}/${newDoc.name.trim() || '…'}` : (newDoc.name.trim() || '…')}</code>
          </p>
        </div>
      </Modal>
    </div>
  )
}

function FolderOption({
  node, depth, selected, onSelect,
}: {
  node: TreeDir
  depth: number
  selected: string
  onSelect: (path: string) => void
}) {
  return (
    <>
      <button
        type="button"
        className={`kb-dir-option${selected === node.path ? ' active' : ''}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => onSelect(node.path)}
      >
        <span className="kb-dir-option-icon">{folderSmall}</span>
        {node.name}
      </button>
      {node.dirs.map((child) => (
        <FolderOption key={child.path} node={child} depth={depth + 1} selected={selected} onSelect={onSelect} />
      ))}
    </>
  )
}

function TreeView({
  node, depth, activePath, collapsed, forceOpen, onToggle, onPick, onPickFile, onContextMenu,
}: {
  node: TreeDir
  depth: number
  activePath: string | null
  collapsed: Set<string>
  forceOpen: boolean
  onToggle: (path: string) => void
  onPick: (path: string) => void
  onPickFile: (file: VaultDocEntry) => void
  onContextMenu: (path: string, kind: 'file' | 'dir', event: React.MouseEvent) => void
}) {
  return (
    <>
      {node.dirs.map((dir) => {
        const isCollapsed = !forceOpen && collapsed.has(dir.path)
        return (
          <div key={dir.path} className="kb-dir-group">
            <button
              className="kb-dir"
              style={{ marginLeft: -depth * 16, paddingLeft: depth * 16 + 10, width: `calc(100% + ${depth * 16}px)` }}
              onClick={() => onToggle(dir.path)}
              onContextMenu={(event) => onContextMenu(dir.path, 'dir', event)}
            >
              <svg
                className={`kb-caret-svg${isCollapsed ? '' : ' open'}`}
                width="12" height="12" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
              >
                <path d="m9 6 6 6-6 6" />
              </svg>
              <span className="kb-node-icon folder">{folderSmall}</span>
              <span className="kb-dir-name">{dir.name}</span>
            </button>
            {!isCollapsed && (
              <div className="kb-children">
                <TreeView
                  node={dir}
                  depth={depth + 1}
                  activePath={activePath}
                  collapsed={collapsed}
                  forceOpen={forceOpen}
                  onToggle={onToggle}
                  onPick={onPick}
                  onPickFile={onPickFile}
                  onContextMenu={onContextMenu}
                />
              </div>
            )}
          </div>
        )
      })}
      {node.files.map((file) => {
        const kind = file.kind ?? 'doc'
        const icon = kind === 'image' ? imageGlyph : kind === 'video' ? videoGlyph : kind === 'other' ? fileGlyph : docSmall
        return (
          <button
            key={file.path}
            className={`kb-file kb-file-${kind}${activePath === file.path ? ' active' : ''}`}
            style={{ marginLeft: -depth * 16, paddingLeft: depth * 16 + 29, width: `calc(100% + ${depth * 16}px)` }}
            title={file.ext ? `${file.path}（${file.ext}）` : file.path}
            onClick={() => onPickFile(file)}
            onContextMenu={(event) => onContextMenu(file.path, 'file', event)}
          >
            <span className="kb-node-icon doc">{icon}</span>
            <span className="kb-file-name">{file.title}</span>
            {file.ext && kind !== 'doc' && <span className="kb-file-ext">{file.ext.replace('.', '').toUpperCase()}</span>}
          </button>
        )
      })}
    </>
  )
}
