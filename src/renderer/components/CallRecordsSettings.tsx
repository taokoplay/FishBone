import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ActivityPhase, ActivitySubject, CallRecord, CallStats, KnowledgeOperation } from '../../shared/activity'
import { isProjectIconUrl } from '../../shared/models'
import type { Project } from '../../shared/models'
import { Modal } from './Modal'
import { Select } from './common/Select'
import { toast } from './common/Toast'
import { CallRecordDetailDrawer } from './CallRecordDetailDrawer'
import { CallRecordStats } from './CallRecordStats'
import { CallRecordProjectStats } from './CallRecordProjectStats'
import { CallRecordProjectDrawer } from './CallRecordProjectDrawer'
import { CallsRecordList } from './CallsRecordList'
import { ACTION_LABELS } from './CallRecordStats.labels'
import './CallRecordsSettings.css'

type Range = 'today' | '7d' | 'all'

/** 明细分页：每次触底追加的条数（与主进程单页上限 500 保持距离） */
const PAGE_SIZE = 100

const RANGES: Array<{ id: Range; label: string }> = [
  { id: 'today', label: '今天' },
  { id: '7d', label: '近 7 天' },
  { id: 'all', label: '全部' },
]


/**
 * 设置 → 集成 → 调用记录。
 * 列出桌面端与各 MCP 凭证对项目的操作，可按项目、凭证和时间筛选。
 */
