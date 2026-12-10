/**
 * OpenAPI 3.x / Swagger 2.0 → DevApiDesign：$ref 解析、schema 摊平、参数与响应归一化。
 * 纯函数，不依赖 yaml 包；主进程和渲染层都用，文本解析（YAML）由调用方先转成对象。
 */
import type { DevApiBody, DevApiDesign, DevApiEndpoint, DevApiField, DevApiParam, DevApiResponse } from './api-design'
import { isKnownHttpMethod } from './api-design'

/* ── 识别：决定知识库把某个 yaml/json 当接口文档还是普通源码 ── */

/** yaml / json 才可能是接口文档载体（其余扩展名即使正文像 OpenAPI 也不进接口视图） */
function isApiCarrier(path: string): boolean {
  return /\.(?:ya?ml|json)$/i.test(path.split('/').pop() ?? '')
}

/** 文件名是否像接口文档：*.openapi.yaml / openapi.json / swagger.yml */
export function isOpenApiFilePath(path: string): boolean {
  return isApiCarrier(path) && /(?:^|[./_-])(?:openapi|swagger)(?:[./_-]|$)/i.test(path.split('/').pop() ?? '')
}

/**
 * 内容探测：YAML 顶层 `openapi:` / `swagger:`，或 JSON 首层键即 openapi / swagger。
 * 只看文件头：正文里出现的同名字段（如某张表的列）不算接口文档。
 */
