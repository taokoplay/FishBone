/**
 * DBML 中间模型：知识库里的 .dbml 文件解析后的结构，供表结构视图、ER 图和 MCP 同步共用。
 *
 * 解析器是 @dbml/parse 的 v2 Compiler（主进程 require、渲染层动态 import 同一个包），这里只保留展示需要的字段；
 * 写入（序列化）也走这层，保证 Agent 同步和 .sqlite 内省产出的格式一致。
 */

export interface DbmlColumn {
  name: string
  /** 原始类型串，按方言原样保留 */
  type: string
  primaryKey?: boolean
  unique?: boolean
  notNull?: boolean
  increment?: boolean
  /** 默认值：字面量已去引号；表达式（now()）保留原文 */
  default?: string | null
  note?: string
}

export interface DbmlIndex {
  name?: string
  /** 组合索引按声明顺序 */
  columns: string[]
  unique?: boolean
  /** 唯一索引且由主键/唯一约束自动创建（如 sqlite_autoindex） */
  pk?: boolean
  note?: string
}

export interface DbmlRefEndpoint {
  /** 所属库；单库文件里是 'public' */
  schema: string
  table: string
  columns: string[]
}

export interface DbmlRef {
  /** 引用名（复合外键组名），无名时为 null */
  name?: string | null
  /** 父表（被引用方） */
  from: DbmlRefEndpoint
  /** 子表（持有外键的一方） */
  to: DbmlRefEndpoint
  onDelete?: 'cascade' | 'restrict' | 'no action' | 'set null' | 'set default'
  onUpdate?: 'cascade' | 'restrict' | 'no action' | 'set null' | 'set default'
}

export interface DbmlTable {
  name: string
  /** 所属库；单库文件里是 'public'。一个 .dbml 可装多个库（Table main.books / Table cache.books） */
  schema: string
  /** 显示名；没有 alias 时等于 name */
  alias?: string
  note?: string
  columns: DbmlColumn[]
  indexes: DbmlIndex[]
  /** 表所属的 TableGroup 名 */
  group?: string
  headerColor?: string
}

export interface DbmlSchema {
  /** Project 名，没有 Project 块时为 null */
  name?: string | null
  dialect?: string | null
  note?: string | null
  /** 文件里出现过的库，按首次出现顺序；单库时只有 'public' */
  schemas: DbmlSchemaInfo[]
  tables: DbmlTable[]
  refs: DbmlRef[]
  /** 按声明顺序，保留空组 */
  tableGroups: Array<{ name: string; color?: string; note?: string }>
}

export interface DbmlSchemaInfo {
  name: string
  note?: string
}

/** 表的全名：多库时 `schema.table`，单库就是表名（Mermaid id、Ref 端点都用它） */
export function dbmlTableKey(table: Pick<DbmlTable, 'schema' | 'name'> | DbmlRefEndpoint): string {
  const name = 'name' in table ? table.name : table.table
  return table.schema && table.schema !== 'public' ? `${table.schema}.${name}` : name
}

/* ── 解析 ─────────────────────────────────────── */

/**
 * 解析 DBML 源码为中间模型。编译器由调用方注入：主进程 require('@dbml/parse')，渲染层动态 import，
 * 共享层不直接依赖包的加载方式。
 */
export interface DbmlCompilerLike {
  /** 返回扁平的 Database JSON（@dbml/parse v2 Compiler 的输出）；有语法错误时抛 DbmlSyntaxError */
  compile(source: string): DbmlRawDatabase
}

/** @dbml/parse Compiler 输出的原始 JSON 里本模块用到的部分 */
export interface DbmlRawDatabase {
  project?: { name?: string | null; database_type?: string | null; note?: { value?: string } | null } | null
  tables?: Array<{
    name: string
    schemaName?: string | null
    alias?: string | null
    headerColor?: string | null
    note?: { value?: string } | string | null
    fields: Array<{
      name: string
      type: { type_name: string }
      pk?: boolean
      unique?: boolean
      not_null?: boolean
      increment?: boolean
      dbdefault?: { type: string; value: unknown } | null
      note?: { value?: string } | string | null
    }>
    indexes?: Array<{
      name?: string | null
      columns?: Array<{ type: string; value: string }>
      type?: string
      unique?: boolean
      pk?: boolean | string
      note?: { value?: string } | string | null
    }>
  }>
  refs?: Array<{
    name?: string | null
    onDelete?: string | null
    onUpdate?: string | null
    endpoints: Array<{ relation: string; schemaName?: string | null; tableName: string; fieldNames: string[] }>
  }>
  tableGroups?: Array<{ name: string; color?: string | null; note?: { value?: string } | string | null; tables?: Array<{ name: string; schemaName?: string | null }> }>
}

