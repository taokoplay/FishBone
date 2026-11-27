import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { app } from 'electron'
import path from 'node:path'
import fs from 'node:fs/promises'
import type { ProjectDatabase } from '../db/project-database'
import type { VaultService } from '../vault/vault-service'

/** MCP 开放配置存放位置：<userData>/mcp.json */
export function mcpConfigPath(): string {
  return path.join(app.getPath('userData'), 'mcp.json')
}

export interface McpConfig {
  enabled: boolean
  allowWrite: boolean
}

const DEFAULT_CONFIG: McpConfig = { enabled: false, allowWrite: false }

export async function readMcpConfig(): Promise<McpConfig> {
  try {
    const raw = await fs.readFile(mcpConfigPath(), 'utf8')
    const parsed = JSON.parse(raw) as Partial<McpConfig>
    return {
      enabled: parsed.enabled === true,
      allowWrite: parsed.allowWrite === true,
    }
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

export async function writeMcpConfig(next: Partial<McpConfig>): Promise<McpConfig> {
  const current = await readMcpConfig()
  const merged = { ...current, ...next }
  await fs.mkdir(path.dirname(mcpConfigPath()), { recursive: true })
  await fs.writeFile(mcpConfigPath(), JSON.stringify(merged, null, 2), 'utf8')
  return merged
}

/** 工具分类：新增能力（任务、版本、画布等）时在这里追加分组即可 */
export const MCP_TOOL_GROUPS = [
  { id: 'basic', label: '基础' },
  { id: 'knowledge', label: '知识库' },
] as const

type McpToolGroupId = (typeof MCP_TOOL_GROUPS)[number]['id']

/** 对外暴露的工具清单（同时用于设置页展示） */
export const MCP_TOOLS: ReadonlyArray<{
  name: string
  description: string
  write: boolean
  group: McpToolGroupId
}> = [
  { name: 'list_projects', description: '列出所有项目及其知识库（Vault）路径', write: false, group: 'basic' },
  { name: 'list_documents', description: '列出指定项目知识库中的文件与目录', write: false, group: 'knowledge' },
  { name: 'read_document', description: '读取知识库中某篇 Markdown 文档的正文', write: false, group: 'knowledge' },
  { name: 'search_documents', description: '在知识库文档正文中搜索关键词', write: false, group: 'knowledge' },
  { name: 'create_document', description: '在知识库中新建 Markdown 文档', write: true, group: 'knowledge' },
  { name: 'write_document', description: '覆盖写入某篇文档的正文', write: true, group: 'knowledge' },
  { name: 'append_to_document', description: '在文档末尾追加内容', write: true, group: 'knowledge' },
]

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
})

const fail = (message: string) => ({
  isError: true,
  content: [{ type: 'text' as const, text: message }],
})

/**
 * 以 stdio 方式启动 MCP 服务，供 Claude Desktop / Cursor / 其他 Agent 调用。
 * 进程由客户端拉起（FishBone --mcp-stdio），不打开窗口。
 */
