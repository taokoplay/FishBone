import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { ReleaseVersionWithBuilds, VersionBuild, VersionBuildKind } from '../../../shared/models'
import { VERSION_BUILD_KIND_LABELS, VERSION_STATUS_LABELS, buildDisplayName } from '../../../shared/models'
import type { TaskInput } from '../../../shared/desktop-api'
import { Modal } from '../Modal'
import { Select } from '../common/Select'
import { Badge, Empty, day, type WorkRow } from '../common/ui'

/**
 * 版本迭代 · 两层模型界面
 * 列表 = 分组式（组头 = 正式版本，色点 = 状态；组内表格 = 内测/公测记录）。
 * 点击组头 / 子行统一打开右侧抽屉（任务清单同款）：抽屉内是「当前对象自己的字段内容」，
 * 版本抽屉再往下才是子版本（发布记录）清单。规则见 04-development/版本迭代-数据字典.md。
 */

export interface VersionOption {
  id: string
  version: string
  statusLabel: string
}

interface Props {
  projectId: string
  containers: ReleaseVersionWithBuilds[]
  reqs: WorkRow[]
  bugs: WorkRow[]
  selectedId: string | null
  onSelect: (id: string | null) => void
  /** 任何数据变更后由父级重新加载（版本 + 需求 + BUG） */
  onChanged: () => void
}

const KIND_OPTIONS: Array<[VersionBuildKind, string]> = [
  ['internal', '内测'],
  ['beta', '公测'],
  ['production', '正式'],
]

const api = () => window.desktopApi

/** 容器是否还允许改动范围 / 追加发布记录 */
const TABS: Array<[string, string]> = [
  ['all', '全部'],
  ['open', '进行中'],
  ['released', '已发布'],
  ['deprecated', '已废弃'],
] as const

