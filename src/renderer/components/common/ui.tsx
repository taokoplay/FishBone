import { useEffect, useState } from 'react'


/** 应用内的通用展示组件与格式化工具 */

export interface WorkRow {
  id: string
  title: string
  status?: string
  priority?: string
  severity?: string
  source?: string
  description?: string
  createTime?: string
  updateTime?: string
  version?: string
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
    default: return null
  }
}

export function Logo() {
  return <img src="./branding/fishbone.svg" width="30" height="30" alt="" />
}

/* ── 徽标（灰阶） ─────────────────────────────── */
export function badgeLevel(text?: string): '' | 'b-high' | 'b-mid' | 'b-ok' {
  if (!text) return ''
  if (/高|严重|blocker|critical|P0|P1/.test(text)) return 'b-high'
  if (/已解决|已发布|已完成|done|resolved|verified|released/.test(text)) return 'b-ok'
  if (/中|处理中|测试中|in_progress|testing|major|P2/.test(text)) return 'b-mid'
  return ''
}

export function Badge({ text }: { text?: string }) {
  if (!text) return null
  return <span className={`badge ${badgeLevel(text)}`}>{text}</span>
}

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return <div className="empty"><p>{title}</p>{hint && <span>{hint}</span>}</div>
}

export function WorkList({ rows, kind }: { rows: WorkRow[]; kind: 'requirements' | 'bugs' }) {
  if (rows.length === 0) {
    return kind === 'requirements'
      ? <Empty title="暂无需求" hint="从渠道、用户访谈或个人规划中收集需求" />
      : <Empty title="暂无 BUG" hint="记录并跟踪开发过程中发现的问题" />
  }
  return <div className="row-list">{rows.map((r) => (
    <article key={r.id} className="work-row">
      <div className="work-top">
        <span className="work-title">{r.title}</span>
        <Badge text={kind === 'requirements' ? r.priority : r.severity} />
      </div>
      {r.description && <p className="work-desc">{r.description}</p>}
      <div className="meta">
        <span>{r.source ? `来源：${r.source}` : '来源：—'}</span>
        <span>状态：{r.status ?? '—'}</span>
        <span>{day(r.createTime)}</span>
      </div>
    </article>
  ))}</div>
}

/** 通用开关：受控组件，禁用态不可点 */
export function Switch({
  checked, onChange, disabled,
}: { checked: boolean; onChange: (next: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      className={`switch${checked ? ' on' : ''}`}
      onClick={() => { if (!disabled) onChange(!checked) }}
    >
      <span className="switch-knob" />
    </button>
  )
}

/* ── 两步确认的删除按钮（状态隔离在组件内，避免整页重渲染） ── */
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
