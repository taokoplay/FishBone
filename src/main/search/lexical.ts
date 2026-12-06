import { markdownBlocks, markdownLines, type MarkdownHeading } from '../../shared/markdown-outline'

export interface SearchSection {
  headingPath: string[]
  headingId: string | null
  /** Inclusive, 1-based source lines. */
  lineStart: number
  lineEnd: number
  text: string
}

const SECTION_CHARS = 2000
const SECTION_LINES = 64
const QUERY_TERMS = 16
const SNIPPET_CHARS = 160

function charBoundary(text: string, index: number): number {
  const code = text.charCodeAt(index)
  const previous = text.charCodeAt(index - 1)
  return code >= 0xdc00 && code <= 0xdfff && previous >= 0xd800 && previous <= 0xdbff ? index - 1 : index
}

/** Soft limits apply to prose. Each table or fenced block stays in one section. */
export function splitMarkdown(content: string): SearchSection[] {
  if (!content.trim()) return []
  const lines = markdownLines(content)
  const offsets: number[] = []
  let offset = 0
  for (const line of lines) {
    offsets.push(offset)
    offset += line.length
    offset += content.startsWith('\r\n', offset) ? 2 : 1
  }

  const sections: SearchSection[] = []
  const path: MarkdownHeading[] = []
  let first = -1
  let last = -1
  function emit(start: number, end: number, text: string): void {
    sections.push({
      headingPath: path.map(h => h.text),
      headingId: path.at(-1)?.id ?? null,
      lineStart: start + 1,
      lineEnd: end + 1,
      text,
    })
  }
  function flush(): void {
    if (first < 0) return
    emit(first, last, content.slice(offsets[first], offsets[last] + lines[last].length))
    first = -1
  }

  for (const block of markdownBlocks(lines)) {
    if (block.kind === 'frontmatter') continue
    if (block.kind === 'heading') {
      flush()
      while (path.length && path[path.length - 1].level >= block.heading.level) path.pop()
      path.push(block.heading)
    }
    const start = block.start
    const end = block.end - 1
    const line = lines[start]
    if (block.kind === 'line' && line.length > SECTION_CHARS) {
      flush()
      // A single physical line can span several chunks, all with the same source line number.
      for (let from = 0; from < line.length;) {
        let to = charBoundary(line, Math.min(line.length, from + SECTION_CHARS))
        if (to < line.length) {
          for (let i = to; i > to - 120; i--) {
            if (/[\s。！？；，.!?;,]/u.test(line[i - 1])) { to = i; break }
          }
        }
        emit(start, start, line.slice(from, to))
        from = to
      }
      continue
    }
    if (first >= 0 && (end - first + 1 > SECTION_LINES ||
        offsets[end] + lines[end].length - offsets[first] > SECTION_CHARS)) flush()
    if (first < 0) first = start
    last = end
  }
  flush()
  return sections.some(section => section.text.trim()) ? sections : []
}

const fold = (value: string): string => value.normalize('NFC').toLowerCase().normalize('NFC')
const HAN = /^\p{Script=Han}/u
// A change between Han and Latin starts a new run, even without whitespace.
const RUNS = /\p{Script=Han}+|[\p{Script=Latin}\p{N}_][\p{Script=Latin}\p{M}\p{N}_]*(?:[.\-][\p{Script=Latin}\p{N}_][\p{Script=Latin}\p{M}\p{N}_]*)*/gu

type VisitToken = (term: string, offset: number) => void