export function looksLikeOpenApiSource(source: string | null | undefined): boolean {
  if (!source) return false
  const head = source.slice(0, 8192).replace(/^\uFEFF/, '')
  /* JSON 只认首层键：正文深处的同名键不算；JSON 本身不合法就不给接口视图 */
  if (/^\s*\{/.test(head)) {
    try {
      const parsed: unknown = JSON.parse(source)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false
      const spec = parsed as Record<string, unknown>
      return typeof spec.openapi === 'string' || typeof spec.swagger === 'string'
    } catch {
      return false
    }
  }
  /* YAML 顶层键必须顶格，版本号数字开头（3.0.3 / "2.0"）：`openapi: false` 这类开关字段不算 */
  return /^(?:openapi|swagger)\s*:\s*['"]?\d/im.test(head)
}

/** 路径或正文任一命中即按接口文档处理：文件名不规范但内容确实是 OpenAPI 的也进接口视图 */
export function isOpenApiSource(path: string, source: string | null | undefined): boolean {
  return isApiCarrier(path) && (isOpenApiFilePath(path) || looksLikeOpenApiSource(source))
}

type Raw = Record<string, unknown>
const PARAM_LOCATIONS = new Set(['path', 'query', 'header', 'cookie'])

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

type Doc = Record<string, unknown>

/** 本地 $ref（#/…）解析；跨文档引用与循环引用按深度上限放弃，返回 undefined */
function resolveRef<T>(value: unknown, doc: Doc, depth = 0): T | undefined {
  if (!value || typeof value !== 'object') return undefined
  const ref = (value as Raw).$ref
  if (typeof ref !== 'string') return value as T
  if (!ref.startsWith('#/') || depth > 5) return undefined
  let node: unknown = doc
  for (const segment of ref.slice(2).split('/')) {
    const key = segment.replace(/~1/g, '/').replace(/~0/g, '~')
    if (!node || typeof node !== 'object') return undefined
    node = (node as Raw)[key]
  }
  return resolveRef<T>(node, doc, depth + 1)
}

function schemaType(schema: unknown, doc: Doc, depth = 0): string | undefined {
  const node = resolveRef<Raw | undefined>(schema, doc, depth)
  if (!node) return undefined
  if (typeof node.$ref === 'string' && !node.type) return node.$ref.split('/').pop()
  if (node.type === 'array') {
    const items = schemaType(node.items, doc, depth + 1) ?? 'object'
    return `array<${items}>`
  }
  const format = typeof node.format === 'string' ? node.format : undefined
  return format && ['integer', 'number', 'string'].includes(String(node.type)) ? `${node.type}(${format})` : typeof node.type === 'string' ? node.type : 'object'
}

/** 字段展开的最大嵌套层数：与 $ref 解析深度上限同级，也防自引用 schema 无限递归 */
const MAX_FIELD_DEPTH = 5

/** 收集一个 schema 的对象形状：本层与 allOf 各项的 properties 合并、required 取并集（继承基类字段的常见写法） */
function schemaShape(schema: unknown, doc: Doc, depth: number): { properties: Record<string, unknown>; required: Set<string> } | undefined {
  const node = resolveRef<Raw | undefined>(schema, doc, depth)
  if (!node) return undefined
  const properties: Record<string, unknown> = {}
  const required = new Set<string>()
  const absorb = (part: unknown) => {
    const resolved = resolveRef<Raw | undefined>(part, doc, depth)
    if (!resolved) return
    if (resolved.properties && typeof resolved.properties === 'object') Object.assign(properties, resolved.properties as Record<string, unknown>)
    if (Array.isArray(resolved.required)) for (const item of resolved.required) if (typeof item === 'string') required.add(item)
  }
  absorb(node)
  if (Array.isArray(node.allOf)) for (const part of node.allOf) absorb(part)
  return Object.keys(properties).length ? { properties, required } : undefined
}

/** 字段的子字段：array 取 items 的对象形状；显式 properties 或 allOf 合并出的对象递归摊平，没有就不展开 */
function fieldChildren(property: unknown, doc: Doc, depth: number): DevApiField[] | undefined {
  const node = resolveRef<Raw | undefined>(property, doc, depth)
  if (!node) return undefined
  if (node.type === 'array') return flattenSchema(node.items, doc, depth + 1)
  if (node.type === 'object' || node.properties || Array.isArray(node.allOf)) return flattenSchema(node, doc, depth + 1)
  return undefined
}

/** 把 JSON Schema 的 properties 摊平成字段表；object / array<object> 的嵌套结构递归进 children，视图可展开 */
export function flattenSchema(schema: unknown, doc: Doc, depth = 0): DevApiField[] | undefined {
  if (depth > MAX_FIELD_DEPTH) return undefined
  const shape = schemaShape(schema, doc, depth)
  if (!shape) return undefined
  const fields = Object.entries(shape.properties).map(([name, property]): DevApiField => {
    const resolved = resolveRef<Raw | undefined>(property, doc, depth) ?? {}
    return {
      name,
      type: schemaType(property, doc, depth),
      required: shape.required.has(name) || undefined,
      description: text(resolved.description) ?? text(resolved.title),
      children: fieldChildren(property, doc, depth),
    }
  })
  return fields.length ? fields : undefined
}

function mediaExample(content: unknown, doc: Doc): { contentType?: string; schema?: string; example?: string; fields?: DevApiField[] } {
  const node = content && typeof content === 'object' ? content as Raw : {}
  const contentType = text(node.contentType ?? node.mediaType) ?? (Object.keys(node).length ? Object.keys(node)[0] : undefined)
  const media = contentType ? (node[contentType] as Raw | undefined) : (node as Raw | undefined)
  if (!media || typeof media !== 'object') return { contentType }
  let exampleFromExamples: string | undefined
  if (media.examples && typeof media.examples === 'object') {
    const first = Object.values(media.examples as Record<string, unknown>)[0]
    const value = first && typeof first === 'object' && 'value' in (first as Raw) ? (first as Raw).value : first
    exampleFromExamples = jsonText(value)
  }
  return {
    contentType,
    schema: jsonText(media.schema),
    example: jsonText(media.example) ?? exampleFromExamples,
    fields: flattenSchema(media.schema, doc),
  }
}

function operationItems(doc: Doc, ...containers: unknown[]): Raw[] {
  const list: unknown[] = []
  for (const item of containers) {
    if (!Array.isArray(item)) continue
    for (const entry of item) list.push(resolveRef<unknown>(entry, doc) ?? entry)
  }
  return list.map((entry) => raw(entry, 'parameters'))
}

/** OpenAPI 3.x 与 Swagger 2.0 文档 → DevApiDesign */
export function apiDesignFromOpenApi(input: unknown): DevApiDesign {
  const doc = raw(input, 'OpenAPI 文档')
  const isSwagger = typeof doc.swagger === 'string' && doc.swagger.startsWith('2.')
  const isOas3 = typeof doc.openapi === 'string' && doc.openapi.startsWith('3.')
  if (!isSwagger && !isOas3) throw new Error('不是可识别的 OpenAPI 文档：缺少 openapi（3.x）或 swagger（2.0）字段')
  const info = resolveRef<Raw | undefined>(doc.info, doc) ?? {}
  const servers = Array.isArray(doc.servers) ? doc.servers as Raw[] : []
  const scheme = stringArray(doc.schemes)?.[0] ?? 'https'
  const host = text(doc.host)
  const baseUrl = text(servers[0]?.url) ?? (host ? `${scheme}://${host}${text(doc.basePath) ?? ''}` : undefined)
  const paths = doc.paths && typeof doc.paths === 'object' ? doc.paths as Doc : {}
  const endpoints: DevApiEndpoint[] = []
  const defaultProduces = stringArray(doc.produces)?.[0]
  const defaultConsumes = stringArray(doc.consumes)?.[0]

  for (const [path, pathItemRaw] of Object.entries(paths)) {
    const pathItem = resolveRef<Raw | undefined>(pathItemRaw, doc) ?? {}
    for (const [key, operationRaw] of Object.entries(pathItem)) {
      const method = key.toUpperCase()
      if (!isKnownHttpMethod(method)) continue
      const operation = resolveRef<Raw | undefined>(operationRaw, doc) ?? {}
      const items = operationItems(doc, doc.parameters, pathItem.parameters, operation.parameters)
      const parameters = items.map((item): DevApiParam | null => {
        const location = text(item.in)?.toLowerCase()
        if (!location || !PARAM_LOCATIONS.has(location)) return null
        const schema = resolveRef<Raw | undefined>(item.schema, doc)
        return {
          name: text(item.name) ?? '',
          location: location as DevApiParam['location'],
          type: schema ? schemaType(schema, doc) : text(item.type),
          required: bool(item.required) ?? false,
          description: text(item.description),
          example: jsonText(item.example),
        }
      }).filter((item): item is DevApiParam => item !== null && item.name !== '')

      let body: DevApiBody | null | undefined
      if (isSwagger) {
        const bodyParam = items.find((item) => item.in === 'body')
        if (bodyParam) {
          body = {
            contentType: stringArray(operation.consumes)?.[0] ?? defaultConsumes,
            schema: jsonText(bodyParam.schema),
            fields: flattenSchema(bodyParam.schema, doc),
            description: text(bodyParam.description),
          }
        }
      } else if (operation.requestBody !== undefined) {
        const request = resolveRef<Raw | undefined>(operation.requestBody, doc)
        body = request ? { ...mediaExample(request.content, doc), description: text(request.description) } : undefined
      }

      const responsesRaw = operation.responses && typeof operation.responses === 'object' ? operation.responses as Doc : {}
      const responses: DevApiResponse[] = Object.entries(responsesRaw).flatMap(([code, responseRaw]) => {
        const response = resolveRef<Raw | undefined>(responseRaw, doc) ?? {}
        const status = code === 'default' ? 0 : Number.parseInt(code, 10)
        const content = response.content ?? response.schema
        const media = content ? mediaExample(content, doc) : {}
        return [{
          status: Number.isFinite(status) ? status : 0,
          description: text(response.description),
          contentType: media.contentType ?? stringArray(operation.produces)?.[0] ?? defaultProduces,
          example: media.example,
          fields: media.fields ?? flattenSchema(response.schema, doc),
        }]
      })

      endpoints.push({
        id: `${method} ${path}`,
        method,
        path,
        summary: text(operation.summary),
        description: text(operation.description),
        tags: stringArray(operation.tags) ?? stringArray(pathItem.tags),
        deprecated: bool(operation.deprecated),
        params: parameters.length ? parameters : undefined,
        body,
        responses: responses.length ? responses : undefined,
      })
    }
  }
  if (endpoints.length === 0) throw new Error('OpenAPI 文档里没有可识别的接口（paths 下需要 get/post/put 等操作）')
  return { title: text(info.title), version: text(info.version), baseUrl, endpoints }
}

