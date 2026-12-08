import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import type { DevApiDesign, DevApiEndpoint } from '../../../shared/api-design'
import { apiDesignFromOpenApi } from '../../../shared/openapi-parse'
import { apiTagCount, apiTagPaths, buildApiTagTree, type DevApiTagNode } from '../../../shared/api-design'
import { chevronGlyph, folderSmall } from './icons'

interface Props {
  /** openapi.yaml / json 源码 */
  content: string
  onShowSource?: () => void
}

interface Parsed {
  design: DevApiDesign
  error: string | null
}

/** 字段表：三列，必填用字段名后的 `*` 标记，省掉一整列空白 */
function FieldTable({ fields }: { fields: NonNullable<DevApiEndpoint['body']>['fields'] }) {
  if (!fields || fields.length === 0) return null
  return (
    <table className="api-fields">
      <thead><tr><th>字段</th><th>类型</th><th>说明</th></tr></thead>
      <tbody>
        {fields.map((field) => (
          <tr key={field.name}>
            <td>
              <code>{field.name}</code>
              {field.required && <span className="api-required" title="必填">*</span>}
            </td>
            <td><code className="api-type">{field.type || 'string'}</code></td>
            <td>{field.description || ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

interface TagBranchProps {
  node: DevApiTagNode
  depth: number
  activeId: string | null
  collapsed: Set<string>
  onToggle: (path: string) => void
  onSelect: (id: string) => void
}

/** 递归渲染文件夹树：文件夹可折叠，接口项一行「方法 + 摘要」 */
function TagBranch({ node, depth, activeId, collapsed, onToggle, onSelect }: TagBranchProps) {
  return (
    <>
      {node.children.map((child) => {
        const isOpen = !collapsed.has(child.path)
        return (
          <div key={child.path} className="api-tree-folder" style={{ '--depth': depth } as CSSProperties}>
            <button
              type="button"
              className="api-tree-folder-head"
              aria-expanded={isOpen}
              onClick={() => onToggle(child.path)}
            >
              <svg
                className={`api-tree-chevron${isOpen ? ' open' : ''}`}
                width="12" height="12" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m9 6 6 6-6 6" />
              </svg>
              <span className="api-tree-folder-icon">{folderSmall}</span>
              <span className="api-tree-folder-name">{child.name}</span>
              <span className="api-tree-count">{apiTagCount(child)}</span>
            </button>
            {isOpen && (
              <div className="api-tree-children" style={{ '--depth': depth } as CSSProperties}>
                {/* 递归渲染子文件夹与本单位自己的接口，避免在父层重复输出 */}
                <TagBranch
                  node={child}
                  depth={depth + 1}
                  activeId={activeId}
                  collapsed={collapsed}
                  onToggle={onToggle}
                  onSelect={onSelect}
                />
              </div>
            )}
          </div>
        )
      })}
      {node.endpoints.map((endpoint) => (
        <button
          key={endpoint.id}
          type="button"
          className={`api-tree-leaf${activeId === endpoint.id ? ' active' : ''}${endpoint.deprecated ? ' deprecated' : ''}`}
          style={{ '--depth': depth } as CSSProperties}
          onClick={() => onSelect(endpoint.id)}
          title={`${endpoint.method} ${endpoint.path}`}
        >
          <span className={`api-method ${endpoint.method.toLowerCase()}`}>{endpoint.method}</span>
          <span className="api-tree-leaf-name">{endpoint.summary || endpoint.path}</span>
        </button>
      ))}
    </>
  )
}

/** 右栏：单个接口的完整说明（参数 / 请求体 / 响应） */
function EndpointDetail({ endpoint }: { endpoint: DevApiEndpoint }) {
  const params = endpoint.params ?? []
  const responses = endpoint.responses ?? []
  return (
    <div className="api-endpoint-detail">
      {/* 头部：一行方法+路径+摘要，一行标签/状态码，说明另起；不再用「标签 | 内容」两列占宽度 */}
      <header className="api-detail-card">
        <div className="api-detail-line">
          <span className={`api-method ${endpoint.method.toLowerCase()}`}>{endpoint.method}</span>
          <code className="api-path">{endpoint.path}</code>
          {endpoint.summary && <span className="api-detail-summary">{endpoint.summary}</span>}
          {endpoint.deprecated && <span className="api-deprecated">已弃用</span>}
        </div>
        {((endpoint.tags?.length ?? 0) > 0 || responses.length > 0) && (
          <div className="api-detail-meta">
            {(endpoint.tags ?? []).map((tag) => <span key={tag} className="api-tag">{tag}</span>)}
            {responses.map((response) => (
              <span key={response.status} className={`api-status ${response.status < 300 ? 'ok' : response.status < 400 ? 'redirect' : 'error'}`} title={response.description}>{response.status}</span>
            ))}
          </div>
        )}
        {endpoint.description && <p className="api-detail-desc">{endpoint.description}</p>}
      </header>

      {params.length > 0 && (
        <section className="api-section">
          <h5>参数<span className="api-count">{params.length}</span></h5>
          <table className="api-fields">
            <thead>
              <tr><th>字段</th><th>类型</th><th>说明</th></tr>
            </thead>
            <tbody>
              {params.map((param) => (
                <tr key={`${param.location}-${param.name}`}>
                  <td>
                    <code>{param.name}</code>
                    {param.required && <span className="api-required" title="必填">*</span>}
                  </td>
                  <td>
                    <code className="api-type">{param.type || 'string'}</code>
                    <span className={`api-param-in ${param.location}`}>{param.location}</span>
                  </td>
                  <td>
                    {param.description || ''}
                    {param.example && <span className="api-example">例：{param.example}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {endpoint.body && (
        <section className="api-section">
          <h5>请求体{endpoint.body.contentType && <span className="api-content-type">{endpoint.body.contentType}</span>}</h5>
          {endpoint.body.description && <p className="api-desc">{endpoint.body.description}</p>}
          <FieldTable fields={endpoint.body.fields} />
          {endpoint.body.example && <pre className="api-example-block">{endpoint.body.example}</pre>}
        </section>
      )}

      {responses.length > 0 && (
        <section className="api-section">
          <h5>响应<span className="api-count">{responses.length}</span></h5>
          {responses.map((response) => (
            <div key={response.status} className="api-response">
              <div className="api-response-head">
                <span className={`api-status ${response.status < 300 ? 'ok' : response.status < 400 ? 'redirect' : 'error'}`}>{response.status}</span>
                {response.description && <span>{response.description}</span>}
                {response.contentType && <span className="api-content-type">{response.contentType}</span>}
              </div>
              <FieldTable fields={response.fields} />
              {response.example && <pre className="api-example-block">{response.example}</pre>}
            </div>
          ))}
        </section>
      )}
    </div>
  )
}

/**
 * 知识库里 OpenAPI 文件的页面视图：左侧列接口（按 tag 分组），右侧看选中接口的详情。
 * 与 .dbml 的表结构视图同一套左右布局。
 */
export function OpenApiPreview({ content, onShowSource }: Props) {
  const [parsed, setParsed] = useState<Parsed | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  /** 已折叠的文件夹路径；默认全部展开 */
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())

  /* 解析：JSON 直接 parse；YAML 按需加载 yaml 包后再解析 */
  useEffect(() => {
    let alive = true
    setParsed(null)
    parseText(content)
      .then((doc) => { if (alive) setParsed({ design: apiDesignFromOpenApi(doc), error: null }) })
      .catch((error) => { if (alive) setParsed({ design: { endpoints: [] }, error: error instanceof Error ? error.message : String(error) }) })
    return () => { alive = false }
  }, [content])

  const design = parsed?.design
  const needle = query.trim().toLowerCase()
  const filtered = useMemo(() => {
    if (!design) return []
    if (!needle) return design.endpoints
    return design.endpoints.filter((endpoint) =>
      `${endpoint.method} ${endpoint.path} ${endpoint.summary ?? ''} ${endpoint.description ?? ''} ${(endpoint.tags ?? []).join(' ')}`.toLowerCase().includes(needle))
  }, [design, needle])

  const tree = useMemo(() => buildApiTagTree(filtered), [filtered])

  if (!parsed) return <div className="dbml-empty">正在解析…</div>
  if (parsed.error) {
    return (
      <div className="dbml-error">
        <h4>无法解析这个 OpenAPI 文件</h4>
        <p><code>{parsed.error}</code></p>
        <p className="dbml-hint">需要 openapi（3.x）或 swagger（2.0）字段，且 paths 下至少有一个操作。</p>
        <button type="button" className="btn-ghost" onClick={() => onShowSource?.()}>去源码视图修改</button>
      </div>
    )
  }

  const active = design!.endpoints.find((endpoint) => endpoint.id === selectedId)
    ?? filtered[0]
    ?? null

  return (
    <div className="api-preview">
      <div className="dbml-toolbar">
        <div className="dbml-toolbar-row">
          <span className="dbml-title">
            {design!.title || 'OpenAPI'}
            {design!.version && <span className="dbml-dialect">{design!.version}</span>}
          </span>
          <span className="dbml-stats">{design!.endpoints.length} 个接口</span>
          {design!.baseUrl && <code className="api-base-url">{design!.baseUrl}</code>}
        </div>
      </div>

      <div className="dbml-view">
        <aside className="dbml-sidebar">
          {/* 搜索框与折叠按钮同一行：省掉一整行，接口多时左栏能多看几条 */}
          <div className="dbml-sidebar-row">
            <input
              className="dbml-search"
              type="search"
              placeholder="搜索接口…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <button
              type="button"
              className="dbml-sidebar-action"
              title={collapsed.size > 0 ? '展开全部分组' : '折叠全部分组'}
              aria-label={collapsed.size > 0 ? '展开全部分组' : '折叠全部分组'}
              onClick={() => setCollapsed((current) => current.size > 0 ? new Set() : new Set(apiTagPaths(tree)))}
            >
              {chevronGlyph}
            </button>
          </div>
          {filtered.length === 0 && <div className="dbml-empty">没有匹配的接口</div>}
          <TagBranch
            node={tree}
            depth={0}
            activeId={active?.id ?? null}
            collapsed={collapsed}
            onToggle={(path) => setCollapsed((current) => {
              const next = new Set(current)
              if (next.has(path)) next.delete(path)
              else next.add(path)
              return next
            })}
            onSelect={setSelectedId}
          />
        </aside>

        <section className="dbml-main">
          {active
            ? <EndpointDetail key={active.id} endpoint={active} />
            : <div className="dbml-empty">选择左侧接口查看参数与响应</div>}
        </section>
      </div>
    </div>
  )
}

/** JSON 直接解析；YAML 时按需加载 yaml 包（渲染层 ESM 动态 import） */
async function parseText(content: string): Promise<unknown> {
  const body = content.replace(/^\uFEFF/, '').trim()
  try { return JSON.parse(body) } catch { /* 不是 JSON */ }
  const { parse } = await import('yaml')
  return parse(body)
}