function identifierParts(raw: string, visit: VisitToken): void {
  if (!/[\p{L}\p{N}]/u.test(raw)) return
  const whole = fold(raw)
  visit(whole, 0)
  if (/^(?:[a-z]+|[A-Z]+|[0-9]+)$/.test(raw)) return
  const seen = new Set([whole])
  function part(value: string, at: number): void {
    const term = fold(value)
    if (!seen.has(term)) { seen.add(term); visit(term, at) }
  }
  for (const version of raw.matchAll(/\p{N}+(?:\.\p{N}+)*/gu)) {
    if (version[0].includes('.')) part(version[0], version.index)
  }
  for (const field of raw.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    part(field[0], field.index)
    // Attach combining marks to their base when splitting camelCase and acronym runs.
    const camelWords = /(?:\p{Lu}\p{M}*)+(?=\p{Lu}\p{M}*\p{Ll})|(?:\p{Lu}\p{M}*)?(?:\p{Ll}\p{M}*)+|(?:\p{Lu}\p{M}*)+|\p{N}+/gu
    for (const word of field[0].matchAll(camelWords)) {
      part(word[0], field.index + word.index)
    }
  }
}

function visitTokens(text: string, visit: VisitToken): void {
  for (const run of text.matchAll(RUNS)) {
    if (!HAN.test(run[0])) {
      identifierParts(run[0], (term, at) => visit(term, run.index + at))
      continue
    }
    let previous = ''
    let at = run.index
    for (const char of run[0]) {
      if (previous) visit(fold(previous + char), at - previous.length)
      visit(fold(char), at)
      previous = char
      at += char.length
    }
  }
}

export function indexTokens(text: string): string[] {
  const tokens: string[] = []
  visitTokens(text, term => tokens.push(term))
  return tokens
}

const words = new Intl.Segmenter('zh', { granularity: 'word' })
const stopWords = new Set(`a an the and or of for from to by as on at in with about into is are was were be been being
  i me my we our you your it its this that these those can could would should will do does did have has had
  how what when where who whom which why please tell show find there any some also may much many am s t re ve ll d m
  的 了 着 过 是 有 在 于 与 和 或 及 而 又 也 都 就 把 被 给 对 从 到 为 呢 吗 吧 啊 么 我 我们 你 你们 它 他们
  这 那 这个 那个 这些 那些 一 个 什么 为何 为什么 怎么 怎样 如何 哪 哪儿 哪个 哪些 哪里 谁 是否 有没有 能不能 能 可以
  请 请问 告诉 想 知道 一下 关于 有关 相关 以及 还是 需要 应该`.split(/\s+/))

export function queryTokens(query: string): string[] {
  const input = query.trim().slice(0, 4096)
  if (/^(?:\p{Script=Han}|\p{Script=Latin}|\p{N})$/u.test(input)) return [fold(input)]
  const ranks = new Map<string, number>()
  function offer(term: string, rank: number): void {
    if (term.length <= 80 && !stopWords.has(term) && rank > (ranks.get(term) ?? 0)) ranks.set(term, rank)
  }
  for (const run of input.matchAll(RUNS)) {
    const raw = run[0]
    const whole = fold(raw)
    if (stopWords.has(whole)) continue
    if (!HAN.test(raw)) {
      identifierParts(raw, term => {
        if (term === whole) offer(term, /[_\d.\-]/u.test(raw) ? 4 : 3)
        else if (term.length > 1 && !/^\p{N}+$/u.test(term)) offer(term, 2)
      })
      continue
    }
    const runChars = [...whole]
    if (runChars.length <= 2) {
      if (runChars.some(c => stopWords.has(c)) && [...words.segment(whole)].length === 2) {
        for (const char of runChars) offer(char, 3)
      } else {
        offer(whole, 3)
      }
      continue
    }
    let previousSingle = ''
    for (const { segment } of words.segment(whole)) {
      if (stopWords.has(segment)) { previousSingle = ''; continue }
      const chars = [...segment]
      if (chars.length === 1) {
        if (previousSingle) offer(previousSingle + segment, 3)
        offer(segment, 1)
        previousSingle = segment
      } else {
        previousSingle = ''
        for (let i = 1; i < chars.length; i++) offer(chars[i - 1] + chars[i], 3)
      }
    }
  }
  return [...ranks].sort((a, b) => b[1] - a[1]).slice(0, QUERY_TERMS).map(([term]) => term)
}

