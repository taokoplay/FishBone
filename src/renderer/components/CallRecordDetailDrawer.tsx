import { useEffect, useRef, useState } from 'react'
import type {
  Bug, Inspiration, Project, ReleaseVersionWithBuilds, Requirement, VaultDocument,
} from '../../shared/models'
import { INSPIRATION_STATUS_LABELS, VERSION_STATUS_LABELS } from '../../shared/models'
import { BUG_SEVERITY_OPTIONS, REQUIREMENT_PRIORITY_OPTIONS, optionLabel } from '../../shared/task-enums'
import type { CallRecord } from '../../shared/activity'
import { BUG_STATUS, REQUIREMENT_STATUS, type TaskKind, type TaskRow } from './tasks/TaskEditor'
import { useDrawerTabReporter } from './common/DrawerTabContext'
import { renderMarkdown } from './markdown'

type Detail =
  | { kind: 'task'; taskKind: TaskKind; row: TaskRow }
  | { kind: 'inspiration'; row: Inspiration }
  | { kind: 'version'; row: ReleaseVersionWithBuilds }
  | { kind: 'document'; doc: VaultDocument }
  | { kind: 'project'; project: Project }

const DRAWER_WIDTH = 520

const KIND_LABELS: Record<Detail['kind'], string> = {
  task: '需求 / BUG',
  inspiration: '灵感',
  version: '版本',
  document: '文档',
  project: '项目',
}

function fmtDate(value?: string | number | null): string {
  if (value === undefined || value === null || value === '') return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleString('zh-CN', { hour12: false })
}

function statusLabel(kind: TaskKind, status?: string): string {
  const table = kind === 'requirements' ? REQUIREMENT_STATUS : BUG_STATUS
  return table.find(([value]) => value === status)?.[1] ?? status ?? '—'
}

function Field({ label, value, markdown = false }: {
  label: string
  value?: React.ReactNode
  /** 长文本按 Markdown 渲染（描述 / 验收条件 / 更新内容 / 文档正文等） */
  markdown?: boolean
}): React.JSX.Element | null {
  if (value === undefined || value === null || value === '') return null
  return (
    <div className="calls-detail-field">
      <div className="calls-detail-label">{label}</div>
      {markdown ? <MarkdownText text={String(value)} /> : <div className="calls-detail-value">{value}</div>}
    </div>
  )
}

/**
 * 详情正文：按 Markdown 渲染。
 * 单换行保留为换行（运行环境这类键值行不会被拼成一段）；链接交给系统浏览器，
 * 渲染器里直接 window.open 会另开一个 Electron 窗口。
 */
function MarkdownText({ text }: { text: string }): React.JSX.Element {
  return (
    <div
      className="md-body calls-detail-md"
      onClickCapture={(event) => {
        const anchor = (event.target as HTMLElement).closest('a.md-link')
        const href = anchor?.getAttribute('href')
        if (!href) return
        event.preventDefault()
        event.stopPropagation()
        void window.desktopApi?.app.openUrl(href)
      }}
    >
      {renderMarkdown(text, { softBreaks: true })}
    </div>
  )
}

function titleOf(detail: Detail | null): string {
  if (!detail) return '调用记录详情'
  if (detail.kind === 'task') return detail.row.title
  if (detail.kind === 'inspiration') {
    const first = detail.row.content.split('\n').map((line) => line.trim()).find(Boolean) ?? '灵感'
    return first.length > 48 ? `${first.slice(0, 48)}…` : first
  }
  if (detail.kind === 'version') return detail.row.version
  if (detail.kind === 'document') return detail.doc.title || detail.doc.path
  return detail.project.name
}

