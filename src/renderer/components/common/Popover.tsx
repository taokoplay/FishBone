import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { createPortal } from 'react-dom'

interface Props {
  open: boolean
  /** 锚点元素，用于计算弹层位置 */
  anchor: HTMLElement | null
  children: ReactNode
  /** 点击弹层与锚点以外区域时回调（用于自动关闭；不传则无此行为） */
  onOutsideClick?: (event: MouseEvent) => void
  /** 弹层宽度；不传则与锚点等宽 */
  width?: number
  minWidth?: number
  align?: 'left' | 'right'
  /** 期望高度，用于判断是否需要向上翻转 */
  estimatedHeight?: number
  maxHeight?: number
  className?: string
  /** 额外的水平偏移 */
  offsetX?: number
  /** 约束边界元素（如抽屉内容区），弹层不会超出该区域 */
  boundary?: HTMLElement | null
  /** 以 ref 方式传入边界，测量时读取最新值 */
  boundaryRef?: React.RefObject<HTMLElement | null>
}

/**
 * 浮层容器：通过 portal 挂到 body，避免被父级 overflow 裁切；
 * 下方空间不足时自动向上展开。
 */
export function Popover({
  open,
  anchor,
  children,
  width,
  minWidth,
  align = 'left',
  estimatedHeight = 240,
  maxHeight = 320,
  className = '',
  offsetX = 0,
  boundary = null,
  boundaryRef,
  onOutsideClick,
}: Props) {
  const [style, setStyle] = useState<CSSProperties | null>(null)
  const frameRef = useRef(0)
  /* 最新回调放 ref，避免监听器频繁重绑 */
  const outsideCbRef = useRef(onOutsideClick)
  outsideCbRef.current = onOutsideClick

  /* 点击弹层与锚点以外区域 → 回调（使用方借此自动关闭） */
  useEffect(() => {
    if (!open || !onOutsideClick) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (anchor?.contains(t)) return
      if ((t as Element).closest?.('.popover-layer')) return
      outsideCbRef.current?.(e)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
    // 依赖 open/anchor：回调走 ref
  }, [open, anchor])

  const measure = useCallback(() => {
    if (!anchor) { setStyle(null); return }
    const rect = anchor.getBoundingClientRect()
    const gap = 6
    // 约束在边界元素内（默认用窗口）
    const boundEl = boundaryRef?.current ?? boundary
    const bound = boundEl?.getBoundingClientRect()
    const limitBottom = bound ? bound.bottom : window.innerHeight
    const limitTop = bound ? bound.top : 0
    const below = limitBottom - rect.bottom - gap - 6
    const above = rect.top - limitTop - gap - 6
    const flip = below < estimatedHeight && above > below

    const boxWidth = width ?? Math.max(minWidth ?? 0, rect.width)
    /* 水平避让：右侧放不下时先改成「右缘贴按钮」向左展开，仍越界再收进窗口/抽屉边缘 */
    const limitLeft = (bound ? bound.left : 0) + 8
    const limitRight = (bound ? bound.right : window.innerWidth) - 8
    const leftAlignedLeft = rect.left + offsetX
    const rightAlignedLeft = rect.right - boxWidth + offsetX
    const preferredLeft = align === 'right' ? rightAlignedLeft : leftAlignedLeft
    const avoidRight = align === 'left' && leftAlignedLeft + boxWidth > limitRight
    const wantedLeft = avoidRight ? rightAlignedLeft : preferredLeft
    const left = Math.min(Math.max(wantedLeft, limitLeft), Math.max(limitLeft, limitRight - boxWidth))

    const available = flip ? above : below
    const height = Math.min(maxHeight, Math.max(96, available))

    setStyle({
      position: 'fixed',
      left,
      width: boxWidth,
      maxHeight: height,
      overflowY: 'auto',
      // position: fixed 的 bottom 相对视口，需要用窗口高度换算
      ...(flip
        ? { bottom: window.innerHeight - rect.top + gap }
        : { top: rect.bottom + gap }),
    })
  }, [anchor, width, minWidth, align, estimatedHeight, maxHeight, offsetX, boundary, boundaryRef])

  useLayoutEffect(() => {
    if (!open) { setStyle(null); return }
    measure()
    // 打开后锚点可能因聚焦/重排而移动，做几次补测保证位置准确
    const raf = requestAnimationFrame(measure)
    const t1 = window.setTimeout(measure, 60)
    const t2 = window.setTimeout(measure, 220)
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(t1)
      window.clearTimeout(t2)
    }
  }, [open, measure])

  // 锚点尺寸变化时同步
  useEffect(() => {
    if (!open || !anchor || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => measure())
    observer.observe(anchor)
    return () => observer.disconnect()
  }, [open, anchor, measure])

  // 滚动 / 缩放时跟随锚点
  useEffect(() => {
    if (!open) return
    const onChange = () => {
      cancelAnimationFrame(frameRef.current)
      frameRef.current = requestAnimationFrame(measure)
    }
    window.addEventListener('scroll', onChange, true)
    window.addEventListener('resize', onChange)
    return () => {
      cancelAnimationFrame(frameRef.current)
      window.removeEventListener('scroll', onChange, true)
      window.removeEventListener('resize', onChange)
    }
  }, [open, measure])

  if (!open || !style) return null

  return createPortal(
    <div className={`popover-layer ${className}`} style={style} data-popover="true">
      {children}
    </div>,
    document.body,
  )
}
