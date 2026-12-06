import type Database from 'better-sqlite3'
import { chmodSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { indexTokens, type SearchSection } from './lexical'
import type { SourceFile } from './source-files'

export interface IndexRow {
  path: string
  title: string
  revision: string
  heading: string
  anchor: string | null
  first: number
  last: number
  body: string
  weight: number
}
interface FileRecord { path: string; fingerprint: string; revision: string }

const schema = `
  CREATE TABLE kb_roots (project TEXT PRIMARY KEY, binding TEXT NOT NULL, indexed_at TEXT, audited_at INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE kb_files (id INTEGER PRIMARY KEY, project TEXT NOT NULL REFERENCES kb_roots(project) ON DELETE CASCADE,
    path TEXT NOT NULL, title TEXT NOT NULL, revision TEXT NOT NULL, fingerprint TEXT NOT NULL, UNIQUE(project,path));
  CREATE TABLE kb_sections (id INTEGER PRIMARY KEY, doc INTEGER NOT NULL REFERENCES kb_files(id) ON DELETE CASCADE,
    heading TEXT NOT NULL, anchor TEXT, first INTEGER NOT NULL, last INTEGER NOT NULL, body TEXT NOT NULL);
  CREATE INDEX kb_sections_doc ON kb_sections(doc);
  CREATE VIRTUAL TABLE kb_fts USING fts5(title,heading,body,tokenize='unicode61');
  CREATE TRIGGER kb_remove_section AFTER DELETE ON kb_sections BEGIN DELETE FROM kb_fts WHERE rowid=old.id; END;
  PRAGMA user_version=1;`

/** A rebuildable cache. All changes to one document, including its FTS postings, commit together. */
export class KnowledgeIndexStore {
  private readonly db: Database.Database
  private readable: (name: string) => boolean = () => false

  constructor(directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const filename = path.join(directory, 'index.sqlite')
    const Driver = require('better-sqlite3') as typeof Database
    this.db = new Driver(filename, { timeout: 800 })
    try {
      chmodSync(filename, 0o600)
      this.db.pragma('foreign_keys = ON')
      this.db.pragma('journal_mode = WAL')
      this.db.pragma('secure_delete = ON')
      this.db.transaction(() => {
        const version = this.db.pragma('user_version', { simple: true })
        if (version === 0) this.db.exec(schema)
        else if (version !== 1) throw new Error('知识库索引版本不兼容')
      }).immediate()
      this.db.function('kb_readable', (name: string) => Number(this.readable(name)))
    } catch (error) { this.db.close(); throw error }
  }

  dataVersion(): number { return Number(this.db.pragma('data_version', { simple: true })) }
  close(): void { this.db.close() }
  forget(project: string): void { this.db.prepare('DELETE FROM kb_roots WHERE project=?').run(project) }

  bind(project: string, binding: string): number {
    return this.db.transaction(() => {
      const row = this.db.prepare('SELECT binding,audited_at FROM kb_roots WHERE project=?').get(project) as { binding: string; audited_at: number } | undefined
      if (row?.binding === binding) return row.audited_at
      this.forget(project)
      this.db.prepare('INSERT INTO kb_roots(project,binding) VALUES(?,?)').run(project, binding)
      return 0
    }).immediate()
  }

  files(project: string): FileRecord[] {
    return this.db.prepare('SELECT path, fingerprint, revision FROM kb_files WHERE project=?').all(project) as FileRecord[]
  }

  remove(project: string, paths: readonly string[]): void {
    if (!paths.length) return
    const del = this.db.prepare('DELETE FROM kb_files WHERE project=? AND path=?')
    this.db.transaction(() => { for (const file of paths) del.run(project, file) }).immediate()
  }

  updateFingerprint(project: string, file: SourceFile, revision: string): void {
    this.db.prepare('UPDATE kb_files SET fingerprint=? WHERE project=? AND path=? AND revision=?').run(file.fingerprint, project, file.path, revision)
  }

  replace(project: string, binding: string, file: SourceFile, revision: string, sections: SearchSection[]): void {
    const title = indexTokens(file.title).join(' ')
    const prepared = sections.map((s) => ({ s, heading: indexTokens(s.headingPath.join(' ')).join(' '), body: indexTokens(s.text).join(' ') }))
    this.db.transaction(() => {
      if (!this.db.prepare('SELECT 1 FROM kb_roots WHERE project=? AND binding=?').get(project, binding)) return
      this.db.prepare('DELETE FROM kb_files WHERE project=? AND path=?').run(project, file.path)
      const doc = this.db.prepare('INSERT INTO kb_files(project,path,title,revision,fingerprint) VALUES(?,?,?,?,?)').run(project, file.path, file.title, revision, file.fingerprint).lastInsertRowid
      const add = this.db.prepare('INSERT INTO kb_sections(doc,heading,anchor,first,last,body) VALUES(?,?,?,?,?,?)')
      const fts = this.db.prepare('INSERT INTO kb_fts(rowid,title,heading,body) VALUES(?,?,?,?)')
      for (const { s, heading, body } of prepared) {
        const id = add.run(doc, JSON.stringify(s.headingPath), s.headingId, s.lineStart, s.lineEnd, s.text).lastInsertRowid
        fts.run(id, title, heading, body)
      }
    }).immediate()
  }

  markBuilt(project: string, binding: string, changed: boolean, audited: boolean): void {
    if (changed || audited) this.db.prepare(`UPDATE kb_roots SET indexed_at=CASE WHEN ? OR indexed_at IS NULL THEN ? ELSE indexed_at END,
      audited_at=CASE WHEN ? THEN ? ELSE audited_at END WHERE project=? AND binding=?`).run(Number(changed), new Date().toISOString(), Number(audited), Date.now(), project, binding)
  }

  stats(project: string, binding: string, allowed: (p: string) => boolean): { docs: number; chunks: number; lastIndexedAt: string | null } {
    this.readable = allowed
    try {
      const stats = this.db.prepare(`SELECT count(DISTINCT f.id) AS docs, count(s.id) AS chunks, max(r.indexed_at) AS lastIndexedAt
        FROM kb_roots r LEFT JOIN kb_files f ON f.project=r.project AND kb_readable(f.path)
        LEFT JOIN kb_sections s ON s.doc=f.id WHERE r.project=? AND r.binding=?`).get(project, binding)
      return stats as { docs: number; chunks: number; lastIndexedAt: string | null }
    } finally { this.readable = () => false }
  }

  query(project: string, binding: string, terms: string[], limit: number, allowed: (p: string) => boolean): IndexRow[] {
    const expression = terms.map((t) => `"${t.replace(/"/g, '""')}"`).join(' OR ')
    this.readable = allowed
    try {
      return this.db.prepare(`SELECT f.path,f.title,f.revision,s.heading,s.anchor,s.first,s.last,s.body,
        bm25(kb_fts,3,2,1) AS weight FROM kb_fts JOIN kb_sections s ON s.id=kb_fts.rowid
        JOIN kb_files f ON f.id=s.doc JOIN kb_roots r ON r.project=f.project
        WHERE kb_fts MATCH ? AND f.project=? AND r.binding=? AND kb_readable(f.path)
        ORDER BY weight ASC,f.path,s.first LIMIT ?`).all(expression, project, binding, limit) as IndexRow[]
    } finally { this.readable = () => false }
  }
}
