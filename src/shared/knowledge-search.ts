export interface KnowledgeSearchHit {
  projectId: string
  path: string
  title: string
  headingId: string | null
  headingPath: string[]
  lineRange: [number, number]
  matchLine: number
  snippet: string
  revision: string
  score: number
}

export interface KnowledgeSearchResult {
  query: string
  count: number
  hits: KnowledgeSearchHit[]
  mode: 'fts5' | 'scan'
}

export interface KnowledgeIndexStatus {
  mode: KnowledgeSearchResult['mode']
  docs: number
  chunks: number
  lastIndexedAt: string | null
}