export async function startMcpStdioServer(database: ProjectDatabase, vault: VaultService): Promise<void> {
  const config = await readMcpConfig()
  if (!config.enabled) {
    process.stderr.write('MCP 未在 FishBone 设置中启用，已退出。\n')
    process.exit(1)
  }

  const server = new Server(
    { name: 'fishbone', version: app.getVersion() },
    { capabilities: { tools: {} } },
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: MCP_TOOLS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: inputSchemaFor(tool.name),
    })),
  }))

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name
    const args = (request.params.arguments ?? {}) as Record<string, unknown>
    const tool = MCP_TOOLS.find((item) => item.name === name)
    if (!tool) return fail(`未知工具：${name}`)
    if (tool.write && !config.allowWrite) {
      return fail('当前为只读模式：请在 FishBone → 设置 → MCP 中开启「允许写入」')
    }

    try {
      switch (name) {
        case 'list_projects': {
          const projects = database.listProjects()
          return text(projects.map((project) => ({
            name: project.name,
            directory: project.directory ?? null,
            vaultRoot: project.vaultRoot ?? null,
            intro: project.description ?? null,
          })))
        }
        case 'list_documents': {
          const project = resolveProject(database, args)
          if (!project) return fail('找不到该项目，或该项目未绑定知识库')
          const [entries, folders] = await Promise.all([
            vault.listDocuments(project.id),
            vault.listFolders(project.id),
          ])
          return text({ folders, documents: entries })
        }
        case 'read_document': {
          const project = resolveProject(database, args)
          if (!project) return fail('找不到该项目，或该项目未绑定知识库')
          const doc = await vault.read(project.id, String(args.path ?? ''))
          return text({ path: doc.path, updatedAt: doc.updatedAt, size: doc.size, content: doc.content })
        }
        case 'search_documents': {
          const project = resolveProject(database, args)
          if (!project) return fail('找不到该项目，或该项目未绑定知识库')
          const keyword = String(args.query ?? '').trim().toLowerCase()
          if (!keyword) return fail('请提供 query 关键词')
          const entries = await vault.listDocuments(project.id)
          const hits: Array<{ path: string; title: string; snippet: string }> = []
          for (const entry of entries) {
            if (entry.ext !== '.md') continue
            const content = await vault.read(project.id, entry.path).then((doc) => doc.content).catch(() => '')
            const index = content.toLowerCase().indexOf(keyword)
            if (index >= 0) {
              hits.push({
                path: entry.path,
                title: entry.title,
                snippet: content.slice(Math.max(0, index - 60), index + 120).replace(/\s+/g, ' '),
              })
            }
            if (hits.length >= 30) break
          }
          return text({ query: keyword, count: hits.length, hits })
        }
        case 'create_document': {
          const project = resolveProject(database, args)
          if (!project) return fail('找不到该项目，或该项目未绑定知识库')
          const target = String(args.path ?? '').trim()
          if (!target) return fail('请提供 path（相对知识库根目录，如 "01 需求/登录.md"）')
          const entry = await vault.createDocument(project.id, target)
          const content = typeof args.content === 'string' ? args.content : ''
          if (content) await vault.writeDocument(project.id, entry.path, content)
          return text({ created: entry.path })
        }
        case 'write_document': {
          const project = resolveProject(database, args)
          if (!project) return fail('找不到该项目，或该项目未绑定知识库')
          const target = String(args.path ?? '').trim()
          if (!target) return fail('请提供 path')
          if (typeof args.content !== 'string') return fail('请提供 content')
          const result = await vault.writeDocument(project.id, target, args.content)
          return text({ path: result.path, updatedAt: result.updatedAt, size: result.size })
        }
        case 'append_to_document': {
          const project = resolveProject(database, args)
          if (!project) return fail('找不到该项目，或该项目未绑定知识库')
          const target = String(args.path ?? '').trim()
          if (!target) return fail('请提供 path')
          const existing = await vault.read(project.id, target)
          const addition = String(args.content ?? '')
          const next = `${existing.content.replace(/\s*$/, '')}\n\n${addition}\n`
          const result = await vault.writeDocument(project.id, target, next)
          return text({ path: result.path, updatedAt: result.updatedAt })
        }
        default:
          return fail(`工具未实现：${name}`)
      }
    } catch (error) {
      return fail(`${name} 执行失败：${(error as Error).message}`)
    }
  })

  const transport = new StdioServerTransport()
  await server.connect(transport)
  process.stderr.write('[mcp] FishBone MCP 服务已启动（stdio）\n')
}

function resolveProject(database: ProjectDatabase, args: Record<string, unknown>) {
  const projects = database.listProjects()
  const wanted = typeof args.project === 'string' ? args.project.trim() : ''
  const hit = wanted
    ? projects.find((project) => project.name === wanted || project.id === wanted)
    : projects.find((project) => project.vaultRoot)
  return hit?.vaultRoot ? hit : undefined
}

function inputSchemaFor(name: string) {
  const projectProp = { type: 'string', description: '项目名称或 ID（省略时取第一个已绑定知识库的项目）' }
  switch (name) {
    case 'list_projects':
      return { type: 'object', properties: {}, additionalProperties: false }
    case 'list_documents':
      return { type: 'object', properties: { project: projectProp }, additionalProperties: false }
    case 'read_document':
      return { type: 'object', properties: { project: projectProp, path: { type: 'string', description: '相对知识库根目录的路径' } }, required: ['path'], additionalProperties: false }
    case 'search_documents':
      return { type: 'object', properties: { project: projectProp, query: { type: 'string', description: '关键词' } }, required: ['query'], additionalProperties: false }
    case 'create_document':
      return { type: 'object', properties: { project: projectProp, path: { type: 'string' }, content: { type: 'string' } }, required: ['path'], additionalProperties: false }
    case 'write_document':
      return { type: 'object', properties: { project: projectProp, path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'], additionalProperties: false }
    case 'append_to_document':
      return { type: 'object', properties: { project: projectProp, path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'], additionalProperties: false }
    default:
      return { type: 'object', properties: {}, additionalProperties: false }
  }
}
