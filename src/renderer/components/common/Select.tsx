import { taskT } from '../../messages/tasks'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Popover } from './Popover'

export interface SelectOption {
  value: string
  label: string
  /** 可选前置图标；选中值与下拉选项行都会显示。 */
  icon?: ReactNode
}

interface Props {
  id?: string
  'aria-label'?: string
  value: string
  options: SelectOption[]
  onChange?: (value: string) => void
  disabled?: boolean
  title?: string
  /** 弹层最小宽度，默认跟随按钮 */
  menuWidth?: number
  /** 弹层固定宽度（传入后不再跟随按钮宽度，用于窄容器内防撑满） */
  menuMaxWidth?: number
  /** 弹层对齐方式：默认右对齐；筛选类下拉传 left，让菜单与按钮左缘对齐 */
  align?: 'left' | 'right'
  /** 可取消选中：已选具体值时悬停按钮显示 ×，点击清空（onChange('')） */
  clearable?: boolean
  /** 弹层顶部显示搜索框（选项多时使用） */
  searchable?: boolean
  /** 弹层附加类名（局部调整菜单行高等样式） */
  menuClassName?: string
  /** 未选中任何值时按钮显示的占位文案（不写入候选列表） */
  placeholder?: string
  /** 选中后右侧常显 ×（不使用 hover 才出现），点击清空 */
  showClearAlways?: boolean
}

/** 统一的下拉组件：自绘按钮 + 自定义弹层，不使用系统 select */
export function Select({
  id, 'aria-label': ariaLabel, value, options, onChange, disabled, title, menuWidth = 140, menuMaxWidth, align = 'right', clearable = false, searchable = false,
  menuClassName, placeholder, showClearAlways = false,
}: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const wrapRef = useRef<HTMLDivElement>(null)
  const current = options.find((option) => option.value === value)
  const label = current?.label ?? placeholder ?? options[0]?.label ?? ''
  const showClear = clearable && !disabled && value !== ''
  const clearAlways = showClearAlways && showClear
  const keyword = query.trim().toLowerCase()
  const matches = keyword ? options.filter(option => option.label.toLowerCase().includes(keyword)) : options

  /* 关闭时重置搜索词 */
  useEffect(() => { if (!open) setQuery('') }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement
      if (wrapRef.current?.contains(target)) return
      if (target.closest?.('[data-popover]')) return
      setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="set-select-wrap" ref={wrapRef}>
      <button
        type="button"
        id={id}
        aria-label={ariaLabel}
        aria-expanded={open}
        className={`set-select${open ? ' open' : ''}${showClear ? ' clearable' : ''}${clearAlways ? ' clear-always' : ''}${current ? '' : ' is-empty'}`}
        disabled={disabled}
        title={title ?? label}
        onClick={() => { if (!disabled) setOpen((v) => !v) }}
      >
        <span className="set-select-label">
          {current?.icon ? <span className="set-select-label-icon">{current.icon}</span> : null}
          <span className="set-select-label-text">{label}</span>
        </span>
        {showClear && (
          <svg
            className="set-select-clear"
            role="button"
            aria-label={taskT('deselect')}
            width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
            onClick={(event) => { event.stopPropagation(); setOpen(false); onChange?.('') }}
          >
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        )}
        <svg className="set-select-chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
      <Popover
        open
        anchor={wrapRef.current}
        width={menuMaxWidth}
        minWidth={menuWidth}
        align={align}
        estimatedHeight={Math.min(340, 40 + options.length * 30 + (searchable ? 44 : 0))}
        maxHeight={searchable ? 340 : 300}
        className={`set-select-popover${searchable ? ' set-select-searchable' : ''}${menuClassName ? ` ${menuClassName}` : ''}`}
      >
        {searchable && (
          <input
            className="set-select-search"
            aria-label={taskT('search')}
            autoFocus
            value={query}
            placeholder={taskT('search')}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              event.stopPropagation()
              if (event.key === 'Escape') setOpen(false)
            }}
          />
        )}
        <div className="set-select-options" key={query}>
          {matches.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`menu-item${option.value === value ? ' selected' : ''}`}
              onClick={() => {
                // 单选：选中后立即关闭菜单
                setOpen(false)
                onChange?.(option.value)
              }}
            >
              <span className="set-select-option">
                {option.icon ? <span className="set-select-option-icon">{option.icon}</span> : null}
                <span className="set-select-option-text">{option.label}</span>
              </span>
              {option.value === value && (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m5 12.5 4.5 4.5L19 7" />
                </svg>
              )}
            </button>
          ))}
          {searchable && keyword && !matches.length && <div className="set-select-empty">{taskT('noMatches')}</div>}
        </div>
      </Popover>
      )}
    </div>
  )
}

