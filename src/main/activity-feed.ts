import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { closeSync, mkdirSync, openSync } from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { petVersionLabel, type PetVersionCreated } from '../shared/pet-version'
import type {
  ActivityAction,
  ActivityDomain,
  ActivityItem,
  ActivityPhase,
  ActivitySnapshot,
  ActivitySubject,
  CallRecord,
  CallRecordDetails,
  CallRecordQuery,
} from '../shared/activity'

export interface ActivityDescriptor {
  domain: ActivityDomain
  subject: ActivitySubject
  action: ActivityAction
  projectId?: string | null
  /** Trusted resource identity used to compute the opaque activity key. */
  resource?: string
  /** 发起这次操作的客户端名（MCP 凭证名或「桌面端」），用于调用记录筛选 */
  client?: string | null
}
export type ActivityOutcome = Exclude<ActivityPhase, 'started' | 'unknown'>
const LEASE_MS = 60_000
const RECENT_LIMIT = 200
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const itemColumns =
  'id, source, sessionId, projectId, resourceKey, domain, subject, action, phase, startedAt, updatedAt, client'
export const emptyActivitySnapshot = (): ActivitySnapshot => ({
  cursor: 0,
  active: [],
  recent: [],
  activeSessions: 0,
})

/** A profile-local SQLite feed. Changes coalesce by operation id. seq is monotonic even after pruning. */
export class ActivityFeed {
  private readonly db: Database.Database
  private readonly key: Buffer
  readonly sessionId = randomUUID()
  constructor(
    directory: string,
    readonly source: ActivityItem['source'],
  ) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const Sqlite = require('better-sqlite3') as typeof Database
    const filename = path.join(directory, 'activity.sqlite')
    closeSync(openSync(filename, 'a', 0o600))
    this.db = new Sqlite(filename, { timeout: 400 })
    this.db.pragma('journal_mode = WAL')
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS feed_meta(singleton INTEGER PRIMARY KEY CHECK(singleton=1), cursor INTEGER NOT NULL, secret BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS operations(id TEXT PRIMARY KEY, seq INTEGER NOT NULL UNIQUE, source TEXT NOT NULL,
        sessionId TEXT NOT NULL, projectId TEXT, resourceKey TEXT, domain TEXT NOT NULL, subject TEXT NOT NULL, action TEXT NOT NULL,
        phase TEXT NOT NULL, startedAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, leaseUntil INTEGER NOT NULL, client TEXT,
        resourceId TEXT);
      CREATE INDEX IF NOT EXISTS operations_lease ON operations(phase,leaseUntil);
      CREATE TABLE IF NOT EXISTS activity_changes AS SELECT seq,${itemColumns} FROM operations WHERE 0;
      CREATE UNIQUE INDEX IF NOT EXISTS changes_cursor ON activity_changes(seq);
      CREATE TABLE IF NOT EXISTS version_notices(seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, version TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS call_record_details(id TEXT PRIMARY KEY NOT NULL, knowledgeOperation TEXT NOT NULL, documentPath TEXT);
      CREATE TRIGGER IF NOT EXISTS purge_call_record_details AFTER DELETE ON operations BEGIN
        DELETE FROM call_record_details WHERE id=OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS purge_version_notice AFTER DELETE ON operations BEGIN
        DELETE FROM version_notices WHERE id=OLD.id;
      END;`)
    // 旧库补 client 列，并按最新列集重建触发器（changes 表也要补列，否则 SELECT 会缺字段）
    const columns = this.db.prepare('PRAGMA table_info(operations)').all() as Array<{ name: string }>
    if (!columns.some((column) => column.name === 'client')) {
      this.db.exec('ALTER TABLE operations ADD COLUMN client TEXT')
    }
    if (!columns.some((column) => column.name === 'resourceId')) {
      this.db.exec('ALTER TABLE operations ADD COLUMN resourceId TEXT')
    }
    const changeColumns = this.db.prepare('PRAGMA table_info(activity_changes)').all() as Array<{ name: string }>
    if (!changeColumns.some((column) => column.name === 'client')) {
      this.db.exec('ALTER TABLE activity_changes ADD COLUMN client TEXT')
    }
    this.db.exec(`DROP TRIGGER IF EXISTS track_start;
      DROP TRIGGER IF EXISTS track_finish;
      CREATE TRIGGER track_start AFTER INSERT ON operations BEGIN
        INSERT INTO activity_changes SELECT seq,${itemColumns} FROM operations WHERE id=NEW.id;
      END;
      CREATE TRIGGER track_finish AFTER UPDATE OF seq ON operations BEGIN
        INSERT INTO activity_changes SELECT seq,${itemColumns} FROM operations WHERE id=NEW.id;
      END;`)
    this.db.prepare('INSERT OR IGNORE INTO feed_meta VALUES(1,0,?)').run(randomBytes(32))
    this.key = (this.db.prepare('SELECT secret FROM feed_meta').get() as { secret: Buffer }).secret
  }
  private seq(): number {
    return (
      this.db.prepare('UPDATE feed_meta SET cursor=cursor+1 RETURNING cursor').get() as {
        cursor: number
      }
    ).cursor
  }
  private resource(
    key: string | undefined,
    projectId: string | null,
    subject: ActivitySubject,
  ): string | null {
    return key
      ? createHmac('sha256', this.key)
          .update(JSON.stringify([projectId, subject, key]))
          .digest('hex')
      : null
  }
  start(descriptor: ActivityDescriptor, now = Date.now()): string {
    const id = randomUUID()
    const projectId =
      descriptor.projectId && UUID.test(descriptor.projectId) ? descriptor.projectId : null
    this.db
      .transaction(() => {
        const seq = this.seq()
        this.db
          .prepare(`INSERT INTO operations
            (id,seq,source,sessionId,projectId,resourceKey,domain,subject,action,phase,startedAt,updatedAt,leaseUntil,client,resourceId)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(
            id,
            seq,
            this.source,
            this.sessionId,
            projectId,
            this.resource(descriptor.resource, projectId, descriptor.subject),
            descriptor.domain,
            descriptor.subject,
            descriptor.action,
            'started',
            now,
            now,
            now + LEASE_MS,
            descriptor.client ?? null,
            descriptor.resource ?? null,
          )
        if (seq % 64 < 2) {
          this.db
            .prepare(
              `DELETE FROM operations WHERE phase<>'started' AND (updatedAt<? OR seq < (SELECT seq FROM operations ORDER BY seq DESC LIMIT 1 OFFSET 4095))`,
            )
            .run(now - 7 * 86400000)
          this.db
            .prepare('DELETE FROM activity_changes WHERE updatedAt<? OR seq<?')
            .run(now - 7 * 86400000, seq - 8192)
        }
      })
      .immediate()
    return id
  }
  renew(id: string, now = Date.now()): void {
    this.db
      .prepare("UPDATE operations SET leaseUntil=? WHERE id=? AND sessionId=? AND phase='started'")
      .run(now + LEASE_MS, id, this.sessionId)
  }
  finish(
    id: string,
    phase: ActivityOutcome,
    resource?: string,
    now = Date.now(),
    project?: string,
    committedVersion?: unknown,
    details?: CallRecordDetails,
  ): void {
    this.db
      .transaction(() => {
        const row = this.db
          .prepare(
            "SELECT projectId,domain,subject,action FROM operations WHERE id=? AND sessionId=? AND phase IN ('started','unknown')",
          )
          .get(id, this.sessionId) as Pick<ActivityItem, 'projectId' | 'domain' | 'subject' | 'action'> | undefined
        if (!row) return
        const projectId = project && UUID.test(project) ? project : row.projectId
        const seq = this.seq()
        this.db
          .prepare(
            `UPDATE operations SET seq=?,phase=?,updatedAt=?,leaseUntil=0,projectId=?,resourceKey=COALESCE(?,resourceKey),resourceId=COALESCE(?,resourceId) WHERE id=?`,
          )
          .run(seq, phase, now, projectId, this.resource(resource, projectId, row.subject), resource ?? null, id)
        if (details) {
          const documentPath = phase === 'succeeded' && details.knowledgeOperation === 'read_document'
            ? details.documentPath ?? null
            : null
          this.db.prepare('INSERT INTO call_record_details (id, knowledgeOperation, documentPath) VALUES (?, ?, ?)')
            .run(id, details.knowledgeOperation, documentPath)
        }
        if (phase === 'succeeded' && row.domain === 'version' && row.subject === 'version' && row.action === 'create') {
          const version = petVersionLabel(committedVersion)
          if (version) this.db.prepare('INSERT INTO version_notices(seq,id,version) VALUES(?,?,?)').run(seq, id, version)
        }
      })
      .immediate()
  }
  private expire(now: number): void {
    const stale = this.db
      .prepare("SELECT id FROM operations WHERE phase='started' AND leaseUntil<?")
      .all(now) as { id: string }[]
    if (!stale.length) return
    this.db
      .transaction(() => {
        const update = this.db.prepare(
          "UPDATE operations SET phase='unknown',seq=?,updatedAt=? WHERE id=? AND phase='started' AND leaseUntil<?",
        )
        for (const { id } of stale) update.run(this.seq(), now, id, now)
      })
      .immediate()
  }
  /** Atomic snapshot. Polling consumers skip payload generation when their cursor is current. */
  snapshot(after?: number, now = Date.now()): ActivitySnapshot | null {
    this.expire(now)
    return this.db.transaction(() => {
      const { cursor } = this.db.prepare('SELECT cursor FROM feed_meta').get() as { cursor: number }
      if (after === cursor) return null
      const active = this.db
        .prepare(`SELECT ${itemColumns} FROM operations WHERE phase='started' ORDER BY seq DESC`)
        .all() as ActivityItem[]
      const recent = this.db
        .prepare(
          `SELECT ${itemColumns} FROM operations WHERE phase<>'started' ORDER BY seq DESC LIMIT ?`,
        )
        .all(RECENT_LIMIT) as ActivityItem[]
      return {
        cursor,
        active,
        recent,
        activeSessions: new Set(active.filter((a) => a.source === 'mcp').map((a) => a.sessionId)).size,
      }
    })()
  }
  /** For incremental local readers, including short-lived independent clients. */
  since(cursor: number, limit = 256): Array<ActivityItem & { seq: number }> {
    return this.db
      .prepare(`SELECT seq,${itemColumns} FROM activity_changes WHERE seq>? ORDER BY seq LIMIT ?`)
      .all(cursor, Math.min(1024, Math.max(1, limit))) as Array<ActivityItem & { seq: number }>
  }
  versionWatermark(): number {
    return (this.db.prepare('SELECT cursor FROM feed_meta').get() as { cursor: number }).cursor
  }
  versionNoticesAfter(after: number, through: number): PetVersionCreated[] {
    return this.db.prepare('SELECT id,version FROM version_notices WHERE seq>? AND seq<=? ORDER BY seq')
      .all(after, through) as PetVersionCreated[]
  }
  /** 调用记录列表：先按项目、凭证和起始时间筛选，再取最新的已结束操作。 */
  list(options: CallRecordQuery & { limit?: number } = {}): CallRecord[] {
    const where = ["phase <> 'started'"]
    const params: Array<string | number> = []
    if (options.client) { where.push('client = ?'); params.push(options.client) }
    if (options.since) { where.push('updatedAt >= ?'); params.push(options.since) }
    const { projectId } = options
    if (projectId === null) {
      where.push('projectId IS NULL')
    } else if (projectId !== undefined) {
      where.push('projectId = ?')
      params.push(projectId)
    }
    const limit = Math.min(500, Math.max(1, options.limit ?? 200))
    return this.db
      .prepare(`SELECT ${itemColumns}, knowledgeOperation, documentPath, resourceId
        FROM operations LEFT JOIN call_record_details USING (id)
        WHERE ${where.join(' AND ')} ORDER BY updatedAt DESC, seq DESC LIMIT ?`)
      .all(...params, limit) as CallRecord[]
  }

  /** 出现过的凭证名（含桌面端），按最近使用排序 */
  clients(): string[] {
    return (this.db
      .prepare("SELECT client FROM operations WHERE client IS NOT NULL AND client <> '' GROUP BY client ORDER BY MAX(updatedAt) DESC")
      .all() as Array<{ client: string }>).map((row) => row.client)
  }

  /** 清理调用记录：before 为空则清空全部，返回删除条数 */
  clear(before?: number): number {
    const result = before
      ? this.db.prepare('DELETE FROM operations WHERE updatedAt < ?').run(before)
      : this.db.prepare('DELETE FROM operations').run()
    return result.changes
  }

  close(): void {
    this.db.close()
  }
}

