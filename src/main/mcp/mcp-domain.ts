import type { Project } from '../../shared/models'
import type { ProjectDatabase } from '../db/project-database'

export interface DomainTool {
  name: string
  description: string
  group: 'inspirations' | 'versions' | 'tasks'
  write: boolean
  inputSchema: {
    type: 'object'
    properties: Record<string, Record<string, unknown>>
    required?: string[]
    additionalProperties?: false
  }
  run(database: ProjectDatabase, args: Record<string, unknown>, userDataDir: string): unknown
}

export function resolveDomainProject(database: ProjectDatabase, value: unknown): Project {
  const projects = database.listProjects()
  if (value === undefined && projects[0]) return projects[0]
  const key = typeof value === 'string' ? value.trim() : ''
  const byId = projects.find(project => project.id === key)
  if (byId) return byId
  const matches = projects.filter(project => project.name === key)
  if (matches.length === 1) return matches[0]
  throw new Error(matches.length > 1 ? '有多个同名项目，请通过 list_projects 获取项目 ID' : '找不到项目，请通过 list_projects 获取项目 ID')
}
