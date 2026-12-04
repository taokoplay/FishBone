import type { ProjectDatabase } from '../db/project-database'
import type { VersionBuildInput, VersionContainerInput } from '../../shared/desktop-api'
import { PROJECT_TYPES, VERSION_BUILD_KIND_LABELS, VERSION_STATUS_LABELS, type ReleaseVersionStatus, type VersionBuildKind } from '../../shared/models'
import { resolveDomainProject } from './mcp-domain'
import type { DomainTool } from './mcp-domain'

type Args = Record<string, unknown>
type ScopeItem = { id: string; projectId: string; versionId?: string; buildId?: string }

const projectProp = { type: 'string', minLength: 1, description: '项目名称或 ID' }
const versionIdProp = { type: 'string', minLength: 1, description: '版本容器 ID（通过 list_versions 获取）' }
const buildIdProp = { type: 'string', minLength: 1, description: '发布记录 ID（通过 list_versions 或 get_version 获取）' }
const nullableId = (description: string) => ({ anyOf: [{ type: 'string', minLength: 1 }, { type: 'null' }], description })
const statusProp = { type: 'string', enum: Object.keys(VERSION_STATUS_LABELS), description: '版本状态' }
const kindProp = { type: 'string', enum: Object.keys(VERSION_BUILD_KIND_LABELS), description: '发布类型：internal（内测）、beta（公测）、production（正式）' }
const versionProp = { type: 'string', minLength: 1, description: '三段数字版本号，例如 0.2.0，可带 v 前缀' }
const plannedAtProp = { type: 'string', description: '计划发布日期（ISO 8601）' }
const releaseAtProp = { type: 'string', description: '实际发布日期（ISO 8601）' }
const notesProp = {
  type: 'string',
  description: '版本内容介绍（Markdown，写给人看）：一句话概述 + 新增/优化/修复要点；不要把 Obsidian 原文、Build 表、HTML、审核核对过程整段粘进来；可传空字符串清空',
}
const downloadUrlProp = { type: 'string', description: '下载地址或本地文件路径，可传空字符串清空' }
const channelTypeProp = { type: 'string', description: '分发渠道，例如 App Store、TestFlight、官网直装；可传空字符串清空' }
const deviceTypesProp = { type: 'array', items: { type: 'string', enum: [...PROJECT_TYPES] }, description: '设备类型（可多选），取当前项目「支持设备」的子集；传 [] 清空' }
/* 兼容旧调用：单值 deviceType，内部按一项数组处理 */
const deviceTypeProp = { type: 'string', enum: ['', ...PROJECT_TYPES], description: '（兼容参数，建议改用 deviceTypes）单个设备类型；空字符串清空' }
const buildNumberProp = { type: 'string', minLength: 1, description: 'Build 号，同一版本内唯一' }
const scopeProps = {
  requirementIds: { type: 'array', items: { type: 'string', minLength: 1 }, description: '要操作的需求 ID（list_tasks 可查）' },
  bugIds: { type: 'array', items: { type: 'string', minLength: 1 }, description: '要操作的 BUG ID（list_tasks 可查）' },
}

function schema(properties: DomainTool['inputSchema']['properties'], required: string[] = []): DomainTool['inputSchema'] {
  return { type: 'object', properties: { project: projectProp, ...properties }, required: ['project', ...required], additionalProperties: false }
}

function requireVersion(db: ProjectDatabase, projectId: string, versionId: string) {
  const version = db.getReleaseVersion(versionId)
  if (!version || version.projectId !== projectId) throw new Error('在该项目中找不到版本，请使用 list_versions 核对版本 ID')
  return version
}

function versionDetails(db: ProjectDatabase, projectId: string, versionId: string) {
  const version = db.listVersions(projectId).find((entry) => entry.id === versionId && entry.projectId === projectId)
  if (!version) throw new Error('在该项目中找不到版本，请使用 list_versions 核对版本 ID')
  return version
}

