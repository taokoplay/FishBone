import { randomUUID } from 'node:crypto'
import { copyFileSync } from 'node:fs'
import type {
  Project, ProjectType, Requirement, Bug, Inspiration,
  ReleaseVersion, ReleaseVersionStatus, ReleaseVersionWithBuilds,
  VersionBuild, VersionBuildKind, TaskAttachment, VaultPermission,
} from '../../shared/models'
import type { VersionBuildInput, VersionContainerInput, InspirationInput, ProjectDraft } from '../../shared/desktop-api'

/**
 * 存储抽象：优先使用 SQLite 持久化。
 * better-sqlite3 是原生模块，需要用 Electron ABI 重新编译（npx electron-rebuild）。
 * 若原生模块不可用（ABI 不匹配或尚未编译），回退到内存存储，
 * 保证客户端窗口和界面仍可正常运行，并在日志中明确提示。
 */
export type ProjectInput = ProjectDraft

/** 新建项目时可关闭示例数据（MCP 建项目默认不写入示例需求/BUG/版本） */
export interface CreateProjectOptions {
  seedSampleData?: boolean
}
export type AttachmentOwnerKind = 'inspiration' | 'requirement' | 'bug'
type AttachmentMutation = (current: readonly TaskAttachment[]) => TaskAttachment[]

const attachmentTables: Record<AttachmentOwnerKind, string> = {
  inspiration: 'db_inspirations',
  requirement: 'db_requirements',
  bug: 'db_bugs',
}

/** 设备类型多选：去重后逐项校验，必须都在项目「支持设备」里 */
function resolveVersionDeviceTypes(input: ProjectType[] | undefined, current: ProjectType[] | undefined, project: Project | null): ProjectType[] | undefined {
  if (input === undefined) return current
  if (input.length === 0) return undefined
  const allowed = project?.types ?? []
  const unique = [...new Set(input)]
  const invalid = unique.filter((type) => !allowed.includes(type))
  if (invalid.length) throw new Error(`设备类型必须是当前项目已配置的类型：${invalid.join('、')}`)
  return unique
}

/** 旧数据是单个字符串，新数据存 JSON 数组；两种都能读 */
function parseDeviceTypes(raw: unknown): ProjectType[] | undefined {
  if (typeof raw !== 'string') return undefined
  const text = raw.trim()
  if (!text) return undefined
  if (text.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(text)
      if (!Array.isArray(parsed)) return undefined
      const list = parsed.filter((item): item is ProjectType => typeof item === 'string' && item.trim() !== '')
      return list.length ? [...new Set(list)] : undefined
    } catch {
      return undefined
    }
  }
  return [text as ProjectType]
}

/** 写入数据库：空列表写 NULL，否则存 JSON 数组 */
function serializeDeviceTypes(list: ProjectType[] | undefined): string | null {
  return list && list.length ? JSON.stringify(list) : null
}

function inheritBuildMetadata(build: VersionBuild, parent: Pick<ReleaseVersion, 'channelType' | 'deviceTypes'> | null): VersionBuild {
  if (build.kind !== 'internal') return build
  return { ...build, channelType: parent?.channelType, deviceTypes: parent?.deviceTypes }
}

const reservedCategoryNames = new Set(['全部项目', '未分类'])

function categoryName(value: string, allowEmpty = false): string {
  if (typeof value !== 'string') throw new Error('分类名称必须为文字')
  const name = value.trim()
  if (!name && !allowEmpty) throw new Error('请输入分类名称')
  if (reservedCategoryNames.has(name)) throw new Error('此名称为系统保留分类')
  return name
}

interface Storage {
  listProjectCategories(): string[]
  insertCategory(name: string): void
  replaceCategory(oldName: string, newName: string): void
  mutateAttachments(kind: AttachmentOwnerKind, projectId: string, id: string, mutate: AttachmentMutation): TaskAttachment[] | null
  readonly kind: 'sqlite' | 'memory'
  listProjects(): Project[]
  createProject(input: ProjectInput, options?: CreateProjectOptions): Project
  listRequirements(projectId: string): Requirement[]
  withTaskWrite<T>(callback: () => T): T
  createRequirement(projectId: string, input: RequirementInput): Requirement
  updateRequirement(id: string, input: RequirementInput): Requirement | null
  deleteRequirement(id: string): void
  listBugs(projectId: string): Bug[]
  createBug(projectId: string, input: BugInput): Bug
  updateBug(id: string, input: BugInput): Bug | null
  deleteBug(id: string): void
  /** 灵感：全局想法收集池（projectId 空串 = 未关联项目） */
  listInspirations(projectId?: string, paging?: { limit?: number; offset?: number }): Inspiration[]
  createInspiration(input: InspirationInput): Inspiration
  updateInspiration(id: string, input: InspirationInput): Inspiration | null
  deleteInspiration(id: string): void
  /** 版本容器列表（内嵌发布记录与范围统计） */
  listVersions(projectId: string): ReleaseVersionWithBuilds[]
  getReleaseVersion(id: string): ReleaseVersion | null
  createVersionContainer(projectId: string, input: VersionContainerInput): ReleaseVersion
  /** 手动排序：按传入顺序重写这些容器的 sortOrder（可只排一部分） */
  reorderVersionContainers(projectId: string, orderedIds: string[]): void
  updateVersionContainer(id: string, input: Partial<VersionContainerInput> & { status?: ReleaseVersionStatus; releaseAt?: string; notes?: string; downloadUrl?: string }): ReleaseVersion | null
  removeVersionContainer(id: string): void
  addVersionBuild(input: VersionBuildInput): VersionBuild
  updateVersionBuild(id: string, input: Partial<VersionBuildInput & { buildNumber: string }>): VersionBuild | null
  removeVersionBuild(id: string): void
  /** 关联发布记录及其所属版本；buildId 为空时退回未分配池。 */
  linkBuildItems(payload: { buildId: string | null; requirementIds: string[]; bugIds: string[] }): void
  transferVersionItems(payload: { requirementIds: string[]; bugIds: string[]; targetVersionId: string | null }): void
  generateVersionChangelog(versionId: string): { added: string[]; improved: string[]; fixed: string[] }
  updateProject(id: string, input: ProjectInput): Project | null
  /** 项目文件夹整体移动后，同时更新目录与 Vault 根（Vault 在项目内时） */
  updateProjectPath(id: string, directory: string, vaultRoot: string | null): Project | null
  deleteProject(id: string): void
  findProjectByDirectory(directory: string, excludeId?: string): Project | null
  getProject(id: string): Project | null
  setVaultRoot(projectId: string, rootPath: string | null): void
  /** 知识库 MCP 访问限制（只存显式配置，继承在读取时计算） */
  listVaultPermissions(projectId: string): VaultPermission[]
  upsertVaultPermission(permission: VaultPermission): VaultPermission
  deleteVaultPermission(projectId: string, path: string): void
  deleteVaultPermissionsForProject(projectId: string): void
  resetAll(): void
}

export interface RequirementInput {
  title: string
  source?: string
  contact?: string
  description?: string
  priority?: string
  status?: string
  category?: string
  tags?: string[]
  /** 所属版本容器 id；为空即未分配 */
  versionId?: string
  /** null 显式清空；省略时保留同版本的现有关联。 */
  buildId?: string | null
  /** 版本文本快照（主进程按容器回填，忽略外部传入） */
  version?: string
  projectTypes?: string[]
  acceptance?: string
  attachments?: TaskAttachment[]
}

export interface BugInput extends RequirementInput {
  severity?: string
  fixVersion?: string
  reproRate?: string
  environment?: string
  reproSteps?: string
  expected?: string
  actual?: string
  closeReason?: string
}

/** 把 JSON 列解析成数组，兼容旧数据里的空值 */
function parseArray(value: unknown): string[] | undefined {
  if (typeof value !== 'string' || !value) return undefined
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? (parsed as string[]) : undefined
  } catch {
    return undefined
  }
}

function parseAttachments(value: unknown): TaskAttachment[] | undefined {
  if (typeof value !== 'string' || !value) return undefined
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? (parsed as TaskAttachment[]) : undefined
  } catch {
    return undefined
  }
}

const jsonOrNull = (value?: unknown[] | string[] | null) =>
  value && value.length > 0 ? JSON.stringify(value) : null

/** 旧状态值（中英并存）映射到容器状态枚举 */
function mapLegacyVersionStatus(raw: string): ReleaseVersionStatus {
  const value = (raw ?? '').trim().toLowerCase()
  if (value === 'released' || raw === '已发布') return 'released'
  if (value === 'developing' || raw === '开发中') return 'developing'
  if (value === 'testing' || raw === '测试中') return 'testing'
  return 'planning'
}

/** 归一化版本号：去掉 v 前缀，校验三段数字；非法时抛可读错误 */
function normalizeVersionInput(raw: string): string {
  const version = (raw ?? '').trim().replace(/^v/i, '')
  if (!version) throw new Error('请填写版本号，例如 0.2.0')
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('版本号格式应为三段数字，例如 0.2.0（可带 v 前缀）')
  return version
}

type SqliteModule = {
  default: new (path: string) => {
    exec(sql: string): void
    pragma(source: string): unknown
    transaction<T>(callback: () => T): { (): T; immediate(): T }
    prepare(sql: string): {
      all(...args: unknown[]): unknown[]
      get(...args: unknown[]): unknown
      run(...args: unknown[]): unknown
    }
  }
}

