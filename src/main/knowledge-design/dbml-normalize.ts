/**
 * Agent 通过 MCP 推送的数据库设计归一化：任意 JSON → DbmlSchema。
 * 错误信息面向 Agent，直接说清哪个字段不对；类型按方言原样保留，只统一主键 / 外键 / 可空语义。
 */
import type { DbmlColumn, DbmlIndex, DbmlRef, DbmlSchema, DbmlSchemaInfo, DbmlTable } from '../../shared/dbml-model'

type Raw = Record<string, unknown>

function raw(value: unknown, label: string): Raw {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} 必须是对象`)
  return value as Raw
}
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}
function bool(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}
/** 字符串或字符串数组 → 去空去重的数组（外键 column / columns 两种写法都收） */
function stringList(value: unknown): string[] {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? [value] : []
  return items.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim())
}

const REF_ACTIONS = new Set(['cascade', 'restrict', 'no action', 'set null', 'set default'])
function refAction(value: unknown, label: string): DbmlRef['onDelete'] | undefined {
  const text = (typeof value === 'string' ? value.trim().toLowerCase() : '') || undefined
  if (!text || text === 'none') return undefined
  if (REF_ACTIONS.has(text)) return text as DbmlRef['onDelete']
  throw new Error(`${label} 无效：${String(value)}（可选 cascade / restrict / no action / set null / set default）`)
}

function normalizeColumn(value: unknown, label: string): DbmlColumn {
  const item = raw(value, label)
  const name = text(item.name ?? item.column ?? item.field)
  if (!name) throw new Error(`${label} 缺少 name`)
  const type = text(item.type ?? item.dataType) ?? ''
  if (!type) throw new Error(`${label}.${name} 缺少 type`)
  const nullable = bool(item.nullable ?? item.isNullable)
  return {
    name,
    type,
    primaryKey: bool(item.primaryKey ?? item.pk ?? item.isPrimaryKey),
    unique: bool(item.unique ?? item.isUnique),
    notNull: nullable === false ? true : bool(item.notNull ?? item.not_null),
    increment: bool(item.autoIncrement ?? item.increment),
    default: item.default === undefined || item.default === null ? undefined : String(item.default),
    note: text(item.note ?? item.comment ?? item.description),
  }
}

function normalizeIndex(value: unknown, label: string): DbmlIndex {
  const item = raw(value, label)
  const columns = stringList(item.columns ?? item.columnNames)
  if (columns.length === 0) throw new Error(`${label} 需要 columns 数组`)
  return {
    name: text(item.name),
    columns,
    unique: bool(item.unique ?? item.isUnique),
    note: text(item.note ?? item.comment),
  }
}

/**
 * tables 方式推送时外键已在 foreignKeys 声明，但字段 note 可能没写指向：
 * 给对应字段补一句 `→ 表.列`（跨库写 `→ 库.表.列`），知识库表结构视图靠它渲染跳转链接
 * （键列只显示 PK / UK / NN / AI，不再有 FK 徽标）。note 里已经写过 `→` 的不动，保留手写说明。
 */
function annotateForeignKeyNotes(table: DbmlTable, refSchema: string, refTable: string, ownColumns: string[], refColumns: string[]): void {
  ownColumns.forEach((columnName, index) => {
    const column = table.columns.find((item) => item.name === columnName)
    if (!column || (column.note && column.note.includes('→'))) return
    const refColumn = refColumns[index]
    if (!refColumn) return
    const target = refSchema === table.schema ? `${refTable}.${refColumn}` : `${refSchema}.${refTable}.${refColumn}`
    column.note = column.note ? `${column.note}；→ ${target}` : `→ ${target}`
  })
}

/**
 * 推送格式：
 * { name?, dialect?, note?, tables: [{ name, alias?, note?, columns: [...], indexes?: [...], foreignKeys?: [{ column | columns, refTable, refColumn | refColumns, onDelete?, onUpdate? }] }] }
 * 外键既可以写在表内 foreignKeys，也可以单独顶层 refs: [{ from: { table, columns }, to: { table, columns } }]。
 */
export function normalizeDbmlSchema(input: unknown): DbmlSchema {
  const source = raw(input, '数据库设计')
  if (!Array.isArray(source.tables) || source.tables.length === 0) throw new Error('数据库设计需要 tables 数组，且至少包含一张表')
  const tables: DbmlTable[] = []
  const refs: DbmlRef[] = []
  const seen = new Set<string>()
  for (const [index, entry] of source.tables.entries()) {
    const label = `tables[${index}]`
    const item = raw(entry, label)
    const name = text(item.name)
    if (!name) throw new Error(`${label} 缺少 name`)
    const tableSchema = text(item.schema ?? item.database) ?? 'public'
    if (seen.has(`${tableSchema}.${name}`)) throw new Error(`表重复：${tableSchema}.${name}`)
    seen.add(`${tableSchema}.${name}`)
    if (!Array.isArray(item.columns) || item.columns.length === 0) throw new Error(`${label}.${name} 需要 columns 数组，且至少一个字段`)
    const table: DbmlTable = {
      name,
      /* 可选 schema = 所属库；一个 .dbml 可装多个库（Table main.books / Table cache.books） */
      schema: text(item.schema ?? item.database) ?? 'public',
      alias: text(item.alias ?? item.displayName),
      note: text(item.note ?? item.comment ?? item.description),
      headerColor: text(item.headerColor ?? item.color),
      group: text(item.group),
      columns: item.columns.map((column, columnIndex) => normalizeColumn(column, `${label}.${name}.columns[${columnIndex}]`)),
      indexes: Array.isArray(item.indexes) ? item.indexes.map((idx, i) => normalizeIndex(idx, `${label}.${name}.indexes[${i}]`)) : [],
    }
    tables.push(table)

    for (const [fkIndex, fkEntry] of (Array.isArray(item.foreignKeys) ? item.foreignKeys : []).entries()) {
      const fkLabel = `${label}.${name}.foreignKeys[${fkIndex}]`
      const fk = raw(fkEntry, fkLabel)
      const refTable = text(fk.refTable ?? fk.referencedTable ?? fk.table)
      if (!refTable) throw new Error(`${fkLabel} 缺少 refTable`)
      const ownColumns = stringList(fk.columns ?? fk.column ?? fk.from)
      const refColumns = stringList(fk.refColumns ?? fk.refColumn ?? fk.to)
      if (ownColumns.length === 0 || refColumns.length === 0) throw new Error(`${fkLabel} 需要 column(s) 与 refColumn(s)`)
      if (ownColumns.length !== refColumns.length) throw new Error(`${fkLabel} 的 column 与 refColumn 数量不一致`)
      /* refTable 允许带库前缀（`cache.tokens`），拆开才是真实的表；同库不写前缀时用当前表的库 */
      const [refSchema, refTableName] = refTable.includes('.') ? refTable.split('.', 2) : [table.schema, refTable]
      refs.push({
        name: text(fk.name) ?? null,
        from: { schema: refSchema, table: refTableName, columns: refColumns },
        to: { schema: table.schema, table: name, columns: ownColumns },
        onDelete: refAction(fk.onDelete ?? fk.on_delete, `${fkLabel}.onDelete`),
        onUpdate: refAction(fk.onUpdate ?? fk.on_update, `${fkLabel}.onUpdate`),
      })
      annotateForeignKeyNotes(table, refSchema, refTableName, ownColumns, refColumns)
    }
  }

  for (const [index, entry] of (Array.isArray(source.refs) ? source.refs : []).entries()) {
    const label = `refs[${index}]`
    const item = raw(entry, label)
    const from = raw(item.from ?? item.parent ?? item.to, `${label}.from`)
    const to = raw(item.to ?? item.child ?? item.from, `${label}.to`)
    const fromTable = text(from.table ?? from.tableName)
    const toTable = text(to.table ?? to.tableName)
    const fromColumns = stringList(from.columns ?? from.column)
    const toColumns = stringList(to.columns ?? to.column)
    if (!fromTable || !toTable || fromColumns.length === 0 || toColumns.length === 0) throw new Error(`${label} 需要 from: { table, columns } 与 to: { table, columns }`)
    refs.push({
      name: text(item.name) ?? null,
      from: { schema: text(from.schema) ?? 'public', table: fromTable, columns: fromColumns },
      to: { schema: text(to.schema) ?? 'public', table: toTable, columns: toColumns },
      onDelete: refAction(item.onDelete ?? item.on_delete, `${label}.onDelete`),
      onUpdate: refAction(item.onUpdate ?? item.on_update, `${label}.onUpdate`),
    })
  }

  const tableKeys = new Set(tables.map((table) => `${table.schema}.${table.name}`))
  for (const ref of refs) {
    if (!tableKeys.has(`${ref.from.schema}.${ref.from.table}`)) throw new Error(`外键引用了不存在的表：${ref.from.schema}.${ref.from.table}`)
    if (!tableKeys.has(`${ref.to.schema}.${ref.to.table}`)) throw new Error(`外键所属表不存在：${ref.to.schema}.${ref.to.table}`)
  }

  const tableGroups = Array.isArray(source.tableGroups) ? source.tableGroups.map((entry, index) => {
    const item = raw(entry, `tableGroups[${index}]`)
    const name = text(item.name)
    if (!name) throw new Error(`tableGroups[${index}] 缺少 name`)
    for (const table of stringList(item.tables)) {
      const [schemaPart, namePart] = table.includes('.') ? table.split('.', 2) : ['public', table]
      const target = tables.find((candidate) => candidate.name === namePart && candidate.schema === schemaPart)
      if (!target) throw new Error(`表组 ${name} 引用了不存在的表：${table}`)
      target.group = name
    }
    return { name, color: text(item.color), note: text(item.note) }
  }) : []

  /* 按出现顺序收集库；public 排第一 */
  const schemas: DbmlSchemaInfo[] = []
  for (const table of tables) if (!schemas.some((item) => item.name === table.schema)) schemas.push({ name: table.schema })
  schemas.sort((a, b) => (a.name === 'public' ? -1 : b.name === 'public' ? 1 : 0))

  return {
    name: text(source.name),
    dialect: text(source.dialect ?? source.databaseType),
    note: text(source.note ?? source.description),
    schemas,
    tables,
    refs,
    tableGroups,
  }
}
