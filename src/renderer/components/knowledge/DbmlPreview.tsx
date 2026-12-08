import { createPortal } from 'react-dom'
import { useEffect, useMemo, useRef, useState } from 'react'
import { DbmlErView, DbmlErrorView, DbmlStructureView, type DbmlErHandle } from './DbmlViews'
import { outlineGlyph } from './icons'
import { createDbmlCompiler, DbmlSyntaxError, parseDbmlWith, dbmlTableKey, type DbmlCompilerLike, type DbmlSchema } from '../../../shared/dbml-model'

type Mode = 'structure' | 'er'

interface Props {
  /** .dbml 源码 */
  content: string
  /** 外部请求切换到源码（解析错误时「去源码视图修改」） */
  onShowSource?: () => void
  /** 二级视图（字段 / ER）；不传时用组件内状态 */
  designView?: string
  onDesignViewChange?: (view: string) => void
  /** 当前库（受控）；不传时用组件内状态 */
  schemaName?: string | null
  onSchemaNameChange?: (name: string) => void
  /**
   * 面板头部留给库选择器的位置：
   * - 不传（undefined）：留在工具条最前，其他调用方不受影响；
   * - 传元素：用 portal 抬到标题行；
   * - 传 null：头部没位置（如源码视图），库选择器不渲染。
   */
  headerSlot?: HTMLElement | null
  /** 面板头部留给「表导航」开关的位置：传了就进标题行，与全屏 / 更多同一排 */
  actionSlot?: HTMLElement | null
  /** 视图是否在前台：源码视图下仍挂载但隐藏，此时收起只属于可视视图的控件（表导航开关） */
  active?: boolean
}

/**
 * 知识库里 .dbml 文件的页面视图：表结构 / ER 关系图两种，源码走面板统一的源码切换。
 * @dbml/parse 约 600KB，首次打开时才动态加载。
 */
