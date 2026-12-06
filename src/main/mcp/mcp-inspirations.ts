import type { ProjectDatabase } from '../db/project-database'
import type { InspirationInput } from '../../shared/desktop-api'
import type { Inspiration, InspirationStatus } from '../../shared/models'
import type { DomainTool } from './mcp-domain'
import { resolveDomainProject } from './mcp-domain'

const statuses: InspirationStatus[] = ['storage', 'adopted', 'dropped']
const id = { type: 'string', description: '灵感 ID（可从 list_inspirations 查找）' }
const project = { type: 'string', description: '项目名称或 ID' }
const requirementId = { type: 'string', description: '目标需求 ID（可从 list_tasks 查找）' }
const fields = {
  content: { type: 'string', description: '灵感正文，可包含 #行内标签' },
  source: { type: 'string', description: '灵感来源，例如用户反馈' },
  status: { type: 'string', enum: statuses, description: 'storage（存储中）、adopted（已采纳）、dropped（已放弃）' },
  tags: { type: 'array', items: { type: 'string' }, description: '替换标签列表，省略时从新正文中提取 #标签' },
  icon: { type: 'string', description: 'Tabler 图标名称' },
}

function requireInspiration(db: ProjectDatabase, args: Record<string, unknown>): Inspiration {
  const owner = args.project === undefined ? undefined : resolveDomainProject(db, args.project).id
  const row = db.listInspirations(owner).find((item) => item.id === args.id)
  if (!row) throw new Error(owner ? '指定项目下找不到该灵感' : '找不到该灵感，请先用 list_inspirations 获取 ID')
  return row
}

function cleanContent(value: string): string {
  const content = value.trim()
  if (!content) throw new Error('content 不能为空')
  return content
}

