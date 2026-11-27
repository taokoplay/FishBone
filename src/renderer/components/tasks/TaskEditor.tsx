import { useState } from 'react'
import type { Bug, Requirement, TaskAttachment } from '../../../shared/models'
import type { TaskInput } from '../../../shared/desktop-api'
import { PROJECT_TYPES } from '../../../shared/models'
import { Modal } from '../Modal'
import { Select } from '../common/Select'

export type TaskKind = 'requirements' | 'bugs'
export type TaskRow = Requirement | Bug

const REQUIREMENT_CATEGORIES = [
  ['feature', '新功能'],
  ['improvement', '体验优化'],
  ['tech', '技术/基建'],
  ['content', '内容与文案'],
  ['other', '其他'],
] as const

const BUG_CATEGORIES = [
  ['functional', '功能缺陷'],
  ['crash', '崩溃/闪退'],
  ['logic', '逻辑/数据错误'],
  ['ui', 'UI/视觉问题'],
  ['performance', '性能问题'],
  ['compatibility', '兼容性问题'],
  ['network', '网络/接口问题'],
  ['security', '安全/隐私问题'],
  ['other', '其他'],
] as const

const REQUIREMENT_STATUS = [
  ['inbox', '收集箱'],
  ['evaluating', '待评估'],
  ['planned', '待排期'],
  ['doing', '进行中'],
  ['verifying', '待验证'],
  ['done', '已完成'],
  ['dropped', '已放弃'],
] as const

const BUG_STATUS = [
  ['open', '待修复'],
  ['in_progress', '修复中'],
  ['pending_verify', '待验证'],
  ['verified', '已验证关闭'],
  ['cannot_repro', '无法复现'],
  ['wontfix', '不修复'],
] as const

const REPRO_RATES = [['always', '必现 100%'], ['high', '高频 >50%'], ['low', '偶现 <50%'], ['once', '仅出现一次']] as const
const CLOSE_REASONS = [
  ['fixed', '已修复并验证'],
  ['wontfix', '不修复'],
  ['by-design', '设计如此'],
  ['cannot-repro', '无法复现'],
  ['duplicate', '重复'],
  ['external', '外部原因'],
] as const

const TAGS = ['登录', '支付', '崩溃', '性能', '引导', '空状态', '深色模式', '推送', '离线', '分享', '数据统计', '回归缺陷', '用户反馈']

interface Props {
  open: boolean
  kind: TaskKind
  /** 传入时为编辑，null 为新建 */
  row: TaskRow | null
  versions: string[]
  projectTypes?: string[]
  busy: boolean
  onClose: () => void
  onSubmit: (input: TaskInput) => void
  onDelete?: () => void
}

