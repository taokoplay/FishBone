/** GitHub Releases Atom feed 解析：不依赖 REST API，避免未认证限流 */

export interface ReleaseNoteEntry {
  /** 去掉 v 前缀的版本号，如 0.1.6 */
  version: string
  title: string
  publishedAt: string
  url: string
  /** 纯文本更新说明（保留换行与 • 列表） */
  notes: string
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, num: string) => String.fromCodePoint(Number.parseInt(num, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}

/** Atom content 是转义后的 HTML；转成保留段落和列表的纯文本 */
function htmlToNotes(html: string): string {
  return decodeEntities(html)
    .replace(/>\s+</g, '><')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|blockquote|tr)>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<\/(ul|ol)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function entryLink(block: string): string {
  const links = [...block.matchAll(/<link\b[^>]*>/gi)].map((match) => match[0])
  const alternate = links.find((tag) => /\brel="alternate"/i.test(tag)) ?? links[0] ?? ''
  return /\bhref="([^"]+)"/i.exec(alternate)?.[1] ?? ''
}

/** 解析 Atom，返回最近 limit 个 Release；无版本号的条目跳过 */
export function parseReleaseAtom(xml: string, limit = 10): ReleaseNoteEntry[] {
  const entries: ReleaseNoteEntry[] = []
  for (const match of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)) {
    if (entries.length >= limit) break
    const block = match[1]
    const title = decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(block)?.[1] ?? '').trim()
    const url = entryLink(block)
    const publishedAt = /<updated>([\s\S]*?)<\/updated>/i.exec(block)?.[1]?.trim() ?? ''
    const content = decodeEntities(/<content\b[^>]*>([\s\S]*?)<\/content>/i.exec(block)?.[1] ?? '')
    const version = (
      /\/releases\/tag\/v?([^"/]+)/i.exec(url)?.[1]
      ?? /\bv?(\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.]+)?)/.exec(title)?.[1]
      ?? ''
    ).replace(/^v/i, '')
    if (!version) continue
    entries.push({
      version,
      title: title || `v${version}`,
      publishedAt,
      url,
      notes: htmlToNotes(content) || '暂无更新说明',
    })
  }
  return entries
}