export function DbmlPreview({
  content, onShowSource, designView, onDesignViewChange, schemaName, onSchemaNameChange, headerSlot, actionSlot, active = true,
}: Props) {
  const [compiler, setCompiler] = useState<DbmlCompilerLike | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  /* 二级视图：受控于面板（按钮在工具条上），组件内留一份本地状态兜底 */
  const [innerMode, setInnerMode] = useState<Mode>('structure')
  const mode: Mode = designView === 'er' || designView === 'structure' ? designView : innerMode
  const setMode = (next: Mode) => { setInnerMode(next); onDesignViewChange?.(next) }
  const [selected, setSelected] = useState<string | null>(null)
  /* 右侧表导航显隐：独立的开关偏好（不跟 Markdown 文档导航共用，两种页面各自记住），收起后字段表占满宽度 */
  const [outlineOpen, setOutlineOpen] = useState(() => localStorage.getItem('fb.dbmlOutlineOpen') !== '0')
  useEffect(() => { localStorage.setItem('fb.dbmlOutlineOpen', outlineOpen ? '1' : '0') }, [outlineOpen])
  /* 当前查看的库（解析后才知道有哪些库）：默认取第一个；受控值优先，面板靠它在源码视图里定位 */
  const [innerSchema, setInnerSchema] = useState<string | null>(null)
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
  /* 默认选中第一个库（解析后才知道有哪些库）。
   * 面板传了 onSchemaNameChange 就是受控：以它的值为准（换文件时会置空），
   * 不被组件内残留的旧库名干扰；否则用本地状态 */
  const wantedSchema = onSchemaNameChange ? schemaName : innerSchema
  const activeSchema = wantedSchema && schema.schemas.some((item) => item.name === wantedSchema)
    ? wantedSchema
    : (schema.schemas[0]?.name ?? 'public')
  /* 当前库下的表；选中态切库后要落到该库的第一张表 */
  const scopedTables = schema.tables.filter((table) => table.schema === activeSchema)
  const scopedRefs = schema.refs.filter((ref) => ref.from.schema === activeSchema && ref.to.schema === activeSchema)
  const current = selected && scopedTables.some((table) => dbmlTableKey(table) === selected) ? selected : (scopedTables[0] ? dbmlTableKey(scopedTables[0]) : null)
  const columnCount = scopedTables.reduce((sum, table) => sum + table.columns.length, 0)
  const scopedSchema: DbmlSchema = { ...schema, tables: scopedTables, refs: scopedRefs, schemas: schema.schemas.filter((item) => item.name === activeSchema) }
  const pickSchema = (name: string) => {
    setInnerSchema(name)
    onSchemaNameChange?.(name)
    setMode('structure')
    /* 切库后选中该库第一张表；保持字段视图而不是跳 ER */
    const first = schema.tables.find((table) => table.schema === name)
    setSelected(first ? dbmlTableKey(first) : null)
  }
  /* 表导航开关：与 Markdown 文档头的导航按钮同款图标；只在字段视图有意义，源码视图下不出现 */
  const outlineToggle = active && mode === 'structure' ? (
    <button
      type="button"
      className="dbml-outline-toggle"
      title={outlineOpen ? '隐藏表导航' : '显示表导航'}
      aria-label="表导航"
      aria-pressed={outlineOpen}
      onClick={() => setOutlineOpen((open) => !open)}
    >
      {outlineGlyph}
    </button>
  ) : null

  /* 选择数据库：多库文件可切换，单库文件只展示同名胶囊。放在文档头部（标题行），与两个视图切换分层 */
  const schemaPicker = multiSchema
    ? (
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
          title={`当前数据库 ${activeSchema}${schema.dialect ? ` · ${schema.dialect}` : ''}（点击切换）`}
          onClick={() => setPickerOpen((open) => !open)}
        >
          <span className="dbml-title">{activeSchema}</span>
          {schema.dialect && <span className="dbml-dialect">{schema.dialect}</span>}
          <span className="dbml-schema-caret" aria-hidden="true" />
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
    )
    /* 单库文件没有可选的库，但位置和尺寸要和多库时一致：否则切文件时标题行的按钮会左右挪 */
    : (
      <span
        className="dbml-schema-current dbml-schema-static"
        title={`当前数据库 ${schema.name || activeSchema}${schema.dialect ? ` · ${schema.dialect}` : ''}`}
      >
        <span className="dbml-title">{schema.name || activeSchema}</span>
        {schema.dialect && <span className="dbml-dialect">{schema.dialect}</span>}
      </span>
    )

  return (
    <div className="dbml-preview">
      {/* 工具条只负责对称留白与分隔线，横向排布交给内层单行容器 */}
      <div className="dbml-toolbar">
        <div className="dbml-toolbar-row">
          {/* 库选择器：面板给了头部挂载点就抬上去，否则留在工具条最前 */}
          {headerSlot !== undefined
            ? (headerSlot ? createPortal(schemaPicker, headerSlot) : null)
            : schemaPicker}
          {/* 左侧：二级视图切换（字段 / ER 关系图） */}
          <div className="kb-mode-toggle" role="group" aria-label="DBML 视图">
            <button type="button" className={mode === 'structure' ? 'on' : ''} aria-pressed={mode === 'structure'} onClick={() => setMode('structure')}>字段</button>
            <button type="button" className={mode === 'er' ? 'on' : ''} aria-pressed={mode === 'er'} onClick={() => setMode('er')}>ER 关系图</button>
          </div>
          {/* 表导航开关：面板给了挂载点就进标题行，否则留在工具条 */}
          {actionSlot !== undefined
            ? (actionSlot ? createPortal(outlineToggle, actionSlot) : null)
            : outlineToggle}
          {/* 右侧：统计垫底（margin-left: auto），ER 模式下再挂缩放 */}
          <span className="dbml-stats">{scopedTables.length} 表 · {columnCount} 字段{scopedRefs.length ? ` · ${scopedRefs.length} 关系` : ''}</span>
          {mode === 'er' && (
            <div className="dbml-zoom" role="group" aria-label="缩放">
              <button type="button" onClick={() => setZoom((value) => Math.max(0.25, Number((value - 0.1).toFixed(2))))} aria-label="缩小" title="缩小">−</button>
              <span>{Math.round(zoom * 100)}%</span>
              <button type="button" onClick={() => setZoom((value) => Math.min(2.5, Number((value + 0.1).toFixed(2))))} aria-label="放大" title="放大">+</button>
              <button type="button" className="dbml-zoom-fit" onClick={() => erRef.current?.fit()} title="按容器宽度缩放到整图可见">适应宽度</button>
            </div>
          )}
        </div>
      </div>
      {/* 文件级说明不进视图：DBML 只负责结构，跨表约定写 Markdown 文档 */}
      {mode === 'structure' ? (
        <DbmlStructureView
          schema={scopedSchema}
          selected={current}
          onSelect={setSelected}
          outlineOpen={outlineOpen}
          onHideOutline={() => setOutlineOpen(false)}
        />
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
