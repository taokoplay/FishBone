import React, { useRef, useState } from 'react'
import { flushSync } from 'react-dom'

interface Props {
  width: number
  min: number
  max: number
  onChange: (width: number) => void
  onCommit?: (width: number) => void
  className?: string
  left?: number
  onDragStart?: () => void
  onDragEnd?: () => void
}

/** 垂直分隔条：用指针的视口坐标定位分隔线中心。 */
export function Splitter({ width, min, max, onChange, onCommit, className = '', left, onDragStart, onDragEnd }: Props) {
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ pointerId: number; origin: number; latest: number } | null>(null)

  function track(event: React.PointerEvent<HTMLDivElement>) {
    const session = drag.current
    if (!session || session.pointerId !== event.pointerId) return
    const next = Math.min(max, Math.max(min, event.clientX - session.origin))
    if (next === session.latest) return
    session.latest = next
    flushSync(() => onChange(next))
  }

  function begin(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current) return
    event.preventDefault()
    const parent = event.currentTarget.offsetParent
    if (!(parent instanceof HTMLElement)) return
    const origin = parent.getBoundingClientRect().left + parent.clientLeft - parent.scrollLeft
    drag.current = { pointerId: event.pointerId, origin, latest: width }
    event.currentTarget.setPointerCapture(event.pointerId)
    flushSync(() => {
      setDragging(true)
      onDragStart?.()
    })
    track(event)
  }

  function finish(event: React.PointerEvent<HTMLDivElement>) {
    const session = drag.current
    if (!session || session.pointerId !== event.pointerId) return
    if (event.type === 'pointerup') track(event)
    drag.current = null
    setDragging(false)
    onDragEnd?.()
    onCommit?.(session.latest)
  }

  return (
    <div
      className={`splitter${dragging ? ' dragging' : ''}${className ? ` ${className}` : ''}`}
      role="separator"
      aria-orientation="vertical"
      style={left != null ? { left } : undefined}
      onPointerDown={begin}
      onPointerMove={track}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
    >
      {dragging && <span className="splitter-badge">{Math.round(width)} px</span>}
    </div>
  )
}
