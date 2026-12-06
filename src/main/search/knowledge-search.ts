import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { KnowledgeIndexStatus, KnowledgeSearchResult } from '../../shared/knowledge-search'
import { isSameOrDescendant, isPermissionActive, resolveVaultAccess } from '../../shared/vault-permissions'
import type { ProjectDatabase } from '../db/project-database'
import { contentRevision, type VaultService } from '../vault/vault-service'
import type { VaultPermissionService } from '../vault/vault-permissions'
import { onVaultIndexChange, type VaultIndexChange } from './changes'
import { KnowledgeIndexStore, type IndexRow } from './index-store'
import { queryTokens, splitMarkdown } from './lexical'
import { rankRows, scanWeight } from './ranking'
import { markdownFiles, readSource, type SourceFile } from './source-files'

interface Snapshot {
  binding: string
  root: string
  files: SourceFile[]
  policy: string
  checked: number
  version: number
}
type Audience = 'mcp' | 'desktop'
const SCAN_INTERVAL = 60_000
const HASH_INTERVAL = 24 * 60 * 60_000
const sessions = new WeakMap<ProjectDatabase, KnowledgeSearch>()

export function getKnowledgeSearch(database: ProjectDatabase, vault: VaultService, permissions: VaultPermissionService, userDataDir: string): KnowledgeSearch {
  let service = sessions.get(database)
  if (!service) {
    service = new KnowledgeSearch(database, vault, permissions, userDataDir)
    sessions.set(database, service)
  }
  return service
}

export class KnowledgeSearch {
  private store: KnowledgeIndexStore | null = null
  private retryAfter = 0
  private readonly views = new Map<string, Snapshot>()
  private readonly jobs = new Map<string, Promise<Snapshot | null>>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly epochs = new Map<string, number>()
  private closed = false
  private readonly unsubscribe: () => void

  constructor(private readonly database: ProjectDatabase, private readonly vault: VaultService,
    private readonly permissions: VaultPermissionService, private readonly userDataDir: string) {
    this.unsubscribe = onVaultIndexChange(database, (event) => this.changed(event))
  }

  private index(): KnowledgeIndexStore | null {
    if (!this.store && !this.closed && this.database.kind === 'sqlite' && Date.now() >= this.retryAfter) {
      try { this.store = new KnowledgeIndexStore(path.join(this.userDataDir, 'search')) }
      catch { this.unavailable() }
    }
    return this.store
  }

  private unavailable(): void {
    this.retryAfter = Date.now() + SCAN_INTERVAL
    this.store?.close()
    this.store = null
    this.views.clear()
  }

  private policy(projectId: string, binding: string) {
    const rows = this.permissions.list(projectId).filter((r) => r.denyRead && isPermissionActive(r, binding))
    return { key: JSON.stringify(rows.map((r) => [r.path, r.kind]).sort()),
      allowed: (p: string) => !resolveVaultAccess(rows, binding, p).denyRead }
  }

  private changed({ projectId, paths }: VaultIndexChange): void {
    this.epochs.set(projectId, (this.epochs.get(projectId) ?? 0) + 1)
    this.views.delete(projectId)
    try {
      const store = this.index()
      if (!paths) store?.forget(projectId)
      else if (store) store.remove(projectId, store.files(projectId).map((f) => f.path)
        .filter((file) => paths.some((p) => isSameOrDescendant(p.replace(/\\/g, '/'), file))))
    } catch { this.unavailable() }
    this.schedule(projectId)
  }

  /** Coalesce editor saves; a foreground query can share the same in-flight reconciliation. */
  schedule(projectId: string): void {
    clearTimeout(this.timers.get(projectId))
    this.timers.delete(projectId)
    if (this.closed || this.database.kind !== 'sqlite' || !this.database.getProject(projectId)?.vaultRoot) return
    const timer = setTimeout(() => {
      this.timers.delete(projectId)
      void this.ensure(projectId).catch(() => undefined)
    }, 200)
    timer.unref()
    this.timers.set(projectId, timer)
  }

  forget(projectId: string): void { this.changed({ projectId }) }

  private async reconcile(projectId: string, binding: string, epoch: number): Promise<Snapshot | null> {
    let root: string
    try { root = await fs.realpath(await this.vault.root(projectId)) }
    catch { throw new Error('无法访问当前知识库，请检查绑定和目录授权') }
    const active = () => !this.closed && (this.epochs.get(projectId) ?? 0) === epoch && this.database.getProject(projectId)?.vaultRoot === binding
    if (!active()) return null
    const policy = this.policy(projectId, binding)
    const files = await markdownFiles(root).catch(() => { throw new Error('知识库目录扫描失败，请检查访问权限') })
    let store = this.index()
    // A competing local mutation or a switch to another root must never publish the old snapshot.
    if (!active()) return null
    if (store) {
      try {
        const lastAudit = store.bind(projectId, binding)
        const audit = !lastAudit || Date.now() - lastAudit >= HASH_INTERVAL
        const known = new Map(store.files(projectId).map((f) => [f.path, f]))
        const allowed = new Set(files.filter((f) => policy.allowed(f.path)).map((f) => f.path))
        const removed = [...known.keys()].filter((p) => !allowed.has(p))
        store.remove(projectId, removed)
        let changed = removed.length > 0
        for (const file of files) {
          if (!allowed.has(file.path)) continue
          const old = known.get(file.path)
          if (!audit && old?.fingerprint === file.fingerprint) continue
          const body = await readSource(root, file)
          if (!active() || this.store !== store || this.policy(projectId, binding).key !== policy.key) return null
          if (body === null) { store.remove(projectId, [file.path]); changed = true; continue }
          const revision = contentRevision(body)
          if (old?.revision === revision) {
            if (old.fingerprint !== file.fingerprint) store.updateFingerprint(projectId, file, revision)
          } else {
            store.replace(projectId, binding, file, revision, splitMarkdown(body))
            changed = true
          }
        }
        store.markBuilt(projectId, binding, changed, audit)
      } catch { this.unavailable(); store = null }
    }
    if (!active() || this.policy(projectId, binding).key !== policy.key) return null
    const view = { binding, root, files, policy: policy.key, checked: Date.now(), version: store?.dataVersion() ?? 0 }
    this.views.set(projectId, view)
    return view
  }

