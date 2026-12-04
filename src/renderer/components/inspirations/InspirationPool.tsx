import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { INSPIRATION_STATUS, type Inspiration, type InspirationStatus, type Project } from '../../../shared/models'
import { InspirationCard, InspirationEditor, InspirationIconPicker, parseInlineTags } from './InspirationPanel'
import { InspirationEditable } from './InspirationEditable'
import { orderInspirations } from './order'
import { Empty, Icon } from '../common/ui'

/** 状态筛选档位：全部 + INSPIRATION_STATUS 三档（与项目概况灵感页签同一套） */
const STATUS_TABS: ReadonlyArray<readonly ['all' | InspirationStatus, string]> = [
  ['all', '全部'],
  ...INSPIRATION_STATUS,
]

/**
 * 灵感池（项目级）：页面结构沿用「项目概况 → 灵感」页签那套——
 * 随手记输入卡 → 状态筛选 → 卡片流；下面再接一段全局池里的「未归属」，逐条收进本项目。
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
  const [filter, setFilter] = useState<'all' | InspirationStatus>('all')
  const [editorRow, setEditorRow] = useState<Inspiration | null>(null)
  /** 正在收进本项目的灵感 id（按钮禁用 + 文案切换） */
  const [assigningId, setAssigningId] = useState<string | null>(null)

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
  const visibleMine = filter === 'all' ? mine : mine.filter((row) => row.status === filter)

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

      {/* ── 本项目：状态筛选 + 卡片流 ── */}
      <div className="pool-stream-head">
        <h4>本项目</h4>
        <span className="pool-count">{visibleMine.length}</span>
        {/* 一条都没有时不摆状态筛选：0 / 0 / 0 / 0 只是噪音 */}
        {mine.length > 0 && (
          <div className="home-ins-status-tabs pool-status-tabs" role="group" aria-label="按状态筛选本项目灵感">
            {STATUS_TABS.map(([key, label]) => {
              const count = key === 'all' ? mine.length : mine.filter((row) => row.status === key).length
              return (
                <button
                  key={key}
                  type="button"
                  className={filter === key ? 'active' : ''}
                  aria-pressed={filter === key}
                  onClick={() => setFilter(key)}
                >{label}<em>{count}</em></button>
              )
            })}
          </div>
        )}
      </div>
      {visibleMine.length === 0 ? (
        <Empty
          title={!ready ? '读取中…' : mine.length === 0 ? '这个项目还没有灵感' : '该状态下暂无灵感'}
          hint={!ready ? undefined
            : mine.length === 0 ? '在上面随手记一条，或把下方的未归属灵感收进来'
              : '换个状态查看其他灵感'}
        />
      ) : (
        <div className="ins-timeline">
          <div className="ins-date-group">
            {visibleMine.map((row) => card(row))}
          </div>
        </div>
      )}

      {/* ── 未归属：全局池里还没分给项目的灵感，一键收进本项目 ── */}
      <div className="pool-stream-head pool-stream-head--inbox">
        <h4>未归属</h4>
        <span className="pool-count">{inbox.length}</span>
        <span className="pool-note">来自全局池，收进来就归本项目</span>
      </div>
      {inbox.length === 0 ? (
        <div className="pool-empty">
          <p>{!ready ? '读取中…' : '没有待归属的灵感'}</p>
          {ready && <span>全局池里的灵感都有归属了</span>}
        </div>
      ) : (
        <div className="ins-timeline">
          <div className="ins-date-group">
            {inbox.map((row) => (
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
            ))}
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
