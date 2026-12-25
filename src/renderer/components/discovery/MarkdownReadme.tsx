import type { ElementType, ReactNode } from 'react'
import { markdownLines } from '../../../shared/markdown-outline'


function decodeEntities(value: string): string {
  return value.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_match, code: string) => {
    const number = Number(code)
    return Number.isSafeInteger(number) ? String.fromCodePoint(number) : _match
  })
}

function safeUrl(value: string): string {
  try {
    const url = new URL(decodeEntities(value.trim()))
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return ''
    return url.href
  } catch { return '' }
}

function stripTags(value: string): string {
  return decodeEntities(value.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ''))
}

function MdLink({ href, children }: { href: string; children: ReactNode }) {
  return <button type="button" className="dd-md-link" onClick={() => void window.desktopApi.app.openUrl(href)}>{children}</button>
}

function inlineParts(value: string, prefix: string): ReactNode[] {
  const input = value.replace(/<\s*(strong|b)\b[^>]*>/gi, '**').replace(/<\/\s*(strong|b)\s*>/gi, '**')
    .replace(/<\s*(em|i)\b[^>]*>/gi, '*').replace(/<\/\s*(em|i)\s*>/gi, '*')
    .replace(/<br\s*\/?\s*>/gi, '\n').replace(/<\/?(?:p|div|picture|source|section)\b[^>]*>/gi, '\n')
  const pattern = /(!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|_([^_]+)_|(<img\b[^>]*>|<a\b[^>]*>.*?<\/a>))/gi
  const output: ReactNode[] = []
  let cursor = 0
  let index = 0
  const push = (text: string) => { if (text) output.push(stripTags(text)) }
  for (const match of input.matchAll(pattern)) {
    const start = match.index ?? 0
    push(input.slice(cursor, start))
    const token = match[0]
    const imageAlt = match[2]; const imageHref = safeUrl(match[3] ?? '')
    const linkText = match[4]; const linkHref = safeUrl(match[5] ?? '')
    const code = match[6]; const strong = match[7] ?? match[8]; const emphasis = match[9] ?? match[10]; const html = match[11] ?? ''
    if (imageAlt !== undefined) {
      if (imageHref) output.push(<img key={`${prefix}-img-${index++}`} className="dd-md-image" src={imageHref} alt={decodeEntities(imageAlt)} loading="lazy" />)
      else push(imageAlt)
    } else if (linkText !== undefined) {
      if (linkHref) output.push(<MdLink key={`${prefix}-link-${index++}`} href={linkHref}>{decodeEntities(linkText)}</MdLink>)
      else push(linkText)
    } else if (code !== undefined) output.push(<code key={`${prefix}-code-${index++}`} className="dd-md-code">{decodeEntities(code)}</code>)
    else if (strong !== undefined) output.push(<strong key={`${prefix}-strong-${index++}`}>{stripTags(strong)}</strong>)
    else if (emphasis !== undefined) output.push(<em key={`${prefix}-em-${index++}`}>{stripTags(emphasis)}</em>)
    else {
      const anchor = /^<a\b[^>]*href=[\"']([^\"']+)[\"'][^>]*>([\s\S]*?)<\/a>$/i.exec(html)
      const image = /^<img\b([^>]*)>$/i.exec(html)
      if (anchor) { const href = safeUrl(anchor[1]); const label = stripTags(anchor[2]); if (href) output.push(<MdLink key={`${prefix}-html-link-${index++}`} href={href}>{label || href}</MdLink>) }
      else if (image) { const src = /\bsrc=[\"']([^\"']+)[\"']/i.exec(image[1] ?? ''); const alt = /\balt=[\"']([^\"']*)[\"']/i.exec(image[1] ?? ''); const href = safeUrl(src?.[1] ?? ''); if (href) output.push(<img key={`${prefix}-html-img-${index++}`} className="dd-md-image" src={href} alt={decodeEntities(alt?.[1] ?? '')} loading="lazy" />) }
    }
    cursor = start + token.length
  }
  push(input.slice(cursor))
  return output
}

function tableCells(line: string): string[] {
  return line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim())
}

function renderBlocks(lines: string[]): ReactNode[] {
  const out: ReactNode[] = []
  let index = 0
  let key = 0
  let paragraph: string[] = []
  const flush = () => {
    const body = paragraph.join('\n').trim(); paragraph = []
    if (body) out.push(<p key={`p-${key++}`} className="dd-prose">{inlineParts(body, `p-${key}`)}</p>)
  }
  if (lines[0]?.trim() === '---') {
    while (index < lines.length && !/^(?:---|\.\.\.)\s*$/.test(lines[index])) index++
    index = Math.min(index + 1, lines.length)
  }
  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) { flush(); index++; continue }
    const heading = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
    if (heading) {
      flush(); const Tag = `h${heading[1].length}` as ElementType
      out.push(<Tag key={`h-${key++}`} className="dd-md-heading">{inlineParts(heading[2], `h-${key}`)}</Tag>)
      index++; continue
    }
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      flush(); const marker = fence[1]; const start = ++index
      while (index < lines.length && !new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`).test(lines[index])) index++
      out.push(<pre key={`f-${key++}`} className="dd-md-pre">{lines.slice(start, index).join('\n')}</pre>)
      if (index < lines.length) index++
      continue
    }
    const list = /^ {0,3}([-+*]|\d+[.)])\s+(.*)$/.exec(line)
    if (list) {
      flush(); const ordered = /^\d/.test(list[1]); const items: ReactNode[] = []
      while (index < lines.length) {
        const item = /^ {0,3}([-+*]|\d+[.)])\s+(.*)$/.exec(lines[index])
        if (!item || /^\d/.test(item[1]) !== ordered) break
        items.push(<li key={`li-${key}-${items.length}`}>{inlineParts(item[2], `li-${key}-${items.length}`)}</li>)
        index++
      }
      const List = ordered ? 'ol' : 'ul'
      out.push(<List key={`list-${key++}`} className="dd-md-list">{items}</List>)
      continue
    }
    const quote = /^ {0,3}>\s?(.*)$/.exec(line)
    if (quote) {
      flush(); const quoteLines: string[] = []
      while (index < lines.length) {
        const item = /^ {0,3}>\s?(.*)$/.exec(lines[index]); if (!item) break
        quoteLines.push(item[1]); index++
      }
      out.push(<blockquote key={`quote-${key++}`} className="dd-md-quote">{inlineParts(quoteLines.join('\n'), `quote-${key}`)}</blockquote>)
      continue
    }
    if (/^<p\b/i.test(line) || /^<picture\b/i.test(line)) {
      flush(); const html: string[] = []
      while (index < lines.length && (html.length === 0 || !/<\/(?:p|picture)>/i.test(html.join('\n')))) html.push(lines[index++])
      out.push(<div key={`html-${key++}`} className="dd-md-html">{inlineParts(html.join('\n'), `html-${key}`)}</div>)
      continue
    }
    if (index + 1 < lines.length && /\|/.test(line) && /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/.test(lines[index + 1])) {
      flush(); const header = tableCells(line); index += 2; const rows: string[][] = []
      while (index < lines.length && /\|/.test(lines[index]) && lines[index].trim()) rows.push(tableCells(lines[index++]))
      out.push(<table key={`table-${key++}`} className="dd-md-table"><thead><tr>{header.map((cell, i) => <th key={i}>{inlineParts(cell, `th-${key}-${i}`)}</th>)}</tr></thead><tbody>{rows.map((row, r) => <tr key={r}>{header.map((_, i) => <td key={i}>{inlineParts(row[i] ?? '', `td-${key}-${r}-${i}`)}</td>)}</tr>)}</tbody></table>)
      continue
    }
    paragraph.push(line); index++
  }
  flush()
  return out
}

export function MarkdownReadme({ content }: { content: string }) {
  const lines = markdownLines(content)
  return <article className="dd-readme">{renderBlocks(markdownLines(content))}</article>
}
