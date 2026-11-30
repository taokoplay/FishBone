import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import './settings.css'
import { PROJECT_TYPES, VERSION_STATUS_LABELS, type Project, type ReleaseVersionWithBuilds, type Inspiration } from '../shared/models'
import { Modal } from './components/Modal'
import { KnowledgePanel } from './components/KnowledgePanel'
import { Splitter } from './components/Splitter'
import { GlobalSearch } from './components/GlobalSearch'
import { Select } from './components/common/Select'
import { TaskEditor, type TaskKind, type TaskRow } from './components/tasks/TaskEditor'
import { VersionPanel } from './components/versions/VersionPanel'
import { InspirationPanel, InspirationIcon } from './components/inspirations/InspirationPanel'
import { InspirationSidebar } from './components/inspirations/InspirationSidebar'
import { loadTaskMeta, saveTaskMeta, type TaskMeta } from './components/tasks/taskMeta'
import {
  Icon, Logo, Badge, Empty, WorkList, day, Switch,
  ConfirmDeleteButton, ConfirmMenuDeleteItem,
  type WorkRow,
} from './components/common/ui'

type ModuleId = 'home' | 'knowledge' | 'tasks' | 'inspirations' | 'versions' | 'activity' | 'settings'
type TaskTab = 'requirements' | 'bugs'

interface AppInfo { storage: 'sqlite' | 'memory'; dbPath: string; version: string; electron: string }

/** 设置页左侧导航：按用途分组 */
const SET_NAV_GROUPS = [
  { label: '个人', items: [['general', '常规', 'sliders'], ['appearance', '外观', 'sun'], ['storage', '存储', 'database']] },
  { label: '集成', items: [['mcp', 'MCP', 'mcp']] },
  { label: '其他', items: [['about', '关于', 'info']] },
] as const

