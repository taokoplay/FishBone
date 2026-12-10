/**
 * 知识库设计文件（.dbml / openapi.yaml）的落盘辅助：决定目标路径、把 Agent 的 endpoints 转成 OpenAPI 3.0。
 * 与 MCP server 解耦，便于单独测试。
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Project } from '../../shared/models'
import type { DevApiDesign, DevApiField } from '../../shared/api-design'
import { createDbmlCompiler, parseDbmlWith, serializeDbml } from '../../shared/dbml-model'
import * as dbmlParse from '@dbml/parse'
import { introspectSqliteFile } from './sqlite-introspect'
import { apiDesignFromOpenApi, parseOpenApiText } from './api-design-normalize'

export interface DesignAccess {
  writeDenied(target: string): boolean
}

export interface DesignTarget {
  path: string | null
  locked: boolean
}

/** 默认落盘目录：优先已有同名设计文件，其次「数据库设计 / 技术方案」等常见分组，最后根目录 */
const PREFERRED_DIRS: Record<'database' | 'api', string[]> = {
  database: ['数据库设计', '技术方案/数据库设计', '02 技术', '技术方案', '02 技术/数据库设计'],
  api: ['接口设计', '技术方案', '02 技术', '技术方案/接口设计', '02 技术/接口设计'],
}

function safeName(value: unknown, fallback: string): string {
  const name = typeof value === 'string' ? value.trim() : ''
  return name || fallback
}

