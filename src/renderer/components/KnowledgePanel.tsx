import { Suspense, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type Ref } from 'react'
import { IconDots, IconEye, IconMaximize, IconMinimize, IconPencil, IconSearch } from '@tabler/icons-react'
import type { Project, VaultDocEntry, VaultDocument, VaultPermission } from '../../shared/models'
import type { KnowledgeSearchHit } from '../../shared/knowledge-search'
import { findOwnPermission, isSameVaultRoot, resolveVaultAccess } from '../../shared/vault-permissions'
import { Modal } from './Modal'
import { Dropdown } from './common/Dropdown'
import { alertDialog, confirmDialog } from './common/confirm'
import './knowledge/draft-guard.css'
import { inspectDraft, projectMutationIds } from './knowledge/draft-guard'
import type { ActivitySnapshot } from '../../shared/activity'
import { baseName, day, extName, formatSize } from './knowledge/format'
import { knowledgeAgentKindFor, knowledgeAgentSnippet } from '../../shared/knowledge-agent'
import { toast } from './common/Toast'
import { buildTree, type TreeDir } from './knowledge/tree'
import { buildWikiIndex, resolveWikiTarget } from './knowledge/wiki'
import { collectMarkdownHeadings } from '../../shared/markdown-outline'
import { resolveMediaCandidates } from '../../shared/media-path'
import { TEXT_PREVIEW_MAX_BYTES } from '../../shared/text-highlight'
import { vaultFileTypeForPath } from '../../shared/file-types'
import { isOpenApiSource } from '../../shared/openapi-parse'
import { TreeView, TREE_GUIDE } from './knowledge/TreeView'
import {
  vaultGlyph, docSmall, folderSmall, fileGlyph, trashGlyph, plusGlyph, folderGlyph, chevronGlyph,
  denyReadGlyph, denyWriteGlyph, resetSmall, outlineGlyph, agentGlyph,
} from './knowledge/icons'
import { KnowledgeOnboard } from './knowledge/Onboard'
import { KnowledgeOutline } from './knowledge/Outline'
import { MediaLightbox } from './knowledge/MediaLightbox'
import { pagePreviewForType } from './knowledge/page-previews'
import { FindBar } from './knowledge/FindBar'
import { clearFindHighlights, collectTextMap, paintFindHighlights, rangeFromMatch, revealFindRange } from './knowledge/find-in-document'
import { findMatchOffsets, type TextMatch } from '../../shared/text-find'
import { TextFileView } from './knowledge/TextFileView'
import { CreateEntryModal } from './knowledge/CreateEntryModal'
import { Splitter } from './Splitter'
import { renderMarkdown } from './markdown'

export interface KnowledgeFocus {
  projectId: string
  vaultRoot?: string
  path: string
  location?: Pick<KnowledgeSearchHit, 'headingId' | 'matchLine' | 'revision'>
}

type DocSelection = Pick<KnowledgeFocus, 'path' | 'location'>

interface Props {
  project: Project
  /** 绑定/解绑后同步项目数据到上层 */
  onProjectPatch: (patch: { vaultRoot?: string; directory?: string }) => void
  /** 项目还没有文件夹时，引导用户先设置 */
  onSetupFolder?: (project: Project) => void
  /** 全局搜索选择的文档，正文结果还携带定位信息 */
  focus?: KnowledgeFocus | null
  onFocusConsumed?: (focus: KnowledgeFocus) => void
  /** ⌘K 打开其他模块时，卸载编辑器前也要核对草稿。 */
  beforeSearchLeaveRef?: Ref<() => Promise<boolean>>
  /** 窗口重新获得焦点时由上层递增；用于静默同步外部（MCP）写入 */
  refreshSignal?: number
}

/**
 * 每个项目上次打开的文档：面板随模块切换卸载，选中态会丢；
 * 切到首页 / 灵感再回来时从这里读回。只在内存里，重启不保留；
 * key 带知识库根目录，换库视作另一个上下文。
 */
const lastOpenedDoc = new Map<string, string>()

export function KnowledgePanel(props: Props) {
  return <KnowledgeWorkspace key={JSON.stringify([props.project.id, props.project.vaultRoot])} {...props} />
}

