import { createContext, forwardRef, useContext, useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react'
import type { DbmlSchema, DbmlTable } from '../../../shared/dbml-model'
import { dbmlToMermaid, dbmlTableKey } from '../../../shared/dbml-model'
import { MermaidDiagram } from '../common/MermaidDiagram'

/* ── 表间跳转：Ref 行与 ER 图共用 ───────────────── */

const NavigateContext = createContext<(tableName: string) => void>(() => {})

/** Mermaid ER 图节点 id 的生成规则与 dbmlToMermaid 一致（非 [A-Za-z0-9_-] 折叠成 _，数字开头补前缀） */
function mermaidNodeId(value: string): string {
  const id = value.replace(/[^\w-]/g, '_')
  return /^[A-Za-z_]/.test(id) ? id : `_${id}`
}

/** 从 mermaid 节点 id 反查表 key（`schema.name`）；折叠后可能重名，取第一个匹配 */
/** 从节点 id 反查表 key：可见表同库时节点名是表名，跨库时带 schema 前缀 */
function tableKeyFromNodeId(schema: DbmlSchema, nodeId: string): string | null {
  const shortNames = new Set(schema.tables.map((table) => table.schema)).size <= 1
  const table = schema.tables.find((item) => mermaidNodeId(shortNames ? item.name : dbmlTableKey(item)) === nodeId)
  return table ? dbmlTableKey(table) : null
}

/* ── 表结构视图 ───────────────────────────────── */

interface StructureProps {
  schema: DbmlSchema
  /** 选中的表 key（`schema.name`） */
  selected: string | null
  onSelect: (key: string) => void
  /** 右侧表导航是否展开：与 Markdown 文档导航同一套显隐开关 */
  outlineOpen?: boolean
  /** 点卡片右上角收起表导航 */
  onHideOutline?: () => void
}

const foreignColumnCache = new WeakMap<DbmlSchema, Map<string, Set<string>>>()

function foreignColumnsOf(schema: DbmlSchema): Map<string, Set<string>> {
  let cache = foreignColumnCache.get(schema)
  if (!cache) {
    cache = new Map()
    for (const ref of schema.refs) {
      const key = dbmlTableKey(ref.to)
      const set = cache.get(key) ?? new Set<string>()
      for (const column of ref.to.columns) set.add(column)
      cache.set(key, set)
    }
    foreignColumnCache.set(schema, cache)
  }
  return cache
}

/** 单表字段表 + 右侧表导航（与 Markdown 文档导航同一套观感，表多时按分组滚动） */
export function DbmlStructureView({ schema, selected, onSelect, outlineOpen = true, onHideOutline }: StructureProps) {
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const filtered = needle
    ? schema.tables.filter((table) => `${table.schema} ${table.name} ${table.alias ?? ''} ${table.note ?? ''}`.toLowerCase().includes(needle))
    : schema.tables
  const grouped = useMemo(() => groupByTableGroup(schema, filtered), [schema, filtered])
  const table = schema.tables.find((item) => dbmlTableKey(item) === selected) ?? null
  const foreignMap = useMemo(() => foreignColumnsOf(schema), [schema])

  return (
    <div className="dbml-view">
      <section className="dbml-main">
        {table ? (
          <NavigateContext.Provider value={onSelect}>
            <DbmlTableDetail schema={schema} table={table} foreign={foreignMap.get(dbmlTableKey(table)) ?? new Set()} />
          </NavigateContext.Provider>
        ) : (
          <div className="dbml-empty">{schema.tables.length === 0 ? '这个 .dbml 文件里没有表' : '从右侧表导航选一张表查看字段'}</div>
        )}
      </section>

      {/* 收起后整张卡片不渲染（flex 容器里的 hidden 属性会被 display:flex 覆盖） */}
      {outlineOpen && (
        <aside className="kb-outline dbml-outline" aria-label="表导航">
          <div className="kb-outline-head">
            <span>表导航</span>
            <span className="kb-outline-count">{filtered.length}</span>
            {onHideOutline && (
              <button
                type="button"
                className="kb-outline-collapse"
                title="隐藏表导航"
                aria-label="隐藏表导航"
                onClick={onHideOutline}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m6 15 6-6 6 6" />
                </svg>
              </button>
            )}
          </div>
          <div className="dbml-outline-search">
            <input
              className="dbml-search"
              type="search"
              placeholder="搜索表…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <nav className="kb-outline-list">
            {grouped.map(([group, tables]) => (
              <div key={group || '__none'} className="dbml-outline-group">
                {group && <div className="dbml-outline-group-title">{group}</div>}
                {tables.map((item) => {
                  const key = dbmlTableKey(item)
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`dbml-nav-item${key === selected ? ' active' : ''}`}
                      onClick={() => onSelect(key)}
                      title={item.note || (item.alias ? `${item.name} · ${item.alias}` : item.name)}
                    >
                      {/* 清单只显示真实表名：中文名会增加一列噪音，放表头标签里就够了 */}
                      <span className="dbml-table-name">{item.name}</span>
                      <span className="dbml-table-meta">{item.columns.length}</span>
                    </button>
                  )
                })}
              </div>
            ))}
            {filtered.length === 0 && <div className="dbml-empty">没有匹配的表</div>}
          </nav>
        </aside>
      )}
    </div>
  )
}

