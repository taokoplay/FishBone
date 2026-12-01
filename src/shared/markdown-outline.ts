/** Markdown 标题导航：解析 ATX 标题并生成稳定、可重复的锚点 id */

export interface MarkdownHeading {
  id: string
  level: number
  text: string
}

/** 去掉标题里的行内 Markdown，只保留可读文本（双链保留别名/目标） */
function plainHeadingText(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_match, target: string, alias?: string) => alias || target)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 标题 → 锚点：保留中英文、数字与连字符，空格转 `-`；避免以数字开头 */
function slugify(text: string): string {
  const normalized = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}\s_-]/gu, '')
    .trim()
    .replace(/[\s_]+/g, '-')
  return `h-${normalized || 'section'}`
}

/**
 * 按文档顺序提取标题。代码块内的 `#` 不算标题；
 * 同名标题依次追加 `-2`、`-3`，保证每个标题有唯一 id。
 */
export function collectMarkdownHeadings(source: string): MarkdownHeading[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const headings: MarkdownHeading[] = []
  const used = new Set<string>()
  let inCode = false

  for (const line of lines) {
    if (inCode) {
      if (/^```\s*$/.test(line)) inCode = false
      continue
    }
    if (/^```(\w*)\s*$/.test(line)) {
      inCode = true
      continue
    }
    const match = /^(#{1,6})\s+(.*)$/.exec(line)
    if (!match) continue

    const text = plainHeadingText(match[2]).replace(/\s+#+\s*$/, '').trim() || '未命名标题'
    const base = slugify(text)
    let id = base
    let suffix = 2
    while (used.has(id)) {
      id = `${base}-${suffix}`
      suffix += 1
    }
    used.add(id)
    headings.push({ id, level: match[1].length, text })
  }

  return headings
}
