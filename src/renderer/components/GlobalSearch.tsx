import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { Bug, Project, ReleaseVersionWithBuilds, Requirement, VaultDocEntry } from '../../shared/models'
import { VERSION_STATUS_LABELS } from '../../shared/models'
import { REQUIREMENT_STATUS, BUG_STATUS } from './tasks/TaskEditor'

type Scope = 'all' | 'knowledge' | 'requirements' | 'bugs' | 'versions'

interface ResultItem {
  id: string
  scope: Exclude<Scope, 'all'>
  title: string
  meta: string
  icon: React.ReactNode
}

interface Props {
  open: boolean
  project: Project | null
  onClose: () => void
  /** 打开某个结果：知识库文档 / 任务清单 tab / 版本 */
  onOpen: (target: { scope: Exclude<Scope, 'all'>; id: string }) => void
}

const SCOPE_LABELS: Array<{ id: Scope; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'knowledge', label: '知识库' },
  { id: 'requirements', label: '需求' },
  { id: 'bugs', label: 'BUG' },
  { id: 'versions', label: '版本迭代' },
]

const docIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" />
  </svg>
)
const taskIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 7h16M4 12h16M4 17h10" />
  </svg>
)
const bugIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="13" r="5" /><path d="M12 8V5M6 10 3.5 8.5M18 10l2.5-1.5M6 16l-2.5 1.5M18 16l2.5 1.5" />
  </svg>
)
const versionIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9l11 11-5 5z" /><circle cx="7.5" cy="7.5" r="1.2" />
  </svg>
)

export function GlobalSearch({ open, project, onClose, onOpen }: Props) {
  const api = window.desktopApi
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<Scope>('all')
  const [docs, setDocs] = useState<VaultDocEntry[]>([])
  const [reqs, setReqs] = useState<Requirement[]>([])
  const [bugs, setBugs] = useState<Bug[]>([])
  const [versions, setVersions] = useState<ReleaseVersionWithBuilds[]>([])
  const [loading, setLoading] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) { setQuery(''); setScope('all'); return }
    setTimeout(() => inputRef.current?.focus(), 40)
    if (!api || !project) return
    setLoading(true)
    Promise.all([
      api.vault.listDocs(project.id).catch(() => []),
      api.requirements.list(project.id).catch(() => []),
      api.bugs.list(project.id).catch(() => []),
      api.versions.list(project.id).catch(() => []),
    ]).then(([d, r, b, v]) => {
      setDocs(d); setReqs(r); setBugs(b); setVersions(v)
    }).finally(() => setLoading(false))
    setQuery('')
    setScope('all')
  }, [open, project, api])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const items = useMemo<ResultItem[]>(() => {
    if (!project) return []
    const list: ResultItem[] = []
    for (const doc of docs.filter((entry) => entry.path.toLowerCase().endsWith('.md'))) {
      list.push({ id: doc.path, scope: 'knowledge', title: doc.title, meta: `${doc.path} · ${new Date(doc.updatedAt).toLocaleDateString('zh-CN')}`, icon: docIcon })
    }
    for (const req of reqs) {
      list.push({ id: req.id, scope: 'requirements', title: req.title, meta: `需求 · ${REQUIREMENT_STATUS.find(([v]) => v === req.status)?.[1] ?? req.status ?? '—'} · ${req.priority ?? ''}`, icon: taskIcon })
    }
    for (const bug of bugs) {
      list.push({ id: bug.id, scope: 'bugs', title: bug.title, meta: `BUG · ${BUG_STATUS.find(([v]) => v === bug.status)?.[1] ?? bug.status ?? '—'} · ${bug.severity ?? ''}`, icon: bugIcon })
    }
    for (const ver of versions) {
      list.push({ id: ver.id, scope: 'versions', title: `v${ver.version}`, meta: `版本 · ${VERSION_STATUS_LABELS[ver.status]} · 需求 ${ver.requirementCount} · BUG ${ver.bugCount}`, icon: versionIcon })
    }
    return list
  }, [project, docs, reqs, bugs, versions])

  const scoped = scope === 'all' ? items : items.filter((item) => item.scope === scope)

  const results = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return scoped.slice(0, 30)
    return scoped
      .filter((item) => `${item.title} ${item.meta}`.toLowerCase().includes(keyword))
      .slice(0, 50)
  }, [scoped, query])

  const counts = useMemo(() => ({
    knowledge: docs.length,
    requirements: reqs.length,
    bugs: bugs.length,
    versions: versions.length,
  }), [docs, reqs, bugs, versions])

  if (!open) return null

  return (
    <div className="gs-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="gs-card" role="dialog" aria-label="全局搜索">
        <div className="gs-head">
          <span className="gs-icon">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
              <circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" />
            </svg>
          </span>
          <input
            ref={inputRef}
            className="gs-input"
            placeholder={project ? `在「${project.name}」中搜索文档、需求、BUG、版本…` : '搜索…'}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && results[0]) onOpen({ scope: results[0].scope, id: results[0].id })
            }}
          />
          <kbd className="gs-esc">Esc</kbd>
        </div>

        <div className="gs-scopes">
          {SCOPE_LABELS.map((item) => (
            <button
              key={item.id}
              className={`gs-scope${scope === item.id ? ' active' : ''}`}
              onClick={() => setScope(item.id)}
            >
              {item.label}
              {item.id !== 'all' && <span className="gs-count">{counts[item.id as keyof typeof counts]}</span>}
            </button>
          ))}
        </div>

        <div className="gs-results">
          {loading && <p className="gs-hint">加载中…</p>}
          {!loading && results.length === 0 && <p className="gs-hint">{query.trim() ? `没有匹配「${query.trim()}」的结果` : '没有可搜索的内容'}</p>}
          {results.map((item) => (
            <button key={`${item.scope}:${item.id}`} className="gs-row" onClick={() => onOpen({ scope: item.scope, id: item.id })}>
              <span className="gs-row-icon">{item.icon}</span>
              <span className="gs-row-text">
                <span className="gs-row-title">{item.title}</span>
                <span className="gs-row-meta">{item.meta}</span>
              </span>
              <span className="gs-row-scope">{SCOPE_LABELS.find((s) => s.id === item.scope)?.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
