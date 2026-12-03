import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ProjectType, ReleaseVersionWithBuilds, VersionBuild, VersionBuildKind } from '../../../shared/models'
import { VERSION_BUILD_KIND_LABELS, VERSION_STATUS_LABELS, buildDisplayName } from '../../../shared/models'
import type { ReleaseVersionStatus } from '../../../shared/models'
import { REQUIREMENT_STATUS, BUG_STATUS } from '../tasks/TaskEditor'
import { InspirationCalendar } from '../inspirations/InspirationCalendar'
import { Popover } from '../common/Popover'
import type { TaskInput } from '../../../shared/desktop-api'
import { Modal } from '../Modal'
import { Select } from '../common/Select'
import { DEVICE_TYPE_ICONS } from '../common/deviceTypeIcons'
import { Dropdown } from '../common/Dropdown'
import { useDrawerResize } from '../common/useDrawerResize'
import { DrawerShell } from '../common/DrawerShell'
import { useDrawerTabReporter } from '../common/DrawerTabContext'
import { Empty, day, type WorkRow } from '../common/ui'
import { TableHead, timeValue, useTableSort, type SortState, type TableColumn } from '../common/Table'

/**
 * 版本迭代 · 两层模型界面
 * 列表 = 分组式（组头 = 正式版本；组内表格 = 内测/公测记录）。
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
  projectTypes: readonly ProjectType[]
  containers: ReleaseVersionWithBuilds[]
  reqs: WorkRow[]
  bugs: WorkRow[]
  selectedId: string | null
  onSelect: (id: string | null) => void
  /** 指定版本时展开该版本抽屉（一次性请求） */
  focusVersionId?: string | null
  onFocusConsumed?: () => void
  /** 任何数据变更后由父级重新加载（版本 + 需求 + BUG） */
  onChanged: () => void
  /** 只渲染详情抽屉、不渲染版本列表页（项目概况甘特图点条直接看详情用） */
  drawerOnly?: boolean
  /** drawerOnly 模式下抽屉被关掉时通知父级卸载自身 */
  onDrawerClosed?: () => void
}

/* 需求/BUG 状态枚举值 → 中文标签（范围列表右侧显示） */
const STATUS_LABEL_MAP: Record<string, string> = Object.fromEntries([
  ...REQUIREMENT_STATUS,
  ...BUG_STATUS,
])

const statusLabelOf = (value?: string): string => (value ? STATUS_LABEL_MAP[value] ?? value : '')

/* 测试包类型：正式包即版本本身，不在发布记录里创建 */
const KIND_OPTIONS: Array<[VersionBuildKind, string]> = [
  ['internal', '内测'],
  ['beta', '公测'],
]

const api = () => window.desktopApi

/** 容器是否还允许改动范围 / 追加发布记录 */
const TABS: Array<[string, string]> = [
  ['all', '全部'],
  ['open', '进行中'],
  ['released', '已发布'],
  ['deprecated', '已废弃'],
] as const

const nowIso = () => new Date().toISOString()

/** 设备筛选里「未设置」的哨兵值（空值不能直接作为 Select 的选中值） */
const EMPTY_FILTER = '__empty__'

/** 版本及其测试包出现过的设备类型（内测已由数据层继承正式版本） */
function deviceValuesOf(container: ReleaseVersionWithBuilds): ProjectType[] {
  const values = [...(container.deviceTypes ?? []), ...container.builds.flatMap((build) => build.deviceTypes ?? [])]
  return [...new Set(values)]
}

/** 版本及其测试包出现过的渠道（内测已由数据层继承正式版本） */
function channelValuesOf(container: ReleaseVersionWithBuilds): Array<string | undefined> {
  return [container.channelType, ...container.builds.map((build) => build.channelType)]
}

/** 需求 / BUG 实际归属的版本容器：优先 versionId，其次通过测试包 buildId 反查 */
function containerIdOf(row: WorkRow, containers: ReleaseVersionWithBuilds[]): string {
  if (row.versionId) return row.versionId
  if (!row.buildId) return ''
  return containers.find((container) => container.builds.some((build) => build.id === row.buildId))?.id ?? ''
}

/** 实际发布时间：优先取正式包的发布时间，其次用容器自己的 releaseAt（未发布为空） */
function releaseIsoOf(container: ReleaseVersionWithBuilds): string {
  return container.builds.find((build) => build.kind === 'production')?.releasedAt || container.releaseAt || ''
}

type VersionSortKey = 'created' | 'released'

/**
 * 版本列表排序：创建时间 / 发布时间。
 * 还没有发布时间的版本永远沉底；同一时间按创建时间倒序，顺序稳定。
 */
function sortContainers(containers: ReleaseVersionWithBuilds[], sort: SortState<VersionSortKey>): ReleaseVersionWithBuilds[] {
  return [...containers].sort((a, b) => {
    const tie = b.createdAt.localeCompare(a.createdAt)
    if (sort.key === 'released') {
      const left = timeValue(releaseIsoOf(a))
      const right = timeValue(releaseIsoOf(b))
      if (left !== right) {
        if (!left) return 1
        if (!right) return -1
        return sort.dir === 'desc' ? right - left : left - right
      }
      return tie
    }
    const compared = a.createdAt.localeCompare(b.createdAt)
    return compared === 0 ? tie : sort.dir === 'desc' ? -compared : compared
  })
}

/** 版本列表表头：列宽由 .task-table.ver-table 的 --table-cols 决定 */
const VERSION_HEAD_COLUMNS: TableColumn<VersionSortKey>[] = [
  { className: 'ver-col-device', label: '设备' },
  { className: 'task-col-title', label: '版本' },
  { className: 'ver-col-channel', label: '渠道' },
  { className: 'task-col-assoc', label: '关联' },
  { className: 'task-col-status', label: '状态' },
  { className: 'task-col-created', label: '创建时间', sortKey: 'created' },
  { className: 'task-col-access', label: '发布时间', sortKey: 'released' },
  /* 空白列：把左侧列收紧后多出来的宽度吃掉，操作按钮仍贴右边 */
  { className: 'ver-col-spacer', label: '' },
  { className: 'task-col-actions', label: '' },
]

function ChannelField({ value, options, onChange }: { value: string; options: string[]; onChange: (value: string) => void }) {
  const inputId = useId()
  return (
    <div className="field">
      <span><label htmlFor={inputId}>渠道</label></span>
      <div className="ver-channel-input">
        <input id={inputId} value={value} onChange={(event) => onChange(event.target.value)} placeholder="输入渠道" />
        {options.length > 0 && (
          <Select value="" options={options.map((channel) => ({ value: channel, label: channel }))}
            placeholder="已用渠道" title="选择当前项目用过的渠道" searchable onChange={onChange} />
        )}
      </div>
    </div>
  )
}

