export type ActivityDomain = 'knowledge' | 'version' | 'task' | 'inspiration' | 'project' | 'other'
export type ActivitySubject =
  | 'vault'
  | 'folder'
  | 'document'
  | 'version'
  | 'build'
  | 'task'
  | 'inspiration'
  | 'project'
  | 'other'
export type ActivityAction = 'read' | 'create' | 'bind' | 'update' | 'append' | 'move' | 'delete'
export type ActivityPhase = 'started' | 'succeeded' | 'failed' | 'partial' | 'unknown'
export interface ActivityItem {
  id: string
  source: 'mcp' | 'gui'
  sessionId: string
  projectId: string | null
  resourceKey: string | null
  domain: ActivityDomain
  subject: ActivitySubject
  action: ActivityAction
  phase: ActivityPhase
  startedAt: number
  updatedAt: number
  /** 发起方：MCP 凭证名或「桌面端」 */
  client: string | null
}
export interface ActivitySnapshot {
  cursor: number
  active: ActivityItem[]
  recent: ActivityItem[]
  activeSessions: number
}
