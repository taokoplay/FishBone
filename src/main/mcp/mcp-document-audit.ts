/**
 * 知识库文档自检（只读）：元信息、结构、重复与断链。
 * 纯函数模块：零 Electron 依赖，可用 dist 直接跑断言脚本。
 */

export type IssueLevel = 'error' | 'warning' | 'info'

export interface DocumentIssue {
  code: string
  level: IssueLevel
  message: string
  hint: string
}

export interface AuditDocumentInput {
  path: string
  title: string
  content: string
}

export interface AuditedDocument {
  path: string
  title: string
  issues: DocumentIssue[]
}

export interface DuplicateGroup {
  reason: 'same_title' | 'same_opening'
  paths: string[]
}

export interface BrokenLink {
  from: string
  target: string
}

export interface AuditOptions {
  /** 「最后核验」超过多少天算过期 */
  staleDays: number
  /** 观察基准日，便于测试固定时间 */
  today: Date
}

const META_WINDOW_LINES = 15
const EMPTY_THRESHOLD = 80
const LONG_DOC_LINES = 500
const CODE_BLOCK_LINES = 60
const OPENING_CHARS = 200

const STRUCTURED_HINT = /(数据库|表结构|字段|接口|API|错误码|请求参数|响应字段)/i

/** 去掉 Markdown 装饰与空白，用于开头重合比较 */
function normalizeOpening(content: string): string {
  return content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`>\[\]|#-]/g, '')
    .replace(/\s+/g, '')
    .slice(0, OPENING_CHARS)
}

/** 代码块内行数合计，用于提示「代码贴太多」 */
function fencedBlockLines(content: string): number {
  let total = 0
  let inside = false
  for (const line of content.split('\n')) {
    if (/^\s*```/.test(line)) {
      inside = !inside
      continue
    }
    if (inside) total += 1
  }
  return total
}

/**
 * 检查单篇文档。
 * @param doc 路径、标题与正文
 * @param options 过期阈值与基准日
 * @returns 问题列表，按 error → warning → info 顺序
 */
export function auditDocument(doc: AuditDocumentInput, options: AuditOptions): DocumentIssue[] {
  const issues: DocumentIssue[] = []
  const push = (code: string, level: IssueLevel, message: string, hint: string) => {
    issues.push({ code, level, message, hint })
  }
  const content = doc.content ?? ''
  const lines = content.split('\n')
  const head = lines.slice(0, META_WINDOW_LINES).join('\n')
  const compact = content.replace(/\s+/g, '')

  if (compact.length < EMPTY_THRESHOLD) {
    push('empty', 'error', '文档几乎是空的', '补正文，或删除这篇空壳')
  }
  if (!/适用范围/.test(head)) {
    push('missing_scope', 'warning', '开头缺「适用范围」', '第一段写明这份文档解决什么问题、哪些场景适用')
  }
  if (!/适用版本/.test(head)) {
    push('missing_version', 'warning', '开头缺「适用版本」', '元信息行写「适用版本 vX.Y.Z · 最后核验 YYYY-MM-DD」')
  }
  if (!/最后核验/.test(head)) {
    push('missing_verified', 'warning', '开头缺「最后核验」日期', '补一行最后核验日期，便于判断是否过期')
  } else {
    const matched = /最后核验[^\n]*?(\d{4}-\d{2}-\d{2})/.exec(head)
    if (!matched) {
      push('invalid_verified', 'warning', '「最后核验」不是 YYYY-MM-DD 格式', '改成 2026-12-02 这种 ISO 日期')
    } else {
      const verified = new Date(`${matched[1]}T00:00:00Z`)
      const days = Math.floor((options.today.getTime() - verified.getTime()) / 86_400_000)
      if (Number.isFinite(days) && days > options.staleDays) {
        push('stale', 'warning', `最后核验距今 ${days} 天，超过 ${options.staleDays} 天`, '复核后更新日期，或把过时结论移入「## 历史」')
      }
    }
  }
  if (STRUCTURED_HINT.test(content) && !/^\s*\|.*\|\s*$/m.test(content)) {
    push('missing_table', 'warning', '正文像结构化文档，但没有任何表格', '字段、参数、错误码一律用表格')
  }
  if (!/^##\s+/m.test(content)) {
    push('shallow_structure', 'info', '没有二级标题', '按结论分节，至少用「## 」拆出 2–4 节')
  }
  if (lines.length > LONG_DOC_LINES) {
    push('too_long', 'info', `正文 ${lines.length} 行，超过 ${LONG_DOC_LINES} 行`, '拆成子文档，主文档留索引与链接')
  }
  const codeLines = fencedBlockLines(content)
  if (codeLines > CODE_BLOCK_LINES) {
    push('code_flood', 'info', `代码块合计 ${codeLines} 行`, '只留关键片段（≤20 行），完整内容放附件')
  }
  const rank: Record<IssueLevel, number> = { error: 0, warning: 1, info: 2 }
  return issues.sort((a, b) => rank[a.level] - rank[b.level])
}

