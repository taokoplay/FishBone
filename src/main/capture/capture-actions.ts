import type { Project } from '../../shared/models'
import type { CaptureApproveResult, CaptureItem, CaptureKind } from '../../shared/capture'
import type { ProjectDatabase } from '../db/project-database'
import type { VaultService } from '../vault/vault-service'
import { TaskService } from '../tasks/task-service'
import { findTaskRow } from '../tasks/task-presenter'
import type { TaskKind } from '../tasks/task-fields'

const PRIORITIES = new Set(['P0', 'P1', 'P2', 'P3'])
const SEVERITIES = new Set(['blocker', 'critical', 'major', 'minor'])

function stamp(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

function sourceLabel(item: CaptureItem): string {
  return item.source ? `Agent 讨论 · ${item.source}` : 'Agent 讨论'
}

function requirementDescription(item: CaptureItem & { summary: string }): string {
  return ['## 背景', item.summary, '', '## 来源', `- ${sourceLabel(item)}`, `- 收录时间：${stamp()}`].join('\n')
}

function bugDescription(item: CaptureItem & { summary: string }): string {
  return ['## 现象', item.summary, '', '## 来源', `- ${sourceLabel(item)}`, `- 记录时间：${stamp()}`].join('\n')
}

function safeFileName(title: string): string {
  const cleaned = title.replace(/[\\/:*?"<>|#^[\]]/g, '-').replace(/\s+/g, ' ').trim()
  return [...(cleaned || '未命名讨论')].slice(0, 60).join('')
}

function documentContent(item: CaptureItem & { title: string; summary: string }): string {
  const day = stamp().slice(0, 10)
  return [
    `# ${item.title}`,
    '',
    '适用范围：Agent 讨论形成的结论，供需求与实现参考。',
    `适用版本 · 最后核验：${day}`,
    '',
    item.summary,
    '',
    '## 来源',
    `- ${sourceLabel(item)}`,
    `- 收录时间：${stamp()}`,
  ].join('\n')
}

function findProject(database: ProjectDatabase, wanted?: string): Project | undefined {
  const projects = database.listProjects()
  const name = wanted?.trim()
  if (!name) return projects[0]
  return projects.find((project) => project.name === name || project.id === name)
}

function findTaskByQuery(database: ProjectDatabase, query: string, projectName?: string) {
  const projects = projectName ? database.listProjects().filter((project) => project.name === projectName || project.id === projectName) : database.listProjects()
  const needle = query.trim().toLowerCase()
  const candidates = projects.flatMap((project) => [
    ...database.listRequirements(project.id).map((row) => ({ kind: 'requirements' as TaskKind, project, row })),
    ...database.listBugs(project.id).map((row) => ({ kind: 'bugs' as TaskKind, project, row })),
  ]).filter(({ row }) => row.title.toLowerCase().includes(needle))
  candidates.sort((left, right) => String(right.row.updatedAt ?? '').localeCompare(String(left.row.updatedAt ?? '')))
  return candidates[0]
}

function closeStatus(kind: TaskKind, requested: string | undefined): string {
  if (requested === 'dropped') return kind === 'bugs' ? 'wontfix' : 'dropped'
  if (requested === 'verified') return kind === 'requirements' ? 'done' : 'verified'
  if (requested === 'done') return kind === 'bugs' ? 'verified' : 'done'
  return kind === 'bugs' ? 'verified' : 'done'
}

function captureKind(kind: CaptureKind): CaptureKind {
  return kind === 'bug' ? 'bug' : kind === 'inspiration' ? 'inspiration' : kind === 'document' ? 'document' : 'requirement'
}

/** Create the confirmed FishBone record. Runs in the desktop process, not over MCP. */
export async function createCapturedItem(
  database: ProjectDatabase,
  vault: VaultService,
  item: CaptureItem,
): Promise<CaptureApproveResult> {
  if (item.action === 'close') {
    const found = item.taskId
      ? findTaskRow(database, item.taskId)
      : item.taskQuery ? findTaskByQuery(database, item.taskQuery, item.project) : null
    if (!found) return { ok: false, message: '没有找到要关闭的 FishBone 任务' }
    const status = closeStatus(found.kind, item.status)
    const service = new TaskService(database)
    const saved = service.save({
      project: found.project,
      kind: found.kind,
      fields: { status },
      current: found.row,
    })
    return {
      ok: true,
      taskId: saved.row.id,
      kind: found.kind === 'bugs' ? 'bug' : 'requirement',
      title: saved.row.title,
      status: saved.row.status,
    }
  }

  const project = findProject(database, item.project)
  if (!project) return { ok: false, message: item.project ? `找不到项目「${item.project}」` : 'FishBone 里还没有项目' }

  if (item.kind === 'requirement' || item.kind === 'bug') {
    const service = new TaskService(database)
    const kind: TaskKind = item.kind === 'bug' ? 'bugs' : 'requirements'
    const fields: Record<string, unknown> = {
      title: item.title,
      description: item.kind === 'bug' ? bugDescription(item) : requirementDescription(item),
      source: sourceLabel(item),
    }
    if (item.acceptance) fields.acceptance = item.acceptance
    if (item.kind === 'requirement' && item.priority && PRIORITIES.has(item.priority)) fields.priority = item.priority
    if (item.kind === 'bug') {
      if (item.severity && SEVERITIES.has(item.severity)) fields.severity = item.severity
      if (item.repro) fields.reproSteps = item.repro
      if (item.environment) fields.environment = item.environment
    }
    const saved = service.saveFromArgs(project, kind, fields)
    return {
      ok: true,
      taskId: saved.row.id,
      kind: captureKind(item.kind),
      title: saved.row.title,
      status: saved.row.status,
    }
  }

  if (item.kind === 'inspiration') {
    const created = database.createInspiration({
      projectId: project.id,
      content: `# ${item.title}\n\n${item.summary}\n\n来源：${sourceLabel(item)} · ${stamp()}`,
      source: sourceLabel(item),
      status: 'storage',
    })
    return { ok: true, taskId: created.id, kind: 'inspiration', title: item.title, status: 'storage' }
  }

  if (!project.vaultRoot) return { ok: false, message: `项目「${project.name}」还没有绑定知识库` }
  const group = (item.docGroup || '需求说明').replace(/^\/+|\/+$/g, '')
  const path = `${group}/${safeFileName(item.title)}.md`
  const created = await vault.createDocument(project.id, path, documentContent(item))
  return { ok: true, taskId: created.path, kind: 'document', title: item.title, status: 'created' }
}
