import { ActivityRecorder, type ActivityOutcome } from '../activity-feed'
import { classifyTool } from './mcp-activity'
import { resolveDomainProject } from './mcp-domain'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import path from 'node:path'
import fs from 'node:fs/promises'
import type { Bug, Project, Requirement } from '../../shared/models'
import { PROJECT_TYPES } from '../../shared/models'
import { normalizeVaultPath, resolveVaultAccess } from '../../shared/vault-permissions'
import type { ProjectDatabase, ProjectInput } from '../db/project-database'
import { contentRevision, VaultConflictError, type VaultService } from '../vault/vault-service'
import type { VaultPermissionService } from '../vault/vault-permissions'
import { TaskService } from '../tasks/task-service'
import { findTaskRow, taskDetail, taskKindName, taskListRow, taskProject, taskTimes } from '../tasks/task-presenter'
import {
  normalizeTaskKind, parseTaskPatch, validateProjectTypes, matchesTaskFilters,
  resolveStatus, type TaskKind,
} from '../tasks/task-fields'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv-provider.js'
import type { JsonSchemaType } from '@modelcontextprotocol/sdk/validation/types.js'
import { attachmentTools } from './mcp-attachments'
import { inspirationTools } from './mcp-inspirations'
import { versionTools } from './mcp-versions'
import { ORGANIZATION_RULES_TEXT, ORGANIZATION_RULES } from './mcp-rules'
import { TASK_FIELD_GUIDE_TEXT, TASK_FIELD_GUIDE_SUMMARY, BUG_COLLECT_TEMPLATE, REQUIREMENT_COLLECT_TEMPLATE, TASK_FIELD_NOTES } from './mcp-task-guide'
import { DOCUMENT_GUIDE_SUMMARY, DOCUMENT_GUIDE_TYPES, documentGuide } from './mcp-document-guide'
import { auditDocuments, type AuditDocumentInput } from './mcp-document-audit'

/**
 * MCP 运行环境。GUI 与 --mcp-http 进程都用 Electron app 懒加载得到；测试脚本可显式注入。
 */
export interface McpRuntime {
  version: string
  userDataDir: string
  exit(code: number): void
}

let mcpRuntime: McpRuntime | null = null

export function setMcpRuntime(runtime: McpRuntime): void {
  mcpRuntime = runtime
}

function currentRuntime(): McpRuntime {
  if (!mcpRuntime) {
    const { app } = require('electron') as typeof import('electron')
    mcpRuntime = {
      version: app.getVersion(),
      userDataDir: process.env.FISHBONE_USER_DATA || app.getPath('userData'),
      exit: (code) => app.exit(code),
    }
  }
  return mcpRuntime
}

/** MCP 开放配置存放位置：<userData>/mcp.json */
export function mcpConfigPath(): string {
  return path.join(currentRuntime().userDataDir, 'mcp.json')
}

/** 本地 HTTP 端点默认端口 */
export const DEFAULT_MCP_HTTP_PORT = 47821

export interface McpHttpConfig {
  enabled: boolean
  port: number
  token: string
}

export interface McpConfig {
  enabled: boolean
  allowWrite: boolean
  /** 本地 HTTP 端点；stdio 与 HTTP 可同时开启 */
  http: McpHttpConfig
}

const DEFAULT_CONFIG: McpConfig = { enabled: false, allowWrite: false, http: { enabled: false, port: DEFAULT_MCP_HTTP_PORT, token: '' } }

/** 归一化 HTTP 配置：缺字段或非法端口回退默认值，旧版 mcp.json 没有 http 字段也能读 */
function normalizeHttpConfig(raw: unknown): McpHttpConfig {
  const value = (raw ?? {}) as Partial<McpHttpConfig>
  const port = typeof value.port === 'number' && Number.isInteger(value.port) && value.port > 0 && value.port < 65536
    ? value.port
    : DEFAULT_MCP_HTTP_PORT
  return { enabled: value.enabled === true, port, token: typeof value.token === 'string' ? value.token : '' }
}

export async function readMcpConfig(): Promise<McpConfig> {
  try {
    const raw = await fs.readFile(mcpConfigPath(), 'utf8')
    const parsed = JSON.parse(raw) as Partial<McpConfig>
    return {
      enabled: parsed.enabled === true,
      allowWrite: parsed.allowWrite === true,
      // 旧配置只有 enabled：stdio 已下线，自动迁移为 HTTP 端点，避免升级后工具整体消失
      http: normalizeHttpConfig(parsed.http === undefined ? { enabled: parsed.enabled === true } : parsed.http),
    }
  } catch {
    return { ...DEFAULT_CONFIG, http: { ...DEFAULT_CONFIG.http } }
  }
}

