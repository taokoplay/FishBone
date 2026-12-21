import type { CSSProperties } from 'react'

export type SaIconName =
  | 'chevron' | 'search' | 'plus' | 'check' | 'x' | 'filter' | 'sort' | 'refresh' | 'globe'
  | 'more' | 'external' | 'trash' | 'info' | 'star' | 'lock' | 'coin' | 'arrowLeft' | 'apple' | 'tag' | 'alert'

/** 项目收藏自带的线性图标：与 FishBone 现有图标同样的 24 网格 / 1.8 线宽，不引新依赖。 */
export function SaIcon({ name, size = 14, className, style }: {
  name: SaIconName
  size?: number
  className?: string
  style?: CSSProperties
}) {
  const base = {
    width: size, height: size, viewBox: '0 0 24 24', className, style,
    'aria-hidden': true as const, focusable: 'false' as const,
  }
  if (name === 'star') {
    return <svg {...base} fill="currentColor"><path d="m12 2.7 2.85 5.78 6.38.93-4.62 4.5 1.09 6.36L12 17.27l-5.7 3-1.09-6.36-4.62-4.5 6.38-.93z" /></svg>
  }
  if (name === 'more') {
    return <svg {...base} fill="currentColor"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
  }
  if (name === 'apple') {
    return <svg {...base} fill="currentColor"><path d="M16.6 12.9c0-2.4 2-3.6 2.1-3.6-1.1-1.7-2.9-1.9-3.5-1.9-1.5-.2-2.9.9-3.7.9-.8 0-1.9-.9-3.1-.9-1.6 0-3.1.9-3.9 2.4-1.7 2.9-.4 7.2 1.2 9.5.8 1.2 1.7 2.4 3 2.4 1.2 0 1.7-.8 3.1-.8 1.4 0 1.9.8 3.1.8 1.3 0 2.1-1.2 2.9-2.3.9-1.3 1.3-2.6 1.3-2.7-.1 0-2.5-1-2.5-3.8zM14.2 5.3c.7-.8 1.1-2 1-3.2-1 0-2.2.7-2.9 1.5-.6.7-1.2 1.9-1 3.1 1.1.1 2.2-.6 2.9-1.4z" /></svg>
  }
  const stroke = { ...base, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  switch (name) {
    case 'chevron':
      return <svg {...stroke}><path d="m6 9 6 6 6-6" /></svg>
    case 'search':
      return <svg {...stroke}><circle cx="11" cy="11" r="6.5" /><path d="m20 20-3.4-3.4" /></svg>
    case 'plus':
      return <svg {...stroke}><path d="M12 5v14M5 12h14" /></svg>
    case 'check':
      return <svg {...stroke} strokeWidth={2.6}><path d="m4.5 12.5 4.6 4.6L19.5 6.8" /></svg>
    case 'x':
      return <svg {...stroke}><path d="m6 6 12 12M18 6 6 18" /></svg>
    case 'filter':
      return <svg {...stroke}><path d="M4 6h16M7 12h10M10 18h4" /></svg>
    case 'sort':
      return <svg {...stroke}><path d="M7 4v16M4 7l3-3 3 3M17 20V4M14 17l3 3 3-3" /></svg>
    case 'refresh':
      return <svg {...stroke}><path d="M20 11a8 8 0 0 0-14.7-4.3L4 8" /><path d="M4 4v4h4" /><path d="M4 13a8 8 0 0 0 14.7 4.3L20 16" /><path d="M20 20v-4h-4" /></svg>
    case 'globe':
      return <svg {...stroke} strokeWidth={1.7}><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.6 2.4 4 5.3 4 8.5s-1.4 6.1-4 8.5c-2.6-2.4-4-5.3-4-8.5s1.4-6.1 4-8.5z" /></svg>
    case 'external':
      return <svg {...stroke}><path d="M14 4h6v6M20 4l-9 9M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5" /></svg>
    case 'trash':
      return <svg {...stroke}><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" /></svg>
    case 'info':
      return <svg {...stroke}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.4v.4" /></svg>
    case 'lock':
      return <svg {...stroke} strokeWidth={1.9}><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>
    case 'coin':
      return <svg {...stroke} strokeWidth={1.7}><circle cx="12" cy="12" r="8.5" /><path d="M14.5 8.5c-.5-.7-1.4-1.1-2.5-1.1-1.5 0-2.6.8-2.6 2 0 2.8 5.4 1.2 5.4 4 0 1.3-1.2 2.1-2.8 2.1-1.2 0-2.2-.4-2.9-1.3M12 5.8v1.6M12 16.5v1.7" /></svg>
    case 'arrowLeft':
      return <svg {...stroke}><path d="M15 5l-7 7 7 7" /></svg>
    case 'tag':
      return <svg {...stroke}><path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3-8.7 8.7z" /><circle cx="8" cy="8" r="1.2" /></svg>
    case 'alert':
      return <svg {...stroke}><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.2v.4" /></svg>
    default:
      return <svg {...stroke}><circle cx="12" cy="12" r="8.5" /></svg>
  }
}

/** 旋转中的加载图标：只负责视觉，文本由调用方按词表提供。 */
export function SaSpinner({ size = 14 }: { size?: number }) {
  return <span className="sa-spin" aria-hidden="true"><SaIcon name="refresh" size={size} /></span>
}
