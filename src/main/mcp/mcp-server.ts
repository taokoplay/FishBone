import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { app } from 'electron'
import path from 'node:path'
import fs from 'node:fs/promises'
import type { Bug, Inspiration, Project, Requirement } from '../../shared/models'
import { PROJECT_TYPES } from '../../shared/models'
import type { ProjectDatabase, BugInput } from '../db/project-database'
import type { VaultService } from '../vault/vault-service'
import {
  normalizeTaskKind, normalizeTaskVersion, parseTaskPatch, validateProjectTypes, matchesTaskFilters,
  resolveStatus, REQUIREMENT_STATUS_OPTIONS, BUG_STATUS_OPTIONS, type TaskKind, type TaskPatch,
} from './mcp-task-fields'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv-provider.js'
import type { JsonSchemaType } from '@modelcontextprotocol/sdk/validation/types.js'
import { attachmentTools } from './mcp-attachments'
import { inspirationTools } from './mcp-inspirations'
import { versionTools } from './mcp-versions'
import { ORGANIZATION_RULES_TEXT, ORGANIZATION_RULES, KNOWLEDGE_DEFAULT_GROUPS } from './mcp-rules'
import { TASK_FIELD_GUIDE_TEXT, TASK_FIELD_GUIDE_SUMMARY, BUG_COLLECT_TEMPLATE, REQUIREMENT_COLLECT_TEMPLATE, TASK_FIELD_NOTES } from './mcp-task-guide'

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
  { id: 'tasks', label: '需求 / BUG' },
  { id: 'inspirations', label: '灵感' },
  { id: 'versions', label: '版本迭代' },
] as const

type McpToolGroupId = (typeof MCP_TOOL_GROUPS)[number]['id']

