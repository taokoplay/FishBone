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
/** Details available only to the desktop call-records list. */
export type KnowledgeOperation = 'read_document' | 'list_documents' | 'search_documents'
export interface CallRecordDetails {
  knowledgeOperation: KnowledgeOperation
  documentPath?: string
}
export interface CallRecord extends ActivityItem {
  knowledgeOperation: KnowledgeOperation | null
  documentPath: string | null
  /** Raw resource id/path used by the call-records page to open the target; null for old records. */
  resourceId: string | null
}

export interface CallRecordQuery {
  client?: string | null
  since?: number
  /** 省略时查询全部项目，null 查询没有关联项目的记录。 */
  projectId?: string | null
}

export interface ActivitySnapshot {
  cursor: number
  active: ActivityItem[]
  recent: ActivityItem[]
  activeSessions: number
}