function loadSqlite(): SqliteModule['default'] | null {
  try {
    const mod = require('better-sqlite3') as SqliteModule
    return mod.default ?? (mod as unknown as SqliteModule['default'])
  } catch (error) {
    console.warn('[db] better-sqlite3 不可用，使用内存存储:', (error as Error).message)
    return null
  }
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS db_projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '',
    icon TEXT,
    directory TEXT,
    types TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    createTime TEXT NOT NULL,
    updateTime TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS db_requirements (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    title TEXT NOT NULL,
    source TEXT,
    contact TEXT,
    description TEXT,
    priority TEXT NOT NULL,
    status TEXT NOT NULL,
    versionId TEXT,
    category TEXT,
    tags TEXT,
    version TEXT,
    projectTypes TEXT,
    acceptance TEXT,
    attachments TEXT,
    createTime TEXT NOT NULL,
    updateTime TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS db_bugs (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    title TEXT NOT NULL,
    source TEXT,
    contact TEXT,
    description TEXT,
    severity TEXT NOT NULL,
    status TEXT NOT NULL,
    versionId TEXT,
    category TEXT,
    tags TEXT,
    version TEXT,
    fixVersion TEXT,
    reproRate TEXT,
    environment TEXT,
    reproSteps TEXT,
    expected TEXT,
    actual TEXT,
    closeReason TEXT,
    acceptance TEXT,
    projectTypes TEXT,
    attachments TEXT,
    createTime TEXT NOT NULL,
    updateTime TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS db_inspirations (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    content TEXT,
    source TEXT,
    status TEXT NOT NULL DEFAULT 'storage',
    tags TEXT,
    requirementId TEXT,
    createTime TEXT NOT NULL,
    updateTime TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS db_versions (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    version TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'planning',
    plannedAt TEXT,
    releaseAt TEXT,
    notes TEXT,
    downloadUrl TEXT,
    sortOrder INTEGER,
    createTime TEXT NOT NULL,
    updateTime TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS db_version_builds (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    versionId TEXT NOT NULL,
    kind TEXT NOT NULL,
    buildNumber INTEGER NOT NULL,
    downloadUrl TEXT,
    notes TEXT,
    status TEXT,
    releasedAt TEXT NOT NULL,
    createTime TEXT NOT NULL,
    updateTime TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_builds_version ON db_version_builds(versionId, buildNumber);
  CREATE TABLE IF NOT EXISTS db_meta (
    key TEXT NOT NULL PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS db_vault_permissions (
    projectId TEXT NOT NULL,
    path TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'file',
    denyRead INTEGER NOT NULL DEFAULT 0,
    denyWrite INTEGER NOT NULL DEFAULT 0,
    vaultRoot TEXT NOT NULL,
    updateTime TEXT NOT NULL,
    PRIMARY KEY (projectId, path)
  );
`

class SqliteStorage implements Storage {
  readonly kind = 'sqlite' as const
  private readonly db: InstanceType<SqliteModule['default']>

  constructor(DatabaseCtor: SqliteModule['default'], databasePath: string) {
    this.db = new DatabaseCtor(databasePath)
    this.db.exec(SCHEMA)
    this.ensureColumns()
    this.migrateProjectCategories()
    this.migrateVersionsV2(databasePath)
    this.db.transaction(() => {
      this.addColumnIfMissing('db_versions', 'channelType', 'TEXT')
      this.addColumnIfMissing('db_versions', 'deviceType', 'TEXT')
      this.addColumnIfMissing('db_versions', 'sortOrder', 'INTEGER')
      this.addColumnIfMissing('db_version_builds', 'channelType', 'TEXT')
      this.addColumnIfMissing('db_version_builds', 'deviceType', 'TEXT')
    }).immediate()
    this.backfillVersionSortOrder()
    this.trimBuildColumns()
    this.migrateTaskStatuses()
    this.createVersionIndexes()
    this.dedupeDirectories()
    this.backfillSampleData()
    // MCP stdio 是独立进程，与 GUI 主进程共写同一数据库文件。
    // WAL 让读写不再互斥（配合 better-sqlite3 默认 5s busy timeout）。
    // 放在迁移之后：migrateVersionsV2 的 copyFileSync 备份仍工作在原有的回滚日志模式下。
    this.db.pragma('journal_mode = WAL')
  }


  /** 表列缺失时补列（SQLite 的 ADD COLUMN 无 IF NOT EXISTS） */
  private addColumnIfMissing(table: string, column: string, type: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
    if (cols.some((col) => col.name === column)) return
    this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
  }

  private migrateProjectCategories(): void {
    this.db.transaction(() => {
      if (this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'db_project_categories'").get()) return
      this.db.exec('CREATE TABLE db_project_categories (name TEXT NOT NULL PRIMARY KEY)')
      const rows = this.db.prepare("SELECT DISTINCT category FROM db_projects WHERE category <> ''").all() as { category: string }[]
      for (const { category } of rows) {
        const trimmed = category.trim()
        const name = reservedCategoryNames.has(trimmed) ? '' : trimmed
        if (name) this.insertCategory(name)
        if (name !== category) this.db.prepare('UPDATE db_projects SET category = ? WHERE category = ?').run(name, category)
      }
    }).immediate()
  }

  listProjectCategories(): string[] {
    const rows = this.db.prepare('SELECT name FROM db_project_categories ORDER BY rowid').all() as { name: string }[]
    return rows.map(row => row.name)
  }

  insertCategory(name: string): void {
    this.db.prepare('INSERT INTO db_project_categories(name) VALUES (?) ON CONFLICT(name) DO NOTHING').run(name)
  }

  replaceCategory(oldName: string, newName: string): void {
    if (newName) this.db.prepare('UPDATE db_project_categories SET name = ? WHERE name = ?').run(newName, oldName)
    else this.db.prepare('DELETE FROM db_project_categories WHERE name = ?').run(oldName)
    this.db.prepare('UPDATE db_projects SET category = ?, updateTime = ? WHERE category = ?').run(newName, new Date().toISOString(), oldName)
  }

  /** 老库补齐新增列 */
  private ensureColumns(): void {
    const cols = this.db.prepare('PRAGMA table_info(db_projects)').all() as Array<{ name: string }>
    const names = new Set(cols.map((c) => c.name))
    if (!names.has('category')) this.db.exec("ALTER TABLE db_projects ADD COLUMN category TEXT NOT NULL DEFAULT ''")
    if (!names.has('directory')) this.db.exec('ALTER TABLE db_projects ADD COLUMN directory TEXT')
    if (!names.has('types')) this.db.exec('ALTER TABLE db_projects ADD COLUMN types TEXT')
    if (!names.has('vaultRoot')) this.db.exec('ALTER TABLE db_projects ADD COLUMN vaultRoot TEXT')
    // 任务清单扩展字段（需求）
    this.addColumnIfMissing('db_version_builds', 'notes', 'TEXT')
    /* 正式版下载地址 */
    this.addColumnIfMissing('db_versions', 'downloadUrl', 'TEXT')
    /* 测试包（发布记录）的版本状态 */
    this.addColumnIfMissing('db_version_builds', 'status', 'TEXT')
    /* 需求/BUG 关联到具体发布记录（测试包） */
    this.addColumnIfMissing('db_requirements', 'buildId', 'TEXT')
    this.addColumnIfMissing('db_bugs', 'buildId', 'TEXT')
    this.addColumnIfMissing('db_requirements', 'contact', 'TEXT')
    this.addColumnIfMissing('db_requirements', 'category', 'TEXT')
    this.addColumnIfMissing('db_requirements', 'tags', 'TEXT')
    this.addColumnIfMissing('db_requirements', 'version', 'TEXT')
    this.addColumnIfMissing('db_requirements', 'projectTypes', 'TEXT')
    this.addColumnIfMissing('db_requirements', 'acceptance', 'TEXT')
    this.addColumnIfMissing('db_requirements', 'attachments', 'TEXT')
    // 任务清单扩展字段（BUG）
    this.addColumnIfMissing('db_bugs', 'contact', 'TEXT')
    // 灵感附件（拖入/选择的图片与媒体）
    this.addColumnIfMissing('db_inspirations', 'attachments', 'TEXT')
    // 灵感卡片图标（tabler 图标名）
    this.addColumnIfMissing('db_inspirations', 'icon', 'TEXT')
    this.migrateInspirationStatuses()
    this.removeColumnIfPresent("db_inspirations", "title")
    this.addColumnIfMissing('db_bugs', 'acceptance', 'TEXT')
    this.addColumnIfMissing('db_bugs', 'category', 'TEXT')
    this.addColumnIfMissing('db_bugs', 'tags', 'TEXT')
    this.addColumnIfMissing('db_bugs', 'version', 'TEXT')
    this.addColumnIfMissing('db_bugs', 'fixVersion', 'TEXT')
    this.addColumnIfMissing('db_bugs', 'reproRate', 'TEXT')
    this.addColumnIfMissing('db_bugs', 'environment', 'TEXT')
    this.addColumnIfMissing('db_bugs', 'reproSteps', 'TEXT')
    this.addColumnIfMissing('db_bugs', 'expected', 'TEXT')
    this.addColumnIfMissing('db_bugs', 'actual', 'TEXT')
    this.addColumnIfMissing('db_bugs', 'closeReason', 'TEXT')
    this.addColumnIfMissing('db_bugs', 'projectTypes', 'TEXT')
    this.addColumnIfMissing('db_bugs', 'attachments', 'TEXT')
  }

  /** v2.0 → v2.1：发布记录裁剪 notes/knownIssues/packageSize/fileHash（幂等） */
  private trimBuildColumns(): void {
    const cols = this.db.prepare('PRAGMA table_info(db_version_builds)').all() as Array<{ name: string }>
    const names = new Set(cols.map((col) => col.name))
    /* notes 为后续新增的「内容介绍」字段，保留不裁剪 */
    for (const col of ['packageSize', 'fileHash', 'knownIssues']) {
      if (names.has(col)) this.db.exec(`ALTER TABLE db_version_builds DROP COLUMN ${col}`)
    }
    const bugCols = this.db.prepare('PRAGMA table_info(db_bugs)').all() as Array<{ name: string }>
    if (bugCols.some((col) => col.name === 'fixBuildId')) {
      this.db.exec('ALTER TABLE db_bugs DROP COLUMN fixBuildId')
    }
  }

  /** 需求/BUG 状态对齐前端枚举（TaskEditor）：旧英文物料与中文种子归一化（幂等） */
  private migrateTaskStatuses(): void {
    const REQ_MAP: Record<string, string> = {
      backlog: 'inbox',
      in_progress: 'doing',
      resolved: 'done',
      '待处理': 'planned',
      '处理中': 'doing',
      '进行中': 'doing',
      '待评估': 'evaluating',
      '待验证': 'verifying',
      '已完成': 'done',
      '已放弃': 'dropped',
      '已解决': 'done',
    }
    const BUG_MAP: Record<string, string> = {
      resolved: 'pending_verify',
      '待修复': 'open',
      '修复中': 'in_progress',
      '处理中': 'in_progress',
      '待验证': 'pending_verify',
      '已验证': 'verified',
      '已验证关闭': 'verified',
      '无法复现': 'cannot_repro',
      '不修复': 'wontfix',
      '已解决': 'pending_verify',
    }
    const normalize = (table: 'db_requirements' | 'db_bugs', map: Record<string, string>): void => {
      const rows = this.db.prepare(`SELECT id, status FROM ${table}`).all() as Array<{ id: string; status: string }>
      const update = this.db.prepare(`UPDATE ${table} SET status = ? WHERE id = ?`)
    let changed = 0
      for (const row of rows) {
        const mapped = map[row.status]
        if (mapped && mapped !== row.status) {
          update.run(mapped, row.id)
          changed += 1
        }
      }
      if (changed > 0) console.log(`[db] ${table} 状态归一化 ${changed} 行`)
    }
    normalize('db_requirements', REQ_MAP)
    normalize('db_bugs', BUG_MAP)
  }

  /** 唯一索引在迁移合并之后建立，避免旧数据同名版本冲突 */
  private createVersionIndexes(): void {
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_versions_project_version ON db_versions(projectId, version)')
  }

  /**
   * 手动排序序号回填（幂等）：只处理 sortOrder 为空的版本。
   * 按创建时间倒序编号（最新在最前），与旧版默认列表顺序一致；之后用户拖拽只改序号。
   */
  private backfillVersionSortOrder(): void {
    const pending = this.db.prepare('SELECT COUNT(*) AS cnt FROM db_versions WHERE sortOrder IS NULL').get() as { cnt: number }
    if (!pending.cnt) return
    this.db.transaction(() => {
      this.db.exec(`
        UPDATE db_versions SET sortOrder = (
          SELECT COUNT(*) FROM db_versions v2
          WHERE v2.projectId = db_versions.projectId
            AND (v2.createTime > db_versions.createTime
              OR (v2.createTime = db_versions.createTime AND v2.rowid > db_versions.rowid))
        ) WHERE sortOrder IS NULL
      `)
    }).immediate()
  }

  /**
   * v1 → v2 迁移：把单层 test/production 版本行合并为「版本容器 + 发布记录」两层模型。
   * 幂等：db_versions 仍存在 channel 列时才执行；事务包裹；迁移前复制数据库文件备份。
   * 规则见 04-development/版本迭代-数据字典.md §7。
   */
  private migrateVersionsV2(databasePath: string): void {
    const cols = this.db.prepare('PRAGMA table_info(db_versions)').all() as Array<{ name: string }>
    if (!cols.some((col) => col.name === 'channel')) return
    try {
      copyFileSync(databasePath, `${databasePath}.bak-migrate-v2`)
    } catch (error) {
      console.warn('[db] 迁移前备份失败（继续迁移，事务仍可回滚）:', (error as Error).message)
    }

    interface LegacyRow {
      id: string; projectId: string; version: string; channel: string
      status: string; releaseAt: string | null; notes: string | null
      createTime: string; updateTime: string
    }
    const legacy = this.db
      .prepare('SELECT id, projectId, version, channel, status, releaseAt, notes, createTime, updateTime FROM db_versions')
      .all() as LegacyRow[]

    const normalize = (raw: string) => raw.trim().replace(/^v/i, '')
    const rank = (status: string): number => {
      const mapped = mapLegacyVersionStatus(status)
    return mapped === 'released' ? 3 : mapped === 'testing' ? 2 : 1
    }

    // 分组：同项目同（归一化）版本号的旧行合并为一个容器
    const groups = new Map<string, LegacyRow[]>()
    for (const row of legacy) {
      const key = `${row.projectId}|${normalize(row.version).toLowerCase()}`
      const list = groups.get(key)
    if (list) list.push(row)
      else groups.set(key, [row])
    }

    const oldToContainer = new Map<string, string>()
    const containers: Array<Required<Pick<ReleaseVersion, 'id' | 'projectId' | 'version' | 'status'>> & {
      plannedAt: null; releaseAt: string | null; notes: string | null; createTime: string; updateTime: string;
    }> = []
    const builds: Array<{
      id: string; projectId: string; versionId: string; kind: VersionBuildKind; buildNumber: string
      downloadUrl: null; releasedAt: string
      createTime: string; updateTime: string
    }> = []

    for (const rows of groups.values()) {
      rows.sort((a, b) => rank(b.status) - rank(a.status) || a.createTime.localeCompare(b.createTime) || a.id.localeCompare(b.id))
    const head = rows[0]
      const version = normalize(head.version)
    const status = mapLegacyVersionStatus(head.status)
    const releaseAt = rows
        .map((row) => (rank(row.status) === 3 ? row.releaseAt ?? row.updateTime : null))
        .filter((value): value is string => Boolean(value))
        .sort()[0] ?? null
      const productionNotes = rows.find((row) => row.channel === 'production' && row.notes)?.notes
      const notes = productionNotes ?? rows.find((row) => row.notes)?.notes ?? null
      const containerId = head.id
      containers.push({
        id: containerId, projectId: head.projectId, version, status,
        plannedAt: null, releaseAt, notes,
        createTime: rows.map((row) => row.createTime).sort()[0],
        updateTime: rows.map((row) => row.updateTime).sort().at(-1) as string,
      })
    for (const row of rows) oldToContainer.set(row.id, containerId)
      // 有发布痕迹的旧行生成发布记录；草稿行只并入容器
      const published = rows
        .filter((row) => rank(row.status) === 3 || row.releaseAt)
      published.forEach((row, index) => {
        builds.push({
          id: randomUUID(), projectId: row.projectId, versionId: containerId,
          kind: row.channel === 'production' ? 'production' : 'internal',
          buildNumber: String(index + 1), downloadUrl: null,
          releasedAt: row.releaseAt ?? row.updateTime,
          createTime: row.createTime, updateTime: row.updateTime,
        })
      })
    }

    this.db.exec('BEGIN')
    try {
      // 重建 db_versions（移除 channel，新增 plannedAt）
      this.db.exec(`CREATE TABLE db_versions_v2 (
        id TEXT PRIMARY KEY,
        projectId TEXT NOT NULL,
        version TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'planning',
        plannedAt TEXT,
        releaseAt TEXT,
        notes TEXT,
        downloadUrl TEXT,
        createTime TEXT NOT NULL,
        updateTime TEXT NOT NULL
      );`)
    const insertContainer = this.db.prepare(
        'INSERT INTO db_versions_v2 (id, projectId, version, status, plannedAt, releaseAt, notes, createTime, updateTime) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
    for (const item of containers) {
        insertContainer.run(item.id, item.projectId, item.version, item.status, item.plannedAt, item.releaseAt, item.notes, item.createTime, item.updateTime)
      }
      this.db.exec('DROP TABLE db_versions;')
    this.db.exec('ALTER TABLE db_versions_v2 RENAME TO db_versions;')
    const insertBuild = this.db.prepare(
        `INSERT INTO db_version_builds
          (id, projectId, versionId, kind, buildNumber, downloadUrl, releasedAt, createTime, updateTime)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
    for (const item of builds) {
        insertBuild.run(item.id, item.projectId, item.versionId, item.kind, item.buildNumber, item.downloadUrl, item.releasedAt, item.createTime, item.updateTime)
      }

      // 需求/BUG 的 versionId 重映射：旧 id → 容器 id，失配时按 version 文本回退匹配
      const versionIdColumn = (table: string) => this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
      const remap = (table: 'db_requirements' | 'db_bugs') => {
        if (!versionIdColumn(table).some((col) => col.name === 'versionId')) return
        const rows = this.db.prepare(`SELECT id, projectId, versionId, version FROM ${table}`).all() as Array<{ id: string; projectId: string; versionId: string | null; version: string | null }>
        const update = this.db.prepare(`UPDATE ${table} SET versionId = ?, version = ? WHERE id = ?`)
    for (const row of rows) {
          let targetId: string | null = null
          let targetVersion: string | null = null
          if (row.versionId) {
            const mapped = oldToContainer.get(row.versionId)
    if (mapped) {
              targetId = mapped
            } else {
              const normalized = normalize(row.version ?? '')
    const fallback = containers.find((item) => item.projectId === row.projectId && item.version.toLowerCase() === normalized.toLowerCase())
    if (fallback) targetId = fallback.id
            }
          }
          if (targetId) targetVersion = containers.find((item) => item.id === targetId)?.version ?? null
          update.run(targetId, targetVersion, row.id)
        }
      }
      remap('db_requirements')
      remap('db_bugs')
    this.db.exec('COMMIT')
      console.log(`[db] 版本两层模型迁移完成：${legacy.length} 行 → ${containers.length} 个容器 / ${builds.length} 条发布记录`)
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** 灵感状态旧枚举 → 三态（存储中/已采纳/已放弃），幂等 */
  private migrateInspirationStatuses(): void {
    const map: Record<string, string> = {
      new: 'storage',
      evaluating: 'storage',
      parked: 'storage',
      storage: 'storage',
      adopted: 'adopted',
      dropped: 'dropped',
    }
    const rows = this.db.prepare('SELECT id, status FROM db_inspirations').all() as Array<{ id: string; status: string }>
    const upd = this.db.prepare('UPDATE db_inspirations SET status = ? WHERE id = ?')
    let changed = 0
    for (const r of rows) {
      const target = map[r.status]
      if (target && target !== r.status) {
        upd.run(target, r.id)
        changed += 1
      }
    }
    if (changed > 0) console.log(`[db] db_inspirations 状态归一化 ${changed} 行`)
  }

  /** 表存在指定列时删除（SQLite 3.35+ DROP COLUMN） */
  private removeColumnIfPresent(table: string, column: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
    if (cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`)
      console.log(`[db] ${table}.${column} 列已移除`)
    }
  }

  /** 同一目录只保留最近更新的项目，其余清空目录记录 */
  private dedupeDirectories(): void {
    const dups = this.db
      .prepare(`SELECT directory FROM db_projects
                WHERE directory IS NOT NULL AND directory <> ''
                GROUP BY directory HAVING COUNT(*) > 1`)
      .all() as Array<{ directory: string }>
    if (dups.length === 0) return
    let cleared = 0
    for (const { directory } of dups) {
      const rows = this.db
        .prepare('SELECT id FROM db_projects WHERE directory = ? ORDER BY updateTime DESC, rowid DESC')
        .all(directory) as Array<{ id: string }>
      for (const row of rows.slice(1)) {
        this.db.prepare('UPDATE db_projects SET directory = NULL WHERE id = ?').run(row.id)
        cleared += 1
      }
    }
    console.log(`[db] 检测到 ${dups.length} 个重复目录，已清理 ${cleared} 条重复记录`)
  }

  /** 设置/清除项目的 Vault 根目录 */
  setVaultRoot(projectId: string, rootPath: string | null): void {
    this.db.prepare('UPDATE db_projects SET vaultRoot = ?, updateTime = ? WHERE id = ?')
      .run(rootPath, new Date().toISOString(), projectId)
  }

  listVaultPermissions(projectId: string): VaultPermission[] {
    const rows = this.db
      .prepare('SELECT projectId, path, kind, denyRead, denyWrite, vaultRoot, updateTime FROM db_vault_permissions WHERE projectId = ? ORDER BY path')
      .all(projectId) as Array<{
        projectId: string; path: string; kind: string; denyRead: number; denyWrite: number; vaultRoot: string; updateTime: string
      }>
    return rows.map((row) => ({
      projectId: row.projectId,
      path: row.path,
      kind: row.kind === 'dir' ? 'dir' as const : 'file' as const,
      denyRead: row.denyRead === 1,
      denyWrite: row.denyWrite === 1,
      vaultRoot: row.vaultRoot,
      updateTime: row.updateTime,
    }))
  }

  upsertVaultPermission(permission: VaultPermission): VaultPermission {
    this.db.prepare(`INSERT INTO db_vault_permissions (projectId, path, kind, denyRead, denyWrite, vaultRoot, updateTime)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(projectId, path) DO UPDATE SET
        kind = excluded.kind, denyRead = excluded.denyRead, denyWrite = excluded.denyWrite,
        vaultRoot = excluded.vaultRoot, updateTime = excluded.updateTime`)
      .run(
        permission.projectId, permission.path, permission.kind,
        permission.denyRead ? 1 : 0, permission.denyWrite ? 1 : 0,
        permission.vaultRoot, permission.updateTime,
      )
    return { ...permission }
  }

  deleteVaultPermission(projectId: string, path: string): void {
    this.db.prepare('DELETE FROM db_vault_permissions WHERE projectId = ? AND path = ?').run(projectId, path)
  }

  deleteVaultPermissionsForProject(projectId: string): void {
    this.db.prepare('DELETE FROM db_vault_permissions WHERE projectId = ?').run(projectId)
  }

  getProject(id: string): Project | null {
    const row = this.db
      .prepare('SELECT id, name, description, category, icon, directory, vaultRoot, types, status, createTime, updateTime FROM db_projects WHERE id = ?')
      .get(id) as Record<string, string | null> | undefined
    return row ? this.mapProject(row) : null
  }

  /** 按目录查找已占用该文件夹的项目 */
  findProjectByDirectory(directory: string, excludeId?: string): Project | null {
    if (!directory) return null
    const row = this.db
      .prepare('SELECT id, name, description, category, icon, directory, vaultRoot, types, status, createTime, updateTime FROM db_projects WHERE directory = ? AND id <> ? LIMIT 1')
      .get(directory, excludeId ?? '') as Record<string, string | null> | undefined
    return row ? this.mapProject(row) : null
  }

  /** 校验目录唯一性，冲突时抛出可读错误 */
  private assertDirectoryFree(directory: string | undefined, excludeId?: string): void {
    if (!directory) return
    const existing = this.findProjectByDirectory(directory, excludeId)
    if (existing) {
      throw new Error(`该文件夹已被项目「${existing.name}」使用，请为该文件夹单独创建项目，或直接打开已有项目`)
    }
  }

  /**
   * 为没有任何需求记录的存量项目补充示例数据。
   * 只执行一次（db_meta 标记），否则删空任务的项目会在每次启动时被重新塞入示例数据，
   * 也会把 MCP 新建的干净项目污染掉。
   */
  private backfillSampleData(): void {
    const done = this.db.prepare("SELECT 1 FROM db_meta WHERE key = 'sample_backfill_done'").get()
    if (done) return
    const rows = this.db
      .prepare('SELECT id FROM db_projects p WHERE NOT EXISTS (SELECT 1 FROM db_requirements r WHERE r.projectId = p.id)')
      .all() as Array<{ id: string }>
    const now = new Date().toISOString()
    for (const row of rows) this.seedSampleData(row.id, now)
    if (rows.length > 0) console.log(`[db] 已为 ${rows.length} 个存量项目补充示例数据`)
    this.db.prepare("INSERT INTO db_meta (key, value) VALUES ('sample_backfill_done', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(now)
  }

  private mapProject(row: Record<string, string | null>): Project {
    let types: Project['types']
    if (row.types) {
      try { types = JSON.parse(row.types) as Project['types'] } catch { types = undefined }
    }
    return {
      id: row.id as string,
      name: row.name as string,
      description: (row.description ?? '') as string,
      category: row.category ?? '',
      icon: (row.icon ?? undefined) as string | undefined,
      directory: (row.directory || undefined) as string | undefined,
      vaultRoot: (row.vaultRoot || undefined) as string | undefined,
      types,
      status: row.status as Project['status'],
      createdAt: row.createTime as string,
      updatedAt: row.updateTime as string,
    }
  }

  listProjects(): Project[] {
    const rows = this.db
      .prepare('SELECT id, name, description, category, icon, directory, vaultRoot, types, status, createTime, updateTime FROM db_projects ORDER BY updateTime DESC')
      .all() as Array<Record<string, string | null>>
    return rows.map((row) => this.mapProject(row))
  }

  createProject(input: ProjectInput, options?: CreateProjectOptions): Project {
    this.assertDirectoryFree(input.directory)
    const now = new Date().toISOString()
    const project: Project = {
      id: randomUUID(),
      name: input.name ?? '',
      description: input.description ?? '',
      category: input.category?.trim() ?? '',
      icon: input.icon,
      directory: input.directory,
      types: input.types,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    }
    this.db
      .prepare('INSERT INTO db_projects (id, name, description, category, icon, directory, types, status, createTime, updateTime) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(
        project.id, project.name, project.description, project.category, project.icon ?? null,
        project.directory ?? null, project.types ? JSON.stringify(project.types) : null,
        project.status, now, now,
      )
    if (options?.seedSampleData !== false) this.seedSampleData(project.id, now)
    return project
  }

  updateProject(id: string, input: ProjectInput): Project | null {
    if (typeof input.directory === 'string' && input.directory) {
      this.assertDirectoryFree(input.directory, id)
    }
    const now = new Date().toISOString()
    this.db
      .prepare('UPDATE db_projects SET name = COALESCE(?, name), description = COALESCE(?, description), category = COALESCE(?, category), icon = COALESCE(?, icon), directory = COALESCE(?, directory), types = COALESCE(?, types), updateTime = ? WHERE id = ?')
      .run(
        input.name ?? null, input.description ?? null, input.category?.trim() ?? null, input.icon ?? null,
        input.directory ?? null, input.types ? JSON.stringify(input.types) : null,
        now, id,
      )
    return this.getProject(id)
  }

  updateProjectPath(id: string, directory: string, vaultRoot: string | null): Project | null {
    this.assertDirectoryFree(directory, id)
    this.db.prepare('UPDATE db_projects SET directory = ?, vaultRoot = ?, updateTime = ? WHERE id = ?')
      .run(directory, vaultRoot, new Date().toISOString(), id)
    return this.getProject(id)
  }

  deleteProject(id: string): void {
    // 灵感是全局资产：项目删除后保留，退回未关联状态
    this.db.prepare("UPDATE db_inspirations SET projectId = '' WHERE projectId = ?").run(id)
    for (const table of ['db_requirements', 'db_bugs', 'db_version_builds', 'db_versions', 'db_vault_permissions']) {
      this.db.prepare(`DELETE FROM ${table} WHERE projectId = ?`).run(id)
    }
    this.db.prepare('DELETE FROM db_projects WHERE id = ?').run(id)
  }

  /** 新项目写入一组示例数据，便于立即查看各模块的展示效果 */
  private seedSampleData(projectId: string, now: string): void {
    const reqStmt = this.db.prepare(
      'INSERT INTO db_requirements (id, projectId, title, source, description, priority, status, versionId, createTime, updateTime) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)',
    )
    const sampleReqs: Array<[string, string, string, string]> = [
      ['接入 Obsidian 知识库', '用户访谈', '绑定项目 Vault 目录后自动索引 Markdown 文档，并在知识库页展示。', '高'],
      ['需求溯源字段', '渠道反馈', '记录需求来自哪个渠道、哪位用户，支持可选填写与图片附件。', '中'],
      ['版本发布清单', '个人规划', '发布前自动核对关联需求与未解决 BUG，生成发布说明。', '低'],
    ]
    for (const [title, source, description, priority] of sampleReqs) {
      reqStmt.run(randomUUID(), projectId, title, source, description, priority, 'planned', now, now)
    }

    const bugStmt = this.db.prepare(
      'INSERT INTO db_bugs (id, projectId, title, source, description, severity, status, versionId, createTime, updateTime) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)',
    )
    const sampleBugs: Array<[string, string, string, string]> = [
      ['新建项目后列表偶发不刷新', '自测', '创建项目后左侧列表未立即出现新条目，重启后恢复。', '中'],
      ['Vault 路径越界提示不明确', '用户反馈', '选择项目目录之外的路径时报错文案不友好，应提示具体原因。', '低'],
    ]
    for (const [title, source, description, severity] of sampleBugs) {
      bugStmt.run(randomUUID(), projectId, title, source, description, severity, 'in_progress', now, now)
    }

    const verStmt = this.db.prepare(
      'INSERT INTO db_versions (id, projectId, version, status, plannedAt, releaseAt, notes, createTime, updateTime) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    const weekAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString()
    const v1Id = randomUUID()
    verStmt.run(v1Id, projectId, '0.1.0', 'released', null, weekAgo, '首个版本：项目创建与知识库索引。', weekAgo, weekAgo)
    this.db.prepare(
      `INSERT INTO db_version_builds
        (id, projectId, versionId, kind, buildNumber, downloadUrl, releasedAt, createTime, updateTime)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(randomUUID(), projectId, v1Id, 'internal', 1, null, weekAgo, weekAgo, weekAgo)

    // 灵感是全局池：仅当全库还没有任何灵感时补一条示例（一次性）
    const hasInspiration = (this.db.prepare('SELECT 1 FROM db_inspirations LIMIT 1').get()) != null
    if (!hasInspiration) {
      this.db.prepare(
        'INSERT INTO db_inspirations (id, projectId, content, source, status, tags, requirementId, createTime, updateTime) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)',
      ).run(
        randomUUID(), '',
        '随手记下产品与功能的点子，评估后关联项目转成需求，避免好想法丢失。',
        '随手记', 'storage', JSON.stringify(['想法管理']), now, now,
      )
    }
  }

  mutateAttachments(kind: AttachmentOwnerKind, projectId: string, id: string, mutate: AttachmentMutation): TaskAttachment[] | null {
    const table = attachmentTables[kind]
    return this.db.transaction(() => {
      if (projectId && !this.getProject(projectId)) return null
      const row = this.db.prepare(`SELECT attachments FROM ${table} WHERE projectId = ? AND id = ?`)
        .get(projectId, id) as { attachments: unknown } | undefined
      if (!row) return null
      const next = mutate(parseAttachments(row.attachments) ?? [])
      this.db.prepare(`UPDATE ${table} SET attachments = ?, updateTime = ? WHERE projectId = ? AND id = ?`)
        .run(jsonOrNull(next), new Date().toISOString(), projectId, id)
      return next
    }).immediate()
  }

  listRequirements(projectId: string): Requirement[] {
    const rows = this.db.prepare('SELECT * FROM db_requirements WHERE projectId = ? ORDER BY updateTime DESC').all(projectId) as Array<Record<string, unknown>>
    return rows.map((row) => ({
      ...(row as unknown as Requirement),
      tags: parseArray(row.tags),
      projectTypes: parseArray(row.projectTypes),
      attachments: parseAttachments(row.attachments),
    }))
  }

  /** 版本容器版本号文本（快照用） */
  private containerVersionText(versionId: string | null | undefined): string | null {
    if (!versionId) return null
    const row = this.db.prepare('SELECT version FROM db_versions WHERE id = ?').get(versionId) as { version: string } | undefined
    return row?.version ?? null
  }

  withTaskWrite<T>(callback: () => T): T {
    return this.db.transaction(callback).immediate()
  }

  createRequirement(projectId: string, input: RequirementInput): Requirement {
    const now = new Date().toISOString()
    const id = randomUUID()
    const snapshot = this.containerVersionText(input.versionId)
    this.db.prepare(`INSERT INTO db_requirements
      (id, projectId, title, source, contact, description, priority, status, versionId, buildId, version, category, tags, projectTypes, acceptance, attachments, createTime, updateTime)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, projectId, input.title, input.source ?? null, input.contact ?? null, input.description ?? null,
      input.priority ?? 'P2', input.status ?? 'inbox', input.versionId ?? null, input.buildId ?? null, snapshot,
      input.category ?? null,
      jsonOrNull(input.tags), jsonOrNull(input.projectTypes),
      input.acceptance ?? null, jsonOrNull(input.attachments), now, now,
    )
    return this.listRequirements(projectId).find((item) => item.id === id) as Requirement
  }

  updateRequirement(id: string, input: RequirementInput): Requirement | null {
    const now = new Date().toISOString()
    const snapshot = this.containerVersionText(input.versionId)
    this.db.prepare(`UPDATE db_requirements SET
      title = ?, source = ?, contact = ?, description = ?, priority = ?, status = ?, versionId = ?,
      buildId = CASE WHEN ? THEN ? WHEN versionId IS ? THEN buildId ELSE NULL END, version = ?, category = ?,
      tags = ?, projectTypes = ?, acceptance = ?, attachments = ?, updateTime = ?
      WHERE id = ?`).run(
      input.title, input.source ?? null, input.contact ?? null, input.description ?? null,
      input.priority ?? 'P2', input.status ?? 'inbox', input.versionId ?? null,
      input.buildId !== undefined ? 1 : 0, input.buildId ?? null, input.versionId ?? null, snapshot,
      input.category ?? null,
      jsonOrNull(input.tags), jsonOrNull(input.projectTypes),
      input.acceptance ?? null, jsonOrNull(input.attachments), now, id,
    )
    const row = this.db.prepare('SELECT projectId FROM db_requirements WHERE id = ?').get(id) as { projectId: string } | undefined
    return row ? this.listRequirements(row.projectId).find((item) => item.id === id) ?? null : null
  }

  deleteRequirement(id: string): void {
    this.db.transaction(() => {
      this.db.prepare('UPDATE db_inspirations SET requirementId = NULL, updateTime = ? WHERE requirementId = ?')
        .run(new Date().toISOString(), id)
      this.db.prepare('DELETE FROM db_requirements WHERE id = ?').run(id)
    })()
  }

  /* ── 灵感：全局想法收集池（projectId 空串 = 未关联项目） ── */

  listInspirations(projectId?: string, paging?: { limit?: number; offset?: number }): Inspiration[] {
    const limit = paging?.limit ?? -1
    const offset = paging?.offset ?? 0
    const rows = projectId
      ? (this.db.prepare('SELECT * FROM db_inspirations WHERE projectId = ? ORDER BY updateTime DESC LIMIT ? OFFSET ?').all(projectId, limit, offset) as Array<Record<string, unknown>>)
      : (this.db.prepare('SELECT * FROM db_inspirations ORDER BY updateTime DESC LIMIT ? OFFSET ?').all(limit, offset) as Array<Record<string, unknown>>)
    return rows.map((row) => ({
      ...(row as unknown as Inspiration),
      tags: parseArray(row.tags),
      attachments: parseAttachments(row.attachments),
      createdAt: (row.createTime as string) ?? '',
      updatedAt: (row.updateTime as string) ?? '',
    }))
  }

  createInspiration(input: InspirationInput): Inspiration {
    const now = new Date().toISOString()
    const id = randomUUID()
    this.db.prepare(
      `INSERT INTO db_inspirations (id, projectId, content, source, status, tags, attachments, requirementId, icon, createTime, updateTime)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, input.projectId ?? '', input.content ?? null, input.source ?? null,
      input.status ?? 'storage', jsonOrNull(input.tags), jsonOrNull(input.attachments), input.requirementId ?? null,
      input.icon ?? null, input.occurredAt ?? now, input.occurredAt ?? now,
    )
    return this.listInspirations().find((item) => item.id === id) as Inspiration
  }

  updateInspiration(id: string, input: InspirationInput): Inspiration | null {
    const now = new Date().toISOString()
    this.db.prepare(
      `UPDATE db_inspirations SET
        content = ?, source = ?, status = ?, tags = ?, projectId = ?, attachments = ?, requirementId = ?, icon = ?, updateTime = ?
       WHERE id = ?`,
    ).run(
      input.content ?? null, input.source ?? null,
      input.status ?? 'storage', jsonOrNull(input.tags), input.projectId ?? '', jsonOrNull(input.attachments), input.requirementId ?? null,
      input.icon ?? null, now, id,
    )
    return this.listInspirations().find((item) => item.id === id) ?? null
  }

  deleteInspiration(id: string): void {
    this.db.prepare('DELETE FROM db_inspirations WHERE id = ?').run(id)
  }

  listBugs(projectId: string): Bug[] {
    const rows = this.db.prepare('SELECT * FROM db_bugs WHERE projectId = ? ORDER BY updateTime DESC').all(projectId) as Array<Record<string, unknown>>
    return rows.map((row) => ({
      ...(row as unknown as Bug),
      tags: parseArray(row.tags),
      projectTypes: parseArray(row.projectTypes),
      attachments: parseAttachments(row.attachments),
    }))
  }

  createBug(projectId: string, input: BugInput): Bug {
    const now = new Date().toISOString()
    const id = randomUUID()
    const snapshot = this.containerVersionText(input.versionId)
    this.db.prepare(`INSERT INTO db_bugs
      (id, projectId, title, source, contact, description, severity, status, versionId, buildId, version, category, tags, fixVersion,
       reproRate, environment, reproSteps, expected, actual, closeReason, acceptance, projectTypes, attachments, createTime, updateTime)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, projectId, input.title, input.source ?? null, input.contact ?? null, input.description ?? null,
      input.severity ?? 'major', input.status ?? 'open', input.versionId ?? null, input.buildId ?? null, snapshot,
      input.category ?? null, jsonOrNull(input.tags), input.fixVersion ?? null,
      input.reproRate ?? null, input.environment ?? null, input.reproSteps ?? null,
      input.expected ?? null, input.actual ?? null, input.closeReason ?? null, input.acceptance ?? null,
      jsonOrNull(input.projectTypes), jsonOrNull(input.attachments), now, now,
    )
    return this.listBugs(projectId).find((item) => item.id === id) as Bug
  }

  updateBug(id: string, input: BugInput): Bug | null {
    const now = new Date().toISOString()
    const snapshot = this.containerVersionText(input.versionId)
    this.db.prepare(`UPDATE db_bugs SET
      title = ?, source = ?, contact = ?, description = ?, severity = ?, status = ?, versionId = ?,
      buildId = CASE WHEN ? THEN ? WHEN versionId IS ? THEN buildId ELSE NULL END, version = ?, category = ?, tags = ?, fixVersion = ?,
      reproRate = ?, environment = ?, reproSteps = ?,
      expected = ?, actual = ?, closeReason = ?, acceptance = ?, projectTypes = ?, attachments = ?, updateTime = ?
      WHERE id = ?`).run(
      input.title, input.source ?? null, input.contact ?? null, input.description ?? null,
      input.severity ?? 'major', input.status ?? 'open', input.versionId ?? null,
      input.buildId !== undefined ? 1 : 0, input.buildId ?? null, input.versionId ?? null, snapshot,
      input.category ?? null, jsonOrNull(input.tags), input.fixVersion ?? null,
      input.reproRate ?? null, input.environment ?? null, input.reproSteps ?? null,
      input.expected ?? null, input.actual ?? null, input.closeReason ?? null, input.acceptance ?? null,
      jsonOrNull(input.projectTypes), jsonOrNull(input.attachments), now, id,
    )
    const row = this.db.prepare('SELECT projectId FROM db_bugs WHERE id = ?').get(id) as { projectId: string } | undefined
    return row ? this.listBugs(row.projectId).find((item) => item.id === id) ?? null : null
  }

  deleteBug(id: string): void {
    this.db.prepare('DELETE FROM db_bugs WHERE id = ?').run(id)
  }

  /* ── 版本迭代：两层模型（容器 + 发布记录） ── */

  /** 发布记录行 → 模型：Build 号统一为字符串，时间列映射到 createdAt/updatedAt */
  private mapVersionBuild(row: Record<string, unknown>): VersionBuild {
    return {
      ...(row as unknown as VersionBuild),
      channelType: (row.channelType as string | null) ?? undefined,
      deviceTypes: parseDeviceTypes(row.deviceType),
      buildNumber: String(row.buildNumber),
      createdAt: (row.createTime as string) ?? (row.createdAt as string) ?? '',
      updatedAt: (row.updateTime as string) ?? (row.updatedAt as string) ?? '',
    }
  }

  listVersions(projectId: string): ReleaseVersionWithBuilds[] {
    const rows = this.db
      .prepare(`SELECT v.*,
          (SELECT COUNT(*) FROM db_requirements r WHERE r.versionId = v.id AND r.projectId = v.projectId) AS requirementCount,
          (SELECT COUNT(*) FROM db_bugs b WHERE b.versionId = v.id AND b.projectId = v.projectId) AS bugCount
        FROM db_versions v WHERE v.projectId = ? ORDER BY COALESCE(v.sortOrder, 0) ASC, v.createTime DESC`)
      .all(projectId) as Array<Record<string, unknown>>
    const buildRows = this.db
      .prepare('SELECT * FROM db_version_builds WHERE projectId = ? ORDER BY createTime DESC, rowid DESC')
      .all(projectId) as Array<Record<string, unknown>>
    // 列名 createTime/updateTime → 模型字段 createdAt/updatedAt（显式映射，不做盲转型）
    const builds: VersionBuild[] = buildRows.map((row) => this.mapVersionBuild(row))
    return rows.map((row) => ({
      ...(row as unknown as ReleaseVersionWithBuilds),
      channelType: (row.channelType as string | null) ?? undefined,
      deviceTypes: parseDeviceTypes(row.deviceType),
      sortOrder: typeof row.sortOrder === 'number' ? row.sortOrder : undefined,
      createdAt: (row.createTime as string) ?? (row.createdAt as string) ?? '',
      updatedAt: (row.updateTime as string) ?? (row.updatedAt as string) ?? '',
      builds: builds.filter((build) => build.versionId === row.id).map((build) => inheritBuildMetadata(build, {
        channelType: (row.channelType as string | null) ?? undefined,
        deviceTypes: parseDeviceTypes(row.deviceType),
      })),
    }))
  }

  getReleaseVersion(id: string): ReleaseVersion | null {
    const row = this.db.prepare('SELECT * FROM db_versions WHERE id = ?').get(id) as Record<string, unknown> | undefined
    if (!row) return null
    return {
      ...(row as unknown as ReleaseVersion),
      channelType: (row.channelType as string | null) ?? undefined,
      deviceTypes: parseDeviceTypes(row.deviceType),
      sortOrder: typeof row.sortOrder === 'number' ? row.sortOrder : undefined,
      createdAt: (row.createTime as string) ?? '',
      updatedAt: (row.updateTime as string) ?? '',
    }
  }

  private assertVersionUniqueness(projectId: string, version: string, excludeId?: string): void {
    const row = this.db
      .prepare('SELECT id FROM db_versions WHERE projectId = ? AND version = ? COLLATE NOCASE AND id <> ?')
      .get(projectId, version, excludeId ?? '') as { id: string } | undefined
    if (row) throw new Error(`该项目已有版本 v${version}，版本号需在项目内唯一`)
  }

  createVersionContainer(projectId: string, input: VersionContainerInput): ReleaseVersion {
    const version = normalizeVersionInput(input.version)
    this.assertVersionUniqueness(projectId, version)
    const now = new Date().toISOString()
    const id = randomUUID()
    /* 新版本默认排在最前：取当前最小序号 - 1，避免整表重排 */
    const minRow = this.db
      .prepare('SELECT MIN(sortOrder) AS min FROM db_versions WHERE projectId = ?')
      .get(projectId) as { min: number | null }
    const sortOrder = (minRow.min ?? 0) - 1
    this.db
      .prepare('INSERT INTO db_versions (id, projectId, version, status, plannedAt, releaseAt, notes, downloadUrl, channelType, deviceType, sortOrder, createTime, updateTime) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, projectId, version, 'planning', input.plannedAt ?? null, null, null, input.downloadUrl ?? null, input.channelType?.trim() || null, serializeDeviceTypes(resolveVersionDeviceTypes(input.deviceTypes, undefined, this.getProject(projectId))), sortOrder, now, now)
    return this.getReleaseVersion(id) as ReleaseVersion
  }

  /** 手动排序：按传入顺序重写这些容器的 sortOrder；未传入的容器保持相对顺序（可只排一部分） */
  reorderVersionContainers(projectId: string, orderedIds: string[]): void {
    const moving = [...new Set(orderedIds.filter((id) => typeof id === 'string' && id))]
    if (moving.length === 0) return
    const current = (this.db
      .prepare('SELECT id FROM db_versions WHERE projectId = ? ORDER BY COALESCE(sortOrder, 0) ASC, createTime DESC')
      .all(projectId) as Array<{ id: string }>).map((row) => row.id)
    const known = new Set(current)
    const unknown = moving.find((id) => !known.has(id))
    if (unknown) throw new Error('排序列表包含不属于该项目的版本')
    const movingSet = new Set(moving)
    const anchorIndex = current.findIndex((id) => movingSet.has(id))
    const rest = current.filter((id) => !movingSet.has(id))
    /* 插入点：原来排在第一个被移动版本之前的其余版本数量，保证只移动选中块 */
    const insertAt = current.slice(0, anchorIndex).filter((id) => !movingSet.has(id)).length
    const next = [...rest.slice(0, insertAt), ...moving, ...rest.slice(insertAt)]
    this.db.transaction(() => {
      /* 只写排序序号：不动 updateTime，避免「最近改动」被一次拖拽全部刷新 */
      const update = this.db.prepare('UPDATE db_versions SET sortOrder = ? WHERE id = ? AND projectId = ?')
      next.forEach((id, index) => update.run(index, id, projectId))
    }).immediate()
  }

  updateVersionContainer(id: string, input: Partial<VersionContainerInput> & { status?: ReleaseVersionStatus; releaseAt?: string; notes?: string; downloadUrl?: string }): ReleaseVersion | null {
    const current = this.getReleaseVersion(id)
    if (!current) return null
    const version = input.version !== undefined ? normalizeVersionInput(input.version) : current.version
    if (version !== current.version) this.assertVersionUniqueness(current.projectId, version, id)
    const now = new Date().toISOString()
    this.db
      .prepare(`UPDATE db_versions SET
        version = ?, status = ?, plannedAt = ?, releaseAt = ?, notes = ?, downloadUrl = ?, channelType = ?, deviceType = ?, updateTime = ? WHERE id = ?`)
      .run(
        version,
        input.status ?? current.status,
        input.plannedAt !== undefined ? input.plannedAt ?? null : current.plannedAt ?? null,
        input.releaseAt !== undefined ? input.releaseAt ?? null : current.releaseAt ?? null,
        input.notes !== undefined ? input.notes ?? null : current.notes ?? null,
        input.downloadUrl !== undefined ? input.downloadUrl ?? null : current.downloadUrl ?? null,
        input.channelType !== undefined ? input.channelType.trim() || null : current.channelType ?? null,
        serializeDeviceTypes(resolveVersionDeviceTypes(input.deviceTypes, current.deviceTypes, this.getProject(current.projectId))),
        now, id,
      )
    // 版本号变化时同步需求/BUG 的文本快照
    if (version !== current.version) {
      this.db.prepare('UPDATE db_requirements SET version = ? WHERE versionId = ?').run(version, id)
    this.db.prepare('UPDATE db_bugs SET version = ? WHERE versionId = ?').run(version, id)
    }
    return this.getReleaseVersion(id)
  }

  removeVersionContainer(id: string): void {
    this.withVersionTransaction(() => {
      for (const table of ['db_requirements', 'db_bugs']) {
        this.db.prepare(`UPDATE ${table} SET buildId = NULL, versionId = NULL, version = NULL WHERE versionId = ?`).run(id)
        this.db.prepare(`UPDATE ${table} SET buildId = NULL WHERE buildId IN (SELECT id FROM db_version_builds WHERE versionId = ?)`).run(id)
      }
      this.db.prepare('DELETE FROM db_version_builds WHERE versionId = ?').run(id)
      this.db.prepare('DELETE FROM db_versions WHERE id = ?').run(id)
    })
  }

  addVersionBuild(input: VersionBuildInput): VersionBuild {
    const container = this.getReleaseVersion(input.versionId)
    if (!container) throw new Error('版本不存在或已被删除')
    const now = new Date().toISOString()
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM db_version_builds WHERE versionId = ?')
      .get(container.id) as { cnt: number }
    const buildNumber = String(input.buildNumber ?? '').trim() || String((row.cnt ?? 0) + 1)
    const clash = this.db
      .prepare('SELECT id FROM db_version_builds WHERE versionId = ? AND buildNumber = ?')
      .get(container.id, buildNumber) as { id: string } | undefined
    if (clash) throw new Error(`该版本已有 Build ${buildNumber}，请改用其他序号`)
    const id = randomUUID()
    const status = input.status ?? (input.kind === 'production' ? 'released' : 'testing')
    this.db.prepare(
      `INSERT INTO db_version_builds
        (id, projectId, versionId, kind, buildNumber, downloadUrl, notes, status, releasedAt, channelType, deviceType, createTime, updateTime)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, container.projectId, container.id, input.kind, buildNumber,
      input.downloadUrl ?? null, input.notes ?? null, status, input.releasedAt ?? now,
      input.kind === 'internal' ? null : input.channelType?.trim() || null,
      input.kind === 'internal' ? null : serializeDeviceTypes(resolveVersionDeviceTypes(input.deviceTypes, undefined, this.getProject(container.projectId))),
      now, now,
    )
    // 状态自动推进：首条内测/公测 → testing；正式包 → released（releaseAt 取该包发布时间）
    if (input.kind === 'production') {
      this.db
        .prepare('UPDATE db_versions SET status = ?, releaseAt = COALESCE(releaseAt, ?), updateTime = ? WHERE id = ?')
        .run('released', input.releasedAt ?? now, now, container.id)
    } else if (container.status === 'planning' || container.status === 'developing') {
      this.db.prepare('UPDATE db_versions SET status = ?, updateTime = ? WHERE id = ?').run('testing', now, container.id)
    }
    const created = this.db.prepare('SELECT * FROM db_version_builds WHERE id = ?').get(id) as Record<string, unknown> | undefined
    if (!created) throw new Error('发布记录写入失败')
    return inheritBuildMetadata(this.mapVersionBuild(created), container)
  }

  updateVersionBuild(id: string, input: Partial<VersionBuildInput & { buildNumber: string }>): VersionBuild | null {
    const current = this.db.prepare('SELECT * FROM db_version_builds WHERE id = ?').get(id) as Record<string, unknown> | undefined
    if (!current) return null
    const kind = input.kind ?? current.kind
    /* 归属正式版：测试包可换到另一个版本容器（正式包即版本本身，不允许挪动） */
    const targetVersionId = input.versionId ? String(input.versionId) : String(current.versionId)
    const moving = targetVersionId !== String(current.versionId)
    let target: ReleaseVersion | null = null
    if (moving) {
      if (current.kind === 'production') throw new Error('正式包代表该版本已发布，不能换到其他版本')
      target = this.getReleaseVersion(targetVersionId)
      if (!target) throw new Error('目标版本不存在或已被删除')
      if (target.projectId !== current.projectId) throw new Error('不能跨项目移动发布记录')
    }
    const nextBuildNumber = input.buildNumber === undefined ? undefined : String(input.buildNumber).trim()
    const effectiveBuildNumber = nextBuildNumber !== undefined ? nextBuildNumber : String(current.buildNumber)
    if (nextBuildNumber !== undefined && nextBuildNumber !== String(current.buildNumber) && !nextBuildNumber) throw new Error('Build 号不能为空')
    if (effectiveBuildNumber !== String(current.buildNumber) || moving) {
      const clash = this.db
        .prepare('SELECT id FROM db_version_builds WHERE versionId = ? AND buildNumber = ? AND id <> ?')
        .get(targetVersionId, effectiveBuildNumber, id) as { id: string } | undefined
      if (clash) throw new Error(`${moving && target ? `目标版本 v${target.version}` : '该版本'}已有 Build ${effectiveBuildNumber}，请改用其他序号`)
    }
    const now = new Date().toISOString()
    this.db
      .prepare('UPDATE db_version_builds SET versionId = ?, kind = ?, buildNumber = ?, releasedAt = ?, downloadUrl = ?, channelType = ?, deviceType = ?, notes = ?, status = ?, updateTime = ? WHERE id = ?')
      .run(
        targetVersionId,
        kind,
        effectiveBuildNumber,
        input.releasedAt !== undefined ? input.releasedAt ?? current.releasedAt : current.releasedAt,
        input.downloadUrl !== undefined ? input.downloadUrl ?? null : current.downloadUrl ?? null,
        kind !== 'internal' && input.channelType !== undefined ? input.channelType.trim() || null : current.channelType ?? null,
        kind === 'internal' ? current.deviceType ?? null : serializeDeviceTypes(resolveVersionDeviceTypes(input.deviceTypes, parseDeviceTypes(current.deviceType), this.getProject(current.projectId as string))),
        input.notes !== undefined ? input.notes ?? null : current.notes ?? null,
        input.status !== undefined ? input.status ?? null : current.status ?? null,
        now, id,
      )
    /* 测试包换版本时，挂在它上面的需求/BUG 一起跟过去，避免出现「包在 A、条目在 B」 */
    if (moving && target) {
      this.db.prepare('UPDATE db_requirements SET versionId = ?, version = ?, updateTime = ? WHERE buildId = ?').run(target.id, target.version, now, id)
      this.db.prepare('UPDATE db_bugs SET versionId = ?, version = ?, updateTime = ? WHERE buildId = ?').run(target.id, target.version, now, id)
    }
    const updated = this.mapVersionBuild(this.db.prepare('SELECT * FROM db_version_builds WHERE id = ?').get(id) as Record<string, unknown>)
    return inheritBuildMetadata(updated, updated.kind === 'internal' ? this.getReleaseVersion(updated.versionId) : null)
  }

  removeVersionBuild(id: string): void {
    this.withVersionTransaction(() => {
      this.db.prepare('UPDATE db_requirements SET buildId = NULL WHERE buildId = ?').run(id)
      this.db.prepare('UPDATE db_bugs SET buildId = NULL WHERE buildId = ?').run(id)
      this.db.prepare('DELETE FROM db_version_builds WHERE id = ?').run(id)
    })
  }

  private withVersionTransaction(action: () => void): void {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      action()
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private updateVersionScope(
    payload: { requirementIds: string[]; bugIds: string[] },
    target: ReleaseVersion | null,
    buildId: string | null,
    preserveBuildInTarget: boolean,
  ): void {
    let projectId = target?.projectId
    const now = new Date().toISOString()
    const groups = [
      { table: 'db_requirements', ids: payload.requirementIds, label: '需求' },
      { table: 'db_bugs', ids: payload.bugIds, label: 'BUG' },
    ]
    for (const { table, ids, label } of groups) {
      if (ids.length === 0) continue
      const lookup = this.db.prepare(`SELECT projectId FROM ${table} WHERE id = ?`)
      const update = this.db.prepare(`UPDATE ${table} SET buildId = CASE
          WHEN ? AND buildId IN (SELECT id FROM db_version_builds WHERE versionId = ? AND projectId = ?) THEN buildId
          ELSE ? END, versionId = ?, version = ?, updateTime = ? WHERE id = ? AND projectId = ?`)
      for (const id of ids) {
        const row = lookup.get(id) as { projectId: string } | undefined
        if (!row) throw new Error(`${label}不存在或已被删除`)
        projectId ??= row.projectId
        if (row.projectId !== projectId) throw new Error('不能跨项目修改版本范围')
        update.run(Number(preserveBuildInTarget), target?.id ?? null, projectId, buildId, target?.id ?? null, target?.version ?? null, now, id, projectId)
      }
    }
  }

  /** 结转任务；仅在原发布记录仍属于目标版本时保留其关联。 */
  transferVersionItems(payload: { requirementIds: string[]; bugIds: string[]; targetVersionId: string | null }): void {
    this.withVersionTransaction(() => {
      const target = payload.targetVersionId ? this.getReleaseVersion(payload.targetVersionId) : null
      if (payload.targetVersionId && !target) throw new Error('目标版本不存在或已被删除')
      this.updateVersionScope(payload, target, null, true)
    })
  }

  /** 关联发布记录及其版本，或同时清除两者。 */
  linkBuildItems(payload: { buildId: string | null; requirementIds: string[]; bugIds: string[] }): void {
    this.withVersionTransaction(() => {
      const build = payload.buildId ? this.db.prepare('SELECT projectId, versionId FROM db_version_builds WHERE id = ?').get(payload.buildId) as Pick<VersionBuild, 'projectId' | 'versionId'> | undefined : undefined
      const target = build ? this.getReleaseVersion(build.versionId) : null
      if (payload.buildId && (!build || !target || target.projectId !== build.projectId)) throw new Error('发布记录不存在或已被删除')
      this.updateVersionScope(payload, target, payload.buildId, false)
    })
  }

  /** 按容器关联项生成三段式 changelog：需求分类含优化/技术债 → 优化，其余 → 新增；BUG → 修复 */
  generateVersionChangelog(versionId: string): { added: string[]; improved: string[]; fixed: string[] } {
    const container = this.getReleaseVersion(versionId)
    if (!container) throw new Error('版本不存在或已被删除')
    const reqs = this.db
      .prepare('SELECT title, category FROM db_requirements WHERE versionId = ? AND projectId = ? ORDER BY updateTime DESC')
      .all(versionId, container.projectId) as Array<{ title: string; category: string | null }>
    const bugs = this.db
      .prepare('SELECT title FROM db_bugs WHERE versionId = ? AND projectId = ? ORDER BY updateTime DESC')
      .all(versionId, container.projectId) as Array<{ title: string }>
    const added: string[] = []
    const improved: string[] = []
    for (const item of reqs) {
      const category = item.category ?? ''
      ;(/优化|技术债|性能/.test(category) ? improved : added).push(item.title)
    }
    return { added, improved, fixed: bugs.map((item) => item.title) }
  }

  resetAll(): void {
    this.db.exec('DELETE FROM db_requirements; DELETE FROM db_bugs; DELETE FROM db_inspirations; DELETE FROM db_version_builds; DELETE FROM db_versions; DELETE FROM db_projects; DELETE FROM db_project_categories; DELETE FROM db_vault_permissions;')
  }
}

class MemoryStorage implements Storage {
  readonly kind = 'memory' as const
  private readonly categories: string[] = []
  private readonly projects: Project[] = []
  private readonly vaultPermissions: VaultPermission[] = []

  listProjectCategories(): string[] { return [...this.categories] }

  insertCategory(name: string): void {
    if (!this.categories.includes(name)) this.categories.push(name)
  }

  replaceCategory(oldName: string, newName: string): void {
    const index = this.categories.indexOf(oldName)
    if (newName) this.categories[index] = newName
    else this.categories.splice(index, 1)
    const now = new Date().toISOString()
    for (const project of this.projects) {
      if (project.category === oldName) {
        project.category = newName
        project.updatedAt = now
      }
    }
  }

  private readonly reqs: Requirement[] = []
  private readonly bugs: Bug[] = []
  private readonly insps: Inspiration[] = []
  private readonly vers: ReleaseVersion[] = []
  private readonly builds: VersionBuild[] = []

  /** 版本容器版本号文本（快照用） */
  private containerVersionText(versionId: string | null | undefined): string | null {
    if (!versionId) return null
    return this.vers.find((item) => item.id === versionId)?.version ?? null
  }

  listProjects(): Project[] {
    return [...this.projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  createProject(input: ProjectInput, options?: CreateProjectOptions): Project {
    const clash = this.findProjectByDirectory(input.directory ?? '')
    if (clash) throw new Error(`该文件夹已被项目「${clash.name}」使用`)
    const now = new Date().toISOString()
    const project: Project = {
      id: randomUUID(),
      name: input.name ?? '',
      description: input.description ?? '',
      category: input.category?.trim() ?? '',
      icon: input.icon,
      directory: input.directory,
      types: input.types,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    }
    this.projects.push(project)
    if (options?.seedSampleData !== false) {
      this.reqs.push({ id: randomUUID(), projectId: project.id, title: '接入 Obsidian 知识库', source: '用户访谈', description: '示例需求：绑定 Vault 目录并索引文档。', priority: 'P1' as Requirement['priority'], status: 'planned' as Requirement['status'], versionId: undefined, createdAt: now, updatedAt: now })
      this.bugs.push({ id: randomUUID(), projectId: project.id, title: '示例 BUG：列表偶发不刷新', source: '自测', description: '内存存储示例数据。', severity: 'major' as Bug['severity'], status: 'open' as Bug['status'], versionId: undefined, createdAt: now, updatedAt: now })
      const v1Id = randomUUID()
      const weekAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString()
      this.vers.push({ id: v1Id, projectId: project.id, version: '0.1.0', status: 'released', releaseAt: weekAgo, notes: '示例版本。', createdAt: weekAgo, updatedAt: weekAgo })
      this.builds.push({ id: randomUUID(), projectId: project.id, versionId: v1Id, kind: 'internal', buildNumber: '1', releasedAt: weekAgo, createdAt: weekAgo, updatedAt: weekAgo })
      if (this.insps.length === 0) {
        this.insps.push({
          id: randomUUID(), projectId: '',
          content: '随手记下产品与功能的点子，评估后关联项目转成需求，避免好想法丢失。',
          source: '随手记', status: 'storage', tags: ['想法管理'],
          createdAt: now, updatedAt: now,
        })
      }
      this.vers.push({ id: randomUUID(), projectId: project.id, version: '0.2.0', status: 'planning', notes: '计划版本。', createdAt: now, updatedAt: now })
    }
    return project
  }

  updateProject(id: string, input: ProjectInput): Project | null {
    const p = this.projects.find((x) => x.id === id)
    if (!p) return null
    if (input.directory) {
      const clash = this.findProjectByDirectory(input.directory, id)
    if (clash) throw new Error(`该文件夹已被项目「${clash.name}」使用`)
    }
    if (input.name !== undefined) p.name = input.name
    if (input.description !== undefined) p.description = input.description
    if (input.category != null) p.category = input.category.trim()
    if (input.icon !== undefined) p.icon = input.icon
    if (input.directory !== undefined) p.directory = input.directory
    if (input.types !== undefined) p.types = input.types
    p.updatedAt = new Date().toISOString()
    return p
  }

  updateProjectPath(id: string, directory: string, vaultRoot: string | null): Project | null {
    const p = this.projects.find((x) => x.id === id)
    if (!p) return null
    const clash = this.findProjectByDirectory(directory, id)
    if (clash) throw new Error(`该文件夹已被项目「${clash.name}」使用`)
    p.directory = directory
    p.vaultRoot = vaultRoot ?? undefined
    p.updatedAt = new Date().toISOString()
    return p
  }

  findProjectByDirectory(directory: string, excludeId?: string): Project | null {
    if (!directory) return null
    return this.projects.find((p) => p.directory === directory && p.id !== excludeId) ?? null
  }

  getProject(id: string): Project | null {
    return this.projects.find((p) => p.id === id) ?? null
  }

  setVaultRoot(projectId: string, rootPath: string | null): void {
    const target = this.projects.find((p) => p.id === projectId)
    if (!target) return
    target.vaultRoot = rootPath ?? undefined
    target.updatedAt = new Date().toISOString()
  }

  listVaultPermissions(projectId: string): VaultPermission[] {
    return this.vaultPermissions.filter((row) => row.projectId === projectId).map((row) => ({ ...row }))
  }

  upsertVaultPermission(permission: VaultPermission): VaultPermission {
    const index = this.vaultPermissions.findIndex(
      (row) => row.projectId === permission.projectId && row.path === permission.path,
    )
    const next = { ...permission }
    if (index >= 0) this.vaultPermissions[index] = next
    else this.vaultPermissions.push(next)
    return { ...next }
  }

  deleteVaultPermission(projectId: string, path: string): void {
    const index = this.vaultPermissions.findIndex((row) => row.projectId === projectId && row.path === path)
    if (index >= 0) this.vaultPermissions.splice(index, 1)
  }

  deleteVaultPermissionsForProject(projectId: string): void {
    for (let i = this.vaultPermissions.length - 1; i >= 0; i -= 1) {
      if (this.vaultPermissions[i].projectId === projectId) this.vaultPermissions.splice(i, 1)
    }
  }

  deleteProject(id: string): void {
    // 灵感是全局资产：项目删除后退回未关联状态
    for (const row of this.insps) if (row.projectId === id) row.projectId = ''
    const drop = <T extends { projectId?: string }>(arr: T[]) => {
      for (let i = arr.length - 1; i >= 0; i--) if (arr[i].projectId === id) arr.splice(i, 1)
    }
    drop(this.reqs); drop(this.bugs); drop(this.builds); drop(this.vers)
    drop(this.vaultPermissions)
    const i = this.projects.findIndex((x) => x.id === id)
    if (i >= 0) this.projects.splice(i, 1)
  }

  mutateAttachments(kind: AttachmentOwnerKind, projectId: string, id: string, mutate: AttachmentMutation): TaskAttachment[] | null {
    if (projectId && !this.getProject(projectId)) return null
    const rows = kind === 'inspiration' ? this.insps : kind === 'requirement' ? this.reqs : this.bugs
    const row = rows.find((item) => item.projectId === projectId && item.id === id)
    if (!row) return null
    const next = mutate(row.attachments ?? [])
    row.attachments = next
    row.updatedAt = new Date().toISOString()
    return next
  }

  listRequirements(projectId: string): Requirement[] {
    return this.reqs.filter((r) => r.projectId === projectId)
  }

  withTaskWrite<T>(callback: () => T): T {
    return callback()
  }

  createRequirement(projectId: string, input: RequirementInput): Requirement {
    const now = new Date().toISOString()
    const row: Requirement = {
      id: randomUUID(),
      projectId,
      title: input.title,
      source: input.source,
      contact: input.contact,
      description: input.description,
      priority: (input.priority ?? 'P2') as Requirement['priority'],
      status: (input.status ?? 'backlog') as Requirement['status'],
      category: input.category,
      tags: input.tags,
      versionId: input.versionId,
      buildId: input.buildId ?? undefined,
      version: this.containerVersionText(input.versionId) ?? undefined,
      projectTypes: input.projectTypes,
      acceptance: input.acceptance,
      attachments: input.attachments,
      createdAt: now,
      updatedAt: now,
    }
    this.reqs.push(row)
    return row
  }

  updateRequirement(id: string, input: RequirementInput): Requirement | null {
    const index = this.reqs.findIndex((item) => item.id === id)
    if (index < 0) return null
    const next: Requirement = {
      ...this.reqs[index],
      title: input.title,
      source: input.source,
      contact: input.contact,
      description: input.description,
      priority: (input.priority ?? this.reqs[index].priority) as Requirement['priority'],
      status: (input.status ?? this.reqs[index].status) as Requirement['status'],
      category: input.category,
      tags: input.tags,
      versionId: input.versionId,
      buildId: input.buildId !== undefined ? input.buildId ?? undefined :
        (input.versionId === this.reqs[index].versionId ? this.reqs[index].buildId : undefined),
      version: this.containerVersionText(input.versionId) ?? undefined,
      projectTypes: input.projectTypes,
      acceptance: input.acceptance,
      attachments: input.attachments,
      updatedAt: new Date().toISOString(),
    }
    this.reqs[index] = next
    return next
  }

  deleteRequirement(id: string): void {
    const index = this.reqs.findIndex((item) => item.id === id)
    if (index < 0) return
    this.reqs.splice(index, 1)
    const now = new Date().toISOString()
    for (let index = 0; index < this.insps.length; index += 1) {
      const inspiration = this.insps[index]
      if (inspiration.requirementId === id) this.insps[index] = { ...inspiration, requirementId: undefined, updatedAt: now }
    }
  }

  listBugs(projectId: string): Bug[] {
    return this.bugs.filter((b) => b.projectId === projectId)
  }

  createBug(projectId: string, input: BugInput): Bug {
    const now = new Date().toISOString()
    const row: Bug = {
      id: randomUUID(),
      projectId,
      title: input.title,
      source: input.source,
      contact: input.contact,
      description: input.description,
      severity: (input.severity ?? 'major') as Bug['severity'],
      status: (input.status ?? 'open') as Bug['status'],
      category: input.category,
      tags: input.tags,
      versionId: input.versionId,
      buildId: input.buildId ?? undefined,
      version: this.containerVersionText(input.versionId) ?? undefined,
      fixVersion: input.fixVersion,
      reproRate: input.reproRate,
      environment: input.environment,
      reproSteps: input.reproSteps,
      expected: input.expected,
      actual: input.actual,
      closeReason: input.closeReason,
      projectTypes: input.projectTypes,
      attachments: input.attachments,
      createdAt: now,
      updatedAt: now,
    }
    this.bugs.push(row)
    return row
  }

  updateBug(id: string, input: BugInput): Bug | null {
    const index = this.bugs.findIndex((item) => item.id === id)
    if (index < 0) return null
    const next: Bug = {
      ...this.bugs[index],
      title: input.title,
      source: input.source,
      contact: input.contact,
      description: input.description,
      severity: (input.severity ?? this.bugs[index].severity) as Bug['severity'],
      status: (input.status ?? this.bugs[index].status) as Bug['status'],
      category: input.category,
      tags: input.tags,
      versionId: input.versionId,
      buildId: input.buildId !== undefined ? input.buildId ?? undefined :
        (input.versionId === this.bugs[index].versionId ? this.bugs[index].buildId : undefined),
      version: this.containerVersionText(input.versionId) ?? undefined,
      fixVersion: input.fixVersion,
      reproRate: input.reproRate,
      environment: input.environment,
      reproSteps: input.reproSteps,
      expected: input.expected,
      actual: input.actual,
      closeReason: input.closeReason,
      projectTypes: input.projectTypes,
      attachments: input.attachments,
      updatedAt: new Date().toISOString(),
    }
    this.bugs[index] = next
    return next
  }

  deleteBug(id: string): void {
    const index = this.bugs.findIndex((item) => item.id === id)
    if (index >= 0) this.bugs.splice(index, 1)
  }

  listInspirations(projectId?: string, paging?: { limit?: number; offset?: number }): Inspiration[] {
    const all = projectId
      ? this.insps.filter((item) => item.projectId === projectId)
      : [...this.insps].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const offset = paging?.offset ?? 0
    const limit = paging?.limit ?? -1
    return limit >= 0 ? all.slice(offset, offset + limit) : all.slice(offset)
  }

  createInspiration(input: InspirationInput): Inspiration {
    const now = input.occurredAt ?? new Date().toISOString()
    const row: Inspiration = {
      id: randomUUID(),
      projectId: input.projectId ?? '',
      content: input.content,
      source: input.source,
      status: (input.status ?? 'storage') as Inspiration['status'],
      tags: input.tags,
      requirementId: input.requirementId,
      createdAt: now,
      updatedAt: now,
    }
    this.insps.push(row)
    return row
  }

  updateInspiration(id: string, input: InspirationInput): Inspiration | null {
    const index = this.insps.findIndex((item) => item.id === id)
    if (index < 0) return null
    const next: Inspiration = {
      ...this.insps[index],
      content: input.content,
      source: input.source,
      status: (input.status ?? this.insps[index].status) as Inspiration['status'],
      tags: input.tags,
      projectId: input.projectId ?? '',
      requirementId: input.requirementId,
      updatedAt: new Date().toISOString(),
    }
    this.insps[index] = next
    return next
  }

  deleteInspiration(id: string): void {
    const index = this.insps.findIndex((item) => item.id === id)
    if (index >= 0) this.insps.splice(index, 1)
  }

  listVersions(projectId: string): ReleaseVersionWithBuilds[] {
    return this.vers
      .filter((v) => v.projectId === projectId)
      .sort((a, b) => {
        const left = a.sortOrder ?? Number.MAX_SAFE_INTEGER
        const right = b.sortOrder ?? Number.MAX_SAFE_INTEGER
        if (left !== right) return left - right
        return b.createdAt.localeCompare(a.createdAt)
      })
      .map((container) => ({
        ...container,
        builds: this.builds
          .filter((build) => build.versionId === container.id)
          .sort((a, b) => b.buildNumber.localeCompare(a.buildNumber))
          .map((build) => inheritBuildMetadata(build, container)),
        requirementCount: this.reqs.filter((r) => r.versionId === container.id && r.projectId === projectId).length,
        bugCount: this.bugs.filter((b) => b.versionId === container.id && b.projectId === projectId).length,
      }))
  }

  getReleaseVersion(id: string): ReleaseVersion | null {
    return this.vers.find((v) => v.id === id) ?? null
  }

  createVersionContainer(projectId: string, input: VersionContainerInput): ReleaseVersion {
    const version = normalizeVersionInput(input.version)
    if (this.vers.some((v) => v.projectId === projectId && v.version.toLowerCase() === version.toLowerCase())) {
      throw new Error(`该项目已有版本 v${version}，版本号需在项目内唯一`)
    }
    const now = new Date().toISOString()
    const siblings = this.vers.filter((v) => v.projectId === projectId)
    const minOrder = siblings.length ? siblings.reduce((min, v) => Math.min(min, v.sortOrder ?? 0), Number.MAX_SAFE_INTEGER) : 0
    const container: ReleaseVersion = { id: randomUUID(), projectId, version, status: 'planning', plannedAt: input.plannedAt, downloadUrl: input.downloadUrl, channelType: input.channelType?.trim() || undefined,
      deviceTypes: resolveVersionDeviceTypes(input.deviceTypes, undefined, this.getProject(projectId)), sortOrder: minOrder - 1, createdAt: now, updatedAt: now }
    this.vers.push(container)
    return container
  }

  reorderVersionContainers(projectId: string, orderedIds: string[]): void {
    const moving = [...new Set(orderedIds.filter((id) => typeof id === 'string' && id))]
    if (moving.length === 0) return
    const current = this.listVersions(projectId).map((row) => row.id)
    const known = new Set(current)
    const unknown = moving.find((id) => !known.has(id))
    if (unknown) throw new Error('排序列表包含不属于该项目的版本')
    const movingSet = new Set(moving)
    const anchorIndex = current.findIndex((id) => movingSet.has(id))
    const rest = current.filter((id) => !movingSet.has(id))
    const insertAt = current.slice(0, anchorIndex).filter((id) => !movingSet.has(id)).length
    const next = [...rest.slice(0, insertAt), ...moving, ...rest.slice(insertAt)]
    next.forEach((id, index) => {
      const row = this.vers.find((v) => v.id === id)
      if (row) row.sortOrder = index
    })
  }

  updateVersionContainer(id: string, input: Partial<VersionContainerInput> & { status?: ReleaseVersionStatus; releaseAt?: string; notes?: string; downloadUrl?: string }): ReleaseVersion | null {
    const index = this.vers.findIndex((v) => v.id === id)
    if (index < 0) return null
    const current = this.vers[index]
    const version = input.version !== undefined ? normalizeVersionInput(input.version) : current.version
    if (version !== current.version && this.vers.some((v) => v.projectId === current.projectId && v.id !== id && v.version.toLowerCase() === version.toLowerCase())) {
      throw new Error(`该项目已有版本 v${version}，版本号需在项目内唯一`)
    }
    const next: ReleaseVersion = {
      ...current,
      version,
      status: input.status ?? current.status,
      plannedAt: input.plannedAt !== undefined ? input.plannedAt : current.plannedAt,
      releaseAt: input.releaseAt !== undefined ? input.releaseAt : current.releaseAt,
      notes: input.notes !== undefined ? input.notes : current.notes,
      downloadUrl: input.downloadUrl !== undefined ? input.downloadUrl : current.downloadUrl,
      channelType: input.channelType !== undefined ? input.channelType.trim() || undefined : current.channelType,
      deviceTypes: resolveVersionDeviceTypes(input.deviceTypes, current.deviceTypes, this.getProject(current.projectId)),
      updatedAt: new Date().toISOString(),
    }
    this.vers[index] = next
    if (version !== current.version) {
      const sync = <T extends { versionId?: string; version?: string }>(rows: T[]) => {
        for (const row of rows) if (row.versionId === id) row.version = version
      }
      sync(this.reqs); sync(this.bugs)
    }
    return next
  }

  removeVersionContainer(id: string): void {
    const index = this.vers.findIndex((v) => v.id === id)
    if (index < 0) return
    const buildIds = new Set(this.builds.filter((build) => build.versionId === id).map((build) => build.id))
    for (const row of [...this.reqs, ...this.bugs]) {
      if (row.versionId === id) {
        row.versionId = undefined
        row.version = undefined
        row.buildId = undefined
      } else if (row.buildId && buildIds.has(row.buildId)) {
        row.buildId = undefined
      }
    }
    for (let i = this.builds.length - 1; i >= 0; i--) {
      if (buildIds.has(this.builds[i].id)) this.builds.splice(i, 1)
    }
    this.vers.splice(index, 1)
  }

  addVersionBuild(input: VersionBuildInput): VersionBuild {
    const container = this.getReleaseVersion(input.versionId)
    if (!container) throw new Error('版本不存在或已被删除')
    const now = new Date().toISOString()
    const buildNumber = input.buildNumber?.trim() || String(this.builds.filter((build) => build.versionId === container.id).length + 1)
    if (this.builds.some((build) => build.versionId === container.id && build.buildNumber === buildNumber)) {
      throw new Error(`该版本已有 Build ${buildNumber}，请改用其他序号`)
    }
    const build: VersionBuild = {
      id: randomUUID(), projectId: container.projectId, versionId: container.id,
      kind: input.kind, buildNumber, downloadUrl: input.downloadUrl, notes: input.notes,
      channelType: input.kind === 'internal' ? undefined : input.channelType?.trim() || undefined,
      deviceTypes: input.kind === 'internal' ? undefined : resolveVersionDeviceTypes(input.deviceTypes, undefined, this.getProject(container.projectId)),
      status: input.status ?? (input.kind === 'production' ? 'released' : 'testing'),
      releasedAt: input.releasedAt ?? now,
      createdAt: now, updatedAt: now,
    }
    this.builds.push(build)
    if (input.kind === 'production') {
      container.status = 'released'
      container.releaseAt = container.releaseAt ?? build.releasedAt
    } else if (container.status === 'planning' || container.status === 'developing') {
      container.status = 'testing'
    }
    container.updatedAt = now
    return inheritBuildMetadata(build, container)
  }

  updateVersionBuild(id: string, input: Partial<VersionBuildInput & { buildNumber: string }>): VersionBuild | null {
    const index = this.builds.findIndex((build) => build.id === id)
    if (index < 0) return null
    const current = this.builds[index]
    const kind = input.kind !== undefined ? input.kind : current.kind
    const moveTarget = input.versionId ? String(input.versionId) : current.versionId
    const moving = moveTarget !== current.versionId
    let target: ReleaseVersion | null = null
    if (moving) {
      if (current.kind === 'production') throw new Error('正式包代表该版本已发布，不能换到其他版本')
      target = this.getReleaseVersion(moveTarget)
      if (!target) throw new Error('目标版本不存在或已被删除')
      if (target.projectId !== current.projectId) throw new Error('不能跨项目移动发布记录')
    }
    const buildNumber = input.buildNumber !== undefined ? input.buildNumber : current.buildNumber
    const releasedAt = input.releasedAt !== undefined ? input.releasedAt ?? current.releasedAt : current.releasedAt
    if (!buildNumber.trim()) throw new Error('Build 号不能为空')
    if ((buildNumber !== current.buildNumber || moving)
      && this.builds.some((build) => build.versionId === moveTarget && build.id !== id && build.buildNumber === buildNumber)) {
      throw new Error(`${moving && target ? `目标版本 v${target.version}` : '该版本'}已有 Build ${buildNumber}，请改用其他序号`)
    }
    const now = new Date().toISOString()
    this.builds[index] = {
      ...current,
      versionId: moveTarget,
      kind, buildNumber, releasedAt,
      downloadUrl: input.downloadUrl !== undefined ? input.downloadUrl : current.downloadUrl,
      channelType: kind !== 'internal' && input.channelType !== undefined ? input.channelType.trim() || undefined : current.channelType,
      deviceTypes: kind === 'internal' ? current.deviceTypes : resolveVersionDeviceTypes(input.deviceTypes, current.deviceTypes, this.getProject(current.projectId)),
      notes: input.notes !== undefined ? input.notes : current.notes,
      status: input.status !== undefined ? input.status : current.status,
      updatedAt: now,
    }
    if (moving && target) {
      for (const row of [...this.reqs, ...this.bugs]) {
        if (row.buildId !== id) continue
        row.versionId = target.id
        row.version = target.version
        row.updatedAt = now
      }
    }
    return inheritBuildMetadata(this.builds[index], this.getReleaseVersion(moveTarget))
  }

  removeVersionBuild(id: string): void {
    for (const row of [...this.reqs, ...this.bugs]) {
      if (row.buildId === id) row.buildId = undefined
    }
    const index = this.builds.findIndex((item) => item.id === id)
    if (index >= 0) this.builds.splice(index, 1)
  }

  private updateVersionScope(
    payload: { requirementIds: string[]; bugIds: string[] },
    target: ReleaseVersion | null,
    buildId: string | undefined,
    preserveBuildInTarget: boolean,
  ): void {
    const lookup = (rows: Array<Requirement | Bug>, ids: string[], label: string) => ids.map((id) => {
      const row = rows.find((entry) => entry.id === id)
      if (!row) throw new Error(`${label}不存在或已被删除`)
      return row
    })
    const rows = [
      ...lookup(this.reqs, payload.requirementIds, '需求'),
      ...lookup(this.bugs, payload.bugIds, 'BUG'),
    ]
    const projectId = target?.projectId ?? rows[0]?.projectId
    if (rows.some((row) => row.projectId !== projectId)) throw new Error('不能跨项目修改版本范围')
    const retainedBuilds = preserveBuildInTarget && target
      ? new Set(this.builds.filter((build) => build.versionId === target.id && build.projectId === projectId).map((build) => build.id))
      : new Set<string>()
    const now = new Date().toISOString()
    for (const row of rows) {
      if (!row.buildId || !retainedBuilds.has(row.buildId)) row.buildId = buildId
      row.versionId = target?.id
      row.version = target?.version
      row.updatedAt = now
    }
  }

  transferVersionItems(payload: { requirementIds: string[]; bugIds: string[]; targetVersionId: string | null }): void {
    const target = payload.targetVersionId ? this.getReleaseVersion(payload.targetVersionId) : null
    if (payload.targetVersionId && !target) throw new Error('目标版本不存在或已被删除')
    this.updateVersionScope(payload, target, undefined, true)
  }

  linkBuildItems(payload: { buildId: string | null; requirementIds: string[]; bugIds: string[] }): void {
    const build = payload.buildId ? this.builds.find((item) => item.id === payload.buildId) : undefined
    const target = build ? this.getReleaseVersion(build.versionId) : null
    if (payload.buildId && (!build || !target || target.projectId !== build.projectId)) throw new Error('发布记录不存在或已被删除')
    this.updateVersionScope(payload, target, build?.id, false)
  }
  generateVersionChangelog(versionId: string): { added: string[]; improved: string[]; fixed: string[] } {
    const container = this.getReleaseVersion(versionId)
    if (!container) throw new Error('版本不存在或已被删除')
    const reqs = this.reqs.filter((row) => row.versionId === versionId && row.projectId === container.projectId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const bugs = this.bugs.filter((row) => row.versionId === versionId && row.projectId === container.projectId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const added: string[] = []
    const improved: string[] = []
    for (const item of reqs) {
      ;(/优化|技术债|性能/.test(item.category ?? '') ? improved : added).push(item.title)
    }
    return { added, improved, fixed: bugs.map((item) => item.title) }
  }

  resetAll(): void {
    this.categories.length = 0
    this.projects.length = 0
    this.reqs.length = 0
    this.bugs.length = 0
    this.insps.length = 0
    this.vers.length = 0
    this.builds.length = 0
    this.vaultPermissions.length = 0
  }
}

export class ProjectDatabase {
  private readonly storage: Storage

  constructor(databasePath: string) {
    const DatabaseCtor = loadSqlite()
    let storage: Storage | null = null
    if (DatabaseCtor) {
      try {
        storage = new SqliteStorage(DatabaseCtor, databasePath)
      } catch (error) {
        console.warn('[db] SQLite 初始化失败，回退内存存储:', (error as Error).message)
      }
    }
    this.storage = storage ?? new MemoryStorage()
    console.log(`[db] 存储模式: ${this.storage.kind}`)
  }

  get kind(): 'sqlite' | 'memory' { return this.storage.kind }

  listProjects(): Project[] { return this.storage.listProjects() }
  listProjectCategories(): string[] { return this.storage.listProjectCategories() }

  createProjectCategory(value: string): string[] {
    const name = categoryName(value)
    return this.storage.withTaskWrite(() => {
      if (this.listProjectCategories().includes(name)) throw new Error('分类名称已存在')
      this.storage.insertCategory(name)
      return this.listProjectCategories()
    })
  }

  private changeCategory(oldName: string, newName: string): string[] {
    return this.storage.withTaskWrite(() => {
      const names = this.listProjectCategories()
      if (!names.includes(oldName)) throw new Error('分类不存在')
      if (newName !== oldName && names.includes(newName)) throw new Error('分类名称已存在')
      if (oldName !== newName) this.storage.replaceCategory(oldName, newName)
      return this.listProjectCategories()
    })
  }

  renameProjectCategory(oldName: string, newName: string): string[] {
    return this.changeCategory(categoryName(oldName), categoryName(newName))
  }

  removeProjectCategory(name: string): string[] {
    return this.changeCategory(categoryName(name), '')
  }

  createProject(input: ProjectInput, options?: CreateProjectOptions): Project {
    const category = categoryName(input.category ?? '', true)
    return this.storage.withTaskWrite(() => {
      const project = this.storage.createProject({ ...input, category }, options)
      if (category) this.storage.insertCategory(category)
      return project
    })
  }
  mutateAttachments(kind: AttachmentOwnerKind, projectId: string, id: string, mutate: AttachmentMutation): TaskAttachment[] | null {
    return this.storage.mutateAttachments(kind, projectId, id, mutate)
  }
  listRequirements(projectId: string): Requirement[] { return this.storage.listRequirements(projectId) }
  withTaskWrite<T>(callback: () => T): T { return this.storage.withTaskWrite(callback) }
  createRequirement(projectId: string, input: RequirementInput): Requirement { return this.storage.createRequirement(projectId, input) }
  updateRequirement(id: string, input: RequirementInput): Requirement | null { return this.storage.updateRequirement(id, input) }
  deleteRequirement(id: string): void { this.storage.deleteRequirement(id) }
  listBugs(projectId: string): Bug[] { return this.storage.listBugs(projectId) }
  createBug(projectId: string, input: BugInput): Bug { return this.storage.createBug(projectId, input) }
  updateBug(id: string, input: BugInput): Bug | null { return this.storage.updateBug(id, input) }
  deleteBug(id: string): void { this.storage.deleteBug(id) }
  listInspirations(projectId?: string, paging?: { limit?: number; offset?: number }): Inspiration[] { return this.storage.listInspirations(projectId, paging) }
  createInspiration(input: InspirationInput): Inspiration { return this.storage.createInspiration(input) }
  updateInspiration(id: string, input: InspirationInput): Inspiration | null { return this.storage.updateInspiration(id, input) }
  deleteInspiration(id: string): void { this.storage.deleteInspiration(id) }
  listVersions(projectId: string): ReleaseVersionWithBuilds[] { return this.storage.listVersions(projectId) }
  getReleaseVersion(id: string): ReleaseVersion | null { return this.storage.getReleaseVersion(id) }
  createVersionContainer(projectId: string, input: VersionContainerInput): ReleaseVersion { return this.storage.createVersionContainer(projectId, input) }
  reorderVersionContainers(projectId: string, orderedIds: string[]): void {
    return this.storage.reorderVersionContainers(projectId, orderedIds)
  }
  updateVersionContainer(id: string, input: Partial<VersionContainerInput> & { status?: ReleaseVersionStatus; releaseAt?: string; notes?: string; downloadUrl?: string }): ReleaseVersion | null {
    return this.storage.updateVersionContainer(id, input)
  }
  removeVersionContainer(id: string): void { return this.storage.removeVersionContainer(id) }
  addVersionBuild(input: VersionBuildInput): VersionBuild { return this.storage.addVersionBuild(input) }
  updateVersionBuild(id: string, input: Partial<VersionBuildInput & { buildNumber: string }>): VersionBuild | null {
    return this.storage.updateVersionBuild(id, input)
  }
  removeVersionBuild(id: string): void { return this.storage.removeVersionBuild(id) }
  transferVersionItems(payload: { requirementIds: string[]; bugIds: string[]; targetVersionId: string | null }): void {
    return this.storage.transferVersionItems(payload)
  }
  linkBuildItems(payload: { buildId: string | null; requirementIds: string[]; bugIds: string[] }): void {
    return this.storage.linkBuildItems(payload)
  }
  generateVersionChangelog(versionId: string): { added: string[]; improved: string[]; fixed: string[] } {
    return this.storage.generateVersionChangelog(versionId)
  }
  updateProject(id: string, input: ProjectInput): Project | null {
    if (input.category == null) return this.storage.updateProject(id, input)
    const category = categoryName(input.category, true)
    return this.storage.withTaskWrite(() => {
      const project = this.storage.updateProject(id, { ...input, category })
      if (project && category) this.storage.insertCategory(category)
      return project
    })
  }

  updateProjectPath(id: string, directory: string, vaultRoot: string | null): Project | null {
    return this.storage.updateProjectPath(id, directory, vaultRoot)
  }
  deleteProject(id: string): void { this.storage.deleteProject(id) }
  findProjectByDirectory(directory: string, excludeId?: string): Project | null {
    return this.storage.findProjectByDirectory(directory, excludeId)
  }

  getProject(id: string): Project | null { return this.storage.getProject(id) }
  setVaultRoot(projectId: string, rootPath: string | null): void { this.storage.setVaultRoot(projectId, rootPath) }
  listVaultPermissions(projectId: string): VaultPermission[] { return this.storage.listVaultPermissions(projectId) }
  upsertVaultPermission(permission: VaultPermission): VaultPermission {
    return this.storage.upsertVaultPermission(permission)
  }
  deleteVaultPermission(projectId: string, path: string): void {
    this.storage.deleteVaultPermission(projectId, path)
  }
  deleteVaultPermissionsForProject(projectId: string): void {
    this.storage.deleteVaultPermissionsForProject(projectId)
  }
  resetAll(): void { this.storage.resetAll() }
}
