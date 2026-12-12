import { useEffect, type ReactNode } from 'react'
import { Popover } from './Popover'

interface Props {
  open: boolean
  /** 视口坐标（取自 MouseEvent.clientX / clientY）；为空时不渲染 */
  point: { x: number; y: number } | null
  onClose(): void
  children: ReactNode
  minWidth?: number
  maxWidth?: number
  estimatedHeight?: number
  maxHeight?: number
  className?: string
}

/**
 * 右键 / 光标位置弹出的菜单外壳。
 *
 * 定位、上下翻转、左右收进边界、点外部关闭、Esc 关闭都由这里统一处理，
 * 内容按 `.dropdown-menu` + `.menu-item` 组合写，外观与 Dropdown / RowMenu 完全一致。
 * 右键没有触发元素，所以走 Popover 的 point 锚点 + autoWidth，而不是绝对定位在容器里
 * （树/列表容器大多有 overflow，绝对定位会被裁掉）。
 */
export function ContextMenu({
  open,
  point,
  onClose,
  children,
  minWidth = 180,
  maxWidth = 320,
  estimatedHeight = 260,
  maxHeight = 340,
  className = '',
}: Props) {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!point) return null

  return (
    <Popover
      open={open}
      point={point}
      autoWidth
      minWidth={minWidth}
      maxWidth={maxWidth}
      estimatedHeight={estimatedHeight}
      maxHeight={maxHeight}
      align="left"
      onOutsideClick={onClose}
    >
      {/* portal 后事件仍沿组件树冒泡，菜单根节点继续拦冒泡，避免点菜单触发所在行/树节点 */}
      <div
        className={`dropdown-menu${className ? ` ${className}` : ''}`}
        role="menu"
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </div>
    </Popover>
  )
}
