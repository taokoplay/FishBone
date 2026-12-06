/** Markdown 标题导航：解析 ATX 标题并生成稳定、可重复的锚点 id */

export interface MarkdownHeading {
  id: string
  level: number
  text: string
}

export interface MarkdownHeadingWithLine extends MarkdownHeading {
  /** 1-based physical line in the original document. */
  line: number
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

export function markdownLines(source: string): string[] {
  return source.split(/\r\n?|\n/)
}

type MarkdownBlock = (
  | { kind: 'heading'; heading: MarkdownHeading }
  | { kind: 'frontmatter' | 'fence' | 'table' | 'line' }
) & { start: number; end: number }

function frontmatterEnd(lines: readonly string[]): number {
  if (!/^\uFEFF?---[ \t]*$/.test(lines[0] ?? '')) return 0
  for (let i = 1; i < lines.length; i++) {
    if (/^(?:---|\.\.\.)[ \t]*$/.test(lines[i])) return i + 1
  }
  return 0
}

function openingFence(line: string): string | undefined {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
  if (!match || (match[1][0] === '`' && match[2].includes('`'))) return undefined
  return match[1]
}

function closesFence(line: string, opening: string): boolean {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
  return !!match && match[1][0] === opening[0] && match[1].length >= opening.length
}

const tablePipe = /(?<!\\)\|/
function tableCells(row: string): string[] {
  return row.trim().replace(/^\||(?<!\\)\|$/g, '').split(tablePipe)
}

function startsTable(header: string, separator: string | undefined): boolean {
  if (!separator || !tablePipe.test(header) || !tablePipe.test(separator)) return false
  const cells = tableCells(separator)
  return cells.every(cell => /^:?-+:?$/.test(cell.trim())) && cells.length === tableCells(header).length
}

/** Original line ranges [start, end). Fences and pipe tables are indivisible blocks. */
export function* markdownBlocks(lines: readonly string[]): Generator<MarkdownBlock> {
  const used = new Set<string>()
  const nextSuffix = new Map<string, number>()
  let i = frontmatterEnd(lines)
  if (i) yield { kind: 'frontmatter', start: 0, end: i }
  while (i < lines.length) {
    const start = i++
    const line = start === 0 ? lines[start].replace(/^\uFEFF/, '') : lines[start]
    const fence = openingFence(line)
    if (fence) {
      while (i < lines.length && !closesFence(lines[i], fence)) i++
      if (i < lines.length) i++
      yield { kind: 'fence', start, end: i }
      continue
    }

    const match = /^ {0,3}(#{1,6})(?:\s+(.*)|$)/.exec(line)
    if (match) {
      const text = plainHeadingText(match[2] ?? '').replace(/\s+#+\s*$/, '').trim() || '未命名标题'
      const base = slugify(text)
      let id = base
      let suffix = nextSuffix.get(base) ?? 2
      while (used.has(id)) id = `${base}-${suffix++}`
      nextSuffix.set(base, suffix)
      used.add(id)
      yield { kind: 'heading', start, end: i, heading: { id, level: match[1].length, text } }
      continue
    }
    if (startsTable(line, lines[i])) {
      i++ // separator
      while (i < lines.length && tablePipe.test(lines[i])) i++
      yield { kind: 'table', start, end: i }
      continue
    }
    yield { kind: 'line', start, end: i }
  }
}

export function collectMarkdownHeadingsWithLines(source: string): MarkdownHeadingWithLine[] {
  const headings: MarkdownHeadingWithLine[] = []
  for (const block of markdownBlocks(markdownLines(source))) {
    if (block.kind === 'heading') headings.push({ ...block.heading, line: block.start + 1 })
  }
  return headings
}

/** 保留原导航 API 的字段及重复标题编号。 */
export function collectMarkdownHeadings(source: string): MarkdownHeading[] {
  return collectMarkdownHeadingsWithLines(source).map(({ id, level, text }) => ({ id, level, text }))
}