export async function writeMcpConfig(next: Partial<McpConfig>): Promise<McpConfig> {
  const current = await readMcpConfig()
  const merged: McpConfig = {
    enabled: next.enabled ?? current.enabled,
    allowWrite: next.allowWrite ?? current.allowWrite,
    http: next.http ? normalizeHttpConfig({ ...current.http, ...next.http }) : current.http,
  }
  await fs.mkdir(path.dirname(mcpConfigPath()), { recursive: true })
  // 文件里有 HTTP 端点令牌：先以 0600 创建，再修正已存在文件的权限
  await fs.writeFile(mcpConfigPath(), JSON.stringify(merged, null, 2), { encoding: 'utf8', mode: 0o600 })
  await fs.chmod(mcpConfigPath(), 0o600).catch(() => undefined)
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

/** 工具参数说明（设置页展开详情用；直接从 inputSchema 推导，避免与校验 schema 漂移） */
export interface McpToolParam {
  name: string
  description: string
  required?: boolean
}

export interface McpToolEntry {
  name: string
  description: string
  write: boolean
  group: McpToolGroupId
  params?: ReadonlyArray<McpToolParam>
}

function schemaParams(schema: {
  properties?: Record<string, unknown>
  required?: readonly string[]
}): McpToolParam[] {
  return Object.entries(schema.properties ?? {}).map(([name, value]) => {
    const field = (value ?? {}) as { description?: unknown }
    return {
      name,
      description: typeof field.description === 'string' ? field.description : name,
      required: schema.required?.includes(name) || undefined,
    }
  })
}

const domainTools = [...inspirationTools, ...versionTools, ...attachmentTools]
const domainByName = new Map(domainTools.map(tool => [tool.name, tool]))

/** 非领域工具：知识库 + 项目 + 任务。参数说明统一由 inputSchemaFor 生成 */
const LITERAL_TOOLS: ReadonlyArray<Omit<McpToolEntry, 'params'>> = [
  { name: 'list_projects', description: '用户问「有哪些项目 / 某个项目是做什么的」，或任何操作前需要确定项目时使用。返回 id、名称、分类、类型与简介；不返回本机路径，知识库操作用项目名/ID + 相对路径。', write: false, group: 'basic' },
  {
    name: 'create_project',
    description: '用户要新建项目时使用。可带简介、分类、本地目录与项目类型；不写入示例数据，知识库绑定仍需在客户端操作。',
    write: true, group: 'basic',
  },
  {
    name: 'update_project',
    description: '用户要改项目名称、简介、分类、项目类型或图标时使用。只更新传入的字段；icon 传 data URL 设置图标、传空串清除。项目目录与知识库绑定仍归客户端。',
    write: true, group: 'basic',
  },
  {
    name: 'get_organization_rules',
    description: '整理或新建知识库文档前先调用。返回放置决策步骤、新建分组政策与当前可见分组列表（读锁分组不会列出）。',
    write: false, group: 'knowledge',
  },
  {
    name: 'get_document_guide',
    description: '写知识库文档前先调用。返回通用写作规范，以及 database（数据库设计）、api（接口文档）模板；省略 type 只返回通用规范。',
    write: false, group: 'knowledge',
  },
  {
    name: 'audit_documents',
    description: '用户说「知识库检查一下 / 有没有重复 / 文档规范吗 / 有没有断链」时使用。只读扫描：缺元信息、缺表格、空壳、过期、重复标题或开头、wiki 断链；不修改任何文件。',
    write: false, group: 'knowledge',
  },
  {
    name: 'list_documents',
    description: '用户问知识库里有什么、或写文档前确认目录时使用。受知识库权限限制，writable=false 表示 MCP 不可写。',
    write: false, group: 'knowledge',
  },
  {
    name: 'read_document',
    description: '需要读取文档正文时使用；读锁文件按不存在处理。',
    write: false, group: 'knowledge',
  },
  {
    name: 'search_documents',
    description: '用户说「找一下之前写过的 / 知识库里关于 X 的」时使用。在 Markdown 正文中搜关键词；读锁文件不会出现在结果里。',
    write: false, group: 'knowledge',
  },
  {
    name: 'create_folder',
    description: '用户要在知识库新建分组时使用。支持多级路径，目标分组写锁会拒绝；新建前先按 get_organization_rules 决策。',
    write: true, group: 'knowledge',
  },
  {
    name: 'create_document',
    description: '用户说「把这份内容放进知识库 / 建个新文档」时使用。放置位置先看 get_organization_rules 与 list_documents，不要猜目录。',
    write: true, group: 'knowledge',
  },
  {
    name: 'write_document',
    description: '整篇覆盖已有文档时使用。写锁会拒绝；想保留原文改用 append_to_document。',
    write: true, group: 'knowledge',
  },
  {
    name: 'append_to_document',
    description: '在文档末尾追加内容时使用（自动补空行）；写锁会拒绝。',
    write: true, group: 'knowledge',
  },
  {
    name: 'move_document',
    description: '整理知识库、把文档或文件夹挪到合适分组时使用。源或目标写锁会拒绝；批量收拢先出移动计划再逐条执行。',
    write: true, group: 'knowledge',
  },
  {
    name: 'delete_document',
    description: '用户明确要删文档或文件夹时使用。移入 Vault 的 .trash 可在 Finder 恢复；目标或文件夹内有受限文件时拒绝。',
    write: true, group: 'knowledge',
  },
  { name: 'get_task_field_guide', description: '建需求或 BUG 前先调用。返回字段拆分规则、任务关系与反馈采集模板。', write: false, group: 'tasks' },
  {
    name: 'list_tasks',
    description: '用户问某个需求/BUG 做到哪了、或建任务前查重时使用。支持关键词、状态、版本、标签筛选；详情用 get_task。',
    write: false, group: 'tasks',
  },
  {
    name: 'get_task',
    description: '读取单个需求或 BUG 的全部字段、版本与测试包、关联灵感与附件元数据；写完任务后回读核验。',
    write: false, group: 'tasks',
  },
  {
    name: 'create_task',
    description: '用户口述反馈、贴需求、提 BUG、说「记一下 / 记到项目里」时使用。字段怎么拆先看 get_task_field_guide，疑似重复先用 list_tasks 查重。',
    write: true, group: 'tasks',
  },
  {
    name: 'update_task',
    description: '推进状态、补字段或改优先级时使用。只改传入字段；状态推进要有依据（用户确认验收、构建已发布或测试结果）。',
    write: true, group: 'tasks',
  },
  {
    name: 'delete_task',
    description: '用户明确要删除需求或 BUG 时使用；删除需求会解除灵感关联。',
    write: true, group: 'tasks',
  },
]

/** 对外暴露的工具清单（设置页展示；params 与 inputSchema 同源） */
export const MCP_TOOLS: ReadonlyArray<McpToolEntry> = [
  ...domainTools.map(({ name, description, write, group, inputSchema }) => ({
    name, description, write, group,
    params: schemaParams(inputSchema),
  })),
  ...LITERAL_TOOLS.map((tool) => ({
    ...tool,
    params: schemaParams(inputSchemaFor(tool.name)),
  })),
]

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
})

