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

/** 任务附件（截图 / 录屏 / 文档） */
export interface TaskAttachment {
  id: string
  name: string
  /** image / video / file */
  kind: 'image' | 'video' | 'file'
  size: number
  /** 相对 userData/attachments 的路径 */
  path: string
}

export interface Requirement {
  id: string
  projectId: string
  title: string
  source?: string
  /** 联系方式（对应来源平台的账号/邮箱等） */
  contact?: string
  /** 详细描述（Markdown） */
  description?: string
  priority: 'P0' | 'P1' | 'P2' | 'P3'
  status: 'backlog' | 'planned' | 'in_progress' | 'done'
  /** 分类（功能/优化/体验/技术债…） */
  category?: string
  /** 标签（自由输入，JSON 数组） */
  tags?: string[]
  /** 目标版本（可选，指向 db_versions.version） */
  version?: string
  /** 适用项目类型（PROJECT_TYPES 子集） */
  projectTypes?: string[]
  /** 验收标准 */
  acceptance?: string
  attachments?: TaskAttachment[]
  versionId?: string
  createdAt: string
  updatedAt: string
}

export interface Bug {
  id: string
  projectId: string
  title: string
  source?: string
  /** 联系方式（对应来源平台的账号/邮箱等） */
  contact?: string
  /** 详细描述（Markdown，可含复现步骤模板） */
  description?: string
  severity: 'blocker' | 'critical' | 'major' | 'minor'
  status: 'open' | 'in_progress' | 'resolved' | 'verified'
  /** 缺陷类型（崩溃/功能/UI/性能/兼容性/数据…） */
  category?: string
  tags?: string[]
  /** 发现版本 */
  version?: string
  /** 修复版本 */
  fixVersion?: string
  /** 复现概率：必现 / 偶现 / 极少 */
  reproRate?: string
  /** 运行环境（机型/系统/浏览器） */
  environment?: string
  /** 复现步骤 */
  reproSteps?: string
  /** 期望结果 */
  expected?: string
  /** 实际结果 */
  actual?: string
  /** 验收标准（修复完成判定） */
  acceptance?: string
  /** 关闭原因 */
  closeReason?: string
  projectTypes?: string[]
  attachments?: TaskAttachment[]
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
