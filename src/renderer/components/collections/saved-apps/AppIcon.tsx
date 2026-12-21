import { useEffect, useState, type CSSProperties } from 'react'
import { hue } from './helpers'

/** App 图标：Apple CDN 图加载失败时显示首字母渐变块（--sa-h 决定色相）。 */
export function AppIcon({ src, name, size = 42, className = '' }: {
  src?: string
  name: string
  size?: number
  className?: string
}) {
  const [failed, setFailed] = useState(false)
  useEffect(() => { setFailed(false) }, [src])
  const letter = (name || '?').trim().charAt(0).toUpperCase() || '?'
  const style = {
    width: size,
    height: size,
    fontSize: Math.round(size * 0.42),
    '--sa-h': String(hue(name || src || 'app')),
  } as CSSProperties
  return (
    <span className={`sa-app-icon ${className}`.trim()} style={style} aria-hidden="true">
      <span className="sa-app-icon-fb">{letter}</span>
      {src && !failed ? <img src={src} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} /> : null}
    </span>
  )
}