function KnowledgeWorkspace({
  project, onProjectPatch, onSetupFolder, focus, onFocusConsumed, beforeSearchLeaveRef, refreshSignal,
}: Props) {
  const api = window.desktopApi
  const contextKey = JSON.stringify([project.id, project.vaultRoot])
  const [entries, setEntries] = useState<VaultDocEntry[]>([])
  /* 已绑定但磁盘目录不存在（被删 / 移走 / 外置盘未挂）：回到引导页让用户重选或新建 */
  const [vaultMissing, setVaultMissing] = useState(false)
  const [folders, setFolders] = useState<string[]>([])
  /** 知识库 MCP 访问限制记录（只存显式配置，继承在前端解析） */
  const [permissions, setPermissions] = useState<VaultPermission[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [query] = useState('')
  const [selection, setSelection] = useState<DocSelection | null>(() => {
    const remembered = lastOpenedDoc.get(contextKey)
    return remembered ? { path: remembered } : null
  })
  const activePath = selection?.path ?? null
  const setActivePath = useCallback((path: string | null) => {
    setSelection((current) => current?.path === path ? current : (path ? { path } : null))
  }, [])
  /* 选中态变化就记一笔。恢复的路径若已不在树里（文件被删），load 里的回退逻辑会换成第一篇可读文档 */
  useEffect(() => {
    if (activePath) lastOpenedDoc.set(contextKey, activePath)
    else lastOpenedDoc.delete(contextKey)
  }, [contextKey, activePath])
  const [doc, setDoc] = useState<VaultDocument | null>(null)
  const [docLoading, setDocLoading] = useState(false)
  const [openedHit, setOpenedHit] = useState<{ selection: DocSelection; doc: VaultDocument } | null>(null)
  /** 超过预览上限的纯文本文件：不读正文，引导用默认应用打开 */
  const [oversize, setOversize] = useState<{ path: string; size: number } | null>(null)
  const [copied, setCopied] = useState(false)
  /** page 类型：预览视图或源码，偏好持久化（当前只有 HTML 注册了 page 预览） */
  /* HTML 的「网页 / 源码」偏好持久化；DBML / OpenAPI 这类设计文件每次打开默认可视化视图，源码只是临时切换 */
  const [pageMode, setPageMode] = useState<'page' | 'source'>(() => (
    localStorage.getItem('fb.kbPageMode') === 'source' ? 'source' : 'page'
  ))
  /* DBML 二级视图（字段 / ER 关系图）：切换按钮在视图工具条上，DbmlPreview 只消费当前值 */
  const [designView, setDesignView] = useState<'structure' | 'er'>('structure')
  /* DBML「选择数据库」的挂载点：它渲染在标题行，状态却在 DbmlPreview 里，用 portal 抬上去 */
  const [dbmlHeaderSlot, setDbmlHeaderSlot] = useState<HTMLDivElement | null>(null)
  /* DBML「表导航」开关的挂载点：同理，按钮进标题行（全屏左侧），工具条只剩统计与视图切换 */
  const [dbmlActionSlot, setDbmlActionSlot] = useState<HTMLDivElement | null>(null)
  /* 当前选中的库：源码视图没有库的概念，要靠它把正文定位到该库所在段落 */
  const [dbmlSchema, setDbmlSchema] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [previewError, setPreviewError] = useState('')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [creating, setCreating] = useState(false)
  const [creatingKind, setCreatingKind] = useState<'doc' | 'folder'>('doc')
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [knownVaults, setKnownVaults] = useState<Array<{ name: string; path: string }>>([])
  const [installTip, setInstallTip] = useState(false)
  const [mode, setMode] = useState<'preview' | 'edit'>('preview')
  const [documentExpanded, setDocumentExpanded] = useState(false)
  const [draft, setDraft] = useState('')
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const draftRef = useRef('')
  const historyRef = useRef<string[]>([])
  const docPathRef = useRef<string | null>(null)
  /** 正文滚动容器（跳转锚点与切文档回顶用） */
  const bodyRef = useRef<HTMLElement | null>(null)
  /** 正文区（文档内查找用它限定搜索范围，不把标题栏和左侧树算进去） */
  const mainRef = useRef<HTMLElement | null>(null)
  /* 单文档查找：按钮在文档头右侧，搜索条展开在头部与正文之间 */
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findMatch, setFindMatch] = useState<{ count: number; index: number }>({ count: 0, index: 0 })
  const findInputRef = useRef<HTMLInputElement | null>(null)
  /** 预览态命中（CSS Highlight 用的 Range）与编辑态命中（textarea 偏移）分开存 */
  const findRangesRef = useRef<Range[]>([])
  const findEditHitsRef = useRef<TextMatch[]>([])
  /** 视图懒加载还没挂上时的短重试计数 */
  const findRetryRef = useRef(0)
  const [findRetryTick, setFindRetryTick] = useState(0)
  /** 文档导航：按标题生成的侧栏；开关状态持久化（点卡片收起按钮即整体隐藏） */
  const [outlineOpen, setOutlineOpen] = useState(() => localStorage.getItem('fb.kbOutlineOpen') !== '0')
  const [activeHeading, setActiveHeading] = useState<string | null>(null)
  /** 双链带 #标题 时待跳转的锚点（path 保证只作用于目标文档） */
  const anchorRef = useRef<{ path: string; anchor: string } | null>(null)
  /** 同文档内跳转时用来触发一次滚动 */
  const [navTick, setNavTick] = useState(0)
  draftRef.current = draft
  const [dropActive, setDropActive] = useState(false)
  const [lightbox, setLightbox] = useState<{ path: string; kind: 'image' | 'video' } | null>(null)
  const [mediaMenu, setMediaMenu] = useState<{ path: string; x: number; y: number; arming?: boolean } | null>(null)
  const [nodeMenu, setNodeMenu] = useState<{ path: string; kind: 'file' | 'dir'; x: number; y: number; arming: boolean } | null>(null)
  const editorRef = useRef<HTMLTextAreaElement | null>(null)
  const [newDoc, setNewDoc] = useState({ name: '', dir: '' })
  const [busy, setBusy] = useState(false)
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [sideWidth, setSideWidth] = useState(() => {
    const saved = Number(localStorage.getItem('fb.kbSideWidth'))
    return Number.isFinite(saved) && saved >= 200 && saved <= 480 ? saved : 264
  })

  const vaultRoot = project.vaultRoot
  /** 底部栏只显示 Vault 的文件夹名（项目已在顶栏，不需要重复） */
  const vaultDisplayName = vaultRoot ? baseName(vaultRoot) : '未绑定知识库'

  // Scope every asynchronous comparison to the actual editor and trusted GUI path.
  const key = JSON.stringify([project.id, vaultRoot, activePath])
  const live = useRef({ key, doc, mode, dirty: false })
  live.current = { key, doc, mode, dirty: mode === 'edit' && !!doc && draft !== doc.content }
  const [issue, setIssue] = useState<{ key: string; kind: 'changed' | 'unavailable' } | null>(null)
  const conflict = issue?.key === key ? issue : null
  const [review, setReview] = useState<{ key: string; stored: VaultDocument } | null>(null)
  const pendingSave = useRef<Promise<boolean> | null>(null)
  const mounted = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => { setIssue(null); setReview(null) }, [key])
  useImperativeHandle(beforeSearchLeaveRef, () => async () => mode !== 'edit' || flushSave())

  /* 和树里的文档切换共用草稿守卫。每次点击都是新的选择，同页命中也要重读磁盘版本。 */
  useEffect(() => {
    if (!focus) return
    if (focus.projectId !== project.id || focus.vaultRoot !== vaultRoot) {
      onFocusConsumed?.(focus)
      return
    }
    let cancelled = false
    void (async () => {
      const saved = mode !== 'edit' || await flushSave()
      if (cancelled) return
      if (saved && live.current.key === key) {
        anchorRef.current = null
        setMode('preview')
        setDocLoading(true)
        setSelection({ path: focus.path, location: focus.location })
      }
      onFocusConsumed?.(focus)
    })()
    return () => { cancelled = true }
  }, [focus, onFocusConsumed])

  const expanded = documentExpanded && !!doc
  const expandLabel = expanded ? '还原文档布局' : '放大文档'

  useEffect(() => {
    if (!doc) setDocumentExpanded(false)
  }, [doc])

  /* 放大/还原会改变表格与代码块的容器宽度：此前横向滚过的残留偏移只会被浏览器
     clamp 到新上限而不会归零，首列或代码开头会被裁出视口，切换后统一回到起点 */
  useEffect(() => {
    bodyRef.current?.querySelectorAll('.md-table-wrap, .md-code').forEach((block) => { block.scrollLeft = 0 })
  }, [expanded])

  /* 所有浮层统一行为：点击外部收起、Esc 关闭 */
  useEffect(() => {
    const anyOpen = addMenuOpen || moreOpen || switcherOpen || !!mediaMenu || !!nodeMenu || !!lightbox || findOpen
    if (!anyOpen && !expanded) return

    const closeAll = () => {
      setAddMenuOpen(false)
      setMoreOpen(false)
      setSwitcherOpen(false)
      setMediaMenu(null)
      setNodeMenu(null)
      setLightbox(null)
      setFindOpen(false)
    }

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      if (anyOpen) closeAll()
      else if (!document.querySelector('[aria-modal="true"], .gs-overlay')) setDocumentExpanded(false)
    }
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
    if (anyOpen) window.addEventListener('mousedown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onDown)
    }
  }, [addMenuOpen, moreOpen, switcherOpen, mediaMenu, nodeMenu, lightbox, findOpen, expanded])

  /** 从本机 .sqlite / OpenAPI 文件生成 .dbml / openapi.yaml 到知识库 */
  const importDesignFile = async () => {
    if (!api) return
    const result = await api.vault.importDesignFile(project.id)
    if (!result.ok) {
      if (!result.canceled) setError(result.error || '导入失败')
      return
    }
    load()
    setActivePath(result.path)
  }

  const load = useCallback(() => {
    if (!api || !vaultRoot) { setEntries([]); return }
    setLoading(true)
    setError('')
    setVaultMissing(false)
    Promise.all([
      api.vault.listDocs(project.id),
      api.vault.listFolders(project.id).catch(() => [] as string[]),
      api.vault.permissions(project.id).catch(() => ({ rootPath: null, items: [] as VaultPermission[] })),
    ])
      .then(([list, dirs, perms]) => {
        setFolders(dirs)
        setPermissions(perms.items)
        setEntries(list)
        /* 首次进入优先选 Markdown；没有文档时再选可预览的纯文本，图片/视频不自动进阅读区 */
        const firstReadable = list.find((entry) => (entry.kind ?? 'doc') === 'doc')
          ?? list.find((entry) => entry.kind === 'text')
        setSelection((current) => {
          if (current) {
            if (live.current.dirty && current.path === live.current.doc?.path) return current
            if (list.some((entry) => entry.path === current.path)) return current
            if (current.location && current.path !== live.current.doc?.path) return current
          }
          return firstReadable ? { path: firstReadable.path } : null
        })
      })
      .catch((err: Error) => {
        setEntries([])
        setVaultMissing(/Vault 目录不存在/.test(err.message))
        setError(err.message || '读取 Vault 失败')
      })
      .finally(() => setLoading(false))
  }, [api, project.id, vaultRoot])

  useEffect(() => { load() }, [load])

  /* MCP 访问限制：继承结果按当前 Vault 根解析，设置后立即更新树 */
  const accessFor = useCallback(
    (target: string) => resolveVaultAccess(permissions, vaultRoot, target),
    [permissions, vaultRoot],
  )
  const ownPermissionFor = useCallback(
    (target: string) => findOwnPermission(permissions, vaultRoot, target),
    [permissions, vaultRoot],
  )
  const applyPermission = useCallback(
    async (target: string, kind: 'file' | 'dir', patch: { denyRead?: boolean; denyWrite?: boolean }) => {
      if (!api || !vaultRoot) return
      try {
        const result = await api.vault.setPermission(project.id, target, kind, patch)
        setPermissions((current) => [
          ...current.filter((row) => !(isSameVaultRoot(row.vaultRoot, vaultRoot) && row.path.toLowerCase() === target.toLowerCase())),
          ...(result ? [result] : []),
        ])
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : '保存访问限制失败')
      }
    },
    [api, project.id, vaultRoot],
  )
  const clearPermissionFor = useCallback(async (target: string) => {
    if (!api || !vaultRoot) return
    try {
      await api.vault.clearPermission(project.id, target)
      setPermissions((current) => current.filter(
        (row) => !(isSameVaultRoot(row.vaultRoot, vaultRoot) && row.path.toLowerCase() === target.toLowerCase()),
      ))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '清除访问限制失败')
    }
  }, [api, project.id, vaultRoot])

  /* 切换文档或在预览中重读磁盘版本后同步草稿与撤销栈。 */
  useEffect(() => {
    if (!doc) return
    if (docPathRef.current === doc.path && (mode === 'edit' || draftRef.current === doc.content)) return
    docPathRef.current = doc.path
    setDraft(doc.content)
    historyRef.current = []
    setSaveState('idle')
    setCopied(false)
  }, [doc, mode])

  const activeEntry = useMemo(
    () => entries.find((entry) => entry.path === activePath) ?? null,
    [entries, activePath],
  )
  /* 文件类型统一由 shared/file-types 注册表决定，新增类型不用在这里加 if */
  const docType = doc ? vaultFileTypeForPath(doc.path) : null
  /* 纯文本 / 源码文件只读预览：不参与 Markdown 标题导航与编辑态 */
  const isTextDoc = docType?.kind === 'text'
  /* 接口文档按「文件名或正文」识别：*.openapi.yaml / openapi.json，或文件头就是 openapi:/swagger: 的普通命名 yaml；其余 yaml 仍是源码。
     正文探测要看全文（JSON 会 parse 一次），用 memo 避免滚动高亮等重渲染反复计算 */
  const isOpenApiDoc = useMemo(
    () => Boolean(docType) && (docType?.id === 'yaml' || docType?.id === 'json') && isOpenApiSource(doc?.path ?? '', doc?.content),
    [docType, doc?.path, doc?.content],
  )
  const docTypeForPreview = isOpenApiDoc && docType ? { ...docType, id: 'openapi', preview: 'page' as const, source: true } : docType
  /* page 预览组件也走注册表；没有注册的类型自动退回源码视图 */
  const pagePreview = pagePreviewForType(docTypeForPreview)
  /* 从别的文档切到 DBML / OpenAPI 时回到可视化视图；HTML 沿用上次偏好 */
  const isDesignDoc = pagePreview?.id === 'dbml' || pagePreview?.id === 'openapi'
  /* 换文档时清掉上一个文件的库选择：库名是文件内的局部概念 */
  useEffect(() => { setDbmlSchema(null) }, [doc?.path])

  useEffect(() => {
    if (isDesignDoc) setPageMode('page')
    // 只在切换文档时触发，不响应 pageMode 自身变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.path, isDesignDoc])
  const PagePreviewComponent = pagePreview?.Component ?? null
  /* DBML 与非 DBML 分开引用：DBML 视图要常驻（源码视图只隐藏），其余预览按需渲染 */
  const DbmlPagePreview = pagePreview?.id === 'dbml' ? PagePreviewComponent : null
  const OtherPagePreview = pagePreview?.id === 'dbml' ? null : PagePreviewComponent
  const pageSourceAvailable = docTypeForPreview?.source !== false
  /* 无源码的 page 类型（PDF/Office）始终显示预览，不受上次 HTML 源码偏好影响 */
  const shouldShowPage = Boolean(pagePreview) && (pageMode === 'page' || !pageSourceAvailable)
  /* 页面级「结构 / 源码」切换节点：DBML 把它放进自己的工具条，其他类型留在文档头部 */
  const pageModeSwitch = pageSourceAvailable ? (
    <div className="kb-mode-toggle" role="group" aria-label="文件视图">
      <button
        type="button"
        className={pageMode === 'page' ? 'on' : ''}
        aria-pressed={pageMode === 'page'}
        onClick={() => setPageMode('page')}
      >{pagePreview?.pageLabel ?? '预览'}</button>
      <button
        type="button"
        className={pageMode === 'source' ? 'on' : ''}
        aria-pressed={pageMode === 'source'}
        onClick={() => setPageMode('source')}
      >{pagePreview?.sourceLabel ?? '源码'}</button>
    </div>
  ) : null
  const dirty = Boolean(doc) && !isTextDoc && draft !== doc?.content
  const headings = useMemo(
    () => (doc && !docLoading && !isTextDoc ? collectMarkdownHeadings(doc.content) : []),
    [doc, docLoading, isTextDoc],
  )

  useEffect(() => {
    localStorage.setItem('fb.kbOutlineOpen', outlineOpen ? '1' : '0')
  }, [outlineOpen])

  useEffect(() => {
    if (docType?.id === 'html') localStorage.setItem('fb.kbPageMode', pageMode)
  }, [pageMode, docType?.id])

  /* 正文滚动时高亮当前标题：取最后一个已经滚到顶部的标题 */
  useEffect(() => {
    const body = bodyRef.current
    if (!body || mode !== 'preview' || !outlineOpen || headings.length === 0) {
      setActiveHeading(null)
      return
    }
    let frame = 0
    const update = () => {
      frame = 0
      const top = body.getBoundingClientRect().top
      /* 滚到底时最后一个标题无法再到达顶部，直接把最后一个标题标为当前 */
      const scrollable = body.scrollHeight > body.clientHeight + 2
      if (scrollable && body.scrollTop + body.clientHeight >= body.scrollHeight - 3) {
        setActiveHeading(headings[headings.length - 1].id)
        return
      }
      let current = headings[0].id
      for (const heading of headings) {
        const element = body.querySelector<HTMLElement>(`#${CSS.escape(heading.id)}`)
        if (!element) continue
        if (element.getBoundingClientRect().top - top <= 30) current = heading.id
        else break
      }
      setActiveHeading(current)
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }
    update()
    body.addEventListener('scroll', schedule, { passive: true })
    return () => {
      body.removeEventListener('scroll', schedule)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [headings, mode, outlineOpen, doc?.path])

  const jumpToHeading = useCallback((id: string) => {
    const body = bodyRef.current
    if (!body) return
    const target = body.querySelector<HTMLElement>(`#${CSS.escape(id)}`)
    if (!target) return
    const top = target.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - 16
    body.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
    setActiveHeading(id)
  }, [])

  /* ── 单文档查找 ── */

  /* 单文档查找的可用性：PDF / Office / 网页这类 iframe 预览没有可搜的 DOM，只能在源码视图搜 */
  const findSupported = Boolean(doc) && !(shouldShowPage && pagePreview?.needsPreviewUrl)
  /* 设计视图一次只渲染一个条目（接口 / 表），DOM 里搜不到别的条目：
     查找交给视图跨全部条目搜，命中粒度是条目 */
  const viewFindActive = findSupported && shouldShowPage && (pagePreview?.id === 'openapi' || pagePreview?.id === 'dbml')
  /* 计数后缀：接口视图按接口数，结构视图按表数 */
  const viewFindSuffix = pagePreview?.id === 'dbml' ? ' 张表' : ' 个接口'

  /* 当前视图的可搜正文根：Markdown 阅读区、源码预览、DBML 视图；隐藏的备用视图跳过 */
  const findBodyRoot = useCallback((): HTMLElement | null => {
    const main = mainRef.current
    if (!main) return null
    const candidates = main.querySelectorAll<HTMLElement>('.md-body, .kb-text-scroll, .dbml-view')
    for (const candidate of candidates) {
      const visible = typeof candidate.checkVisibility === 'function'
        ? candidate.checkVisibility()
        : candidate.getClientRects().length > 0
      if (visible) return candidate
    }
    return null
  }, [])

  /* 编辑态没有高亮能力：选中命中段落，再把焦点还给搜索框（否则连按 Enter 会丢输入焦点） */
  const selectEditorMatch = useCallback((hit: TextMatch | undefined) => {
    if (!hit) return
    const editor = editorRef.current
    if (!editor) return
    editor.focus()
    editor.setSelectionRange(hit.start, hit.end)
    findInputRef.current?.focus()
  }, [])

  const openFind = useCallback(() => {
    setFindOpen(true)
    requestAnimationFrame(() => {
      findInputRef.current?.focus()
      findInputRef.current?.select()
    })
  }, [])

  const closeFind = useCallback(() => {
    setFindOpen(false)
    clearFindHighlights()
  }, [])

  const stepFind = useCallback((delta: number) => {
    /* 接口视图的命中由视图自己管，面板只推进序号（它按新序号切接口） */
    const count = viewFindActive
      ? findMatch.count
      : mode === 'edit' ? findEditHitsRef.current.length : findRangesRef.current.length
    if (count === 0) return
    const next = ((findMatch.index + delta) % count + count) % count
    setFindMatch((current) => ({ ...current, index: next }))
    if (viewFindActive) return
    if (mode === 'edit') {
      selectEditorMatch(findEditHitsRef.current[next])
      return
    }
    paintFindHighlights(findRangesRef.current, next)
    revealFindRange(findRangesRef.current[next])
  }, [findMatch.index, findMatch.count, mode, selectEditorMatch, viewFindActive])

  /* 查询词 / 文档 / 视图切换都重算命中；空查询只清高亮不写状态 */
  useEffect(() => {
    if (!findOpen) {
      clearFindHighlights()
      findRangesRef.current = []
      findEditHitsRef.current = []
      return
    }
    const needle = findQuery.trim()
    if (!needle) {
      clearFindHighlights()
      findRangesRef.current = []
      findEditHitsRef.current = []
      setFindMatch({ count: 0, index: 0 })
      findRetryRef.current = 0
      return
    }
    /* 接口视图跨全部接口搜索：命中与高亮都由视图负责，这里不清高亮也不自己算（子组件 effect 先于父执行） */
    if (viewFindActive) {
      findRangesRef.current = []
      findEditHitsRef.current = []
      findRetryRef.current = 0
      return
    }
    if (mode === 'edit') {
      const hits = findMatchOffsets(draft, needle)
      findEditHitsRef.current = hits
      findRangesRef.current = []
      clearFindHighlights()
      setFindMatch({ count: hits.length, index: 0 })
      if (hits[0]) selectEditorMatch(hits[0])
      return
    }
    const root = findBodyRoot()
    if (!root) {
      /* 懒加载的接口 / 结构视图还没挂上：短重试几次，避免一打开就提示无匹配 */
      if (findRetryRef.current < 4) {
        findRetryRef.current += 1
        const timer = window.setTimeout(() => setFindRetryTick((tick) => tick + 1), 160)
        return () => window.clearTimeout(timer)
      }
      setFindMatch({ count: 0, index: 0 })
      return
    }
    findRetryRef.current = 0
    const map = collectTextMap(root)
    const ranges = findMatchOffsets(map.text, needle)
      .map((match) => rangeFromMatch(map, match))
      .filter((range): range is Range => Boolean(range))
    findRangesRef.current = ranges
    findEditHitsRef.current = []
    setFindMatch({ count: ranges.length, index: 0 })
    paintFindHighlights(ranges, 0)
    if (ranges[0]) revealFindRange(ranges[0])
  }, [findOpen, findQuery, findRetryTick, mode, draft, doc?.path, doc?.content, pageMode, shouldShowPage, viewFindActive, findBodyRoot, selectEditorMatch])

  /* 换文档：查找条收起、查询清空，不把上一个文件的词带过来 */
  useEffect(() => {
    setFindOpen(false)
    setFindQuery('')
    setFindMatch({ count: 0, index: 0 })
    findRetryRef.current = 0
    clearFindHighlights()
  }, [doc?.path])

  /* 单文档查找的可用性已在查找小节开头算好；这里只接接口视图回报的命中数 */
  /* 设计视图回报的命中条目数：面板只管显示与上下切换，不自己搜 DOM */
  const handleViewFindCount = useCallback((count: number) => {
    setFindMatch((current) => {
      const index = count === 0 ? 0 : Math.min(current.index, count - 1)
      return current.count === count && current.index === index ? current : { count, index }
    })
  }, [])

  /* ⌘F / Ctrl+F：打开当前文档的查找条 */
  useEffect(() => {
    if (!findSupported) return
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      if (event.key.toLowerCase() !== 'f') return
      event.preventDefault()
      openFind()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [findSupported, openFind])

  /* 外部写入同步：编辑中且有未保存修改时跳过，避免覆盖草稿 */
  const lastRefreshSignalRef = useRef(refreshSignal ?? 0)
  /* 递增时连打开中的文档一起重读：MCP 更新 .dbml / openapi 等文件后，结构视图要跟着刷新 */
  const [docReloadTick, setDocReloadTick] = useState(0)
  useEffect(() => {
    if (refreshSignal === undefined || refreshSignal === lastRefreshSignalRef.current) return
    if (mode === 'edit' && dirty) return
    lastRefreshSignalRef.current = refreshSignal
    load()
    setDocReloadTick((tick) => tick + 1)
  }, [refreshSignal, mode, dirty, load])

  /* 文档内相对路径 → Vault 相对路径：
     优先按文档所在目录解析（Obsidian 语义），再回退到 Vault 根（编辑器插入的 assets/...）。 */
  const knownMediaPaths = useMemo(() => new Set(entries.map((entry) => entry.path)), [entries])
  const resolveMediaPath = useCallback((reference: string): string | null => {
    const candidates = resolveMediaCandidates(doc?.path, reference)
    return candidates.find((candidate) => knownMediaPaths.has(candidate)) ?? candidates[0] ?? null
  }, [doc?.path, knownMediaPaths])
  /* Vault 相对路径 → 自定义协议 URL，预览组件按它取原始字节 */
  const mediaUrl = useCallback((reference: string) => {
    const root = (vaultRoot ?? '').replace(/\/+$/, '')
    if (!root) return reference
    const chosen = resolveMediaPath(reference)
    if (!chosen) return reference
    return `fishbone-media://file?path=${encodeURIComponent(`${root}/${chosen}`)}`
  }, [vaultRoot, resolveMediaPath])

  /* 按选择读取正文。目录刷新保留同一选择，不会反复读盘；docReloadTick 让外部写入后的同路径也重读。 */
  useEffect(() => {
    setOpenedHit(null)
    if (!api || !activePath) { setDoc(null); setDocLoading(false); setOversize(null); return }

    // PDF / Office 等二进制预览：不读正文，只给阅读区一个元数据壳，内容由 page 组件按 URL 取
    const activeType = activeEntry ? vaultFileTypeForPath(activeEntry.path) : null
    if (activeEntry && activeType?.preview === 'page' && activeType.source !== true) {
      setOversize(null)
      setDocLoading(false)
      setDoc({
        path: activeEntry.path,
        title: activeEntry.title,
        content: '',
        updatedAt: activeEntry.updatedAt,
        size: activeEntry.size,
      })
      return
    }

    const kind = activeEntry?.kind ?? 'doc'
    if (kind !== 'doc' && kind !== 'text') {
      setDoc(null)
      setDocLoading(false)
      setOversize(null)
      return
    }
    if (kind === 'text' && (activeEntry?.size ?? 0) > TEXT_PREVIEW_MAX_BYTES) {
      setDoc(null)
      setDocLoading(false)
      setOversize({ path: activePath, size: activeEntry?.size ?? 0 })
      return
    }
    setOversize(null)
    let cancelled = false
    setDocLoading(true)
    api.vault.read(project.id, activePath)
      .then((content) => {
        if (cancelled) return
        /* 外部重读同一文件且草稿未动过：直接采纳磁盘新内容，
         * 否则编辑态下旧草稿会被当成未保存修改，自动保存反而把 MCP 写入覆盖回去。 */
        const previous = live.current.doc
        const draftUntouched = Boolean(previous && previous.path === content.path && draftRef.current === previous.content && previous.content !== content.content)
        setDoc(content)
        if (draftUntouched && previous) {
          draftRef.current = content.content
          setDraft(content.content)
          historyRef.current = []
          setSaveState('idle')
        }
        if (selection?.location && selection.path === content.path) setOpenedHit({ selection, doc: content })
      })
      .catch((err: Error) => { if (!cancelled) { setDoc(null); setError(err.message) } })
      .finally(() => { if (!cancelled) setDocLoading(false) })
    return () => { cancelled = true }
  }, [api, project.id, selection, docReloadTick])

  /* page 预览 URL：由主进程按项目 Vault 根生成 token，不把绝对路径交给渲染层 */
  useEffect(() => {
    if (!api || !doc || !pagePreview || pagePreview.needsPreviewUrl === false || !shouldShowPage) {
      setPreviewUrl('')
      setPreviewError('')
      return
    }
    let cancelled = false
    setPreviewUrl('')
    setPreviewError('')
    /* URL 带 updatedAt 作版本：外部更新后地址变化，iframe 才会重新拉取（协议 handler 忽略 query） */
    api.vault.previewUrl(project.id, doc.path)
      .then((url) => {
        if (cancelled) return
        setPreviewUrl(doc.updatedAt ? `${url}?v=${encodeURIComponent(doc.updatedAt)}` : url)
      })
      .catch((err: Error) => { if (!cancelled) setPreviewError(err.message || '无法加载预览') })
    return () => { cancelled = true }
  }, [api, project.id, doc?.path, doc?.updatedAt, pagePreview, shouldShowPage])

  /* 切换文档：正文回到顶部；双链带 #标题 时滚到对应标题 */
  useEffect(() => {
    const body = bodyRef.current
    if (!body || docLoading || !doc) return
    /* 正文还没换成当前选中的文档时先不动，等加载完成那一次 */
    if (activePath !== doc.path) return
    body.scrollTop = 0
    const pending = anchorRef.current
    if (!pending) return
    anchorRef.current = null
    if (pending.path !== doc.path) return
    const frame = requestAnimationFrame(() => {
      const headings = Array.from(body.querySelectorAll<HTMLElement>('.md-h'))
      const hit = headings.find((node) => (node.textContent ?? '').trim() === pending.anchor)
        ?? headings.find((node) => (node.textContent ?? '').includes(pending.anchor))
      hit?.scrollIntoView({ block: 'start' })
    })
    return () => cancelAnimationFrame(frame)
  }, [activePath, doc?.path, docLoading, navTick])

  // 只定位本次点击实际读回的文档，防止同路径旧预览或编辑后的版本触发滚动。
  const location = !docLoading && openedHit?.selection === selection && openedHit?.doc === doc
    ? selection?.location : undefined
  const revisionMatches = !!doc?.revision && doc.revision === location?.revision
  const searchHeading = revisionMatches && headings.some((heading) => heading.id === location?.headingId)
    ? location?.headingId : null
  useEffect(() => {
    if (!location) return
    if (searchHeading) jumpToHeading(searchHeading)
    else if (bodyRef.current) bodyRef.current.scrollTop = 0
  }, [location, searchHeading, jumpToHeading])

  /* 纯文本只读：无论从哪条路径切进来，都退回预览态 */
  useEffect(() => {
    if (isTextDoc) setMode('preview')
  }, [isTextDoc])

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1600)
    return () => window.clearTimeout(timer)
  }, [copied])

  /* 跳转后自动展开目标文档的上级目录，保证它在左树里可见 */
  useEffect(() => {
    if (!activePath) return
    const parts = activePath.split('/')
    if (parts.length < 2) return
    const ancestors: string[] = []
    for (let depth = 1; depth < parts.length; depth += 1) ancestors.push(parts.slice(0, depth).join('/'))
    setCollapsed((previous) => {
      if (!ancestors.some((dir) => previous.has(dir))) return previous
      const next = new Set(previous)
      for (const dir of ancestors) next.delete(dir)
      return next
    })
  }, [activePath])

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return entries
    return entries.filter((entry) => entry.path.toLowerCase().includes(keyword))
  }, [entries, query])

  /* 双链索引：[[文档]] 跳转到库内文档 */
  const wikiIndex = useMemo(() => buildWikiIndex(entries), [entries])
  const resolveWikiPath = (target: string) => resolveWikiTarget(wikiIndex, target, activePath)

  /** 点击正文里的 [[双链]]：切换文档，带 #标题 时滚到该标题 */
  async function openWikiLink(target: string) {
    const [docPart, ...anchorParts] = target.split('#')
    const path = resolveWikiPath(docPart)
    if (!path) return
    if (mode === 'edit' && !(await flushSave())) return
    const anchor = anchorParts.join('#').trim()
    anchorRef.current = anchor ? { path, anchor } : null
    setMode('preview')
    if (path !== activePath) setActivePath(path)
    setNavTick((tick) => tick + 1)
  }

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

  /** 切到另一个已知 Vault：MAS 沙箱下可能没有该目录的 bookmark，先确认授权，不行就让用户重选一次 */
  async function switchVault(target: string) {
    if (!api) return
    setSwitcherOpen(false)
    if (target === project.vaultRoot) return
    if (mode === 'edit' && !(await flushSave())) return
    const accessible = await api.vault.ensureAccess(target).catch(() => false)
    if (!accessible) {
      const picked = await api.dialog.pickDirectory(target)
      if (!picked) { setError('该目录尚未授权访问，请重新选择目录'); return }
      acceptPickedDirectory(picked)
      return
    }
    setBusy(true)
    try {
      await api.vault.bind(project.id, target)
      onProjectPatch({ vaultRoot: target })
      setError('')
    } catch (err) {
      setError((err as Error).message || '切换失败')
    } finally {
      setBusy(false)
    }
  }

  /** 解绑当前项目的 Vault：只解除绑定，不动磁盘文件；解绑后这个库可以被别的项目绑定 */
  async function unbindVault() {
    if (!api || !project.vaultRoot) return
    if (mode === 'edit' && !(await flushSave())) return
    const root = project.vaultRoot
    const confirmed = await confirmDialog({
      title: '解绑知识库？',
      message: (
        <div className="kb-unbind-confirm">
          <p>项目「{project.name}」将不再读取这个知识库：</p>
          <code className="kb-unbind-path">{root.replace(/^\/Users\/[^/]+/, '~')}</code>
          <ul>
            <li>磁盘上的文件和 Obsidian 配置<strong>不会被删除</strong></li>
            <li>知识库页面会回到「连接知识库」引导，可重新绑定或新建</li>
            <li>解绑后这个目录可以被其他项目绑定</li>
          </ul>
        </div>
      ),
      confirmLabel: '解绑知识库',
      cancelLabel: '取消',
      danger: true,
    })
    if (!confirmed) return
    api.vault.unbind(project.id)
      .then(() => { onProjectPatch({ vaultRoot: '' }); setError('') })
      .catch((err: Error) => setError(err.message || '解绑失败'))
  }

  const inspectCurrent = useCallback(async () => {
    const context = live.current
    if (!api || !context.doc || !context.dirty || context.doc.path !== activePath) return
    const result = await inspectDraft(() => api.vault.read(project.id, context.doc!.path), context.doc.content)
    if (!mounted.current || live.current.key !== context.key || live.current.doc !== context.doc || !live.current.dirty) return
    if (result.kind !== 'same') setIssue({ key: context.key, kind: result.kind })
  }, [api, project.id, activePath])

  // Project-level metadata is only a wake-up. Never infer a document identity from it.
  useEffect(() => {
    const activity = api?.activity
    if (!activity || !activePath) return
    let cursor = -1
    let seen = new Set<string>()
    let timer: number | undefined
    let cancelled = false
    function accept(snapshot: ActivitySnapshot) {
      if (cancelled || snapshot.cursor <= cursor) return
      const ids = projectMutationIds(snapshot, project.id)
      const changed = ids.some(id => !seen.has(id))
      seen = new Set(ids)
      cursor = snapshot.cursor
      if (changed && timer === undefined && live.current.dirty) {
        timer = window.setTimeout(() => { timer = undefined; void inspectCurrent() }, 75)
      }
    }
    const unsubscribe = activity.onChanged(accept)
    void activity.get().then(accept).catch(() => undefined)
    return () => { cancelled = true; clearTimeout(timer); unsubscribe() }
  }, [api, key, project.id, activePath, inspectCurrent])

  async function flushSave(): Promise<boolean> {
    if (pendingSave.current) {
      const ok = await pendingSave.current
      if (!mounted.current || live.current.key !== key || !ok) return false
    }
    const current = live.current.doc
    if (!api || !current || live.current.key !== key || current.path !== activePath) return false
    const content = draftRef.current
    if (content === current.content) return true
    if (conflict) return false
    async function run() {
      if (!api || !current) return false
      setSaveState('saving')
      // Preserve an existing draft even when an event is delayed, missed or redacted.
      const disk = await inspectDraft(() => api.vault.read(project.id, current.path), current.content)
      if (!mounted.current || live.current.key !== key || live.current.doc !== current) return false
      if (disk.kind !== 'same') {
        setIssue({ key, kind: disk.kind }); setSaveState('idle'); return false
      }
      try {
        const entry = await api.vault.writeDoc(project.id, current.path, content)
        if (!mounted.current || live.current.key !== key) return false
        const updated = { ...current, content, updatedAt: entry.updatedAt, size: entry.size }
        live.current.doc = updated
        setDoc(updated); setSaveState('saved')
        return draftRef.current === content
      } catch {
        if (mounted.current && live.current.key === key) { setError('保存失败，草稿已保留'); setSaveState('idle') }
        return false
      }
    }
    const saving = run()
    pendingSave.current = saving
    try { return await saving } finally { if (pendingSave.current === saving) pendingSave.current = null }
  }

  useEffect(() => {
    if (mode !== 'edit' || !dirty || conflict || doc?.path !== activePath || docLoading) return
    const timer = window.setTimeout(() => { void flushSave() }, 600)
    return () => window.clearTimeout(timer)
  }, [draft, mode, doc, api, key, dirty, conflict, docLoading, activePath])

  async function inspectStored() {
    if (!api || !doc || doc.path !== activePath) return
    const result = await inspectDraft(() => api.vault.read(project.id, doc.path), doc.content)
    if (!mounted.current || key !== live.current.key || live.current.doc !== doc) return
    if (result.kind === 'unavailable') { setIssue({key, kind: result.kind}); setReview(null); return }
    if (result.kind === 'same') { setIssue(null); setReview(null); return }
    setIssue({key, kind:'changed'}); setReview({key, stored: result.stored})
  }

  async function resolveReview(useDisk: boolean) {
    if (!api || !review || review.key !== key || !doc) return
    const result = await inspectDraft(() => api.vault.read(project.id, doc.path), review.stored.content)
    if (!mounted.current || key !== live.current.key || live.current.doc !== doc) return
    if (result.kind === 'unavailable') { setReview(null); setIssue({key,kind:result.kind}); return }
    if (result.kind === 'changed') { setReview({key,stored:result.stored}); setError('磁盘内容再次变化，请重新核对'); return }
    // Explicitly adopt the inspected revision as the new baseline before resuming saving.
    if (useDisk) { historyRef.current.push(draftRef.current); draftRef.current = result.stored.content; setDraft(result.stored.content) }
    setDoc(result.stored); setIssue(null); setReview(null); setSaveState('idle')
  }

  async function exitEditMode() {
    if (await flushSave()) setMode('preview')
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

    const text = mode === 'edit' ? draftRef.current : doc.content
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

  /** 按文件类型打开：Markdown / 纯文本 / page 文档进阅读区，图片/视频放大，其他用系统应用 */
  async function openFileEntry(entry: VaultDocEntry) {
    // 切走前先把未落盘的编辑写入原文档，避免防抖定时器被取消而丢内容
    if (mode === 'edit' && !(await flushSave())) return
    const type = vaultFileTypeForPath(entry.path)
    if (type?.preview === 'page') {
      setMode('preview')
      setActivePath(entry.path)
      return
    }
    const kind = entry.kind ?? 'doc'
    if (kind === 'doc' || kind === 'text') {
      if (kind === 'text') setMode('preview')
      setActivePath(entry.path)
      return
    }
    if (kind === 'image' || kind === 'video') {
      setLightbox({ path: entry.path, kind })
      return
    }
    openWithDefaultApp(entry.path)
  }

  /** 复制整篇正文（只读文本预览时用） */
  function copyContent(content: string) {
    navigator.clipboard?.writeText(content)
      .then(() => setCopied(true))
      .catch(() => setError('复制失败，请重试'))
  }

  /** 用 Obsidian 打开（含未安装 / 需重启提示），target 为空表示整个库 */
  function openInObsidian(target?: string) {
    api?.vault.openInObsidian(project.id, target)
      .then((res) => {
        if (res?.needsInstall) { setInstallTip(true); return }
        if (res?.needsRestart) {
          alertDialog({
            title: '已注册到 Obsidian',
            message: `已把「${baseName(vaultRoot ?? '')}」注册到 Obsidian。\n\n请重启一次 Obsidian，之后就能直接打开文档了。`,
          })
        }
      })
      .catch((err: Error) => setError(err.message))
  }

  /** 在访达中定位，target 为空表示库根目录 */
  function reveal(target?: string) {
    api?.vault.reveal(project.id, target).catch(() => undefined)
  }

  /** 复制库内文件的本机完整路径（分隔符由主进程按平台拼接；目录也复制其完整路径） */
  function copyAbsolutePath(relativePath: string) {
    api?.vault.absolutePath(project.id, relativePath)
      .then((absolutePath) => api.copyText(absolutePath))
      .then(() => toast('已复制完整路径'))
      .catch((err: Error) => setError(err.message || '复制失败，请重试'))
  }

  /**
   * 复制给 Agent：一行引用（项目 ID + 相对路径），怎么读由 MCP 连接说明与 fishbone-skills 技能定义，Agent 直接 read_document。
   * 读锁 / 二进制文件走不通 MCP，引用改为给本机完整路径。
   */
  function copyForAgent(relativePath: string, isDir: boolean) {
    const kind = isDir ? 'dir' : knowledgeAgentKindFor(vaultFileTypeForPath(relativePath)?.kind)
    const snippet = (absolutePath?: string) => knowledgeAgentSnippet({
      projectId: project.id,
      path: relativePath,
      kind,
      absolutePath,
      mcpReadDenied: accessFor(relativePath).denyRead,
    })
    api?.vault.absolutePath(project.id, relativePath)
      .then((absolutePath) => snippet(absolutePath), () => snippet())
      .then((text) => api?.copyText(text))
      .then(() => toast('已复制，粘贴给 Agent 即可'))
      .catch((err: Error) => setError(err.message || '复制失败，请重试'))
  }

  /** 用系统默认应用打开非 Markdown 文件；失败时把原因显示出来 */
  function openWithDefaultApp(relativePath: string) {
    api?.fs.openPath(`${(vaultRoot ?? '').replace(/\/+$/, '')}/${relativePath}`)
      .then((result) => {
        if (result && 'error' in result) setError(result.error || '无法用默认应用打开')
      })
      .catch((err: Error) => setError(err.message || '无法用默认应用打开'))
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

  /** 已选中的目录：不是 Obsidian 库时询问是否初始化，然后绑定 */
  function acceptPickedDirectory(root: string) {
    if (!api) return
    setBusy(true)
    api.vault.inspect(root).then(async (info) => {
      setBusy(false)
      if (info.hasConfig) { doBind(root); return }
      const tip = info.mdCount > 0
        ? `「${info.name}」里已有 ${info.mdCount} 篇 Markdown，但还不是 Obsidian 库。\n\n是否初始化（写入 .obsidian 配置）后绑定？`
        : `「${info.name}」还不是 Obsidian 库。\n\n是否初始化后绑定？`
      const confirmed = await confirmDialog({
        title: '初始化并绑定知识库',
        message: tip,
        confirmLabel: '初始化并绑定',
      })
      if (!confirmed) return
      setBusy(true)
      api.vault.initConfig(root)
        .then(() => doBind(root))
        .catch((err: Error) => { setBusy(false); setError(err.message || '初始化失败') })
    }).catch((err: Error) => { setBusy(false); setError(err.message || '目录不可用') })
  }

  /** 选择已有的 Vault 目录；若不是 Obsidian 库则询问是否初始化 */
  function pickVault() {
    if (!api) return
    api.dialog.pickDirectory(project.vaultRoot ?? undefined).then((root) => {
      if (root) acceptPickedDirectory(root)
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

  async function createEntry() {
    if (mode === 'edit' && !(await flushSave())) return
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

  /* ── 未绑定 / 目录丢失：引导页 ── */
  if (!vaultRoot || vaultMissing) {
    return (
      <KnowledgeOnboard
        project={project}
        busy={busy}
        error={vaultMissing ? '' : error}
        missingPath={vaultMissing ? vaultRoot : undefined}
        onPickVault={pickVault}
        onCreateVault={createVaultInProject}
        onSetupFolder={onSetupFolder}
      />
    )
  }

  /* ── 已绑定：左右两栏 ── */
  return (
    <div
      className={`kb${expanded ? ' kb-expanded' : ''}`}
      style={expanded ? undefined : { gridTemplateColumns: `${sideWidth}px minmax(0, 1fr)` }}
    >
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
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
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
                <div className="menu-sep" />
                <button className="menu-item" onClick={() => { setAddMenuOpen(false); void importDesignFile() }}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><ellipse cx="12" cy="6" rx="7" ry="3" /><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" /></svg>
                  <span>导入数据库 / 接口文件…</span>
                </button>
              </div>
            )}
          </div>
          <button className="kb-icon-btn" title={allCollapsed ? '全部展开' : '全部收起'} onClick={toggleAllFolders}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              {allCollapsed ? <path d="m7 10 5 5 5-5" /> : <path d="m7 14 5-5 5 5" />}
            </svg>
          </button>
          <button className="kb-icon-btn" title="刷新" onClick={load}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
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
                {/* Obsidian 只认 Markdown；纯文本/媒体文件不提供这个入口 */}
                {(!activePath || /\.md$/i.test(activePath)) && (
                  <button
                    className="menu-item"
                    onClick={() => {
                      setMoreOpen(false)
                      openInObsidian(activePath ?? undefined)
                    }}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="M12 3.2 19.5 7v10L12 20.8 4.5 17V7z" /><path d="M12 3.2V12m0 0 7.5-5M12 12 4.5 7" /></svg>
                    <span>在 Obsidian 打开</span>
                  </button>
                )}
                <button
                  className="menu-item"
                  onClick={() => { setMoreOpen(false); reveal(activePath ?? undefined) }}
                >
                  {folderGlyph}
                  <span>在访达显示</span>
                </button>
                <div className="menu-sep" />
                {doc && <>
                  <button
                    className="menu-item"
                    onClick={() => { setMoreOpen(false); copyAbsolutePath(doc.path) }}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h8" /></svg>
                    <span>复制文档路径</span>
                  </button>
                  <button
                    className="menu-item"
                    title="复制项目 ID 与相对路径，Agent 通过 FishBone MCP 直接读取"
                    onClick={() => { setMoreOpen(false); copyForAgent(doc.path, false) }}
                  >
                    {agentGlyph}
                    <span>复制给 Agent</span>
                  </button>
                </>}
                {doc && (() => {
                  const target = doc.path
                  const own = ownPermissionFor(target)
                  const effective = accessFor(target)
                  const readFrom = own?.denyRead ? undefined : effective.readFrom
                  const writeFrom = own?.denyWrite ? undefined : effective.writeFrom
                  return (
                    <>
                      <div className="menu-sep" />
                      <div className="menu-section-label">MCP 访问限制</div>
                      <button
                        className="menu-item"
                        onClick={() => {
                          setMoreOpen(false)
                          void applyPermission(target, 'file', { denyRead: !(own?.denyRead ?? false) })
                        }}
                      >
                        {denyReadGlyph(11)}
                        <span>禁止 MCP 读取</span>
                        {own?.denyRead && <span className="menu-check">✓</span>}
                      </button>
                      <button
                        className="menu-item"
                        onClick={() => {
                          setMoreOpen(false)
                          void applyPermission(target, 'file', { denyWrite: !(own?.denyWrite ?? false) })
                        }}
                      >
                        {denyWriteGlyph(11)}
                        <span>禁止 MCP 写入</span>
                        {own?.denyWrite && <span className="menu-check">✓</span>}
                      </button>
                      {own && (
                        <button
                          className="menu-item"
                          onClick={() => { setMoreOpen(false); void clearPermissionFor(target) }}
                        >
                          {resetSmall}
                          <span>清除访问限制</span>
                        </button>
                      )}
                      {(readFrom || writeFrom) && (
                        <div className="menu-note">
                          {[readFrom ? `读取锁定自「${readFrom}」` : '', writeFrom ? `写入锁定自「${writeFrom}」` : ''].filter(Boolean).join('；')}
                        </div>
                      )}
                    </>
                  )
                })()}
                {project.vaultRoot && (
                  <>
                    <div className="menu-sep" />
                    <button
                      className="menu-item danger"
                      onClick={() => { setMoreOpen(false); unbindVault() }}
                    >
                      {trashGlyph}
                      <span>解绑当前知识库</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="kb-meta-line" title={vaultRoot}>
          <span className="kb-vault-name">{baseName(vaultRoot)}</span>
          <span>
            {entries.filter((entry) => (entry.kind ?? 'doc') === 'doc').length} 篇
            {entries.some((entry) => (entry.kind ?? 'doc') !== 'doc')
              ? ` · ${entries.filter((entry) => (entry.kind ?? 'doc') !== 'doc').length} 个文件`
              : ''}
          </span>
        </div>

        <div className="kb-tree-viewport">
          {/* 引导线位置由 TreeView 提供，CSS 通过 --kb-tree-guide 消费，避免两处写死不同步 */}
          <div className="kb-tree" style={{ '--kb-tree-guide': `${TREE_GUIDE}px` } as CSSProperties}>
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
              access={accessFor}
              onContextMenu={(path, kind, event) => {
                event.preventDefault()
                setMediaMenu(null)
                setNodeMenu({
                  path,
                  kind,
                  arming: false,
                  x: Math.min(event.clientX, window.innerWidth - 220),
                  y: Math.max(8, Math.min(event.clientY, window.innerHeight - 420)),
                })
              }}
            />
          </div>
        </div>

        <div className="kb-vault-bar">
          {switcherOpen && (
            /* 一对一绑定：只列当前项目的库（打勾），换库走「打开本地仓库」；解绑在右上角「更多」里 */
            <div className="menu kb-vault-menu">
              {knownVaults.map((vault) => (
                <button
                  key={vault.path}
                  className="menu-item"
                  title={vault.path}
                  onClick={() => { setSwitcherOpen(false); if (vault.path !== project.vaultRoot) switchVault(vault.path) }}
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
            <span className="kb-vault-switch-name">{vaultDisplayName}</span>
          </button>
        </div>
      </aside>

      <section className="kb-main" ref={mainRef}>
        {doc ? (
          <>
            <header className="kb-doc-head">
              <div>
                <div className="kb-doc-title-row">
                  <h3>{doc.title}</h3>
                  {isTextDoc && (
                    <span className="kb-doc-kind">{extName(doc.path).replace('.', '').toUpperCase()}</span>
                  )}
                  {(() => {
                    const effective = accessFor(doc.path)
                    const own = ownPermissionFor(doc.path)
                    const readFrom = own?.denyRead ? undefined : effective.readFrom
                    const writeFrom = own?.denyWrite ? undefined : effective.writeFrom
                    return (
                      <span className="kb-doc-locks">
                        {effective.denyRead && (
                          <span className="kb-doc-lock" title={readFrom ? `禁止 MCP 读取（继承自 ${readFrom}）` : '禁止 MCP 读取'}>
                            {denyReadGlyph(10)}MCP 不可读
                          </span>
                        )}
                        {effective.denyWrite && (
                          <span className="kb-doc-lock" title={writeFrom ? `禁止 MCP 写入（继承自 ${writeFrom}）` : '禁止 MCP 写入'}>
                            {denyWriteGlyph(10)}MCP 不可写
                          </span>
                        )}
                      </span>
                    )
                  })()}
                </div>
                <p className="kb-doc-path">
                  {doc.path} · {formatSize(doc.size)} · 更新于 {day(doc.updatedAt)}{dirty ? ' · 未保存' : ''}
                </p>
                {location && mode === 'preview' && !searchHeading && (
                  <p className="kb-doc-path" role="status">{revisionMatches
                    ? `正文命中位于第 ${location.matchLine} 行。`
                    : '文档已更新，已打开最新内容。请重新搜索以定位段落。'}</p>
                )}
              </div>
              <div className="kb-doc-actions">
                {mode === 'edit' ? (
                  <>
                    <span className="kb-save-state">
                      {conflict ? '暂停保存' : saveState === 'saving' ? '保存中…' : dirty ? '未保存' : saveState === 'saved' ? '已保存' : ''}
                    </span>
                    <button type="button" className="btn-primary kb-doc-icon" title="预览" aria-label="预览" onClick={exitEditMode}>
                      <IconEye size={16} stroke={1.7} aria-hidden="true" />
                    </button>
                  </>
                ) : pagePreview && pageSourceAvailable && !isDesignDoc ? (
                  /* 其余页面对预览（HTML 等）的「网页 / 源码」仍留在头部；设计类文档收进「更多」菜单 */
                  pageModeSwitch
                ) : !pagePreview && !isTextDoc ? (
                  <>
                    {headings.length > 0 && (
                      <button
                        type="button"
                        className="btn-ghost kb-doc-icon"
                        title={outlineOpen ? '隐藏文档导航' : '显示文档导航'}
                        aria-label="文档导航"
                        aria-pressed={outlineOpen}
                        onClick={() => setOutlineOpen((open) => !open)}
                      >
                        {outlineGlyph}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-ghost kb-doc-icon"
                      title="编辑文档"
                      aria-label="编辑文档"
                      disabled={docLoading || doc.path !== activePath}
                      onClick={() => {
                        setDraft(doc.content)
                        setMode('edit')
                        // 进入编辑态时把光标放到文末，避免拖入内容插到开头
                        requestAnimationFrame(() => {
                          const el = editorRef.current
                          if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length) }
                        })
                      }}
                    >
                      <IconPencil size={16} stroke={1.7} aria-hidden="true" />
                    </button>
                  </>
                ) : null}
                {/* 设计类视图的控件由视图 portal 到这里，跟标题走：
                    - DBML：「选择数据库」+「表导航」开关
                    - OpenAPI：「接口导航」开关（没有库选择器）
                    只在可视化视图挂载：源码是整份文件，不存在「当前库 / 当前表」。 */}
                {pagePreview?.id === 'dbml' && shouldShowPage && (
                  <div className="kb-doc-slot" ref={setDbmlHeaderSlot} />
                )}
                {(pagePreview?.id === 'dbml' || pagePreview?.id === 'openapi') && shouldShowPage && (
                  <div className="kb-doc-slot" ref={setDbmlActionSlot} />
                )}
                {findSupported && (
                  <button
                    type="button"
                    className="btn-ghost kb-doc-icon"
                    title={findOpen ? '关闭查找（Esc）' : '在当前文档中查找（⌘F）'}
                    aria-label="在当前文档中查找"
                    aria-pressed={findOpen}
                    onClick={() => { if (findOpen) closeFind(); else openFind() }}
                  >
                    <IconSearch size={16} stroke={1.7} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className="btn-ghost kb-doc-icon"
                  title={expanded ? `${expandLabel}（Esc）` : expandLabel}
                  aria-label={expandLabel}
                  onClick={() => setDocumentExpanded((value) => !value)}
                >
                  {expanded
                    ? <IconMinimize size={16} stroke={1.7} aria-hidden="true" />
                    : <IconMaximize size={16} stroke={1.7} aria-hidden="true" />}
                </button>
                {/* 文件操作收进「更多」：放最右，位置固定，不随文档类型变动的按钮数量而移动 */}
                <Dropdown
                  trigger={
                    <button type="button" className="btn-ghost kb-doc-icon" title="更多" aria-label="更多">
                      <IconDots size={16} stroke={1.7} aria-hidden="true" />
                    </button>
                  }
                  triggerClassName="kb-doc-more"
                  align="right"
                  width={170}
                  items={[
                    /* 设计类文档没有 tabs 了：结构 / 源码从这里切，菜单项文案随当前视图变化 */
                    isDesignDoc && pageSourceAvailable
                      ? {
                          key: 'toggle-view',
                          label: pageMode === 'page'
                            ? `查看${pagePreview?.sourceLabel ?? '源码'}`
                            : `查看${pagePreview?.pageLabel ?? '预览'}`,
                          onSelect: () => setPageMode(pageMode === 'page' ? 'source' : 'page'),
                        }
                      : null,
                    /* 复制全文对 Markdown / 纯文本 / 有源码的预览都适用；PDF、Office 这类没有源码的不给这项 */
                    isTextDoc || !pagePreview || pageSourceAvailable
                      ? {
                          key: 'copy',
                          label: copied ? '已复制' : '复制全文',
                          dividerBefore: Boolean(isDesignDoc && pageSourceAvailable),
                          onSelect: () => copyContent(doc.content),
                        }
                      : null,
                    { key: 'open-default', label: '用默认应用打开', onSelect: () => openWithDefaultApp(doc.path) },
                    { key: 'reveal', label: '在访达显示', onSelect: () => reveal(doc.path) },
                  ]}
                />
              </div>
            </header>
            {findOpen && findSupported && (
              <FindBar
                inputRef={findInputRef}
                query={findQuery}
                count={findMatch.count}
                index={findMatch.index}
                countSuffix={viewFindActive ? viewFindSuffix : undefined}
                onQueryChange={(value) => { setFindQuery(value); setFindMatch((current) => ({ ...current, index: 0 })) }}
                onPrev={() => stepFind(-1)}
                onNext={() => stepFind(1)}
                onClose={closeFind}
              />
            )}

            {conflict && mode === 'edit' && (
              <div role="status" className="kb-draft-notice">
                <span>{conflict.kind === 'changed' ? '此文档有外部更新。' : '无法核对当前文件，可能已移动或暂不可读。'}草稿已保留，自动保存已暂停。</span>
                <button type="button" className="btn-ghost" onClick={inspectStored}>{conflict.kind === 'changed' ? '查看磁盘版本' : '重新检查'}</button>
                <button type="button" className="btn-ghost" onClick={() => copyContent(draft)}>{copied ? '已复制' : '复制草稿'}</button>
              </div>
            )}
            {review?.key === key && conflict && (
              <Modal open title="核对文档版本" width={800} onClose={() => setReview(null)} footer={<>
                <button className="btn-ghost" onClick={() => setReview(null)}>继续编辑，暂停保存</button>
                <button className="btn-ghost" onClick={() => resolveReview(true)}>采用磁盘内容</button>
                <button className="btn-primary" onClick={() => resolveReview(false)}>用草稿覆盖磁盘版本</button>
              </>}>
                <div className="kb-draft-versions">
                  <label>当前草稿<textarea readOnly value={draft} /></label>
                  <label>磁盘版本<textarea readOnly value={review.stored.content} /></label>
                </div>
              </Modal>
            )}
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
            ) : DbmlPagePreview ? (
              <>
                {/* DBML 视图在非编辑状态下常驻同一实例：源码视图只是隐藏它，
                    切来切去才不会丢「选中的库」和表导航状态 */}
                <div className={shouldShowPage ? 'kb-view-live' : 'kb-view-muted'} aria-hidden={!shouldShowPage}>
                  <Suspense fallback={<div className="kb-hint">正在加载视图…</div>}>
                    <DbmlPagePreview
                      path={doc.path}
                      content={doc.content}
                      url={previewUrl}
                      error={previewError}
                      onShowSource={() => setPageMode('source')}
                      designView={designView}
                      onDesignViewChange={(view) => setDesignView(view === 'er' ? 'er' : 'structure')}
                      schemaName={dbmlSchema}
                      onSchemaNameChange={setDbmlSchema}
                      headerSlot={dbmlHeaderSlot}
                      actionSlot={dbmlActionSlot}
                      active={shouldShowPage}
                      find={viewFindActive && pagePreview?.id === 'dbml' && findOpen ? { query: findQuery, index: findMatch.index, onMatchCount: handleViewFindCount } : undefined}
                    />
                  </Suspense>
                </div>
                {/* 源码是整份文件：切库时滚到该库第一张表的定义行，否则切了也看不出变化 */}
                {!shouldShowPage && isTextDoc && (
                  <TextFileView
                    path={doc.path}
                    content={doc.content}
                    reveal={dbmlSchema ? `Table ${dbmlSchema}.` : undefined}
                  />
                )}
              </>
            ) : OtherPagePreview && shouldShowPage ? (
              <Suspense fallback={<div className="kb-hint">正在加载视图…</div>}>
                <OtherPagePreview
                  path={doc.path}
                  content={doc.content}
                  url={previewUrl}
                  error={previewError}
                  onShowSource={() => setPageMode('source')}
                  designView={designView}
                  onDesignViewChange={(view) => setDesignView(view === 'er' ? 'er' : 'structure')}
                  actionSlot={pagePreview?.id === 'openapi' ? dbmlActionSlot : undefined}
                  find={viewFindActive && pagePreview?.id === 'openapi' && findOpen ? { query: findQuery, index: findMatch.index, onMatchCount: handleViewFindCount } : undefined}
                  active
                />
              </Suspense>
            ) : isTextDoc ? (
              <TextFileView path={doc.path} content={doc.content} />
            ) : (
              <div className={`kb-reader${outlineOpen && headings.length > 0 ? ' with-outline' : ''}`}>
                <article
                  ref={bodyRef}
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
                    resolveWikiLink: (target) => ({ resolved: Boolean(resolveWikiPath(target)) }),
                    onWikiLinkClick: openWikiLink,
                    onMediaClick: (path, kind) => setLightbox({ path, kind }),
                    onMediaContextMenu: (path, _kind, event) => {
                      event.preventDefault()
                      const width = 200
                      const height = 200
                      /* 右键菜单里的「打开位置 / 复制路径 / 删除」都按 Vault 相对路径工作，与实际显示的文件保持一致 */
                      setMediaMenu({
                        path: resolveMediaPath(path) ?? path,
                        x: Math.min(event.clientX, window.innerWidth - width - 12),
                        y: Math.min(event.clientY, window.innerHeight - height - 12),
                      })
                    },
                  })}
                  {dropActive && <div className="kb-drop-hint">松开以插入图片 / 视频</div>}
                </article>

                {outlineOpen && headings.length > 0 && (
                  <KnowledgeOutline title="文档导航" count={headings.length} onCollapse={() => setOutlineOpen(false)}>
                    {headings.map((heading) => (
                      <button
                        key={heading.id}
                        type="button"
                        className={`kb-outline-item kb-outline-level-${heading.level}${activeHeading === heading.id ? ' active' : ''}`}
                        style={{ paddingLeft: `${8 + (heading.level - 1) * 10}px` }}
                        title={heading.text}
                        aria-current={activeHeading === heading.id ? 'location' : undefined}
                        onClick={() => jumpToHeading(heading.id)}
                      >
                        {heading.text}
                      </button>
                    ))}
                  </KnowledgeOutline>
                )}
              </div>
            )}
          </>
        ) : oversize && oversize.path === activePath ? (
          <div className="kb-empty kb-oversize">
            <p>文件较大，未在应用内预览</p>
            <span title={oversize.path}>
              {oversize.path} · {formatSize(oversize.size)}（预览上限 {formatSize(TEXT_PREVIEW_MAX_BYTES)}）
            </span>
            <div className="kb-oversize-actions">
              <button className="btn-ghost" onClick={() => openWithDefaultApp(oversize.path)}>用默认应用打开</button>
              <button className="btn-ghost" onClick={() => reveal(oversize.path)}>在访达显示</button>
            </div>
          </div>
        ) : (
          <div className="kb-empty">
            <p>{docLoading ? '读取中…' : '选择左侧文档开始阅读'}</p>
            <span>文档只读展示，编辑请回到 Obsidian</span>
          </div>
        )}
        {error && <p className="form-error kb-error">{error}</p>}
      </section>

      {lightbox && (
        <MediaLightbox
          path={lightbox.path}
          kind={lightbox.kind}
          mediaUrl={mediaUrl}
          onClose={() => setLightbox(null)}
          onReveal={() => reveal(lightbox.path)}
        />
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
            onClick={() => { const target = nodeMenu.path; setNodeMenu(null); reveal(target) }}
          >
            {folderGlyph}
            <span>{nodeMenu.kind === 'dir' ? '打开文件夹位置' : '打开文件位置'}</span>
          </button>
          {nodeMenu.kind === 'file' && !/\.md$/i.test(nodeMenu.path) && (
            <button
              className="menu-item"
              onClick={() => { const target = nodeMenu.path; setNodeMenu(null); openWithDefaultApp(target) }}
            >
              {fileGlyph}
              <span>用默认应用打开</span>
            </button>
          )}
          {nodeMenu.kind === 'file' && /\.md$/i.test(nodeMenu.path) && (
            <button
              className="menu-item"
              onClick={() => { const target = nodeMenu.path; setNodeMenu(null); openInObsidian(target) }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="M12 3.2 19.5 7v10L12 20.8 4.5 17V7z" /><path d="M12 3.2V12m0 0 7.5-5M12 12 4.5 7" /></svg>
              <span>在 Obsidian 打开</span>
            </button>
          )}
          <button
            className="menu-item"
            onClick={() => { const target = nodeMenu.path; setNodeMenu(null); copyAbsolutePath(target) }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h8" /></svg>
            <span>复制{nodeMenu.kind === 'dir' ? '文件夹' : '文件'}路径</span>
          </button>
          <button
            className="menu-item"
            title="复制项目 ID 与相对路径，Agent 通过 FishBone MCP 直接读取"
            onClick={() => { const target = nodeMenu.path; setNodeMenu(null); copyForAgent(target, nodeMenu.kind === 'dir') }}
          >
            {agentGlyph}
            <span>复制给 Agent</span>
          </button>
          {(() => {
            const own = ownPermissionFor(nodeMenu.path)
            const effective = accessFor(nodeMenu.path)
            const readFrom = own?.denyRead ? undefined : effective.readFrom
            const writeFrom = own?.denyWrite ? undefined : effective.writeFrom
            const inheritedNotes = [
              readFrom ? `读取锁定自「${readFrom}」` : '',
              writeFrom ? `写入锁定自「${writeFrom}」` : '',
            ].filter(Boolean)
            return (
              <>
                <div className="menu-sep" />
                <div className="menu-section-label">MCP 访问限制</div>
                <button
                  className="menu-item"
                  onClick={() => {
                    const target = nodeMenu.path
                    setNodeMenu(null)
                    void applyPermission(target, nodeMenu.kind, { denyRead: !(own?.denyRead ?? false) })
                  }}
                >
                  {denyReadGlyph(11)}
                  <span>禁止 MCP 读取</span>
                  {own?.denyRead && <span className="menu-check">✓</span>}
                </button>
                <button
                  className="menu-item"
                  onClick={() => {
                    const target = nodeMenu.path
                    setNodeMenu(null)
                    void applyPermission(target, nodeMenu.kind, { denyWrite: !(own?.denyWrite ?? false) })
                  }}
                >
                  {denyWriteGlyph(11)}
                  <span>禁止 MCP 写入</span>
                  {own?.denyWrite && <span className="menu-check">✓</span>}
                </button>
                {own && (
                  <button
                    className="menu-item"
                    onClick={() => {
                      const target = nodeMenu.path
                      setNodeMenu(null)
                      void clearPermissionFor(target)
                    }}
                  >
                    {resetSmall}
                    <span>清除访问限制</span>
                  </button>
                )}
                {inheritedNotes.length > 0 && <div className="menu-note">{inheritedNotes.join('；')}</div>}
              </>
            )
          })()}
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
            onClick={() => { const target = mediaMenu.path; setMediaMenu(null); reveal(target) }}
          >
            {folderGlyph}
            <span>打开文件位置</span>
          </button>
          <button
            className="menu-item"
            onClick={() => { const target = mediaMenu.path; setMediaMenu(null); openInObsidian(target) }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="M12 3.2 19.5 7v10L12 20.8 4.5 17V7z" /><path d="M12 3.2V12m0 0 7.5-5M12 12 4.5 7" /></svg>
            <span>在 Obsidian 打开</span>
          </button>
          <div className="menu-sep" />
          <button
            className="menu-item"
            onClick={() => { const target = mediaMenu.path; setMediaMenu(null); copyAbsolutePath(target) }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h8" /></svg>
            <span>复制文件路径</span>
          </button>
          <button
            className="menu-item"
            title="复制本机路径与附件挂载方法，Agent 直接处理这个文件"
            onClick={() => { const target = mediaMenu.path; setMediaMenu(null); copyForAgent(target, false) }}
          >
            {agentGlyph}
            <span>复制给 Agent</span>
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

      <CreateEntryModal
        open={creating}
        kind={creatingKind}
        name={newDoc.name}
        dir={newDoc.dir}
        busy={busy}
        folderTree={folderTree}
        onClose={() => setCreating(false)}
        onNameChange={(value) => setNewDoc((current) => ({ ...current, name: value }))}
        onDirChange={(value) => setNewDoc((current) => ({ ...current, dir: value }))}
        onCreate={createEntry}
      />
    </div>
  )
}
