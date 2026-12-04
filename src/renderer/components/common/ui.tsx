import type { Inspiration } from '../../../shared/models'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ComboBox, Select } from './Select'
import { TableHead, timeValue, useTableSort, type SortState, type TableColumn } from './Table'
import { REQUIREMENT_STATUS, BUG_STATUS } from '../tasks/TaskEditor'


/** 应用内的通用展示组件与格式化工具 */

export interface WorkRow {
  id: string
  projectId?: string
  title: string
  category?: string
  tags?: string[]
  /** 所属版本容器 id（为空即在未分配池） */
  versionId?: string
  /** 关联的具体发布记录（测试包 id） */
  buildId?: string
  /** 版本文本快照 */
  version?: string
  fixVersion?: string
  projectTypes?: string[]
  attachments?: Array<{ id: string; name: string; kind: string; size: number; path: string }>
  acceptance?: string
  reproRate?: string
  environment?: string
  reproSteps?: string
  expected?: string
  actual?: string
  closeReason?: string
  status?: string
  priority?: string
  severity?: string
  source?: string
  description?: string
  createTime?: string
  updateTime?: string
  channel?: string
  releaseAt?: string | null
}

export const day = (s?: string | null) => (s ? s.slice(0, 10) : '—')

/* ── 图标（线性，跟随文字颜色） ─────────────────── */
export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const common = {
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
  }
  switch (name) {
    case 'house': return <svg {...common}><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h5v-6h4v6h5V9.5"/></svg>
    case 'compass': return <svg {...common}><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5Z"/></svg>
    case 'clock': return <svg {...common}><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>
    case 'book': return <svg {...common}><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V4a1 1 0 0 0-1-1H6.5A2.5 2.5 0 0 0 4 5.5v14Z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/><path d="M9 7h7"/></svg>
    case 'check': return <svg {...common}><path d="M9 6h11"/><path d="M9 12h11"/><path d="M9 18h11"/><path d="m3 6 1.5 1.5L7 5"/><path d="m3 12 1.5 1.5L7 11"/><path d="m3 18 1.5 1.5L7 17"/></svg>
    case 'tag': return <svg {...common}><path d="M12 2H2v10l9.3 9.3a1 1 0 0 0 1.4 0l8.6-8.6a1 1 0 0 0 0-1.4L12 2Z"/><circle cx="7" cy="7" r="1.4"/></svg>
    case 'user': return <svg {...common}><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/></svg>
    case 'chev': return <svg {...common}><path d="m6 9 6 6 6-6"/></svg>
    case 'panel': return <svg {...common}><rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M9.5 4.5v15"/></svg>
    case 'sliders': return <svg {...common}><path d="M4 7.5h16"/><circle cx="9" cy="7.5" r="2.1"/><path d="M4 16.5h16"/><circle cx="15" cy="16.5" r="2.1"/></svg>
    case 'database': return <svg {...common}><ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.66 3.13 3 7 3s7-1.34 7-3V6"/><path d="M5 12v6c0 1.66 3.13 3 7 3s7-1.34 7-3v-6"/></svg>
    case 'info': return <svg {...common}><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><path d="M12 7.8v.01"/></svg>
    case 'sun': return <svg {...common}><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/></svg>
    case 'search': return <svg {...common}><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>
    case 'plus': return <svg {...common}><path d="M12 5v14M5 12h14"/></svg>
    case 'refresh': return <svg {...common}><path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v4h-4"/></svg>
    case 'dots': return <svg {...common} strokeWidth={2.6}><path d="M6 12h.01M12 12h.01M18 12h.01"/></svg>
    case 'folder': return <svg {...common}><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h7A1.5 1.5 0 0 1 19 10v7a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 3 17V7.5Z"/></svg>
    case 'mcp': return <svg {...common}>
      <circle cx="12" cy="12" r="3" />
      <rect x="3" y="3" width="5.2" height="5.2" rx="1.5" />
      <rect x="15.8" y="3" width="5.2" height="5.2" rx="1.5" />
      <rect x="3" y="15.8" width="5.2" height="5.2" rx="1.5" />
      <rect x="15.8" y="15.8" width="5.2" height="5.2" rx="1.5" />
      <path d="m9.9 9.9-1.9-1.9M14.1 9.9l1.9-1.9M9.9 14.1l-1.9 1.9M14.1 14.1l1.9 1.9" />
    </svg>
    case 'trash': return <svg {...common}><path d="M4 7h16"/><path d="M9 7V5h6v2"/><path d="M6 7v12a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7"/><path d="M10 11v5M14 11v5"/></svg>
    case 'pen': return <svg {...common}><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m14.5 5.5 3 3"/></svg>
    case 'lock': return <svg {...common}><rect x="4" y="10" width="16" height="10" rx="2.4"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><path d="M12 14v2.4"/></svg>
    case 'bulb': return <svg {...common}><path d="M12 3a6 6 0 0 0-3.6 10.8c.38.29.6.75.6 1.23V16h6v-.97c0-.48.22-.94.6-1.23A6 6 0 0 0 12 3Z"/><path d="M9.5 19h5"/><path d="M10.5 21.5h3"/></svg>
    default: return null
  }
}

