import { useEffect, useState } from 'react'
import { IconBrandAppstore, IconBrandGithubFilled, IconBrandGooglePlay, IconBrandProducthunt, IconRss } from '@tabler/icons-react'
import type { DiscoveryItem } from '../../../shared/discovery'
import { discoveryBrowserT as t } from '../../messages/discoveryBrowser'
import './browser.css'

// An imported rule must not cause arbitrary image requests in the renderer.
function trustedImage(url: string) {
  if (/^data:image\/(?:png|jpe?g|webp|gif|svg\+xml);base64,/i.test(url)) return url.length <= 700000
  try {
    const { protocol, hostname, port, username, password } = new URL(url)
    if (protocol === 'fishbone-media:' && !port && !username && !password) {
      const parsed = new URL(url)
      if (hostname === 'saved-app') return /^\/\d{5,20}\/icon-[a-f0-9]{20}$/.test(parsed.pathname) && !parsed.search
      if (hostname === 'discovery-icon') return /^\/[a-f0-9]{64}$/.test(parsed.pathname) && parsed.searchParams.size === 1 && parsed.searchParams.has('src')
      return false
    }
    return protocol === 'https:' && !port && !username && !password && (
      hostname === 'avatars.githubusercontent.com' || hostname.endsWith('.mzstatic.com')
      || hostname === 'xhscdn.com' || hostname.endsWith('.xhscdn.com')
    )
  } catch { return false }
}

export function DiscoveryIcon({ source, item, icon, size = 18 }: { source: string; item?: DiscoveryItem; icon?: string; size?: number }) {
  const [failed, setFailed] = useState('')
  const src = item?.iconUrl ?? icon
  useEffect(() => setFailed(''), [src, item])
  const glyph = Math.round(size * (item ? 0.66 : source === 'github' || source === 'play' ? 1 : 0.87))
  const style = { width: size, height: size, fontSize: Math.round(size * (item ? 0.33 : 0.46)) }
  return (
    <span className={`db-icon${item ? ' db-item-icon' : ''}`} data-source={source} style={style} aria-hidden="true">
      {src && src !== failed && trustedImage(src)
        ? <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" draggable={false} onError={() => setFailed(src)} />
        : source === 'apple' ? <IconBrandAppstore size={glyph} />
        : source === 'github' ? <IconBrandGithubFilled size={glyph} />
        : source === 'play' ? <IconBrandGooglePlay size={glyph} />
        : source === 'red' ? t('redMark')
        : source === 'ph' ? <IconBrandProducthunt size={glyph} />
        : <IconRss size={glyph} />}
    </span>
  )
}