/* ── 应用 ─────────────────────────────────────── */
function App(): React.JSX.Element {
  const [projects, setProjects] = useState<Project[]>([])
  const [activeProject, setActiveProject] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [module, setModule] = useState<ModuleId>(
    () => (localStorage.getItem('fb.startModule') === 'knowledge' ? 'knowledge' : 'home'),
  )
  const [startModule, setStartModule] = useState<'home' | 'knowledge'>(
    () => (localStorage.getItem('fb.startModule') === 'knowledge' ? 'knowledge' : 'home'),
  )
  const [taskTab, setTaskTab] = useState<TaskTab>('requirements')
  const [localUser, setLocalUser] = useState<{ name: string; initial: string } | null>(null)
  const [taskEditor, setTaskEditor] = useState<{ kind: TaskKind; row: TaskRow | null } | null>(null)
  const [taskBusy, setTaskBusy] = useState(false)
  const [taskDrawerWidth, setTaskDrawerWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('fb.taskDrawerWidth'))
    return Number.isFinite(saved) && saved >= 360 && saved <= 900 ? saved : 520
  })
  const [taskMeta, setTaskMeta] = useState<TaskMeta>(() => loadTaskMeta('default'))
  // 切换项目时同步标签库/分类库
  useEffect(() => {
    if (activeProject) setTaskMeta(loadTaskMeta(activeProject))
  }, [activeProject])

  useEffect(() => {
    if (!activeProject) return
    setTaskMeta(loadTaskMeta(activeProject))
  }, [activeProject])
  const [reqs, setReqs] = useState<WorkRow[]>([])
  const [bugs, setBugs] = useState<WorkRow[]>([])
  const [vers, setVers] = useState<ReleaseVersionWithBuilds[]>([])
  /* 灵感：全局池数据与侧栏筛选状态（rows 供侧栏日历/标签共用） */
  const [insRows, setInsRows] = useState<Inspiration[]>([])
  const [insDate, setInsDate] = useState<string | null>(null)
  const [insTag, setInsTag] = useState<string | null>(null)
  /* 会话内新建的灵感标签（保存前先展示在侧栏） */
  const [insExtraTags, setInsExtraTags] = useState<string[]>([])
  const [insDrawerOpen, setInsDrawerOpen] = useState(false)
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null)
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [form, setForm] = useState({
    name: '', iconImage: '', desc: '', directory: '', types: [] as string[],
  })
  const [dragOver, setDragOver] = useState(false)
  const [defaultDir, setDefaultDir] = useState('')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem('fb.sidebarCollapsed') === '1',
  )
  const [railDragging, setRailDragging] = useState(false)
  const [railWidth, setRailWidth] = useState(() => {
    const saved = Number(localStorage.getItem('fb.railWidth'))
    return Number.isFinite(saved) && saved >= 165 && saved <= 460 ? saved : 220
  })
  const [folderIssue, setFolderIssue] = useState<{ project: Project; status: 'missing' | 'incomplete' | 'unset' } | null>(null)
  const dismissedFolders = useRef<Set<string>>(new Set())
  const [formError, setFormError] = useState('')
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [setSection, setSetSection] = useState<'general' | 'appearance' | 'storage' | 'mcp' | 'about'>('general')
  const [mcpInfo, setMcpInfo] = useState<{
    enabled: boolean
    allowWrite: boolean
    configPath: string
    tools: ReadonlyArray<{ name: string; description: string; write: boolean; group: string; params?: ReadonlyArray<{ name: string; description: string; required?: boolean }> }>
    groups: ReadonlyArray<{ id: string; label: string }>
    cli: { command: string; args: string[] }
  } | null>(null)
  const [mcpGroup, setMcpGroup] = useState<string>('all')
  const [mcpToolOpen, setMcpToolOpen] = useState<string | null>(null)

  const loadMcp = () => {
    window.desktopApi?.mcp.status().then(setMcpInfo).catch(() => undefined)
  }
  // 含空格的路径在展示时加引号（Windows 下 C:\Program Files\... 常见），复制走 JSON 不受影响
  const quoteIfNeeded = (value: string) => (/\s/.test(value) ? `"${value}"` : value)
  const mcpCommandText = mcpInfo
    ? [mcpInfo.cli.command, ...mcpInfo.cli.args].map(quoteIfNeeded).join(' ')
    : ''
  const mcpConfigJson = mcpInfo
    ? JSON.stringify({ mcpServers: { fishbone: mcpInfo.cli } }, null, 2)
    : ''

  useEffect(() => { loadMcp() }, [])

  useEffect(() => {
    window.desktopApi?.localUser().then(setLocalUser).catch(() => undefined)
    window.desktopApi?.inspirations.list().then(setInsRows).catch(() => undefined)
  }, [])

  useEffect(() => {
    if (module === 'settings' && setSection === 'mcp') loadMcp()
  }, [module, setSection])

  const [setSearch, setSetSearch] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false)
  const [focusDocPath, setFocusDocPath] = useState<string | null>(null)
  const [projectQuery, setProjectQuery] = useState('')
  const [appearance, setAppearance] = useState<'system' | 'light' | 'dark'>(
    () => {
      const saved = localStorage.getItem('fb.appearance')
      return saved === 'light' || saved === 'dark' ? saved : 'system'
    },
  )
  const [isDark, setIsDark] = useState<boolean>(() =>
    window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false,
  )
  const nameRef = useRef<HTMLInputElement>(null)
  const projectsRef = useRef<Project[]>([])
  const activeRef = useRef<string | null>(null)

  useEffect(() => { if (modalMode) nameRef.current?.focus() }, [modalMode])

  /* 主题：写入 data-theme，并同步系统外观（影响原生玻璃与窗口） */
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const resolved = appearance === 'system' ? mq.matches : appearance === 'dark'
    setIsDark(resolved)
    document.documentElement.dataset.theme = resolved ? 'dark' : 'light'
    localStorage.setItem('fb.appearance', appearance)
    window.desktopApi?.app.setAppearance(appearance).catch(() => undefined)
    const onChange = (e: MediaQueryListEvent) => {
      if (appearance !== 'system') return
      setIsDark(e.matches)
      document.documentElement.dataset.theme = e.matches ? 'dark' : 'light'
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [appearance])

  /* ⌘N 新建项目 / Esc 关闭项目搜索 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        openCreate()
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setGlobalSearchOpen(true)
      } else if (e.key === 'Escape' && searchOpen) {
        setSearchOpen(false)
        setProjectQuery('')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [searchOpen])

  /* 点击空白处关闭项目菜单 */
  useEffect(() => {
    if (!menuFor) return
    const close = () => setMenuFor(null)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menuFor])

  const active = projects.find((p) => p.id === activeProject) ?? null
  projectsRef.current = projects
  activeRef.current = activeProject

  useEffect(() => {
    window.desktopApi?.projects.list().then((list) => {
      setProjects(list)
      if (list.length > 0) {
        setActiveProject(list[0].id)
        setExpanded(list[0].id)
      }
    }).catch(() => undefined)
    window.desktopApi?.fs.defaultDir().then(setDefaultDir).catch(() => undefined)
    window.desktopApi?.app.info().then(setInfo).catch(() => undefined)
  }, [])

  /* 选中项目时检查项目文件夹是否还在：
     只在「切换项目」时检查一次（O(1) 次 stat），项目数量多少都不影响开销；
     快速连点切换时用 cancelled 标记丢弃过期结果，避免弹窗错配。 */
  useEffect(() => {
    if (!activeProject) { setFolderIssue(null); return }
    const target = projectsRef.current.find((p) => p.id === activeProject)
    if (!target) { setFolderIssue(null); return }
    if (!target.directory) {
      setFolderIssue(dismissedFolders.current.has(target.id) ? null : { project: target, status: 'unset' })
      return
    }
    let cancelled = false
    window.desktopApi?.fs.inspectProjectFolder(target.directory).then((res) => {
      if (cancelled || activeRef.current !== target.id) return
      if (res.status === 'missing') setFolderIssue({ project: target, status: 'missing' })
      else if (res.status === 'incomplete') setFolderIssue({ project: target, status: 'incomplete' })
      else setFolderIssue(null)
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [activeProject])

  useEffect(() => {
    if (!activeProject) return
    const api = window.desktopApi
    if (!api) return
    Promise.all([
      api.requirements.list(activeProject).catch(() => []),
      api.bugs.list(activeProject).catch(() => []),
      api.versions.list(activeProject).catch(() => []),
    ]).then(([r, b, v]) => {
      setReqs(r as WorkRow[]); setBugs(b as WorkRow[]); setVers(v)
    })
  }, [activeProject])

  function selectProject(id: string) {
    if (activeProject === id && expanded === id) { setExpanded(null); return }
    setActiveProject(id)
    setExpanded(id)
    setModule('home')
  }

  function loadTasks(projectId: string) {
    const api = window.desktopApi
    if (!api) return
    api.requirements.list(projectId).then((rows) => setReqs(rows as unknown as WorkRow[])).catch(() => undefined)
    api.bugs.list(projectId).then((rows) => setBugs(rows as unknown as WorkRow[])).catch(() => undefined)
  }

  /** 版本/范围变化后：版本、需求、BUG 三者一起刷新（范围计数与未分配池联动） */
  function reloadAll(projectId: string) {
    loadTasks(projectId)
    const api = window.desktopApi
    api?.versions.list(projectId).then((list) => setVers(list)).catch(() => undefined)
  }

  function saveTask(kind: TaskKind, row: TaskRow | null, input: Parameters<NonNullable<React.ComponentProps<typeof TaskEditor>['onSubmit']>>[0]) {
    const projectId = activeProject
    const api = window.desktopApi
    if (!projectId || !api) return
    setTaskBusy(true)
    const action = row
      ? (kind === 'bugs' ? api.bugs.update(row.id, input) : api.requirements.update(row.id, input))
      : (kind === 'bugs' ? api.bugs.create(projectId, input) : api.requirements.create(projectId, input))
    action
      .then(() => { setTaskEditor(null); loadTasks(projectId) })
      .catch((err: Error) => window.alert(err.message || '保存失败'))
      .finally(() => setTaskBusy(false))
  }

  function removeTask(kind: TaskKind, row: TaskRow) {
    const projectId = activeProject
    const api = window.desktopApi
    if (!projectId || !api) return
    const action = kind === 'bugs' ? api.bugs.remove(row.id) : api.requirements.remove(row.id)
    action
      .then(() => { setTaskEditor(null); loadTasks(projectId) })
      .catch((err: Error) => window.alert(err.message || '删除失败'))
  }

  function openCreate() {
    setForm({ name: '', iconImage: '', desc: '', directory: defaultDir, types: [] })
    setFormError('')
    setEditingId(null)
    setModalMode('create')
  }

  function openEdit(p: Project) {
    const isImage = p.icon?.startsWith('data:')
    setForm({
      name: p.name,
      iconImage: isImage ? (p.icon ?? '') : '',
      desc: p.description ?? '',
      directory: p.directory ?? '',
      types: p.types ?? [],
    })
    setFormError('')
    setEditingId(p.id)
    setModalMode('edit')
  }

  function submitForm() {
    const name = form.name.trim()
    if (!name) return
    const base = form.directory.trim() || defaultDir
    window.desktopApi?.fs.ensureProjectFolder(base, name)
      .then((res) => {
        if (res && 'error' in res && res.error) {
          setFormError(`创建项目文件夹失败：${res.error}`)
          return
        }
        const directory = res && 'path' in res ? res.path : base
        const icon = form.iconImage
        if (icon && icon.startsWith('data:')) {
          window.desktopApi?.fs.saveProjectIcon(directory, icon).catch(() => undefined)
        } else if (!icon) {
          window.desktopApi?.fs.removeProjectIcon(directory).catch(() => undefined)
        }
        finishSubmit(name, directory)
      })
      .catch(() => finishSubmit(name, base))
  }

  /** 写入数据库（新建或更新）：同一文件夹只允许一个项目 */
  function finishSubmit(name: string, directory: string) {
    const payload = {
      name,
      description: form.desc.trim(),
      icon: form.iconImage || undefined,
      directory: directory || undefined,
      types: form.types.length > 0 ? (form.types as Project['types']) : undefined,
    }
    const doSubmit = () => {
      if (modalMode === 'edit' && editingId) {
        window.desktopApi?.projects.update(editingId, payload)
          .then((updated) => {
            if (updated) {
              setProjects((all) => all.map((x) => (x.id === updated.id ? updated : x)))
              writeManifest(updated)
            }
            setModalMode(null)
          })
          .catch((err: Error) => setFormError(err.message))
        return
      }
      window.desktopApi?.projects.create(payload)
        .then((p) => {
          setProjects((all) => [p, ...all])
          setActiveProject(p.id)
          setExpanded(p.id)
          setModule('home')
          writeManifest(p)
          setModalMode(null)
        })
        .catch((err: Error) => setFormError(err.message))
    }

    if (!directory) { doSubmit(); return }
    window.desktopApi?.projects.checkDirectory(directory, editingId ?? undefined).then((res) => {
      if (res && 'ok' in res && res.ok === false) {
        setFormError(`该文件夹已被项目「${res.name}」使用，无法重复加入`)
        return
      }
      doSubmit()
    }).catch(() => doSubmit())
  }

  function pickIcon() {
    window.desktopApi?.dialog.pickImage().then((res) => {
      if (!res) return
      if ('error' in res && res.error) { setFormError(res.error); return }
      if ('dataUrl' in res && res.dataUrl) {
        setForm((f) => ({ ...f, iconImage: res.dataUrl! }))
        setFormError('')
      }
    }).catch(() => undefined)
  }

  function dropIcon(file: File | undefined) {
    if (!file) return
    if (!file.type.startsWith('image/')) { setFormError('请拖入图片文件'); return }
    if (file.size > 512 * 1024) { setFormError('图片过大（超过 512 KB），请换一张更小的图片'); return }
    const reader = new FileReader()
    reader.onload = () => {
      setForm((f) => ({ ...f, iconImage: String(reader.result) }))
      setFormError('')
    }
    reader.readAsDataURL(file)
  }

  /** 写入项目配置文件（.fishbone/project.json），作为「这是一个 FishBone 项目文件夹」的标记 */
  function writeManifest(p: Project) {
    if (!p.directory) return
    window.desktopApi?.fs.writeProjectManifest(p.directory, { id: p.id, name: p.name, types: p.types })
      .catch(() => undefined)
  }

  /** 文件夹存在但缺少配置：写入配置纳入管理 */
  function initProjectFolder(p: Project) {
    writeManifest(p)
    setFolderIssue(null)
  }

  /** 重新选择文件夹：选目录后按项目名创建/复用，并写回数据库 */
  function relocateProjectFolder(p: Project) {
    window.desktopApi?.dialog.pickDirectory().then((base) => {
      if (!base) return
      window.desktopApi?.fs.ensureProjectFolder(base, p.name).then((res) => {
        if (res && 'error' in res && res.error) return
        const directory = res && 'path' in res ? res.path : base
        window.desktopApi?.projects.checkDirectory(directory, p.id).then((check) => {
          if (check && 'ok' in check && check.ok === false) {
            window.alert(`该文件夹已被项目「${check.name}」使用，请选择其他位置`)
            return
          }
          applyDirectory(directory)
        }).catch(() => applyDirectory(directory))

        function applyDirectory(directory: string) {
        window.desktopApi?.projects.update(p.id, { directory }).then((updated) => {
          if (updated) {
            setProjects((all) => all.map((x) => (x.id === updated.id ? updated : x)))
            writeManifest(updated)
          }
          setFolderIssue(null)
        }).catch((err: Error) => window.alert(err.message))
        }
      }).catch(() => undefined)
    }).catch(() => undefined)
  }

  /** 未设置目录的项目：在系统文档目录下创建默认项目文件夹 */
  function createDefaultFolder(p: Project) {
    window.desktopApi?.fs.defaultDir().then((docs) => {
      window.desktopApi?.fs.ensureProjectFolder(docs, p.name).then((res) => {
        if (res && 'error' in res && res.error) {
          window.alert(`创建项目文件夹失败：${res.error}`)
          return
        }
        const directory = res && 'path' in res ? res.path : docs
        window.desktopApi?.projects.update(p.id, { directory }).then((updated) => {
          if (updated) {
            setProjects((all) => all.map((x) => (x.id === updated.id ? updated : x)))
            writeManifest(updated)
          }
          setFolderIssue(null)
        }).catch((err: Error) => window.alert(err.message))
      }).catch(() => undefined)
    }).catch(() => undefined)
  }

  /** 稍后处理：本次会话内不再提示该项目 */
  function dismissFolderIssue(p: Project) {
    dismissedFolders.current.add(p.id)
    setFolderIssue(null)
  }

  /** 原地重建：在丢失路径上重新创建文件夹 */
  function recreateProjectFolder(p: Project) {
    const dir = p.directory ?? ''
    const idx = Math.max(dir.lastIndexOf('/'), dir.lastIndexOf('\\'))
    const parent = idx > 0 ? dir.slice(0, idx) : dir
    window.desktopApi?.fs.ensureProjectFolder(parent, p.name).then((res) => {
      if (res && 'error' in res && res.error) return
      writeManifest(p)
      setFolderIssue(null)
    }).catch(() => undefined)
  }

  /** 移除无效目录记录（保留项目，仅清空路径） */
  function clearProjectFolder(p: Project) {
    window.desktopApi?.projects.update(p.id, { directory: '' }).then((updated) => {
      if (updated) setProjects((all) => all.map((x) => (x.id === updated.id ? updated : x)))
      setFolderIssue(null)
    }).catch(() => undefined)
  }

  function removeProject(id: string, skipConfirm = false) {
    const target = projects.find((p) => p.id === id)
    if (!skipConfirm && !window.confirm(`删除项目「${target?.name ?? ''}」及其全部需求、BUG 与版本？此操作不可恢复。`)) return
    window.desktopApi?.projects.remove(id).then(() => {
      const next = projects.filter((p) => p.id !== id)
      setProjects(next)
      if (activeProject === id) {
        const first = next[0] ?? null
        setActiveProject(first?.id ?? null)
        setExpanded(first?.id ?? null)
        // 全局灵感页与项目无关，删除项目不把用户从这里拽走
        setModule((m) => (m === 'inspirations' ? m : 'home'))
        if (!first) { setReqs([]); setBugs([]); setVers([]) }
      }
    }).catch(() => undefined)
    setMenuFor(null)
  }

  function goHome() {
    if (projects.length === 0) return
    const first = projects[0]
    setActiveProject(first.id)
    setExpanded(first.id)
    setModule('home')
  }

  function resetAllData() {
    if (!window.confirm('确定清空全部项目数据？此操作不可恢复。')) return
    window.desktopApi?.app.resetData().then(() => {
      setProjects([])
      setActiveProject(null)
      setExpanded(null)
      setReqs([]); setBugs([]); setVers([])
      setModule('home')
    }).catch(() => undefined)
  }

  const dirBase = (form.directory || defaultDir).replace(/[\\/]+$/, '')
  const dirName = form.name.trim().replace(/[\\/:*?"<>|]/g, '-').trim()
  const dirPreview = !dirBase
    ? ''
    : (!dirName || dirBase.split(/[\\/]/).pop() === dirName)
      ? dirBase
      : `${dirBase}/${dirName}`

  /* 弹窗中展示的路径：已设置显示当前路径，未设置显示将创建的默认路径 */
  const folderIssuePath = folderIssue
    ? (folderIssue.status === 'unset'
        ? (defaultDir ? `${defaultDir.replace(/[\\/]+$/, '')}/${folderIssue.project.name}` : '')
        : (folderIssue.project.directory ?? ''))
    : ''

  /* 灵感是全局模块（不依赖当前项目），与设置一样不属于项目工作区 */
  const isProjectWorkspace = module !== 'settings' && module !== 'inspirations'
  const needProject = active == null && isProjectWorkspace
  /* 第二栏实际宽度：灵感模块固定 248（日历+标签），需同步进 --rail-w，顶栏分割线才与侧栏右缘对齐 */
  const railW = module === 'inspirations'
    ? 268
    : module === 'settings' || !sidebarCollapsed
      ? railWidth
      : 64

  return <div
    className={`app-shell${sidebarCollapsed && isProjectWorkspace ? ' sidebar-collapsed' : ''}${railDragging ? ' rail-dragging' : ''}`}
    style={{ '--rail-w': `${railW}px` } as React.CSSProperties}
  >
    {/* 顶部通条：玻璃材质，左侧收缩按钮 + 分割线 + 当前项目名称 */}
    <header
      className="topbar"
      style={{ '--task-drawer-w': `${taskEditor && module === 'tasks' ? taskDrawerWidth : 0}px` } as React.CSSProperties}
    >
      {/* 灵感/设置页：按钮占位隐藏（visibility）——顶栏标题的流式定位依赖此占位，不可移除节点 */}
      {isProjectWorkspace ? (
        <button
          className="collapse-btn"
          title={sidebarCollapsed ? '展开侧栏' : '收起侧栏'}
          onClick={() => setSidebarCollapsed((v) => {
            localStorage.setItem('fb.sidebarCollapsed', v ? '0' : '1')
            return !v
          })}
        ><Icon name="panel" size={17} /></button>
      ) : (
        <span className="collapse-btn" style={{ visibility: 'hidden' }} aria-hidden="true" />
      )}
      {module !== 'settings' && (
        <>
          <span className="topbar-divider" aria-hidden="true" />
          <span className="topbar-project">{module === 'inspirations' ? '灵感' : (active?.name ?? 'FishBone')}</span>
        </>
      )}
      {taskEditor && module === 'tasks' && (
        <div className="topbar-task-wrap">
          <span className="topbar-divider topbar-task-divider" aria-hidden="true" />
          <div
            className="topbar-task"
            title={`${taskEditor.kind === 'bugs' ? 'BUG' : '需求'} · ${taskEditor.row?.title ?? '未命名'}`}
          >
            <span className={`topbar-task-kind ${taskEditor.kind}`}>
              {taskEditor.kind === 'bugs' ? 'BUG' : '需求'}
            </span>
            <span className="topbar-task-title">
              {taskEditor.row?.title ?? (taskEditor.kind === 'bugs' ? '新建 BUG' : '新建需求')}
            </span>
            <button
              type="button"
              className="topbar-task-close"
              title="关闭详情"
              onClick={() => setTaskEditor(null)}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="m6 6 12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
        </div>
      )}
      {sidebarCollapsed && active && module !== 'settings' && (
        <nav className="topbar-tabs">
          {([
            ['home', '首页', 'house'],
            ['knowledge', '知识库', 'compass'],
            ['tasks', '任务清单', 'check'],
            ['inspirations', '灵感', 'inspiration'],
            ['versions', '版本迭代', 'tag'],
          ] as const).map(([id, label, icon]) => (
            <button
              key={id}
              className={`topbar-tab${module === id ? ' active' : ''}`}
              onClick={() => setModule(id)}
            >
              {module === id && (id === 'inspirations'
                ? <InspirationIcon size={14} />
                : <Icon name={icon} size={14} />)}
              {label}
            </button>
          ))}
        </nav>
      )}
    </header>

    {/* ── 功能栏：Logo + 功能图标 + 头像 ── */}
    <aside className="function-rail">
      <button className="fn-logo" onClick={goHome} title="FishBone"><Logo /></button>
      <div className="fn-group">
        <button
          className={`fn-btn fn-home${isProjectWorkspace ? ' active' : ''}`}
          aria-current={isProjectWorkspace ? 'page' : undefined}
          title="项目首页"
          onClick={() => { if (active) setModule('home') }}
        >
            <svg width="40" height="40" viewBox="0 0 1000 1000" aria-hidden="true">
              <path className="fn-home-surface" d="M400 0.5H600C866.667 0.5 1000 133.833 1000 400.5V600.5C1000 867.167 866.667 1000.5 600 1000.5H400C133.333 1000.5 0 867.167 0 600.5V400.5C0 133.833 133.333 0.5 400 0.5Z" />
              <image x="90.25" y="90.25" width="819.5" height="819.5" href={`./branding/project-home-${isProjectWorkspace ? 'active' : 'idle'}.svg`} />
            </svg>
        </button>
        <button
          className={`fn-btn fn-inspirations${module === 'inspirations' ? ' active' : ''}`}
          aria-label="灵感"
          aria-current={module === 'inspirations' ? 'page' : undefined}
          title="灵感（全局收集池）"
          onClick={() => setModule('inspirations')}
        >
          <span className="fn-inspirations-icon" aria-hidden="true" />
        </button>
      </div>
      <button className={`fn-btn fn-settings${module === 'settings' ? ' active' : ''}`} aria-label="设置" aria-current={module === 'settings' ? 'page' : undefined} title="设置" onClick={() => setModule('settings')}>
        <span className="fn-settings-icon" aria-hidden="true" />
      </button>
    </aside>

    {/* ── 工作区：第二栏 + 内容区，一张四角圆角的白色面板 ── */}
    <div
      className="work-area"
      style={{ gridTemplateColumns: `${railW}px minmax(0, 1fr)` }}
    >
      {!sidebarCollapsed && module !== 'settings' && module !== 'inspirations' && (
        <Splitter
          width={railWidth}
          min={165}
          max={460}
          onChange={setRailWidth}
          onDragStart={() => setRailDragging(true)}
          onDragEnd={() => setRailDragging(false)}
          onCommit={(w) => localStorage.setItem('fb.railWidth', String(w))}
          left={railWidth - 4}
          className="splitter-rail"
        />
      )}
      {module === 'inspirations' ? (
        <InspirationSidebar
          rows={insRows}
          extraTags={insExtraTags}
          selectedDate={insDate}
          selectedTag={insTag}
          onSelectDate={setInsDate}
          onSelectTag={setInsTag}
        />
      ) : module === 'settings' ? (
        <aside className="settings-rail">
          <h3>设置</h3>
          <div className="set-search">
            <Icon name="search" size={15} />
            <input placeholder="搜索" value={setSearch} onChange={(e) => setSetSearch(e.target.value)} />
          </div>
          {SET_NAV_GROUPS.map((group) => {
            const items = group.items.filter(([, label]) => !setSearch || label.includes(setSearch))
            if (items.length === 0) return null
            return (
              <React.Fragment key={group.label}>
                <div className="set-nav-label">{group.label}</div>
                {items.map(([id, label, icon]) => (
                  <button
                    key={id}
                    className={`set-nav-btn${setSection === id ? ' active' : ''}`}
                    onClick={() => setSetSection(id)}
                  >
                    <Icon name={icon} size={16} />
                    <span>{label}</span>
                  </button>
                ))}
              </React.Fragment>
            )
          })}
        </aside>
      ) : (
        <aside className="project-rail">
        <div className="rail-actions">
          <button className="new-project" onClick={openCreate} title="新项目（⌘N）">
            <Icon name="plus" size={16} />
            {!sidebarCollapsed && <span>{railWidth >= 190 ? '新建项目' : '新建'}</span>}
            {!sidebarCollapsed && railWidth >= 190 && (
              <span className={`kbd-group${railWidth < 250 ? ' compact' : ''}`}>
                <kbd>⌘</kbd><i>+</i><kbd>N</kbd>
              </span>
            )}
          </button>
          <button
            className={`rail-search${globalSearchOpen ? ' active' : ''}`}
            title="全局搜索（⌘K）"
            onClick={() => setGlobalSearchOpen(true)}
          ><Icon name="search" size={16} /></button>
        </div>
        {searchOpen && (
          <div className="rail-filter">
            <Icon name="search" size={14} />
            <input autoFocus placeholder="搜索项目" value={projectQuery} onChange={(e) => setProjectQuery(e.target.value)} />
          </div>
        )}
      <div className="rail-label">项目</div>
      <div className="project-list">
        {projects.length === 0 && <div className="rail-hint">暂无项目<br />点击上方按钮创建</div>}
        {projects.filter((p) => !projectQuery || p.name.toLowerCase().includes(projectQuery.toLowerCase())).map((p) => (
          <div key={p.id} className="project-node">
            {sidebarCollapsed ? (
              <button
                className={`rail-proj${activeProject === p.id ? ' active' : ''}`}
                title={p.name}
                onClick={() => selectProject(p.id)}
              >
                {p.icon?.startsWith('data:')
                  ? <img src={p.icon} alt="" />
                  : ((p.icon?.trim() || p.name.slice(0, 1)) || '项')}
              </button>
            ) : (
            <div className="project-row-wrap">
              <button
                className={`project-row${activeProject === p.id ? ' active' : ''}`}
                onClick={() => selectProject(p.id)}
              >
                <span className="p-icon">
                  {p.icon?.startsWith('data:')
                    ? <img src={p.icon} alt="" />
                    : ((p.icon?.trim() || p.name.slice(0, 1)) || '项')}
                </span>
                <span className="p-name">{p.name}</span>
                <span className={`chev${expanded === p.id ? ' open' : ''}`}><Icon name="chev" size={14} /></span>
              </button>
              <button
                className={`row-more${menuFor === p.id ? ' active' : ''}`}
                title="更多"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => setMenuFor(menuFor === p.id ? null : p.id)}
              ><Icon name="dots" size={16} /></button>
              {menuFor === p.id && (
                <div className="menu" onMouseDown={(e) => e.stopPropagation()}>
                  <button className="menu-item" onClick={() => { setMenuFor(null); openEdit(p) }}>
                    <Icon name="sliders" size={15} />编辑项目
                  </button>
                  {!p.directory && (
                    <button className="menu-item" onClick={() => { setMenuFor(null); relocateProjectFolder(p) }}>
                      <Icon name="folder" size={15} />设置项目文件夹
                    </button>
                  )}
                  <button
                    className="menu-item"
                    onClick={() => { setMenuFor(null); setActiveProject(p.id); setExpanded(p.id); setModule('home') }}
                  >
                    <Icon name="check" size={15} />设为当前项目
                  </button>
                  <button
                    className="menu-item"
                    onClick={() => {
                      setMenuFor(null)
                      const api = window.desktopApi
                      if (!api) return
                      if (p.directory) {
                        api.fs.openPath(p.directory).then((res) => {
                          if ('error' in res) api.app.openDataFolder().catch(() => undefined)
                        }).catch(() => undefined)
                      } else {
                        api.app.openDataFolder().catch(() => undefined)
                      }
                    }}
                  >
                    <Icon name="folder" size={15} />打开文件位置
                  </button>
                  <div className="menu-sep" />
                  <ConfirmMenuDeleteItem
                    resetKey={p.id}
                    onConfirm={() => { setMenuFor(null); removeProject(p.id, true) }}
                  />
                </div>
              )}
            </div>
            )}
            {!sidebarCollapsed && expanded === p.id && (
              <div className="module-tree">
                <button className={`tree-row${module === 'knowledge' ? ' active' : ''}`} onClick={() => setModule('knowledge')}>知识库</button>
                <button className={`tree-row${module === 'tasks' ? ' active' : ''}`} onClick={() => setModule('tasks')}>任务清单</button>
                <button className={`tree-row${module === 'versions' ? ' active' : ''}`} onClick={() => setModule('versions')}>版本迭代</button>
              </div>
            )}
          </div>
        ))}
      </div>
        </aside>
      )}

    {/* ── 模块内容 ── */}
    <main className="content-area">
      <div
        className={`module-body${(taskEditor && module === 'tasks') || (module === 'versions' && selectedVersionId) || (module === 'inspirations' && insDrawerOpen) ? ' body-pushed' : ''}`}
        style={
          taskEditor && module === 'tasks'
            ? { paddingRight: taskDrawerWidth + 30 }
            : module === 'inspirations' && insDrawerOpen
              ? { paddingRight: 515 }
              : undefined
        }
        onClick={(event) => {
          // 点击内容区空白处关闭右侧详情面板
          if (!taskEditor || module !== 'tasks') return
          const target = event.target as HTMLElement
          if (target.closest('.task-row, .menu, .popover-layer, .task-drawer, .task-create, button, input, textarea, select, a, [role="button"]')) return
          setTaskEditor(null)
        }}
      >
        {module === 'settings' ? (
            <div className="settings-content">
              {setSection === 'general' && (
                <>
                  <h4>常规</h4>
                  <div className="set-caption">启动</div>
                  <div className="set-group">
                    <div className="set-item">
                      <div><div className="t">启动时打开</div><div className="d">应用启动后默认进入的模块</div></div>
                      <Select
                        value={startModule}
                        options={[
                          { value: 'home', label: '项目首页' },
                          { value: 'knowledge', label: '知识库' },
                        ]}
                        onChange={(next) => {
                          const value = next === 'knowledge' ? 'knowledge' : 'home'
                          setStartModule(value)
                          localStorage.setItem('fb.startModule', value)
                        }}
                      />
                    </div>
                    <div className="set-item">
                      <div><div className="t">应用语言</div><div className="d">应用界面语言</div></div>
                      <Select value="zh-CN" options={[{ value: 'zh-CN', label: '简体中文' }]} disabled title="更多语言后续支持" />
                    </div>
                  </div>
                </>
              )}
              {setSection === 'appearance' && (
                <>
                  <h4>外观</h4>
                  <div className="set-caption">视觉风格</div>
                  <div className="set-group">
                    <div className="set-item">
                      <div><div className="t">模式</div></div>
                      <div className="mode-cards">
                        {([['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']] as const).map(([id, label]) => (
                          <button
                            key={id}
                            className={`mode-card${appearance === id ? ' active' : ''}`}
                            onClick={() => setAppearance(id)}
                            title={label}
                          >
                            <span className="mode-thumb" data-mode={id}>
                              <i className="t-rail" /><i className="t-panel" /><i className="t-body" />
                            </span>
                            <span className="mode-label">{label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="set-caption">主题</div>
                  <div className="set-group">
                    <div className="set-item">
                      <div><div className="t">主题</div></div>
                      <Select value="builtin" options={[{ value: 'builtin', label: '内置（默认）' }]} disabled />
                    </div>
                    <div className="set-item">
                      <div><div className="t">强调色</div></div>
                      <span className="set-value"><i className="swatch" style={{ background: 'var(--ink)' }} />默认</span>
                    </div>
                    <div className="set-item">
                      <div><div className="t">背景</div></div>
                      <span className="set-value">
                        <i className="swatch" style={{ background: 'var(--surface)' }} />
                        {isDark ? '#232325' : '#FFFFFF'}
                      </span>
                    </div>
                    <div className="set-item">
                      <div><div className="t">前景</div></div>
                      <span className="set-value">
                        <i className="swatch" style={{ background: 'var(--ink)' }} />
                        {isDark ? '#F2F2F2' : '#1A1C1F'}
                      </span>
                    </div>
                    <div className="set-item">
                      <div><div className="t">字体</div></div>
                      <Select value="system" options={[{ value: 'system', label: '系统' }]} disabled />
                    </div>
                  </div>
                </>
              )}
              {setSection === 'storage' && (
                <>
                  <h4>存储</h4>
                  <div className="set-caption">本机数据</div>
                  <div className="set-group">
                    <div className="set-item">
                      <div><div className="t">存储引擎</div><div className="d">项目与任务数据的持久化方式</div></div>
                      <strong className="v">{info?.storage === 'memory' ? '内存（临时）' : 'SQLite（本地持久化）'}</strong>
                    </div>
                    <div className="set-item set-item-path">
                      <div className="set-item-path-main">
                        <div className="t">数据库路径</div>
                        <code className="set-path set-path-inline" title={info?.dbPath}>{info?.dbPath ?? '—'}</code>
                      </div>
                      <button
                        className="set-btn"
                        onClick={() => window.desktopApi?.app.revealDataFile().catch(() => undefined)}
                      >打开文件位置</button>
                    </div>
                    <div className="set-item">
                      <div><div className="t">数据文件夹</div><div className="d">在访达中打开数据所在目录</div></div>
                      <button className="set-btn" onClick={() => window.desktopApi?.app.openDataFolder().catch(() => undefined)}>打开</button>
                    </div>
                  </div>
                  <div className="set-caption">危险操作</div>
                  <div className="set-group">
                    <div className="set-item">
                      <div><div className="t">清空全部项目数据</div><div className="d">删除所有项目、需求、BUG 与版本记录，不可恢复</div></div>
                      <button className="set-btn" onClick={resetAllData}>清空</button>
                    </div>
                  </div>
                </>
              )}
              {setSection === 'mcp' && (
                <>
                  <h4>MCP 开放</h4>
                  <p className="set-hint">
                    开启后，Agent（Claude Desktop、Cursor 等）可以通过 MCP 协议读取与编辑本机知识库。
                    服务以 stdio 方式由客户端拉起，不监听任何端口，数据不出本机。
                  </p>

                  <div className="set-caption">开关</div>
                  <div className="set-group">
                    <div className="set-item">
                      <div>
                        <div className="t">启用 MCP 服务</div>
                        <div className="d">关闭后客户端启动 MCP 会被直接拒绝</div>
                      </div>
                      <Switch
                        checked={mcpInfo?.enabled ?? false}
                        onChange={(next) => {
                          window.desktopApi?.mcp.setConfig({ enabled: next }).then(loadMcp)
                        }}
                      />
                    </div>
                    <div className="set-item">
                      <div>
                        <div className="t">允许写入</div>
                        <div className="d">开启后 Agent 可新建文档、覆盖写入与追加内容；关闭时仅只读</div>
                      </div>
                      <Switch
                        checked={mcpInfo?.allowWrite ?? false}
                        disabled={!mcpInfo?.enabled}
                        onChange={(next) => {
                          window.desktopApi?.mcp.setConfig({ allowWrite: next }).then(loadMcp)
                        }}
                      />
                    </div>
                  </div>

                  <div className="set-caption">客户端配置</div>
                  <div className="set-group">
                    <div className="set-item set-item-path">
                      <div className="set-item-path-main">
                        <div className="t">启动命令</div>
                        <code className="set-path set-path-inline" title={mcpCommandText}>
                          {mcpCommandText || '—'}
                        </code>
                      </div>
                      <button
                        className="set-btn"
                        onClick={() => { navigator.clipboard?.writeText(mcpConfigJson).catch(() => undefined) }}
                      >复制 JSON</button>
                    </div>
                    <div className="set-item">
                      <div>
                        <div className="t">配置文件</div>
                        <div className="d">开关状态保存在此处，Agent 启动时读取</div>
                      </div>
                      <code className="set-path" title={mcpInfo?.configPath}>{mcpInfo?.configPath ?? '—'}</code>
                    </div>
                  </div>

                  <div className="set-caption">可用工具（{mcpInfo?.tools.length ?? 0}）</div>
                  <div className="mcp-group-tabs">
                    <button
                      className={`mcp-group-tab${mcpGroup === 'all' ? ' active' : ''}`}
                      onClick={() => setMcpGroup('all')}
                    >
                      全部<span>{mcpInfo?.tools.length ?? 0}</span>
                    </button>
                    {(mcpInfo?.groups ?? []).map((group) => {
                      const count = (mcpInfo?.tools ?? []).filter((tool) => tool.group === group.id).length
                      if (count === 0) return null
                      return (
                        <button
                          key={group.id}
                          className={`mcp-group-tab${mcpGroup === group.id ? ' active' : ''}`}
                          onClick={() => setMcpGroup(group.id)}
                        >
                          {group.label}<span>{count}</span>
                        </button>
                      )
                    })}
                  </div>
                  {(mcpInfo?.groups ?? []).map((group) => {
                    if (mcpGroup !== 'all' && mcpGroup !== group.id) return null
                    const tools = (mcpInfo?.tools ?? []).filter((tool) => tool.group === group.id)
                    if (tools.length === 0) return null
                    return (
                      <div className="mcp-tool-group" key={group.id}>
                        <div className="mcp-group-head">
                          <span>{group.label}</span>
                          <span className="mcp-group-count">{tools.length}</span>
                        </div>
                        <div className="mcp-group-box">
                        {tools.map((tool) => {
                          const expanded = mcpToolOpen === tool.name
                          return (
                            <div key={tool.name} className="set-item mcp-tool">
                              <div
                                className="mcp-tool-head"
                                role="button"
                                tabIndex={0}
                                onClick={() => setMcpToolOpen(expanded ? null : tool.name)}
                                onKeyDown={(event) => { if (event.key === 'Enter') setMcpToolOpen(expanded ? null : tool.name) }}
                              >
                                <div>
                                  <div className="t">{tool.name}</div>
                                  <div className="d">{tool.description}</div>
                                </div>
                                <span className={`mcp-tag${tool.write ? ' write' : ''}`}>{tool.write ? '写入' : '只读'}</span>
                              </div>
                              {expanded && (
                                <div className="mcp-tool-detail">
                                  <div className="mcp-tool-detail-row">
                                    <span className="k">权限</span>
                                    <span>{tool.write ? '写入：需在上方开启「允许写入」后可用，写操作会实际修改数据' : '只读：仅查询，不修改任何数据'}</span>
                                  </div>
                                  <div className="mcp-tool-detail-row">
                                    <span className="k">参数</span>
                                    {(tool.params?.length ?? 0) === 0
                                      ? <span>无参数</span>
                                      : (
                                        <div className="mcp-tool-params">
                                          {tool.params!.map((param) => (
                                            <div key={param.name} className="mcp-tool-param">
                                              <code>{param.name}{param.required ? ' *' : ''}</code>
                                              <span>{param.description}</span>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                  </div>
                                </div>
                              )}
                            </div>
                          )
                        })}
                        </div>
                      </div>
                    )
                  })}
                </>
              )}

              {setSection === 'about' && (
                <>
                  <h4>关于</h4>
                  <div className="set-caption">应用信息</div>
                  <div className="set-group">
                    <div className="set-item">
                      <div><div className="t">应用</div><div className="d">FishBone · 个人开发项目管理</div></div>
                      <strong className="v">v{info?.version ?? '0.1.0'}</strong>
                    </div>
                    <div className="set-item">
                      <div><div className="t">运行时</div><div className="d">Electron + React</div></div>
                      <strong className="v">Electron {info?.electron ?? '—'}</strong>
                    </div>
                    <div className="set-item">
                      <div><div className="t">知识库</div><div className="d">Obsidian Vault 在各项目的知识库页连接</div></div>
                      <button className="set-btn" onClick={() => { setModule('knowledge') }}>前往</button>
                    </div>
                  </div>

                  <div className="set-caption">开源信息</div>
                  <div className="set-group">
                    <div className="set-item">
                      <div>
                        <div className="t">开源协议</div>
                        <div className="d">FishBone Non-Commercial License v1.0 · 禁止商用，商用请联系作者授权</div>
                      </div>
                      <button
                        className="set-btn"
                        onClick={() => window.desktopApi?.app.openUrl('https://github.com/taokoplay/FishBone/blob/main/LICENSE').catch(() => undefined)}
                      >查看协议</button>
                    </div>
                    <div className="set-item">
                      <div>
                        <div className="t">仓库地址</div>
                        <div className="d">github.com/taokoplay/FishBone</div>
                      </div>
                      <button
                        className="set-btn"
                        onClick={() => window.desktopApi?.app.openUrl('https://github.com/taokoplay/FishBone').catch(() => undefined)}
                      >打开仓库</button>
                    </div>
                  </div>
                </>
              )}
            </div>
        ) : needProject ? (
          <Empty title="还没有项目" hint="点击左侧「＋ 新项目」开始" />
        ) : module === 'home' ? (
          <div className="home">
            <div className="home-head">
              <div className="home-icon">
                {active?.icon?.startsWith('data:')
                  ? <img src={active.icon} alt="" />
                  : ((active?.icon?.trim() || active?.name.slice(0, 1)) || '项')}
              </div>
              <div className="home-title">
                <h2>{active?.name}</h2>
                <p>{active?.description?.trim() || '暂无简介'}</p>
              </div>
            </div>
            <div className="stat-row">
              <button className="stat-card" onClick={() => { setModule('tasks'); setTaskTab('requirements') }}>
                <strong>{reqs.length}</strong><span>需求</span>
                <em>{reqs.filter((r) => !/已完成|done/i.test(r.status ?? '')).length} 条待处理</em>
              </button>
              <button className="stat-card" onClick={() => { setModule('tasks'); setTaskTab('bugs') }}>
                <strong>{bugs.length}</strong><span>BUG</span>
                <em>{bugs.filter((b) => !/已解决|resolved|verified/i.test(b.status ?? '')).length} 条未解决</em>
              </button>
              <button className="stat-card" onClick={() => setModule('versions')}>
                <strong>{vers.length}</strong><span>版本</span>
                <em>{vers[0] ? `最新 v${vers[0].version}` : '尚未创建'}</em>
              </button>
            </div>
            <div className="home-quick">
              <button onClick={() => setModule('knowledge')}>打开知识库</button>
              <button onClick={() => setModule('tasks')}>打开任务清单</button>
              <button onClick={() => setModule('versions')}>查看版本迭代</button>
            </div>
          </div>
        ) : module === 'knowledge' ? (
          active ? (
            <KnowledgePanel
              project={active}
              onProjectPatch={(patch) => {
                setProjects((all) => all.map((p) => (p.id === active.id ? { ...p, ...patch } : p)))
              }}
              onSetupFolder={(target) => relocateProjectFolder(target)}
              focusPath={focusDocPath}
              onFocusConsumed={() => setFocusDocPath(null)}
            />
          ) : <Empty title="请先选择项目" hint="知识库按项目绑定 Vault" />
        ) : module === 'tasks' ? (
          <>
            <div className="task-bar">
              <div className="task-tabs">
                <button
                  className={taskTab === 'requirements' ? 'active' : ''}
                  onClick={() => { setTaskTab('requirements'); setTaskEditor(null) }}
                >需求<span className="tab-count">{reqs.length}</span></button>
                <button
                  className={taskTab === 'bugs' ? 'active' : ''}
                  onClick={() => { setTaskTab('bugs'); setTaskEditor(null) }}
                >BUG<span className="tab-count">{bugs.length}</span></button>
              </div>
              <button
                className="task-create"
                onClick={() => setTaskEditor({ kind: taskTab, row: null })}
              >
                ＋ 新建{taskTab === 'bugs' ? ' BUG' : '需求'}
              </button>
            </div>
            <WorkList
              rows={taskTab === 'requirements' ? reqs : bugs}
              kind={taskTab}
              tagLibrary={taskMeta.tags}
              owner={localUser?.name}
              ownerInitial={localUser?.initial}
              onEdit={(row) => setTaskEditor({ kind: taskTab, row: row as TaskRow })}
              onDelete={(row) => removeTask(taskTab, row as TaskRow)}
            />
            {taskEditor && activeProject && (
              <TaskEditor
                key={`${taskEditor.kind}-${taskEditor.row?.id ?? 'new'}`}
                open
                kind={taskEditor.kind}
                meta={taskMeta}
                onMetaChange={(next) => {
                  setTaskMeta(next)
                  if (activeProject) saveTaskMeta(activeProject, next)
                }}
                row={taskEditor.row}
                versions={vers.map((v) => ({ id: v.id, version: v.version, statusLabel: VERSION_STATUS_LABELS[v.status] }))}
                projectTypes={active?.types ?? []}
                busy={taskBusy}
                width={taskDrawerWidth}
                onWidthChange={setTaskDrawerWidth}
                onWidthCommit={(w) => localStorage.setItem('fb.taskDrawerWidth', String(w))}
                onClose={() => setTaskEditor(null)}
                onSubmit={(input) => saveTask(taskEditor.kind, taskEditor.row, input)}
              />
            )}
          </>
        ) : module === 'versions' ? (
          activeProject && (
            <VersionPanel
              projectId={activeProject}
              containers={vers}
              reqs={reqs}
              bugs={bugs}
              selectedId={selectedVersionId}
              onSelect={setSelectedVersionId}
              onChanged={() => reloadAll(activeProject)}
            />
          )
        ) : module === 'inspirations' ? (
          <InspirationPanel
            projects={projects}
            rows={insRows}
            dateFilter={insDate}
            tagFilter={insTag}
            extraTags={insExtraTags}
            onDrawerChange={setInsDrawerOpen}
            onChanged={() => {
              window.desktopApi?.inspirations.list().then(setInsRows).catch(() => undefined)
              if (activeProject) loadTasks(activeProject)
            }}
          />
        ) : (
          (() => {
            const items: Array<{ type: string; title?: string; date?: string; status?: string }> = [
              ...reqs.map((r) => ({ type: '需求', title: r.title, date: r.updateTime ?? r.createTime, status: r.status })),
              ...bugs.map((b) => ({ type: 'BUG', title: b.title, date: b.updateTime ?? b.createTime, status: b.status })),
              ...vers.map((v) => ({ type: '版本', title: `v${v.version}`, date: v.updatedAt ?? v.createdAt, status: VERSION_STATUS_LABELS[v.status] })),
            ].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
            return items.length === 0
              ? <Empty title="暂无动态" hint="需求、BUG 与版本的变动会汇总在这里" />
              : <div className="row-list">{items.map((it, i) => (
                <article key={i} className="work-row slim">
                  <div className="work-top"><span className="work-title"><span className="tag-type">{it.type}</span>{it.title ?? '—'}</span><span className="meta">{day(it.date)}</span></div>
                </article>
              ))}</div>
          })()
        )}
      </div>
    </main>
    </div>

    {/* ── 项目文件夹状态提示（未设置 / 丢失 / 缺少配置文件） ── */}
    <Modal
      open={folderIssue !== null}
      title={
        folderIssue?.status === 'unset'
          ? '未设置项目文件夹'
          : folderIssue?.status === 'missing'
            ? '项目文件夹不存在'
            : '项目文件夹缺少配置文件'
      }
      onClose={() => folderIssue && dismissFolderIssue(folderIssue.project)}
      footer={<>
        <ConfirmDeleteButton
          resetKey={folderIssue?.project.id ?? ''}
          onConfirm={() => {
            const target = folderIssue?.project
            setFolderIssue(null)
            if (target) removeProject(target.id, true)
          }}
        />
        {folderIssue?.status === 'missing' && (
          <button className="btn-soft" onClick={() => folderIssue && recreateProjectFolder(folderIssue.project)}>原地重建</button>
        )}
        {folderIssue?.status === 'incomplete' && (
          <button className="btn-soft" onClick={() => folderIssue && initProjectFolder(folderIssue.project)}>写入配置文件</button>
        )}
        {folderIssue?.status === 'unset' && (
          <button className="btn-soft" onClick={() => folderIssue && createDefaultFolder(folderIssue.project)}>创建默认文件夹</button>
        )}
        {folderIssue?.status !== 'unset' && (
          <button className="btn-ghost" onClick={() => folderIssue && clearProjectFolder(folderIssue.project)}>移除无效目录</button>
        )}
        <button className="btn-primary" onClick={() => folderIssue && relocateProjectFolder(folderIssue.project)}>选择文件夹</button>
      </>}
    >
      <p className="modal-text">
        项目「{folderIssue?.project.name}」
        {folderIssue?.status === 'unset' ? '还没有指定项目文件夹，默认将创建在：' : '的文件夹：'}
      </p>
      <code className="modal-path">{folderIssuePath || '（正在读取系统文档目录…）'}</code>
      <p className="modal-text muted">
        {folderIssue?.status === 'unset'
          ? '项目文件夹用于存放该项目的文档、图标与配置文件（.fishbone）。可以在系统「文档」下创建默认文件夹，或自行选择位置。'
          : folderIssue?.status === 'missing'
            ? '该文件夹已不存在。可以重新选择位置、在原地重新创建空文件夹，或仅移除这条无效路径记录（项目与数据都会保留）。'
            : '文件夹存在，但没有找到 FishBone 的项目配置文件（.fishbone/project.json），可能不是本项目的文件夹或配置被删除。可以写入配置文件把它纳入管理，或改选其他文件夹。'}
      </p>
    </Modal>

    <GlobalSearch
      open={globalSearchOpen}
      project={active}
      onClose={() => setGlobalSearchOpen(false)}
      onOpen={(target) => {
        setGlobalSearchOpen(false)
        if (!active) return
        if (target.scope === 'knowledge') {
          setFocusDocPath(target.id)
          setModule('knowledge')
          return
        }
        if (target.scope === 'versions') { setSelectedVersionId(target.id); setModule('versions'); return }
        setTaskTab(target.scope === 'bugs' ? 'bugs' : 'requirements')
        setModule('tasks')
      }}
    />

    {/* ── 项目弹窗（公共 Modal 组件） ── */}
    <Modal
      open={modalMode !== null}
      title={modalMode === 'edit' ? '编辑项目' : '新建项目'}
      onClose={() => setModalMode(null)}
      footer={<>
        <button className="btn-ghost" onClick={() => setModalMode(null)}>取消</button>
        <button className="btn-primary" disabled={!form.name.trim()} onClick={submitForm}>
          {modalMode === 'edit' ? '保存' : '创建项目'}
        </button>
      </>}
    >
      <div className="field">
        <label>项目名称</label>
        <input
          ref={nameRef}
          value={form.name}
          placeholder="例如：FishBone"
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) submitForm() }}
        />
      </div>

      <div className="field">
        <label>保存目录</label>
        <div className="dir-row">
          <input readOnly value={form.directory} placeholder="默认存放在应用数据目录" />
          <button className="btn-soft" onClick={() => {
            window.desktopApi?.dialog.pickDirectory().then((dir) => {
              if (dir) setForm((f) => ({ ...f, directory: dir }))
            }).catch(() => undefined)
          }}>选择</button>
          {form.directory && (
            <button className="btn-soft" onClick={() => setForm((f) => ({ ...f, directory: '' }))}>清除</button>
          )}
        </div>
        <span className="hint">
          {dirPreview
            ? `项目文件夹：${dirPreview}${form.name.trim() ? '（不存在会自动创建）' : ''}`
            : '默认创建在系统「文档」目录下'}
        </span>
      </div>

      <div className="field">
        <label>项目图标</label>
        <div className="icon-drop-row">
          <div
            className={`icon-drop${dragOver ? ' over' : ''}`}
            role="button"
            tabIndex={0}
            onClick={pickIcon}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickIcon() } }}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); dropIcon(e.dataTransfer.files?.[0]) }}
          >
            {form.iconImage
              ? <img src={form.iconImage} alt="" />
              : <span className="icon-char">{form.name.trim().slice(0, 1) || '项'}</span>}
          </div>
          <div className="icon-drop-hint">
            <strong>点击或拖入图片</strong>
            <span>支持 PNG / JPG / WebP / SVG，≤512 KB</span>
            <span>不传图时使用项目名称首字</span>
            {form.iconImage && (
              <button
                className="btn-soft"
                onClick={(e) => { e.stopPropagation(); setForm((f) => ({ ...f, iconImage: '' })) }}
              >移除图片</button>
            )}
          </div>
        </div>
      </div>

      <div className="field">
        <label>项目简介</label>
        <textarea
          rows={3}
          value={form.desc}
          placeholder="一句话描述这个项目"
          onChange={(e) => setForm((f) => ({ ...f, desc: e.target.value }))}
        />
      </div>

      <div className="field">
        <label>项目类型（可多选）</label>
        <div className="type-chips">
          {PROJECT_TYPES.map((type) => {
            const on = form.types.includes(type)
            return (
              <button
                key={type}
                className={`type-chip${on ? ' on' : ''}`}
                onClick={() => setForm((f) => ({
                  ...f,
                  types: on ? f.types.filter((x) => x !== type) : [...f.types, type],
                }))}
              >{type}</button>
            )
          })}
        </div>
      </div>

      {formError && <div className="form-error">{formError}</div>}
    </Modal>
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)