function requireBuild(db: ProjectDatabase, projectId: string, buildId: string) {
  for (const version of db.listVersions(projectId)) {
    const build = version.builds.find((entry) => entry.id === buildId && entry.projectId === projectId && entry.versionId === version.id)
    if (build) return build
  }
  throw new Error('在该项目中找不到发布记录，请使用 list_versions 核对发布记录 ID')
}

function requireScopeItems(db: ProjectDatabase, projectId: string, args: Args) {
  const requirementIds = [...new Set((args.requirementIds as string[] | undefined) ?? [])]
  const bugIds = [...new Set((args.bugIds as string[] | undefined) ?? [])]
  if (requirementIds.length === 0 && bugIds.length === 0) throw new Error('请至少提供一个 requirementIds 或 bugIds 条目')

  const check = (rows: ScopeItem[], ids: string[], label: string) => {
    const owned = new Set(rows.filter((row) => row.projectId === projectId).map((row) => row.id))
    const missing = ids.find((id) => !owned.has(id))
    if (missing !== undefined) throw new Error(`在该项目中找不到${label} ${missing}，请使用 list_tasks 核对任务 ID`)
  }
  if (requirementIds.length) check(db.listRequirements(projectId), requirementIds, '需求')
  if (bugIds.length) check(db.listBugs(projectId), bugIds, 'BUG')
  return { requirementIds, bugIds }
}

function dateField(value: unknown, field: string): string | undefined {
  if (value === undefined || value === '') return value
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(value) && Number.isFinite(Date.parse(value))) {
    const day = value.slice(0, 10)
    if (new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day) return value
  }
  throw new Error(`${field} 必须是有效的 ISO 8601 日期或时间`)
}

function deviceTypesArg(args: Args): VersionBuildInput['deviceTypes'] {
  if (Array.isArray(args.deviceTypes)) return args.deviceTypes as VersionBuildInput['deviceTypes']
  const single = args.deviceType as string | undefined
  if (single === undefined) return undefined
  return single === '' ? [] : [single] as VersionBuildInput['deviceTypes']
}

function buildFields(args: Args): Partial<Omit<VersionBuildInput, 'versionId'>> {
  return {
    kind: args.kind as VersionBuildKind | undefined,
    buildNumber: (args.buildNumber as string | undefined)?.trim(),
    releasedAt: dateField(args.releasedAt, 'releasedAt'),
    downloadUrl: args.downloadUrl as string | undefined,
    channelType: args.channelType as string | undefined,
    deviceTypes: deviceTypesArg(args),
    notes: args.notes as string | undefined,
    status: args.status as ReleaseVersionStatus | undefined,
  }
}

