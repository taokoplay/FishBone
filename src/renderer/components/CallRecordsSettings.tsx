import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ActivityAction, ActivityPhase, ActivitySubject, CallRecord, KnowledgeOperation } from '../../shared/activity'
import { isProjectIconUrl } from '../../shared/models'
import type { Project } from '../../shared/models'
import { Modal } from './Modal'
import { Select } from './common/Select'
import { toast } from './common/Toast'
import { CallRecordDetailDrawer } from './CallRecordDetailDrawer'
import './CallRecordsSettings.css'

type Range = 'today' | '7d' | 'all'

const RANGES: Array<{ id: Range; label: string }> = [
  { id: 'today', label: '今天' },
  { id: '7d', label: '近 7 天' },
  { id: 'all', label: '全部' },
]

const ACTION_LABELS: Record<ActivityAction, string> = {
  read: '读取', create: '新建', bind: '关联', update: '修改', append: '追加', move: '移动', delete: '删除',
}

const SUBJECT_LABELS: Record<ActivitySubject, string> = {
  vault: '知识库', folder: '文件夹', document: '文档', version: '版本', build: '测试包',
  task: '需求 / BUG', inspiration: '灵感', project: '项目', other: '其他',
}

const PHASE_LABELS: Record<ActivityPhase, string> = {
  started: '进行中', succeeded: '成功', failed: '失败', partial: '部分成功', unknown: '已中断',
}

function canOpenRecord(item: CallRecord): boolean {
  if (item.phase !== 'succeeded' || item.action === 'delete') return false
  if (item.subject === 'project') return Boolean(item.projectId)
  if (item.subject === 'task' || item.subject === 'inspiration' || item.subject === 'version') return Boolean(item.resourceId)
  if (item.subject === 'document') return Boolean(item.documentPath || item.resourceId)
  return false
}

const KNOWLEDGE_LABELS: Record<KnowledgeOperation, string> = {
  read_document: '读取文档',
  list_documents: '列出文档',
  search_documents: '搜索文档',
}

