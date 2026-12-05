import { useEffect, useMemo, useRef, useState } from 'react'
import type { Bug, Inspiration, Requirement, TaskAttachment } from '../../../shared/models'
import type { TaskMeta } from './taskMeta'
import type { TaskInput } from '../../../shared/desktop-api'
import type { VersionOption } from '../versions/VersionPanel'
import { PROJECT_TYPES, type ProjectType } from '../../../shared/models'
import { ComboBox, Select } from '../common/Select'
import { useDrawerResize } from '../common/useDrawerResize'
import { DrawerShell } from '../common/DrawerShell'
import { useDrawerTabReporter } from '../common/DrawerTabContext'
import { Popover } from '../common/Popover'
import { DEVICE_TYPE_ICONS } from '../common/deviceTypeIcons'

export type TaskKind = 'requirements' | 'bugs'
export type TaskRow = Requirement | Bug

/** 新建记录时暂存的附件：先预览，保存记录后再逐个落盘上传 */
export interface PendingAttachment {
  /** 列表 key（仅渲染用，上传时忽略） */
  key: string
  name: string
  kind: 'image' | 'video'
  /** data URL：保存前即可预览 */
  preview: string
  dataBase64: string
}

/** 附件放大预览：已保存附件走 fishbone-media，暂存附件走 data URL */
interface PreviewMedia {
  name: string
  kind: 'image' | 'video'
  url: string
}

/** 读取文件为 data URL（暂存附件用：既做预览，也取 base64） */
function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

/** 附件只接受图片与视频，其它类型统一提示 */
const MEDIA_ONLY_HINT = '仅支持拖入图片或视频（截图 / 录屏）'

export const REQUIREMENT_STATUS = [
  ['inbox', '收集箱'],
  ['evaluating', '待评估'],
  ['planned', '待排期'],
  ['doing', '进行中'],
  ['verifying', '待验证'],
  ['done', '已完成'],
  ['dropped', '已放弃'],
] as const

export const BUG_STATUS = [
  ['open', '待修复'],
  ['in_progress', '修复中'],
  ['pending_verify', '待验证'],
  ['verified', '已验证关闭'],
  ['cannot_repro', '无法复现'],
  ['wontfix', '不修复'],
] as const

/** 常见需求/BUG 来源平台，可直接点选，也可自行输入 */
const SOURCE_OPTIONS = [
  '小红书', '抖音', 'B站', '微博', '微信公众号', '微信群',
  'App Store 评论', '邮件', '用户访谈', '自测', '竞品观察', '自己想到',
]

const LEGACY_REQ: Record<string, string> = {
  feature: '新功能', improvement: '体验优化', tech: '技术/基建', content: '内容与文案', other: '其他',
}
const LEGACY_BUG: Record<string, string> = {
  functional: '功能缺陷', crash: '崩溃/闪退', logic: '逻辑/数据错误', ui: 'UI/视觉问题',
  performance: '性能问题', compatibility: '兼容性问题', network: '网络/接口问题', security: '安全/隐私问题', other: '其他',
}

interface Props {
  open: boolean
  kind: TaskKind
  meta: TaskMeta
  onMetaChange: (meta: TaskMeta) => void
  /** 传入时为编辑，null 为新建 */
  row: TaskRow | null
  /** 版本容器选项（含状态标签，选择器里展示） */
  versions: VersionOption[]
  projectTypes?: string[]
  busy: boolean
  onClose: () => void
  /** 全局灵感池（用于关联灵感选择器） */
  inspirations?: Inspiration[]
  /** 暂存附件：新建时记录保存成功后由外层落盘并回写附件列表 */
  onSubmit: (input: TaskInput, linkedInspirationIds: string[], pendingAttachments: PendingAttachment[]) => void
}