interface ComboProps {
  value: string
  options: string[]
  /** 可选的展示标签；搜索同时支持标签和原值，回调始终返回原值。 */
  optionLabel?: (value: string) => string
  optionNote?: (value: string) => string | undefined
  onChange: (value: string) => void
  /** 行内编辑实时同步草稿；只有选中候选或回车才触发 onChange。 */
  onInputChange?: (value: string) => void
  inputProps?: Pick<React.InputHTMLAttributes<HTMLInputElement>, 'aria-label' | 'aria-invalid' | 'aria-describedby'>
  menuClassName?: string
  placeholder?: string
  /** 允许输入未在候选里的自由文本 */
  freeText?: boolean
  menuWidth?: number
  /** 弹层固定宽度（传入后不再跟随按钮宽度） */
  menuMaxWidth?: number
  /** 可清除筛选：已有值时悬停显示 ×，点击清空 */
  clearable?: boolean
  /** 约束边界元素（弹层不超出该区域） */
  boundary?: HTMLElement | null
  /** 以 ref 方式传入边界 */
  boundaryRef?: React.RefObject<HTMLElement | null>
}

/** 可输入的快捷选择框：点开显示候选，输入即模糊匹配，无匹配时保留输入文本 */
export function ComboBox({
  value, options, optionLabel, optionNote, onChange, onInputChange, inputProps, menuClassName,
  placeholder, freeText = true, menuWidth = 200, menuMaxWidth, clearable = false, boundary, boundaryRef,
}: ComboProps) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(value)
  const [active, setActive] = useState(0)
  const [typed, setTyped] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const showClear = clearable && value !== ''
  const initialActive = onInputChange ? -1 : 0

  const expand = () => {
    if (open && onInputChange) return
    setDraft(value)
    setTyped(false)
    setActive(initialActive)
    setOpen(true)
  }

  useEffect(() => { setDraft(value) }, [value])

  // 刚展开时展示全部候选，只有手动输入后才按关键字过滤
  const keyword = typed ? draft.trim().toLowerCase() : ''
  const filtered = keyword
    ? options.filter((option) => option.toLowerCase().includes(keyword) || optionLabel?.(option).toLowerCase().includes(keyword))
    : options

  const commit = (next: string) => {
    onChange(next)
    setDraft(next)
    setOpen(false)
  }

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement
      if (wrapRef.current?.contains(target)) return
      if (target.closest?.('[data-popover]')) return
      // 点击外部：保留手工输入
      if (freeText && !onInputChange) onChange(draft.trim())
      setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open, draft, freeText, onChange, onInputChange])

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) { expand(); setActive(0); return }
      setActive((index) => Math.min(filtered.length - 1, index + 1))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => Math.max(0, index - 1))
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      if (open && filtered[active] && filtered[active].toLowerCase().startsWith(keyword)) {
        commit(filtered[active])
        return
      }
      if (open && filtered[active] && keyword) {
        commit(filtered[active])
        return
      }
      commit(draft.trim())
      return
    }
    if (event.key === 'Escape' && open) {
      event.stopPropagation()
      setOpen(false)
      setDraft(value)
      setTyped(false)
    }
  }

  return (
    <div className={`combo-wrap${showClear ? ' clearable' : ''}`} ref={wrapRef}>
      <input
        {...inputProps}
        ref={inputRef}
        className="combo-input"
        aria-expanded={open}
        autoComplete="off"
        value={open && typed ? draft : optionLabel?.(value) ?? value}
        placeholder={placeholder}
        onClick={expand}
        onFocus={expand}
        onBlur={onInputChange ? () => setOpen(false) : undefined}
        onChange={(event) => {
          setDraft(event.target.value)
          setTyped(true)
          setActive(initialActive)
          setOpen(true)
          onInputChange?.(event.target.value)
        }}
        onKeyDown={onKeyDown}
      />
      {showClear && (
        <svg
          className="combo-clear"
          role="button"
          aria-label={taskT('clearFilter')}
          width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
          onClick={(event) => { event.stopPropagation(); setOpen(false); onChange(''); setDraft(''); setTyped(false) }}
        >
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      )}
      <svg className="combo-chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"
        onMouseDown={event => event.preventDefault()}
        onClick={() => {
          if (open) { setOpen(false); return }
          inputRef.current?.focus()
          expand()
        }}>
        <path d="m6 9 6 6 6-6" />
      </svg>
      <Popover
        open={open}
        anchor={wrapRef.current}
        width={menuMaxWidth}
        minWidth={menuWidth}
        estimatedHeight={Math.min(320, 40 + filtered.length * 30)}
        maxHeight={320}
        className={`combo-popover${menuClassName ? ` ${menuClassName}` : ''}`}
        boundary={boundary}
        boundaryRef={boundaryRef}
      >
        {filtered.map((option, index) => (
          <button
            key={option}
            type="button"
            className={`menu-item${option === value ? ' selected' : ''}${index === active ? ' active' : ''}`}
            onMouseEnter={() => setActive(index)}
            onMouseDown={event => event.preventDefault()}
            onClick={() => commit(option)}
          >
            <span className="set-select-option">{optionLabel?.(option) ?? option}</span>
            {optionNote && <span className="dropdown-item-count">{optionNote(option)}</span>}
          </button>
        ))}
        {filtered.length === 0 && (
          <div className="combo-empty">
            {freeText && draft.trim() ? taskT('useValue', { value: draft.trim() }) : taskT('noResults')}
          </div>
        )}
      </Popover>
    </div>
  )
}