const cnDate = (iso?: string | null) => {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`
}

const nowIso = () => new Date().toISOString()

type Drawer =
  | { kind: 'version'; containerId: string; creating?: boolean }
  | { kind: 'build'; versionId: string; build: VersionBuild | null }

/* ── 行内「更多」菜单：编辑 / 标记已发布 / 废弃 / 删除 ── */
function RowMenu({
  container, onAction,
}: {
  container: ReleaseVersionWithBuilds
  onAction: (action: 'edit' | 'release' | 'deprecate' | 'delete') => void
}) {
  const [open, setOpen] = useState(false)
  const [arming, setArming] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) { setOpen(false); setArming(false) }
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); setArming(false) }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const close = () => { setOpen(false); setArming(false) }

  return (
    <div className="task-row-menu" ref={wrapRef}>
      <button
        className="task-more"
        title="更多"
        onClick={(event) => { event.stopPropagation(); setOpen((v) => { if (v) setArming(false); return !v }) }}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" />
        </svg>
      </button>
      {open && (
        <div className="menu task-row-menu-panel">
          <button className="menu-item" onClick={() => { close(); onAction('edit') }}>编辑</button>
          {container.status !== 'released' && container.status !== 'deprecated' && (
            <button className="menu-item" onClick={() => { close(); onAction('release') }}>标记已发布</button>
          )}
          {container.status !== 'deprecated' && (
            <button className="menu-item" onClick={() => { close(); onAction('deprecate') }}>废弃</button>
          )}
          <button
            className={`menu-item danger${arming ? ' arming' : ''}`}
            onClick={() => {
              if (!arming) { setArming(true); return }
              close()
              onAction('delete')
            }}
          >
            删除{arming ? '（再点确认）' : ''}
          </button>
        </div>
      )}
    </div>
  )
}

export function VersionPanel({ projectId, containers, reqs, bugs, selectedId, onSelect, onChanged }: Props) {
  const [tab, setTab] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [newestFirst, setNewestFirst] = useState(true)

  /** 抽屉：kind=version 看版本自身内容；kind=build 看某个测试包 */
  const [drawer, setDrawer] = useState<Drawer | null>(null)
  // 版本草稿
  const [vVersion, setVVersion] = useState('')
  const [vPlanned, setVPlanned] = useState('')
  const [vError, setVError] = useState('')
  const [vBusy, setVBusy] = useState(false)
  // 发布记录草稿（内测/公测的类型、Build、发布时间可修正）
  const [bKind, setBKind] = useState<VersionBuildKind>('internal')
  const [bNumber, setBNumber] = useState('1')
  const [bDate, setBDate] = useState('')
  const [bUrl, setBUrl] = useState('')
  const [bBusy, setBBusy] = useState(false)

  const [notesDraft, setNotesDraft] = useState<string | null>(null)
  const [notesBusy, setNotesBusy] = useState(false)
  const [scopeTab, setScopeTab] = useState<'reqs' | 'bugs'>('reqs')
  const [scopeOpen, setScopeOpen] = useState(false)
  const [scopeQuery, setScopeQuery] = useState('')
  const [scopePicked, setScopePicked] = useState<Set<string>>(new Set())

  const alertRef = useRef<(message: string) => void>(() => undefined)
  alertRef.current = (message: string) => window.alert(message)

  const selected = containers.find((item) => item.id === selectedId) ?? null

  /* 抽屉指向的容器（创建中为空） */
  const drawerContainer = drawer
    ? containers.find((item) => item.id === (drawer.kind === 'version' ? drawer.containerId : drawer.versionId)) ?? null
    : null
  const drawerBuild = drawer?.kind === 'build' && drawer.build
    ? drawerContainer?.builds.find((build) => build.id === drawer.build!.id) ?? drawer.build
    : null

  /* 容器被删除后自动关抽屉 */
  useEffect(() => {
    if (drawer && !drawerContainer && !(drawer.kind === 'version' && drawer.creating)) setDrawer(null)
  }, [drawer, drawerContainer])

  const run = (action: Promise<unknown>, done?: () => void) => {
    action.then(() => { done?.(); onChanged() }).catch((error: Error) => alertRef.current(error.message || '操作失败'))
  }

  /* ── 抽屉开关 ── */
  const openVersion = (container: ReleaseVersionWithBuilds) => {
    onSelect(container.id)
    setVVersion(container.version)
    setVPlanned(container.plannedAt?.slice(0, 10) ?? '')
    setVError('')
    setNotesDraft(null)
    setDrawer({ kind: 'version', containerId: container.id })
  }

  const openCreate = () => {
    setVVersion('')
    setVPlanned('')
    setVError('')
    setNotesDraft(null)
    setDrawer({ kind: 'version', containerId: '', creating: true })
  }

  const openBuild = (versionId: string, build: VersionBuild | null) => {
    onSelect(versionId)
    setBKind(build?.kind ?? 'internal')
    setBNumber(String(build?.buildNumber ?? 1))
    setBUrl(build?.downloadUrl ?? '')
    setBDate((build?.releasedAt ?? nowIso()).slice(0, 10))
    setDrawer({ kind: 'build', versionId, build })
  }

  /* ── 列表：筛选 + 排序 ── */
  const counts = useMemo(() => ({
    all: containers.length,
    open: containers.filter((item) => item.status === 'testing').length,
    released: containers.filter((item) => item.status === 'released').length,
    deprecated: containers.filter((item) => item.status === 'deprecated').length,
  }), [containers])

  const rows = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    const filtered = containers.filter((container) => {
      if (tab === 'open' && container.status !== 'testing') return false
      if (tab === 'released' && container.status !== 'released') return false
      if (tab === 'deprecated' && container.status !== 'deprecated') return false
      if (keyword && !`v${container.version} ${container.notes ?? ''}`.toLowerCase().includes(keyword)) return false
      return true
    })
    return filtered.sort((a, b) =>
      newestFirst ? b.updatedAt.localeCompare(a.updatedAt) : a.updatedAt.localeCompare(b.updatedAt))
  }, [containers, tab, search, newestFirst])

  /* ── 版本：创建 / 保存 / 状态 / 删除 ── */
  const submitVersion = () => {
    if (!vVersion.trim()) { setVError('请填写版本号，例如 0.2.0'); return }
    if (drawer?.kind !== 'version') return
    setVBusy(true)
    if (drawer.creating) {
      api().versions.createContainer(projectId, { version: vVersion.trim(), plannedAt: vPlanned || undefined })
        .then((container) => {
          setDrawer({ kind: 'version', containerId: container.id })
          onSelect(container.id)
          setVError('')
          onChanged()
        })
        .catch((error: Error) => setVError(error.message || '创建失败'))
        .finally(() => setVBusy(false))
      return
    }
    const current = drawerContainer
    if (!current) { setVBusy(false); return }
    api().versions.updateContainer(current.id, { version: vVersion.trim(), plannedAt: vPlanned || undefined })
      .then(() => onChanged())
      .catch((error: Error) => setVError(error.message || '保存失败'))
      .finally(() => setVBusy(false))
  }

  const markReleased = (container: ReleaseVersionWithBuilds) => {
    if (!window.confirm(`确认将 v${container.version} 标记为已发布？发布后实际发布日期将自动记录。`)) return
    run(api().versions.updateContainer(container.id, { status: 'released', releaseAt: container.releaseAt ?? nowIso() }))
  }

  const deprecate = (container: ReleaseVersionWithBuilds) => {
    if (!window.confirm(`确认废弃 v${container.version}？仍关联的需求与 BUG 建议先结转。`)) return
    run(api().versions.updateContainer(container.id, { status: 'deprecated' }))
  }

  const removeContainer = (container: ReleaseVersionWithBuilds) => {
    if (!window.confirm(`删除版本 v${container.version}？其发布记录会一并删除，不可恢复。`)) return
    run(api().versions.removeContainer(container.id), () => {
      if (drawer && drawer.kind === 'version' && drawer.containerId === container.id) setDrawer(null)
      if (selectedId === container.id) onSelect(null)
    })
  }

  const onRowAction = (container: ReleaseVersionWithBuilds, action: 'edit' | 'release' | 'deprecate' | 'delete') => {
    if (action === 'edit') openVersion(container)
    else if (action === 'release') markReleased(container)
    else if (action === 'deprecate') deprecate(container)
    else removeContainer(container)
  }

  /* ── 发布记录 ── */
  const submitBuild = () => {
    if (drawer?.kind !== 'build') return
    const releasedAt = bDate ? new Date(`${bDate}T00:00:00`).toISOString() : undefined
    setBBusy(true)
    if (drawer.build) {
      api().versions.updateBuild(drawer.build.id, {
        kind: bKind,
        buildNumber: Math.max(1, Math.round(parseFloat(bNumber) || 1)),
        releasedAt: bDate ? new Date(`${bDate}T00:00:00`).toISOString() : undefined,
        downloadUrl: bUrl.trim() || undefined,
      })
        .then(() => onChanged())
        .catch((error: Error) => alertRef.current(error.message || '保存失败'))
        .finally(() => setBBusy(false))
      return
    }
    api().versions.addBuild({
      versionId: drawer.versionId,
      kind: bKind,
      downloadUrl: bUrl.trim() || undefined,
      releasedAt,
    })
      .then(() => { setDrawer(null); onChanged() })
      .catch((error: Error) => alertRef.current(error.message || '发布失败'))
      .finally(() => setBBusy(false))
  }

  const removeBuild = (container: ReleaseVersionWithBuilds, build: VersionBuild) => {
    const name = buildDisplayName(container.version, build.kind, build.buildNumber)
    if (!window.confirm(`删除发布记录 ${name}？`)) return
    run(api().versions.removeBuild(build.id), () => {
      if (drawer?.kind === 'build' && drawer.build?.id === build.id) setDrawer(null)
    })
  }

  /* ── 范围：添加 / 结转 / 验证 ── */
  const unassignedReqs = useMemo(() => reqs.filter((row) => !row.versionId), [reqs])
  const unassignedBugs = useMemo(() => bugs.filter((row) => !row.versionId), [bugs])
  const scopeMatches = (row: WorkRow) => !scopeQuery.trim() || row.title.toLowerCase().includes(scopeQuery.trim().toLowerCase())

  const openScopePicker = () => {
    setScopeQuery('')
    setScopePicked(new Set())
    setScopeOpen(true)
  }

  const togglePicked = (id: string) => {
    setScopePicked((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const submitScope = () => {
    if (drawer?.kind !== 'version') return
    const requirementIds = unassignedReqs.filter((row) => scopePicked.has(row.id)).map((row) => row.id)
    const bugIds = unassignedBugs.filter((row) => scopePicked.has(row.id)).map((row) => row.id)
    if (requirementIds.length === 0 && bugIds.length === 0) { setScopeOpen(false); return }
    run(api().versions.transferItems({ requirementIds, bugIds, targetVersionId: drawer.containerId }), () => setScopeOpen(false))
  }

  const transferRow = (row: WorkRow, targetVersionId: string) => {
    const label = targetVersionId
      ? `结转到 v${containers.find((item) => item.id === targetVersionId)?.version ?? ''}？`
      : '退回未分配池？'
    if (!window.confirm(`${label}\n「${row.title}」`)) return
    const isBug = bugs.some((item) => item.id === row.id)
    run(api().versions.transferItems({
      requirementIds: isBug ? [] : [row.id],
      bugIds: isBug ? [row.id] : [],
      targetVersionId: targetVersionId || null,
    }))
  }

  const verifyBug = (row: WorkRow) => {
    if (!window.confirm(`确认「${row.title}」在对应包上验证通过？`)) return
    const input: TaskInput = {
      title: row.title,
      source: row.source,
      description: row.description,
      status: 'verified',
      category: row.category,
      tags: row.tags,
      versionId: row.versionId,
      projectTypes: row.projectTypes,
      acceptance: row.acceptance,
      severity: row.severity ?? 'major',
      environment: row.environment,
      reproSteps: row.reproSteps,
      expected: row.expected,
      actual: row.actual,
    }
    run(api().bugs.update(row.id, input))
  }

  /* ── 汇总更新内容 ── */
  const generateNotes = async (container: ReleaseVersionWithBuilds) => {
    try {
      const draft = await api().versions.generateChangelog(container.id)
      const sections: Array<[string, string[]]> = [['新增', draft.added], ['优化', draft.improved], ['修复', draft.fixed]]
      const text = sections
        .filter(([, items]) => items.length > 0)
        .map(([title, items]) => [`${title}`, ...items.map((item) => `- ${item}`)].join('\n'))
        .join('\n\n')
      if (container.notes?.trim() && container.notes.trim() !== text.trim()) {
        if (!window.confirm('已有手动编辑过的更新内容，覆盖为自动生成的草稿？')) return
      }
      setNotesDraft(text || '暂无可生成的条目')
    } catch (error) {
      alertRef.current((error as Error).message || '生成失败')
    }
  }

  const saveNotes = () => {
    if (!drawerContainer || notesDraft === null) return
    setNotesBusy(true)
    api().versions.updateContainer(drawerContainer.id, { notes: notesDraft })
      .then(() => { setNotesDraft(null); onChanged() })
      .catch((error: Error) => alertRef.current(error.message || '保存失败'))
      .finally(() => setNotesBusy(false))
  }

  const transferTargets = (current: ReleaseVersionWithBuilds) =>
    containers.filter((item) => item.id !== current.id)

  const scopeRows = drawerContainer && drawer?.kind === 'version'
    ? (scopeTab === 'reqs'
      ? reqs.filter((row) => row.versionId === drawerContainer.id)
      : bugs.filter((row) => row.versionId === drawerContainer.id))
    : []


  return (
    <>
      {/* ── 顶栏：标签页 + 新建版本 ── */}
      <div className="task-bar">
        <div className="task-tabs">
          {TABS.map(([value, label]) => (
            <button key={value} className={tab === value ? 'active' : ''} onClick={() => setTab(value)}>
              {label}<span className="tab-count">{counts[value as keyof typeof counts]}</span>
            </button>
          ))}
        </div>
        <button className="task-create" onClick={openCreate}>＋ 新建版本</button>
      </div>

      {/* ── 版本列表：任务清单同款表格；版本行首带状态圈，下方为关联的内测/公测子行 ── */}
      {containers.length === 0 ? (
        <Empty title="还没有版本" hint="创建版本后，从未分配池勾选需求与 BUG" />
      ) : (
        <div className="task-table ver-table">
          <div className="task-filters">
            <div className="task-search">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
              </svg>
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="搜索版本号 / 更新内容"
              />
              {search && (
                <button type="button" className="task-search-clear" title="清空" onClick={() => setSearch('')}>×</button>
              )}
            </div>
            {search && (
              <button type="button" className="task-filter-clear" onClick={() => setSearch('')}>清空筛选</button>
            )}
          </div>

          <div className="task-head">
            <span className="task-col-title">版本</span>
            <span className="task-col-assoc">关联</span>
            <span className="task-col-status">状态</span>
            <span className="task-col-created">计划发布</span>
            <button className="task-col-access" onClick={() => setNewestFirst((v) => !v)}>
              更新时间 <span className="task-sort">{newestFirst ? '↓' : '↑'}</span>
            </button>
            <span className="task-col-actions" />
          </div>

          {rows.map((container) => {
            const testBuilds = container.builds.filter((build) => build.kind !== 'production')
            const prodBuild = container.builds.find((build) => build.kind === 'production')
            return (
              <Fragment key={container.id}>
                {/* 正式版本行：行首状态圈 */}
                <div
                  className="task-row ver-row"
                  onClick={() => openVersion(container)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(event) => { if (event.key === 'Enter') openVersion(container) }}
                >
                  <div className="task-col-title">
                    <span className={`ver-dot ${container.status}`} title={VERSION_STATUS_LABELS[container.status]} />
                    <div className="task-title-main">
                      <div className="task-title-line">
                        <span className="task-title">v{container.version}</span>
                      </div>
                      {container.notes && (
                        <div className="task-desc" title={container.notes}>
                          {container.notes.replace(/[#*`>\[\]]/g, '').trim()}
                        </div>
                      )}
                      <div className="task-chips">
                        {testBuilds.length > 0 && <span className="task-chip">测试 {testBuilds.length}</span>}
                        {prodBuild && <span className="task-chip category">正式 {day(prodBuild.releasedAt)}</span>}
                      </div>
                    </div>
                  </div>
                  <div className="task-col-assoc">
                    <span className="task-chip" title={`需求 ${container.requirementCount} · BUG ${container.bugCount}`}>
                      需求 {container.requirementCount} · BUG {container.bugCount}
                    </span>
                  </div>
                  <div className="task-col-status"><span className="task-status">{VERSION_STATUS_LABELS[container.status]}</span></div>
                  <div className="task-col-created">{day(container.plannedAt)}</div>
                  <div className="task-col-access">{cnDate(container.updatedAt)}</div>
                  <div className="task-col-actions">
                    <RowMenu container={container} onAction={(action) => onRowAction(container, action)} />
                  </div>
                </div>
                {/* 内测 / 公测子行 */}
                {testBuilds.map((build) => (
                  <div
                    className="task-row ver-build-row"
                    key={build.id}
                    onClick={() => openBuild(container.id, build)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(event) => { if (event.key === 'Enter') openBuild(container.id, build) }}
                  >
                    <div className="task-col-title">
                      <div className="task-title-main">
                        <div className="task-title-line ver-build-line">
                          <span className="task-title">{buildDisplayName(container.version, build.kind, build.buildNumber)}</span>
                          <span className={`ver-build-tag ${build.kind}`}>{VERSION_BUILD_KIND_LABELS[build.kind]}</span>
                        </div>
                        {build.downloadUrl && (
                          <div className="task-chips">
                            <span className="task-chip" title={build.downloadUrl}>{build.downloadUrl}</span>
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="task-col-assoc"><span className="task-assoc-empty">—</span></div>
                    <div className="task-col-status"><span className="task-status ver-build-status">测试包</span></div>
                    <div className="task-col-created">{day(build.releasedAt)}</div>
                    <div className="task-col-access">{cnDate(build.updatedAt || build.createdAt)}</div>
                    <div className="task-col-actions">
                      <button
                        type="button"
                        className="ver-build-edit"
                        title="编辑该发布记录"
                        onClick={(event) => { event.stopPropagation(); openBuild(container.id, build) }}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 20h9" /><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                        </svg>
                      </button>
                    </div>
                  </div>
                ))}
              </Fragment>
            )
          })}
        </div>
      )}

      {/* ── 统一详情抽屉（任务清单同款）：版本内容 / 发布记录内容 ── */}
      {drawer && (drawerContainer || (drawer.kind === 'version' && drawer.creating)) && (
        <aside className="task-drawer ver-drawer" style={{ width: 620 }}>
          <div className="task-drawer-body">
            {drawer.kind === 'version' ? (
              /* ═══ 版本抽屉：当前版本自身内容 ═══ */
              <>
                <div className="ver-drawer-head">
                  <div className="ver-head-title">
                    <h2>{drawer.creating ? '新建版本' : `v${drawerContainer?.version ?? ''}`}</h2>
                    {drawerContainer && <Badge text={VERSION_STATUS_LABELS[drawerContainer.status]} />}
                  </div>
                  <button className="btn-ghost" onClick={() => setDrawer(null)}>关闭</button>
                </div>
                <div className="task-form">
                  <label className="field">
                    <span>版本号</span>
                    <input
                      value={vVersion}
                      onChange={(event) => setVVersion(event.target.value)}
                      placeholder="0.3.0（可带 v 前缀）"
                    />
                  </label>
                  <div className="task-form-row task-form-row-auto">
                    <label className="field">
                      <span>状态</span>
                      <div className="ver-static">
                        {drawerContainer
                          ? <span className={`ver-status ${drawerContainer.status}`}>{VERSION_STATUS_LABELS[drawerContainer.status]}</span>
                          : <span className="ver-hint">创建后默认「规划中」</span>}
                      </div>
                    </label>
                    <label className="field">
                      <span>计划发布日期</span>
                      <input type="date" value={vPlanned} onChange={(event) => setVPlanned(event.target.value)} />
                    </label>
                    <label className="field">
                      <span>实际发布</span>
                      <div className="ver-static">{drawerContainer?.releaseAt ? day(drawerContainer.releaseAt) : '—'}</div>
                    </label>
                  </div>
                  {drawerContainer && !drawer.creating && (
                    <div className="ver-inline-actions">
                      {drawerContainer.status !== 'released' && (
                        <button className="btn-soft" onClick={() => markReleased(drawerContainer)}>标记已发布</button>
                      )}
                      {drawerContainer.status !== 'deprecated' && (
                        <button className="btn-ghost" onClick={() => deprecate(drawerContainer)}>废弃</button>
                      )}
                      <button className="btn-ghost ver-danger" onClick={() => removeContainer(drawerContainer)}>删除版本</button>
                    </div>
                  )}
                  {vError && <p className="form-error">{vError}</p>}
                </div>

                {!drawer.creating && drawerContainer ? (
                  <>
                    {/* 汇总更新内容：版本自身内容 */}
                    <div className="ver-section">
                      <div className="ver-section-head">
                        <h3>汇总更新内容</h3>
                        {notesDraft === null && (
                          <div className="ver-section-actions">
                            <button className="btn-soft" onClick={() => void generateNotes(drawerContainer)}>生成草稿</button>
                            <button className="btn-soft" onClick={() => setNotesDraft(drawerContainer.notes ?? '')}>编辑</button>
                          </div>
                        )}
                      </div>
                      {notesDraft === null ? (
                        drawerContainer.notes?.trim()
                          ? <pre className="ver-notes">{drawerContainer.notes}</pre>
                          : <p className="ver-hint">暂无更新内容。可从关联的需求与 BUG 自动生成三段式草稿（新增 / 优化 / 修复）。</p>
                      ) : (
                        <div className="ver-notes-edit">
                          <textarea
                            rows={8}
                            value={notesDraft}
                            onChange={(event) => setNotesDraft(event.target.value)}
                            placeholder={'新增\n- …\n\n修复\n- …'}
                          />
                          <div className="ver-section-actions">
                            <button className="btn-ghost" onClick={() => setNotesDraft(null)} disabled={notesBusy}>取消</button>
                            <button className="btn-primary" onClick={saveNotes} disabled={notesBusy}>{notesBusy ? '保存中…' : '保存'}</button>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 范围 */}
                    <div className="ver-section">
                      <div className="ver-section-head">
                        <div className="task-tabs">
                          <button className={scopeTab === 'reqs' ? 'active' : ''} onClick={() => setScopeTab('reqs')}>需求<span className="tab-count">{drawerContainer.requirementCount}</span></button>
                          <button className={scopeTab === 'bugs' ? 'active' : ''} onClick={() => setScopeTab('bugs')}>BUG<span className="tab-count">{drawerContainer.bugCount}</span></button>
                        </div>
                        <button className="btn-soft" onClick={openScopePicker}>添加范围</button>
                      </div>
                      {scopeRows.length === 0 ? (
                        <p className="ver-hint">
                          范围为空。点击「添加范围」从未分配池勾选。
                        </p>
                      ) : (
                        <div className="ver-scope-list">
                          {scopeRows.map((row) => {
                            return (
                              <div key={row.id} className="ver-scope-row">
                                <span className="ver-scope-title">{row.title}</span>
                                <span className="ver-scope-meta">{row.status}</span>
                                <div className="ver-scope-actions">
                                    <Select
                                      value="__transfer__"
                                      title="结转到其他版本"
                                      options={[
                                        { value: '__transfer__', label: '结转到…' },
                                        { value: '', label: '退回未分配池' },
                                        ...transferTargets(drawerContainer).map((item) => ({ value: item.id, label: `v${item.version}` })),
                                      ]}
                                      onChange={(value) => { if (value !== '__transfer__') transferRow(row, value) }}
                                    />
                                  </div>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>

                    {/* 子版本：发布记录（放最后） */}
                    <div className="ver-section">
                      <div className="ver-section-head">
                        <h3>发布记录（内测 / 公测 / 正式）</h3>
                        <button className="btn-soft" onClick={() => openBuild(drawerContainer.id, null)}>＋ 新增</button>
                      </div>
                      {drawerContainer.builds.length === 0 ? (
                        <p className="ver-hint">还没有发布记录。首条内测/公测会把版本推进到「测试中」，正式包会标记「已发布」。</p>
                      ) : (
                        <div className="ver-builds">
                          {drawerContainer.builds.map((build) => {
                            return (
                              <button key={build.id} type="button" className="ver-timeline-row" onClick={() => openBuild(drawerContainer.id, build)}>
                                <span className="ver-build-name">{buildDisplayName(drawerContainer.version, build.kind, build.buildNumber)}</span>
                                <Badge text={VERSION_BUILD_KIND_LABELS[build.kind]} />
                                <span className="ver-build-date">{day(build.releasedAt)}</span>
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="ver-hint" style={{ marginTop: 14 }}>
                    创建后即可在本页「添加范围」勾选需求与 BUG，并发布内测 / 公测 / 正式包。
                  </p>
                )}
              </>
            ) : (
              /* ═══ 发布记录抽屉：当前包自身内容（与版本抽屉同一套样式） ═══ */
              (() => {
                const build = drawerBuild
                const parent = drawerContainer
                if (!build || !parent) return null
                return (
                  <>
                    <div className="ver-drawer-head">
                      <div className="ver-head-title">
                        <h2>{buildDisplayName(parent.version, build.kind, build.buildNumber)}</h2>
                        <Badge text={VERSION_BUILD_KIND_LABELS[build.kind]} />
                      </div>
                      <button className="btn-ghost" onClick={() => setDrawer(null)}>关闭</button>
                    </div>
                    <p className="ver-sub-meta">
                      所属版本 v{parent.version} · {VERSION_STATUS_LABELS[parent.status]}

                    </p>
                    <div className="task-form">
                      <div className="task-form-row task-form-row-auto">
                        <label className="field">
                          <span>类型</span>
                          <Select
                            value={bKind}
                            options={KIND_OPTIONS.map(([value, label]) => ({ value, label }))}
                            onChange={(value) => setBKind(value as VersionBuildKind)}
                          />
                        </label>
                        <label className="field">
                          <span>Build 号</span>
                          <input type="number" min={1} value={bNumber} onChange={(event) => setBNumber(event.target.value)} />
                        </label>
                        <label className="field">
                          <span>发布时间</span>
                          <input type="date" value={bDate} onChange={(event) => setBDate(event.target.value)} />
                        </label>
                      </div>
                      <label className="field">
                        <span>下载地址</span>
                        <input value={bUrl} onChange={(event) => setBUrl(event.target.value)} placeholder="App Store 链接 / 直装包 URL" />
                      </label>
                    </div>
                  </>
                )
              })()
            )}
          </div>
          <footer className="task-drawer-foot">
            {drawer.kind === 'version' ? (
              <>
                <button className="btn-ghost" onClick={() => setDrawer(null)}>关闭</button>
                <button className="btn-primary" onClick={submitVersion} disabled={vBusy}>
                  {drawer.creating ? (vBusy ? '创建中…' : '创建') : (vBusy ? '保存中…' : '保存版本信息')}
                </button>
              </>
            ) : (
              <>
                <button className="btn-ghost" onClick={() => setDrawer(null)}>取消</button>
                <button className="btn-primary" onClick={submitBuild} disabled={bBusy}>{bBusy ? '保存中…' : '保存'}</button>
              </>
            )}
          </footer>
        </aside>
      )}

      {/* ── 添加范围（选择器，保持弹窗） ── */}
      <Modal
        open={scopeOpen}
        title={`添加范围 · v${drawerContainer?.version ?? ''}`}
        onClose={() => setScopeOpen(false)}
        width={560}
        footer={<>
          <button className="btn-ghost" onClick={() => setScopeOpen(false)}>取消</button>
          <button className="btn-primary" onClick={submitScope}>添加{scopePicked.size > 0 ? `（${scopePicked.size}）` : ''}</button>
        </>}>
        <input
          className="ver-scope-search"
          value={scopeQuery}
          onChange={(event) => setScopeQuery(event.target.value)}
          placeholder="搜索标题"
        />
        <div className="ver-scope-picker">
          <h4>需求（未分配）</h4>
          {unassignedReqs.filter(scopeMatches).map((row) => (
            <button key={row.id} type="button" className={`ver-pick${scopePicked.has(row.id) ? ' active' : ''}`} onClick={() => togglePicked(row.id)}>
              <span>{scopePicked.has(row.id) ? '✓ ' : ''}{row.title}</span>
              <small>{row.status}</small>
            </button>
          ))}
          {unassignedReqs.filter(scopeMatches).length === 0 && <p className="ver-hint">没有未分配的需求</p>}
          <h4>BUG（未分配）</h4>
          {unassignedBugs.filter(scopeMatches).map((row) => (
            <button key={row.id} type="button" className={`ver-pick${scopePicked.has(row.id) ? ' active' : ''}`} onClick={() => togglePicked(row.id)}>
              <span>{scopePicked.has(row.id) ? '✓ ' : ''}{row.title}</span>
              <small>{row.status}</small>
            </button>
          ))}
          {unassignedBugs.filter(scopeMatches).length === 0 && <p className="ver-hint">没有未分配的 BUG</p>}
        </div>
      </Modal>
    </>
  )
}