/** 调用记录详情抽屉：只显示对象，不切换当前页面。 */
export function CallRecordDetailDrawer({ record, projects, onClose }: {
  record: CallRecord
  projects: Project[]
  onClose: () => void
}) {
  const [detail, setDetail] = useState<Detail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const drawerRef = useRef<HTMLElement | null>(null)
  const project = record.projectId ? projects.find((item) => item.id === record.projectId) : undefined

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    setDetail(null)
    const load = async (): Promise<Detail> => {
      const api = window.desktopApi
      if (!api) throw new Error('桌面端 API 不可用')
      if (record.subject === 'task') {
        if (!record.projectId || !record.resourceId) throw new Error('这条记录没有保存任务 ID')
        const [requirements, bugs] = await Promise.all([
          api.requirements.list(record.projectId).catch(() => []),
          api.bugs.list(record.projectId).catch(() => []),
        ])
        const requirement = requirements.find((row) => row.id === record.resourceId)
        const bug = requirement ? undefined : bugs.find((row) => row.id === record.resourceId)
        if (!requirement && !bug) throw new Error('找不到这条需求 / BUG，可能已被删除')
        return { kind: 'task', taskKind: requirement ? 'requirements' : 'bugs', row: (requirement ?? bug) as TaskRow }
      }
      if (record.subject === 'inspiration') {
        if (!record.resourceId) throw new Error('这条记录没有保存灵感 ID')
        const rows = await api.inspirations.list()
        const row = rows.find((item) => item.id === record.resourceId)
        if (!row) throw new Error('找不到这条灵感，可能已被删除')
        return { kind: 'inspiration', row }
      }
      if (record.subject === 'version') {
        if (!record.projectId || !record.resourceId) throw new Error('这条记录没有保存版本 ID')
        const rows = await api.versions.list(record.projectId)
        const row = rows.find((item) => item.id === record.resourceId)
        if (!row) throw new Error('找不到这个版本，可能已被删除')
        return { kind: 'version', row }
      }
      if (record.subject === 'document') {
        const path = record.documentPath ?? record.resourceId
        if (!record.projectId || !path) throw new Error('这条记录没有保存文档路径')
        const doc = await api.vault.read(record.projectId, path)
        return { kind: 'document', doc }
      }
      if (record.subject === 'project') {
        if (!project) throw new Error('找不到这个项目')
        return { kind: 'project', project }
      }
      throw new Error('这条记录没有可打开的对象')
    }
    void load()
      .then((next) => { if (alive) setDetail(next) })
      .catch((reason: unknown) => { if (alive) setError(reason instanceof Error ? reason.message : String(reason)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [record.id, record.subject, record.projectId, record.resourceId, record.documentPath, project])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  /* 记录入口可以直接切换详情，抽屉标签和浮层各自处理点击。 */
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

  const heading = titleOf(detail)
  const kindLabel = detail
    ? detail.kind === 'task'
      ? detail.taskKind === 'bugs' ? 'BUG' : '需求'
      : KIND_LABELS[detail.kind]
    : '调用记录'
  useDrawerTabReporter({ label: heading, kind: kindLabel, close: onClose }, DRAWER_WIDTH)

  return (
    <aside ref={drawerRef} className="task-drawer calls-detail-drawer" style={{ width: `min(${DRAWER_WIDTH}px, 92vw)` }} role="dialog" aria-label="调用记录详情">
      <div className="calls-detail-head">
        <div className="calls-detail-heading">
          <div className="calls-detail-kind">{kindLabel}</div>
          <div className="calls-detail-sub">
            {project?.name ?? '—'}{record.client ? ` · ${record.client}` : ''} · {fmtDate(record.updatedAt)}
          </div>
        </div>
        <button className="calls-detail-close" type="button" aria-label="关闭" onClick={onClose}>×</button>
      </div>

      <div className="task-drawer-body calls-detail-body">
        {loading ? <p className="calls-empty">正在读取详情…</p>
          : error ? <p className="calls-detail-error">{error}</p>
            : detail === null ? null
              : detail.kind === 'task' ? (
                <>
                  <div className="calls-detail-grid">
                    <Field label="状态" value={statusLabel(detail.taskKind, detail.row.status)} />
                    <Field
                      label={detail.taskKind === 'requirements' ? '优先级' : '严重程度'}
                      value={detail.taskKind === 'requirements'
                        ? optionLabel(REQUIREMENT_PRIORITY_OPTIONS, (detail.row as Requirement).priority ?? '')
                        : optionLabel(BUG_SEVERITY_OPTIONS, (detail.row as Bug).severity ?? '')}
                    />
                    <Field label="来源" value={detail.row.source} />
                    <Field label="分类" value={detail.row.category} />
                    <Field label="标签" value={detail.row.tags?.length ? detail.row.tags.join(' · ') : undefined} />
                    <Field label="更新时间" value={fmtDate(detail.row.updatedAt)} />
                  </div>
                  <Field label="描述" markdown value={detail.row.description} />
                  {detail.taskKind === 'requirements'
                    ? <Field label="验收条件" markdown value={(detail.row as Requirement).acceptance} />
                    : <>
                      <Field label="复现步骤" markdown value={(detail.row as Bug).reproSteps} />
                      <Field label="运行环境" markdown value={(detail.row as Bug).environment} />
                      <Field label="期望结果" markdown value={(detail.row as Bug).expected} />
                      <Field label="实际结果" markdown value={(detail.row as Bug).actual} />
                    </>}
                </>
              ) : detail.kind === 'inspiration' ? (
                <>
                  <div className="calls-detail-grid">
                    <Field label="状态" value={INSPIRATION_STATUS_LABELS[detail.row.status] ?? detail.row.status} />
                    <Field label="时间" value={fmtDate(detail.row.updatedAt ?? detail.row.createdAt)} />
                    <Field label="标签" value={detail.row.tags?.length ? detail.row.tags.join(' · ') : undefined} />
                  </div>
                  <Field label="内容" markdown value={detail.row.content} />
                </>
              ) : detail.kind === 'version' ? (
                <>
                  <div className="calls-detail-grid">
                    <Field label="状态" value={VERSION_STATUS_LABELS[detail.row.status] ?? detail.row.status} />
                    <Field label="计划发布" value={fmtDate(detail.row.plannedAt)} />
                    <Field label="实际发布" value={fmtDate(detail.row.releaseAt)} />
                    <Field label="发布记录" value={`${detail.row.builds?.length ?? 0} 个`} />
                    <Field label="设备类型" value={detail.row.deviceTypes?.length ? detail.row.deviceTypes.join(' · ') : undefined} />
                    <Field label="渠道" value={detail.row.channelType} />
                  </div>
                  <Field label="更新内容" markdown value={detail.row.notes} />
                </>
              ) : detail.kind === 'document' ? (
                <>
                  <div className="calls-detail-grid">
                    <Field label="路径" value={detail.doc.path} />
                    <Field label="更新时间" value={fmtDate(detail.doc.updatedAt)} />
                    <Field label="大小" value={detail.doc.size === undefined ? undefined : `${detail.doc.size} B`} />
                  </div>
                  {detail.doc.content.trim()
                    ? <Field label="正文" markdown value={detail.doc.content} />
                    : <Field label="正文" value="（空文档）" />}
                </>
              ) : (
                <>
                  <div className="calls-detail-grid">
                    <Field label="分类" value={detail.project.category} />
                    <Field label="类型" value={detail.project.types?.length ? detail.project.types.join(' · ') : undefined} />
                  </div>
                  <Field label="简介" markdown value={detail.project.description} />
                </>
              )}
      </div>

      <footer className="task-drawer-foot">
        <button className="btn-soft" type="button" onClick={onClose}>关闭</button>
      </footer>
    </aside>
  )
}
