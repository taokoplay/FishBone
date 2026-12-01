import type { Bug, Project, Requirement } from '../../shared/models'
import type { ProjectDatabase } from '../db/project-database'
import type { TaskKind } from './task-fields'

/** 按任务 ID 在全部项目中查找需求 / BUG */
export function findTaskRow(
  database: ProjectDatabase,
  id: string,
): { kind: TaskKind; project: Project; row: Requirement | Bug } | null {
  if (!id) return null
  for (const project of database.listProjects()) {
    const requirement = database.listRequirements(project.id).find((item) => item.id === id)
    if (requirement) return { kind: 'requirements', project, row: requirement }
    const bug = database.listBugs(project.id).find((item) => item.id === id)
    if (bug) return { kind: 'bugs', project, row: bug }
  }
  return null
}

export const taskProject = ({ id, name }: Project) => ({ id, name })

export const taskKindName = (kind: TaskKind) => kind === 'requirements' ? 'requirement' : 'bug'

export function taskTimes(row: Requirement | Bug) {
  const legacy = row as typeof row & { createTime?: string; updateTime?: string }
  return {
    createdAt: row.createdAt || legacy.createTime || '',
    updatedAt: row.updatedAt || legacy.updateTime || '',
  }
}

export function taskListRow(kind: TaskKind, row: Requirement | Bug, version = row.version) {
  const { attachments, ...rest } = row
  return { kind: taskKindName(kind), ...rest, version, ...taskTimes(row) }
}

export function taskDetail(database: ProjectDatabase, project: Project, kind: TaskKind, row: Requirement | Bug) {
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
