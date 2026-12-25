/** Hosts whose media can be shown inline and saved from a discovery detail block. */
export function trustedDiscoveryMediaHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return host === 'xhscdn.com' || host.endsWith('.xhscdn.com') || host === 'xhscdn.net' || host.endsWith('.xhscdn.net')
    || host === 'avatars.githubusercontent.com' || host.endsWith('.mzstatic.com')
}

/** Only trusted HTTPS media URLs are returned; Xiaohongshu's HTTP CDN URLs are upgraded first. */
export function secureDiscoveryMediaUrl(value: unknown): string {
  if (typeof value !== 'string') return ''
  let raw = value.trim()
  if (!raw) return ''
  if (raw.startsWith('//')) raw = 'https:' + raw
  try {
    const url = new URL(raw)
    if (url.protocol === 'http:' && trustedDiscoveryMediaHost(url.hostname)) url.protocol = 'https:'
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !trustedDiscoveryMediaHost(url.hostname)) return ''
    return url.href
  } catch { return '' }
}