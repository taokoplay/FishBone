import type { KnowledgeSearchHit } from '../../shared/knowledge-search'
import { indexTokens, matchSnippet } from './lexical'
import type { IndexRow } from './index-store'

/** Use the same labels and line evidence for FTS results and the scan fallback. */
export function rankRows(projectId: string, query: string, terms: string[], rows: IndexRow[], limit: number): KnowledgeSearchHit[] {
  const needle = query.normalize('NFC').toLowerCase()
  const natural = terms.length > 3 && /[？?]|怎么|如何|什么|能否|是否|哪里|为什么/.test(query)
  const hits: KnowledgeSearchHit[] = []
  for (const row of rows) {
    const headingPath: string[] = JSON.parse(row.heading)
    const evidence = matchSnippet(row.body, row.first, terms, query)
    const line = evidence.snippet.normalize('NFC').toLowerCase()
    const title = `${row.title} ${headingPath.join(' ')}`.normalize('NFC').toLowerCase()
    const covered = terms.filter((term) => line.includes(term)).length / terms.length
    const headingMatch = terms.filter((term) => title.includes(term)).length / terms.length
    let score = Math.log1p(Math.max(0, -row.weight)) + covered + headingMatch
    if (title.includes(needle)) score += 1
    if (natural && /^#{1,6}(?:\s|$)/.test(line.trimStart())) score *= 0.55
    // A literal question in an example request is weak evidence for a prose answer.
    if (natural && /["'](?:query|question)["']\s*:/i.test(line)) score *= 0.35
    if (natural && /开放问题|待讨论|待确认问题/.test(headingPath.at(-1) ?? '')) score *= 0.65
    hits.push({ projectId, path: row.path, title: row.title, headingId: row.anchor, headingPath,
      lineRange: [row.first, row.last], matchLine: evidence.matchLine, snippet: evidence.snippet, revision: row.revision, score })
  }
  hits.sort((a,b) => b.score - a.score || a.path.localeCompare(b.path) || a.lineRange[0] - b.lineRange[0])
  const perFile = new Map<string, number>()
  const selected: KnowledgeSearchHit[] = []
  for (const hit of hits) {
    const n = perFile.get(hit.path) ?? 0
    if (n >= 2) continue
    perFile.set(hit.path, n + 1)
    selected.push(hit)
    if (selected.length === limit) break
  }
  return selected
}

export function scanWeight(title: string, section: string, body: string, terms: string[]): number {
  const groups = [new Set(indexTokens(title)), new Set(indexTokens(section)), new Set(indexTokens(body))]
  let weight = 0
  for (const term of terms) weight += (groups[0].has(term) ? 3 : 0) + (groups[1].has(term) ? 2 : 0) + (groups[2].has(term) ? 1 : 0)
  return weight
}