const TASK_PROJECT = { type: 'string', minLength: 1, description: '项目名称或 ID（list_projects 可查；列表省略时取第一个项目）' }
const TASK_KIND = { type: 'string', description: '任务类型：requirement（需求）或 bug（BUG）；兼容复数和中文' }
const TASK_ID = { type: 'string', minLength: 1, description: '任务 ID（可用 list_tasks 查询）' }
const TASK_STATUS = { type: 'string', description: '需求：inbox/evaluating/planned/doing/verifying/done/dropped；BUG：open/in_progress/pending_verify/verified/cannot_repro/wontfix（兼容中文名）' }
const TASK_VERSION_ID = { type: ['string', 'null'], description: '同项目版本容器 ID（list_versions 可查），null 或空串表示无版本' }
const TASK_BUILD_ID = { type: ['string', 'null'], description: '同项目版本发布记录 ID（list_versions 可查），null 或空串表示无测试包' }
const TASK_PRIORITY = { type: 'string', description: '优先级（仅需求）：P0/P1/P2/P3；兼容 紧急/高/中/低' }
const TASK_SEVERITY = { type: 'string', description: '严重程度（仅 BUG）：blocker/critical/major/minor；兼容 致命/严重/一般/轻微' }
const TASK_CATEGORY = { type: 'string', description: '项目任务分类（自由文本）' }
const TASK_RAW = { type: 'string', description: '仅新建可用。未传 description 时，原始反馈全文原样存入 description；仍需提供标题' }
const TASK_WRITE_SCHEMA = {
  title: { type: 'string', minLength: 1, description: '标题（必填），建议不超过 30 字；BUG 写条件与现象，需求写能力' },
  description: { type: 'string', description: '详细描述（Markdown）；字段拆分与格式见 get_task_field_guide' },
  status: TASK_STATUS,
  category: TASK_CATEGORY,
  tags: { type: 'array', items: { type: 'string' }, description: '标签数组；传 [] 清空' },
  source: { type: 'string', description: '来源渠道（如 App Store 评论、用户访谈、自测）' },
  contact: { type: 'string', description: '可直接联络的帐号或邮件地址；有昵称可用「昵称+帐号」' },
  priority: TASK_PRIORITY,
  severity: TASK_SEVERITY,
  projectTypes: { type: 'array', items: { type: 'string', enum: [...PROJECT_TYPES] }, description: '适用项目类型子集；传 [] 清空' },
  version: { type: 'string', description: '同项目版本号，如 v0.2.0；空串清空；不能与 versionId 同传' },
  versionId: TASK_VERSION_ID,
  buildId: { ...TASK_BUILD_ID, description: `${TASK_BUILD_ID.description}；单传 ID 时自动归属对应版本，单传 null 时保留版本` },
  inspirationIds: { type: 'array', items: { type: 'string', minLength: 1 }, description: '仅需求：完整灵感 ID 列表（list_inspirations 可查）；绑定会标记为已采纳，传 [] 取消关联，省略保留' },
  acceptance: { type: 'string', description: '可独立验证的验收条件' },
  fixVersion: { type: 'string', description: '修复版本文本（仅 BUG）；与版本容器和测试包关系独立' },
  reproRate: { type: 'string', description: '复现概率（仅 BUG）：always/high/low/once，兼容中文名；空串清空' },
  environment: { type: 'string', description: '运行环境或综合复现信息（仅 BUG），建议分行记录设备、系统、版本与网络' },
  reproSteps: { type: 'string', description: '复现步骤（仅 BUG），编号一行一步' },
  expected: { type: 'string', description: '期望结果（仅 BUG）' },
  actual: { type: 'string', description: '实际结果（仅 BUG）' },
  closeReason: { type: 'string', description: '关闭原因（仅 BUG）' },
}
const TASK_LIST_SCHEMA = {
  project: TASK_PROJECT,
  kind: TASK_KIND,
  query: { type: 'string', description: '搜索任务标题（不区分大小写）' },
  status: TASK_STATUS,
  category: TASK_CATEGORY,
  tag: { type: 'string', description: '按单个标签精确筛选' },
  projectType: { type: 'string', enum: [...PROJECT_TYPES], description: '按适用项目类型筛选' },
  version: { type: 'string', description: '按所属版本或 BUG 修复版本筛选（兼容 v 前缀）' },
  versionId: TASK_VERSION_ID,
  buildId: TASK_BUILD_ID,
  priority: TASK_PRIORITY,
  severity: TASK_SEVERITY,
  hasInspiration: { type: 'boolean', description: '仅筛选需求：是否有关联灵感' },
  sort: { type: 'string', enum: ['updated_desc', 'updated_asc'], description: '按更新时间排序，默认 updated_desc' },
  limit: { type: 'integer', minimum: 1, maximum: 200, description: '本页最大总条数，省略时返回全部匹配项' },
  offset: { type: 'integer', minimum: 0, description: '排序后跳过的条数，默认 0' },
}

function taskParams(properties: Record<string, { description: string }>, required: string[] = []): McpToolParam[] {
  return Object.entries(properties).map(([name, { description }]) => ({ name, description, required: required.includes(name) || undefined }))
}

const TASK_FIELD_PARAMS = taskParams(TASK_WRITE_SCHEMA)

/** 工具参数说明（设置页展开详情用；与 inputSchemaFor 保持一致） */
export interface McpToolParam {
  name: string
  description: string
  required?: boolean
}

const domainTools = [...inspirationTools, ...versionTools, ...attachmentTools]
const domainByName = new Map(domainTools.map(tool => [tool.name, tool]))