type DeviceSelection = ProjectType[]

function DeviceField({ value, projectTypes, onChange }: { value: DeviceSelection; projectTypes: readonly ProjectType[]; onChange: (value: DeviceSelection) => void }) {
  const labelId = useId()
  /** 历史值可能已不在项目的支持设备里：仍展示出来并保留，避免悄悄丢数据 */
  const historical = value.filter((type) => !projectTypes.includes(type))
  const options = [...projectTypes, ...historical]
  const toggle = (type: ProjectType) =>
    onChange(value.includes(type) ? value.filter((item) => item !== type) : [...value, type])
  return (
    <div className="field">
      <span id={labelId}>设备类型<em className="ver-required" aria-hidden="true">*</em></span>
      {options.length > 0 && (
        <div className="seg-tabs ver-device-tabs" role="group" aria-labelledby={labelId}>
          {options.map((type) => {
            const Icon = DEVICE_TYPE_ICONS[type]
            const active = value.includes(type)
            return (
              <button
                key={type}
                type="button"
                className={active ? 'active' : ''}
                aria-label={type}
                aria-pressed={active}
                title={type}
                onClick={() => toggle(type)}
              >
                <Icon size={16} stroke={1.8} aria-hidden="true" />
                <span className="ver-device-label">{type}</span>
              </button>
            )
          })}
        </div>
      )}
      {historical.length > 0 && <div className="ver-hint">{historical.join('、')}（已移出项目）</div>}
      {value.length === 0 && <div className="ver-hint ver-hint-required">请选择设备类型（可多选）</div>}
      {!projectTypes.length && historical.length === 0 && <div className="ver-hint">项目未配置支持设备</div>}
    </div>
  )
}

function MetadataCell({ column, value }: { column: 'channel' | 'device'; value?: string }) {
  return <div className={`ver-col-${column}`} title={value}>{value || '—'}</div>
}

/** 列表里的设备类型只显示图标（最多两个 + 「+n」），名称放到悬停提示里 */
const DEVICE_ICON_INLINE_LIMIT = 4

function DeviceIconCell({ value }: { value?: ProjectType[] }) {
  if (!value || value.length === 0) return <div className="ver-col-device" title="未设置设备类型">—</div>
  const shown = value.slice(0, DEVICE_ICON_INLINE_LIMIT)
  const rest = value.length - shown.length
  return (
    <div className="ver-col-device" title={value.join('、')} aria-label={value.join('、')}>
      {shown.map((type) => {
        const Icon = DEVICE_TYPE_ICONS[type]
        return (
          <span key={type} className="ver-device-icon">
            <Icon size={22} stroke={1.6} aria-hidden="true" />
          </span>
        )
      })}
      {rest > 0 && <span className="ver-device-icon ver-device-more">+{rest}</span>}
    </div>
  )
}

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
        <div className="menu task-row-menu-panel" onClick={(event) => event.stopPropagation()}>
          <button className="menu-item" onClick={() => { close(); onAction('edit') }}>编辑</button>
          {container.status !== 'released' && container.status !== 'deprecated' && (
            <button className="menu-item" onClick={() => { close(); onAction('release') }}>标记已发布</button>
          )}
          {container.status !== 'deprecated' && (
            <button className="menu-item" onClick={() => { close(); onAction('deprecate') }}>废弃</button>
          )}
          <div className="menu-sep" />
          <button
            className={`menu-item danger${arming ? ' arming' : ''}`}
            onClick={() => {
              if (!arming) { setArming(true); return }
              close()
              onAction('delete')
            }}
          >
            删除版本{arming ? '（再点确认）' : ''}
          </button>
        </div>
      )}
    </div>
  )
}

/** 测试包子行操作菜单：与正式版行「更多」一致的功能与样式 */
function BuildRowMenu({
  build, onEdit, onRelease, onDeprecate, onDelete,
}: {
  build: VersionBuild
  onEdit: () => void
  onRelease: () => void
  onDeprecate: () => void
  onDelete: () => void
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
        type="button"
        className="task-more"
        title="更多"
        onClick={(event) => { event.stopPropagation(); setOpen((value) => { if (value) setArming(false); return !value }) }}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" />
        </svg>
      </button>
      {open && (
        <div className="menu task-row-menu-panel" onClick={(event) => event.stopPropagation()}>
          <button className="menu-item" onClick={() => { close(); onEdit() }}>编辑</button>
          {build.status !== 'released' && build.status !== 'deprecated' && (
            <button className="menu-item" onClick={() => { close(); onRelease() }}>标记已发布</button>
          )}
          {build.status !== 'deprecated' && (
            <button className="menu-item" onClick={() => { close(); onDeprecate() }}>废弃</button>
          )}
          <div className="menu-sep" />
          <button
            className={`menu-item danger${arming ? ' arming' : ''}`}
            onClick={() => {
              if (!arming) { setArming(true); return }
              close()
              onDelete()
            }}
          >删除版本{arming ? '（再点确认）' : ''}</button>
        </div>
      )}
    </div>
  )
}

