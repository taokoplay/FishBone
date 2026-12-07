import { useEffect, useMemo, useRef, useState } from 'react'
import { DbmlErView, DbmlErrorView, DbmlStructureView, type DbmlErHandle } from './DbmlViews'
import { createDbmlCompiler, DbmlSyntaxError, parseDbmlWith, dbmlTableKey, type DbmlCompilerLike, type DbmlSchema } from '../../../shared/dbml-model'

type Mode = 'structure' | 'er'

interface Props {
  /** .dbml 源码 */
  content: string
  /** 外部请求切换到源码（解析错误时「去源码视图修改」） */
  onShowSource?: () => void
}

/**
 * 知识库里 .dbml 文件的页面视图：表结构 / ER 关系图两种，源码走面板统一的源码切换。
 * @dbml/parse 约 600KB，首次打开时才动态加载。
 */
export function DbmlPreview({ content, onShowSource }: Props) {
  const [compiler, setCompiler] = useState<DbmlCompilerLike | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [mode, setMode] = useState<Mode>('structure')
  const [selected, setSelected] = useState<string | null>(null)
  /* 当前查看的库：数据库都是单库视角，多库文件默认第一个库；字段视图和 ER 图共用 */
  const [schemaFilter, setSchemaFilter] = useState<string | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  /* ER 图缩放：工具条在顶部，状态和 fit 触发都提到这里 */
  const [zoom, setZoom] = useState(1)
  const erRef = useRef<DbmlErHandle | null>(null)
  /* Esc 关闭。外部点击关闭靠容器 onBlur（焦点离开 picker 且没落回菜单内），不用全局 mousedown：合成事件顺序下会和按钮 click 互相打断 */
  useEffect(() => {
    if (!pickerOpen) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setPickerOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pickerOpen])

  useEffect(() => {
    let alive = true
    import('@dbml/parse')
      .then((module) => {
        if (!alive) return
        setCompiler(createDbmlCompiler(module))
      })
      .catch((error) => { if (alive) setLoadError(error instanceof Error ? error.message : String(error)) })
    return () => { alive = false }
  }, [])

  const parsed = useMemo(() => {
    if (!compiler) return null
    try {
      return { schema: parseDbmlWith(compiler, content), error: null }
    } catch (error) {
      return { schema: null, error: error instanceof DbmlSyntaxError ? error : new DbmlSyntaxError((error as Error).message, []) }
    }
  }, [compiler, content])

  if (loadError) return <div className="dbml-empty">无法加载 DBML 解析器：{loadError}</div>
  if (!compiler || !parsed) return <div className="dbml-empty">正在解析…</div>
  if (parsed.error) {
    const first = parsed.error.diagnostics[0]
    return <DbmlErrorView message={parsed.error.message} line={first?.line} column={first?.column} onEdit={() => onShowSource?.()} />
  }
  const { schema } = parsed
  const multiSchema = schema.schemas.length > 1
  /* 默认选中第一个库（解析后才知道有哪些库） */
  const activeSchema = schemaFilter && schema.schemas.some((item) => item.name === schemaFilter) ? schemaFilter : (schema.schemas[0]?.name ?? 'public')
  /* 当前库下的表；选中态切库后要落到该库的第一张表 */
  const scopedTables = schema.tables.filter((table) => table.schema === activeSchema)
  const scopedRefs = schema.refs.filter((ref) => ref.from.schema === activeSchema && ref.to.schema === activeSchema)
  const current = selected && scopedTables.some((table) => dbmlTableKey(table) === selected) ? selected : (scopedTables[0] ? dbmlTableKey(scopedTables[0]) : null)
  const columnCount = scopedTables.reduce((sum, table) => sum + table.columns.length, 0)
  const scopedSchema: DbmlSchema = { ...schema, tables: scopedTables, refs: scopedRefs, schemas: schema.schemas.filter((item) => item.name === activeSchema) }
  const pickSchema = (name: string) => {
    setSchemaFilter(name)
    setMode('structure')
    /* 切库后选中该库第一张表；保持字段视图而不是跳 ER */
    const first = schema.tables.find((table) => table.schema === name)
    setSelected(first ? dbmlTableKey(first) : null)
  }

  return (
    <div className="dbml-preview">
      <div className="dbml-toolbar">
        {multiSchema ? (
          <div
            className="dbml-schema-picker"
            onBlur={(event) => {
              /* relatedTarget 为 null（点到非可聚焦区域）或落在 picker 外部时关闭。
               * 延迟一帧：同一次交互里先让选项的 click 跑完，否则菜单会被先关掉、点击落空。 */
              const next = event.relatedTarget as Node | null
              if (next && event.currentTarget.contains(next)) return
              window.setTimeout(() => setPickerOpen(false), 0)
            }}
          >
            <button
              type="button"
              className="dbml-schema-current"
              aria-expanded={pickerOpen}
              onClick={() => setPickerOpen((open) => !open)}
            >
              <span className="dbml-title">{activeSchema}</span>
              {schema.dialect && <span className="dbml-dialect">{schema.dialect}</span>}
              <span className="dbml-schema-caret">▾</span>
            </button>
            {pickerOpen && (
              <div className="dbml-schema-menu" role="menu">
                {schema.schemas.map((item) => {
                  const count = schema.tables.filter((table) => table.schema === item.name).length
                  return (
                    <button
                      key={item.name}
                      type="button"
                      role="menuitemradio"
                      aria-checked={activeSchema === item.name}
                      className={activeSchema === item.name ? 'on' : ''}
                      /* 不让菜单项抢焦点：按钮不失焦，onBlur 不触发，click 就不会被关菜单打断 */
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => { pickSchema(item.name); setPickerOpen(false) }}
                    >
                      <span>{item.name}</span><small>{count} 表</small>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        ) : (
          <span className="dbml-title">
            {schema.name || activeSchema}
            {schema.dialect && <span className="dbml-dialect">{schema.dialect}</span>}
          </span>
        )}
        <span className="dbml-stats">{scopedTables.length} 表 · {columnCount} 字段{scopedRefs.length ? ` · ${scopedRefs.length} 关系` : ''}</span>
        {mode === 'er' && (
          <div className="dbml-zoom" role="group" aria-label="缩放">
            <button type="button" onClick={() => setZoom((value) => Math.max(0.25, Number((value - 0.1).toFixed(2))))} aria-label="缩小" title="缩小">−</button>
            <span>{Math.round(zoom * 100)}%</span>
            <button type="button" onClick={() => setZoom((value) => Math.min(2.5, Number((value + 0.1).toFixed(2))))} aria-label="放大" title="放大">+</button>
            <button type="button" className="dbml-zoom-fit" onClick={() => erRef.current?.fit()} title="按容器宽度缩放到整图可见">适应宽度</button>
          </div>
        )}
        <div className="kb-mode-toggle" role="group" aria-label="DBML 视图">
          <button type="button" className={mode === 'structure' ? 'on' : ''} aria-pressed={mode === 'structure'} onClick={() => setMode('structure')}>字段</button>
          <button type="button" className={mode === 'er' ? 'on' : ''} aria-pressed={mode === 'er'} onClick={() => setMode('er')}>ER 关系图</button>
        </div>
      </div>
      {schema.note && <p className="dbml-project-note">{schema.note}</p>}
      {mode === 'structure' ? (
        <DbmlStructureView schema={scopedSchema} selected={current} onSelect={setSelected} />
      ) : (
        <DbmlErView
          ref={erRef}
          schema={scopedSchema}
          zoom={zoom}
          onZoom={setZoom}
          onSelectTable={(key) => { setSelected(key); setMode('structure') }}
        />
      )}
    </div>
  )
}