const fail = (message: string) => ({
  isError: true,
  content: [{ type: 'text' as const, text: message }],
})

/** 知识库权限话术：读锁与"文件不存在"保持同一句，避免 Agent 确认被隐藏文件的存在 */
const HIDDEN_DOCUMENT = '找不到该文档，请先调用 list_documents 查看当前可访问的路径'
const WRITE_LOCKED = '该文件已设置「MCP 禁止写入」，请在 FishBone → 设置 → 集成 → 知识库权限 中解除后重试'
const CREATE_LOCKED = '目标分组已设置「MCP 禁止写入」，无法在其中新建文档'
const CREATE_FOLDER_LOCKED = '目标分组已设置「MCP 禁止写入」，无法在其中新建文件夹'
const MOVE_SOURCE_LOCKED = '该文件已设置「MCP 禁止写入」，无法移动'
const MOVE_TARGET_LOCKED = '目标位置已设置「MCP 禁止写入」，无法移动到该分组'
const DELETE_LOCKED = '该文件已设置「MCP 禁止写入」，无法删除'
const DELETE_TREE_LOCKED = '该文件夹内有受 MCP 限制的文件，无法删除'

/** 归一化 MCP 传入的知识库路径；create 时按 VaultService 规则补 .md */
function knowledgePath(value: unknown, options: { addMarkdownExtension?: boolean } = {}): string {
  const raw = String(value ?? '').trim()
  if (/^(?:[A-Za-z]:|\\\\|\/)/.test(raw)) {
    throw new Error('path 必须是相对知识库根目录的路径')
  }
  let clean = normalizeVaultPath(raw)
  if (options.addMarkdownExtension && clean && !clean.toLowerCase().endsWith('.md')) clean = `${clean}.md`
  return clean
}

/** 单次工具调用内的权限视图：读锁隐藏、写锁只挡写入 */
function knowledgeAccess(permissions: VaultPermissionService, project: Project) {
  const rows = permissions.list(project.id)
  const root = project.vaultRoot ?? ''
  return {
    readDenied: (target: string) => resolveVaultAccess(rows, root, target).denyRead,
    writeDenied: (target: string) => resolveVaultAccess(rows, root, target).denyWrite,
  }
}

/** 工具目录与校验器只依赖静态 schema：缓存一次，供每个 HTTP 会话复用 */
function buildToolCatalog() {
  const validator = new AjvJsonSchemaValidator()
  const tools = MCP_TOOLS.map(tool => {
    const inputSchema = domainByName.get(tool.name)?.inputSchema ?? inputSchemaFor(tool.name)
    return { name: tool.name, description: tool.description, inputSchema,
      annotations: { readOnlyHint: !tool.write, openWorldHint: false } }
  })
  const validators = new Map(tools.map(tool => [tool.name, validator.getValidator(tool.inputSchema as JsonSchemaType)]))
  return { tools, validators }
}