export class DbmlSyntaxError extends Error {
  constructor(message: string, readonly diagnostics: DbmlDiagnostic[]) {
    super(message)
    this.name = 'DbmlSyntaxError'
  }
}

export interface DbmlDiagnostic {
  message: string
  line?: number
  column?: number
}

const noteText = (note: { value?: string } | string | null | undefined): string | undefined =>
  typeof note === 'string' ? note || undefined : note?.value || undefined

function defaultValue(value: { type: string; value: unknown } | null | undefined): string | null | undefined {
  if (!value) return undefined
  if (value.type === 'string' || value.type === 'number' || value.type === 'boolean') return String(value.value)
  /* 表达式或 NULL：保留原文，视图层用等宽字体显示 */
  return `\`${value.value}\``
}

function normalizeRefAction(value: string | null | undefined): DbmlRef['onDelete'] {
  const text = (value ?? '').trim().toLowerCase()
  if (text === 'cascade' || text === 'restrict' || text === 'no action' || text === 'set null' || text === 'set default') return text
  return undefined
}

/** 把 @dbml/parse 的 Database JSON 压成展示模型 */
export function dbmlFromRaw(db: DbmlRawDatabase): DbmlSchema {
  const groupOf = new Map<string, string>()
  for (const group of db.tableGroups ?? []) {
    for (const table of group.tables ?? []) groupOf.set(dbmlTableKey({ schema: table.schemaName ?? 'public', name: table.name }), group.name)
  }
  const schemas: DbmlSchemaInfo[] = []
  const noteSchema = (name: string) => schemas.find((item) => item.name === name)
  const tables: DbmlTable[] = (db.tables ?? []).map((table) => {
    const schema = table.schemaName ?? 'public'
    if (!noteSchema(schema)) schemas.push({ name: schema })
    return {
      schema,
      name: table.name,
      alias: table.alias || undefined,
      note: noteText(table.note),
      headerColor: table.headerColor || undefined,
      group: groupOf.get(dbmlTableKey({ schema, name: table.name })),
      columns: table.fields.map((field) => ({
        name: field.name,
        type: field.type?.type_name ?? '',
        primaryKey: field.pk || undefined,
        unique: field.unique || undefined,
        notNull: field.not_null || undefined,
        increment: field.increment || undefined,
        default: defaultValue(field.dbdefault),
        note: noteText(field.note),
      })),
      indexes: (table.indexes ?? []).map((index) => ({
        name: index.name || undefined,
        columns: (index.columns ?? []).map((column) => String(column.value)),
        unique: index.unique || undefined,
        pk: Boolean(index.pk) || undefined,
        note: noteText(index.note),
      })),
    }
  })
  const refs: DbmlRef[] = []
  /* @dbml/parse v2 的 endpoints 按书写顺序，relation 是操作符位置的编码（实测）：
   * `parent.id < child.fk` → [parent:'1', child:'*']；`child.fk > parent.id` → [child:'*', parent:'1']。
   * DBML 规范里 < / > 的箭头指向 many 侧，所以 '1' 的一端永远是父表（被引用方）。 */
  for (const ref of db.refs ?? []) {
    const [first, second] = ref.endpoints
    if (!first || !second) continue
    const firstIsParent = first.relation === '1'
    const parent = firstIsParent ? first : second
    const child = firstIsParent ? second : first
    refs.push({
      name: ref.name ?? null,
      from: { schema: parent.schemaName ?? 'public', table: parent.tableName, columns: parent.fieldNames },
      to: { schema: child.schemaName ?? 'public', table: child.tableName, columns: child.fieldNames },
      onDelete: normalizeRefAction(ref.onDelete),
      onUpdate: normalizeRefAction(ref.onUpdate),
    })
  }

  /* 单库文件里 public 排第一；多库按出现顺序 */
  const ordered = [...schemas].sort((a, b) => (a.name === 'public' ? -1 : b.name === 'public' ? 1 : 0))
  return {
    name: db.project?.name ?? null,
    dialect: db.project?.database_type ?? null,
    note: noteText(db.project?.note),
    schemas: ordered.length ? ordered : [{ name: 'public' }],
    tables,
    refs,
    tableGroups: (db.tableGroups ?? []).map((group) => ({ name: group.name, color: group.color ?? undefined, note: noteText(group.note) })),
  }
}

