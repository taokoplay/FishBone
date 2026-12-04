import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { INSPIRATION_STATUS, type Inspiration, type InspirationStatus, type Project } from '../../../shared/models'
import { InspirationCard, InspirationEditor, InspirationIconPicker, parseInlineTags } from './InspirationPanel'
import { InspirationEditable } from './InspirationEditable'
import { orderInspirations } from './order'
import { ComboBox } from '../common/Select'
import { Empty, Icon } from '../common/ui'

/** 单条 tabs：状态三档 + 全部，最后一项是全局池里「未归属」的那批 */
type PoolTab = 'all' | InspirationStatus | 'inbox'

const POOL_TABS: ReadonlyArray<readonly [PoolTab, string]> = [
  ['all', '全部'],
  ...INSPIRATION_STATUS,
  ['inbox', '未归属'],
]

/**
 * 灵感池（项目级）：随手记输入卡 + 一条 tabs（全部 / 存储中 / 已采纳 / 已放弃 / 未归属）+ 卡片流。
 * 切到「未归属」时展示全局池里还没归属的灵感，每张卡片下方可一键收进本项目。
 */
export function InspirationPool({
  projectId, projectName, projects, requirementTitleOf, onOpenRequirement, onDrawerChange, onChanged,
}: {
  projectId: string
  projectName: string
  /** 全部项目：编辑抽屉里可改归属 */
  projects: Project[]
  /** 需求 id → 标题（卡片菜单显示 @需求名） */
  requirementTitleOf?: (id: string) => string
  onOpenRequirement?: (projectId: string, requirementId: string) => void
  /** 编辑抽屉开合：外层据此挤压内容区 */
  onDrawerChange?: (open: boolean) => void
  /** 灵感增删改后通知外层刷新项目概况与全局池计数 */
  onChanged?: () => void
}) {
  const api = window.desktopApi
  const [rows, setRows] = useState<Inspiration[]>([])
  const [ready, setReady] = useState(false)
  const [tab, setTab] = useState<PoolTab>('all')
  const [editorRow, setEditorRow] = useState<Inspiration | null>(null)
  /** 正在收进本项目的灵感 id（按钮禁用 + 文案切换） */
  const [assigningId, setAssigningId] = useState<string | null>(null)
  /** 标签搜索：只匹配标签，不做正文全文检索 */
  const [tagQuery, setTagQuery] = useState('')

  /* 随手记输入状态（与项目概况页同一套组件与提交口径） */
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [composerIcon, setComposerIcon] = useState('bulb')
  const [composerIconOpen, setComposerIconOpen] = useState(false)
  const composerIconBtnRef = useRef<HTMLButtonElement | null>(null)
  const composerComposingRef = useRef(false)
  const composerMenuAnchorRef = useRef<HTMLSpanElement>(null)

  const load = useCallback(() => {
    if (!api) return
    api.inspirations.list()
      .then((all) => { setRows(all); setReady(true) })
      .catch(() => setReady(true))
  }, [api])

  useEffect(() => { load() }, [load, projectId])

  /* 本项目已归属 + 全局池未归属，各自按「已放弃沉底、更新时间倒序」排 */
  const mine = useMemo(
    () => orderInspirations(rows.filter((row) => row.projectId === projectId)),
    [rows, projectId],
  )
  const inbox = useMemo(
    () => orderInspirations(rows.filter((row) => !row.projectId)),
    [rows],
  )
  const showingInbox = tab === 'inbox'
  /* 标签搜索：允许带 # 输入，按标签名做不区分大小写的包含匹配 */
  const tagTerm = tagQuery.trim().replace(/^#/, '').toLowerCase()
  const matchTag = (row: Inspiration): boolean =>
    !tagTerm || (row.tags ?? []).some((tag) => tag.toLowerCase().includes(tagTerm))
  const mineScoped = tagTerm ? mine.filter(matchTag) : mine
  const inboxScoped = tagTerm ? inbox.filter(matchTag) : inbox
  /** 当前 tabs 对应的那批灵感（未归属只看全局池，不做项目内状态筛选） */
  const visible = showingInbox
    ? inboxScoped
    : tab === 'all' ? mineScoped : mineScoped.filter((row) => row.status === tab)

  const tagCandidates = useMemo(
    () => [...new Set([...mine, ...inbox].flatMap((row) => row.tags ?? []))].sort(),
    [mine, inbox],
  )

  const submitDraft = (): void => {
    const text = draft.trim()
    if (!api || !text || saving) return
    setSaving(true)
    api.inspirations.create({
      content: text,
      projectId,
      status: 'storage',
      tags: parseInlineTags(text),
      icon: composerIcon,
    }).then((saved) => {
      setRows((prev) => [saved, ...prev])
      setDraft('')
      onChanged?.()
    }).catch((err: Error) => window.alert(err.message || '保存失败'))
      .finally(() => setSaving(false))
  }

  const assign = (row: Inspiration): void => {
    if (!api || assigningId) return
    setAssigningId(row.id)
    api.inspirations.update(row.id, {
      content: row.content,
      source: row.source,
      status: row.status,
      tags: row.tags,
      attachments: row.attachments,
      requirementId: row.requirementId,
      icon: row.icon,
      projectId,
    }).then(() => {
      load()
      onChanged?.()
    }).catch((err: Error) => window.alert(err.message || '收进本项目失败'))
      .finally(() => setAssigningId(null))
  }

  const remove = (row: Inspiration): void => {
    if (!api) return
    api.inspirations.remove(row.id)
      .then(() => { load(); onChanged?.() })
      .catch((err: Error) => window.alert(err.message || '删除失败'))
  }

  const card = (row: Inspiration) => (
    <InspirationCard
      key={row.id}
      row={row}
      /* 本项目卡不重复显示 @项目名；未归属卡没有项目可显示 */
      projectName=""
      busy={false}
      onEdit={() => setEditorRow(row)}
      onDelete={() => remove(row)}
      requirementTitleOf={requirementTitleOf}
      onOpenRequirement={onOpenRequirement}
    />
  )

  return (
    <div className="pool">
      {/* ── 随手记：与项目概况灵感页签同一套输入卡 ── */}
      <div className="ins-composer home-ins-composer pool-composer">
        <InspirationEditable
          text={draft}
          onTextChange={setDraft}
          placeholder="记个点子，#标签 自动识别（⌘Enter 记下）"
          minHeight={66}
          composingRef={composerComposingRef}
          onHashTrigger={() => undefined}
          onSubmit={submitDraft}
          menuAnchorRef={composerMenuAnchorRef}
        />
        <div className="ins-composer-foot">
          <InspirationIconPicker
            value={composerIcon}
            onChange={setComposerIcon}
            btnRef={composerIconBtnRef}
            open={composerIconOpen}
            setOpen={setComposerIconOpen}
          />
          {projectName && <span className="ins-card-project" title="保存到当前项目">@{projectName}</span>}
          <span className="ins-card-spacer" style={{ flex: 1 }} />
          <button
            type="button"
            className="ins-composer-send"
            disabled={!draft.trim() || saving}
            onClick={submitDraft}
          >{saving ? '保存中…' : '记下'}</button>
        </div>
      </div>

      {/* ── 一条 tabs（状态三档 + 未归属）+ 右侧标签搜索 ── */}
      <div className="pool-bar">
        <div className="task-tabs pool-tabs" role="tablist" aria-label="灵感范围">
          {POOL_TABS.map(([key, label]) => {
            /* 计数跟着标签搜索走：搜到几个，tab 上就显示几个 */
            const count = key === 'all'
              ? mineScoped.length
              : key === 'inbox'
                ? inboxScoped.length
                : mineScoped.filter((row) => row.status === key).length
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                className={tab === key ? 'active' : ''}
                onClick={() => setTab(key)}
              >{label}<span className="tab-count">{count}</span></button>
            )
          })}
        </div>
        <div className="pool-tag-filter">
          <ComboBox
            value={tagQuery}
            options={tagCandidates}
            onChange={setTagQuery}
            placeholder="标签"
            menuWidth={200}
            clearable
          />
        </div>
      </div>

      {/* ── 卡片流 ── */}
      {visible.length === 0 ? (
        <Empty
          title={!ready
            ? '读取中…'
            : tagTerm
              ? `没有带「#${tagQuery.trim().replace(/^#/, '')}」标签的灵感`
              : showingInbox
                ? '没有未归属的灵感'
                : mine.length === 0 ? '这个项目还没有灵感' : '该状态下暂无灵感'}
          hint={!ready
            ? undefined
            : tagTerm
              ? '换个标签关键词，或清空搜索'
              : showingInbox
                ? '全局池里的灵感都有归属了'
                : mine.length === 0 ? '在上面随手记一条，想到什么就发什么' : '换个状态查看其他灵感'}
        />
      ) : (
        <div className="ins-timeline">
          <div className="ins-date-group">
            {visible.map((row) => (showingInbox ? (
              <div className="pool-slot" key={row.id}>
                {card(row)}
                <button
                  type="button"
                  className="pool-adopt"
                  disabled={assigningId !== null}
                  title={`把这条灵感归到「${projectName}」`}
                  onClick={() => assign(row)}
                >
                  <Icon name="check" size={13} />
                  {assigningId === row.id ? '收进中…' : '收进本项目'}
                </button>
              </div>
            ) : card(row)))}
          </div>
        </div>
      )}

      {editorRow && (
        <InspirationEditor
          key={editorRow.id}
          projects={projects}
          tagCandidates={tagCandidates}
          row={editorRow}
          busy={false}
          onTagCreated={() => undefined}
          onDrawerChange={onDrawerChange ?? (() => undefined)}
          onClose={() => setEditorRow(null)}
          onSaved={(changed) => {
            setEditorRow(null)
            if (changed) { load(); onChanged?.() }
          }}
        />
      )}
    </div>
  )
}