function formatTime(timestamp: number): string {
  const date = new Date(timestamp)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * 设置 → 集成 → 调用记录。
 * 列出桌面端与各 MCP 凭证对项目的操作，可按项目、凭证和时间筛选。
 */
export function CallRecordsSettings({ projects }: { projects: Project[] }): React.JSX.Element {
  const [range, setRange] = useState<Range>('7d')
  const [client, setClient] = useState('all')
  const [projectSelection, setProjectSelection] = useState('all')
  const [items, setItems] = useState<CallRecord[]>([])
  const [clients, setClients] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [clearOpen, setClearOpen] = useState(false)
  const [detail, setDetail] = useState<CallRecord | null>(null)
  const latestRequest = useRef(0)

  const projectsById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects])
  const projectFilter = projectSelection === 'unlinked' || projectsById.has(projectSelection) ? projectSelection : 'all'
  const projectId = projectFilter === 'unlinked' ? null : projectFilter === 'all' ? undefined : projectFilter

  const since = useMemo(() => {
    if (range === 'today') return new Date().setHours(0, 0, 0, 0)
    if (range === '7d') return Date.now() - 7 * 86400000
    return 0
  }, [range])

  const load = useCallback(() => {
    const request = ++latestRequest.current
    setLoading(true)
    window.desktopApi?.activity.list({ client: client === 'all' ? null : client, since, projectId })
      .then((data) => {
        if (request !== latestRequest.current) return
        setItems(data.items)
        setClients(data.clients)
        // 选中的凭证被清理后回退到全部
        setClient((current) => (current !== 'all' && !data.clients.includes(current) ? 'all' : current))
      })
      .catch(() => {
        if (request !== latestRequest.current) return
        setItems([])
        toast('读取调用记录失败，请刷新重试')
      })
      .finally(() => {
        if (request === latestRequest.current) setLoading(false)
      })
  }, [client, projectId, since])

  useEffect(() => { load() }, [load])
  useEffect(() => window.desktopApi?.activity.onChanged(load), [load])

  const clearAll = () => {
    window.desktopApi?.activity.clear().then(({ removed }) => {
      setClearOpen(false)
      toast(removed > 0 ? `已清理 ${removed} 条调用记录` : '没有可清理的记录')
      load()
    }).catch(() => toast('清理失败，请重试'))
  }

  return (
    <>
      <h4>调用记录</h4>
      <p className="set-hint">
        Agent（MCP）与桌面端对项目的操作流水，按凭证区分来源。记录只存在本机，最近的记录会自动清理；
        成功读取单篇文档时会记录知识库内的相对路径。这里可以按项目、凭证和时间筛选，也可以手动清空。
      </p>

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
          <Select
            value={projectFilter}
            options={[
              { value: 'all', label: '全部项目' },
              { value: 'unlinked', label: '无关联项目' },
              ...projects.map(({ id, name }) => ({ value: id, label: name })),
            ]}
            onChange={(value) => {
              setProjectSelection(value)
              setDetail(null)
            }}
            menuMaxWidth={224}
            searchable
          />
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

      <div className="calls-list" role="list">
        {loading && items.length === 0 ? (
          <p className="calls-empty" role="status">正在读取调用记录…</p>
        ) : items.length === 0 ? (
          <p className="calls-empty">当前筛选条件下没有调用记录。</p>
        ) : items.map((item) => {
          const project = item.projectId ? projectsById.get(item.projectId) : undefined
          return (
            <div className="calls-row" role="listitem" key={item.id}>
              <span className="calls-time">{formatTime(item.updatedAt)}</span>
              <span className={`calls-phase ${item.phase}`}>{PHASE_LABELS[item.phase]}</span>
              <span className="calls-client" title={item.client ?? '未知来源'}>{item.client ?? (item.source === 'gui' ? '桌面端' : '未知来源')}</span>
              {(() => {
                const label = item.knowledgeOperation
                  ? KNOWLEDGE_LABELS[item.knowledgeOperation]
                  : `${ACTION_LABELS[item.action]}${SUBJECT_LABELS[item.subject]}`
                const openable = canOpenRecord(item)
                if (!openable) {
                  return (
                    <span className="calls-action">
                      {label}
                      {item.documentPath && <span className="calls-document" title={item.documentPath}>{item.documentPath}</span>}
                    </span>
                  )
                }
                return (
                  <button
                    type="button"
                    className="calls-action calls-action-link"
                    title="打开这条记录对应的对象"
                    aria-label={`打开${label}`}
                    onClick={() => setDetail(item)}
                  >
                    <span className="calls-action-label">{label}<span className="calls-open" aria-hidden="true">↗</span></span>
                    {item.documentPath && <span className="calls-document" title={item.documentPath}>{item.documentPath}</span>}
                  </button>
                )
              })()}
              <span className="calls-project" title={project?.name}>
                {project && (
                  <span className="p-icon" aria-hidden="true">
                    {isProjectIconUrl(project.icon)
                      ? <img src={project.icon} alt="" />
                      : project.icon?.trim() || project.name.slice(0, 1) || '项'}
                  </span>
                )}
                <span className="calls-project-name">{project?.name || '—'}</span>
              </span>
            </div>
          )
        })}
      </div>

      {detail && <CallRecordDetailDrawer record={detail} projects={projects} onClose={() => setDetail(null)} />}

      <Modal
        open={clearOpen}
        title="清理调用记录"
        onClose={() => setClearOpen(false)}
        footer={<>
          <button className="btn-ghost" onClick={() => setClearOpen(false)}>取消</button>
          <button className="btn-primary" onClick={clearAll}>清理</button>
        </>}
      >
        <p className="modal-text">将删除本机保存的全部调用记录，操作不可撤销。桌面端和 Agent 的项目数据不受影响。</p>
      </Modal>
    </>
  )
}