/** 解析 DBML 源码；编译器由调用方注入（见 DbmlCompilerLike） */
export function parseDbmlWith(compiler: DbmlCompilerLike, source: string): DbmlSchema {
  return dbmlFromRaw(compiler.compile(source))
}

/**
 * 用 @dbml/parse 的 Compiler 适配 DbmlCompilerLike；调用方负责 import 包。
 * 参数按 unknown 收，避免共享层依赖 @dbml/parse 的具体类型签名；运行时结构由下面的解构校验。
 */
export function createDbmlCompiler(parseModule: unknown): DbmlCompilerLike {
  const mod = parseModule as {
    Compiler?: new (layout: unknown) => { interpretFile(entry: unknown): { getErrors(): Array<{ diagnostic: string; nodeOrToken?: { startPos?: { line?: number; column?: number } } }>; getValue(): unknown } }
    MemoryProjectLayout?: new () => { setSource(entry: unknown, source: string): void }
    DEFAULT_ENTRY?: unknown
  }
  const { Compiler, MemoryProjectLayout, DEFAULT_ENTRY } = mod
  if (typeof Compiler !== 'function' || typeof MemoryProjectLayout !== 'function') {
    throw new Error('@dbml/parse 模块结构不符：缺少 Compiler / MemoryProjectLayout')
  }
  const entry = DEFAULT_ENTRY
  return {
    compile(source: string): DbmlRawDatabase {
      const layout = new MemoryProjectLayout()
      layout.setSource(entry, source)
      const result = new Compiler(layout).interpretFile(entry)
      const errors = result.getErrors()
      if (errors.length > 0) {
        throw new DbmlSyntaxError(
          errors[0].diagnostic,
          errors.map((error) => ({ message: error.diagnostic, line: error.nodeOrToken?.startPos?.line, column: error.nodeOrToken?.startPos?.column })),
        )
      }
      return (result.getValue() as DbmlRawDatabase | undefined) ?? {}
    },
  }
}

/* ── 序列化（中间模型 → DBML 源码） ──────────────── */

/**
 * DBML 标识符（@dbml/parse v2 实测）：中文、数字开头都可直接用；含空白、连字符或引号时必须双引号包起来。
 * 点号会被当作 schema 前缀，所以含点的名字也加引号。改规则前先用编译器跑一遍。
 */