/** 需求 / BUG 的新建与编辑弹窗 */
export function TaskEditor({
  open, kind, meta, onMetaChange, row, versions, projectTypes, busy,
  onClose, inspirations, onSubmit,
}: Props) {
  const isBug = kind === 'bugs'
  const bug = row as Bug | null
  const req = row as Requirement | null

  const [title, setTitle] = useState(row?.title ?? '')
  const [description, setDescription] = useState(() => {
    const base = row?.description ?? ''
    if (kind === 'bugs' && bug?.reproSteps) {
      return [base, `## 复现步骤\n${bug.reproSteps}`].filter(Boolean).join('\n\n')
    }
    return base
  })
  const [status, setStatus] = useState<string>(
    row?.status ?? (isBug ? 'open' : 'inbox'),
  )
  const [priority, setPriority] = useState<string>(() => {
    const legacy = req?.priority ?? ''
    const map: Record<string, string> = { 紧急: 'P0', 高: 'P1', 中: 'P2', 低: 'P3' }
    return map[legacy] ?? (legacy || 'P2')
  })
  const [severity, setSeverity] = useState<string>(bug?.severity ?? 'major')
  const [source, setSource] = useState(row?.source ?? '')
  const [contact, setContact] = useState(row?.contact ?? '')

  const [category, setCategory] = useState(() => {
    const legacy = row?.category ?? ''
    const mapped = (isBug ? LEGACY_BUG : LEGACY_REQ)[legacy] ?? legacy
    if (mapped) return mapped
    return isBug ? meta.bugCategories[0] : meta.reqCategories[0]
  })
  const [tags, setTags] = useState<string[]>(row?.tags ?? [])
  /* 关联灵感：初始为已关联到当前需求的灵感 id 列表 */
  const [linkedInsp, setLinkedInsp] = useState<string[]>(
    () => (inspirations ?? []).filter((ins) => row && ins.requirementId === row.id).map((ins) => ins.id),
  )
  const [inspPickerOpen, setInspPickerOpen] = useState(false)
  const [inspSearch, setInspSearch] = useState('')
  const inspPickerRef = useRef<HTMLDivElement>(null)
  const [tagDraft, setTagDraft] = useState('')
  const [tagPickerOpen, setTagPickerOpen] = useState(false)
  const tagPickerRef = useRef<HTMLDivElement>(null)
  const drawerBodyRef = useRef<HTMLDivElement>(null)
  const [versionId, setVersionId] = useState(row?.versionId ?? '')
  const [types, setTypes] = useState<string[]>(row?.projectTypes ?? projectTypes ?? [])
  /** 设备类型候选：优先当前项目的支持设备；项目没配置时退回全部类型，
      并保留条目上已选但不在项目里的历史值，避免选中状态「消失」 */
  const deviceOptions = useMemo<ProjectType[]>(() => {
    const base: ProjectType[] = projectTypes?.length ? [...projectTypes] as ProjectType[] : [...PROJECT_TYPES]
    const extras = types.filter((type): type is ProjectType => !base.includes(type as ProjectType))
    return [...base, ...extras]
  }, [projectTypes, types])
  const [acceptance, setAcceptance] = useState(req?.acceptance ?? bug?.acceptance ?? '')
  const [environment, setEnvironment] = useState(() => {
    const REPRO_LABEL: Record<string, string> = {
      always: '必现 100%', high: '高频 >50%', low: '偶现 <50%', once: '仅出现一次',
    }
    const CLOSE_LABEL: Record<string, string> = {
      fixed: '已修复并验证', wontfix: '不修复', 'by-design': '设计如此',
      'cannot-repro': '无法复现', duplicate: '重复', external: '外部原因',
    }
    const legacy = [
      bug?.reproRate ? `复现概率：${REPRO_LABEL[bug.reproRate] ?? bug.reproRate}` : '',
      bug?.fixVersion ? `修复版本：${bug.fixVersion}` : '',
      bug?.closeReason ? `关闭原因：${CLOSE_LABEL[bug.closeReason] ?? bug.closeReason}` : '',
    ].filter(Boolean).join('\n')
    return [bug?.environment ?? '', legacy].filter(Boolean).join('\n')
  })
  const [attachments, setAttachments] = useState<TaskAttachment[]>(row?.attachments ?? [])
  /* 新建记录：附件先暂存（预览），保存成功后由外层落盘上传 */
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([])
  const [uploading, setUploading] = useState(false)
  const dragDepth = useRef(0)
  const [preview, setPreview] = useState<PreviewMedia | null>(null)
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [categoryOpen, setCategoryOpen] = useState(false)
  const categoryRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!preview) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setPreview(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [preview])

  // Esc 关闭面板：优先关闭放大预览与分类菜单
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || preview || categoryOpen) return
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, preview, categoryOpen, onClose])

  // 点击外部收起标签选择器
  useEffect(() => {
    if (!tagPickerOpen) return
    const onDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement
      if (tagPickerRef.current?.contains(target)) return
      if (target.closest?.('[data-popover]')) return
      setTagPickerOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [tagPickerOpen])

  // 点击外部收起「关联灵感」选择器
  useEffect(() => {
    if (!inspPickerOpen) return
    const onDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement
      if (inspPickerRef.current?.contains(target)) return
      if (target.closest?.('[data-popover]')) return
      setInspPickerOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [inspPickerOpen])

  // 点击空白处或按 Esc 收起分类菜单
  useEffect(() => {
    if (!categoryOpen) return
    const onDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement
      if (categoryRef.current?.contains(target)) return
      if (target.closest?.('[data-popover]')) return
      setCategoryOpen(false)
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setCategoryOpen(false) }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [categoryOpen])
  const [newCategory, setNewCategory] = useState('')

  const statusOptions = isBug ? BUG_STATUS : REQUIREMENT_STATUS
  const categories = isBug ? meta.bugCategories : meta.reqCategories
  const setCategories = (next: string[]) =>
    onMetaChange(isBug ? { ...meta, bugCategories: next } : { ...meta, reqCategories: next })

  const toggle = (list: string[], value: string) =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value]

  const addTag = (value: string) => {
    const next = value.trim()
    if (!next || tags.includes(next)) return
    setTags((current) => [...current, next])
    setTagDraft('')
  }

  /** 仅接受图片与视频 */
  const isMediaFile = (file: File) => file.type.startsWith('image/') || file.type.startsWith('video/')

  async function upload(file: File | undefined) {
    if (!file || !row) return
    if (!isMediaFile(file)) {
      setError(`「${file.name}」不是图片或视频，已跳过`)
      return
    }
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

  /** 新建记录：拖入/选择的文件先读成 base64 暂存，保存成功后再落盘 */
  async function queuePending(files: File[]) {
    if (files.length === 0) return
    const media = files.filter(isMediaFile)
    const skipped = files.length - media.length
    if (media.length === 0) {
      setError(MEDIA_ONLY_HINT)
      return
    }
    setUploading(true)
    setError('')
    const issues: string[] = []
    if (skipped > 0) issues.push(`已跳过 ${skipped} 个非图片/视频文件`)
    const queued: PendingAttachment[] = []
    try {
      for (const file of media) {
        if (file.size > 20 * 1024 * 1024) {
          issues.push(`「${file.name}」超过 20MB，已跳过`)
          continue
        }
        const dataUrl = await readAsDataUrl(file)
        const comma = dataUrl.indexOf(',')
        queued.push({
          key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: file.name,
          kind: file.type.startsWith('video/') ? 'video' : 'image',
          preview: dataUrl,
          dataBase64: comma >= 0 ? dataUrl.slice(comma + 1) : '',
        })
      }
    } catch {
      issues.push('读取附件失败，请重新拖入')
    } finally {
      setUploading(false)
    }
    if (queued.length > 0) setPendingAttachments((current) => [...current, ...queued])
    if (issues.length > 0) setError(issues.join('；'))
  }

  /** 拖入文件：已保存记录立即上传，新建记录先暂存 */
  async function handleDrop(event: React.DragEvent) {
    event.preventDefault()
    event.stopPropagation()
    dragDepth.current = 0
    setDragging(false)
    const files = Array.from(event.dataTransfer?.files ?? [])
    if (files.length === 0) return
    if (!row) {
      await queuePending(files)
      return
    }
    const media = files.filter(isMediaFile)
    const skipped = files.length - media.length
    if (media.length === 0) {
      setError(MEDIA_ONLY_HINT)
      return
    }
    for (const file of media) {
      await upload(file)
    }
    if (skipped > 0) setError(`已跳过 ${skipped} 个非图片/视频文件`)
  }

  function submit() {
    if (!title.trim()) { setError('请填写标题'); return }
    const input: TaskInput = {
      title: title.trim(),
      source: source.trim() || undefined,
      contact: contact.trim() || undefined,
      description,
      status,
      category,
      tags,
      versionId: versionId || undefined,
      projectTypes: types,
      attachments,
      ...(isBug
        ? { severity, environment, acceptance }
        : { priority, acceptance }),
    }
    onSubmit(input, linkedInsp, pendingAttachments)
  }

  if (!open) return null

  /** 面板宽度上下限：最窄 400px；同时保证左侧列表至少保留 400px */
  /* 抽屉宽度：公共 hook（拖拽 + localStorage 持久化） */
  const { width: drawerWidth, resizing, startResize } = useDrawerResize({
    storageKey: 'fb.taskDrawerWidth',
    defaultWidth: 520,
  })
  /* 顶栏抽屉标签（需求标题 / BUG 标题） */
  useDrawerTabReporter(
    {
      label: row?.title?.trim() || (kind === 'bugs' ? '新建 BUG' : '新建需求'),
      kind: kind === 'bugs' ? 'BUG' : '需求',
      close: onClose,
    },
    drawerWidth,
  )

  return (
    <>
      <DrawerShell width={drawerWidth} resizing={resizing} onResizeStart={startResize}>
        <div
          className={`task-drawer-body${dragging ? ' dragging' : ''}`}
          ref={drawerBodyRef}
          onDragEnter={(event) => {
            event.preventDefault()
            dragDepth.current += 1
            setDragging(true)
          }}
          onDragOver={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={(event) => {
            event.preventDefault()
            dragDepth.current = Math.max(0, dragDepth.current - 1)
            if (dragDepth.current === 0) setDragging(false)
          }}
          onDrop={(event) => { void handleDrop(event) }}
        >
          <div className="task-form">
        <label className="field">
          <span>标题</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="动词 + 对象，例如：支持微信登录自动续期" />
        </label>

        <label className="field field-tall">
          <span>详细描述（Markdown）</span>
          <textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={isBug ? '## 现象\n（现象与影响；用户原话用 > 引用）\n\n## 复现步骤\n1. 从打开 App 开始，一行一步到现象出现' : '## 背景\n（谁在什么场景遇到什么问题）\n\n## 价值\n（解决后的收益）'} />
        </label>

        {isBug && (
          <>
            <label className="field field-mid">
              <span>环境 / 复现信息</span>
              <textarea
                rows={2}
                value={environment}
                onChange={(e) => setEnvironment(e.target.value)}
                placeholder={'设备 / 机型：\n系统版本：\n浏览器 / 运行时：\n网络：\n复现概率：必现 100% / 偶现\n修复版本：'}
              />
            </label>
          </>
        )}



        <div className="field">
          <span>附件（截图 / 录屏）</span>
          <div className="attachment-grid">
            {attachments.map((item) => {
              const url = `fishbone-media://file?path=${encodeURIComponent(item.path)}`
              return (
                <div className="attachment-item" key={item.id}>
                  <button
                    type="button"
                    className="attachment-preview"
                    title={item.kind === 'file' ? item.name : '点击查看大图'}
                    onClick={() => {
                      if (item.kind === 'file') return
                      setPreview({ name: item.name, kind: item.kind, url })
                    }}
                  >
                    {item.kind === 'video'
                      ? <video src={url} muted preload="metadata" />
                      : item.kind === 'image'
                        ? <img src={url} alt={item.name} />
                        : <span className="attachment-file">{item.name}</span>}
                  </button>
                  <button
                    type="button"
                    className="attachment-remove"
                    title="移除附件"
                    onClick={() => setAttachments((current) => current.filter((a) => a.id !== item.id))}
                  >
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                      <path d="m6 6 12 12M18 6 6 18" />
                    </svg>
                  </button>
                </div>
              )
            })}
            {/* 新建记录：保存前先挂在这里，保存成功后统一上传 */}
            {pendingAttachments.map((item) => (
              <div className="attachment-item pending" key={item.key}>
                <button
                  type="button"
                  className="attachment-preview"
                  title="点击查看大图"
                  onClick={() => setPreview({ name: item.name, kind: item.kind, url: item.preview })}
                >
                  {item.kind === 'video'
                    ? <video src={item.preview} muted preload="metadata" />
                    : <img src={item.preview} alt={item.name} />}
                </button>
                <span className="attachment-pending-badge">待保存</span>
                <button
                  type="button"
                  className="attachment-remove"
                  title="移除附件"
                  onClick={() => setPendingAttachments((current) => current.filter((a) => a.key !== item.key))}
                >
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                    <path d="m6 6 12 12M18 6 6 18" />
                  </svg>
                </button>
              </div>
            ))}
            <label className="attachment-add">
              {uploading ? (row ? '上传中…' : '读取中…') : '＋ 添加'}
              <input
                type="file"
                accept="image/*,video/*"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.currentTarget.value = ''
                  if (!file) return
                  if (row) void upload(file)
                  else void queuePending([file])
                }}
              />
            </label>
          </div>
          {!row && <p className="field-hint">拖入或点击「＋ 添加」截图 / 录屏，保存记录时会一起上传（单个文件 ≤ 20MB）</p>}
        </div>


        <div className="task-form-row task-form-row-4 task-form-row-auto">
          <div className="field">
            <span>分类</span>
            <div className="meta-select" ref={categoryRef}>
              <button type="button" className="meta-select-btn" onClick={() => setCategoryOpen((v) => !v)}>
                {category}
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
              </button>
              <Popover
                open={categoryOpen}
                anchor={categoryRef.current}
                width={210}
                estimatedHeight={260}
                maxHeight={280}
                boundaryRef={drawerBodyRef}
                className="meta-select-popover"
              >
                <input
                  className="tag-picker-search"
                  autoFocus
                  value={newCategory}
                  placeholder="搜索或输入新分类后回车"
                  onChange={(e) => setNewCategory(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') { setCategoryOpen(false); return }
                    if (e.key !== 'Enter') return
                    e.preventDefault()
                    const name = newCategory.trim()
                    if (!name) return
                    const matched = categories.find((c) => c.toLowerCase() === name.toLowerCase())
                    if (matched) {
                      setCategory(matched)
                      setNewCategory('')
                      setCategoryOpen(false)
                      return
                    }
                    if (!categories.includes(name)) {
                      setCategories([...categories, name])
                      onMetaChange({
                        ...meta,
                        ...(isBug ? { bugCategories: [...categories, name] } : { reqCategories: [...categories, name] }),
                      })
                    }
                    setCategory(name)
                    setNewCategory('')
                    setCategoryOpen(false)
                  }}
                />
                <div className="tag-picker-list">
                  {categories
                    .filter((item) => !newCategory.trim() || item.toLowerCase().includes(newCategory.trim().toLowerCase()))
                    .map((item) => (
                      <button
                        key={item}
                        type="button"
                        className={`tag-picker-item${item === category ? ' selected' : ''}`}
                        onClick={() => { setCategory(item); setCategoryOpen(false) }}
                      >
                        <span className="tag-picker-label">{item}</span>
                        {item === category && (
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="m5 12.5 4.5 4.5L19 7" />
                          </svg>
                        )}
                        {item !== category && (
                          <span
                            className="tag-picker-del"
                            role="button"
                            title="删除该分类"
                            onClick={(event) => {
                              event.stopPropagation()
                              const next = categories.filter((c) => c !== item)
                              setCategories(next)
                              if (category === item) setCategory(next[0] ?? '其他')
                            }}
                          >×</span>
                        )}
                      </button>
                    ))}
                  {categories.filter((item) => !newCategory.trim() || item.toLowerCase().includes(newCategory.trim().toLowerCase())).length === 0 && (
                    <div className="tag-picker-empty">回车创建「{newCategory.trim()}」</div>
                  )}
                </div>
              </Popover>
            </div>
          </div>
          <label className="field">
            <span>状态</span>
            <Select value={status} options={statusOptions.map(([value, label]) => ({ value, label }))} onChange={setStatus} />
          </label>
          <label className="field">
            <span>{isBug ? '严重程度' : '优先级'}</span>
            <Select
              value={isBug ? severity : priority}
              options={isBug
                ? [['blocker', 'P0 致命'], ['critical', 'P1 严重'], ['major', 'P2 一般'], ['minor', 'P3 轻微']].map(([value, label]) => ({ value, label }))
                : [['P0', 'P0 立即做'], ['P1', 'P1 本版本'], ['P2', 'P2 常规'], ['P3', 'P3 以后再说']].map(([value, label]) => ({ value, label }))}
              onChange={(value) => (isBug ? setSeverity(value) : setPriority(value))}
            />
          </label>

          <label className="field">
            <span>{isBug ? '发现版本' : '目标版本'}</span>
            <Select
              value={versionId}
              options={[{ value: '', label: '未分配' }, ...versions.map((v) => ({ value: v.id, label: `v${v.version} · ${v.statusLabel}` }))]}
              onChange={setVersionId}
            />
          </label>
        </div>

        <div className="task-form-row task-form-row-auto">
          <label className="field">
            <span>来源</span>
            <ComboBox
              value={source}
              options={SOURCE_OPTIONS}
              onChange={setSource}
              placeholder="点选或直接输入"
              menuWidth={180}
              boundaryRef={drawerBodyRef}
            />
          </label>
          <label className="field">
            <span>联系方式</span>
            <input
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              placeholder="优先能联系到的：QQ 号 / 邮箱 / 微信号；有昵称用「昵称+账号」"
            />
          </label>
        </div>

        <div className="field">
          <span>设备类型</span>
          <div className="seg-tabs ver-device-tabs" role="group" aria-label="设备类型">
            {deviceOptions.map((type) => {
              const Icon = DEVICE_TYPE_ICONS[type]
              const on = types.includes(type)
              return (
                <button
                  key={type}
                  type="button"
                  className={on ? 'active' : ''}
                  aria-pressed={on}
                  title={type}
                  onClick={() => setTypes((current) => toggle(current, type))}
                >
                  <Icon size={16} stroke={1.8} aria-hidden="true" />
                  <span className="ver-device-label">{type}</span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="field">
          <span>标签</span>
          <div className="tag-picker" ref={tagPickerRef}>
            {tags.map((tag) => (
              <button key={tag} type="button" className="chip active" onClick={() => setTags((current) => current.filter((t) => t !== tag))}>
                {tag} ×
              </button>
            ))}
            <button
              type="button"
              className="chip ghost tag-add"
              onClick={() => { setTagPickerOpen((v) => !v); setTagDraft('') }}
            >+ 添加</button>
            <Popover
              open={tagPickerOpen}
              anchor={tagPickerRef.current}
              width={240}
              estimatedHeight={280}
              maxHeight={280}
              boundaryRef={drawerBodyRef}
              className="tag-picker-popover"
            >
                <input
                  className="tag-picker-search"
                  autoFocus
                  value={tagDraft}
                  placeholder="搜索或输入新标签后回车"
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      const next = tagDraft.trim()
                      if (!next) return
                      addTag(next)
                      if (!meta.tags.includes(next)) onMetaChange({ ...meta, tags: [next, ...meta.tags] })
                      setTagDraft('')
                    }
                    if (e.key === 'Escape') setTagPickerOpen(false)
                  }}
                />
                <div className="tag-picker-list">
                  {meta.tags
                    .filter((tag) => !tagDraft.trim() || tag.toLowerCase().includes(tagDraft.trim().toLowerCase()))
                    .map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        className={`tag-picker-item${tags.includes(tag) ? ' selected' : ''}`}
                        onClick={() => {
                          // 多选：点击后浮层保持打开
                          if (tags.includes(tag)) setTags((current) => current.filter((t) => t !== tag))
                          else addTag(tag)
                        }}
                      >
                        {tags.includes(tag) ? '✓ ' : ''}{tag}
                        <span
                          className="tag-picker-del"
                          role="button"
                          title="从标签库删除"
                          onClick={(event) => {
                            event.stopPropagation()
                            onMetaChange({ ...meta, tags: meta.tags.filter((t) => t !== tag) })
                          }}
                        >×</span>
                      </button>
                    ))}
                  {meta.tags.filter((tag) => !tagDraft.trim() || tag.toLowerCase().includes(tagDraft.trim().toLowerCase())).length === 0 && (
                    <div className="tag-picker-empty">回车创建「{tagDraft.trim()}」</div>
                  )}
                </div>
            </Popover>
          </div>
        </div>
        <div className="field">
          <span>关联灵感</span>
          <div className="tag-picker" ref={inspPickerRef}>
            {linkedInsp.map((id) => {
              const ins = (inspirations ?? []).find((item) => item.id === id)
              if (!ins) return null
              return (
                <button key={id} type="button" className="chip active" onClick={() => setLinkedInsp((cur) => cur.filter((x) => x !== id))}>
                  {(ins.content ?? '').replace(/\n/g, ' ').slice(0, 18)}{(ins.content ?? '').length > 18 ? '…' : ''} ×
                </button>
              )
            })}
            <button
              type="button"
              className="chip ghost tag-add"
              onClick={() => setInspPickerOpen((v) => !v)}
            >+ 添加</button>
            <Popover
              open={inspPickerOpen}
              anchor={inspPickerRef.current}
              width={280}
              estimatedHeight={320}
              maxHeight={320}
              boundaryRef={drawerBodyRef}
            >
              <input
                className="tag-picker-search"
                autoFocus
                value={inspSearch}
                placeholder="搜索灵感内容…"
                onChange={(e) => setInspSearch(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape') setInspPickerOpen(false) }}
              />
              <div className="tag-picker-list">
                {(inspirations ?? [])
                  .filter((ins) => ins.projectId === (row?.projectId ?? ''))
                  .filter((ins) => !linkedInsp.includes(ins.id))
                  .filter((ins) => {
                    const q = inspSearch.trim().toLowerCase()
                    if (!q) return true
                    return (ins.content ?? '').toLowerCase().includes(q)
                  })
                  .slice(0, 50)
                  .map((ins) => (
                    <button
                      key={ins.id}
                      type="button"
                      className="tag-picker-item"
                      onClick={() => setLinkedInsp((cur) => (cur.includes(ins.id) ? cur : [...cur, ins.id]))}
                    >
                      {(ins.content ?? '').replace(/\n/g, ' ').slice(0, 34) || '（空灵感）'}
                    </button>
                  ))}
                {(inspirations ?? [])
                  .filter((ins) => ins.projectId === (row?.projectId ?? ''))
                  .filter((ins) => !linkedInsp.includes(ins.id))
                  .filter((ins) => {
                    const q = inspSearch.trim().toLowerCase()
                    if (!q) return true
                    return (ins.content ?? '').toLowerCase().includes(q)
                  }).length === 0 && (
                  <div className="tag-picker-empty">
                    {inspSearch.trim() ? '没有匹配的灵感' : '没有可关联的灵感'}
                  </div>
                )}
              </div>
            </Popover>
          </div>
        </div>


        <label className="field field-mid">
          <span>验收标准</span>
          <textarea
            rows={2}
            value={acceptance}
            onChange={(e) => setAcceptance(e.target.value)}
            placeholder="满足哪些条件算完成"
          />
        </label>

        {error && <p className="form-error">{error}</p>}
          </div>
        </div>
        <footer className="task-drawer-foot">
          <button className="btn-ghost" onClick={onClose}>取消</button>
          <button className="btn-primary" onClick={submit} disabled={busy}>{busy ? '保存中…' : '保存'}</button>
        </footer>
        {dragging && (
          <div className="task-drop-hint">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 16V4" /><path d="m7 9 5-5 5 5" /><path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
            </svg>
            <span>松开即可添加截图 / 录屏</span>
          </div>
        )}
      </DrawerShell>
      {preview && (
        <div className="task-attachment-lightbox" onClick={() => setPreview(null)}>
          {preview.kind === 'video'
            ? <video
                className="task-attachment-media"
                src={preview.url}
                controls
                autoPlay
                onClick={(event) => event.stopPropagation()}
              />
            : <img
                className="task-attachment-media"
                src={preview.url}
                alt={preview.name}
                onClick={(event) => event.stopPropagation()}
              />}
          <div className="task-attachment-bar">
            <span>{preview.name}</span>
            <button type="button" onClick={() => setPreview(null)}>关闭</button>
          </div>
        </div>
      )}
    </>
  )
}