  private async ensure(projectId: string, force = false): Promise<Snapshot> {
    for (let attempt = 0; attempt < 4 && !this.closed; attempt++) {
      const binding = this.database.getProject(projectId)?.vaultRoot
      if (!binding) throw new Error('项目尚未绑定知识库')
      const cached = this.views.get(projectId)
      const store = this.index()
      if (cached && !force && cached.binding === binding && cached.policy === this.policy(projectId, binding).key &&
        cached.version === (store?.dataVersion() ?? 0) && Date.now() - cached.checked < SCAN_INTERVAL) {
        const liveRoot = await this.vault.root(projectId).then((root) => fs.realpath(root)).catch(() => null)
        if (!liveRoot) throw new Error('无法访问当前知识库，请检查绑定和目录授权')
        if (cached.root === liveRoot && this.views.get(projectId) === cached) return cached
      }
      let job = this.jobs.get(projectId)
      if (!job) {
        job = this.reconcile(projectId, binding, this.epochs.get(projectId) ?? 0)
        this.jobs.set(projectId, job)
      }
      let view: Snapshot | null
      try { view = await job } finally { if (this.jobs.get(projectId) === job) this.jobs.delete(projectId) }
      if (view && this.views.get(projectId) === view && this.database.getProject(projectId)?.vaultRoot === view.binding) return view
    }
    throw new Error('知识库正在变更，请重试')
  }

  private async scan(projectId: string, view: Snapshot, files: SourceFile[], terms: string[], audience: Audience): Promise<IndexRow[]> {
    const rows: IndexRow[] = []
    for (const file of files) {
      if (this.closed || this.database.getProject(projectId)?.vaultRoot !== view.binding) break
      if (audience === 'mcp' && !this.policy(projectId, view.binding).allowed(file.path)) continue
      const content = await readSource(view.root, file)
      if (content === null) continue
      const revision = contentRevision(content)
      for (const section of splitMarkdown(content)) {
        const weight = scanWeight(file.title, section.headingPath.join(' '), section.text, terms)
        if (weight) rows.push({ path: file.path, title: file.title, revision, heading: JSON.stringify(section.headingPath), anchor: section.headingId,
          first: section.lineStart, last: section.lineEnd, body: section.text, weight: -weight })
      }
    }
    return rows
  }

  async search(projectId: string, rawQuery: string, options: { audience: Audience; limit?: number }): Promise<KnowledgeSearchResult> {
    const query = String(rawQuery ?? '').normalize('NFC').trim()
    if (query.length > 512) throw new Error('检索词最多 512 个字符')
    const terms = queryTokens(query)
    const limit = Math.min(30, Math.max(1, Math.trunc(options.limit || 8)))
    const view = await this.ensure(projectId)
    const store = this.index()
    let mode: 'fts5' | 'scan' = store ? 'fts5' : 'scan'
    if (!terms.length) return { query, mode, count: 0, hits: [] }
    const policy = this.policy(projectId, view.binding)
    let rows: IndexRow[] = []
    if (store) {
      try { rows = store.query(projectId, view.binding, terms, Math.max(48, limit * 8), policy.allowed) }
      catch { this.unavailable(); mode = 'scan' }
    }
    const scanFiles = mode === 'scan' ? view.files : options.audience === 'desktop' ? view.files.filter((f) => !policy.allowed(f.path)) : []
    if (scanFiles.length) rows.push(...await this.scan(projectId, view, scanFiles, terms, options.audience))
    if (this.database.getProject(projectId)?.vaultRoot !== view.binding) throw new Error('知识库已切换，请重新检索')
    const fresh = this.policy(projectId, view.binding)
    if (options.audience === 'mcp') rows = rows.filter((r) => fresh.allowed(r.path))
    const hits = rankRows(projectId, query, terms, rows, limit)
    return { query, mode, count: hits.length, hits }
  }

  async status(projectId: string): Promise<KnowledgeIndexStatus> {
    const view = await this.ensure(projectId, true)
    const allowed = this.policy(projectId, view.binding).allowed
    if (this.store) return { mode: 'fts5', ...this.store.stats(projectId, view.binding, allowed) }
    return { mode: 'scan', docs: 0, chunks: 0, lastIndexedAt: null }
  }

  close(): void {
    this.closed = true
    this.unsubscribe()
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    this.views.clear()
    this.store?.close()
    this.store = null
    if (sessions.get(this.database) === this) sessions.delete(this.database)
  }
}
