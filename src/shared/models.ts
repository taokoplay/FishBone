export type ProjectStatus = 'active' | 'archived'

export const PROJECT_TYPES = ['iOS', '安卓 APP', 'Mac 桌面端', '安卓桌面端', 'Web', 'Skills', 'SDK'] as const
export type ProjectType = (typeof PROJECT_TYPES)[number]

export interface Project {
  id: string
  name: string
  description: string
  icon?: string
  directory?: string
  /** Obsidian Vault 根目录（绑定后持久化到数据库） */
  vaultRoot?: string
  types?: ProjectType[]
  status: ProjectStatus
  createdAt: string
  updatedAt: string
}

export interface VaultBinding {
  projectId: string
  rootPath: string
  connectedAt: string
}

export interface Requirement {
  id: string
  projectId: string
  title: string
  source?: string
  description?: string
  priority: 'P0' | 'P1' | 'P2' | 'P3'
  status: 'backlog' | 'planned' | 'in_progress' | 'done'
  versionId?: string
  createdAt: string
  updatedAt: string
}

export interface Bug {
  id: string
  projectId: string
  title: string
  source?: string
  description?: string
  severity: 'blocker' | 'critical' | 'major' | 'minor'
  status: 'open' | 'in_progress' | 'resolved' | 'verified'
  versionId?: string
  createdAt: string
  updatedAt: string
}

export interface ReleaseVersion {
  id: string
  projectId: string
  version: string
  channel: 'test' | 'production'
  status: 'draft' | 'testing' | 'released'
  releaseAt?: string
  notes?: string
  createdAt: string
  updatedAt: string
}

export interface VaultDocument {
  path: string
  title: string
  content: string
  updatedAt: string
  /** 文件字节数 */
  size?: number
}

/** 树节点类型：Markdown 文档 / 图片 / 视频 / 其他文件 */
export type VaultFileKind = 'doc' | 'image' | 'video' | 'other'

/** 文档列表项（不含正文，避免整库读文件） */
export interface VaultDocEntry {
  path: string
  title: string
  /** 所在目录（相对 Vault，根目录为空串） */
  dir: string
  size: number
  updatedAt: string
  /** 文件类型（旧数据可能缺失，按 .md 处理） */
  kind?: VaultFileKind
  /** 小写扩展名，含点 */
  ext?: string
}

export interface AgentChangePreview {
  id: string
  agentName: string
  summary: string
  operations: Array<{ entity: string; action: 'create' | 'update' | 'delete'; label: string }>
  status: 'pending' | 'approved' | 'rejected'
}
