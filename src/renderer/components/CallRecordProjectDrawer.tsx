import { settingsT as t } from '../messages/settings'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { CallRecord } from '../../shared/activity'
import type { Project as ProjectModel } from '../../shared/models'
import { useDrawerTabReporter } from './common/DrawerTabContext'
import { Select } from './common/Select'
import { PHASE_LABELS, callActionLabel, formatCallTime } from './CallsRecordList'

const DRAWER_WIDTH = 520

/**
 * 从原始记录取动作筛选键；切换显示语言不会改变选中的业务范围。
 * 普通读取文档与知识库 read_document 归入同一项（中文界面都显示为「读取文档」）。
 */
function actionKey(item: CallRecord): string {
  const operation = item.knowledgeOperation === 'read_document' ? '' : (item.knowledgeOperation ?? '')
  return JSON.stringify([operation, item.action, item.subject])
}

/** 无凭证桌面操作使用固定筛选键，凭证名称保持用户原文。 */
function clientKey(item: CallRecord): string {
  return item.client != null ? `credential:${item.client}` : item.source === 'gui' ? 'source:gui' : ''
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
 * 顶部按凭证、动作筛选，表格列：时间 / 状态 / 凭证 / 动作。
 */
export function CallRecordProjectDrawer({ project, records, onClose, onOpenRecord }: Props) {
  const rows0 = records.filter((item) => item.projectId === project.id)
  const clients = useMemo(
    () => [...new Set(rows0.map(clientKey))].filter(Boolean),
    [rows0],
  )
  const [client, setClient] = useState('all')
  const [action, setAction] = useState('all')
  const actions = useMemo(
    () => [...new Map(rows0.map((row) => [actionKey(row), row])).entries()],
    [rows0],
  )
  const rows = rows0.filter((row) => {
    if (client !== 'all' && clientKey(row) !== client) return false
    if (action !== 'all' && actionKey(row) !== action) return false
    return true
  })

  /* 向顶栏上报抽屉标签（与单条详情抽屉同一机制），顶栏才会显示「抽屉」标签 */
  useDrawerTabReporter({ label: t('callDetails', { name: project.name }), close: onClose }, DRAWER_WIDTH)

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
    <aside ref={drawerRef} className="task-drawer calls-detail-drawer" style={{ width: `min(${DRAWER_WIDTH}px, 92vw)` }} role="dialog" aria-label={t('callDetails', { name: project.name })}>
      <div className="task-drawer-body calls-detail-body">
        <div className="calls-pdrawer-filter">
          <Select
            value={client}
            options={[
              { value: 'all', label: t('allCredentials') },
              ...clients.map((name) => ({ value: name, label: name === 'source:gui' ? t('desktop') : name.slice('credential:'.length) })),
            ]}
            onChange={setClient}
            aria-label={t('credential')}
            menuWidth={200}
            align="left"
          />
          <Select
            value={action}
            options={[
              { value: 'all', label: t('allActions') },
              ...actions.map(([key, row]) => ({ value: key, label: callActionLabel(row) })),
            ]}
            onChange={setAction}
            aria-label={t('action')}
            menuWidth={200}
            align="left"
          />
        </div>

        <div className="calls-pdrawer-table">
          <div className="calls-pdrawer-head">
            <span className="c-time">{t('time')}</span>
            <span className="c-phase">{t('status')}</span>
            <span className="c-client">{t('credential')}</span>
            <span className="c-action">{t('action')}</span>
          </div>
          {rows.length === 0 ? (
            <p className="calls-empty">{t('noCallRecordsForThisCredential')}</p>
          ) : rows.map((item) => (
            <button
              type="button"
              className="calls-pdrawer-row"
              key={item.id}
              title={item.phase === 'succeeded' && item.action !== 'delete' ? t('viewRecordDetails') : undefined}
              onClick={() => { if (item.phase === 'succeeded' && item.action !== 'delete') onOpenRecord(item) }}
            >
              <span className="c-time">{formatCallTime(item.updatedAt)}</span>
              <span className={`c-phase ${item.phase}`}>{PHASE_LABELS[item.phase]}</span>
              <span className="c-client" title={item.client ?? ''}>{item.client ?? (item.source === 'gui' ? t('desktop') : t('unknown'))}</span>
              <span className="c-action">{callActionLabel(item)}</span>
            </button>
          ))}
        </div>
      </div>
    </aside>
  )
}
