import { useEffect, useMemo, useState } from 'react'
import type { DevApiDesign, DevApiEndpoint } from '../../../shared/api-design'
import { apiDesignFromOpenApi } from '../../../shared/openapi-parse'

interface Props {
  /** openapi.yaml / json 源码 */
  content: string
  onShowSource?: () => void
}

interface Parsed {
  design: DevApiDesign
  error: string | null
}

function FieldTable({ fields }: { fields: NonNullable<DevApiEndpoint['body']>['fields'] }) {
  if (!fields || fields.length === 0) return null
  return (
    <table className="api-fields">
      <thead><tr><th>字段</th><th>类型</th><th>必填</th><th>说明</th></tr></thead>
      <tbody>
        {fields.map((field) => (
          <tr key={field.name}>
            <td><code>{field.name}</code></td>
            <td><code className="api-type">{field.type || 'string'}</code></td>
            <td>{field.required ? '是' : ''}</td>
            <td>{field.description || ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** 右栏：单个接口的完整说明（参数 / 请求体 / 响应） */
function EndpointDetail({ endpoint }: { endpoint: DevApiEndpoint }) {
  const params = endpoint.params ?? []
  return (
    <div className="api-endpoint-detail">
      <header className="api-detail-head">
        <div className="api-detail-title">
          <span className={`api-method ${endpoint.method.toLowerCase()}`}>{endpoint.method}</span>
          <code className="api-path">{endpoint.path}</code>
          {endpoint.deprecated && <span className="api-deprecated">已弃用</span>}
        </div>
        {endpoint.summary && <p className="api-detail-summary">{endpoint.summary}</p>}
        <div className="api-detail-meta">
          {(endpoint.tags ?? []).slice(0, 1).map((tag) => <span key={tag} className="api-tag">{tag}</span>)}
          {(endpoint.responses ?? []).slice(0, 4).map((response) => (
            <span key={response.status} className={`api-status ${response.status < 300 ? 'ok' : response.status < 400 ? 'redirect' : 'error'}`}>{response.status}</span>
          ))}
        </div>
      </header>

      {endpoint.description && <p className="api-desc">{endpoint.description}</p>}

      {params.length > 0 && (
        <section className="api-section">
          <h5>参数<span className="api-count">{params.length}</span></h5>
          <table className="api-fields">
            <thead><tr><th>字段</th><th>位置</th><th>类型</th><th>必填</th><th>说明</th></tr></thead>
            <tbody>
              {params.map((param) => (
                <tr key={`${param.location}-${param.name}`}>
                  <td><code>{param.name}</code></td>
                  <td><span className={`api-param-in ${param.location}`}>{param.location}</span></td>
                  <td><code className="api-type">{param.type || 'string'}</code></td>
                  <td>{param.required ? '是' : ''}</td>
                  <td>{param.description || ''}{param.example ? <span className="api-example">例：{param.example}</span> : null}</td>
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

      <section className="api-section">
        <h5>响应<span className="api-count">{(endpoint.responses ?? []).length}</span></h5>
        {(endpoint.responses ?? []).map((response) => (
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

  const groups = useMemo(() => {
    const map = new Map<string, DevApiEndpoint[]>()
    for (const endpoint of filtered) {
      const tag = (endpoint.tags && endpoint.tags[0]) || '默认'
      const bucket = map.get(tag)
      if (bucket) bucket.push(endpoint)
      else map.set(tag, [endpoint])
    }
    return map
  }, [filtered])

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
        <span className="dbml-title">
          {design!.title || 'OpenAPI'}
          {design!.version && <span className="dbml-dialect">{design!.version}</span>}
        </span>
        <span className="dbml-stats">{design!.endpoints.length} 个接口</span>
        {design!.baseUrl && <code className="api-base-url">{design!.baseUrl}</code>}
      </div>

      <div className="dbml-view">
        <aside className="dbml-sidebar">
          <input
            className="dbml-search"
            type="search"
            placeholder="搜索接口…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {groups.size === 0 && <div className="dbml-empty">没有匹配的接口</div>}
          {Array.from(groups, ([tag, endpoints]) => (
            <div key={tag} className="dbml-group">
              <div className="dbml-group-title">
                {tag}<span className="dbml-table-meta">{endpoints.length}</span>
              </div>
              {endpoints.map((endpoint) => {
                const isActive = active?.id === endpoint.id
                return (
                  <button
                    key={endpoint.id}
                    type="button"
                    className={`api-item${isActive ? ' active' : ''}${endpoint.deprecated ? ' deprecated' : ''}`}
                    onClick={() => setSelectedId(endpoint.id)}
                    title={`${endpoint.method} ${endpoint.path}${endpoint.summary ? ` · ${endpoint.summary}` : ''}`}
                  >
                    <span className={`api-method ${endpoint.method.toLowerCase()}`}>{endpoint.method}</span>
                    <span className="api-item-text">
                      <code className="api-path">{endpoint.path}</code>
                      {endpoint.summary && <span className="api-summary">{endpoint.summary}</span>}
                    </span>
                  </button>
                )
              })}
            </div>
          ))}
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
