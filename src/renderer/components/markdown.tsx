import React, { useEffect, useState } from 'react'

interface RenderOptions {
  /** 把文档内的相对路径转成可加载的 URL（图片/视频） */
  resolveMedia?: (relativePath: string) => string
  /** 点击媒体：用于放大预览 */
  onMediaClick?: (relativePath: string, kind: 'image' | 'video') => void
  /** 右键媒体：用于弹出上下文菜单 */
  onMediaContextMenu?: (relativePath: string, kind: 'image' | 'video', event: React.MouseEvent) => void
}

const VIDEO_EXT = /\.(mp4|m4v|mov|webm|ogv|mkv)$/i

/** 极简 Markdown 渲染：标题 / 列表 / 代码 / 引用 / 分割线 / 链接 / 强调 / 双链 / 图片 / 视频 */
export function renderMarkdown(source: string, options: RenderOptions = {}): React.ReactNode[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const blocks: React.ReactNode[] = []
  let i = 0
  let key = 0

  const pushParagraph = (buffer: string[]) => {
    if (buffer.length === 0) return
    blocks.push(<p key={`p${key++}`}>{inline(buffer.join(' '), 0, options)}</p>)
    buffer.length = 0
  }

  const paragraph: string[] = []

  while (i < lines.length) {
    const line = lines[i]

    // 代码块
    const fence = line.match(/^```(\w*)\s*$/)
    if (fence) {
      pushParagraph(paragraph)
      const lang = fence[1]
      const code: string[] = []
      i += 1
      while (i < lines.length && !/^```\s*$/.test(lines[i])) { code.push(lines[i]); i += 1 }
      i += 1
      blocks.push(
        <pre key={`c${key++}`} className="md-code">
          {lang && <span className="md-code-lang">{lang}</span>}
          <code>{code.join('\n')}</code>
        </pre>,
      )
      continue
    }

    // 空行
    if (!line.trim()) { pushParagraph(paragraph); i += 1; continue }

    // 分割线
    if (/^(---|\*\*\*|___)\s*$/.test(line)) {
      pushParagraph(paragraph)
      blocks.push(<hr key={`h${key++}`} className="md-hr" />)
      i += 1
      continue
    }

    // 标题
    const heading = line.match(/^(#{1,6})\s+(.*)$/)
    if (heading) {
      pushParagraph(paragraph)
      const level = heading[1].length
      blocks.push(
        React.createElement(`h${level}`, { key: `t${key++}`, className: `md-h md-h${level}` }, inline(heading[2], 0, options)),
      )
      i += 1
      continue
    }

    // 引用
    if (/^>\s?/.test(line)) {
      pushParagraph(paragraph)
      const quote: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i])) { quote.push(lines[i].replace(/^>\s?/, '')); i += 1 }
      blocks.push(<blockquote key={`q${key++}`} className="md-quote">{inline(quote.join(' '), 0, options)}</blockquote>)
      continue
    }

    // 有序 / 无序列表
    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      pushParagraph(paragraph)
      const ordered = /^\s*\d+\./.test(line)
      const items: string[] = []
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*+]|\d+\.)\s+/, ''))
        i += 1
      }
      blocks.push(
        React.createElement(
          ordered ? 'ol' : 'ul',
          { key: `l${key++}`, className: 'md-list' },
          items.map((item, index) => <li key={index}>{inline(item, 0, options)}</li>),
        ),
      )
      continue
    }

    // 表格分隔行忽略（简单降级为文本）
    paragraph.push(line)
    i += 1
  }
  pushParagraph(paragraph)
  return blocks
}

/** 行内标记：粗体 / 斜体 / 行内代码 / 删除线 / 链接 / [[双链]] */
function inline(text: string, depth = 0, options: RenderOptions = {}): React.ReactNode[] {
  if (depth > 4) return [text]
  const nodes: React.ReactNode[] = []
  const pattern = /(!\[[^\]]*\]\([^)]+\)|\*\*[^*]+\*\*|`[^`]+`|\[\[[^\]]+\]\]|\[[^\]]+\]\([^)]+\)|~~[^~]+~~|\*[^*]+\*)/g
  let last = 0
  let match: RegExpExecArray | null
  let key = 0

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index))
    const token = match[0]

    if (token.startsWith('![')) {
      const media = token.match(/^!\[([^\]]*)\]\(([^)]+)\)$/)
      if (media) {
        const alt = media[1]
        const raw = media[2].trim()
        const url = /^(https?:|data:)/i.test(raw) ? raw : (options.resolveMedia?.(raw) ?? raw)
        if (VIDEO_EXT.test(raw)) {
          nodes.push(
            <span
              key={`v${key++}`}
              className="md-media md-media-video"
              onClick={() => options.onMediaClick?.(raw, 'video')}
              onContextMenu={(event) => options.onMediaContextMenu?.(raw, 'video', event)}
            >
              <video src={url} controls preload="metadata" className="md-video" onClick={(event) => event.stopPropagation()} />
              {alt && <span className="md-media-caption">{alt}</span>}
            </span>,
          )
        } else {
          nodes.push(
            <span
              key={`m${key++}`}
              className="md-media md-media-image"
              title="点击放大"
              onClick={() => options.onMediaClick?.(raw, 'image')}
              onContextMenu={(event) => options.onMediaContextMenu?.(raw, 'image', event)}
            >
              <BrokenImage alt={alt} src={url} />
              {alt && <span className="md-media-caption">{alt}</span>}
            </span>,
          )
        }
      } else nodes.push(token)
    } else if (token.startsWith('**')) nodes.push(<strong key={`b${key++}`}>{token.slice(2, -2)}</strong>)
    else if (token.startsWith('`')) nodes.push(<code key={`i${key++}`} className="md-inline-code">{token.slice(1, -1)}</code>)
    else if (token.startsWith('[[')) nodes.push(<span key={`w${key++}`} className="md-wikilink">{token.slice(2, -2)}</span>)
    else if (token.startsWith('~~')) nodes.push(<del key={`d${key++}`}>{token.slice(2, -2)}</del>)
    else if (token.startsWith('[')) {
      const link = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/)
      if (link) {
        const external = /^(https?:|mailto:)/i.test(link[2])
        nodes.push(
          <a
            key={`a${key++}`}
            href={external ? link[2] : undefined}
            className="md-link"
            onClick={external ? (event) => { event.preventDefault(); window.open(link[2], '_blank') } : undefined}
          >{link[1]}</a>,
        )
      } else nodes.push(token)
    } else nodes.push(<em key={`e${key++}`}>{token.slice(1, -1)}</em>)

    last = match.index + token.length
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

/** 图片占位：加载失败时显示图标与文件名，图标垂直居中、左右留白 */
function BrokenImage({ src, alt }: { src: string; alt: string }) {
  const [broken, setBroken] = useState(false)

  useEffect(() => { setBroken(false) }, [src])

  if (broken) {
    return (
      <span className="md-image-broken">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <circle cx="9" cy="10" r="1.6" />
          <path d="m5 19 5.5-5.5a1.4 1.4 0 0 1 2 0L17 18" />
          <path d="M15.5 9.5h.01" />
          <path d="m3 3 18 18" />
        </svg>
        <span className="md-image-broken-name">{alt || '图片'}</span>
      </span>
    )
  }
  return <img src={src} alt={alt} className="md-image" loading="lazy" onError={() => setBroken(true)} />
}