/** 对外暴露的工具清单（同时用于设置页展示，可展开查看参数说明） */
export const MCP_TOOLS: ReadonlyArray<{
  name: string
  description: string
  write: boolean
  group: McpToolGroupId
  params?: ReadonlyArray<McpToolParam>
}> = [
  ...domainTools.map(({ name, description, write, group, inputSchema }) => ({
    name, description, write, group,
    params: Object.entries(inputSchema.properties).map(([key, field]) => ({
      name: key, description: String(field.description ?? key), required: inputSchema.required?.includes(key) ?? false,
    })),
  })),
  { name: 'list_projects', description: '列出所有项目及其知识库（Vault）路径', write: false, group: 'basic', params: [] },
  {
    name: 'create_project', description: '新建一个项目（可带简介、本地目录与项目类型；知识库绑定仍需在客户端操作）', write: true, group: 'basic',
    params: [
      { name: 'name', description: '项目名称（必填）', required: true },
      { name: 'description', description: '项目简介' },
      { name: 'directory', description: '本地目录（全库内不可与其他项目重复）' },
      { name: 'types', description: '项目类型子集（iOS/安卓 APP/Mac 桌面端/安卓桌面端/Web/Skills/SDK）' },
    ],
  },
  {
    name: 'get_organization_rules', description: '获取知识库整理规划规则：放置决策步骤、新建分组政策与当前实际分组列表', write: false, group: 'knowledge',
    params: [{ name: 'project', description: '项目名称或 ID（省略时返回通用规则）' }],
  },
  {
    name: 'list_documents', description: '列出指定项目知识库中的文件与目录（整理前先调用，了解现有分组）', write: false, group: 'knowledge',
    params: [{ name: 'project', description: '项目名称或 ID（省略时取第一个已绑定知识库的项目）' }],
  },
  {
    name: 'read_document', description: '读取知识库中某篇 Markdown 文档的正文', write: false, group: 'knowledge',
    params: [
      { name: 'project', description: '项目名称或 ID（省略时取第一个项目）' },
      { name: 'path', description: '相对知识库根目录的路径', required: true },
    ],
  },
  {
    name: 'search_documents', description: '在知识库文档正文中搜索关键词', write: false, group: 'knowledge',
    params: [
      { name: 'project', description: '项目名称或 ID' },
      { name: 'query', description: '搜索关键词', required: true },
    ],
  },
  {
    name: 'create_document', description: '在知识库中新建 Markdown 文档（path 的分组文件夹要遵循 get_organization_rules 的放置决策）', write: true, group: 'knowledge',
    params: [
      { name: 'project', description: '项目名称或 ID' },
      { name: 'path', description: '相对知识库根目录的路径，分组文件夹遵循整理规则', required: true },
      { name: 'content', description: '文档初始正文（Markdown）' },
    ],
  },
  {
    name: 'write_document', description: '覆盖写入某篇文档的正文（注意：整篇覆盖，保留原文请用 append_to_document）', write: true, group: 'knowledge',
    params: [
      { name: 'project', description: '项目名称或 ID' },
      { name: 'path', description: '文档路径', required: true },
      { name: 'content', description: '覆盖后的完整正文（Markdown）', required: true },
    ],
  },
  {
    name: 'append_to_document', description: '在文档末尾追加内容（自动补空行，不破坏原正文）', write: true, group: 'knowledge',
    params: [
      { name: 'project', description: '项目名称或 ID' },
      { name: 'path', description: '文档路径', required: true },
      { name: 'content', description: '追加的内容', required: true },
    ],
  },
  {
    name: 'move_document', description: '移动文档/文件夹到指定分组（知识库收拢整理；批量收拢先按 get_organization_rules 输出移动计划）', write: true, group: 'knowledge',
    params: [
      { name: 'project', description: '项目名称或 ID' },
      { name: 'from', description: '源路径（文档或文件夹）', required: true },
      { name: 'to', description: '目标路径：可以是目标分组文件夹（保留原文件名）或完整目标路径', required: true },
    ],
  },
  { name: 'get_task_field_guide', description: '获取需求/BUG 字段、任务关系及反馈采集模板', write: false, group: 'tasks', params: [] },
  {
    name: 'list_tasks', description: '搜索、筛选和分页列出项目的需求与 BUG，详情请用 get_task', write: false, group: 'tasks',
    params: taskParams(TASK_LIST_SCHEMA),
  },
  {
    name: 'get_task', description: '按 ID 读取需求或 BUG 的所有字段、版本与测试包、关联灵感和附件元数据', write: false, group: 'tasks',
    params: taskParams({ id: TASK_ID }, ['id']),
  },
  {
    name: 'create_task', description: '新建需求或 BUG，并可关联版本、测试包或灵感；返回任务详情', write: true, group: 'tasks',
    params: [...taskParams({ project: TASK_PROJECT, kind: TASK_KIND, title: TASK_WRITE_SCHEMA.title }, ['project', 'kind', 'title']),
      ...TASK_FIELD_PARAMS.filter((param) => param.name !== 'title'), ...taskParams({ raw: TASK_RAW })],
  },
  {
    name: 'update_task', description: '按 ID 更新需求或 BUG，只修改提供的字段并返回详情', write: true, group: 'tasks',
    params: [...taskParams({ id: TASK_ID }, ['id']), ...TASK_FIELD_PARAMS],
  },
  {
    name: 'delete_task', description: '按 ID 删除需求或 BUG；删除需求会解除灵感关联', write: true, group: 'tasks',
    params: taskParams({ id: TASK_ID }, ['id']),
  },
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
    app.exit(1)
    return
  }

  const server = new Server(
    { name: 'fishbone', version: app.getVersion() },
    { capabilities: { tools: {} }, instructions: [
      'list_projects 返回项目 ID。通过 list_inspirations、list_tasks 和 list_versions 查找记录；关联需求、灵感、版本和测试包时使用返回的 ID。',
      ORGANIZATION_RULES_TEXT, TASK_FIELD_GUIDE_SUMMARY,
    ].join('\n\n') },
  )

  const validator = new AjvJsonSchemaValidator()
  const tools = MCP_TOOLS.map(tool => {
    const inputSchema = domainByName.get(tool.name)?.inputSchema ?? inputSchemaFor(tool.name)
    return { name: tool.name, description: tool.description, inputSchema,
      annotations: { readOnlyHint: !tool.write, openWorldHint: false } }
  })
  const validators = new Map(tools.map(tool => [tool.name, validator.getValidator(tool.inputSchema as JsonSchemaType)]))
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools,
  }))

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name
    const args = (request.params.arguments ?? {}) as Record<string, unknown>
    const tool = MCP_TOOLS.find((item) => item.name === name)
    if (!tool) return fail(`未知工具：${name}`)
    const permissions = await readMcpConfig()
    if (!permissions.enabled) return fail('MCP 服务已关闭，请在 FishBone 设置中启用')
    if (tool.write && !permissions.allowWrite) {
      return fail('当前为只读模式：请在 FishBone → 设置 → MCP 中开启「允许写入」')
    }

    try {
      const validation = validators.get(name)!(args)
      if (!validation.valid) return fail(`${name} 参数不符合要求：${validation.errorMessage}`)
      const domain = domainByName.get(name)
      if (domain) return text(await domain.run(database, args, process.env.FISHBONE_USER_DATA || app.getPath('userData')))
      switch (name) {
        case 'list_projects': {
          const projects = database.listProjects()
          return text(projects.map((project) => ({
            id: project.id,
            name: project.name,
            directory: project.directory ?? null,
            vaultRoot: project.vaultRoot ?? null,
            intro: project.description ?? null,
          })))
        }
        case 'create_project': {
          const name = String(args.name ?? '').trim()
          if (!name) return fail('请提供 name（项目名称）')
          const typesCheck = validateProjectTypes(args.types)
          if (!typesCheck.ok) return fail(typesCheck.error)
          const directory = typeof args.directory === 'string' ? args.directory.trim() : ''
          const project = database.createProject({
            name,
            description: typeof args.description === 'string' ? args.description : undefined,
            directory: directory || undefined,
            types: typesCheck.types.length > 0 ? typesCheck.types : undefined,
          })
          return text({
            created: true,
            id: project.id,
            name: project.name,
            directory: project.directory ?? null,
            types: project.types ?? [],
            note: '新项目尚未绑定知识库：文档类工具暂不可用于该项目，绑定 Vault 请在客户端中操作',
          })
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
        case 'get_organization_rules': {
          const project = resolveProject(database, args)
          const folders = project ? await vault.listFolders(project.id).catch(() => []) : []
          return text({
            rules: ORGANIZATION_RULES,
            rulesText: ORGANIZATION_RULES_TEXT,
            currentFolders: folders,
            note: folders.length === 0
              ? '该项目尚未绑定知识库：规则仍适用，绑定后可再用 list_documents 查看实际分组'
              : '以上 currentFolders 是该知识库当前的分组文件夹；放置/收拢时以它为准',
          })
        }
        case 'move_document': {
          const project = resolveProject(database, args)
          if (!project) return fail('找不到该项目，或该项目未绑定知识库')
          const from = String(args.from ?? '').trim()
          const to = String(args.to ?? '').trim()
          if (!from || !to) return fail('请提供 from 与 to')
          const result = await vault.moveDocument(project.id, from, to)
          return text({ moved: true, from, to: result.path })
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
        case 'get_task_field_guide':
          return text({ guide: TASK_FIELD_GUIDE_TEXT, fields: TASK_FIELD_NOTES, templates: { requirement: REQUIREMENT_COLLECT_TEMPLATE, bug: BUG_COLLECT_TEMPLATE } })
        case 'list_tasks':
          return listTaskResults(database, args)
        case 'get_task':
        case 'delete_task': {
          const id = (args.id as string).trim()
          const found = findTaskRow(database, id)
          if (!found) return fail('找不到该任务，请先用 list_tasks 获取任务 ID')
          const { kind, project, row } = found
          if (name === 'get_task') return text({ project: taskProject(project), task: taskDetail(database, project, kind, row) })
          if (kind === 'requirements') database.deleteRequirement(id)
          else database.deleteBug(id)
          return text({ deleted: true, id, kind: taskKindName(kind), title: row.title, project: taskProject(project) })
        }
        case 'update_task':
          return database.withTaskWrite(() => {
            const found = findTaskRow(database, (args.id as string).trim())
            if (!found) return fail('找不到该任务，请先用 list_tasks 获取任务 ID')
            return writeTask(database, found.project, found.kind, args, found.row)
          })
        case 'create_task': {
          const kind = normalizeTaskKind(args.kind)
          if (!kind) return fail('请提供 kind：requirement 或 bug')
          if (typeof args.project !== 'string' || !args.project.trim()) return fail('请提供 project（项目名称或 ID）')
          const fields = args.description === undefined && typeof args.raw === 'string' && args.raw.trim()
            ? { ...args, description: args.raw }
            : args
          return database.withTaskWrite(() => {
            const project = resolveProject(database, args, { requireVault: false })
            if (!project) return fail('找不到该项目，请先用 list_projects 查看项目名称')
            return writeTask(database, project, kind, fields)
          })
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

/**
 * 按名称 / ID 解析项目；省略 project 时取第一个候选。
 * - requireVault=true（知识库工具）：候选限定已绑定 Vault 的项目，且结果必须有 vaultRoot
 * - requireVault=false（项目 / 任务清单工具）：任意项目即可
 */
function resolveProject(database: ProjectDatabase, args: Record<string, unknown>, options: { requireVault?: boolean } = {}) {
  const requireVault = options.requireVault !== false
  const projects = database.listProjects()
  const wanted = typeof args.project === 'string' ? args.project.trim() : ''
  const hit = wanted
    ? projects.find((project) => project.name === wanted || project.id === wanted)
    : projects.find((project) => (requireVault ? project.vaultRoot : true))
  return hit && (!requireVault || hit.vaultRoot) ? hit : undefined
}

function inputSchemaFor(name: string) {
  const projectProp = { type: 'string', description: '项目名称或 ID（省略时取第一个已绑定知识库的项目）' }
  const projectRequiredProp = { type: 'string', description: '项目名称或 ID（必填，可用 list_projects 查询）' }
  switch (name) {
    case 'list_projects':
      return { type: 'object', properties: {}, additionalProperties: false }
    case 'create_project':
      return {
        type: 'object',
        properties: {
          name: { type: 'string', description: '项目名称（必填）' },
          description: { type: 'string', description: '项目简介' },
          directory: { type: 'string', description: '本地目录（可选，全库内不可与其他项目重复）' },
          types: { type: 'array', items: { type: 'string', enum: [...PROJECT_TYPES] }, description: '项目类型子集' },
        },
        required: ['name'],
        additionalProperties: false,
      }
    case 'list_documents':
      return { type: 'object', properties: { project: projectProp }, additionalProperties: false }
    case 'read_document':
      return { type: 'object', properties: { project: projectProp, path: { type: 'string', description: '相对知识库根目录的路径' } }, required: ['path'], additionalProperties: false }
    case 'search_documents':
      return { type: 'object', properties: { project: projectProp, query: { type: 'string', description: '关键词' } }, required: ['query'], additionalProperties: false }
    case 'create_document':
      return { type: 'object', properties: { project: projectProp, path: { type: 'string', description: '相对知识库根目录的路径，分组文件夹遵循整理规则' }, content: { type: 'string' } }, required: ['path'], additionalProperties: false }
    case 'get_organization_rules':
      return { type: 'object', properties: { project: projectProp }, additionalProperties: false }
    case 'move_document':
      return {
        type: 'object',
        properties: {
          project: projectProp,
          from: { type: 'string', description: '源路径（文档或文件夹）' },
          to: { type: 'string', description: '目标路径：可以是目标分组文件夹（保留原文件名）或完整目标路径' },
        },
        required: ['from', 'to'],
        additionalProperties: false,
      }
    case 'write_document':
      return { type: 'object', properties: { project: projectProp, path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'], additionalProperties: false }
    case 'append_to_document':
      return { type: 'object', properties: { project: projectProp, path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'], additionalProperties: false }
    case 'get_task_field_guide':
      return { type: 'object', properties: {}, additionalProperties: false }
    case 'list_tasks':
      return { type: 'object', properties: TASK_LIST_SCHEMA, additionalProperties: false }
    case 'get_task':
    case 'delete_task':
      return { type: 'object', properties: { id: TASK_ID }, required: ['id'], additionalProperties: false }
    case 'create_task':
      return {
        type: 'object', properties: { project: TASK_PROJECT, kind: TASK_KIND, ...TASK_WRITE_SCHEMA, raw: TASK_RAW },
        required: ['project', 'kind', 'title'], additionalProperties: false,
      }
    case 'update_task':
      return {
        type: 'object', properties: { id: TASK_ID, ...TASK_WRITE_SCHEMA },
        required: ['id'], minProperties: 2, additionalProperties: false,
      }
    default:
      return { type: 'object', properties: {}, additionalProperties: false }
  }
}

/** 按任务 ID 在全部项目中查找需求 / BUG */
function findTaskRow(database: ProjectDatabase, id: string): { kind: 'requirements' | 'bugs'; project: Project; row: Requirement | Bug } | null {
  if (!id) return null
  for (const project of database.listProjects()) {
    const requirement = database.listRequirements(project.id).find((item) => item.id === id)
    if (requirement) return { kind: 'requirements', project, row: requirement }
    const bug = database.listBugs(project.id).find((item) => item.id === id)
    if (bug) return { kind: 'bugs', project, row: bug }
  }
  return null
}

const taskProject = ({ id, name }: Project) => ({ id, name })
const taskKindName = (kind: TaskKind) => kind === 'requirements' ? 'requirement' : 'bug'

function taskTimes(row: Requirement | Bug) {
  const legacy = row as typeof row & { createTime?: string; updateTime?: string }
  return {
    createdAt: row.createdAt || legacy.createTime || '',
    updatedAt: row.updatedAt || legacy.updateTime || '',
  }
}

function taskListRow(kind: TaskKind, row: Requirement | Bug, version = row.version) {
  const { attachments, ...rest } = row
  return { kind: taskKindName(kind), ...rest, version, ...taskTimes(row) }
}

function taskDetail(database: ProjectDatabase, project: Project, kind: TaskKind, row: Requirement | Bug) {
  const version = row.versionId ? database.listVersions(project.id).find((item) => item.id === row.versionId) : undefined
  const build = version?.builds.find((item) => item.id === row.buildId)
  const inspirations = kind === 'requirements'
    ? database.listInspirations().filter((item) => item.requirementId === row.id)
    : []
  return {
    ...taskListRow(kind, row, version?.version ?? row.version),
    versionId: row.versionId || null,
    buildId: row.buildId || null,
    versionContainer: version ? { id: version.id, version: version.version, status: version.status } : null,
    build: build ? { id: build.id, kind: build.kind, buildNumber: build.buildNumber, status: build.status } : null,
    inspirationIds: inspirations.map(({ id }) => id),
    inspirations: inspirations.map(({ id, projectId, content, source, status, tags }) => ({ id, projectId, content, source, status, tags })),
    attachments: (row.attachments ?? []).map(({ id, name, kind, size }) => ({ id, name, kind, size })),
  }
}

function listTaskResults(database: ProjectDatabase, args: Record<string, unknown>) {
  const project = resolveProject(database, args, { requireVault: false })
  if (!project || (typeof args.project === 'string' && !args.project.trim())) {
    return fail('找不到该项目，请先用 list_projects 查看项目名称')
  }
  const kind = args.kind === undefined ? undefined : normalizeTaskKind(args.kind)
  if (kind === null) return fail('kind 只支持 requirement 或 bug')
  if (args.priority !== undefined) {
    const parsed = parseTaskPatch({ priority: args.priority }, kind ?? 'requirements', { partial: true })
    if (!parsed.ok) return fail(parsed.error)
  }
  if (args.severity !== undefined) {
    const parsed = parseTaskPatch({ severity: args.severity }, kind ?? 'bugs', { partial: true })
    if (!parsed.ok) return fail(parsed.error)
  }
  if (args.priority !== undefined && args.severity !== undefined) return fail('priority 和 severity 分别用于不同类型，不能组合筛选')
  if (kind === 'bugs' && args.hasInspiration !== undefined) return fail('hasInspiration 仅用于筛选需求')
  const rows = [
    ...(kind !== 'bugs' ? database.listRequirements(project.id).map((row) => ({ row, kind: 'requirements' as const })) : []),
    ...(kind !== 'requirements' ? database.listBugs(project.id).map((row) => ({ row, kind: 'bugs' as const })) : []),
  ]
  if (typeof args.status === 'string') {
    const status = args.status.trim()
    const supported = (kind !== 'bugs' && resolveStatus('requirements', status)) ||
      (kind !== 'requirements' && resolveStatus('bugs', status)) || rows.some(({ row }) => row.status === status)
    if (!supported) return fail('status 与所选类型不符，可用 get_task_field_guide 查看状态')
  }
  const versionNames = new Map(database.listVersions(project.id).map(({ id, version }) => [id, version]))
  const inspirationCounts = new Map<string, number>()
  if (typeof args.hasInspiration === 'boolean') {
    for (const { requirementId } of database.listInspirations()) {
      if (requirementId) inspirationCounts.set(requirementId, (inspirationCounts.get(requirementId) ?? 0) + 1)
    }
  }
  const matching = rows
    .map(({ row, kind }) => ({ row, kind, version: versionNames.get(row.versionId ?? '') ?? row.version }))
    .filter(({ row, kind, version }) => matchesTaskFilters(row, kind, args, inspirationCounts.get(row.id) ?? 0, version))
    .sort((left, right) => {
      const order = taskTimes(left.row).updatedAt.localeCompare(taskTimes(right.row).updatedAt)
      return (args.sort === 'updated_asc' ? order : -order) || left.row.id.localeCompare(right.row.id)
    })
  const offset = typeof args.offset === 'number' ? args.offset : 0
  const limit = typeof args.limit === 'number' ? args.limit : undefined
  const page = matching.slice(offset, limit === undefined ? undefined : offset + limit)
  const requirements = page.filter((item) => item.kind === 'requirements').map(({ row, kind, version }) => taskListRow(kind, row, version))
  const bugs = page.filter((item) => item.kind === 'bugs').map(({ row, kind, version }) => taskListRow(kind, row, version))
  const requirementCount = matching.filter((item) => item.kind === 'requirements').length
  const hasMore = offset + page.length < matching.length
  return text({
    project: taskProject(project), counts: { requirements: requirementCount, bugs: matching.length - requirementCount },
    total: matching.length, offset, limit: limit ?? null, hasMore, nextOffset: hasMore ? offset + page.length : null,
    requirements, bugs,
  })
}

function taskAssignment(database: ProjectDatabase, project: Project, patch: TaskPatch, current?: Requirement | Bug) {
  if (patch.version === undefined && patch.versionId === undefined && patch.buildId === undefined) {
    return { versionId: current?.versionId || undefined, buildId: undefined }
  }
  const versions = database.listVersions(project.id)
  const resolvesVersion = patch.version !== undefined || patch.versionId !== undefined
  let versionId = patch.versionId === undefined ? current?.versionId || undefined : patch.versionId || undefined
  if (patch.version !== undefined) {
    versionId = versions.find((item) => normalizeTaskVersion(item.version).toLowerCase() === patch.version!.toLowerCase())?.id
    if (patch.version && !versionId) return { error: `该项目没有版本「${patch.version}」，可用 list_versions 查看` }
  }
  if (resolvesVersion && versionId && !versions.some((item) => item.id === versionId)) return { error: 'versionId 不属于该项目，可用 list_versions 查看' }
  if (patch.buildId) {
    const owner = versions.find((item) => item.builds.some((build) => build.id === patch.buildId))
    if (!owner) return { error: 'buildId 不属于该项目，可用 list_versions 查看' }
    if (resolvesVersion && owner.id !== versionId) return { error: 'buildId 与指定版本不匹配' }
    versionId = owner.id
  }
  return { versionId, buildId: patch.buildId }
}

function taskInspirations(database: ProjectDatabase, project: Project, ids: string[], taskId?: string) {
  const all = database.listInspirations()
  const links = new Set(ids)
  const found = all.filter((item) => links.has(item.id))
  if (found.length !== links.size) return { error: 'inspirationIds 含不存在的灵感，可用 list_inspirations 查看' }
  for (const item of found) {
    if (item.projectId && item.projectId !== project.id) return { error: `灵感 ${item.id} 属于其他项目` }
    if (item.requirementId && item.requirementId !== taskId) return { error: `灵感 ${item.id} 已关联其他需求，请先解除关联` }
  }
  return {
    attach: found.filter((item) => item.requirementId !== taskId || !taskId),
    detach: taskId ? all.filter((item) => item.requirementId === taskId && !links.has(item.id)) : [],
  }
}

function applyTaskInspirations(database: ProjectDatabase, requirementId: string, attach: Inspiration[], detach: Inspiration[]) {
  for (const item of attach) database.updateInspiration(item.id, { ...item, requirementId, status: 'adopted' })
  for (const item of detach) database.updateInspiration(item.id, { ...item, requirementId: undefined })
}

function writeTask(database: ProjectDatabase, project: Project, kind: TaskKind, args: Record<string, unknown>, current?: Requirement | Bug) {
  const parsed = parseTaskPatch(args, kind, { partial: Boolean(current) })
  if (!parsed.ok) return fail(parsed.error)
  const { version, versionId, buildId, inspirationIds, ...fields } = parsed.patch
  const assignment = taskAssignment(database, project, { version, versionId, buildId }, current)
  if (assignment.error) return fail(assignment.error)
  const inspirationChange = inspirationIds === undefined ? undefined : taskInspirations(database, project, inspirationIds, current?.id)
  if (inspirationChange?.error) return fail(inspirationChange.error)
  const input: BugInput = {
    ...current, ...fields, versionId: assignment.versionId, buildId: assignment.buildId,
    title: fields.title ?? current?.title ?? '',
  }
  const saved = kind === 'requirements'
    ? (current ? database.updateRequirement(current.id, input) : database.createRequirement(project.id, input))
    : (current ? database.updateBug(current.id, input) : database.createBug(project.id, input))
  if (!saved) return fail('写入失败：任务不存在')
  if (inspirationChange?.attach && inspirationChange.detach) {
    applyTaskInspirations(database, saved.id, inspirationChange.attach, inspirationChange.detach)
  }
  return text({
    ...(current ? { updated: true } : { created: true, project: project.name }),
    id: saved.id, kind: taskKindName(kind), title: saved.title, status: saved.status,
    task: taskDetail(database, project, kind, saved),
  })
}
