import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ActivityItem, ActivitySnapshot } from '../../shared/activity'
import type { Project } from '../../shared/models'
import { Icon } from './common/ui'
import './ActivityPanel.css'

const domains = { knowledge: '知识库', version: '版本迭代', task: '任务清单', inspiration: '灵感', project: '项目', other: '工具' }
const subjects = { vault: '知识库', folder: '文件夹', document: '文档', version: '版本', build: '发布记录', task: '任务', inspiration: '灵感', project: '项目', other: '工具' }
const actions = { read: '读取', create: '创建', bind: '绑定', update: '更新', append: '追加', move: '移动', delete: '删除' }
const phases = { started: '进行中', succeeded: '已完成', failed: '失败', partial: '部分完成', unknown: '结果待确认' }
const attention = (row: ActivityItem) => ['failed', 'partial', 'unknown'].includes(row.phase)
const titleFor = (row: ActivityItem) => row.subject === 'document' && row.action === 'delete'
  ? '文档移入回收站' : `${actions[row.action]}${subjects[row.subject]}`
const fmtTime = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
const fmtDay = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' })
function timeLabel(value: number) {
  const date = new Date(value)
  return `${date.toDateString() === new Date().toDateString() ? '' : `${fmtDay.format(date)} `}${fmtTime.format(date)}`
}

type ProjectInfo = Pick<Project, 'id' | 'name'>
interface Props {
  projects: ProjectInfo[]
  onNavigate?: (projectId: string, domain: ActivityItem['domain']) => void
}

function groupByProject(rows: ActivityItem[]) {
  const groups = new Map<string | null, ActivityItem[]>()
  for (const item of rows) {
    if (!groups.has(item.projectId)) groups.set(item.projectId, [])
    groups.get(item.projectId)!.push(item)
  }
  return Array.from(groups)
}

function ActivityDialog({ projects, onNavigate, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [snapshot, setSnapshot] = useState<ActivitySnapshot | null>(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [filter, setFilter] = useState<'all' | 'attention'>('all')
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => { element.close() }
  }, [])
  useEffect(() => {
    const api = window.desktopApi?.activity
    if (!api) { setError(true); return }
    let disposed = false
    let sawPush = false
    const receive = (next: ActivitySnapshot) => {
      if (disposed) return
      setSnapshot(previous => previous && previous.cursor > next.cursor ? previous : next)
      setError(false)
    }
    const unsubscribe = api.onChanged(next => { sawPush = true; receive(next) })
    api.get().then(next => { if (!sawPush) receive(next) }).catch(() => { if (!disposed && !sawPush) setError(true) })
    return () => { disposed = true; unsubscribe() }
  }, [attempt])

  const recent = snapshot?.recent ?? []
  const active = snapshot?.active ?? []
  const issues = recent.filter(attention)
  // Stable within this open panel; never render persisted session tokens.
  const sessionLabels = useRef(new Map<string, number>()).current
  for (const row of [...active, ...recent]) {
    if (row.source === 'mcp' && !sessionLabels.has(row.sessionId)) sessionLabels.set(row.sessionId, sessionLabels.size + 1)
  }
  const projectNames = new Map(projects.map(p => [p.id, p.name]))
  const activeWrites = active.filter(item => item.domain === 'knowledge' && item.action !== 'read').length
  function rowsFor(items: ActivityItem[]) {
    return groupByProject(items).map(([projectId, rows]) => {
      const project = projectId ? projectNames.get(projectId) : null
      const identified = new Set(rows.filter(r => r.phase === 'succeeded' && r.action !== 'read' && r.resourceKey).map(r => `${r.domain}/${r.subject}/${r.resourceKey}`)).size
      return <section className="activity-project" key={projectId ?? 'global'}>
        <header><strong>{projectId ? project ?? '历史项目' : '未关联项目'}</strong><span>{rows.length} 次操作{identified > 0 ? ` · 涉及 ${identified} 个已确认变更条目` : ''}</span></header>
        <ul>{rows.map(row => <li key={row.id}>
          <div className="activity-operation"><strong>{titleFor(row)}</strong><small>{row.source === 'mcp' ? `MCP 会话 ${sessionLabels.get(row.sessionId)}` : '桌面操作'} · {domains[row.domain]}</small>{attention(row) && <small>{row.phase === 'partial' ? '已有部分变更，请先核对项目内容。' : row.phase === 'unknown' ? '未收到最终结果，请核对项目内容。' : '操作失败，请在发起操作的一端查看原因。'}</small>}</div>
          <span className={`activity-phase activity-phase-${row.phase}`}>{phases[row.phase]}</span>
          <time dateTime={new Date(row.updatedAt).toISOString()}>{timeLabel(row.updatedAt)}</time>
          {project && projectId && onNavigate && row.domain !== 'other' && <button type="button" className="activity-link" onClick={() => { close(); onNavigate(projectId, row.domain) }} aria-label={`查看${project}的${domains[row.domain]}`}>查看{domains[row.domain]}</button>}
        </li>)}</ul>
      </section>
    })
  }

  return createPortal(<dialog ref={dialog} className="activity-dialog" aria-labelledby="activity-panel-title"
    onCancel={e => { e.preventDefault(); close() }}
    onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } else if (e.key !== 'Tab') e.stopPropagation() }}
    onClick={e => { if (e.target === e.currentTarget) { const b = e.currentTarget.getBoundingClientRect(); if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) close() } }}>
    <header className="activity-heading"><div><h2 id="activity-panel-title">活动中心</h2><p>查看 FishBone 桌面端与 MCP 会话的项目操作。</p></div>
      <button type="button" autoFocus className="activity-close" aria-label="关闭活动中心" onClick={close}>×</button></header>
    {error ? <div className="activity-empty" role="alert">活动记录读取失败。<button className="activity-link" onClick={() => setAttempt(n => n + 1)}>重试</button></div> : !snapshot ? <p className="activity-empty" role="status">正在读取活动…</p> : <>
      <div className="activity-stats" role="status"><strong>{activeWrites ? '知识库正在更新' : active.length ? '有操作正在执行' : '当前空闲'}</strong>
        <span>{active.length} 项进行中 · {snapshot.activeSessions} 个活跃会话</span></div>
      <div className="activity-scroll">
        {active.length > 0 && <section><h3>正在执行</h3>{rowsFor(active)}</section>}
        <section><div className="activity-filter"><h3>最近活动</h3><div role="group" aria-label="筛选最近活动">{(['all', 'attention'] as const).map(value =>
          <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value === 'all' ? '全部' : `待查看 (${issues.length})`}</button>
        )}</div></div>
        {(filter === 'all' ? recent : issues).length ? rowsFor(filter === 'all' ? recent : issues) : <p className="activity-empty">{filter === 'all' ? '暂无已结束的操作' : '暂无需要查看的结果'}</p>}
        </section>
      </div>
    </>}
  </dialog>, document.body)
}

export function ActivityPanel(props: Props) {
  const [open, setOpen] = useState(false)
  useEffect(() => window.desktopApi?.activity?.onOpenPanel(() => setOpen(true)), [])
  return <>
    <button type="button" className={`fn-btn${open ? ' active' : ''}`} aria-label="活动中心" title="活动中心" aria-haspopup="dialog" aria-expanded={open}
      onClick={() => setOpen(true)}><Icon name="clock" size={23} /></button>
    {open && <ActivityDialog {...props} close={() => setOpen(false)} />}
  </>
}
