import React, { useCallback, useRef, useState } from 'react'

interface Props {
  /** 当前宽度（px） */
  width: number
  min: number
  max: number
  /** 拖动时回调，参数是夹紧后的宽度 */
  onChange: (width: number) => void
  /** 拖动结束后回调（用于持久化） */
  onCommit?: (width: number) => void
  className?: string
  /** 绝对定位的左边距（通常为当前宽度 - 4） */
  left?: number
  /** 拖动开始（此时应关闭宽度过渡，保证跟手） */
  onDragStart?: () => void
  /** 拖动结束（恢复过渡） */
  onDragEnd?: () => void
}

/** 垂直分隔条：按住左右拖动调整相邻面板宽度 */
export function Splitter({ width, min, max, onChange, onCommit, className = '', left, onDragStart, onDragEnd }: Props) {
  const [dragging, setDragging] = useState(false)
  const start = useRef<{ x: number; width: number; latest: number } | null>(null)

  const handlePointerDown = useCallback((event: React.PointerEvent) => {
    event.preventDefault()
    start.current = { x: event.clientX, width, latest: width }
    setDragging(true)
    onDragStart?.()
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const move = (moveEvent: PointerEvent) => {
      if (!start.current) return
      const next = Math.round(Math.min(max, Math.max(min, start.current.width + (moveEvent.clientX - start.current.x))))
      start.current.latest = next
      onChange(next)
    }

    const up = () => {
      setDragging(false)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      onDragEnd?.()
      if (start.current) onCommit?.(start.current.latest)
      start.current = null
    }

    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }, [width, min, max, onChange, onCommit, onDragStart, onDragEnd])

  return (
    <div
      className={`splitter${dragging ? ' dragging' : ''}${className ? ` ${className}` : ''}`}
      role="separator"
      aria-orientation="vertical"
      style={left != null ? { left } : undefined}
      onPointerDown={handlePointerDown}
    >
      {dragging && <span className="splitter-badge">{Math.round(width)} px</span>}
    </div>
  )
}