/** 文件名去扩展名、去路径分隔符；含非法字符时替换 */
export function designFileName(args: Record<string, unknown>, fallback: string): string {
  const raw = safeName(args.name, fallback)
  const base = raw.replace(/\.(dbml|ya?ml|json)$/i, '').replace(/[\\/:*?"<>|]/g, '_').trim()
  return base || fallback
}

/**
 * 目标路径决策（优先级从高到低）：
 * 1. Agent 显式传 path → 直接用（补扩展名）
 * 2. Vault 里已有同库 .dbml（文件名相同，任意目录）→ 更新它，避免同一库出现两份
 * 3. get_organization_rules 的默认分组 / 常见分组 → 新建
 */
export async function designTargetPath(
  vault: { listDocuments(projectId: string): Promise<Array<{ path: string }>>; listFolders(projectId: string): Promise<string[]> },
  project: Project,
  access: DesignAccess,
  args: Record<string, unknown>,
  kind: 'database' | 'api',
  defaultExt: string,
  label: string,
): Promise<DesignTarget> {
  const fileName = designFileName(args, kind === 'database' ? 'schema' : 'openapi')
  const explicit = typeof args.path === 'string' ? args.path.trim() : ''
  if (explicit) {
    if (/^(?:[A-Za-z]:|[\\/])/.test(explicit)) return { path: null, locked: false }
    let clean = explicit.replace(/\\/g, '/').replace(/^\/+/, '')
    if (!/\.[a-z0-9]+$/i.test(clean)) clean = `${clean}${defaultExt}`
    return { path: clean, locked: access.writeDenied(clean) }
  }
  const list = await vault.listDocuments(project.id)
  const suffix = kind === 'database' ? '.dbml' : undefined
  /* 同名优先；api 还要认用户自己放的裸 openapi.yaml / swagger.json（没有 .openapi 中缀） */
  const candidates = kind === 'database'
    ? [`${fileName}.dbml`]
    : [`${fileName}.openapi.yaml`, `${fileName}.openapi.yml`, `${fileName}.openapi.json`]
  const looseNames = kind === 'api' && fileName === 'openapi' ? ['openapi.yaml', 'openapi.yml', 'openapi.json', 'swagger.yaml', 'swagger.json'] : []
  const existing = list.find((entry) => {
    const base = entry.path.replace(/\\/g, '/').split('/').pop() ?? ''
    return candidates.includes(base) || looseNames.includes(base)
  })
  if (existing) {
    const locked = access.writeDenied(existing.path)
    return { path: existing.path, locked }
  }
  const dirs = (await vault.listFolders(project.id)).map((folder) => folder.replace(/\\/g, '/'))
  const preferred = PREFERRED_DIRS[kind]
  const dir = preferred.find((candidate) => dirs.includes(candidate))
    ?? dirs.find((candidate) => /数据库|data/i.test(candidate) && kind === 'database')
    ?? dirs.find((candidate) => /接口|api|技术/i.test(candidate) && kind === 'api')
    ?? ''
  const fileNameWithExt = kind === 'database' ? `${fileName}.dbml` : `${fileName}${defaultExt === '.json' ? '.openapi.json' : '.openapi.yaml'}`
  const target = dir ? `${dir}/${fileNameWithExt}` : fileNameWithExt
  return { path: target, locked: access.writeDenied(target) }
}

/** 字段 → OpenAPI schema 节点：children 写成嵌套 properties（array<…> 把子结构放进 items），与解析层的展开规则互逆 */
function fieldToSchema(field: DevApiField): Record<string, unknown> {
  const node: Record<string, unknown> = {}
  if (field.children?.length) {
    const properties = Object.fromEntries(field.children.map((child) => [child.name, fieldToSchema(child)]))
    if ((field.type ?? '').startsWith('array<')) {
      node.type = 'array'
      node.items = { type: 'object', properties }
    } else {
      node.type = 'object'
      node.properties = properties
    }
  } else {
    node.type = field.type || 'string'
  }
  if (field.description !== undefined) node.description = field.description
  return node
}

/** 把 Agent 推送的 endpoints 摊成 OpenAPI 3.0 文档对象 */
export function endpointsToOpenApi(design: DevApiDesign, options: { title?: unknown; version?: unknown; baseUrl?: unknown; projectName: string }): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const endpoint of design.endpoints) {
    const pathItem = paths[endpoint.path] ?? (paths[endpoint.path] = {})
    const parameters = (endpoint.params ?? []).map((param) => {
      const schema: Record<string, unknown> = { type: param.type || 'string' }
      if (param.example !== undefined) schema.example = param.example
      return { name: param.name, in: param.location, required: param.required === true, description: param.description, schema }
    })
    const responses: Record<string, unknown> = {}
    for (const response of endpoint.responses ?? []) {
      responses[String(response.status)] = {
        description: response.description ?? '',
        ...(response.contentType || response.example || response.fields?.length
          ? {
            content: {
              [response.contentType || 'application/json']: {
                ...(response.fields?.length ? { schema: { type: 'object', properties: Object.fromEntries(response.fields.map((field) => [field.name, fieldToSchema(field)])) } } : {}),
                ...(response.example ? { example: safeJson(response.example) } : {}),
              },
            },
          }
          : {}),
      }
    }
    if (Object.keys(responses).length === 0) responses['200'] = { description: '成功' }
    pathItem[endpoint.method.toLowerCase()] = {
      summary: endpoint.summary,
      description: endpoint.description,
      tags: endpoint.tags?.length ? [endpoint.tags[0]] : undefined,
      deprecated: endpoint.deprecated || undefined,
      parameters: parameters.length ? parameters : undefined,
      requestBody: endpoint.body ? {
        description: endpoint.body.description,
        content: { [endpoint.body.contentType || 'application/json']: {
          ...(endpoint.body.fields?.length ? { schema: { type: 'object', properties: Object.fromEntries(endpoint.body!.fields!.map((field) => [field.name, fieldToSchema(field)])) } } : {}),
          ...(endpoint.body.example ? { example: safeJson(endpoint.body.example) } : {}),
        } },
      } : undefined,
      responses,
    }
  }
  const doc: Record<string, unknown> = {
    openapi: '3.0.3',
    info: { title: (typeof options.title === 'string' && options.title.trim()) || options.projectName, version: (typeof options.version === 'string' && options.version.trim()) || '1.0.0' },
    ...(typeof options.baseUrl === 'string' && options.baseUrl.trim() ? { servers: [{ url: options.baseUrl.trim() }] } : {}),
    paths,
  }
  return doc
}