function cleanTags(tags: string[]): string[] {
  return [...new Set(tags.map((tag) => tag.trim().replace(/^#/, '')).filter(Boolean))]
}

function inlineTags(content: string): string[] {
  return [...new Set([...content.matchAll(/#([^\s#.,，。;；!！?？]+)/g)].map((match) => match[1]))]
}

function validateDate(value: string, error = 'date 必须是有效日期，格式为 YYYY-MM-DD'): string {
  const date = new Date(`${value}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error(error)
  }
  return value
}

function inspirationTime(value: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/.exec(value)
  const date = new Date(value)
  const error = 'occurredAt 必须是有效的 ISO 日期时间'
  if (!match || Number.isNaN(date.valueOf())) throw new Error(error)
  validateDate(match[1], error)
  return date.toISOString()
}

function localDateKey(value: string): string | undefined {
  const date = new Date(value)
  if (Number.isNaN(date.valueOf())) return undefined
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function save(db: ProjectDatabase, row: Inspiration, patch: Partial<InspirationInput>): Inspiration {
  const next = db.updateInspiration(row.id, {
    content: row.content ?? '',
    source: row.source,
    status: row.status,
    tags: row.tags,
    projectId: row.projectId,
    requirementId: row.requirementId,
    icon: row.icon,
    attachments: row.attachments,
    ...patch,
  })
  if (!next) throw new Error('该灵感已不存在，请重新查询')
  return next
}

function link(db: ProjectDatabase, args: Record<string, unknown>): Inspiration {
  const row = requireInspiration(db, { id: args.id })
  const projectId = args.project === undefined ? row.projectId : resolveDomainProject(db, args.project).id
  if (!projectId) throw new Error('全局灵感关联需求时必须提供该需求所属的 project')
  if (row.projectId && row.projectId !== projectId) throw new Error('灵感与需求必须属于同一项目，请先调整灵感归属')
  const target = db.listRequirements(projectId).find((item) => item.id === args.requirementId)
  if (!target) throw new Error('指定项目下找不到该需求，请先用 list_tasks 获取需求 ID')
  return save(db, row, { projectId, requirementId: target.id, status: 'adopted' })
}

export const inspirationTools: DomainTool[] = [
  {
    name: 'list_inspirations',
    description: '用户问「之前记过哪些想法」或建灵感前查重时使用。查询全局灵感池，支持组合筛选与分页。',
    group: 'inspirations',
    write: false,
    inputSchema: {
      type: 'object',
      properties: {
        project,
        unassigned: { type: 'boolean', description: '为 true 时仅列出未关联项目的灵感' },
        status: fields.status,
        tag: { type: 'string', description: '按单个标签精确筛选，可带 # 前缀' },
        query: { type: 'string', description: '按正文关键词筛选，忽略大小写' },
        date: { type: 'string', description: '按桌面日历中的日期筛选（YYYY-MM-DD，本机时区）' },
        requirementId,
        limit: { type: 'integer', minimum: 1, maximum: 100, description: '返回条数，默认 30，最多 100' },
        offset: { type: 'integer', minimum: 0, description: '从筛选结果中跳过的条数，默认 0' },
      },
      additionalProperties: false,
    },
    run(db, args) {
      if (args.unassigned === true && args.project !== undefined) throw new Error('project 与 unassigned=true 不能同时使用')
      const owner = args.project === undefined ? undefined : resolveDomainProject(db, args.project).id
      const query = (args.query as string | undefined)?.trim().toLowerCase()
      const tag = (args.tag as string | undefined)?.trim().replace(/^#/, '')
      const date = args.date === undefined ? undefined : validateDate(args.date as string)
      const matches = db.listInspirations(owner).filter((row) => (
        (args.unassigned !== true || !row.projectId)
        && (args.status === undefined || row.status === args.status)
        && (args.requirementId === undefined || row.requirementId === args.requirementId)
        && (!tag || (row.tags ?? []).includes(tag))
        && (!query || (row.content ?? '').toLowerCase().includes(query))
        && (!date || localDateKey(row.updatedAt ?? row.createdAt) === date)
      ))
      matches.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
      const offset = (args.offset as number | undefined) ?? 0
      const limit = (args.limit as number | undefined) ?? 30
      const items = matches.slice(offset, offset + limit)
      return { items, total: matches.length, offset, nextOffset: offset + items.length < matches.length ? offset + items.length : null }
    },
  },
  {
    name: 'get_inspiration',
    description: '获取一条灵感及其项目、状态和需求关联信息',
    group: 'inspirations',
    write: false,
    inputSchema: { type: 'object', properties: { id, project }, required: ['id'], additionalProperties: false },
    run: requireInspiration,
  },
  {
    name: 'create_inspiration',
    description: '用户说「有个想法 / 灵感 / 先记下来」时使用。记录灵感，可选归入项目；还没决定做的东西记这里，不要直接建需求。用户带了截图/设计稿就建完用 add_attachment（kind=inspiration）挂上。',
    group: 'inspirations',
    write: true,
    inputSchema: {
      type: 'object',
      properties: {
        ...fields,
        project,
        occurredAt: { type: 'string', description: '归档日期时间（ISO 格式），省略时使用现在，无时区后缀按本机时区处理' },
      },
      required: ['content'],
      additionalProperties: false,
    },
    run(db, args) {
      const content = cleanContent(args.content as string)
      return db.createInspiration({
        content,
        occurredAt: args.occurredAt === undefined ? undefined : inspirationTime(args.occurredAt as string),
        projectId: args.project === undefined ? '' : resolveDomainProject(db, args.project).id,
        source: args.source as string | undefined,
        status: (args.status as InspirationStatus | undefined) ?? 'storage',
        tags: args.tags === undefined ? inlineTags(content) : cleanTags(args.tags as string[]),
        icon: args.icon as string | undefined,
      })
    },
  },
  {
    name: 'update_inspiration',
    description: '修改灵感正文、状态、标签、图标或项目归属时使用；已关联需求时状态固定为已采纳。',
    group: 'inspirations',
    write: true,
    inputSchema: {
      type: 'object',
      properties: {
        id,
        project,
        ...fields,
        targetProject: { type: 'string', description: '新的项目名称或 ID。传空字符串移回全局池' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    run(db, args) {
      const row = requireInspiration(db, args)
      const patch: Partial<InspirationInput> = {}
      if (args.content !== undefined) {
        patch.content = cleanContent(args.content as string)
        patch.tags = inlineTags(patch.content)
      }
      if (args.tags !== undefined) patch.tags = cleanTags(args.tags as string[])
      if (args.source !== undefined) patch.source = args.source as string
      if (args.icon !== undefined) patch.icon = args.icon as string
      if (args.status !== undefined) patch.status = args.status as InspirationStatus
      if (args.targetProject !== undefined) {
        patch.projectId = args.targetProject === '' ? '' : resolveDomainProject(db, args.targetProject).id
      }
      if (row.requirementId) {
        if (patch.projectId !== undefined && patch.projectId !== row.projectId) throw new Error('请先解除需求关联再更改项目归属')
        if (patch.status !== undefined && patch.status !== 'adopted') throw new Error('关联需求的灵感必须保持已采纳，请先解除需求关联')
        if (!row.projectId || !db.listRequirements(row.projectId).some((item) => item.id === row.requirementId)) {
          throw new Error('原需求关联已失效，请先解除需求关联')
        }
        patch.status = 'adopted'
      }
      return Object.keys(patch).length ? save(db, row, patch) : row
    },
  },
  {
    name: 'link_inspiration',
    description: '把已有灵感挂到某个需求上时使用；关联后标记已采纳，全局灵感归入该需求的项目。',
    group: 'inspirations',
    write: true,
    inputSchema: { type: 'object', properties: { id, project, requirementId }, required: ['id', 'requirementId'], additionalProperties: false },
    run: link,
  },
  {
    name: 'unlink_inspiration',
    description: '解除灵感与需求的关联，保留现有项目归属与状态',
    group: 'inspirations',
    write: true,
    inputSchema: { type: 'object', properties: { id, project }, required: ['id'], additionalProperties: false },
    run(db, args) {
      const row = requireInspiration(db, args)
      return row.requirementId ? save(db, row, { requirementId: undefined }) : row
    },
  },
  {
    name: 'adopt_inspiration',
    description: '用户说「采纳 / 转成需求」时使用。将灵感标记为已采纳，也可同时关联一个已有需求。',
    group: 'inspirations',
    write: true,
    inputSchema: { type: 'object', properties: { id, project, requirementId }, required: ['id'], additionalProperties: false },
    run(db, args) {
      if (args.requirementId !== undefined) return link(db, args)
      const row = requireInspiration(db, args)
      if (row.requirementId && (!row.projectId || !db.listRequirements(row.projectId).some((item) => item.id === row.requirementId))) {
        throw new Error('原需求关联已失效，请先解除需求关联')
      }
      return row.status === 'adopted' ? row : save(db, row, { status: 'adopted' })
    },
  },
  {
    name: 'delete_inspiration',
    description: '永久删除一条灵感记录',
    group: 'inspirations',
    write: true,
    inputSchema: { type: 'object', properties: { id, project }, required: ['id'], additionalProperties: false },
    run(db, args) {
      const row = requireInspiration(db, args)
      db.deleteInspiration(row.id)
      return { id: row.id, deleted: true }
    },
  },
]
