import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { app } from 'electron'
import path from 'node:path'
import fs from 'node:fs/promises'
import type { Bug, Project, Requirement } from '../../shared/models'
import { PROJECT_TYPES } from '../../shared/models'
import type { ProjectDatabase, RequirementInput, BugInput } from '../db/project-database'
import type { VaultService } from '../vault/vault-service'
import {
  normalizeTaskKind, parseTaskPatch, validateProjectTypes,
  REQUIREMENT_STATUS_OPTIONS, BUG_STATUS_OPTIONS,
} from './mcp-task-fields'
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
  { id: 'tasks', label: '任务清单' },
] as const

type McpToolGroupId = (typeof MCP_TOOL_GROUPS)[number]['id']

/** 任务字段的采集说明（create_task / update_task 共用；update 按需传入，不传不修改） */
const TASK_FIELD_PARAMS: ReadonlyArray<McpToolParam> = [
  { name: 'title', description: '标题：条件+现象（BUG，如「iOS 18 打开知识库列表闪退」）或 动词+能力（需求，如「支持导出 Markdown」），≤30 字；create 必填' },
  { name: 'description', description: '详细描述（Markdown）：BUG 只写现象与影响；需求用 ## 背景 / ## 价值' },
  { name: 'status', description: '需求：inbox/evaluating/planned/doing/verifying/done/dropped；BUG：open/in_progress/pending_verify/verified/cannot_repro/wontfix（兼容中文名；不传按类型默认）' },
  { name: 'category', description: '分类（自由文本，与客户端分类库联动）' },
  { name: 'tags', description: '标签数组（与客户端标签库联动）' },
  { name: 'source', description: '来源渠道（小红书/App Store 评论/用户访谈/自测…）' },
  { name: 'contact', description: '联系方式：优先能直接联系到的（QQ 填 QQ 号；有昵称用「昵称+QQ号」）' },
  { name: 'priority', description: '优先级（仅需求）：P0 立即做 / P1 本版本 / P2 常规 / P3 以后再说' },
  { name: 'severity', description: '严重程度（仅 BUG）：blocker 崩溃/数据丢失 / critical 主流程不可用 / major 有替代 / minor 轻微' },
  { name: 'version', description: '目标版本号文本（0.2.0，容忍 v 前缀；空串退回未分配池；可先 list_versions 查询）' },
  { name: 'acceptance', description: '验收标准：可独立验证的条件列表' },
  { name: 'raw', description: '快速通道（仅 create）：字段拆分不确定时只传原始反馈全文，原样存入 description 待人工整理' },
]

/** 工具参数说明（设置页展开详情用；与 inputSchemaFor 保持一致） */
export interface McpToolParam {
  name: string
  description: string
  required?: boolean
}