let catalogCache: ReturnType<typeof buildToolCatalog> | undefined

function toolCatalog(): ReturnType<typeof buildToolCatalog> {
  catalogCache ??= buildToolCatalog()
  return catalogCache
}

/**
 * 构建一份 FishBone MCP 服务实例（不含传输层）。
 * stdio 与 HTTP 共用；HTTP 每个会话使用独立实例，服务本体不持有连接状态。
 */
export function createFishboneMcpServer(
  database: ProjectDatabase,
  vault: VaultService,
  vaultPermissions: VaultPermissionService,
): Server {
  const server = new Server(
    { name: 'fishbone', version: currentRuntime().version },
    { capabilities: { tools: {} }, instructions: [
      'list_projects 返回项目 ID。通过 list_inspirations、list_tasks 和 list_versions 查找记录；关联需求、灵感、版本和测试包时使用返回的 ID。',
      '知识库文件可能被用户设置为「禁止读取」或「禁止写入」：被禁止读取的文件不会出现在 list_documents 与 search_documents 中，不要猜测路径或反复重试；list_documents 返回的 writable=false 表示该文件不可写。',
      ORGANIZATION_RULES_TEXT, TASK_FIELD_GUIDE_SUMMARY, DOCUMENT_GUIDE_SUMMARY,
    ].join('\n\n') },
  )

  const taskService = new TaskService(database)
  const { tools, validators } = toolCatalog()
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools,
  }))

  const activities = new ActivityRecorder(currentRuntime().userDataDir, 'mcp')
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name
    const args = (request.params.arguments ?? {}) as Record<string, unknown>
    const tool = MCP_TOOLS.find((item) => item.name === name)
    if (!tool) return fail(`未知工具：${name}`)
    const descriptor = classifyTool(name, tool.group, tool.write)
    let resource: string | undefined
    let projectId: string | undefined
    let committed = false
    let finish: ReturnType<ActivityRecorder['begin']> | undefined
    const begin = () => {
      if (!finish) finish = activities.begin({ ...descriptor, projectId })
    }
    const rejected = (message: string) => {
      begin()
      finish!('failed')
      return fail(message)
    }
    const permissions = await readMcpConfig()
    if (!permissions.enabled) return rejected('MCP 服务已关闭，请在 FishBone 设置中启用')
    if (tool.write && !permissions.allowWrite) {
      return rejected('当前为只读模式：请在 FishBone → 设置 → MCP 中开启「允许写入」')
    }
    const execute = async () => {
    try {
      const validation = validators.get(name)!(args)
      if (!validation.valid) return fail(`${name} 参数不符合要求：${validation.errorMessage}`)
      const domain = domainByName.get(name)
      if (domain) {
        if (args.project !== undefined || domain.group === 'versions') {
          try { projectId = resolveDomainProject(database, args.project).id } catch { /* handler returns its normal error */ }
        }
        begin()
        const result = await domain.run(database, args, currentRuntime().userDataDir)
        if (result && typeof result === 'object') {
          const row = result as Record<string, unknown>
          if (typeof row.projectId === 'string') projectId = row.projectId
          if (typeof row.id === 'string') resource = row.id
        }
        return text(result)
      }
      switch (name) {
        case 'list_projects': {
          begin()
          const projects = database.listProjects()
          /* 不返回 directory / vaultRoot：Agent 只需要项目 ID 与相对路径，绝对路径不离开 MCP */
          return text(projects.map((project) => ({
            id: project.id,
            name: project.name,
            category: project.category || null,
            types: project.types ?? [],
            intro: project.description ?? null,
          })))
        }
        case 'create_project': {
          const name = String(args.name ?? '').trim()
          if (!name) return fail('请提供 name（项目名称）')
          const typesCheck = validateProjectTypes(args.types)
          if (!typesCheck.ok) return fail(typesCheck.error)
          const directory = typeof args.directory === 'string' ? args.directory.trim() : ''
          const category = typeof args.category === 'string' ? args.category.trim() : ''
          begin()
          const project = database.createProject({
            name,
            description: typeof args.description === 'string' ? args.description : undefined,
            category: category || undefined,
            directory: directory || undefined,
            types: typesCheck.types.length > 0 ? typesCheck.types : undefined,
          }, { seedSampleData: false })
          projectId = resource = project.id
          return text({
            created: true,
            id: project.id,
            name: project.name,
            category: project.category || null,
            directory: project.directory ?? null,
            types: project.types ?? [],
            note: '新项目尚未绑定知识库：文档类工具暂不可用于该项目，绑定 Vault 请在客户端中操作',
          })
        }
        case 'update_project': {
          const target = resolveProject(database, args, { requireVault: false })
          if (!target) return fail('找不到该项目，请先调用 list_projects 确认项目名称或 ID')
          const patch: ProjectInput = {}
          if (args.name !== undefined) {
            const value = String(args.name).trim()
            if (!value) return fail('name 不能为空')
            patch.name = value
          }
          if (args.description !== undefined) patch.description = String(args.description)
          if (args.category !== undefined) patch.category = String(args.category).trim()
          if (args.types !== undefined) {
            const typesCheck = validateProjectTypes(args.types)
            if (!typesCheck.ok) return fail(typesCheck.error)
            patch.types = typesCheck.types
          }
          if (args.icon !== undefined) {
            const icon = String(args.icon).trim()
            if (icon && !/^data:image\/[a-z0-9.+-]+;base64,/i.test(icon)) {
              return fail('icon 需为 data:image/...;base64,... 形式的图片数据，或传空串清除')
            }
            patch.icon = icon
          }
          if (Object.keys(patch).length === 0) return fail('没有要修改的字段：name、description、category、types、icon 至少提供一个')
          begin()
          const updated = database.updateProject(target.id, patch)
          if (!updated) return fail('找不到该项目，请先调用 list_projects 确认项目名称或 ID')
          projectId = resource = updated.id
          /* 图标数据较长，回执只报状态，不回显内容 */
          return text({
            updated: true,
            id: updated.id,
            name: updated.name,
            category: updated.category || null,
            description: updated.description,
            types: updated.types ?? [],
            icon: updated.icon ? '已设置' : null,
          })
        }
        case 'get_document_guide': {
          const type = typeof args.type === 'string' ? args.type : 'general'
          const guide = documentGuide(type)
          if (!guide) return fail(`不支持的文档类型：${type}（可选：${DOCUMENT_GUIDE_TYPES.join('、')}）`)
          begin()
          return text({ type, guide })
        }
        case 'audit_documents': {
          const project = resolveProject(database, args)
          if (!project) return fail('找不到该项目，或该项目未绑定知识库')
          projectId = project.id
          begin()
          const access = knowledgeAccess(vaultPermissions, project)
          const limit = typeof args.limit === 'number' ? Math.min(args.limit, 500) : 200
          const staleDays = typeof args.staleDays === 'number' ? args.staleDays : 180
          const allMarkdown = (await vault.listDocuments(project.id)).filter((entry) => (entry.ext ?? '.md') === '.md')
          const readable = allMarkdown.filter((entry) => !access.readDenied(entry.path))
          const picked = readable.slice(0, limit)
          const docs: AuditDocumentInput[] = []
          let unreadable = 0
          for (const entry of picked) {
            try {
              const file = await vault.read(project.id, entry.path)
              docs.push({ path: entry.path, title: entry.title, content: file.content })
            } catch {
              unreadable += 1
            }
          }
          const report = auditDocuments(docs, { staleDays, today: new Date() })
          return text({
            project: project.name,
            scanned: report.scanned,
            skipped: {
              byPermission: allMarkdown.length - readable.length,
              byLimit: readable.length - picked.length,
              unreadable,
            },
            summary: report.counts,
            duplicates: report.duplicates,
            brokenLinks: report.brokenLinks,
            documents: report.documents.slice(0, 50),
            documentsTruncated: report.documents.length > 50,
            note: '只读检查，未修改任何文件；documents 只列有问题的文档',
          })
        }
        case 'list_documents': {
          const project = resolveProject(database, args)
          if (!project) return fail('找不到该项目，或该项目未绑定知识库')
          const access = knowledgeAccess(vaultPermissions, project)
          projectId = project.id
          begin()
          const [entries, folders] = await Promise.all([
            vault.listDocuments(project.id),
            vault.listFolders(project.id),
          ])
          const documents = entries
            .filter((entry) => !access.readDenied(entry.path))
            .map((entry) => ({ ...entry, writable: !access.writeDenied(entry.path) }))
          return text({
            folders: folders.filter((folder) => !access.readDenied(folder)),
            documents,
          })
        }
        case 'get_organization_rules': {
          const project = resolveProject(database, args)
          projectId = project?.id
          begin()
          const folders = project ? await vault.listFolders(project.id).catch(() => []) : []
          const access = project ? knowledgeAccess(vaultPermissions, project) : null
          const visibleFolders = access ? folders.filter((folder) => !access.readDenied(folder)) : folders
          return text({
            rules: ORGANIZATION_RULES,
            rulesText: ORGANIZATION_RULES_TEXT,
            currentFolders: visibleFolders,
            note: folders.length === 0
              ? '该项目尚未绑定知识库：规则仍适用，绑定后可再用 list_documents 查看实际分组'
              : visibleFolders.length !== folders.length
                ? '以上 currentFolders 是该知识库当前可见的分组文件夹；部分分组因知识库权限不可见，放置时不要落在不可见分组'
                : '以上 currentFolders 是该知识库当前的分组文件夹；放置/收拢时以它为准',
          })
        }
        case 'move_document': {
          const project = resolveProject(database, args)
          if (!project) return fail('找不到该项目，或该项目未绑定知识库')
          const from = knowledgePath(args.from)
          const to = knowledgePath(args.to)
          if (!from || !to) return fail('请提供 from 与 to')
          const trailingSlash = /[\\/]\s*$/.test(String(args.to ?? ''))
          const destination = trailingSlash ? `${to}/` : to
          const access = knowledgeAccess(vaultPermissions, project)
          if (access.writeDenied(from)) return fail(MOVE_SOURCE_LOCKED)
          if (access.writeDenied(to)) return fail(MOVE_TARGET_LOCKED)
          projectId = project.id
          begin()
          const result = await vault.moveDocument(project.id, from, destination)
          committed = true
          resource = result.path
          vaultPermissions.moved(project.id, from, result.path)
          return text({ moved: true, from, to: result.path })
        }
        case 'delete_document': {
          const project = resolveProject(database, args)
          if (!project) return fail('找不到该项目，或该项目未绑定知识库')
          const target = knowledgePath(args.path)
          if (!target) return fail('请提供 path')
          const access = knowledgeAccess(vaultPermissions, project)
          /* 读锁按「不存在」处理，避免删除接口确认隐藏文件的存在 */
          if (access.readDenied(target)) return fail(HIDDEN_DOCUMENT)
          if (access.writeDenied(target)) return fail(DELETE_LOCKED)
          /* 文件夹递归删除前先看内部：任何一个受读/写限制的子项都拒绝整个删除 */
          projectId = project.id
          begin()
          const [entries, folders] = await Promise.all([
            vault.listDocuments(project.id),
            vault.listFolders(project.id),
          ])
          const isFolder = folders.includes(target)
          if (isFolder) {
            const prefix = `${target}/`
            const descendants = [
              ...folders.filter((folder) => folder.startsWith(prefix)),
              ...entries.filter((entry) => entry.path.startsWith(prefix)).map((entry) => entry.path),
            ]
            if (descendants.some((child) => access.readDenied(child) || access.writeDenied(child))) {
              return fail(DELETE_TREE_LOCKED)
            }
          }
          /* 与桌面端删除一致：权限记录留在原路径，不跟随进 .trash（恢复后锁仍然生效） */
          descriptor.subject = isFolder ? 'folder' : 'document'
          projectId = project.id
          begin()
          const result = await vault.trashPath(project.id, target)
          resource = target
          return text({ deleted: target, kind: isFolder ? 'folder' : 'file', movedTo: result.movedTo })
        }
        case 'read_document': {
          const project = resolveProject(database, args)
          if (!project) return fail('找不到该项目，或该项目未绑定知识库')
          const target = knowledgePath(args.path)
          if (!target) return fail('请提供 path')
          if (knowledgeAccess(vaultPermissions, project).readDenied(target)) return fail(HIDDEN_DOCUMENT)
          projectId = project.id
          begin()
          const doc = await vault.read(project.id, target).catch((error: NodeJS.ErrnoException) => {
            if (error?.code === 'ENOENT') return null
            throw error
          })
          if (!doc) return fail(HIDDEN_DOCUMENT)
          return text({ path: doc.path, updatedAt: doc.updatedAt, size: doc.size, content: doc.content, revision: doc.revision })
        }
        case 'search_documents': {
          const project = resolveProject(database, args)
          if (!project) return fail('找不到该项目，或该项目未绑定知识库')
          const keyword = String(args.query ?? '').trim().toLowerCase()
          if (!keyword) return fail('请提供 query 关键词')
          const access = knowledgeAccess(vaultPermissions, project)
          projectId = project.id
          begin()
          const entries = await vault.listDocuments(project.id)
          const hits: Array<{ path: string; title: string; snippet: string }> = []
          for (const entry of entries) {
            if (entry.ext !== '.md') continue
            if (access.readDenied(entry.path)) continue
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
        case 'create_folder': {
          const project = resolveProject(database, args)
          if (!project) return fail('找不到该项目，或该项目未绑定知识库')
          const target = knowledgePath(args.path)
          if (!target) return fail('请提供 path（相对知识库根目录，如 "02 设计/组件"）')
          if (knowledgeAccess(vaultPermissions, project).writeDenied(target)) return fail(CREATE_FOLDER_LOCKED)
          projectId = project.id
          begin()
          const folder = await vault.createFolder(project.id, target)
          resource = folder
          return text({ created: folder })
        }
        case 'create_document': {
          const project = resolveProject(database, args)
          if (!project) return fail('找不到该项目，或该项目未绑定知识库')
          const target = knowledgePath(args.path, { addMarkdownExtension: true })
          if (!target) return fail('请提供 path（相对知识库根目录，如 "01 需求/登录.md"）')
          if (knowledgeAccess(vaultPermissions, project).writeDenied(target)) return fail(CREATE_LOCKED)
          projectId = project.id
          begin()
          const entry = await vault.createDocument(project.id, target)
          resource = entry.path
          committed = true
          const content = typeof args.content === 'string' ? args.content : ''
          if (content) await vault.writeDocument(project.id, entry.path, content)
          return text({ created: entry.path })
        }
        case 'write_document': {
          const project = resolveProject(database, args)
          if (!project) return fail('找不到该项目，或该项目未绑定知识库')
          const target = knowledgePath(args.path)
          if (!target) return fail('请提供 path')
          if (typeof args.content !== 'string') return fail('请提供 content')
          if (knowledgeAccess(vaultPermissions, project).writeDenied(target)) return fail(WRITE_LOCKED)
          const expectedRevision = typeof args.expectedRevision === 'string' && args.expectedRevision.trim()
            ? args.expectedRevision.trim()
            : undefined
          projectId = project.id
          begin()
          try {
            const result = await vault.writeDocument(project.id, target, args.content, expectedRevision)
            resource = result.path
            return text({ path: result.path, updatedAt: result.updatedAt, size: result.size, revision: await vault.revisionOf(project.id, target) })
          } catch (error) {
            if (error instanceof VaultConflictError) {
              return fail(JSON.stringify({
                code: 'revision_conflict',
                message: '文档已被其他会话修改，请重新 read_document 后再写',
                currentRevision: error.currentRevision,
              }))
            }
            throw error
          }
        }
        case 'append_to_document': {
          const project = resolveProject(database, args)
          if (!project) return fail('找不到该项目，或该项目未绑定知识库')
          const target = knowledgePath(args.path)
          if (!target) return fail('请提供 path')
          if (knowledgeAccess(vaultPermissions, project).writeDenied(target)) return fail(WRITE_LOCKED)
          projectId = project.id
          begin()
          const existing = await vault.read(project.id, target)
          const addition = String(args.content ?? '')
          const next = `${existing.content.replace(/\s*$/, '')}\n\n${addition}\n`
          /* 以刚读到的内容指纹做比较交换：读与写之间若有人写入，这里会冲突而不是覆盖 */
          let result
          try {
            result = await vault.writeDocument(project.id, target, next, contentRevision(existing.content))
          } catch (error) {
            if (error instanceof VaultConflictError) {
              return fail(JSON.stringify({
                code: 'revision_conflict',
                message: '追加前文档已被其他会话修改，请重新 read_document 后再追加',
                currentRevision: error.currentRevision,
              }))
            }
            throw error
          }
          resource = result.path
          return text({ path: result.path, updatedAt: result.updatedAt })
        }
        case 'get_task_field_guide':
          begin()
          return text({ guide: TASK_FIELD_GUIDE_TEXT, fields: TASK_FIELD_NOTES, templates: { requirement: REQUIREMENT_COLLECT_TEMPLATE, bug: BUG_COLLECT_TEMPLATE } })
        case 'list_tasks':
          projectId = resolveProject(database, args, {requireVault:false})?.id
          begin()
          return listTaskResults(database, args)
        case 'get_task':
        case 'delete_task': {
          const id = (args.id as string).trim()
          const found = findTaskRow(database, id)
          if (!found) return fail('找不到该任务，请先用 list_tasks 获取任务 ID')
          const { kind, project, row } = found
          projectId = found.project.id
          resource = found.row.id
          begin()
          if (name === 'get_task') return text({ project: taskProject(project), task: taskDetail(database, project, kind, row) })
          if (kind === 'requirements') database.deleteRequirement(id)
          else database.deleteBug(id)
          return text({ deleted: true, id, kind: taskKindName(kind), title: row.title, project: taskProject(project) })
        }
        case 'update_task': {
          const found = findTaskRow(database, (args.id as string).trim())
          if (!found) return fail('找不到该任务，请先用 list_tasks 获取任务 ID')
          if (args.expectedStatus !== undefined) {
            const currentStatus = resolveStatus(found.kind, found.row.status) ?? found.row.status
            const expectedStatus = resolveStatus(found.kind, String(args.expectedStatus)) ?? String(args.expectedStatus)
            if (currentStatus !== expectedStatus) {
              return fail(JSON.stringify({
                code: 'status_conflict',
                message: '任务状态已被其他会话修改，请重新 get_task 后再更新',
                currentStatus,
              }))
            }
          }
          projectId = found.project.id
          resource = found.row.id
          begin()
          return writeTask(database, taskService, found.project, found.kind, args, found.row)
        }
        case 'create_task': {
          const kind = normalizeTaskKind(args.kind)
          if (!kind) return fail('请提供 kind：requirement 或 bug')
          if (typeof args.project !== 'string' || !args.project.trim()) return fail('请提供 project（项目名称或 ID）')
          const fields = args.description === undefined && typeof args.raw === 'string' && args.raw.trim()
            ? { ...args, description: args.raw }
            : args
          const project = resolveProject(database, args, { requireVault: false })
          if (!project) return fail('找不到该项目，请先用 list_projects 查看项目名称')
          projectId = project.id
          begin()
          return writeTask(database, taskService, project, kind, fields)
        }
        default:
          return fail(`工具未实现：${name}`)
      }
    } catch (error) {
      return fail(`${name} 执行失败：${(error as Error).message}`)
    }
    }
    const result = await execute()
    begin()
    const outcome: ActivityOutcome = 'isError' in result && result.isError ? (committed ? 'partial' : 'failed') : 'succeeded'
    finish!(outcome, outcome === 'failed' ? undefined : resource, projectId)
    return result
  })

  return server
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
  switch (name) {
    case 'list_projects':
      return { type: 'object', properties: {}, additionalProperties: false }
    case 'create_project':
      return {
        type: 'object',
        properties: {
          name: { type: 'string', description: '项目名称（必填）' },
          description: { type: 'string', description: '项目简介' },
          category: { type: 'string', description: '项目分类（自由文本；不存在时自动创建）' },
          directory: { type: 'string', description: '本地目录（可选，全库内不可与其他项目重复）' },
          types: { type: 'array', items: { type: 'string', enum: [...PROJECT_TYPES] }, description: '项目类型子集' },
        },
        required: ['name'],
        additionalProperties: false,
      }
    case 'update_project':
      return {
        type: 'object',
        properties: {
          project: projectProp,
          name: { type: 'string', minLength: 1, description: '新的项目名称（省略则不改）' },
          description: { type: 'string', description: '新的项目简介（省略则不改）' },
          category: { type: 'string', description: '新的项目分类（省略则不改；空串表示清空）' },
          types: { type: 'array', items: { type: 'string', enum: [...PROJECT_TYPES] }, description: '新的项目类型子集（省略则不改；[] 清空）' },
          icon: { type: 'string', description: '项目图标：data:image/...;base64,... 形式的图片数据；空串表示清除图标' },
        },
        required: ['project'],
        additionalProperties: false,
      }
    case 'get_document_guide':
      return {
        type: 'object',
        properties: {
          type: { type: 'string', enum: [...DOCUMENT_GUIDE_TYPES], description: '文档类型：general 通用、database 数据库设计、api 接口文档；省略按 general' },
        },
        additionalProperties: false,
      }
    case 'audit_documents':
      return {
        type: 'object',
        properties: {
          project: projectProp,
          staleDays: { type: 'integer', minimum: 30, maximum: 3650, description: '「最后核验」超过多少天算过期，默认 180' },
          limit: { type: 'integer', minimum: 1, maximum: 500, description: '最多扫描多少篇文档，默认 200' },
        },
        additionalProperties: false,
      }
    case 'list_documents':
      return { type: 'object', properties: { project: projectProp }, additionalProperties: false }
    case 'read_document':
      return { type: 'object', properties: { project: projectProp, path: { type: 'string', description: '相对知识库根目录的路径' } }, required: ['path'], additionalProperties: false }
    case 'search_documents':
      return { type: 'object', properties: { project: projectProp, query: { type: 'string', description: '关键词' } }, required: ['query'], additionalProperties: false }
    case 'create_folder':
      return { type: 'object', properties: { project: projectProp, path: { type: 'string', description: '相对知识库根目录的文件夹路径，可多级，如 "02 设计/组件"' } }, required: ['path'], additionalProperties: false }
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
    case 'delete_document':
      return {
        type: 'object',
        properties: {
          project: projectProp,
          path: { type: 'string', description: '相对知识库根目录的路径（文档或文件夹）' },
        },
        required: ['path'],
        additionalProperties: false,
      }
    case 'write_document':
      return {
        type: 'object',
        properties: {
          project: projectProp,
          path: { type: 'string' },
          content: { type: 'string' },
          expectedRevision: { type: 'string', minLength: 6, maxLength: 64, description: '可选：read_document 返回的 revision；与磁盘内容不一致时拒绝写入，避免并发覆盖' },
        },
        required: ['path', 'content'],
        additionalProperties: false,
      }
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
        type: 'object',
        properties: {
          id: TASK_ID,
          ...TASK_WRITE_SCHEMA,
          expectedStatus: { type: 'string', description: '可选：get_task 拿到的当前状态；不一致时拒绝更新，避免覆盖别人的状态迁移' },
        },
        required: ['id'], minProperties: 2, additionalProperties: false,
      }
    default:
      return { type: 'object', properties: {}, additionalProperties: false }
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

function writeTask(
  database: ProjectDatabase,
  taskService: TaskService,
  project: Project,
  kind: TaskKind,
  args: Record<string, unknown>,
  current?: Requirement | Bug,
) {
  try {
    const { row: saved } = taskService.saveFromArgs(project, kind, args, current)
    return text({
      ...(current ? { updated: true } : { created: true, project: project.name }),
      id: saved.id, kind: taskKindName(kind), title: saved.title, status: saved.status,
      task: taskDetail(database, project, kind, saved),
    })
  } catch (error) {
    return fail((error as Error).message)
  }
}
