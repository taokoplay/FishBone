import { useEffect, useRef, useState } from 'react'

export interface SelectOption {
  value: string
  label: string
}

interface Props {
  value: string
  options: SelectOption[]
  onChange?: (value: string) => void
  disabled?: boolean
  title?: string
  /** 弹层最小宽度，默认跟随按钮 */
  menuWidth?: number
}

/** 统一的下拉组件：自绘按钮 + 自定义弹层，不使用系统 select */
export function Select({ value, options, onChange, disabled, title, menuWidth = 140 }: Props) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const current = options.find((option) => option.value === value) ?? options[0]

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      if (wrapRef.current?.contains(event.target as Node)) return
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
        className={`set-select${open ? ' open' : ''}`}
        disabled={disabled}
        title={title ?? current?.label}
        onClick={() => { if (!disabled) setOpen((v) => !v) }}
      >
        <span className="set-select-label">{current?.label}</span>
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className="menu set-select-menu" style={{ minWidth: menuWidth }}>
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`menu-item${option.value === value ? ' selected' : ''}`}
              onClick={() => { setOpen(false); onChange?.(option.value) }}
            >
              <span className="set-select-option">{option.label}</span>
              {option.value === value && (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m5 12.5 4.5 4.5L19 7" />
                </svg>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
