import type { ReactNode } from 'react'

interface DrawerShellProps {
  /** 抽屉宽度（与顶栏标签定位共用同一值） */
  width: number
  /** 拖拽中（关闭宽度过渡、高亮抓取线） */
  resizing: boolean
  /** 拖拽开始（来自 useDrawerResize.startResize） */
  onResizeStart: (event: React.PointerEvent) => void
  /** 抽屉额外 class（如 ver-drawer） */
  className?: string
  /** 抽屉内容 */
  children: ReactNode
}

/**
 * 抽屉外壳（任务/版本/灵感共用）：左侧抓取热区 + task-drawer 容器。
 * 只负责结构与拖拽绑定；内部 body/footer 由各抽屉自行渲染。
 */
export function DrawerShell({ width, resizing, onResizeStart, className, children }: DrawerShellProps) {
  return (
    <>
      <div
        className={`task-drawer-grip${resizing ? ' dragging' : ''}`}
        style={{ right: `calc(var(--task-drawer-gap, 5px) + ${width}px)` }}
        onPointerDown={onResizeStart}
        role="separator"
        aria-orientation="vertical"
      />
      <aside className={`task-drawer${resizing ? ' dragging' : ''}${className ? ` ${className}` : ''}`} style={{ width }}>
        {children}
      </aside>
    </>
  )
}
