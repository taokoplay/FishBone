import { useEffect, useMemo, useState } from 'react'
import type { ActivityAction, ActivityItem, ActivityPhase, ActivitySubject } from '../../shared/activity'
import type { Project } from '../../shared/models'
import { Modal } from './Modal'
import { Select } from './common/Select'
import { toast } from './common/Toast'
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

function formatTime(timestamp: number): string {
  const date = new Date(timestamp)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * 设置 → 集成 → 调用记录。
 * 列出桌面端与各 MCP 凭证对项目的操作，可按凭证和时间筛选，支持一键清理。
 */
export function CallRecordsSettings({ projects }: { projects: Project[] }): React.JSX.Element {
  const [range, setRange] = useState<Range>('7d')
  const [client, setClient] = useState('all')
  const [items, setItems] = useState<ActivityItem[]>([])
  const [clients, setClients] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [clearOpen, setClearOpen] = useState(false)

  const since = useMemo(() => {
    if (range === 'today') return new Date().setHours(0, 0, 0, 0)
    if (range === '7d') return Date.now() - 7 * 86400000
    return 0
  }, [range])

  const load = () => {
    setLoading(true)
    window.desktopApi?.activity.list({ client: client === 'all' ? null : client, since })
      .then((data) => {
        setItems(data.items)
        setClients(data.clients)
        // 选中的凭证被清理后回退到全部
        setClient((current) => (current !== 'all' && !data.clients.includes(current) ? 'all' : current))
      })
      .catch(() => undefined)
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [client, since])
  useEffect(() => window.desktopApi?.activity.onChanged(() => load()), [])

  const projectName = (projectId: string | null) =>
    (projectId && projects.find((project) => project.id === projectId)?.name) || '—'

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
        这里可以按凭证和时间筛选，也可以手动清空。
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
          <p className="calls-empty">这段时间没有调用记录。</p>
        ) : items.map((item) => (
          <div className="calls-row" role="listitem" key={item.id}>
            <span className="calls-time">{formatTime(item.updatedAt)}</span>
            <span className={`calls-phase ${item.phase}`}>{PHASE_LABELS[item.phase]}</span>
            <span className="calls-client" title={item.client ?? '未知来源'}>{item.client ?? (item.source === 'gui' ? '桌面端' : '未知来源')}</span>
            <span className="calls-action">{ACTION_LABELS[item.action]}{SUBJECT_LABELS[item.subject]}</span>
            <span className="calls-project" title={projectName(item.projectId)}>{projectName(item.projectId)}</span>
          </div>
        ))}
      </div>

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