/** 对外暴露的工具清单（同时用于设置页展示，可展开查看参数说明） */
export const MCP_TOOLS: ReadonlyArray<{
  name: string
  description: string
  write: boolean
  group: McpToolGroupId
  params?: ReadonlyArray<McpToolParam>
}> = [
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
  { name: 'get_task_field_guide', description: '获取需求/BUG 的字段采集指南：每个字段放什么、文本编排格式与采集模板（收集反馈前先获取）', write: false, group: 'tasks', params: [] },
  {
    name: 'list_tasks', description: '列出项目的任务清单（需求与 BUG）', write: false, group: 'tasks',
    params: [
      { name: 'project', description: '项目名称或 ID（省略时取第一个项目）' },
      { name: 'kind', description: 'requirement 或 bug，省略返回两类' },
    ],
  },
  {
    name: 'create_task', description: '新建需求（requirement）或 BUG（bug）；信息拆分与文本编排遵循 get_task_field_guide 字段指南', write: true, group: 'tasks',
    params: [
      { name: 'kind', description: 'requirement（需求）或 bug（BUG）', required: true },
      ...TASK_FIELD_PARAMS.filter((p) => p.name !== 'title'),
      { name: 'title', description: '标题：条件+现象（BUG）或 动词+能力（需求），≤30 字', required: true },
    ],
  },
  {
    name: 'update_task', description: '按 id 更新一条需求或 BUG，只传需要修改的字段（字段说明同 create_task）', write: true, group: 'tasks',
    params: [
      { name: 'id', description: '任务 id（list_tasks 可查）', required: true },
      { name: 'title', description: '新标题（按需修改）' },
      ...TASK_FIELD_PARAMS.filter((p) => p.name !== 'title'),
    ],
  },
  {
    name: 'delete_task', description: '按 id 删除一条需求或 BUG', write: true, group: 'tasks',
    params: [{ name: 'id', description: '任务 id（list_tasks 可查）', required: true }],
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
    process.exit(1)
  }

  const server = new Server(
    { name: 'fishbone', version: app.getVersion() },
    { capabilities: { tools: {} }, instructions: `${ORGANIZATION_RULES_TEXT}\n\n${TASK_FIELD_GUIDE_SUMMARY}` },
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
        case 'list_tasks': {
          const project = resolveProject(database, args, { requireVault: false })
          if (!project) return fail('找不到该项目，请先用 list_projects 查看项目名称')
          const kind = args.kind !== undefined ? normalizeTaskKind(args.kind) : null
          if (args.kind !== undefined && !kind) return fail('kind 只支持 requirement 或 bug')
          const requirements = kind !== 'bugs' ? database.listRequirements(project.id) : []
          const bugs = kind !== 'requirements' ? database.listBugs(project.id) : []
          return text({
            project: { id: project.id, name: project.name },
            counts: { requirements: requirements.length, bugs: bugs.length },
            requirements: requirements.map((row) => serializeTask('requirement', row)),
            bugs: bugs.map((row) => serializeTask('bug', row)),
          })
        }
        case 'create_task': {
          const kind = normalizeTaskKind(args.kind)
          if (!kind) return fail('请提供 kind：requirement 或 bug')
          const project = resolveProject(database, args, { requireVault: false })
          if (!project) return fail('找不到该项目，请先用 list_projects 查看项目名称')
          // 字段拆分不确定时允许只传 raw 原始反馈：原样存入 description，待人工整理
          const effectiveArgs =
            typeof args.description !== 'string' && typeof args.raw === 'string' && args.raw.trim()
              ? { ...args, description: args.raw.trim() }
              : args
          const parsed = parseTaskPatch(effectiveArgs, kind, { partial: false })
          if (!parsed.ok) return fail(parsed.error)
          const patch = parsed.patch
          const versionId = await resolveVersionArg(database, project, patch.version)
          if (typeof versionId !== 'string') return fail(versionId.error)
          if (kind === 'requirements') {
            const created = database.createRequirement(project.id, {
              title: patch.title as string,
              source: patch.source,
              contact: patch.contact,
              description: patch.description,
              priority: patch.priority ?? 'P2',
              status: patch.status ?? 'inbox',
              category: patch.category,
              tags: patch.tags,
              versionId: versionId || undefined,
              projectTypes: patch.projectTypes,
              acceptance: patch.acceptance,
            })
            return text({ created: true, kind: 'requirement', id: created.id, project: project.name, title: created.title, status: created.status })
          }
          const created = database.createBug(project.id, {
            title: patch.title as string,
            source: patch.source,
            contact: patch.contact,
            description: patch.description,
            severity: patch.severity ?? 'major',
            status: patch.status ?? 'open',
            category: patch.category,
            tags: patch.tags,
            versionId: versionId || undefined,
            projectTypes: patch.projectTypes,
            acceptance: patch.acceptance,
            fixVersion: patch.fixVersion,
            reproRate: patch.reproRate,
            environment: patch.environment,
            reproSteps: patch.reproSteps,
            expected: patch.expected,
            actual: patch.actual,
            closeReason: patch.closeReason,
          })
          return text({ created: true, kind: 'bug', id: created.id, project: project.name, title: created.title, status: created.status })
        }
        case 'update_task': {
          const id = String(args.id ?? '').trim()
          if (!id) return fail('请提供 id（任务 ID，可先 list_tasks 获取）')
          const found = findTaskRow(database, id)
          if (!found) return fail('找不到该任务，请先用 list_tasks 获取任务 id')
          const parsed = parseTaskPatch(args, found.kind, { partial: true })
          if (!parsed.ok) return fail(parsed.error)
          const patch = parsed.patch
          if (found.kind === 'requirements') {
            const current = found.row as Requirement
            const versionId = await resolveVersionArg(database, found.project, patch.version, current.versionId ?? undefined)
            if (typeof versionId !== 'string') return fail(versionId.error)
            const input: RequirementInput = {
              title: patch.title !== undefined ? patch.title : current.title,
              source: patch.source !== undefined ? patch.source : current.source,
              contact: patch.contact !== undefined ? patch.contact : current.contact,
              description: patch.description !== undefined ? patch.description : current.description,
              priority: patch.priority !== undefined ? patch.priority : current.priority,
              status: patch.status !== undefined ? patch.status : current.status,
              category: patch.category !== undefined ? patch.category : current.category,
              tags: patch.tags !== undefined ? patch.tags : current.tags,
              versionId: versionId || undefined,
              projectTypes: patch.projectTypes !== undefined ? patch.projectTypes : current.projectTypes,
              acceptance: patch.acceptance !== undefined ? patch.acceptance : current.acceptance,
            }
            const updated = database.updateRequirement(id, input)
            if (!updated) return fail('更新失败：任务不存在')
            return text({ updated: true, kind: 'requirement', id, title: updated.title, status: updated.status })
          }
          const current = found.row as Bug
          const versionId = await resolveVersionArg(database, found.project, patch.version, current.versionId ?? undefined)
          if (typeof versionId !== 'string') return fail(versionId.error)
          const input: BugInput = {
            title: patch.title !== undefined ? patch.title : current.title,
            source: patch.source !== undefined ? patch.source : current.source,
            contact: patch.contact !== undefined ? patch.contact : current.contact,
            description: patch.description !== undefined ? patch.description : current.description,
            status: patch.status !== undefined ? patch.status : current.status,
            category: patch.category !== undefined ? patch.category : current.category,
            tags: patch.tags !== undefined ? patch.tags : current.tags,
            versionId: versionId || undefined,
            projectTypes: patch.projectTypes !== undefined ? patch.projectTypes : current.projectTypes,
            acceptance: patch.acceptance !== undefined ? patch.acceptance : current.acceptance,
            severity: patch.severity !== undefined ? patch.severity : current.severity,
            fixVersion: patch.fixVersion !== undefined ? patch.fixVersion : current.fixVersion,
            reproRate: patch.reproRate !== undefined ? patch.reproRate : current.reproRate,
            environment: patch.environment !== undefined ? patch.environment : current.environment,
            reproSteps: patch.reproSteps !== undefined ? patch.reproSteps : current.reproSteps,
            expected: patch.expected !== undefined ? patch.expected : current.expected,
            actual: patch.actual !== undefined ? patch.actual : current.actual,
            closeReason: patch.closeReason !== undefined ? patch.closeReason : current.closeReason,
          }
          const updated = database.updateBug(id, input)
          if (!updated) return fail('更新失败：任务不存在')
          return text({ updated: true, kind: 'bug', id, title: updated.title, status: updated.status })
        }
        case 'delete_task': {
          const id = String(args.id ?? '').trim()
          if (!id) return fail('请提供 id（任务 ID，可先 list_tasks 获取）')
          const found = findTaskRow(database, id)
          if (!found) return fail('找不到该任务，请先用 list_tasks 获取任务 id')
          if (found.kind === 'requirements') database.deleteRequirement(id)
          else database.deleteBug(id)
          return text({ deleted: true, kind: found.kind === 'requirements' ? 'requirement' : 'bug', id, title: found.row.title })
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
  const taskKindProp = { type: 'string', description: '任务类型：requirement（需求）或 bug（BUG）' }
  const taskPatchProps = {
    title: { type: 'string', description: '标题：条件+现象（BUG，如「iOS 18 打开知识库列表闪退」）或 动词+能力（需求，如「支持导出 Markdown」），≤30 字' },
    description: { type: 'string', description: '详细描述（Markdown）：BUG 只写现象与影响（用户原话用 > 引用），不要塞复现步骤/环境；需求用 ## 背景 / ## 价值' },
    status: { type: 'string', description: '需求：inbox 收集箱 / evaluating 待评估 / planned 待排期 / doing 进行中 / verifying 待验证 / done 已完成 / dropped 已放弃；BUG：open 待修复 / in_progress 修复中 / pending_verify 待验证 / verified 已验证关闭 / cannot_repro 无法复现 / wontfix 不修复（兼容中文名）' },
    category: { type: 'string', description: '分类（自由文本，与客户端分类库联动）：需求如 新功能/体验优化；BUG 如 崩溃/UI/性能' },
    tags: { type: 'array', items: { type: 'string' }, description: '标签数组（自由标签，如「登录模块」「iOS」，与客户端标签库联动）' },
    projectTypes: { type: 'array', items: { type: 'string', enum: [...PROJECT_TYPES] }, description: '适用项目类型子集（iOS/安卓 APP/Mac 桌面端/安卓桌面端/Web/Skills/SDK）' },
    acceptance: { type: 'string', description: '验收标准：可独立验证的条件列表，每条怎么算完成' },
    source: { type: 'string', description: '来源渠道：小红书/App Store 评论/用户访谈/自测/竞品观察等' },
    contact: { type: 'string', description: '联系方式：优先填能直接联系到的方式：QQ 填 QQ 号（不是昵称）；有昵称时写「昵称+QQ号」；邮箱填邮箱地址。公开渠道匿名可留空' },
    version: { type: 'string', description: '目标版本号文本（如 0.2.0，容忍 v 前缀；空串 = 退回未分配池；可先 list_versions 查看现有版本）' },
    fixVersion: { type: 'string', description: '修复版本文本快照（如 0.2.0-b3，仅 BUG，用于对外沟通）' },
    reproRate: { type: 'string', description: '复现概率（仅 BUG）：always 必现100% / high 高频>50% / low 偶现<50% / once 仅一次（兼容中文）' },
    environment: { type: 'string', description: '运行环境（仅 BUG）：逐行键值——设备：… / 系统：… / 版本：… / 网络：…；不要写进复现步骤' },
    reproSteps: { type: 'string', description: '复现步骤（仅 BUG）：编号一行一步，从打开 App 到现象出现；前置条件写第 1 步；不要混入环境与期望' },
    expected: { type: 'string', description: '期望结果（仅 BUG）：按步骤执行后应该发生什么，一句话' },
    actual: { type: 'string', description: '实际结果（仅 BUG）：实际发生了什么，一句话' },
    closeReason: { type: 'string', description: '关闭原因（仅 BUG，如 设计如此/重复/外部原因）' },
  }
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
      return {
        type: 'object',
        properties: { project: { type: 'string', description: '项目名称或 ID（省略时取第一个项目）' }, kind: { type: 'string', description: 'requirement 或 bug，省略返回两类' } },
        additionalProperties: false,
      }
    case 'create_task':
      return {
        type: 'object',
        properties: {
          ...taskPatchProps,
          raw: { type: 'string', description: '采集到的原始反馈全文：字段拆分不确定时可只传 raw，会原样存入 description 待人工整理' },
        },
        required: ['title'],
        additionalProperties: false,
      }
    case 'create_task':
      return {
        type: 'object',
        properties: {
          project: projectRequiredProp,
          kind: taskKindProp,
          priority: { type: 'string', description: '优先级 P0-P3（仅需求，兼容 紧急/高/中/低；BUG 用 severity）' },
          severity: { type: 'string', description: '严重程度 blocker/critical/major/minor（仅 BUG，兼容 致命/严重/一般/轻微）' },
          ...taskPatchProps,
        },
        required: ['project', 'kind', 'title'],
        additionalProperties: false,
      }
    case 'update_task':
      return {
        type: 'object',
        properties: {
          id: { type: 'string', description: '任务 ID（list_tasks 获取，必填）' },
          priority: { type: 'string', description: '优先级 P0-P3（仅需求，兼容 紧急/高/中/低；BUG 用 severity）' },
          severity: { type: 'string', description: '严重程度 blocker/critical/major/minor（仅 BUG，兼容 致命/严重/一般/轻微）' },
          ...taskPatchProps,
        },
        required: ['id'],
        additionalProperties: false,
      }
    case 'delete_task':
      return {
        type: 'object',
        properties: { id: { type: 'string', description: '任务 ID（list_tasks 获取，必填）' } },
        required: ['id'],
        additionalProperties: false,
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

/**
 * 把 version 文本参数解析为版本容器 ID。
 * - undefined：保持现值（fallback 传入）
 * - ''：退回未分配池（返回空串）
 * - 找不到对应容器：返回错误对象
 */
async function resolveVersionArg(
  database: ProjectDatabase,
  project: Project,
  raw: string | undefined,
  fallback?: string,
): Promise<string | { error: string }> {
  if (raw === undefined) return fallback ?? ''
  if (raw === '') return ''
  const hit = database.listVersions(project.id).find((item) => item.version.toLowerCase() === raw.toLowerCase())
  if (!hit) {
    const known = database.listVersions(project.id).map((item) => `v${item.version}`).join('、') || '无'
    return { error: `项目「${project.name}」没有版本 v${raw}（可用版本：${known}）` }
  }
  return hit.id
}

/** 列表输出：去掉附件元数据，补 kind 标记；JSON 序列化会自动省略未定义字段 */
function serializeTask(kind: 'requirement' | 'bug', row: Requirement | Bug) {
  const { attachments, ...rest } = row
  return { kind, ...rest }
}
