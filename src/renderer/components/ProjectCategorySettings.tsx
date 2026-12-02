import { useEffect, useId, useRef, useState } from 'react'
import type { Project } from '../../shared/models'
import { Icon } from './common/ui'
import { useFlipUp } from './common/Select'
import './ProjectCategorySettings.css'

interface Props {
  categories: string[]
  projects: Project[]
  onCreate: (name: string) => Promise<void>
  onRename: (oldName: string, name: string) => Promise<void>
  onRemove: (name: string) => Promise<void>
}

type Action = { kind: 'create' } | { kind: 'rename' | 'remove'; name: string }

/** 行尾「⋯」菜单：重命名 / 删除，点击行外或 Esc 收起 */
function CategoryRowMenu({ name, disabled, onRename, onRemove }: {
  name: string
  disabled: boolean
  onRename: () => void
  onRemove: () => void
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const up = useFlipUp(open, wrapRef, 86)

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      triggerRef.current?.focus()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(() => { if (disabled) setOpen(false) }, [disabled])

  function pick(next: () => void) {
    setOpen(false)
    next()
  }

  return (
    <div className="category-settings-more" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`set-btn category-settings-more-btn${open ? ' active' : ''}`}
        aria-label={`分类「${name}」更多操作`}
        title="更多"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onMouseDown={e => e.stopPropagation()}
        onClick={() => setOpen(v => !v)}
      ><Icon name="dots" size={16} /></button>
      {open && (
        <div className={`menu category-settings-menu${up ? ' up' : ''}`} role="menu" aria-label={`分类「${name}」操作`}>
          <button type="button" role="menuitem" autoFocus className="menu-item" onClick={() => pick(onRename)}>
            <Icon name="pen" size={15} />重命名
          </button>
          <button type="button" role="menuitem" className="menu-item danger" onClick={() => pick(onRemove)}>
            <Icon name="trash" size={15} />删除
          </button>
        </div>
      )}
    </div>
  )
}

export function ProjectCategorySettings({ categories, projects, onCreate, onRename, onRemove }: Props) {
  const heading = useId()
  const [action, setAction] = useState<Action | null>(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const counts = new Map<string, number>()
  for (const { category } of projects) {
    if (category) counts.set(category, (counts.get(category) ?? 0) + 1)
  }

  function begin(next: Action | null) {
    setAction(next)
    setDraft(next?.kind === 'rename' ? next.name : '')
    setError('')
  }

  async function submit() {
    if (!action || busy) return
    const name = draft.trim()
    if (action.kind !== 'remove') {
      if (!name) { setError('请输入分类名称。'); return }
      if (action.kind === 'rename' && action.name === name) { begin(null); return }
      if (categories.includes(name)) { setError('已有同名分类，请换一个名称。'); return }
      if (['全部项目', '未分类'].includes(name)) { setError('该名称用于内置筛选，请换一个名称。'); return }
    }
    setBusy(true)
    try {
      if (action.kind === 'create') await onCreate(name)
      else if (action.kind === 'rename') await onRename(action.name, name)
      else await onRemove(action.name)
      begin(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作失败，请重试。')
    } finally {
      setBusy(false)
    }
  }

  function editor() {
    if (!action) return null
    const remove = action.kind === 'remove'
    return (
      <form className="category-settings-editor" onSubmit={e => { e.preventDefault(); void submit() }}>
        {action.kind === 'remove' ? (
          <div className="d">删除「{action.name}」？该分类下的 {counts.get(action.name) ?? 0} 个项目将移至「未分类」，项目数据会保留。</div>
        ) : (
          <div className="field"><input autoFocus aria-label={action.kind === 'create' ? '新分类名称' : '修改分类名称'} placeholder="分类名称" value={draft} disabled={busy}
            onChange={e => { setDraft(e.currentTarget.value); setError('') }} /></div>
        )}
        <div className="category-settings-actions">
          <button autoFocus={remove} className="set-btn" disabled={busy} type="button" onClick={() => begin(null)}>取消</button>
          <button className={`set-btn${remove ? ' category-settings-danger' : ''}`} disabled={busy} type="submit">{remove ? '确认删除' : '保存'}</button>
        </div>
        {error && <div className="form-error" role="alert">{error}</div>}
      </form>
    )
  }

  return (
    <section className="category-settings" aria-labelledby={heading}>
      <h4 id={heading}>项目分类</h4>
      <div className="set-group">
        <div className="set-item">
          <div><div className="t">管理分类</div><div className="d">新建或编辑项目时可选择这些分类。</div></div>
          <button className="set-btn" disabled={!!action} type="button" onClick={() => begin({ kind: 'create' })}>添加分类</button>
        </div>
        {action?.kind === 'create' && <div className="set-item">{editor()}</div>}
        {categories.map(name => {
          const editing = action !== null && action.kind !== 'create' && action.name === name
          const renaming = editing && action.kind === 'rename'
          return (
            <div className="set-item" key={name}>
              <div className="category-settings-row">
                {(!editing || renaming) && (
                  <div className="category-settings-summary" aria-hidden={renaming || undefined}>
                    <div className="category-settings-name"><div className="t">{name}</div><div className="d">{counts.get(name) ?? 0} 个项目</div></div>
                    <div className="category-settings-actions">
                      <CategoryRowMenu
                        name={name}
                        disabled={!!action}
                        onRename={() => begin({ kind: 'rename', name })}
                        onRemove={() => begin({ kind: 'remove', name })}
                      />
                    </div>
                  </div>
                )}
                {editing && editor()}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
