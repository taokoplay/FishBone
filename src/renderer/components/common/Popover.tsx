import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { createPortal } from 'react-dom'

interface Props {
  open: boolean
  /** 锚点元素，用于计算弹层位置；右键菜单等没有触发元素的场景改用 point */
  anchor?: HTMLElement | null
  /** 坐标锚点（视口坐标，取自 MouseEvent.clientX / clientY），优先于 anchor */
  point?: { x: number; y: number } | null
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
  /** 按内容宽度收缩（右键菜单没有触发按钮宽度可参考时用），配合 minWidth / maxWidth */
  autoWidth?: boolean
  /** autoWidth 下的内容宽度上限 */
  maxWidth?: number
}

/**
 * 浮层容器：通过 portal 挂到 body，避免被父级 overflow 裁切；
 * 下方空间不足时自动向上展开。
 */
export function Popover({
  open,
  anchor = null,
  point = null,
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
  autoWidth = false,
  maxWidth,
  onOutsideClick,
}: Props) {
  const [style, setStyle] = useState<CSSProperties | null>(null)
  const layerRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef(0)
  /* 坐标拆成数值参与依赖：直接依赖 point 对象，内联传参会每帧重测并触发死循环 */
  const hasPoint = point != null
  const pointX = point?.x ?? 0
  const pointY = point?.y ?? 0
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
    if (!anchor && !hasPoint) { setStyle(null); return }
    /* 有 point 时用一个零尺寸矩形代表光标位置，后面的翻转/避让逻辑与锚点模式共用 */
    const rect = anchor
      ? anchor.getBoundingClientRect()
      : { left: pointX, right: pointX, top: pointY, bottom: pointY, width: 0, height: 0 }
    const gap = 6
    // 约束在边界元素内（默认用窗口）
    const boundEl = boundaryRef?.current ?? boundary
    const bound = boundEl?.getBoundingClientRect()
    const limitBottom = bound ? bound.bottom : window.innerHeight
    const limitTop = bound ? bound.top : 0
    const below = limitBottom - rect.bottom - gap - 6
    const above = rect.top - limitTop - gap - 6
    const flip = below < estimatedHeight && above > below

    const boxWidth = width ?? (autoWidth ? (minWidth ?? 0) : Math.max(minWidth ?? 0, rect.width))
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
      ...(autoWidth
        ? { width: 'max-content' as const, ...(minWidth === undefined ? {} : { minWidth }), ...(maxWidth === undefined ? {} : { maxWidth }) }
        : { width: boxWidth }),
      maxHeight: height,
      overflowY: 'auto',
      /* 显式关掉横向滚动：overflow-y 为 auto 时 overflow-x 的计算值会变成 auto，
       * Windows 的竖滚动条还占布局宽，菜单一长就会挤出左右滑条 */
      overflowX: 'hidden',
      // position: fixed 的 bottom 相对视口，需要用窗口高度换算
      ...(flip
        ? { bottom: window.innerHeight - rect.top + gap }
        : { top: rect.bottom + gap }),
    })
  }, [anchor, hasPoint, pointX, pointY, width, minWidth, align, estimatedHeight, maxHeight, offsetX, boundary, boundaryRef, autoWidth, maxWidth])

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

  /* autoWidth 的实际宽度要等挂载后才量得到：首帧按 minWidth 估位，这里再按真实宽度收回边界内 */
  useLayoutEffect(() => {
    if (!open || !autoWidth || !style || style.left === undefined) return
    const el = layerRef.current
    if (!el) return
    const boundEl = boundaryRef?.current ?? boundary
    const bound = boundEl?.getBoundingClientRect()
    const limitLeft = (bound ? bound.left : 0) + 8
    const limitRight = (bound ? bound.right : window.innerWidth) - 8
    const realWidth = el.offsetWidth
    const left = Math.min(Math.max(Number(style.left), limitLeft), Math.max(limitLeft, limitRight - realWidth))
    if (left !== style.left) setStyle({ ...style, left })
  }, [open, autoWidth, style, boundary, boundaryRef])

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
    <div ref={layerRef} className={`popover-layer ${className}`} style={style} data-popover="true">
      {children}
    </div>,
    document.body,
  )
}