export function Logo() {
  return <img src="./branding/fishbone-small.svg" width="30" height="30" alt="" />
}

/* ── 徽标（灰阶） ─────────────────────────────── */
export function badgeLevel(text?: string): '' | 'b-high' | 'b-mid' | 'b-ok' {
  if (!text) return ''
  if (/P0|高|严重|blocker|critical/.test(text)) return 'b-high'
  if (/已解决|已发布|已完成|done|resolved|verified|released/.test(text)) return 'b-ok'
  if (/P1|P2|中|处理中|测试中|in_progress|testing|major/.test(text)) return 'b-mid'
  if (/P3|低|minor/.test(text)) return ''
  return ''
}

export function Badge({ text }: { text?: string }) {
  if (!text) return null
  return <span className={`badge ${badgeLevel(text)}`}>{text}</span>
}

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="empty">
      <img className="empty-art" src="./branding/empty-state.png" alt="" draggable={false} />
      <p>{title}</p>
      {hint && <span>{hint}</span>}
    </div>
  )
}

/** 统一成 P0–P3 徽标：严重程度与历史中文优先级都映射过来 */
const SEVERITY_LABEL: Record<string, string> = {
  blocker: 'P0', critical: 'P1', major: 'P2', minor: 'P3',
}
const PRIORITY_LABEL: Record<string, string> = {
  紧急: 'P0', 高: 'P1', 中: 'P2', 低: 'P3',
}

const badgeText = (kind: 'requirements' | 'bugs', row: WorkRow): string => {
  const raw = kind === 'requirements' ? row.priority : row.severity
  if (!raw) return ''
  return (kind === 'requirements' ? PRIORITY_LABEL[raw] : SEVERITY_LABEL[raw]) ?? raw
}

/** 中文日期：2025年9月27日 */
const cnDate = (iso?: string | null) => {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
}

/* ── 任务清单排序 ─────────────────────────────── */
type TaskSortKey = 'priority' | 'created' | 'updated'

/** 重要程度权重：P0 最优先；中文 / 英文历史值经 badgeText 归一后取数字，未填写返回 null */
const priorityRank = (kind: 'requirements' | 'bugs', row: WorkRow): number | null => {
  const match = /P(\d+)/i.exec(badgeText(kind, row))
  return match ? Number(match[1]) : null
}

/** 参与排序的时间：创建时间取 createTime，更新时间缺省时退到创建时间 */
const sortTimeOf = (row: WorkRow, key: TaskSortKey): number =>
  timeValue(key === 'created' ? row.createTime : row.updateTime ?? row.createTime)

/**
 * 任务清单排序：重要程度 / 创建时间 / 更新时间。
 * 未填重要程度的行永远沉底；同级（同优先级 / 同一天）按更新时间倒序，顺序稳定。
 */
const sortWorkRows = (rows: WorkRow[], kind: 'requirements' | 'bugs', sort: SortState<TaskSortKey>): WorkRow[] =>
  [...rows].sort((a, b) => {
    if (sort.key === 'priority') {
      const left = priorityRank(kind, a)
      const right = priorityRank(kind, b)
      if (left !== right) {
        if (left === null) return 1
        if (right === null) return -1
        return sort.dir === 'desc' ? left - right : right - left
      }
    } else {
      const left = sortTimeOf(a, sort.key)
      const right = sortTimeOf(b, sort.key)
      if (left !== right) return sort.dir === 'desc' ? right - left : left - right
    }
    return sortTimeOf(b, 'updated') - sortTimeOf(a, 'updated')
  })

