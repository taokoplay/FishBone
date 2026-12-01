import type { Bug, Inspiration, Project, Requirement } from '../../shared/models'
import type { BugInput, ProjectDatabase } from '../db/project-database'
import { normalizeTaskVersion, parseTaskPatch, type TaskKind, type TaskPatch } from './task-fields'

/** 已解析字段的任务写入输入（MCP 的 parseTaskPatch 结果或 IPC 直接构造） */
export interface TaskSaveInput {
  project: Project
  kind: TaskKind
  /** 任务字段补丁（不含 version / versionId / buildId / inspirationIds） */
  fields?: TaskPatch
  /** 版本号文本（如 0.2.0）；与 versionId 二选一 */
  version?: string
  versionId?: string | null
  buildId?: string | null
  /** 仅需求：完整灵感 ID 列表；省略表示不改变关联 */
  inspirationIds?: string[]
  current?: Requirement | Bug
}

export interface TaskSaveResult {
  row: Requirement | Bug
  kind: TaskKind
}

/**
 * 任务（需求 / BUG）写入服务：版本与测试包归属、灵感关联、事务与持久化都收敛在这里。
 * MCP 工具只负责参数校验与响应格式，不再直接编排这些关系。
 */
export class TaskService {
  constructor(private readonly database: ProjectDatabase) {}

  /** 解析 MCP 参数并保存；解析失败抛出可读错误（由调用方转成工具错误） */
  saveFromArgs(
    project: Project,
    kind: TaskKind,
    args: Record<string, unknown>,
    current?: Requirement | Bug,
  ): TaskSaveResult {
    const parsed = parseTaskPatch(args, kind, { partial: Boolean(current) })
    if (!parsed.ok) throw new Error(parsed.error)
    const { version, versionId, buildId, inspirationIds, ...fields } = parsed.patch
    return this.save({ project, kind, fields, version, versionId, buildId, inspirationIds, current })
  }

  /** 保存已经过校验的字段；版本、测试包、灵感关联在这里统一处理 */
  save(input: TaskSaveInput): TaskSaveResult {
    const { project, kind, fields = {}, inspirationIds, current } = input
    const assignment = this.resolveAssignment(project, {
      version: input.version,
      versionId: input.versionId,
      buildId: input.buildId,
    }, current)
    const inspirationChange = inspirationIds === undefined
      ? undefined
      : this.resolveInspirations(project, inspirationIds, current?.id)

    const payload: BugInput = {
      ...current,
      ...fields,
      versionId: assignment.versionId,
      buildId: assignment.buildId,
      title: fields.title ?? current?.title ?? '',
    }

    return this.database.withTaskWrite(() => {
      const saved = kind === 'requirements'
        ? (current ? this.database.updateRequirement(current.id, payload) : this.database.createRequirement(project.id, payload))
        : (current ? this.database.updateBug(current.id, payload) : this.database.createBug(project.id, payload))
      if (!saved) throw new Error('写入失败：任务不存在')
      if (inspirationChange) this.applyInspirations(saved.id, inspirationChange)
      return { row: saved, kind }
    })
  }

  /** 解析版本号 / versionId / buildId 归属；buildId 会反推所属版本 */
  private resolveAssignment(
    project: Project,
    patch: Pick<TaskPatch, 'version' | 'versionId' | 'buildId'>,
    current?: Requirement | Bug,
  ): { versionId?: string; buildId?: string | null } {
    if (patch.version === undefined && patch.versionId === undefined && patch.buildId === undefined) {
      return { versionId: current?.versionId || undefined, buildId: undefined }
    }
    const versions = this.database.listVersions(project.id)
    const resolvesVersion = patch.version !== undefined || patch.versionId !== undefined
    let versionId = patch.versionId === undefined ? current?.versionId || undefined : patch.versionId || undefined
    if (patch.version !== undefined) {
      versionId = versions.find(
        (item) => normalizeTaskVersion(item.version).toLowerCase() === patch.version!.toLowerCase(),
      )?.id
      if (patch.version && !versionId) {
        throw new Error(`该项目没有版本「${patch.version}」，可用 list_versions 查看`)
      }
    }
    if (resolvesVersion && versionId && !versions.some((item) => item.id === versionId)) {
      throw new Error('versionId 不属于该项目，可用 list_versions 查看')
    }
    if (patch.buildId) {
      const owner = versions.find((item) => item.builds.some((build) => build.id === patch.buildId))
      if (!owner) throw new Error('buildId 不属于该项目，可用 list_versions 查看')
      if (resolvesVersion && owner.id !== versionId) throw new Error('buildId 与指定版本不匹配')
      versionId = owner.id
    }
    return { versionId, buildId: patch.buildId }
  }

  /** 校验灵感归属，算出需要挂上与解绑的条目 */
  private resolveInspirations(project: Project, ids: string[], taskId?: string) {
    const all = this.database.listInspirations()
    const links = new Set(ids)
    const found = all.filter((item) => links.has(item.id))
    if (found.length !== links.size) {
      throw new Error('inspirationIds 含不存在的灵感，可用 list_inspirations 查看')
    }
    for (const item of found) {
      if (item.projectId && item.projectId !== project.id) throw new Error(`灵感 ${item.id} 属于其他项目`)
      if (item.requirementId && item.requirementId !== taskId) {
        throw new Error(`灵感 ${item.id} 已关联其他需求，请先解除关联`)
      }
    }
    return {
      attach: found.filter((item) => item.requirementId !== taskId || !taskId),
      detach: taskId ? all.filter((item) => item.requirementId === taskId && !links.has(item.id)) : [],
    }
  }

  private applyInspirations(
    requirementId: string,
    change: { attach: Inspiration[]; detach: Inspiration[] },
  ): void {
    for (const item of change.attach) {
      this.database.updateInspiration(item.id, { ...item, requirementId, status: 'adopted' })
    }
    for (const item of change.detach) {
      this.database.updateInspiration(item.id, { ...item, requirementId: undefined })
    }
  }
}
