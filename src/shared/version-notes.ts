/**
 * 版本内容介绍（notes）的展示工具：给列表生成一行摘要。
 *
 * 背景：历史数据里 notes 常是 Obsidian 原文（标题区块、Markdown 表格、HTML、双链）。
 * 列表只有一行位置，直接截断会把「## 主 App 工程记录」「| Build | 提交日期 |」当成正文，
 * 所以这里先去掉结构，再取第一段有效正文；只有全文没有正文时才退回首个标题。
 */

/** 内容里常见的三段式小节名（generateVersionChangelog 生成的结构） */
const SECTION_LABELS = new Set(['新增', '优化', '修复', '更新', '说明', '新增内容', '优化内容', '修复内容'])

/** 去掉 Markdown / Obsidian 结构，只留可读文本（保留段落换行） */
export function stripNotesFormatting(source: string): string {
  let text = source.replace(/\r\n/g, '\n')
  /* Obsidian frontmatter */
  text = text.replace(/^---\n[\s\S]*?\n---\n?/, '')
  /* 代码块整块丢弃：工程日志/JSON 不该出现在一行摘要里 */
  text = text.replace(/```[\s\S]*?```/g, '')
  /* HTML 标签（含 <img src=...>） */
  text = text.replace(/<[^>]*>/g, ' ')
  /* 独占一行的图片不算摘要内容，先整行丢掉 */
  text = text
    .split('\n')
    .filter((line) => !/^\s*!\[[^\]]*\]\([^)]*\)\s*$/.test(line))
    .join('\n')
  /* 行内图片 → alt 文字 */
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  /* 普通链接 / 双链 → 文字 */
  text = text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_match, target: string, alias?: string) => (alias || target).trim())
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  return text
}

/** 一行摘要：优先首段正文；没有正文时用首个标题；命中三段式标签时拼上第一条 */
export function summarizeVersionNotes(source: string | null | undefined, limit = 88): string {
  if (!source) return ''
  const text = stripNotesFormatting(source)
  let heading = ''
  const lines: string[] = []

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    /* 表格行与分隔线：去掉 */
    if (/^\|/.test(line) || /^\|?[\s:-]*-{2,}[\s:|-]*$/.test(line)) continue
    const headingMatch = line.match(/^(#{1,6})\s+(.*)$/)
    if (headingMatch) {
      if (!heading) heading = cleanInline(headingMatch[2])
      continue
    }
    const cleaned = cleanInline(line)
    if (cleaned) lines.push(cleaned)
  }

  if (lines.length === 0) return truncate(heading, limit)
  const first = lines[0]
  const summary = SECTION_LABELS.has(first) && lines[1] ? `${first}：${lines[1]}` : first
  return truncate(summary, limit)
}

function cleanInline(line: string): string {
  return line
    .replace(/^>\s?/, '')
    .replace(/^[-*+]\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/[`*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function truncate(text: string, limit: number): string {
  if (!text) return ''
  if (text.length <= limit) return text
  return `${text.slice(0, Math.max(1, limit - 1)).trimEnd()}…`
}