/** 任务清单表头：列宽由 .task-table 的 --table-cols 决定，这里只声明列与排序键 */
const TASK_HEAD_COLUMNS: TableColumn<TaskSortKey>[] = [
  { className: 'task-col-title', label: '标题', sortKey: 'priority', sortName: '重要程度', note: 'P0 最优先' },
  { className: 'task-col-status', label: '状态' },
  { className: 'task-col-created', label: '创建时间', sortKey: 'created' },
  { className: 'task-col-access', label: '更新时间', sortKey: 'updated' },
  { className: 'task-col-actions', label: '' },
]

/** 行尾「⋯」菜单：复制标题 / 来源 / ID */
function RowMenu({ row, kind, onDelete, linkedInspirations, onPreviewInspiration }: {
  row: WorkRow
  kind: 'requirements' | 'bugs'
  onDelete?: (row: WorkRow) => void
  /** 该需求已关联的灵感（菜单顶部展示） */
  linkedInspirations?: Inspiration[]
  /** 点击灵感 / 查看灵感 → 预览弹窗（传入要展示的所有灵感） */
  onPreviewInspiration?: (list: Inspiration[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [arming, setArming] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) {
        setOpen(false)
        setArming(false)
      }
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        setArming(false)
      }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const copy = (value?: string) => {
    setOpen(false)
    if (value) navigator.clipboard?.writeText(value).catch(() => undefined)
  }

  const closeMenu = () => { setOpen(false); setArming(false) }

  return (
    <div className="task-row-menu" ref={wrapRef}>
      <button className="task-more" title="更多" onClick={(event) => { event.stopPropagation(); setOpen((v) => { if (v) setArming(false); return !v }) }}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" />
        </svg>
      </button>
      {open && (
        <div className="menu task-row-menu-panel" onClick={(event) => event.stopPropagation()}>
          {(linkedInspirations ?? []).length > 0 && (
            <>
              <button
                className="menu-item menu-item-ins"
                onClick={() => {
                  closeMenu()
                  onPreviewInspiration?.(linkedInspirations ?? [])
                }}
              >
                查看灵感
              </button>
              <div className="menu-divider" />
            </>
          )}
          <button className="menu-item" onClick={() => copy(row.title)}>复制标题</button>
          <button className="menu-item" onClick={() => copy(row.source)}>复制来源</button>
          <button className="menu-item" onClick={() => copy(row.id)}>复制 ID</button>
          {onDelete && (
            <>
            <div className="menu-divider" />
            <button
              className={`menu-item danger${arming ? ' arming' : ''}`}
              onClick={() => {
                if (!arming) { setArming(true); return }
                closeMenu()
                onDelete(row)
              }}
            >
              <Icon name="trash" size={15} />{arming ? '确认删除' : '删除'}
            </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** 任务清单表格：标题(含描述与标签) / 状态 / 创建时间 / 更新时间 */
export function WorkList({
  rows, kind, owner, ownerInitial, onEdit, onDelete, tagLibrary, inspirationCountOf, inspirationsOf,
}: {
  rows: WorkRow[]
  kind: 'requirements' | 'bugs'
  owner?: string
  ownerInitial?: string
  onEdit?: (row: WorkRow) => void
  onDelete?: (row: WorkRow) => void
  /** 标签库：标签筛选候选 = 标签库 + 数据中出现的标签 */
  tagLibrary?: string[]
  /** 某需求已关联的灵感数量（关联灵感筛选） */
  inspirationCountOf?: (requirementId: string) => number
  /** 某需求已关联的灵感列表（行菜单展示 + 预览） */
  inspirationsOf?: (requirementId: string) => Inspiration[]
}) {
  /** 排序：默认更新时间倒序；公共表头负责切换列与方向 */
  const [sort, toggleSort] = useTableSort<TaskSortKey>('updated')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [versionFilter, setVersionFilter] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [tagFilter, setTagFilter] = useState('')
  const [inspFilter, setInspFilter] = useState('')
  /** 行菜单点击灵感 / 查看灵感 → 只读预览弹窗（列表） */
  const [previewList, setPreviewList] = useState<Inspiration[] | null>(null)

  // 状态枚举 ↔ 中文标签（与 TaskEditor 枚举一致，前端为准）
  const statusPairs = kind === 'requirements' ? REQUIREMENT_STATUS : BUG_STATUS
  const statusLabelOf = (value?: string | null) =>
    statusPairs.find(([v]) => v === value)?.[1] ?? value ?? ''
  // 筛选按枚举值过滤、按中文标签展示；数据里的未知值（旧库残留）原样附带
  // 首项固定「全部」：空值 = 不按状态过滤，选中具体值后可悬停按钮 × 取消
  const statusOptions = useMemo(() => {
    const preset = statusPairs.map(([value, label]) => ({ value, label }))
    const extra = [...new Set(
      rows.map((row) => row.status).filter(
        (value): value is string => Boolean(value) && !statusPairs.some(([v]) => v === value),
      ),
    )].map((value) => ({ value, label: value }))
    return [{ value: '', label: '全部' }, ...preset, ...extra]
  }, [kind, rows, statusPairs])
  const versionOptions = useMemo(() => [...new Set(rows.flatMap((row) => [row.version, row.fixVersion]).filter(Boolean))].sort() as string[], [rows])
  const categoryOptions = useMemo(() => [...new Set(rows.map((row) => row.category).filter(Boolean))].sort() as string[], [rows])
  const tagOptions = useMemo(
    () => [...new Set([...(tagLibrary ?? []), ...rows.flatMap((row) => row.tags ?? [])])].sort() as string[],
    [tagLibrary, rows],
  )

  const filtered = rows.filter((row) => {
    if (search && !row.title.toLowerCase().includes(search.trim().toLowerCase())) return false
    if (statusFilter && row.status !== statusFilter) return false
    if (versionFilter && row.version !== versionFilter && row.fixVersion !== versionFilter) return false
    if (categoryFilter && row.category !== categoryFilter) return false
    if (tagFilter && !(row.tags ?? []).includes(tagFilter)) return false
    if (inspFilter && inspirationCountOf) {
      const count = inspirationCountOf(row.id)
      if (inspFilter === '有关联灵感' && count === 0) return false
      if (inspFilter === '无关联灵感' && count > 0) return false
    }
    return true
  })

  const sorted = sortWorkRows(filtered, kind, sort)

  if (rows.length === 0) {
    return kind === 'requirements'
      ? <Empty title="暂无需求" hint="从渠道、用户访谈或个人规划中收集需求" />
      : <Empty title="暂无 BUG" hint="记录并跟踪开发过程中发现的问题" />
  }

  return (
    <div className="task-list">
    <div className="task-table">
      <div className="task-filters">
        <div className="task-search">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
          </svg>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索标题"
          />
          {search && (
            <button type="button" className="task-search-clear" title="清空" onClick={() => setSearch('')}>×</button>
          )}
        </div>
        <Select value={statusFilter} options={statusOptions} onChange={setStatusFilter} align="left" clearable />
        <ComboBox value={versionFilter} options={versionOptions} onChange={setVersionFilter} freeText={false} placeholder="版本" menuWidth={140} clearable />
        <ComboBox value={categoryFilter} options={categoryOptions} onChange={setCategoryFilter} freeText={false} placeholder="分类" menuWidth={140} clearable />
        <ComboBox value={tagFilter} options={tagOptions} onChange={setTagFilter} freeText={false} placeholder="标签" menuWidth={140} clearable />
        {inspirationCountOf && (
          <ComboBox
            value={inspFilter}
            options={['有关联灵感', '无关联灵感']}
            onChange={setInspFilter}
            freeText={false}
            placeholder="关联灵感"
            menuWidth={140}
            clearable
          />
        )}
        <button type="button" className="task-filter-clear" onClick={() => {
          setSearch(''); setStatusFilter(''); setVersionFilter(''); setCategoryFilter(''); setTagFilter(''); setInspFilter('')
        }}>清空筛选</button>
      </div>

      <TableHead columns={TASK_HEAD_COLUMNS} sort={sort} onToggleSort={toggleSort} />

      {sorted.map((row) => (
        <div
          className="task-row"
          key={row.id}
          onClick={() => onEdit?.(row)}
          role={onEdit ? 'button' : undefined}
          tabIndex={onEdit ? 0 : undefined}
          onKeyDown={(event) => { if (onEdit && event.key === 'Enter') onEdit(row) }}
        >
          <div className="task-col-title">
            <Badge text={badgeText(kind, row)} />
            <div className="task-title-main">
              <div className="task-title-line">
                <span className="task-title" title={row.title}>{row.title}</span>
              </div>
              {row.description && (
                <div className="task-desc" title={row.description}>
                  {row.description.replace(/[#*`>\-\[\]]/g, '').trim()}
                </div>
              )}
              <div className="task-chips">
                {(row.tags ?? []).map((tag) => (
                  <span className="task-chip tag" key={tag}>#{tag}</span>
                ))}
                {row.version && <span className="task-chip tag" key="ver">#{row.version}</span>}
                {row.fixVersion && <span className="task-chip tag" key="fixver">#{row.fixVersion}</span>}
                {row.category && <span className="task-chip category">{row.category}</span>}
                {(row.projectTypes ?? []).slice(0, 3).map((type) => (
                  <span className="task-chip" key={type}>{type}</span>
                ))}
                {row.attachments && row.attachments.length > 0 && (
                  <span className="task-chip attach">📎 {row.attachments.length}</span>
                )}
                {(inspirationCountOf?.(row.id) ?? 0) > 0 && (
                  <span className="task-chip attach" title="已关联灵感数量">灵感 {inspirationCountOf?.(row.id)}</span>
                )}
              </div>
            </div>
          </div>
          <div className="task-col-status"><span className="task-status">{statusLabelOf(row.status)}</span></div>
          <div className="task-col-created">{cnDate(row.createTime)}</div>
          <div className="task-col-access">{cnDate(row.updateTime ?? row.createTime)}</div>
          <div className="task-col-actions">
            <RowMenu
              row={row}
              kind={kind}
              onDelete={onDelete}
              linkedInspirations={inspirationsOf?.(row.id)}
              onPreviewInspiration={setPreviewList}
            />
          </div>
        </div>
      ))}

      {sorted.length > 0 && <div className="task-end"><i /><span>已经到底了</span><i /></div>}

      {previewList && previewList.length > 0 && (
        <div className="ins-preview-mask" onClick={() => setPreviewList(null)}>
          <div className="ins-preview-modal" onClick={(event) => event.stopPropagation()}>
            <div className="ins-preview-head">
              <span>关联灵感（{previewList.length}）</span>
              <button type="button" className="ins-preview-close" onClick={() => setPreviewList(null)}>×</button>
            </div>
            <div className="ins-preview-body">
              {previewList.map((ins) => (
                <div key={ins.id} className="ins-preview-item">
                  <div className="ins-preview-text">{ins.content || '（空灵感）'}</div>
                  {(ins.tags ?? []).length > 0 && (
                    <div className="ins-preview-tags">
                      {(ins.tags ?? []).map((tag) => <span key={tag} className="ins-chip">#{tag}</span>)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

    </div>

      {sorted.length === 0 && (
        <Empty
          title={kind === 'requirements' ? '没有符合条件的需求' : '没有符合条件的 BUG'}
          hint="调整筛选条件，或清空筛选"
        />
      )}
    </div>
  )
}

/* ── 两步确认的删除按钮（状态隔离在组件内，避免整页重渲染） ── */
/** 通用开关：受控组件，禁用态不可点 */
export function Switch({
  checked, onChange, disabled, 'aria-labelledby': labelledBy, 'aria-describedby': describedBy,
}: { checked: boolean; onChange: (next: boolean) => void; disabled?: boolean; 'aria-labelledby'?: string; 'aria-describedby'?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      className={`switch${checked ? ' on' : ''}`}
      onClick={() => { if (!disabled) onChange(!checked) }}
    >
      <span className="switch-knob" />
    </button>
  )
}

export function ConfirmDeleteButton({ resetKey, onConfirm }: { resetKey: string; onConfirm: () => void }) {
  const [arming, setArming] = useState(false)

  useEffect(() => { setArming(false) }, [resetKey])

  useEffect(() => {
    if (!arming) return
    const timer = window.setTimeout(() => setArming(false), 4000)
    return () => window.clearTimeout(timer)
  }, [arming])

  return (
    <button
      className={`btn-danger${arming ? ' arming' : ''}`}
      onClick={() => (arming ? onConfirm() : setArming(true))}
    >{arming ? '确认删除' : '删除项目'}</button>
  )
}

/* ── 菜单中的两步删除项：第一次点击变为「确认删除」，再点一次才执行 ── */
export function ConfirmMenuDeleteItem({ resetKey, onConfirm }: { resetKey: string; onConfirm: () => void }) {
  const [arming, setArming] = useState(false)

  useEffect(() => { setArming(false) }, [resetKey])

  useEffect(() => {
    if (!arming) return
    const timer = window.setTimeout(() => setArming(false), 4000)
    return () => window.clearTimeout(timer)
  }, [arming])

  return (
    <button
      className={`menu-item danger${arming ? ' arming' : ''}`}
      onClick={() => (arming ? onConfirm() : setArming(true))}
    >
      <Icon name="trash" size={15} />{arming ? '确认删除' : '删除项目'}
    </button>
  )
}
