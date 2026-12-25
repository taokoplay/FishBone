import { createContext, useContext, useEffect, useRef } from 'react'

export interface DrawerTabInfo {
  /** 标签文字（如 需求标题 / v0.1.0 / 0.1.0-b1） */
  label: string
  /** 类型 chip（可选：需求 / BUG / 版本） */
  kind?: string
  /** 打开时挤压设置页内容（设置 → 模型渠道抽屉用；其他抽屉保持现有覆盖行为） */
  pushContent?: boolean
  /** 关闭抽屉 */
  close: () => void
}

interface DrawerTabContextValue {
  tab: DrawerTabInfo | null
  setTab: (tab: DrawerTabInfo | null) => void
  /** 当前抽屉宽度（顶栏标签定位 + 内容挤压共用） */
  width: number
  setWidth: (width: number) => void
}

export const DrawerTabContext = createContext<DrawerTabContextValue | null>(null)

export const useDrawerTab = (): DrawerTabContextValue | null => useContext(DrawerTabContext)

/**
 * 抽屉组件用：打开/变化时把标题与宽度汇报到顶栏，
 * 关闭或卸载时自动清除标签（避免标签残留）。
 */
export function useDrawerTabReporter(tab: DrawerTabInfo | null, width: number): void {
  const context = useDrawerTab()
  const setTab = context?.setTab
  const setWidth = context?.setWidth

  /* 关闭回调每次渲染都是新函数：放 ref 里，避免它进 effect 依赖后
     「setTab → 父级重渲染 → 新 close → effect 再跑」的无限更新 */
  const closeRef = useRef(tab?.close)
  closeRef.current = tab?.close
  const label = tab?.label
  const kind = tab?.kind
  const pushContent = tab?.pushContent === true

  /* 宽度同步（拖拽/初始化） */
  useEffect(() => {
    setWidth?.(width)
  }, [width, setWidth])

  /* 标签同步 */
  useEffect(() => {
    if (!setTab) return
    if (label === undefined) { setTab(null); return }
    setTab({ label, kind, close: () => closeRef.current?.(), ...(pushContent ? { pushContent: true } : {}) })
    return () => setTab(null)
  }, [setTab, label, kind, pushContent])
}