/** 需求 / BUG 的新建与编辑弹窗 */
export function TaskEditor({ open, kind, row, versions, projectTypes, busy, onClose, onSubmit, onDelete }: Props) {
  const isBug = kind === 'bugs'
  const bug = row as Bug | null
  const req = row as Requirement | null

  const [title, setTitle] = useState(row?.title ?? '')
  const [description, setDescription] = useState(row?.description ?? '')
  const [status, setStatus] = useState(
    row?.status ?? (isBug ? 'open' : 'inbox'),
  )
  const [priority, setPriority] = useState<string>(req?.priority ?? 'P2')
  const [severity, setSeverity] = useState<string>(bug?.severity ?? 'major')
  const [category, setCategory] = useState(row?.category ?? (isBug ? 'functional' : 'feature'))
  const [tags, setTags] = useState<string[]>(row?.tags ?? [])
  const [tagDraft, setTagDraft] = useState('')
  const [version, setVersion] = useState(row?.version ?? '')
  const [fixVersion, setFixVersion] = useState(bug?.fixVersion ?? '')
  const [types, setTypes] = useState<string[]>(row?.projectTypes ?? projectTypes ?? [])
  const [acceptance, setAcceptance] = useState(req?.acceptance ?? '')
  const [reproRate, setReproRate] = useState(bug?.reproRate ?? 'always')
  const [environment, setEnvironment] = useState(bug?.environment ?? '')
  const [reproSteps, setReproSteps] = useState(bug?.reproSteps ?? '')
  const [expected, setExpected] = useState(bug?.expected ?? '')
  const [actual, setActual] = useState(bug?.actual ?? '')
  const [closeReason, setCloseReason] = useState(bug?.closeReason ?? '')
  const [attachments, setAttachments] = useState<TaskAttachment[]>(row?.attachments ?? [])
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')

  const statusOptions = isBug ? BUG_STATUS : REQUIREMENT_STATUS
  const categoryOptions = isBug ? BUG_CATEGORIES : REQUIREMENT_CATEGORIES

  const toggle = (list: string[], value: string) =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value]

  const addTag = (value: string) => {
    const next = value.trim()
    if (!next || tags.includes(next)) return
    setTags((current) => [...current, next])
    setTagDraft('')
  }

  async function upload(file: File | undefined) {
    if (!file || !row) return
    setUploading(true)
    setError('')
    try {
      const buffer = await file.arrayBuffer()
      const bytes = new Uint8Array(buffer)
      let binary = ''
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      }
      const result = await window.desktopApi.tasks.addAttachment({
        projectId: row.projectId,
        taskId: row.id,
        fileName: file.name,
        dataBase64: btoa(binary),
      })
      if (!result.ok) throw new Error(result.error)
      setAttachments((current) => [...current, result.attachment])
    } catch (err) {
      setError((err as Error).message || '附件上传失败')
    } finally {
      setUploading(false)
    }
  }

  function submit() {
    if (!title.trim()) { setError('请填写标题'); return }
    const input: TaskInput = {
      title: title.trim(),
      description,
      status,
      category,
      tags,
      version: version || undefined,
      projectTypes: types,
      attachments,
      ...(isBug
        ? { severity, fixVersion: fixVersion || undefined, reproRate, environment, reproSteps, expected, actual, closeReason: closeReason || undefined }
        : { priority, acceptance }),
    }
    onSubmit(input)
  }

  return (
    <Modal
      open={open}
      title={row ? (isBug ? '编辑 BUG' : '编辑需求') : (isBug ? '新建 BUG' : '新建需求')}
      onClose={onClose}
      width={760}
      footer={<>
        {row && onDelete && <button className="btn-danger" onClick={onDelete} style={{ marginRight: 'auto' }}>删除</button>}
        <button className="btn-ghost" onClick={onClose}>取消</button>
        <button className="btn-primary" onClick={submit} disabled={busy}>{busy ? '保存中…' : '保存'}</button>
      </>}
    >
      <div className="task-form">
        <label className="field">
          <span>标题</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="动词 + 对象，例如：支持微信登录自动续期" />
        </label>

        <div className="task-form-row">
          <label className="field">
            <span>分类</span>
            <Select value={category} options={categoryOptions.map(([value, label]) => ({ value, label }))} onChange={setCategory} />
          </label>
          <label className="field">
            <span>状态</span>
            <Select value={status} options={statusOptions.map(([value, label]) => ({ value, label }))} onChange={setStatus} />
          </label>
          <label className="field">
            <span>{isBug ? '严重程度' : '优先级'}</span>
            <Select
              value={isBug ? severity : priority}
              options={isBug
                ? [['blocker', '致命'], ['critical', '严重'], ['major', '一般'], ['minor', '轻微']].map(([value, label]) => ({ value, label }))
                : [['P0', 'P0 立即做'], ['P1', 'P1 本版本'], ['P2', 'P2 常规'], ['P3', 'P3 以后再说']].map(([value, label]) => ({ value, label }))}
              onChange={(value) => (isBug ? setSeverity(value) : setPriority(value))}
            />
          </label>
        </div>

        <div className="task-form-row">
          <label className="field">
            <span>{isBug ? '发现版本' : '目标版本'}</span>
            <Select
              value={version}
              options={[{ value: '', label: '未绑定' }, ...versions.map((v) => ({ value: v, label: v }))]}
              onChange={setVersion}
            />
          </label>
          {isBug && (
            <label className="field">
              <span>修复版本</span>
              <Select
                value={fixVersion}
                options={[{ value: '', label: '未修复' }, ...versions.map((v) => ({ value: v, label: v }))]}
                onChange={setFixVersion}
              />
            </label>
          )}
        </div>

        <div className="field">
          <span>项目类型</span>
          <div className="chip-row">
            {PROJECT_TYPES.map((type) => (
              <button
                key={type}
                type="button"
                className={`chip${types.includes(type) ? ' active' : ''}`}
                onClick={() => setTypes((current) => toggle(current, type))}
              >{type}</button>
            ))}
          </div>
        </div>

        <div className="field">
          <span>标签</span>
          <div className="chip-row">
            {tags.map((tag) => (
              <button key={tag} type="button" className="chip active" onClick={() => setTags((current) => current.filter((t) => t !== tag))}>
                {tag} ×
              </button>
            ))}
            <input
              className="chip-input"
              value={tagDraft}
              placeholder="输入后回车"
              onChange={(e) => setTagDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); addTag(tagDraft) }
              }}
            />
          </div>
          <div className="chip-suggest">
            {TAGS.filter((tag) => !tags.includes(tag)).slice(0, 8).map((tag) => (
              <button key={tag} type="button" className="chip ghost" onClick={() => addTag(tag)}>+ {tag}</button>
            ))}
          </div>
        </div>

        {isBug && (
          <>
            <div className="task-form-row">
              <label className="field">
                <span>复现概率</span>
                <Select value={reproRate} options={REPRO_RATES.map(([value, label]) => ({ value, label }))} onChange={setReproRate} />
              </label>
              <label className="field">
                <span>关闭原因</span>
                <Select
                  value={closeReason}
                  options={[{ value: '', label: '未关闭' }, ...CLOSE_REASONS.map(([value, label]) => ({ value, label }))]}
                  onChange={setCloseReason}
                />
              </label>
            </div>
            <label className="field">
              <span>环境信息</span>
              <textarea rows={2} value={environment} onChange={(e) => setEnvironment(e.target.value)} placeholder="设备 / 系统 / 浏览器 / 网络" />
            </label>
            <label className="field">
              <span>复现步骤</span>
              <textarea rows={3} value={reproSteps} onChange={(e) => setReproSteps(e.target.value)} placeholder={'1. 打开项目\n2. 点击保存\n3. 返回列表'} />
            </label>
            <div className="task-form-row">
              <label className="field">
                <span>期望结果</span>
                <textarea rows={2} value={expected} onChange={(e) => setExpected(e.target.value)} />
              </label>
              <label className="field">
                <span>实际结果</span>
                <textarea rows={2} value={actual} onChange={(e) => setActual(e.target.value)} />
              </label>
            </div>
          </>
        )}

        {!isBug && (
          <label className="field">
            <span>验收标准</span>
            <textarea rows={2} value={acceptance} onChange={(e) => setAcceptance(e.target.value)} placeholder="满足哪些条件算完成" />
          </label>
        )}

        <label className="field">
          <span>详细描述（Markdown）</span>
          <textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={isBug ? '## 背景\n## 补充说明' : '## 背景\n## 方案\n## 验收标准'} />
        </label>

        <div className="field">
          <span>附件（截图 / 录屏）</span>
          <div className="attachment-grid">
            {attachments.map((item) => {
              const url = `fishbone-media://file?path=${encodeURIComponent(item.path)}`
              return (
                <div className="attachment-item" key={item.id}>
                  {item.kind === 'video'
                    ? <video src={url} muted preload="metadata" />
                    : item.kind === 'image'
                      ? <img src={url} alt={item.name} />
                      : <span className="attachment-file">{item.name}</span>}
                  <button type="button" className="attachment-remove" onClick={() => setAttachments((current) => current.filter((a) => a.id !== item.id))}>×</button>
                </div>
              )
            })}
            {row && (
              <label className="attachment-add">
                {uploading ? '上传中…' : '＋ 添加'}
                <input
                  type="file"
                  accept="image/*,video/*"
                  hidden
                  onChange={(e) => { void upload(e.target.files?.[0]); e.currentTarget.value = '' }}
                />
              </label>
            )}
          </div>
          {!row && <p className="field-hint">先保存后即可上传附件</p>}
        </div>

        {error && <p className="form-error">{error}</p>}
      </div>
    </Modal>
  )
}
