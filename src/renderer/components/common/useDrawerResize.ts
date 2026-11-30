import { useRef, useState } from 'react'

interface DrawerResizeOptions {
  /** 宽度持久化 key（localStorage） */
  storageKey: string
  /** 默认宽度 */
  defaultWidth: number
  /** 最小宽度 */
  min?: number
  /** 最大宽度（默认 min(1100, 窗口宽 - 260)） */
  max?: number
  /** 宽度变化回调（拖拽过程中 rAF 合并后触发；松手时再触发一次） */
  onChange?: (width: number) => void
}

interface DrawerResizeResult {
  width: number
  /** 拖拽中（用于 grip/aside 的 dragging 类） */
  resizing: boolean
  /** 绑定到 grip 的 onPointerDown */
  startResize: (event: React.PointerEvent) => void
}

/**
 * 抽屉拖拽调宽（任务/版本/灵感抽屉共用）：
 * - localStorage 持久化
 * - rAF 合并高频 pointermove，线/面板/顶栏标签同帧更新
 */
export function useDrawerResize({ storageKey, defaultWidth, min = 420, max, onChange }: DrawerResizeOptions): DrawerResizeResult {
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(storageKey))
    return Number.isFinite(saved) && saved >= min ? saved : defaultWidth
  })
  const [resizing, setResizing] = useState(false)
  const dragRef = useRef<{ startX: number; startWidth: number; latest: number; frame: number } | null>(null)

  const startResize = (event: React.PointerEvent) => {
    event.preventDefault()
    event.stopPropagation()
    dragRef.current = { startX: event.clientX, startWidth: width, latest: width, frame: 0 }
    setResizing(true)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const move = (moveEvent: PointerEvent) => {
      const drag = dragRef.current
      if (!drag) return
      const upper = max ?? Math.min(1100, window.innerWidth - 260)
      drag.latest = Math.round(Math.min(upper, Math.max(min, drag.startWidth - (moveEvent.clientX - drag.startX))))
      if (drag.frame) return
      drag.frame = requestAnimationFrame(() => {
        const current = dragRef.current
        if (!current) return
        current.frame = 0
        setWidth(current.latest)
        onChange?.(current.latest)
      })
    }

    const up = () => {
      const drag = dragRef.current
      if (drag?.frame) cancelAnimationFrame(drag.frame)
      setResizing(false)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      if (drag) {
        setWidth(drag.latest)
        onChange?.(drag.latest)
        localStorage.setItem(storageKey, String(drag.latest))
      }
      dragRef.current = null
    }

    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  return { width, resizing, startResize }
}