const exampleLabel = /^[\s#>*|+\-]*(?:示例|样例|例如|比如|举例|(?:for\s+)?examples?\b|samples?\b|e\.g\.)/iu
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function sourceOffset(line: string, foldedOffset: number): number {
  if (line === fold(line)) return foldedOffset
  let offset = 0
  for (const { index, segment } of graphemes.segment(line)) {
    offset += fold(segment).length
    if (offset > foldedOffset) return index
  }
  return line.length
}

/** Choose a line using the same token boundaries as the index, then slice its original spelling. */
export function matchSnippet(text: string, lineStart: number, terms: readonly string[], query: string): { snippet: string; matchLine: number } {
  const lines = markdownLines(text)
  const wanted = new Set((terms.length ? terms.map(fold) : queryTokens(query)).filter(Boolean))
  const phrase = fold(query.trim())
  const identifierQuery = /^[\p{Script=Latin}\p{M}\p{N}_]+(?:[.\-][\p{Script=Latin}\p{M}\p{N}_]+)*$/u.test(phrase)
  if (identifierQuery) wanted.add(phrase)
  const literalTerms = [...wanted].filter(term => !indexTokens(term).includes(term))
  const wantsExample = /示例|样例|举例|\b(?:examples?|samples?)\b/iu.test(query)
  let exampleLevel = 0
  let bestLine = 0
  let bestFocus = 0
  let bestFolded = false
  let bestScore = -Infinity
  let bestMatched = false

  for (const block of markdownBlocks(lines)) {
    if (block.kind === 'heading') {
      if (block.heading.level <= exampleLevel) exampleLevel = 0
      if (!exampleLevel && exampleLabel.test(block.heading.text)) exampleLevel = block.heading.level
    }
    for (let i = block.start; i < block.end; i++) {
      const line = lines[i]
      if (!line.trim()) continue
      const seen = new Set<string>()
      let score = 0
      let focus = 0
      let longest = 0
      let folded = false
      let identifierAt = -1
      function hit(term: string, at: number, fromFolded = false): void {
        if (!wanted.has(term) || seen.has(term)) return
        seen.add(term)
        if (identifierQuery && term === phrase && !fromFolded) identifierAt = at
        score += 2 + Math.min(term.length, 8)
        if (term.length > longest) {
          longest = term.length
          focus = at
          folded = fromFolded
        }
      }
      if (wanted.size) visitTokens(line, hit)
      const normalized = fold(line)
      for (const term of literalTerms) {
        const at = normalized.indexOf(term)
        if (at >= 0) hit(term, at, true)
      }
      const phraseAt = identifierQuery ? identifierAt : phrase ? normalized.indexOf(phrase) : -1
      const exact = phraseAt >= 0
      if (exact) {
        score += 2
        focus = phraseAt
        folded = !identifierQuery
      }
      const matched = seen.size > 0 || exact
      if (block.kind === 'heading') score -= 4
      if (block.kind === 'fence' || block.kind === 'frontmatter') score -= 5
      if (!wantsExample && (exampleLevel || exampleLabel.test(line))) score -= 6
      if (/^[\s`~#|:.=*_\-]+$/u.test(line)) score -= 8
      if ((matched && !bestMatched) || (matched === bestMatched && score > bestScore)) {
        bestLine = i
        bestFocus = focus
        bestFolded = folded
        bestScore = score
        bestMatched = matched
      }
    }
  }
  const line = lines[bestLine]
  const end = line.trimEnd().length
  const focus = bestFolded ? sourceOffset(line, bestFocus) : bestFocus
  const start = charBoundary(line, Math.max(0, line.search(/\S/u), Math.min(focus - 40, end - SNIPPET_CHARS)))
  const snippet = line.slice(start, charBoundary(line, Math.min(end, start + SNIPPET_CHARS))).trim()
  return { snippet, matchLine: Math.max(1, lineStart) + bestLine }
}