/**
 * 找重复：同名不同路径、开头正文完全一致。
 * @param docs 已读取正文的文档
 * @returns 重复分组
 */
export function findDuplicates(docs: readonly AuditDocumentInput[]): DuplicateGroup[] {
  const groups: DuplicateGroup[] = []
  const byTitle = new Map<string, string[]>()
  const byOpening = new Map<string, string[]>()
  for (const doc of docs) {
    const title = doc.title.trim().toLowerCase()
    if (title) byTitle.set(title, [...(byTitle.get(title) ?? []), doc.path])
    const opening = normalizeOpening(doc.content ?? '')
    // 太空的开头没有比较意义，空壳文档已由 empty 规则报告
    if (opening.length >= 40) byOpening.set(opening, [...(byOpening.get(opening) ?? []), doc.path])
  }
  for (const paths of byTitle.values()) {
    if (paths.length > 1) groups.push({ reason: 'same_title', paths: [...paths].sort() })
  }
  for (const paths of byOpening.values()) {
    if (paths.length > 1) groups.push({ reason: 'same_opening', paths: [...paths].sort() })
  }
  return groups
}

/** 解析 [[目标]] / [[目标|别名]] / [[目标#标题]] 里的目标名 */
function linkTargets(content: string): string[] {
  const targets: string[] = []
  const pattern = /\[\[([^\]]+)\]\]/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(content)) !== null) {
    const target = match[1].split('|')[0].split('#')[0].trim()
    if (target) targets.push(target)
  }
  return targets
}

/**
 * 找 wiki 断链。
 * @param docs 同一知识库内已读取正文的文档
 * @returns 指向不存在文档的链接
 */
export function findBrokenLinks(docs: readonly AuditDocumentInput[]): BrokenLink[] {
  const known = new Set<string>()
  for (const doc of docs) {
    known.add(doc.title.trim().toLowerCase())
    known.add(doc.path.replace(/\.md$/i, '').toLowerCase())
    const base = doc.path.split('/').pop() ?? ''
    known.add(base.replace(/\.md$/i, '').toLowerCase())
  }
  const broken: BrokenLink[] = []
  const seen = new Set<string>()
  for (const doc of docs) {
    for (const target of linkTargets(doc.content ?? '')) {
      if (/:\/\//.test(target)) continue
      const key = target.replace(/\.md$/i, '').toLowerCase()
      if (known.has(key) || known.has(key.split('/').pop() ?? key)) continue
      const id = `${doc.path}->${target}`
      if (seen.has(id)) continue
      seen.add(id)
      broken.push({ from: doc.path, target })
    }
  }
  return broken.sort((a, b) => a.from.localeCompare(b.from) || a.target.localeCompare(b.target))
}

/**
 * 汇总自检结果：逐篇问题 + 重复 + 断链，并给出等级计数。
 * @param docs 已读取正文的文档
 * @param options 过期阈值与基准日
 */
export function auditDocuments(docs: readonly AuditDocumentInput[], options: AuditOptions) {
  const documents: AuditedDocument[] = []
  const counts = { error: 0, warning: 0, info: 0 }
  for (const doc of docs) {
    const issues = auditDocument(doc, options)
    if (issues.length === 0) continue
    documents.push({ path: doc.path, title: doc.title, issues })
    for (const issue of issues) counts[issue.level] += 1
  }
  return {
    scanned: docs.length,
    counts,
    documents,
    duplicates: findDuplicates(docs),
    brokenLinks: findBrokenLinks(docs),
  }
}