export function dbmlIdentifier(value: string): string {
  return /^[^\s"\-.*]+$/.test(value) ? value : `"${value.replace(/"/g, '""')}"`
}

/** 单引号字符串；含单引号或换行时用 '''…''' 多行形式 */
export function dbmlString(value: string): string {
  if (!/['\n\r]/.test(value)) return `'${value}'`
  return `'''${value.replace(/'''/g, "\\'''")}'''`
}

function dbmlDefault(value: string | null | undefined): string {
  if (value === undefined || value === null || value === '') return ''
  /* 表达式（反引号包裹）保留；数字 / 布尔原样；其余按字符串 */
  if (value.startsWith('`') && value.endsWith('`')) return `default: \`${value.slice(1, -1)}\``
  if (/^-?\d+(\.\d+)?$/.test(value) || value === 'true' || value === 'false' || value === 'null') return `default: ${value}`
  return `default: ${dbmlString(value)}`
}

function dbmlColumnLine(column: DbmlColumn): string {
  const settings: string[] = []
  if (column.primaryKey) settings.push('pk')
  if (column.notNull && !column.primaryKey) settings.push('not null')
  if (column.unique && !column.primaryKey) settings.push('unique')
  if (column.increment) settings.push('increment')
  const fallback = dbmlDefault(column.default)
  if (fallback) settings.push(fallback)
  if (column.note) settings.push(`note: ${dbmlString(column.note)}`)
  const bracket = settings.length ? ` [${settings.join(', ')}]` : ''
  return `  ${dbmlIdentifier(column.name)} ${column.type || 'text'}${bracket}`
}

/** 表在 DBML 源码里的引用：非 public 库带 `schema.` 前缀（@dbml/parse v2 不支持 Schema 块，只认前缀） */
function dbmlTableRef(table: { schema: string; name: string }): string {
  return table.schema && table.schema !== 'public' ? `${dbmlIdentifier(table.schema)}.${dbmlIdentifier(table.name)}` : dbmlIdentifier(table.name)
}

/** 中间模型 → DBML。.sqlite 内省和 Agent 推送的 tables 都先压成模型再走这里，格式统一 */
export function serializeDbml(schema: DbmlSchema, options: { fileName?: string } = {}): string {
  const lines: string[] = []
  const projectName = schema.name ?? options.fileName?.replace(/\.dbml$/i, '').replace(/[^\w-]+/g, '_')
  if (projectName || schema.dialect || schema.note) {
    lines.push(`Project ${dbmlIdentifier(projectName ?? 'schema')} {`)
    if (schema.dialect) lines.push(`  database_type: ${dbmlString(schema.dialect)}`)
    if (schema.note) lines.push(`  Note: ${dbmlString(schema.note)}`)
    lines.push('}', '')
  }

  const groupOf = new Map<string, string>()
  for (const group of schema.tableGroups) {
    for (const table of schema.tables) {
      if (table.group === group.name) groupOf.set(table.name, group.name)
    }
  }

  for (const table of schema.tables) {
    const settings: string[] = []
    if (table.alias && table.alias !== table.name) settings.push(`alias: ${dbmlString(table.alias)}`)
    if (table.headerColor) settings.push(`headercolor: ${table.headerColor}`)
    lines.push(`Table ${dbmlTableRef(table)}${settings.length ? ` [${settings.join(', ')}]` : ''} {`)
    for (const column of table.columns) lines.push(dbmlColumnLine(column))
    if (table.note) {
      lines.push('')
      lines.push(`  Note: ${dbmlString(table.note)}`)
    }
    const explicitIndexes = table.indexes.filter((index) => !index.pk && (index.name || index.columns.length > 1 || (index.unique && !index.columns.some((name) => table.columns.find((column) => column.name === name)?.unique))))
    if (explicitIndexes.length) {
      lines.push('')
      lines.push('  indexes {')
      for (const index of explicitIndexes) {
        const indexSettings: string[] = []
        if (index.name) indexSettings.push(`name: ${dbmlString(index.name)}`)
        if (index.unique) indexSettings.push('unique')
        lines.push(`    (${index.columns.map(dbmlIdentifier).join(', ')})${indexSettings.length ? ` [${indexSettings.join(', ')}]` : ''}`)
      }
      lines.push('  }')
    }
    lines.push('}', '')
  }

  for (const ref of schema.refs) {
    const parent = `${dbmlTableRef({ schema: ref.from.schema, name: ref.from.table })}.${ref.from.columns.map(dbmlIdentifier).join(', ')}`
    const child = `${dbmlTableRef({ schema: ref.to.schema, name: ref.to.table })}.${ref.to.columns.map(dbmlIdentifier).join(', ')}`
    const settings: string[] = []
    if (ref.onDelete) settings.push(`delete: ${ref.onDelete}`)
    if (ref.onUpdate) settings.push(`update: ${ref.onUpdate}`)
    lines.push(`Ref${ref.name ? ` ${dbmlIdentifier(ref.name)}` : ''}: ${parent} < ${child}${settings.length ? ` [${settings.join(', ')}]` : ''}`)
  }
  if (schema.refs.length) lines.push('')

  for (const group of schema.tableGroups) {
    if (!groupOf.size) continue
    const members = schema.tables.filter((table) => table.group === group.name)
    if (members.length === 0) continue
    const settings = group.color ? ` [color: ${group.color}]` : ''
    lines.push(`TableGroup ${dbmlIdentifier(group.name)}${settings} {`)
    /* v2 编译器要求成员一行一个 */
    for (const table of members) lines.push(`  ${dbmlTableRef(table)}`)
    lines.push('}', '')
  }

  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`
}

/* ── Mermaid ER 图 ────────────────────────────── */

/** Mermaid 标识符只接受字母、数字、下划线与连字符；其余字符折叠为下划线 */
function mermaidId(value: string): string {
  const id = value.replace(/[^\w-]/g, '_')
  return /^[A-Za-z_]/.test(id) ? id : `_${id}`
}

function mermaidType(value: string): string {
  const base = value.split('(')[0].trim()
  const safe = base.replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '')
  return safe || 'unknown'
}

function mermaidQuoted(value: string | undefined): string {
  if (!value) return ''
  return ` "${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/**
 * DBML → mermaid erDiagram。
 * 关系线来自 Ref：父 ||--o{ 子；子端列覆盖子表全部主键（FK 即 PK）或有同列唯一索引时画一对一。
 */
export function dbmlToMermaid(schema: DbmlSchema, options: { compact?: boolean; schema?: string } = {}): string {
  const lines: string[] = ['erDiagram']
  /* 只看某个库：过滤表与 Ref；跨库 Ref 保留（另一端的表不在图里时由 known 过滤掉） */
  const visible = options.schema ? schema.tables.filter((table) => table.schema === options.schema) : schema.tables
  /* 可见表都在同一个库时节点只用表名（同一库内不可能重名，前缀是纯噪音）；跨库时才需要 schema 前缀区分 */
  const visibleSchemas = new Set(visible.map((table) => table.schema))
  const shortNames = visibleSchemas.size <= 1
  const ids = new Map(visible.map((table) => [tableKey(table), mermaidId(shortNames ? table.name : tableKey(table))]))
  const tableByKey = new Map(visible.map((table) => [tableKey(table), table]))
  const known = new Set(ids.keys())
  const refs = options.schema
    ? schema.refs.filter((ref) => ref.from.schema === options.schema || ref.to.schema === options.schema)
    : schema.refs

  for (const ref of refs) {
    const parentKey = refKey(ref.from)
    const childKey = refKey(ref.to)
    if (!known.has(parentKey) || !known.has(childKey)) continue
    const child = tableByKey.get(childKey)
    const childPrimaryKeys = new Set((child?.columns ?? []).filter((column) => column.primaryKey).map((column) => column.name))
    /* 同一 (子表, 父表) 的多条单列 Ref 合并成一条线，标签写全部字段 */
    const siblingRefs = refs.filter((item) => refKey(item.to) === childKey && refKey(item.from) === parentKey)
    const ownColumns = new Set(siblingRefs.flatMap((item) => item.to.columns))
    const nullable = ownColumns.size > 0 && [...ownColumns].every((name) => {
      const column = child?.columns.find((item) => item.name === name)
      return column ? column.notNull !== true && column.primaryKey !== true : false
    })
    const coversPrimaryKey = ownColumns.size > 0 && ownColumns.size === childPrimaryKeys.size && [...ownColumns].every((name) => childPrimaryKeys.has(name))
    /* 列自身标 unique（单列）或表上有同列唯一索引，都算一对一 */
    const columnUnique = [...ownColumns].every((name) => child?.columns.find((column) => column.name === name)?.unique)
    const hasUniqueIndex = columnUnique || (child?.indexes ?? []).some((index) => index.unique && index.columns.length === ownColumns.size && index.columns.every((name) => ownColumns.has(name)))
    const oneToOne = coversPrimaryKey || hasUniqueIndex
    const left = oneToOne ? '||' : nullable ? '|o' : '||'
    const right = oneToOne ? '||' : 'o{'
    lines.push(`  ${ids.get(parentKey)} ${left}--${right} ${ids.get(childKey)} :${mermaidQuoted([...ownColumns].sort().join(','))}`)
  }

  for (const table of visible) {
    const id = ids.get(tableKey(table))
    const foreignColumns = new Set(refs.filter((ref) => refKey(ref.to) === tableKey(table)).flatMap((ref) => ref.to.columns))
    /* 紧凑模式只画键列（PK / FK）：整库图要能一眼看清关系，字段细节在表结构视图看 */
    const visibleColumns = options.compact ? table.columns.filter((column) => column.primaryKey || foreignColumns.has(column.name)) : table.columns
    if (visibleColumns.length === 0) {
      lines.push(`  ${id}`)
      continue
    }
    lines.push(`  ${id} {`)
    for (const column of visibleColumns) {
      const foreign = foreignColumns.has(column.name)
      /* mermaid 属性只允许一个键标记（PK / FK / UK），同时是主键和外键时标 PK，FK 写进注释 */
      const flags: string[] = []
      if (column.primaryKey) flags.push('PK')
      else if (foreign) flags.push('FK')
      else if (column.unique) flags.push('UK')
      /* 紧凑模式（整库 ER 图）不输出注释：节点宽度由最长注释决定，带 note 会把图撑到不可读 */
      const comment = options.compact ? '' : [
        column.note,
        column.primaryKey && foreign ? 'FK' : '',
        column.notNull ? 'not null' : '',
        column.default != null && column.default !== '' ? `= ${column.default}` : '',
        column.increment ? 'auto' : '',
      ].filter(Boolean).join(' · ')
      lines.push(`    ${mermaidType(column.type)} ${mermaidId(column.name)}${flags.length ? ` ${flags.join(' ')}` : ''}${mermaidQuoted(comment)}`)
    }
    lines.push('  }')
  }
  return lines.join('\n')
}

function tableKey(table: { schema: string; name: string }): string {
  return `${table.schema}.${table.name}`
}

function refKey(endpoint: DbmlRefEndpoint): string {
  return `${endpoint.schema}.${endpoint.table}`
}
