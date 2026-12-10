/**
 * 接口设计归一化（主进程侧）：Agent 通过 MCP 以 endpoints 方式推送的接口清单 → DevApiDesign。
 * OpenAPI 文档解析在 shared/openapi-parse.ts；这里再包一层 YAML 文本解析（yaml 包只在主进程加载）。
 */
import type { DevApiBody, DevApiDesign, DevApiEndpoint, DevApiField, DevApiParam, DevApiResponse } from '../../shared/api-design'
import { isKnownHttpMethod } from '../../shared/api-design'

export { apiDesignFromOpenApi, flattenSchema } from '../../shared/openapi-parse'

type Raw = Record<string, unknown>

function raw(value: unknown, label: string): Raw {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} 必须是对象`)
  return value as Raw
}
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}
function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = value.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim())
  return items.length ? [...new Set(items)] : undefined
}
function jsonText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') return value.trim() || undefined
  try { return JSON.stringify(value, null, 2) } catch { return undefined }
}
function bool(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

const PARAM_LOCATIONS = new Set(['path', 'query', 'header', 'cookie'])

function normalizeFields(value: unknown, label = 'fields', depth = 0): DevApiField[] | undefined {
  if (!Array.isArray(value)) return undefined
  if (depth > 5) return undefined
  const fields: DevApiField[] = []
  for (const [index, entry] of value.entries()) {
    const item = raw(entry, `${label}[${index}]`)
    const name = text(item.name)
    if (!name) continue
    fields.push({
      name,
      type: text(item.type),
      required: bool(item.required),
      description: text(item.description),
      children: normalizeFields(item.children, `${label}[${index}].children`, depth + 1),
    })
  }
  return fields.length ? fields : undefined
}

function normalizeParams(value: unknown): DevApiParam[] | undefined {
  if (!Array.isArray(value)) return undefined
  const params: DevApiParam[] = []
  for (const [index, entry] of value.entries()) {
    const item = raw(entry, `parameters[${index}]`)
    const name = text(item.name)
    if (!name) continue
    const location = text(item.location ?? item.in)?.toLowerCase() ?? 'query'
    if (!PARAM_LOCATIONS.has(location)) throw new Error(`parameters[${index}].location 无效：${location}（需要 path / query / header / cookie）`)
    params.push({
      name,
      location: location as DevApiParam['location'],
      type: text(item.type ?? (item.schema as Raw | undefined)?.type),
      required: bool(item.required),
      description: text(item.description),
      example: item.example === undefined || item.example === null ? undefined : String(item.example),
    })
  }
  return params.length ? params : undefined
}

function normalizeBody(value: unknown): DevApiBody | null | undefined {
  if (value === null) return null
  if (value === undefined) return undefined
  const item = raw(value, 'body')
  return {
    contentType: text(item.contentType ?? (item.content && typeof item.content === 'object' ? Object.keys(item.content as Raw)[0] : undefined)),
    schema: jsonText(item.schema),
    example: jsonText(item.example),
    description: text(item.description),
    fields: normalizeFields(item.fields),
  }
}

function normalizeResponses(value: unknown): DevApiResponse[] | undefined {
  if (!Array.isArray(value)) return undefined
  const responses = value.map((entry, index) => {
    const item = raw(entry, `responses[${index}]`)
    const status = typeof item.status === 'number' ? item.status : Number(text(item.status))
    if (!Number.isFinite(status)) throw new Error(`responses[${index}].status 无效：${String(item.status)}（需要 HTTP 状态码数字）`)
    return {
      status,
      description: text(item.description),
      contentType: text(item.contentType),
      example: jsonText(item.example),
      fields: normalizeFields(item.fields),
    }
  })
  return responses.length ? responses : undefined
}

/** Agent 推送的接口清单：`{ title?, version?, baseUrl?, endpoints: [{ method, path, summary?, ... }] }` */
export function normalizeApiDesign(input: unknown): DevApiDesign {
  const source = raw(input, '接口设计')
  if (!Array.isArray(source.endpoints) || source.endpoints.length === 0) throw new Error('接口设计需要 endpoints 数组，且至少包含一个接口')
  const endpoints = source.endpoints.map((entry, index) => {
    const item = raw(entry, `endpoints[${index}]`)
    const method = text(item.method)?.toUpperCase()
    if (!method || !isKnownHttpMethod(method)) throw new Error(`endpoints[${index}] 的 method 无效：${String(item.method)}（需要 GET/POST/PUT/PATCH/DELETE 等）`)
    let path = text(item.path) ?? text(item.url) ?? ''
    if (!path) throw new Error(`endpoints[${index}] 缺少 path`)
    if (!path.startsWith('/')) path = `/${path}`
    const tags = stringArray(item.tags)
    return {
      id: `${method} ${path}`,
      method,
      path,
      summary: text(item.summary ?? item.title ?? item.name),
      description: text(item.description),
      tags,
      deprecated: bool(item.deprecated),
      params: normalizeParams(item.params ?? item.parameters),
      body: normalizeBody(item.body ?? item.requestBody),
      responses: normalizeResponses(item.responses),
    }
  })
  const seen = new Set<string>()
  for (const endpoint of endpoints) {
    if (seen.has(endpoint.id)) throw new Error(`接口重复：${endpoint.id}`)
    seen.add(endpoint.id)
  }
  return {
    title: text(source.title),
    version: text(source.version),
    baseUrl: text(source.baseUrl),
    endpoints,
  }
}

/** OpenAPI 文本（JSON 或 YAML）→ 文档对象；yaml 包在主进程加载 */
export function parseOpenApiText(source: string): unknown {
  const body = source.replace(/^\uFEFF/, '').trim()
  if (!body) throw new Error('OpenAPI 内容为空')
  try { return JSON.parse(body) } catch { /* 不是 JSON，按 YAML 解析 */ }
  try {
    const { parse } = require('yaml') as typeof import('yaml')
    return parse(body)
  } catch (error) {
    throw new Error(`OpenAPI 文档解析失败：${(error as Error).message}`)
  }
}
