import { useEffect, useRef } from 'react'

/**
 * 点击抽屉外部关闭。豁免抽屉本体、拖拽热区、顶栏抽屉标签、导航栏、已打开的 Popover / Modal / 图片灯箱；
 * 有上层浮层时第一次点击只让浮层处理，第二次点击才关闭抽屉（避免下拉展开时误关整个表）。
 */
export function useDrawerOutsideClose(close: () => void): void {
  const closeRef = useRef(close)
  closeRef.current = close

  useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (event.detail > 1) return
      if (target.closest('.task-drawer, .task-drawer-grip, .topbar-task-wrap, .popover-layer, .modal, .overlay, .ins-lightbox, .sa-lightbox, .kb-lightbox')) return
      if (document.querySelector('.popover-layer')) return
      /* 顶栏 / 侧栏里的按钮交给它们自己的点击逻辑（例如切页、关闭标签），空白处仍可关闭抽屉。 */
      if (target.closest('.topbar, .settings-rail, .function-rail') && target.closest('button, a, input, select, textarea, [role="button"]')) return
      closeRef.current()
    }
    document.addEventListener('mousedown', onMouseDown, true)
    return () => document.removeEventListener('mousedown', onMouseDown, true)
  }, [])
}
