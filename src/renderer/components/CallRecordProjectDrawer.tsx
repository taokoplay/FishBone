import { useEffect, useMemo, useRef, useState } from 'react'
import type { CallRecord, CallStats } from '../../shared/activity'
import type { Project as ProjectModel } from '../../shared/models'
import { useDrawerTabReporter } from './common/DrawerTabContext'
import { ACTION_LABELS } from './CallRecordStats.labels'

const DRAWER_WIDTH = 520

const PHASE_LABELS: Record<string, string> = {
  started: '进行中', succeeded: '成功', failed: '失败', partial: '部分成功', unknown: '已中断',
}

const KNOWLEDGE_LABELS: Record<string, string> = {
  read_document: '读取文档',
  list_documents: '列出文档',
  search_documents: '搜索文档',
}

function fmtTime(timestamp: number): string {
  const date = new Date(timestamp)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 动作短语：知识库操作显示具体操作，其他按「动作 + 对象」 */
function actionLabel(item: CallRecord): string {
  return item.knowledgeOperation
    ? KNOWLEDGE_LABELS[item.knowledgeOperation]
    : `${ACTION_LABELS[item.action] ?? item.action}${item.subject === 'other' ? '' : '文档'}`
}

interface Props {
  project: ProjectModel
  /** 明细列表（已按凭证 / 时间筛选），按项目过滤后展示 */
  records: CallRecord[]
  onClose: () => void
  /** 点单条记录：复用外层的记录详情抽屉 */
  onOpenRecord: (record: CallRecord) => void
}

/**
 * 项目调用明细抽屉：点项目统计表的一行，看这个项目的调用流水。
 * 头部小计（预聚合统计），凭证筛选，表格列：时间 / 状态 / 凭证 / 动作。
 */
export function CallRecordProjectDrawer({ project, records, onClose, onOpenRecord }: Props) {
  const rows0 = records.filter((item) => item.projectId === project.id)
  const clients = useMemo(
    () => [...new Set(rows0.map((row) => row.client ?? (row.source === 'gui' ? '桌面端' : '')))].filter(Boolean),
    [rows0],
  )
  const [client, setClient] = useState('all')
  const [action, setAction] = useState('all')
  const actions = useMemo(
    () => [...new Set(rows0.map(actionLabel))].filter(Boolean),
    [rows0],
  )
  const rows = rows0.filter((row) => {
    if (client !== 'all' && (row.client ?? (row.source === 'gui' ? '桌面端' : '')) !== client) return false
    if (action !== 'all' && actionLabel(row) !== action) return false
    return true
  })

  /* 向顶栏上报抽屉标签（与单条详情抽屉同一机制），顶栏才会显示「抽屉」标签 */
  useDrawerTabReporter({ label: `${project.name} 调用明细`, close: onClose }, DRAWER_WIDTH)

  const drawerRef = useRef<HTMLElement | null>(null)
  /* 点抽屉外部关闭（白名单里的浮层 / 弹窗 / 顶栏标签除外），与单条详情抽屉同一规则 */
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const target = event.target
      if (event.button !== 0 || !(target instanceof Element) || drawerRef.current?.contains(target)) return
      if (target.closest('.calls-action-link, .topbar-task-wrap, .overlay, .modal, .menu, .popover-layer, [data-popover]')) return
      onClose()
    }
    window.addEventListener('mousedown', onDown, true)
    return () => window.removeEventListener('mousedown', onDown, true)
  }, [onClose])

  return (
    <aside ref={drawerRef} className="task-drawer calls-detail-drawer" style={{ width: `min(${DRAWER_WIDTH}px, 92vw)` }} role="dialog" aria-label={`${project.name} 调用明细`}>
      <div className="task-drawer-body calls-detail-body">
        <div className="calls-pdrawer-filter">
          <div className="set-tabs">
            {[['all', '全部'], ...clients.map((name) => [name, name] as const)].map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`set-tab${client === value ? ' active' : ''}`}
                onClick={() => setClient(value)}
              >{label}</button>
            ))}
          </div>
          <div className="set-tabs">
            {[['all', '全部'], ...actions.map((name) => [name, name] as const)].map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`set-tab${action === value ? ' active' : ''}`}
                onClick={() => setAction(value)}
              >{label}</button>
            ))}
          </div>
        </div>

        <div className="calls-pdrawer-table">
          <div className="calls-pdrawer-head">
            <span className="c-time">时间</span>
            <span className="c-phase">状态</span>
            <span className="c-client">凭证</span>
            <span className="c-action">动作</span>
          </div>
          {rows.length === 0 ? (
            <p className="calls-empty">该凭证下没有调用记录。</p>
          ) : rows.map((item) => (
            <button
              type="button"
              className="calls-pdrawer-row"
              key={item.id}
              title={item.phase === 'succeeded' && item.action !== 'delete' ? '查看这条记录的详情' : undefined}
              onClick={() => { if (item.phase === 'succeeded' && item.action !== 'delete') onOpenRecord(item) }}
            >
              <span className="c-time">{fmtTime(item.updatedAt)}</span>
              <span className={`c-phase ${item.phase}`}>{PHASE_LABELS[item.phase]}</span>
              <span className="c-client" title={item.client ?? ''}>{item.client ?? (item.source === 'gui' ? '桌面端' : '未知')}</span>
              <span className="c-action">{actionLabel(item)}</span>
            </button>
          ))}
        </div>
      </div>
    </aside>
  )
}