function safeJson(value: string): unknown {
  try { return JSON.parse(value) } catch { return value }
}

/** YAML 序列化（yaml 包是 ESM-only，这里用 createRequire 兼容主进程 CJS） */
export function stringifyYaml(value: unknown): string {
  const { stringify } = require('yaml') as typeof import('yaml')
  return stringify(value, { lineWidth: 0 })
}

/** 去掉首尾空白、统一 LF，保证落盘内容稳定（避免 CRLF 导致指纹每次不同） */
export function normalizeDbmlText(value: string): string {
  const text = value.replace(/\r\n?/g, '\n').trimEnd()
  return `${text}\n`
}

export async function readVaultFileIfExists(project: Project, relativePath: string): Promise<string | null> {
  return fs.readFile(path.join(project.vaultRoot!, relativePath), 'utf8').catch(() => null)
}

/** 桌面端「导入设计文件」：按扩展名分流到 .sqlite 内省或 OpenAPI 解析，落成知识库文件 */
export async function importDesignFile(
  vault: { listDocuments(projectId: string): Promise<Array<{ path: string }>>; listFolders(projectId: string): Promise<string[]>; writeDocument(projectId: string, relativePath: string, content: string): Promise<{ path: string }> },
  project: Project,
  filePath: string,
): Promise<{ path: string; tables?: number; endpoints?: number; merged?: boolean }> {
  const ext = path.extname(filePath).toLowerCase()
  const base = path.basename(filePath).replace(/\.(sqlite3|sqlite|db|json|ya?ml)$/i, '')
  if (ext === '.sqlite' || ext === '.sqlite3' || ext === '.db') {
    const fresh = introspectSqliteFile(filePath)
    /* 知识库里已有 schema.dbml：作为第二个库并进去（以文件名为库名），不另建文件；否则新建平铺的单库文件 */
    const docs = await vault.listDocuments(project.id)
    const main = docs.find((doc) => doc.path.split('/').pop() === 'schema.dbml')
    if (main) {
      const current = parseDbmlWith(createDbmlCompiler(dbmlParse), await fs.readFile(path.join(project.vaultRoot!, main.path), 'utf8'))
      const schemaName = base.replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '') || 'extra'
      for (const table of fresh.tables) table.schema = schemaName
      for (const ref of fresh.refs) { ref.from.schema = schemaName; ref.to.schema = schemaName }
      const merged = serializeDbml({
        ...current,
        schemas: [...current.schemas.filter((item) => item.name !== schemaName), { name: schemaName }],
        tables: [...current.tables.filter((table) => table.schema !== schemaName), ...fresh.tables],
        refs: [...current.refs.filter((ref) => ref.from.schema !== schemaName && ref.to.schema !== schemaName), ...fresh.refs],
      }, { fileName: 'schema' })
      await vault.writeDocument(project.id, main.path, merged)
      return { path: main.path, tables: fresh.tables.length, merged: true }
    }
    fresh.name = base
    const content = serializeDbml(fresh)
    const target = await designTargetPath(vault, project, { writeDenied: () => false }, { name: base }, 'database', '.dbml', '数据库设计')
    if (!target.path) throw new Error('无法确定目标路径')
    await vault.writeDocument(project.id, target.path, content)
    return { path: target.path, tables: fresh.tables.length }
  }
  const text = await fs.readFile(filePath, 'utf8')
  const design = apiDesignFromOpenApi(parseOpenApiText(text))
  const target = await designTargetPath(vault, project, { writeDenied: () => false }, { name: base.replace(/\.openapi$/i, '') }, 'api', defaultApiExt(text), '接口设计')
  if (!target.path) throw new Error('无法确定目标路径')
  await vault.writeDocument(project.id, target.path, text)
  return { path: target.path, endpoints: design.endpoints.length }
}

function defaultApiExt(text: string): string {
  return text.trimStart().startsWith('{') ? '.json' : '.yaml'
}