export function VersionPanel({ projectId, projectTypes, containers, reqs, bugs, selectedId, onSelect, focusVersionId, onFocusConsumed, onChanged, drawerOnly, onDrawerClosed }: Props) {
  const [tab, setTab] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [reqFilter, setReqFilter] = useState('')
  const [bugFilter, setBugFilter] = useState('')
  /** 设备类型 / 渠道筛选：值取自版本行自身（内测行跟随正式版本） */
  const [deviceFilter, setDeviceFilter] = useState('')
  const [channelFilter, setChannelFilter] = useState('')
  /** 版本列表排序：创建时间 / 发布时间，默认创建时间倒序（与任务清单共用同一套表头） */
  const [sort, toggleSort] = useTableSort<VersionSortKey>('created')

  /** 抽屉：kind=version 看版本自身内容；kind=build 看某个测试包 */
  const [drawer, setDrawer] = useState<Drawer | null>(null)
  // 版本草稿
  const [vVersion, setVVersion] = useState('')
  const [vPlanned, setVPlanned] = useState('')
  const [vStatus, setVStatus] = useState<ReleaseVersionStatus>('planning')
  /* 应用内确认弹窗（替代系统 confirm） */
  const [confirmState, setConfirmState] = useState<{
    title: string
    message: string
    danger?: boolean
    onConfirm: () => void
  } | null>(null)
  const [vUrl, setVUrl] = useState('')
  const [vChannel, setVChannel] = useState('')
  const [vDevice, setVDevice] = useState<DeviceSelection>([])
  const [vError, setVError] = useState('')
  const [vBusy, setVBusy] = useState(false)
  // 发布记录草稿（内测/公测的类型、Build、发布时间可修正）
  const [bKind, setBKind] = useState<VersionBuildKind>('internal')
  const [bNumber, setBNumber] = useState('1')
  const [bDate, setBDate] = useState('')
  const [bUrl, setBUrl] = useState('')
  const [bChannel, setBChannel] = useState('')
  const [bDevice, setBDevice] = useState<DeviceSelection>([])
  const [bNotes, setBNotes] = useState('')
  /* 日期选择：项目同款自绘月历弹层 */
  const [bDateOpen, setBDateOpen] = useState(false)
  const [bStatus, setBStatus] = useState<ReleaseVersionStatus>('testing')
  const bDateBtnRef = useRef<HTMLButtonElement>(null)
  const [vPlannedOpen, setVPlannedOpen] = useState(false)
  const vPlannedBtnRef = useRef<HTMLButtonElement>(null)
  const [bBusy, setBBusy] = useState(false)

  const [notesDraft, setNotesDraft] = useState<string | null>(null)
  const [scopeOpen, setScopeOpen] = useState(false)
  /* 添加范围来源（需求 / BUG）：弹窗只显示对应类型的未分配项 */
  const [scopeKind, setScopeKind] = useState<'reqs' | 'bugs'>('reqs')
  const [scopeQuery, setScopeQuery] = useState('')
  const [scopePicked, setScopePicked] = useState<Set<string>>(new Set())
  /* 抽屉宽度：可拖拽调整并持久化 */
  /* 抽屉宽度：公共 hook（拖拽 + localStorage 持久化） */
  const { width: drawerWidth, resizing, startResize } = useDrawerResize({
    storageKey: 'fb.versionDrawerWidth',
    defaultWidth: 620,
  })


  const alertRef = useRef<(message: string) => void>(() => undefined)
  alertRef.current = (message: string) => window.alert(message)

  /* 抽屉指向的容器（创建中为空） */
  const drawerContainer = drawer
    ? containers.find((item) => item.id === (drawer.kind === 'version' ? drawer.containerId : drawer.versionId)) ?? null
    : null
  const drawerBuild = drawer?.kind === 'build' && drawer.build
    ? drawerContainer?.builds.find((build) => build.id === drawer.build!.id) ?? drawer.build
    : null

  /* 顶栏抽屉标签（公共 context）：测试包显示 0.1.0-b1，版本显示 v0.1.0 */
  const drawerTabLabel = drawer
    ? drawer.kind === 'build' && drawerBuild && drawerContainer
      ? buildDisplayName(drawerContainer.version, drawerBuild.kind, drawerBuild.buildNumber)
      : drawer.kind === 'build'
        ? `新建 v${drawerContainer?.version ?? ''} 测试包`
        : drawer.kind === 'version' && drawer.creating
          ? '新建版本'
          : `v${drawerContainer?.version ?? ''}`
    : null
  useDrawerTabReporter(
    drawerTabLabel ? { label: drawerTabLabel, close: () => setDrawer(null) } : null,
    drawerWidth,
  )

  /* 点击抽屉外部关闭（豁免抽屉内 / 弹层 / 弹窗 / 按钮） */
  useEffect(() => {
    if (!drawer) return
    const onDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement
      if (target.closest('.task-drawer')) return
      if (target.closest('.popover-layer') || target.closest('[data-popover]')) return
      if (target.closest('.modal') || target.closest('.modal-mask')) return
      /* 列表行/操作按钮点击不关闭（避免误关：新建版本、添加范围等） */
      if (target.closest('button') && target.closest('.task-bar')) return
      setDrawer(null)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [drawer])

  /* 容器被删除后自动关抽屉 */
  useEffect(() => {
    if (drawer && !drawerContainer && !(drawer.kind === 'version' && drawer.creating)) setDrawer(null)
  }, [drawer, drawerContainer])

  /* drawerOnly：抽屉被关掉（点外部 / 顶栏关闭 / 删除）后通知父级卸载，避免甘特图上方留空壳；
     版本在打开前被删掉（聚焦请求已消费但没有抽屉）时同样通知父级，避免挂着一个空组件 */
  const openedOnceRef = useRef(false)
  useEffect(() => {
    if (!drawerOnly) return
    if (drawer) { openedOnceRef.current = true; return }
    if (openedOnceRef.current) { onDrawerClosed?.(); return }
    if (!focusVersionId) onDrawerClosed?.()
  }, [drawerOnly, drawer, focusVersionId, onDrawerClosed])

  const run = (action: Promise<unknown>, done?: () => void) => {
    action.then(() => { done?.(); onChanged() }).catch((error: Error) => alertRef.current(error.message || '操作失败'))
  }

  /** 应用内二次确认（替代系统 confirm） */
  const ask = (message: string, onConfirm: () => void, options?: { title?: string; danger?: boolean }) => {
    setConfirmState({ title: options?.title ?? '确认操作', message, danger: options?.danger, onConfirm })
  }

  /* ── 抽屉开关 ── */
  const openVersion = (container: ReleaseVersionWithBuilds) => {
    onSelect(container.id)
    setVVersion(container.version)
    setVPlanned(container.plannedAt?.slice(0, 10) ?? '')
    setVStatus(container.status)
    setVUrl(container.downloadUrl ?? '')
    setVChannel(container.channelType ?? '')
    setVDevice(container.deviceTypes ?? [])
    setVError('')
    setNotesDraft(container.notes ?? '')
    setDrawer({ kind: 'version', containerId: container.id })
  }

  /* 项目概况甘特图点版本条：进入本页后一次性展开目标版本抽屉 */
  useEffect(() => {
    if (!focusVersionId) return
    const target = containers.find((item) => item.id === focusVersionId)
    if (!target) {
      /* 版本可能已被删除：列表加载完再丢弃请求，避免数据未到时错过 */
      if (containers.length > 0) onFocusConsumed?.()
      return
    }
    openVersion(target)
    onFocusConsumed?.()
  }, [focusVersionId, containers])

  const openCreate = () => {
    setNotesDraft('')
    setVStatus('planning')
    setVUrl('')
    setVChannel('')
    setVDevice([])
    setVVersion('')
    setVPlanned('')
    setVError('')
    setNotesDraft(null)
    setDrawer({ kind: 'version', containerId: '', creating: true })
  }

  const openBuild = (versionId: string, build: VersionBuild | null) => {
    onSelect(versionId)
    setBKind(build?.kind ?? 'internal')
    /* 新建时建议下一个未占用的 Build 号 */
    let nextNumber = '1'
    if (!build) {
      const container = containers.find((item) => item.id === versionId)
      const used = new Set((container?.builds ?? []).map((item) => item.buildNumber))
      let candidate = 1
      while (used.has(String(candidate))) candidate += 1
      nextNumber = String(candidate)
    }
    setBNumber(build?.buildNumber ? String(build.buildNumber) : nextNumber)
    setBUrl(build?.downloadUrl ?? '')
    setBChannel(build?.kind === 'internal' ? '' : build?.channelType ?? '')
    setBDevice(build?.kind === 'internal' ? [] : build?.deviceTypes ?? [])
    setBNotes(build?.notes ?? '')
    setBDate((build?.releasedAt ?? nowIso()).slice(0, 10))
    setBStatus(build?.status ?? (build?.kind === 'production' ? 'released' : 'testing'))
    setDrawer({ kind: 'build', versionId, build })
  }

  const usedChannels = useMemo(() => {
    const channels = containers.flatMap((version) => [version.channelType, ...version.builds.map((build) => build.channelType)])
    return [...new Set(channels.filter((channel): channel is string => Boolean(channel)))]
  }, [containers])

  /** 设备筛选项：项目类型 + 「未设置」，只列当前版本里实际出现的值 */
  const deviceFilterOptions = useMemo(() => {
    const values = new Set<ProjectType>()
    let hasEmpty = false
    for (const container of containers) {
      const list = container.deviceTypes ?? []
      if (list.length === 0) hasEmpty = true
      for (const type of list) values.add(type)
    }
    return [
      ...projectTypes.filter((type) => values.has(type)).map((type) => ({ value: type, label: type })),
      ...(hasEmpty ? [{ value: EMPTY_FILTER, label: '未设置' }] : []),
    ]
  }, [containers, projectTypes])

  /** 渠道筛选项：只列当前版本里实际出现过的渠道值 */
  const channelFilterOptions = useMemo(
    () => usedChannels.map((channel) => ({ value: channel, label: channel })),
    [usedChannels],
  )

  /* ── 列表：筛选 + 排序 ── */
  const counts = useMemo(() => ({
    all: containers.length,
    open: containers.filter((item) => ['planning', 'developing', 'testing'].includes(item.status)).length,
    released: containers.filter((item) => item.status === 'released').length,
    deprecated: containers.filter((item) => item.status === 'deprecated').length,
  }), [containers])

  /* 需求 / BUG 筛选项：列出全部条目；尚未归属版本的会标注「未关联」 */
  const requirementFilterOptions = useMemo(() => [
    ...reqs.map((row) => ({
      value: row.id,
      label: `需求 · ${row.title}${containerIdOf(row, containers) ? '' : '（未关联）'}`,
    })),
  ], [reqs, containers])

  const bugFilterOptions = useMemo(() => [
    ...bugs.map((row) => ({
      value: row.id,
      label: `BUG · ${row.title}${containerIdOf(row, containers) ? '' : '（未关联）'}`,
    })),
  ], [bugs, containers])

  /* 条目可能被删除或切换项目：失效的筛选自动清空 */
  useEffect(() => {
    if (reqFilter && !reqs.some((row) => row.id === reqFilter)) setReqFilter('')
    if (bugFilter && !bugs.some((row) => row.id === bugFilter)) setBugFilter('')
  }, [reqs, bugs, reqFilter, bugFilter])

  /* 设备 / 渠道筛选值不再存在时同样自动清空，避免列表被隐形条件卡住 */
  useEffect(() => {
    if (deviceFilter && !deviceFilterOptions.some((option) => option.value === deviceFilter)) setDeviceFilter('')
  }, [deviceFilterOptions, deviceFilter])
  useEffect(() => {
    if (channelFilter && !channelFilterOptions.some((option) => option.value === channelFilter)) setChannelFilter('')
  }, [channelFilterOptions, channelFilter])

  const rows = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    const reqTarget = reqFilter ? reqs.find((row) => row.id === reqFilter) : null
    const reqContainerId = reqTarget ? containerIdOf(reqTarget, containers) : ''
    const bugTarget = bugFilter ? bugs.find((row) => row.id === bugFilter) : null
    const bugContainerId = bugTarget ? containerIdOf(bugTarget, containers) : ''
    const filtered = containers.filter((container) => {
      if (tab === 'open' && !['planning', 'developing', 'testing'].includes(container.status)) return false
      if (tab === 'released' && container.status !== 'released') return false
      if (tab === 'deprecated' && container.status !== 'deprecated') return false
      if (keyword && !`v${container.version} ${container.notes ?? ''}`.toLowerCase().includes(keyword)) return false
      if (reqFilter && reqContainerId !== container.id) return false
      if (bugFilter && bugContainerId !== container.id) return false
      if (deviceFilter) {
        const devices = deviceValuesOf(container)
        const matched = deviceFilter === EMPTY_FILTER
          ? devices.length === 0
          : devices.includes(deviceFilter as ProjectType)
        if (!matched) return false
      }
      if (channelFilter && !channelValuesOf(container).includes(channelFilter)) return false
      return true
    })
    return sortContainers(filtered, sort)
  }, [containers, tab, search, sort, reqFilter, bugFilter, reqs, bugs, deviceFilter, channelFilter])

  const hasFilter = Boolean(search.trim() || reqFilter || bugFilter || deviceFilter || channelFilter)

  /** 列表为空时的文案：搜索 / 需求 / BUG / 设备 / 渠道筛选优先，其次按当前状态页说明 */
  const emptyCopy = search.trim()
    ? { title: '没有匹配的版本', hint: '换个关键词，或清空搜索' }
    : reqFilter || bugFilter || deviceFilter || channelFilter
      ? { title: '没有符合条件的版本', hint: '调整需求 / BUG / 设备 / 渠道筛选，或切换上方状态' }
      : tab === 'open'
        ? { title: '没有进行中的版本', hint: '处于「进行中」的版本会出现在这里' }
        : tab === 'released'
          ? { title: '没有已发布的版本', hint: '发布后的版本会出现在这里' }
          : tab === 'deprecated'
            ? { title: '没有已废弃的版本', hint: '废弃的版本会出现在这里' }
            : { title: '还没有版本', hint: '创建版本后，从未分配池勾选需求与 BUG' }

  /* ── 版本：创建 / 保存 / 状态 / 删除 ── */
  const submitVersion = () => {
    if (!vVersion.trim()) { setVError('请填写版本号，例如 0.2.0'); return }
    if (vDevice.length === 0) {
      setVError(projectTypes.length ? '请选择设备类型（可多选）' : '当前项目未配置支持设备，请先在项目设置中添加')
      return
    }
    if (drawer?.kind !== 'version') return
    setVBusy(true)
    if (drawer.creating) {
      api().versions.createContainer(projectId, { version: vVersion.trim(), plannedAt: vPlanned || undefined, downloadUrl: vUrl.trim() || undefined, channelType: vChannel, deviceTypes: vDevice })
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
    api().versions.updateContainer(current.id, { version: vVersion.trim(), plannedAt: vPlanned || undefined, status: vStatus, notes: (notesDraft ?? '').trim(), downloadUrl: vUrl.trim(), channelType: vChannel, deviceTypes: vDevice })
      .then(() => { setDrawer(null); onChanged() })
      .catch((error: Error) => setVError(error.message || '保存失败'))
      .finally(() => setVBusy(false))
  }

  const markReleased = (container: ReleaseVersionWithBuilds) => {
    ask(`确认将 v${container.version} 标记为已发布？发布后实际发布日期将自动记录。`, () => {
      run(api().versions.updateContainer(container.id, { status: 'released', releaseAt: container.releaseAt ?? nowIso() }))
    })
  }

  const deprecate = (container: ReleaseVersionWithBuilds) => {
    ask(`确认废弃 v${container.version}？仍关联的需求与 BUG 建议先结转。`, () => {
      run(api().versions.updateContainer(container.id, { status: 'deprecated' }))
    }, { danger: true })
  }

  const removeContainer = (container: ReleaseVersionWithBuilds) => {
    ask(`删除版本 v${container.version}？其发布记录会一并删除，不可恢复。`, () => {
      run(api().versions.removeContainer(container.id), () => {
        if (drawer && drawer.kind === 'version' && drawer.containerId === container.id) setDrawer(null)
        if (selectedId === container.id) onSelect(null)
      })
    }, { title: '删除版本', danger: true })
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
    /* 内测跟随正式版本；公测需要自己指定设备类型 */
    if (bKind !== 'internal' && bDevice.length === 0) {
      alertRef.current(projectTypes.length ? '请选择设备类型（可多选）' : '当前项目未配置支持设备，请先在项目设置中添加')
      return
    }
    const releasedAt = bDate ? new Date(`${bDate}T00:00:00`).toISOString() : undefined
    setBBusy(true)
    if (drawer.build) {
      api().versions.updateBuild(drawer.build.id, {
        kind: bKind,
        buildNumber: bNumber.trim() || '1',
        releasedAt: bDate ? new Date(`${bDate}T00:00:00`).toISOString() : undefined,
        downloadUrl: bUrl.trim() || undefined,
        channelType: bKind === 'internal' ? undefined : bChannel,
        deviceTypes: bKind === 'internal' ? undefined : bDevice,
        notes: bNotes.trim() || undefined,
        status: bStatus,
      })
        .then(() => { setDrawer(null); onChanged() })
        .catch((error: Error) => alertRef.current(error.message || '保存失败'))
        .finally(() => setBBusy(false))
      return
    }
    api().versions.addBuild({
      versionId: drawer.versionId,
      kind: bKind,
      buildNumber: bNumber.trim() || undefined,
      downloadUrl: bUrl.trim() || undefined,
      channelType: bKind === 'internal' ? undefined : bChannel,
      deviceTypes: bKind === 'internal' ? undefined : bDevice,
      notes: bNotes.trim() || undefined,
      status: bStatus,
      releasedAt,
    })
      .then(() => { setDrawer(null); onChanged() })
      .catch((error: Error) => alertRef.current(error.message || '发布失败'))
      .finally(() => setBBusy(false))
  }

  /** 测试包状态快捷切换（标记已发布 / 废弃） */
  const markBuildStatus = (container: ReleaseVersionWithBuilds, build: VersionBuild, status: ReleaseVersionStatus) => {
    const name = buildDisplayName(container.version, build.kind, build.buildNumber)
    const label = status === 'released' ? '标记为已发布' : '废弃'
    ask(`确认将 ${name} ${label}？`, () => {
      run(api().versions.updateBuild(build.id, { status }))
    }, { danger: status === 'deprecated' })
  }

  const removeBuild = (container: ReleaseVersionWithBuilds, build: VersionBuild) => {
    const name = buildDisplayName(container.version, build.kind, build.buildNumber)
    ask(`删除发布记录 ${name}？`, () => {
      run(api().versions.removeBuild(build.id), () => {
        if (drawer?.kind === 'build' && drawer.build?.id === build.id) setDrawer(null)
      })
    }, { title: '删除发布记录', danger: true })
  }

  /* ── 范围：添加 / 结转 / 验证 ── */
  const unassignedReqs = useMemo(() => reqs.filter((row) => !row.buildId), [reqs])
  const unassignedBugs = useMemo(() => bugs.filter((row) => !row.buildId), [bugs])
  const scopeMatches = (row: WorkRow) => !scopeQuery.trim() || row.title.toLowerCase().includes(scopeQuery.trim().toLowerCase())

  const openScopePicker = (kind: 'reqs' | 'bugs') => {
    setScopeKind(kind)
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
    /* 范围挂在测试包（发布记录）上：从测试包抽屉打开时目标为当前包 */
    const buildId = drawer?.kind === 'build' ? drawer.build?.id ?? null : null
    if (!buildId) { setScopeOpen(false); return }
    const requirementIds = scopeKind === 'reqs'
      ? unassignedReqs.filter((row) => scopePicked.has(row.id)).map((row) => row.id)
      : []
    const bugIds = scopeKind === 'bugs'
      ? unassignedBugs.filter((row) => scopePicked.has(row.id)).map((row) => row.id)
      : []
    if (requirementIds.length === 0 && bugIds.length === 0) { setScopeOpen(false); return }
    run(api().versions.linkBuildItems({ buildId, requirementIds, bugIds }), () => setScopeOpen(false))
  }

  /** 直接更新范围行状态（update 为全量覆盖，需带上整行字段） */
  const updateScopeStatus = (row: WorkRow, kind: 'reqs' | 'bugs', status: string) => {
    if (!status || status === row.status) return
    const input = { ...(row as unknown as TaskInput), status }
    const action = kind === 'bugs'
      ? api().bugs.update(row.id, input)
      : api().requirements.update(row.id, input)
    run(action)
  }

  /** 取消关联：二次确认后从测试包及所属正式版中断开（退回未分配池） */
  const unlinkScopeRow = (row: WorkRow, kind: 'reqs' | 'bugs') => {
    ask(`确认取消关联？\n「${row.title}」将同时从测试包和正式版中断开，退回未分配池。`, () => {
      const isBug = kind === 'bugs'
      run(api().versions.linkBuildItems({
        buildId: null,
        requirementIds: isBug ? [] : [row.id],
        bugIds: isBug ? [row.id] : [],
      }))
    }, { title: '取消关联', danger: true })
  }

  const reqScopeRows = drawerContainer ? reqs.filter((row) => row.versionId === drawerContainer.id) : []
  const bugScopeRows = drawerContainer ? bugs.filter((row) => row.versionId === drawerContainer.id) : []

  /** 范围行状态按钮：点击弹出状态菜单直接修改 */
  const renderScopeStatus = (row: WorkRow, kind: 'reqs' | 'bugs') => {
    const statusOptions = kind === 'bugs' ? BUG_STATUS : REQUIREMENT_STATUS
    return (
      <Dropdown
        trigger={<button type="button" className="ver-scope-status">{statusLabelOf(row.status)}</button>}
        width={140}
        align="right"
        items={statusOptions.map(([value, label]) => ({
          key: value,
          label,
          hidden: value === row.status,
          onSelect: () => updateScopeStatus(row, kind, value),
        }))}
      />
    )
  }

  /** 范围列表行（需求 / BUG 共用）：状态按钮 + 操作菜单 */
  const buildNameOf = (buildId?: string): string => {
    if (!buildId) return ''
    for (const container of containers) {
      const build = container.builds.find((item) => item.id === buildId)
      if (build) return buildDisplayName(container.version, build.kind, build.buildNumber)
    }
    return ''
  }

  const renderScopeRow = (row: WorkRow, kind: 'reqs' | 'bugs') => (
    <div key={row.id} className="ver-scope-row">
      <span className="ver-scope-title">{row.title}</span>
      {row.buildId && <span className="ver-scope-build">{buildNameOf(row.buildId)}</span>}
      <div className="ver-scope-actions">{renderScopeStatus(row, kind)}</div>
      <Dropdown
        trigger={<button type="button" className="ver-scope-more" title="操作">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
            <circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" />
          </svg>
        </button>}
        width={140}
        align="right"
        items={[{
          key: 'unlink',
          label: '取消关联',
          danger: true,
          onSelect: () => unlinkScopeRow(row, kind),
        }]}
      />
    </div>
  )


  return (
    <>
      {!drawerOnly && (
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
        <div className="ver-list">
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
            <Select
              value={reqFilter}
              options={requirementFilterOptions}
              onChange={setReqFilter}
              align="left"
              clearable
              showClearAlways
              searchable
              menuWidth={300}
              menuClassName="ver-filter-menu"
              placeholder="筛选需求"
              title="按需求筛选版本"
            />
            <Select
              value={bugFilter}
              options={bugFilterOptions}
              onChange={setBugFilter}
              align="left"
              clearable
              showClearAlways
              searchable
              menuWidth={300}
              menuClassName="ver-filter-menu"
              placeholder="筛选BUG"
              title="按 BUG 筛选版本"
            />
            <Select
              value={deviceFilter}
              options={deviceFilterOptions}
              onChange={setDeviceFilter}
              align="left"
              clearable
              showClearAlways
              menuWidth={160}
              menuClassName="ver-filter-menu"
              placeholder="筛选设备"
              title="按设备类型筛选版本"
            />
            <Select
              value={channelFilter}
              options={channelFilterOptions}
              onChange={setChannelFilter}
              align="left"
              clearable
              showClearAlways
              searchable
              menuWidth={200}
              menuClassName="ver-filter-menu"
              placeholder="筛选渠道"
              title="按渠道筛选版本"
            />
            {hasFilter && (
              <button
                type="button"
                className="task-filter-clear"
                onClick={() => {
                  setSearch('')
                  setReqFilter('')
                  setBugFilter('')
                  setDeviceFilter('')
                  setChannelFilter('')
                }}
              >清空筛选</button>
            )}
          </div>

          <TableHead columns={VERSION_HEAD_COLUMNS} sort={sort} onToggleSort={toggleSort} />

          {rows.map((container) => {
            const testBuilds = container.builds.filter((build) => build.kind !== 'production')
            return (
              <Fragment key={container.id}>
                {/* 正式版本行 */}
                <div
                  className="task-row ver-row"
                  onClick={() => openVersion(container)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(event) => { if (event.key === 'Enter') openVersion(container) }}
                >
                  <DeviceIconCell value={container.deviceTypes} />
                  <div className="task-col-title">
                    <div className="task-title-main">
                      <div className="task-title-line">
                        <span className="task-title">v{container.version}</span>
                        <span className="ver-build-tag production">正式</span>
                      </div>
                      {container.notes && (
                        <div className="task-desc" title={container.notes}>
                          {container.notes.replace(/[#*`>\[\]]/g, '').trim()}
                        </div>
                      )}
                    </div>
                  </div>
                  <MetadataCell column="channel" value={container.channelType} />
                  <div className="task-col-assoc">
                    <span
                      className="task-chip"
                      title={`需求 ${container.requirementCount} · BUG ${container.bugCount}${testBuilds.length > 0 ? ` · 测试 ${testBuilds.length}` : ''}`}
                    >
                      需求 {container.requirementCount} · BUG {container.bugCount}
                      {testBuilds.length > 0 ? ` · 测试 ${testBuilds.length}` : ''}
                    </span>
                  </div>
                  <div className="task-col-status"><span className="task-status">{VERSION_STATUS_LABELS[container.status]}</span></div>
                  <div className="task-col-created">{day(container.createdAt)}</div>
                  <div className="task-col-access">{day(releaseIsoOf(container))}</div>
                  <div className="ver-col-spacer" aria-hidden="true" />
                  <div className="task-col-actions">
                    <button
                      type="button"
                      className="ver-build-edit"
                      title="新增测试包"
                      onClick={(event) => { event.stopPropagation(); openBuild(container.id, null) }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 5v14M5 12h14" />
                      </svg>
                    </button>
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
                    <DeviceIconCell value={build.kind === 'internal' ? container.deviceTypes : build.deviceTypes} />
                    <div className="task-col-title">
                      <div className="task-title-main">
                        <div className="task-title-line ver-build-line">
                          <span className="task-title">{buildDisplayName(container.version, build.kind, build.buildNumber)}</span>
                          <span className={`ver-build-tag ${build.kind}`}>{VERSION_BUILD_KIND_LABELS[build.kind]}</span>
                        </div>
                        <div className="task-desc ver-build-desc" title={build.notes ?? build.downloadUrl ?? ''}>
                          {build.notes
                            ? build.notes
                            : build.downloadUrl
                              ? build.downloadUrl
                              : `测试包 · ${VERSION_BUILD_KIND_LABELS[build.kind]} · ${day(build.createdAt)}`}
                        </div>
                      </div>
                    </div>
                    <MetadataCell column="channel" value={build.kind === 'internal' ? container.channelType : build.channelType} />
                    <div className="task-col-assoc">
                      <span className="task-chip" title={`需求 ${reqs.filter((row) => row.buildId === build.id).length} · BUG ${bugs.filter((row) => row.buildId === build.id).length}`}>
                        需求 {reqs.filter((row) => row.buildId === build.id).length} · BUG {bugs.filter((row) => row.buildId === build.id).length}
                      </span>
                    </div>
                    <div className="task-col-status"><span className="task-status ver-build-status">{build.status ? VERSION_STATUS_LABELS[build.status] : '测试包'}</span></div>
                    <div className="task-col-created">{day(build.createdAt)}</div>
                    <div className="task-col-access">{day(build.releasedAt)}</div>
                    <div className="ver-col-spacer" aria-hidden="true" />
                    <div className="task-col-actions">
                      <BuildRowMenu
                        build={build}
                        onEdit={() => openBuild(container.id, build)}
                        onRelease={() => markBuildStatus(container, build, 'released')}
                        onDeprecate={() => markBuildStatus(container, build, 'deprecated')}
                        onDelete={() => removeBuild(container, build)}
                      />
                    </div>
                  </div>
                ))}
              </Fragment>
            )
          })}
        </div>
        {rows.length === 0 && <Empty title={emptyCopy.title} hint={emptyCopy.hint} />}
        </div>
      )}

        </>
      )}

      {/* ── 统一详情抽屉（任务清单同款）：版本内容 / 发布记录内容 ── */}
      {drawer && (drawerContainer || (drawer.kind === 'version' && drawer.creating)) && (
        <>
        <DrawerShell width={drawerWidth} resizing={resizing} onResizeStart={startResize} className="ver-drawer">
          <div className="task-drawer-body">
            {drawer.kind === 'version' ? (
              /* ═══ 版本抽屉：当前版本自身内容（与测试包抽屉同款式） ═══ */
              <>
                <div className="task-form">
                  <div className="task-form-row ver-metadata-fields">
                    <label className="field">
                      <span>版本号</span>
                      <input
                        value={vVersion}
                        onChange={(event) => setVVersion(event.target.value)}
                        placeholder="0.3.0（可带 v 前缀）"
                      />
                    </label>
                    <ChannelField value={vChannel} options={usedChannels} onChange={setVChannel} />
                    <label className="field">
                      <span>发布时间</span>
                      <button
                        type="button"
                        ref={vPlannedBtnRef}
                        className={`date-pick-btn${vPlanned ? '' : ' is-empty'}`}
                        onClick={() => setVPlannedOpen((v) => !v)}
                      ><span>{vPlanned || '选择日期'}</span><svg className="date-pick-chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg></button>
                      <Popover
                        open={vPlannedOpen}
                        anchor={vPlannedBtnRef.current}
                        width={304}
                        estimatedHeight={330}
                        maxHeight={360}
                        onOutsideClick={() => setVPlannedOpen(false)}
                      >
                        <div className="date-pick-cal">
                          <InspirationCalendar
                            counts={{}}
                            selectedDate={vPlanned || null}
                            onSelectDate={(value) => {
                              if (value) setVPlanned(value)
                              setVPlannedOpen(false)
                            }}
                          />
                        </div>
                      </Popover>
                    </label>
                    <label className="field">
                      <span>状态</span>
                      <Select
                        value={vStatus}
                        options={(Object.entries(VERSION_STATUS_LABELS) as Array<[ReleaseVersionStatus, string]>).map(([value, label]) => ({ value, label }))}
                        onChange={(value) => setVStatus(value as ReleaseVersionStatus)}
                      />
                    </label>
                  </div>
                  <DeviceField value={vDevice} projectTypes={projectTypes} onChange={setVDevice} />
                  <label className="field">
                    <span>内容介绍</span>
                    <textarea
                      className="ver-notes-textarea"
                      rows={3}
                      value={notesDraft ?? ''}
                      onChange={(event) => setNotesDraft(event.target.value)}
                      placeholder="该版本的内容介绍 / 更新说明（列表只显示一行）"
                    />
                  </label>
                  <label className="field">
                    <span>下载地址</span>
                    <input value={vUrl} onChange={(event) => setVUrl(event.target.value)} placeholder="App Store 链接 / 直装包 URL" />
                  </label>
                  {vError && <p className="form-error">{vError}</p>}
                </div>

                {!drawer.creating && drawerContainer ? (
                  <>
                    {/* 关联需求（汇总自全部测试包，不可添加） */}
                    <div className="ver-scope-block">
                      <div className="ver-section-head">
                        <div className="ver-scope-heading">关联需求（{reqScopeRows.length}）</div>
                      </div>
                      {reqScopeRows.length === 0 ? (
                        <div className="ver-scope-card">
                          <p className="ver-hint ver-scope-empty-pad">暂无关联需求。</p>
                        </div>
                      ) : (
                        <div className="ver-scope-card">
                          <div className="ver-scope-list">
                            {reqScopeRows.map((row) => renderScopeRow(row, 'reqs'))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 关联 BUG（汇总自全部测试包，不可添加） */}
                    <div className="ver-scope-block">
                      <div className="ver-section-head">
                        <div className="ver-scope-heading">关联 BUG（{bugScopeRows.length}）</div>
                      </div>
                      {bugScopeRows.length === 0 ? (
                        <div className="ver-scope-card">
                          <p className="ver-hint ver-scope-empty-pad">暂无关联 BUG。</p>
                        </div>
                      ) : (
                        <div className="ver-scope-card">
                          <div className="ver-scope-list">
                            {bugScopeRows.map((row) => renderScopeRow(row, 'bugs'))}
                          </div>
                        </div>
                      )}
                    </div>

                  </>
                ) : (
                  <p className="ver-hint" style={{ marginTop: 14 }}>
                    创建后即可在测试包抽屉中关联需求与 BUG。
                  </p>
                )}
              </>
            ) : (
              /* ═══ 发布记录抽屉：当前包自身内容（与版本抽屉同一套样式） ═══ */
              (() => {
                const build = drawerBuild
                const parent = drawerContainer
                if (!parent) return null
                /* 支持新建测试包（build 为空） */
                const isProd = build ? build.kind === 'production' : false
                const buildReqRows = build ? (isProd ? reqs.filter((row) => row.versionId === parent.id) : reqs.filter((row) => row.buildId === build.id)) : []
                const buildBugRows = build ? (isProd ? bugs.filter((row) => row.versionId === parent.id) : bugs.filter((row) => row.buildId === build.id)) : []
                const emptyReqHint = build ? (isProd ? '该版本暂无关联需求。' : '暂无关联需求，点击「＋ 添加」从未关联项勾选。') : '保存后可在该测试包中关联需求。'
                const emptyBugHint = build ? (isProd ? '该版本暂无关联 BUG。' : '暂无关联 BUG，点击「＋ 添加」从未关联项勾选。') : '保存后可在该测试包中关联 BUG。'
                return (
                  <>
                    <div className="task-form">
                      <div className="task-form-row ver-metadata-fields">
                        <div className="field">
                          <span>类型</span>
                          <div className="seg-tabs ver-build-kind-tabs" role="group" aria-label="测试版本类型">
                            {KIND_OPTIONS.map(([value, label]) => (
                              <button
                                type="button"
                                key={value}
                                className={bKind === value ? 'active' : ''}
                                aria-pressed={bKind === value}
                                onClick={() => setBKind(value)}
                              >{label}</button>
                            ))}
                          </div>
                        </div>
                        <label className="field">
                          <span>Build 号</span>
                          <input value={bNumber} onChange={(event) => setBNumber(event.target.value)} placeholder="如 1 / 128 / beta.3" />
                        </label>
                        <label className="field">
                          <span>发布时间</span>
                          <button
                            type="button"
                            ref={bDateBtnRef}
                            className={`date-pick-btn${bDate ? '' : ' is-empty'}`}
                            onClick={() => setBDateOpen((v) => !v)}
                          ><span>{bDate || '选择日期'}</span><svg className="date-pick-chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg></button>
                          <Popover
                            open={bDateOpen}
                            anchor={bDateBtnRef.current}
                            width={304}
                            estimatedHeight={330}
                            maxHeight={360}
                            onOutsideClick={() => setBDateOpen(false)}
                          >
                            <div className="date-pick-cal">
                              <InspirationCalendar
                                counts={{}}
                                selectedDate={bDate || null}
                                onSelectDate={(value) => {
                                  if (value) setBDate(value)
                                  setBDateOpen(false)
                                }}
                              />
                            </div>
                          </Popover>
                        </label>
                        <label className="field">
                          <span>状态</span>
                          <Select
                            value={bStatus}
                            options={(Object.entries(VERSION_STATUS_LABELS) as Array<[ReleaseVersionStatus, string]>).map(([value, label]) => ({ value, label }))}
                            onChange={(value) => setBStatus(value as ReleaseVersionStatus)}
                          />
                        </label>
                      </div>
                      {bKind !== 'internal' && (
                        <div className="task-form-row">
                          <ChannelField value={bChannel} options={usedChannels} onChange={setBChannel} />
                          <DeviceField value={bDevice} projectTypes={projectTypes} onChange={setBDevice} />
                        </div>
                      )}
                      <label className="field">
                        <span>内容介绍</span>
                        <textarea
                          className="ver-notes-textarea"
                          rows={3}
                          value={bNotes}
                          onChange={(event) => setBNotes(event.target.value)}
                          placeholder="该测试包的内容介绍 / 版本说明（列表只显示一行）"
                        />
                      </label>
                      <label className="field">
                        <span>下载地址</span>
                        <input value={bUrl} onChange={(event) => setBUrl(event.target.value)} placeholder="App Store 链接 / 直装包 URL" />
                      </label>
                    </div>
                    {/* 关联需求 / BUG：正式包为只读汇总；内测/公测包可添加 */}
                    <div className="ver-scope-block">
                      <div className="ver-section-head">
                        <div className="ver-scope-heading">
                          关联需求（{buildReqRows.length}）{isProd ? '，汇总自测试包' : ''}
                        </div>
                        {build && !isProd && (
                          <button className="btn-soft" onClick={() => openScopePicker('reqs')}>＋ 添加</button>
                        )}
                      </div>
                      {buildReqRows.length === 0 ? (
                        <div className="ver-scope-card">
                          <p className="ver-hint ver-scope-empty-pad">{emptyReqHint}</p>
                        </div>
                      ) : (
                        <div className="ver-scope-card">
                          <div className="ver-scope-list">
                            {buildReqRows.map((row) => renderScopeRow(row, 'reqs'))}
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="ver-scope-block">
                      <div className="ver-section-head">
                        <div className="ver-scope-heading">
                          关联 BUG（{buildBugRows.length}）{isProd ? '，汇总自测试包' : ''}
                        </div>
                        {build && !isProd && (
                          <button className="btn-soft" onClick={() => openScopePicker('bugs')}>＋ 添加</button>
                        )}
                      </div>
                      {buildBugRows.length === 0 ? (
                        <div className="ver-scope-card">
                          <p className="ver-hint ver-scope-empty-pad">{emptyBugHint}</p>
                        </div>
                      ) : (
                        <div className="ver-scope-card">
                          <div className="ver-scope-list">
                            {buildBugRows.map((row) => renderScopeRow(row, 'bugs'))}
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )
              })()
            )}
          </div>
          <footer className="task-drawer-foot">
            {drawer.kind === 'version' ? (
              <>
                <button className="btn-ghost" onClick={() => setDrawer(null)}>取消</button>
                <button className="btn-primary" onClick={submitVersion} disabled={vBusy}>
                  {drawer.creating ? (vBusy ? '创建中…' : '创建') : (vBusy ? '保存中…' : '保存')}
                </button>
              </>
            ) : (
              <>
                <button className="btn-ghost" onClick={() => setDrawer(null)}>取消</button>
                <button className="btn-primary" onClick={submitBuild} disabled={bBusy}>{bBusy ? '保存中…' : '保存'}</button>
              </>
            )}
          </footer>
        </DrawerShell>
        </>
      )}

      {/* ── 应用内确认弹窗 ── */}
      <Modal
        open={Boolean(confirmState)}
        title={confirmState?.title ?? '确认操作'}
        onClose={() => setConfirmState(null)}
        width={420}
        footer={<>
          <button className="btn-ghost" onClick={() => setConfirmState(null)}>取消</button>
          <button
            className={`btn-primary${confirmState?.danger ? ' ver-danger-solid' : ''}`}
            onClick={() => {
              const action = confirmState?.onConfirm
              setConfirmState(null)
              action?.()
            }}
          >确定</button>
        </>}>
        <p className="confirm-message">{confirmState?.message}</p>
      </Modal>

      {/* ── 添加范围（选择器，保持弹窗） ── */}
      <Modal
        open={scopeOpen}
        title={scopeKind === 'reqs' ? '添加需求' : '添加 BUG'}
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
          {scopeKind === 'reqs' ? (
            <>
              {unassignedReqs.filter(scopeMatches).map((row) => (
                <button key={row.id} type="button" className={`ver-pick${scopePicked.has(row.id) ? ' active' : ''}`} onClick={() => togglePicked(row.id)}>
                  <span>{scopePicked.has(row.id) ? '✓ ' : ''}{row.title}</span>
                  <small>{statusLabelOf(row.status)}</small>
                </button>
              ))}
              {unassignedReqs.filter(scopeMatches).length === 0 && <p className="ver-hint">没有未关联的需求</p>}
            </>
          ) : (
            <>
              {unassignedBugs.filter(scopeMatches).map((row) => (
                <button key={row.id} type="button" className={`ver-pick${scopePicked.has(row.id) ? ' active' : ''}`} onClick={() => togglePicked(row.id)}>
                  <span>{scopePicked.has(row.id) ? '✓ ' : ''}{row.title}</span>
                  <small>{statusLabelOf(row.status)}</small>
                </button>
              ))}
              {unassignedBugs.filter(scopeMatches).length === 0 && <p className="ver-hint">没有未关联的 BUG</p>}
            </>
          )}
        </div>
      </Modal>
    </>
  )
}
