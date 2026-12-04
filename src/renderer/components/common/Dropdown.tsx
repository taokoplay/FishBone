import { Fragment, cloneElement, isValidElement, useRef, useState, type ReactNode, type MutableRefObject } from 'react'
import { Popover } from './Popover'

export interface DropdownItem {
  key: string
  label: string
  count?: number
  icon?: ReactNode
  /** 危险操作（红色） */
  danger?: boolean
  /** 隐藏不渲染 */
  hidden?: boolean
  /** 点击后保持菜单打开（用于两段确认） */
  keepOpen?: boolean
  /** 该项前渲染分割线（删除类危险操作） */
  dividerBefore?: boolean
  /** 已选中（多选菜单高亮当前勾选项） */
  checked?: boolean
  onSelect(): void
}

interface DropdownProps {
  /** 触发按钮内容 */
  trigger: ReactNode
  /** 触发按钮 title */
  triggerTitle?: string
  triggerClassName?: string
  items: Array<DropdownItem | null>
  open?: boolean
  onOpenChange?(open: boolean): void
  /** 外部命令柄（可选） */
  anchorRef?: MutableRefObject<HTMLSpanElement | null>
  width?: number
  maxHeight?: number
  /** 弹层对齐：left = 左缘贴触发按钮（默认）；right = 右缘贴按钮（靠右侧时防溢出） */
  align?: 'left' | 'right'
}

/** 统一封装的下拉菜单：任意 trigger + 条件菜单项（内部基于 Popover 浮层，不受 overflow 裁剪） */
export function Dropdown({
  trigger, triggerTitle, triggerClassName, items,
  open: controlledOpen, onOpenChange,
  anchorRef, width = 150, maxHeight = 220, align = 'left',
}: DropdownProps) {
  const innerRef = useRef<HTMLSpanElement>(null)
  const ref = anchorRef ?? innerRef
  const [internalOpen, setInternalOpen] = useState(false)
  const open = controlledOpen ?? internalOpen
  const setOpen = (v: boolean) => {
    setInternalOpen(v)
    onOpenChange?.(v)
  }
  const visible = items.filter((item): item is DropdownItem => Boolean(item) && !item!.hidden)

  const toggle = (e: React.MouseEvent) => {
    e.stopPropagation()
    setOpen(!open)
  }

  const triggerElement = isValidElement(trigger)
    ? cloneElement(trigger as React.ReactElement<{ onClick?: (e: React.MouseEvent) => void }>, {
        onClick: (e: React.MouseEvent) => {
          e.stopPropagation()
          toggle(e)
        },
      })
    : trigger

  return (
    <span ref={ref} className={triggerClassName} title={triggerTitle}>
      {triggerElement}
      <Popover
        open={open}
        align={align}
        anchor={ref.current}
        width={width}
        maxHeight={maxHeight}
        onOutsideClick={() => setOpen(false)}
      >
        <div className="dropdown-menu" onClick={(e) => e.stopPropagation()}>
          {visible.map((item) => (
            <Fragment key={item.key}>
              {item.dividerBefore && <div className="menu-divider" />}
            <button
              className={`menu-item${item.danger ? ' danger' : ''}${item.checked ? ' checked' : ''}`}
              onClick={(e) => {
                e.stopPropagation()
                if (!item.keepOpen) setOpen(false)
                item.onSelect()
              }}
            >
              {item.icon}
              {item.count === undefined ? item.label : (
                <>
                  <span className="dropdown-item-label">{item.label}</span>
                  <span className="dropdown-item-count">{item.count}</span>
                </>
              )}
            </button>
            </Fragment>
          ))}
          {visible.length === 0 && <div className="menu-empty">暂无可选项</div>}
        </div>
      </Popover>
    </span>
  )
}
