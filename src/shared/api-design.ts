/**
 * 接口设计中间模型：知识库里的 OpenAPI 文件（*.openapi.yaml / json）解析后的结构，
 * 以及 Agent 通过 MCP 以 endpoints 方式推送的接口清单。供接口视图与 Mermaid 生成共用。
 */

export type DevParamLocation = 'path' | 'query' | 'header' | 'cookie'
export type DevHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS' | 'TRACE' | 'CONNECT'

export interface DevApiParam {
  name: string
  location: DevParamLocation
  type?: string
  required?: boolean
  description?: string
  example?: string
}

export interface DevApiField {
  name: string
  type?: string
  required?: boolean
  description?: string
}

export interface DevApiBody {
  contentType?: string
  /** JSON Schema（字符串化）或字段说明 */
  schema?: string
  example?: string
  description?: string
  /** 从 schema.properties 摊平的一层字段，列表展示用 */
  fields?: DevApiField[]
}

export interface DevApiResponse {
  status: number
  description?: string
  contentType?: string
  /** JSON Schema（字符串化）或示例 */
  example?: string
  fields?: DevApiField[]
}

export interface DevApiEndpoint {
  /** method + path 的稳定标识，由归一化生成，供列表 key 与定位 */
  id: string
  method: DevHttpMethod | string
  path: string
  summary?: string
  description?: string
  tags?: string[]
  deprecated?: boolean
  params?: DevApiParam[]
  body?: DevApiBody | null
  responses?: DevApiResponse[]
}

export interface DevApiDesign {
  title?: string
  version?: string
  baseUrl?: string
  endpoints: DevApiEndpoint[]
}


const HTTP_METHODS: ReadonlySet<string> = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'TRACE', 'CONNECT'])

export const DEV_HTTP_METHODS: readonly DevHttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
export const DEV_HTTP_METHOD_LABELS: Readonly<Record<string, string>> = {
  GET: '查', POST: '增', PUT: '改', PATCH: '改', DELETE: '删', HEAD: '头', OPTIONS: '选项', TRACE: '追', CONNECT: '连',
}

export function isKnownHttpMethod(value: string): value is DevHttpMethod {
  return HTTP_METHODS.has(value.toUpperCase())
}

/** Mermaid 标识符只接受字母、数字、下划线与连字符；其余字符折叠为下划线 */
function mermaidId(value: string): string {
  const id = value.replace(/[^\w-]/g, '_')
  return /^[A-Za-z_]/.test(id) ? id : `_${id}`
}

/** 属性类型去掉括号参数（VARCHAR(255) → VARCHAR），避免 DECIMAL(10,2) 的逗号破坏语法 */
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
 * 把接口设计转成 mermaid flowchart：按 tag 分组，节点是 METHOD path。
 * 接口多时图会很宽，界面里只做可选视图。
 */
export function apiDesignToMermaid(design: DevApiDesign): string {
  const groups = new Map<string, DevApiEndpoint[]>()
  for (const endpoint of design.endpoints) {
    const tag = (endpoint.tags && endpoint.tags[0]) || '默认'
    const bucket = groups.get(tag)
    if (bucket) bucket.push(endpoint)
    else groups.set(tag, [endpoint])
  }
  const lines: string[] = ['flowchart LR']
  let index = 0
  for (const [tag, endpoints] of groups) {
    const groupId = mermaidId(`g_${tag}`)
    lines.push(`  subgraph ${groupId}["${tag}"]`)
    for (const endpoint of endpoints) {
      const nodeId = `n${index++}`
      const label = `${endpoint.method} ${endpoint.path}`.replace(/"/g, "'")
      lines.push(`    ${nodeId}["${label}"]`)
    }
    lines.push('  end')
  }
  return lines.join('\n')
}