export const versionTools: DomainTool[] = [
  {
    name: 'list_versions', description: '用户问版本进度、上线没、「上次那个版本」时使用。列出项目版本，含发布记录、更新内容及关联需求与 BUG 数量。', group: 'versions', write: false,
    inputSchema: schema({
      tab: { type: 'string', enum: ['all', 'open', 'released', 'deprecated'], description: '状态标签：全部、进行中、已发布、已废弃' },
      status: statusProp,
      query: { type: 'string', description: '按版本号或更新内容搜索' },
      requirementId: { type: 'string', minLength: 1, description: '仅查看关联此需求 ID 的版本' },
      bugId: { type: 'string', minLength: 1, description: '仅查看关联此 BUG ID 的版本' },
      sort: { type: 'string', enum: ['manual', 'created_desc', 'created_asc'], description: '排序：manual（默认，沿用桌面端手动顺序）、created_desc（最新在前）、created_asc（最早在前）' },
    }),
    run(db, args) {
      const project = resolveDomainProject(db, args.project)
      const versions = db.listVersions(project.id)
      const query = (args.query as string | undefined)?.trim().toLowerCase()
      const linkedVersion = (row: ScopeItem | undefined) => row?.versionId ?? versions.find((version) => row?.buildId && version.builds.some((build) => build.id === row.buildId))?.id
      const requirements = args.requirementId === undefined ? [] : db.listRequirements(project.id)
      const bugs = args.bugId === undefined ? [] : db.listBugs(project.id)
      const reqVersion = linkedVersion(requirements.find((row) => row.id === args.requirementId))
      const bugVersion = linkedVersion(bugs.find((row) => row.id === args.bugId))
      const filtered = versions.filter((version) => {
        if (args.tab === 'open' && !['planning', 'developing', 'testing'].includes(version.status)) return false
        if ((args.tab === 'released' || args.tab === 'deprecated') && version.status !== args.tab) return false
        if (args.status !== undefined && version.status !== args.status) return false
        if (query && !`v${version.version} ${version.notes ?? ''}`.toLowerCase().includes(query)) return false
        if (args.requirementId !== undefined && version.id !== reqVersion) return false
        if (args.bugId !== undefined && version.id !== bugVersion) return false
        return true
      })
      /* manual：沿用 db.listVersions 的手动顺序（sortOrder）；created_*：按创建时间 */
      if (args.sort === 'created_desc' || args.sort === 'created_asc') {
        const direction = args.sort === 'created_asc' ? 1 : -1
        filtered.sort((a, b) => direction * a.createdAt.localeCompare(b.createdAt))
      }
      return { project: { id: project.id, name: project.name }, versions: filtered }
    },
  },
  {
    name: 'get_version', description: '判断某版本是否已发布、发了什么、挂了哪些条目时使用。读取单个版本的详情、更新内容和发布记录。', group: 'versions', write: false,
    inputSchema: schema({ versionId: versionIdProp }, ['versionId']),
    run(db, args) {
      const project = resolveDomainProject(db, args.project)
      return versionDetails(db, project.id, args.versionId as string)
    },
  },
  {
    name: 'create_version', description: '用户要开一个新版本时使用。新建正式版本容器，初始状态为规划中；测试包用 add_version_build。', group: 'versions', write: true,
    inputSchema: schema({ version: versionProp, plannedAt: plannedAtProp, downloadUrl: downloadUrlProp, channelType: channelTypeProp, deviceTypes: deviceTypesProp, deviceType: deviceTypeProp }, ['version']),
    run(db, args) {
      const project = resolveDomainProject(db, args.project)
      const created = db.createVersionContainer(project.id, { version: args.version as string, plannedAt: dateField(args.plannedAt, 'plannedAt'), downloadUrl: args.downloadUrl as string | undefined, channelType: args.channelType as string | undefined, deviceTypes: deviceTypesArg(args) })
      return versionDetails(db, project.id, created.id)
    },
  },
  {
    name: 'update_version', description: '改版本号、状态、日期、下载地址或更新内容时使用；只更新传入的字段。', group: 'versions', write: true,
    inputSchema: schema({ versionId: versionIdProp, version: versionProp, status: statusProp, plannedAt: plannedAtProp, releaseAt: releaseAtProp, notes: notesProp, downloadUrl: downloadUrlProp, channelType: channelTypeProp, deviceTypes: deviceTypesProp, deviceType: deviceTypeProp }, ['versionId']),
    run(db, args) {
      const project = resolveDomainProject(db, args.project)
      const current = requireVersion(db, project.id, args.versionId as string)
      const patch = {
        version: args.version as string | undefined,
        status: args.status as ReleaseVersionStatus | undefined,
        plannedAt: dateField(args.plannedAt, 'plannedAt'),
        releaseAt: dateField(args.releaseAt, 'releaseAt'),
        notes: args.notes as string | undefined,
        downloadUrl: args.downloadUrl as string | undefined,
        channelType: args.channelType as string | undefined,
        deviceTypes: deviceTypesArg(args),
      }
      if (Object.values(patch).every((value) => value === undefined)) throw new Error('请传入至少一个需要修改的版本字段')
      // 与桌面端的「标记已发布」一致，保留已有发布时间。
      if (patch.status === 'released' && patch.releaseAt === undefined && !current.releaseAt) patch.releaseAt = new Date().toISOString()
      const updated = db.updateVersionContainer(current.id, patch)
      if (!updated) throw new Error('版本已被删除')
      return versionDetails(db, project.id, updated.id)
    },
  },
  {
    name: 'delete_version', description: '删除一个版本及其发布记录，关联需求和 BUG 退回未分配池', group: 'versions', write: true,
    inputSchema: schema({ versionId: versionIdProp }, ['versionId']),
    run(db, args) {
      const project = resolveDomainProject(db, args.project)
      const version = requireVersion(db, project.id, args.versionId as string)
      db.removeVersionContainer(version.id)
      return { deleted: true, versionId: version.id }
    },
  },
  {
    name: 'add_version_build', description: '用户说「发个测试包 / 上线了」时使用。为版本新增内测、公测或正式发布记录，可填更新内容和下载地址。', group: 'versions', write: true,
    inputSchema: schema({ versionId: versionIdProp, kind: kindProp, buildNumber: buildNumberProp, releasedAt: releaseAtProp, status: statusProp, notes: notesProp, downloadUrl: downloadUrlProp, channelType: channelTypeProp, deviceTypes: deviceTypesProp, deviceType: deviceTypeProp }, ['versionId', 'kind']),
    run(db, args) {
      const project = resolveDomainProject(db, args.project)
      const version = requireVersion(db, project.id, args.versionId as string)
      const created = db.addVersionBuild({ ...buildFields(args), versionId: version.id, kind: args.kind as VersionBuildKind })
      return requireBuild(db, project.id, created.id)
    },
  },
  {
    name: 'update_version_build', description: '修改发布记录的类型、Build 号、状态、时间、更新内容、下载地址或所属正式版（versionId，测试包可换版本）', group: 'versions', write: true,
    inputSchema: schema({ buildId: buildIdProp, versionId: versionIdProp, kind: kindProp, buildNumber: buildNumberProp, releasedAt: releaseAtProp, status: statusProp, notes: notesProp, downloadUrl: downloadUrlProp, channelType: channelTypeProp, deviceTypes: deviceTypesProp, deviceType: deviceTypeProp }, ['buildId']),
    run(db, args) {
      const project = resolveDomainProject(db, args.project)
      const build = requireBuild(db, project.id, args.buildId as string)
      const patch = { ...buildFields(args), versionId: args.versionId as string | undefined }
      if (Object.values(patch).every((value) => value === undefined)) throw new Error('请传入至少一个需要修改的发布字段')
      if (!db.updateVersionBuild(build.id, patch)) throw new Error('发布记录已被删除')
      return requireBuild(db, project.id, build.id)
    },
  },
  {
    name: 'reorder_versions', description: '按期望顺序重排项目版本（桌面端拖拽排序的 MCP 版本）；只传需要调整的版本 ID 也可，未传的保持相对位置', group: 'versions', write: true,
    inputSchema: schema({ orderedIds: { type: 'array', items: { type: 'string', minLength: 1 }, description: '按从前往后排列的版本容器 ID 数组（list_versions 可查）' } }, ['orderedIds']),
    run(db, args) {
      const project = resolveDomainProject(db, args.project)
      const orderedIds = [...new Set((args.orderedIds as string[] | undefined) ?? [])]
      if (orderedIds.length === 0) throw new Error('请提供至少一个需要调整顺序的版本 ID')
      db.reorderVersionContainers(project.id, orderedIds)
      return {
        project: { id: project.id, name: project.name },
        versions: db.listVersions(project.id).map((version) => ({ id: version.id, version: version.version, sortOrder: version.sortOrder })),
      }
    },
  },
  {
    name: 'delete_version_build', description: '删除版本下的一条发布记录', group: 'versions', write: true,
    inputSchema: schema({ buildId: buildIdProp }, ['buildId']),
    run(db, args) {
      const project = resolveDomainProject(db, args.project)
      const build = requireBuild(db, project.id, args.buildId as string)
      db.removeVersionBuild(build.id)
      return { deleted: true, versionId: build.versionId, buildId: build.id }
    },
  },
  {
    name: 'list_version_scope', description: '推进发版状态前先调用：列出版本范围内的需求和 BUG，可限定为版本下的一条发布记录。', group: 'versions', write: false,
    inputSchema: schema({ versionId: versionIdProp, buildId: buildIdProp }, ['versionId']),
    run(db, args) {
      const project = resolveDomainProject(db, args.project)
      const version = requireVersion(db, project.id, args.versionId as string)
      const build = args.buildId === undefined ? undefined : requireBuild(db, project.id, args.buildId as string)
      if (build && build.versionId !== version.id) throw new Error('该发布记录不属于指定版本')
      const inScope = (row: ScopeItem) => row.projectId === project.id && row.versionId === version.id && (!build || row.buildId === build.id)
      return {
        versionId: version.id,
        buildId: build?.id,
        requirements: db.listRequirements(project.id).filter(inScope),
        bugs: db.listBugs(project.id).filter(inScope),
      }
    },
  },
  {
    name: 'link_build_items', description: '用户说「这条挂到 0.9.2 / 这个版本带了什么」时使用。把同一项目的需求和 BUG 关联到发布记录及其版本；buildId 为 null 时取消关联并退回未分配池。', group: 'versions', write: true,
    inputSchema: schema({ buildId: nullableId('发布记录 ID；null 取消发布记录与版本关联'), ...scopeProps }, ['buildId']),
    run(db, args) {
      const project = resolveDomainProject(db, args.project)
      const build = args.buildId === null ? null : requireBuild(db, project.id, args.buildId as string)
      const items = requireScopeItems(db, project.id, args)
      const buildId = build?.id ?? null
      db.linkBuildItems({ buildId, ...items })
      return { updated: true, buildId, versionId: build?.versionId ?? null, ...items }
    },
  },
  {
    name: 'transfer_version_items', description: '版本延期或拆版本时使用：将同一项目的需求和 BUG 结转到目标版本；targetVersionId 为 null 时退回未分配池。', group: 'versions', write: true,
    inputSchema: schema({ targetVersionId: nullableId('目标版本容器 ID；null 退回未分配池'), ...scopeProps }, ['targetVersionId']),
    run(db, args) {
      const project = resolveDomainProject(db, args.project)
      const target = args.targetVersionId === null ? null : requireVersion(db, project.id, args.targetVersionId as string)
      const items = requireScopeItems(db, project.id, args)
      const targetVersionId = target?.id ?? null
      db.transferVersionItems({ targetVersionId, ...items })
      return { updated: true, targetVersionId, ...items }
    },
  },
  {
    name: 'generate_version_changelog', description: '用户要写发版说明时使用。根据版本范围生成新增、优化、修复三段草稿，可用 update_version 保存。', group: 'versions', write: false,
    inputSchema: schema({ versionId: versionIdProp }, ['versionId']),
    run(db, args) {
      const project = resolveDomainProject(db, args.project)
      const version = requireVersion(db, project.id, args.versionId as string)
      const draft = db.generateVersionChangelog(version.id)
      const sections: Array<[string, string[]]> = [['新增', draft.added], ['优化', draft.improved], ['修复', draft.fixed]]
      const notes = sections.filter(([, items]) => items.length > 0)
        .map(([title, items]) => [title, ...items.map((item) => `- ${item}`)].join('\n'))
        .join('\n\n')
      return { versionId: version.id, ...draft, notes: notes || '暂无可生成的条目' }
    },
  },
]