/** Observability failures must not turn a committed business operation into a failure. */
export class ActivityRecorder {
  private feed?: ActivityFeed
  private retryAfter = 0
  constructor(
    private directory: string,
    private source: ActivityItem['source'],
  ) {}
  store(): ActivityFeed | undefined {
    if (!this.feed && Date.now() >= this.retryAfter) {
      try {
        this.feed = new ActivityFeed(this.directory, this.source)
      } catch {
        this.retryAfter = Date.now() + 5000
      }
    }
    return this.feed
  }
  begin(descriptor: ActivityDescriptor) {
    const feed = this.store()
    let id: string | undefined
    try {
      id = feed?.start(descriptor)
    } catch {
      /* business operation proceeds */
    }
    const timer =
      feed && id
        ? setInterval(() => {
            try {
              feed.renew(id!)
            } catch {
              /* lease will expire if writer stops */
            }
          }, LEASE_MS / 3)
        : undefined
    timer?.unref()
    return (
      phase: ActivityOutcome,
      resource?: string,
      projectId?: string,
      committedVersion?: unknown,
      details?: CallRecordDetails,
    ) => {
      clearInterval(timer)
      if (feed && id)
        try {
          feed.finish(id, phase, resource, Date.now(), projectId, committedVersion, details)
        } catch {
          /* abandoned start becomes unknown */
        }
    }
  }
  snapshot(after?: number): ActivitySnapshot | null {
    try {
      return this.store()?.snapshot(after) ?? null
    } catch {
      return null
    }
  }
  list(options: Parameters<ActivityFeed['list']>[0] = {}): CallRecord[] {
    try {
      return this.store()?.list(options) ?? []
    } catch {
      return []
    }
  }
  clients(): string[] {
    try {
      return this.store()?.clients() ?? []
    } catch {
      return []
    }
  }
  clear(before?: number): number {
    try {
      return this.store()?.clear(before) ?? 0
    } catch {
      return 0
    }
  }
  close(): void {
    this.feed?.close()
    this.feed = undefined
  }
}