/**
 * 表的中文名：只认 DBML 的 alias（`Table books as 书架表`）。
 * 不从 Note 里猜——Note 是简介，不是名字。
 */
function displayAlias(table: DbmlTable): string | null {
  return table.alias && table.alias !== table.name ? table.alias : null
}

/** 左侧表清单按 TableGroup 分组（按声明顺序，未分组放最后）；库由上层筛选，单库视角不需要再分层 */
function groupByTableGroup(schema: DbmlSchema, tables: DbmlTable[]): Array<[string, DbmlTable[]]> {
  const buckets = new Map<string, DbmlTable[]>()
  for (const table of tables) {
    const key = table.group ?? ''
    const bucket = buckets.get(key)
    if (bucket) bucket.push(table)
    else buckets.set(key, [table])
  }
  const ordered: Array<[string, DbmlTable[]]> = []
  for (const group of schema.tableGroups) {
    const bucket = buckets.get(group.name)
    if (bucket) { ordered.push([group.name, bucket]); buckets.delete(group.name) }
  }
  for (const [name, bucket] of buckets) ordered.push([name, bucket])
  return ordered
}

interface DetailProps {
  schema: DbmlSchema
  table: DbmlTable
  foreign: Set<string>
}

function DbmlTableDetail({ schema, table, foreign }: DetailProps) {
  const navigate = useContext(NavigateContext)
  const key = dbmlTableKey(table)
  const outgoing = schema.refs.filter((ref) => dbmlTableKey(ref.to) === key)
  const incoming = schema.refs.filter((ref) => dbmlTableKey(ref.from) === key)
  return (
    <>
      <header className="dbml-table-header">
        <div className="dbml-table-title">
          {/* 中文名（alias）做主标题、物理表名做副标题；Table Note 作为简介跟在下面 */}
          <h3>
            {/* 表名做主标题；alias 做标签（与「PK / NN」同一套视觉语言），没有 alias 就只显示表名 */}
            <span className={displayAlias(table) ? 'dbml-table-name-main' : 'dbml-table-name-main dbml-table-name-main--solo'}>{table.name}</span>
            {displayAlias(table) && <span className="dbml-table-tag">{displayAlias(table)}</span>}
          </h3>
          {table.note && <p className="dbml-table-note">{table.note}</p>}
        </div>
        <span className="dbml-count">{table.columns.length} 字段</span>
      </header>
      <table className="dbml-columns">
        <thead>
          <tr><th>字段</th><th>类型</th><th>键</th><th>默认值</th><th>说明</th></tr>
        </thead>
        <tbody>
          {table.columns.map((column) => (
            <tr key={column.name}>
              <td><code>{column.name}</code></td>
              <td><code className="dbml-type">{column.type}</code></td>
              <td className="dbml-keys">
                {column.primaryKey && <span className="dbml-key pk">PK</span>}
                {foreign.has(column.name) && <span className="dbml-key fk">FK</span>}
                {column.unique && !column.primaryKey && <span className="dbml-key uk">UK</span>}
                {column.notNull && !column.primaryKey && <span className="dbml-key nn">NN</span>}
                {column.increment && <span className="dbml-key inc">AI</span>}
              </td>
              <td className="dbml-default">{column.default ?? ''}</td>
              <td className="dbml-note">{column.note || ''}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {(outgoing.length > 0 || incoming.length > 0) && (
        <div className="dbml-relations">
          <h4>关联</h4>
          {outgoing.map((ref, index) => (
            <button key={`o${index}`} type="button" className="dbml-ref" onClick={() => navigate(dbmlTableKey(ref.from))}>
              <span className="dbml-ref-arrow">→</span>
              <code>{ref.to.columns.join(', ')}</code>
              <span className="dbml-ref-text">引用</span>
              <code className="dbml-ref-target">{ref.from.table}</code>
              <code>.{ref.from.columns.join(', ')}</code>
              {ref.onDelete && ref.onDelete !== 'no action' && <span className="dbml-ref-action">删除 {ref.onDelete}</span>}
            </button>
          ))}
          {incoming.map((ref, index) => (
            <button key={`i${index}`} type="button" className="dbml-ref incoming" onClick={() => navigate(dbmlTableKey(ref.to))}>
              <span className="dbml-ref-arrow">←</span>
              <code className="dbml-ref-target">{ref.to.table}</code>
              <code>.{ref.to.columns.join(', ')}</code>
              <span className="dbml-ref-text">引用本表</span>
              {ref.onDelete && ref.onDelete !== 'no action' && <span className="dbml-ref-action">删除 {ref.onDelete}</span>}
            </button>
          ))}
        </div>
      )}

      {table.indexes.length > 0 && (
        <div className="dbml-indexes">
          <h4>索引</h4>
          {table.indexes.map((index, indexNumber) => (
            <div key={indexNumber} className="dbml-index">
              <code>{index.name || `(${index.columns.join(', ')})`}</code>
              <span>({index.columns.join(', ')})</span>
              {index.unique && <span className="dbml-key uk">唯一</span>}
              {index.note && <span className="dbml-note">{index.note}</span>}
            </div>
          ))}
        </div>
      )}
    </>
  )
}

/* ── ER 关系图 ───────────────────────────────── */

export interface DbmlErHandle {
  /** 按容器宽度把图缩到「整图可见」 */
  fit: () => void
}

interface ErProps {
  schema: DbmlSchema
  zoom: number
  onZoom: (zoom: number) => void
  onSelectTable?: (key: string) => void
}

/**
 * ER 关系图。缩放状态由父组件持有（工具条在顶部，和「字段 / ER 关系图」同一行），
 * 通过 ref 暴露 fit：容器尺寸只有这里能量。
 */
export const DbmlErView = forwardRef<DbmlErHandle, ErProps>(function DbmlErView({ schema, zoom, onZoom, onSelectTable }, ref) {
  const source = useMemo(() => dbmlToMermaid(schema, { compact: true }), [schema])
  const containerRef = useRef<HTMLDivElement | null>(null)

  /** 按容器宽度把图缩到「整图可见」；Mermaid 异步渲染，所以要等 onRendered 回调再量 */
  const fit = useCallback(() => {
    const container = containerRef.current
    if (!container) return
    const svg = container.querySelector('svg')
    /* Mermaid 的 SVG 是 viewBox + 100% 宽，自然宽度要从 viewBox 取 */
    const viewBox = svg?.getAttribute('viewBox')?.split(/[\s,]+/).map(Number)
    const width = viewBox && viewBox.length === 4 && viewBox[2] > 0 ? viewBox[2] : svg?.clientWidth ?? 0
    if (!width) return
    const next = Math.min(1, (container.clientWidth - 32) / width)
    onZoom(Math.max(0.25, Number(next.toFixed(2))))
  }, [onZoom])

  useImperativeHandle(ref, () => ({ fit }), [fit])

  return (
    <div className="dbml-er-wrap">
      <div
        ref={containerRef}
        className="dbml-er"
        onWheel={(event) => {
          if (!event.ctrlKey && !event.metaKey) return
          event.preventDefault()
          const delta = event.deltaY > 0 ? -0.08 : 0.08
          onZoom(Math.min(2.5, Math.max(0.25, Number((zoom + delta).toFixed(2)))))
        }}
      >
        <div className="dbml-er-canvas" style={{ transform: `scale(${zoom})` }}>
          {schema.tables.length === 0 && <div className="dbml-empty">没有表</div>}
          {schema.tables.length > 0 && schema.refs.length === 0 && (
            <div className="dbml-hint">没有 Ref，ER 图只有孤立的表。在源码里加 <code>Ref: parent.id &lt; child.parent_id</code> 画关系线</div>
          )}
          {schema.tables.length > 0 && (
            <MermaidDiagram
              source={source}
              onRendered={fit}
              onNodeClick={onSelectTable ? (nodeId) => {
                const key = tableKeyFromNodeId(schema, nodeId)
                if (key) onSelectTable(key)
              } : undefined}
            />
          )}
        </div>
      </div>
    </div>
  )
})

/* ── 解析错误 ───────────────────────────────── */

export function DbmlErrorView({ message, line, column, onEdit }: { message: string; line?: number; column?: number; onEdit: () => void }) {
  return (
    <div className="dbml-error">
      <h4>无法解析这个 .dbml 文件</h4>
      <p>
        <code>{message}</code>
        {line != null && <>（第 {line} 行{column != null ? `，第 ${column} 列` : ''}）</>}
      </p>
      <p className="dbml-hint">常见原因：表名含空格或连字符却没用双引号包起来；字段之间缺少换行；Ref 写在不存在的表上；同一对端点写了两条 Ref。</p>
      <button type="button" className="btn-ghost" onClick={onEdit}>去源码视图修改</button>
    </div>
  )
}
