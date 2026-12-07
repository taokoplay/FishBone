/**
 * 读取本地 .sqlite 文件的结构：只读打开，取表、字段、索引与外键，不读任何业务数据。
 * WAL 库或被其他进程占用时只读打开可能失败，这时把文件（含 -wal/-shm）复制到临时目录再读。
 * 输出 DBML 中间模型，调用方用 serializeDbml 落成 .dbml 文件。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DbmlColumn, DbmlIndex, DbmlRef, DbmlSchema, DbmlTable } from '../../shared/dbml-model'

type Row = Record<string, unknown>
interface SqliteStatement { all(...args: unknown[]): unknown[] }
interface SqliteConnection { prepare(sql: string): SqliteStatement; close(): void }
type SqliteCtor = new (file: string, options?: { readonly?: boolean; fileMustExist?: boolean }) => SqliteConnection

function loadSqliteCtor(): SqliteCtor | null {
  try {
    const mod = require('better-sqlite3') as { default?: unknown } | SqliteCtor
    const ctor = (typeof mod === 'function' ? mod : mod.default) as SqliteCtor | undefined
    return typeof ctor === 'function' ? ctor : null
  } catch {
    return null
  }
}

const quote = (identifier: string) => `"${identifier.replace(/"/g, '""')}"`
const string = (value: unknown) => (typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value))

function readSchema(connection: SqliteConnection): DbmlSchema {
  const objects = connection.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Row[]
  const tables: DbmlTable[] = []
  const refs: DbmlRef[] = []
  for (const object of objects) {
    const name = string(object.name)
    const sql = string(object.sql)
    const columns: DbmlColumn[] = (connection.prepare(`PRAGMA table_info(${quote(name)})`).all() as Row[]).map((column) => {
      const primaryKey = Number(column.pk) > 0
      const rawDefault = column.dflt_value === null || column.dflt_value === undefined ? null : string(column.dflt_value)
      /* SQLite 的 dflt_value 是建表时的原始表达式：带引号是字符串，其余是数字 / 表达式 */
      let defaultValue: string | null | undefined
      if (rawDefault !== null) {
        const quoted = /^(["'`](.*)["'`])$/.exec(rawDefault)
        defaultValue = quoted ? quoted[2] : /^\w+\(/.test(rawDefault) ? `\`${rawDefault}\`` : rawDefault
      }
      const columnDef: DbmlColumn = {
        name: string(column.name),
        type: string(column.type) || 'text',
        primaryKey,
        /* pk 列在 SQLite 里隐式非空，不再单独写 not null */
        notNull: Number(column.notnull) === 1 && !primaryKey || undefined,
        increment: /\bAUTOINCREMENT\b/i.test(sql) && primaryKey || undefined,
        default: defaultValue,
      }
      return columnDef
    })
    /* origin: c = CREATE INDEX，u = UNIQUE 约束，pk = 主键（不重复列） */
    const indexes: DbmlIndex[] = (connection.prepare(`PRAGMA index_list(${quote(name)})`).all() as Row[])
      .filter((index) => string(index.origin) !== 'pk' && Number(index.partial ?? 0) === 0)
      .map((index) => ({
        name: string(index.name),
        columns: (connection.prepare(`PRAGMA index_info(${quote(string(index.name))})`).all() as Row[]).map((row) => string(row.name)),
        unique: Number(index.unique) === 1,
      }))
    const foreignKeys = (connection.prepare(`PRAGMA foreign_key_list(${quote(name)})`).all() as Row[]) as Row[]
    /* 复合外键在 foreign_key_list 里每个字段一行，按 id 分组 */
    const byId = new Map<number, Row[]>()
    for (const key of foreignKeys) {
      const id = Number(key.id)
      const bucket = byId.get(id)
      if (bucket) bucket.push(key)
      else byId.set(id, [key])
    }
    for (const [, rows] of [...byId.entries()].sort((a, b) => a[0] - b[0])) {
      const first = rows[0]
      const onDelete = string(first.on_delete).toLowerCase()
      const onUpdate = string(first.on_update).toLowerCase()
      refs.push({
        name: null,
        from: { schema: 'public', table: string(first.table), columns: rows.sort((a, b) => Number(a.seq) - Number(b.seq)).map((row) => string(row.to)) },
        to: { schema: 'public', table: name, columns: rows.sort((a, b) => Number(a.seq) - Number(b.seq)).map((row) => string(row.from)) },
        onDelete: onDelete && onDelete !== 'no action' ? onDelete as DbmlRef['onDelete'] : undefined,
        onUpdate: onUpdate && onUpdate !== 'no action' ? onUpdate as DbmlRef['onDelete'] : undefined,
      })
    }
    tables.push({ schema: 'public', name, columns, indexes })
  }
  return { name: null, dialect: 'SQLite', schemas: [{ name: 'public' }], tables, refs, tableGroups: [] }
}

function openCopy(filePath: string, Ctor: SqliteCtor): DbmlSchema {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-schema-'))
  const copy = path.join(dir, 'schema.sqlite')
  try {
    fs.copyFileSync(filePath, copy)
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = `${filePath}${suffix}`
      if (fs.existsSync(sidecar)) fs.copyFileSync(sidecar, `${copy}${suffix}`)
    }
    const connection = new Ctor(copy)
    try { return readSchema(connection) } finally { connection.close() }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/** 从 .sqlite 文件内省出 DBML 中间模型；文件不存在 / 不是数据库 / 无表 都抛可读错误 */
export function introspectSqliteFile(filePath: string): DbmlSchema {
  const Ctor = loadSqliteCtor()
  if (!Ctor) throw new Error('当前环境没有 SQLite 引擎（better-sqlite3 不可用），无法读取 .sqlite 文件')
  if (!fs.existsSync(filePath)) throw new Error('文件不存在')
  let schema: DbmlSchema
  try {
    const connection = new Ctor(filePath, { readonly: true, fileMustExist: true })
    try { schema = readSchema(connection) } finally { connection.close() }
  } catch (error) {
    const message = (error as Error).message
    if (/file is not a database|not a database/i.test(message)) throw new Error('这不是有效的 SQLite 数据库文件')
    schema = openCopy(filePath, Ctor)
  }
  if (schema.tables.length === 0) throw new Error('这个 SQLite 文件里没有表')
  return schema
}