export function CallRecordsSettings({ projects }: { projects: Project[] }): React.JSX.Element {
  const [range, setRange] = useState<Range>('7d')
  const [client, setClient] = useState('all')
  /** 明细分页：已加载的偏移量与同条件总条数（触底追加，筛选或时间变化时重置） */
  const [offset, setOffset] = useState(0)
  const [total, setTotal] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const offsetRef = useRef(0)
  /** 明细页的项目筛选：'all' 或项目 id；概况页不用（项目表已按项目统计） */
  const [projectId, setProjectId] = useState('all')
  /** 明细页的动作类型筛选：'all' 或 action 键（read / create / update / delete 等） */
  const [action, setAction] = useState('all')
  const [items, setItems] = useState<CallRecord[]>([])
  const [clients, setClients] = useState<string[]>([])
  const [stats, setStats] = useState<CallStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [clearOpen, setClearOpen] = useState(false)
  /* 页面分段：概况 = 指标 + 曲线 + 项目统计，明细 = 流水 */
  const [tab, setTab] = useState<'overview' | 'records'>('overview')
  /** 点项目统计表行：打开该项目调用明细抽屉 */
  const [projectStatDrawer, setProjectStatDrawer] = useState<Project | null>(null)
  const [detail, setDetail] = useState<CallRecord | null>(null)
  const latestRequest = useRef(0)

  const projectsById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects])

  const since = useMemo(() => {
    if (range === 'today') return new Date().setHours(0, 0, 0, 0)
    if (range === '7d') return Date.now() - 7 * 86400000
    return 0
  }, [range])

  const load = useCallback(() => {
    const request = ++latestRequest.current
    setLoading(true)
    offsetRef.current = 0
    const query = { client: client === 'all' ? null : client, since, /* 项目/动作筛选只作用于明细流水；概况的项目统计抽屉要拿全量 */ projectId: tab === 'records' && projectId !== 'all' ? projectId : undefined, action: tab === 'records' && action !== 'all' ? action : undefined, limit: PAGE_SIZE, offset: 0 }
    window.desktopApi?.activity.list(query)
      .then((data) => {
        if (request !== latestRequest.current) return
        setItems(data.items)
        setClients(data.clients)
        setTotal(data.total)
        setOffset(data.items.length)
        offsetRef.current = data.items.length
        // 选中的凭证被清理后回退到全部
        setClient((current) => (current !== 'all' && !data.clients.includes(current) ? 'all' : current))
      })
      .catch(() => {
        if (request !== latestRequest.current) return
        setItems([])
        setTotal(0)
        setOffset(0)
        offsetRef.current = 0
        toast('读取调用记录失败，请刷新重试')
      })
      .finally(() => {
        if (request === latestRequest.current) setLoading(false)
      })
    /* 统计独立加载：读预聚合表，列表被清理后数字仍在 */
    const statsRequest = request
    window.desktopApi?.activity.stats({
      client: client === 'all' ? undefined : client,
      since,
      /* 选「今天」时按小时看 24 小时曲线；其余按天 */
      granularity: range === 'today' ? 'hour' : 'day',
    })
      .then((data) => { if (statsRequest === latestRequest.current) setStats(data.stats) })
      .catch(() => undefined)
  }, [client, since, range, tab, projectId, action])

  useEffect(() => { load() }, [load])
  useEffect(() => window.desktopApi?.activity.onChanged(load), [load])

  /** 滚动触底追加下一页：沿用灵感页的滚动容器探测（.module-body） */
  const loadMore = useCallback(() => {
    const api = window.desktopApi
    if (!api || loadingMore || loading || offsetRef.current >= total) return
    const request = latestRequest.current
    setLoadingMore(true)
    api.activity.list({ client: client === 'all' ? null : client, since, projectId: tab === 'records' && projectId !== 'all' ? projectId : undefined, action: tab === 'records' && action !== 'all' ? action : undefined, limit: PAGE_SIZE, offset: offsetRef.current })
      .then((data) => {
        if (request !== latestRequest.current) return
        setItems((prev) => {
          const known = new Set(prev.map((item) => item.id))
          return [...prev, ...data.items.filter((item) => !known.has(item.id))]
        })
        setTotal(data.total)
        offsetRef.current += data.items.length
        setOffset(offsetRef.current)
      })
      .catch(() => toast('加载更多失败，请重试'))
      .finally(() => {
        if (request === latestRequest.current) setLoadingMore(false)
      })
  }, [client, since, tab, projectId, action, loadingMore, loading, total])

  useEffect(() => {
    if (tab !== 'records') return
    const scroller = document.querySelector('.module-body') as HTMLElement | null
    if (!scroller) return
    const onScroll = () => {
      if (!loadingMore && offset < total && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 400) loadMore()
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [tab, loadingMore, offset, total, loadMore])

  /* 选中的项目被删除后回退到全部 */
  useEffect(() => {
    if (projectId !== 'all' && !projects.some((project) => project.id === projectId)) setProjectId('all')
  }, [projects, projectId])

  const clearAll = () => {
    window.desktopApi?.activity.clear().then(({ removed }) => {
      setClearOpen(false)
      toast(removed > 0 ? `已清理 ${removed} 条调用记录` : '没有可清理的记录')
      load()
    }).catch(() => toast('清理失败，请重试'))
  }

  return (
    <div className="cockpit calls-page">
      <header className="calls-head">
        <h1>调用记录</h1>
        <p className="cockpit-sub">
          Agent（MCP）与桌面端对项目的操作流水，按凭证区分来源。明细只保留最近几天，清理明细不影响统计数据。
        </p>
      </header>

      <div className="task-tabs calls-tabs" role="group" aria-label="记录视图">
        {([['overview', '概况'], ['records', '明细']] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={tab === id ? 'active' : undefined}
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >{label}</button>
        ))}
      </div>

      <div className="calls-toolbar">
        <div className="set-tabs calls-range">
          {RANGES.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`set-tab${range === item.id ? ' active' : ''}`}
              onClick={() => setRange(item.id)}
            >{item.label}</button>
          ))}
        </div>
        <div className="calls-actions">
          {tab === 'records' && projects.length > 0 && (
            <Select
              value={projectId}
              options={[{ value: 'all', label: '全部项目' }, ...projects.map((project) => ({ value: project.id, label: project.name }))]}
              onChange={setProjectId}
              menuWidth={200}
              align="left"
            />
          )}
          {tab === 'records' && (
            <Select
              value={action}
              options={[{ value: 'all', label: '全部动作' }, ...Object.entries(ACTION_LABELS).map(([value, label]) => ({ value, label })) ]}
              onChange={setAction}
              menuWidth={160}
              align="left"
            />
          )}
          <Select
            value={client}
            options={[{ value: 'all', label: '全部凭证' }, ...clients.map((name) => ({ value: name, label: name }))]}
            onChange={setClient}
            menuWidth={180}
          />
          <button className="set-btn" onClick={load} disabled={loading}>刷新</button>
          <button className="set-btn" onClick={() => setClearOpen(true)} disabled={loading || items.length === 0}>清理</button>
        </div>
      </div>

      {tab === 'overview' && (
        <>
          <CallRecordStats
            stats={stats}
            granularity={range === 'today' ? 'hour' : 'day'}
            rangeLabel={RANGES.find((item) => item.id === range)?.label ?? ''}
          />
          <CallRecordProjectStats
            stats={stats}
            projects={projects}
            onOpen={setProjectStatDrawer}
          />
        </>
      )}

      {tab === 'records' && (
        <CallsRecordList
          items={items}
          projects={projects}
          loading={loading}
          onOpenRecord={setDetail}
          footer={offset < total ? (
            <div className="calls-more" role="status">
              <span>已显示 {offset} / {total} 条</span>
              <button type="button" className="set-btn" onClick={loadMore} disabled={loadingMore}>{loadingMore ? '加载中…' : '加载更多'}</button>
            </div>
          ) : items.length > 0 ? (
            <div className="calls-more" role="status"><span>共 {total} 条</span></div>
          ) : undefined}
        />
      )}

      {detail && <CallRecordDetailDrawer record={detail} projects={projects} onClose={() => setDetail(null)} />}

      {projectStatDrawer && (
        <CallRecordProjectDrawer
          project={projectStatDrawer}
          records={items}
          onClose={() => setProjectStatDrawer(null)}
          onOpenRecord={(record) => setDetail(record)}
        />
      )}

      <Modal
        open={clearOpen}
        title="清理调用记录"
        onClose={() => setClearOpen(false)}
        footer={<>
          <button className="btn-ghost" onClick={() => setClearOpen(false)}>取消</button>
          <button className="btn-primary" onClick={clearAll}>清理</button>
        </>}
      >
        <p className="modal-text">将删除本机保存的全部调用记录明细，操作不可撤销；上方统计不会受影响。桌面端和 Agent 的项目数据不受影响。</p>
      </Modal>
    </div>
  )
}
