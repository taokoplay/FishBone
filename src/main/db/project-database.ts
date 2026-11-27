import { randomUUID } from 'node:crypto'
import type { Project, Requirement, Bug, ReleaseVersion } from '../../shared/models'

/**
 * 存储抽象：优先使用 SQLite 持久化。
 * better-sqlite3 是原生模块，需要用 Electron ABI 重新编译（npx electron-rebuild）。
 * 若原生模块不可用（ABI 不匹配或尚未编译），回退到内存存储，
 * 保证客户端窗口和界面仍可正常运行，并在日志中明确提示。
 */
export type ProjectInput = Partial<Pick<Project, 'name' | 'description' | 'icon' | 'directory' | 'types'>>

interface Storage {
  readonly kind: 'sqlite' | 'memory'
  listProjects(): Project[]
  createProject(input: ProjectInput): Project
  listRequirements(projectId: string): Requirement[]
  listBugs(projectId: string): Bug[]
  listVersions(projectId: string): ReleaseVersion[]
  updateProject(id: string, input: ProjectInput): Project | null
  deleteProject(id: string): void
  findProjectByDirectory(directory: string, excludeId?: string): Project | null
  getProject(id: string): Project | null
  setVaultRoot(projectId: string, rootPath: string | null): void
  resetAll(): void
}

type SqliteModule = {
  default: new (path: string) => {
    exec(sql: string): void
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
    description TEXT,
    priority TEXT NOT NULL,
    status TEXT NOT NULL,
    versionId TEXT,
    createTime TEXT NOT NULL,
    updateTime TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS db_bugs (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    title TEXT NOT NULL,
    source TEXT,
    description TEXT,
    severity TEXT NOT NULL,
    status TEXT NOT NULL,
    versionId TEXT,
    createTime TEXT NOT NULL,
    updateTime TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS db_versions (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    version TEXT NOT NULL,
    channel TEXT NOT NULL,
    status TEXT NOT NULL,
    releaseAt TEXT,
    notes TEXT,
    createTime TEXT NOT NULL,
    updateTime TEXT NOT NULL
  );
`

class SqliteStorage implements Storage {
  readonly kind = 'sqlite' as const
  private readonly db: InstanceType<SqliteModule['default']>

  constructor(DatabaseCtor: SqliteModule['default'], databasePath: string) {
    this.db = new DatabaseCtor(databasePath)
    this.db.exec(SCHEMA)
    this.ensureColumns()
    this.dedupeDirectories()
    this.backfillSampleData()
  }

  /** 老库补齐新增列 */
  private ensureColumns(): void {
    const cols = this.db.prepare('PRAGMA table_info(db_projects)').all() as Array<{ name: string }>
    const names = new Set(cols.map((c) => c.name))
    if (!names.has('directory')) this.db.exec('ALTER TABLE db_projects ADD COLUMN directory TEXT')
    if (!names.has('types')) this.db.exec('ALTER TABLE db_projects ADD COLUMN types TEXT')
    if (!names.has('vaultRoot')) this.db.exec('ALTER TABLE db_projects ADD COLUMN vaultRoot TEXT')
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

  getProject(id: string): Project | null {
    const row = this.db
      .prepare('SELECT id, name, description, icon, directory, vaultRoot, types, status, createTime, updateTime FROM db_projects WHERE id = ?')
      .get(id) as Record<string, string | null> | undefined
    return row ? this.mapProject(row) : null
  }

  /** 按目录查找已占用该文件夹的项目 */
  findProjectByDirectory(directory: string, excludeId?: string): Project | null {
    if (!directory) return null
    const row = this.db
      .prepare('SELECT id, name, description, icon, directory, vaultRoot, types, status, createTime, updateTime FROM db_projects WHERE directory = ? AND id <> ? LIMIT 1')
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

  /** 为没有任何需求记录的存量项目补充示例数据（一次性回填） */
  private backfillSampleData(): void {
    const rows = this.db
      .prepare('SELECT id FROM db_projects p WHERE NOT EXISTS (SELECT 1 FROM db_requirements r WHERE r.projectId = p.id)')
      .all() as Array<{ id: string }>
    if (rows.length === 0) return
    const now = new Date().toISOString()
    for (const row of rows) this.seedSampleData(row.id, now)
    console.log(`[db] 已为 ${rows.length} 个存量项目补充示例数据`)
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
      .prepare('SELECT id, name, description, icon, directory, vaultRoot, types, status, createTime, updateTime FROM db_projects ORDER BY updateTime DESC')
      .all() as Array<Record<string, string | null>>
    return rows.map((row) => this.mapProject(row))
  }

  createProject(input: ProjectInput): Project {
    this.assertDirectoryFree(input.directory)
    const now = new Date().toISOString()
    const project: Project = {
      id: randomUUID(),
      name: input.name ?? '',
      description: input.description ?? '',
      icon: input.icon,
      directory: input.directory,
      types: input.types,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    }
    this.db
      .prepare('INSERT INTO db_projects (id, name, description, icon, directory, types, status, createTime, updateTime) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(
        project.id, project.name, project.description, project.icon ?? null,
        project.directory ?? null, project.types ? JSON.stringify(project.types) : null,
        project.status, now, now,
      )
    this.seedSampleData(project.id, now)
    return project
  }

  updateProject(id: string, input: ProjectInput): Project | null {
    if (typeof input.directory === 'string' && input.directory) {
      this.assertDirectoryFree(input.directory, id)
    }
    const now = new Date().toISOString()
    this.db
      .prepare('UPDATE db_projects SET name = COALESCE(?, name), description = COALESCE(?, description), icon = COALESCE(?, icon), directory = COALESCE(?, directory), types = COALESCE(?, types), updateTime = ? WHERE id = ?')
      .run(
        input.name ?? null, input.description ?? null, input.icon ?? null,
        input.directory ?? null, input.types ? JSON.stringify(input.types) : null,
        now, id,
      )
    return this.getProject(id)
  }

  deleteProject(id: string): void {
    for (const table of ['db_requirements', 'db_bugs', 'db_versions']) {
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
      reqStmt.run(randomUUID(), projectId, title, source, description, priority, '待处理', now, now)
    }

    const bugStmt = this.db.prepare(
      'INSERT INTO db_bugs (id, projectId, title, source, description, severity, status, versionId, createTime, updateTime) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)',
    )
    const sampleBugs: Array<[string, string, string, string]> = [
      ['新建项目后列表偶发不刷新', '自测', '创建项目后左侧列表未立即出现新条目，重启后恢复。', '中'],
      ['Vault 路径越界提示不明确', '用户反馈', '选择项目目录之外的路径时报错文案不友好，应提示具体原因。', '低'],
    ]
    for (const [title, source, description, severity] of sampleBugs) {
      bugStmt.run(randomUUID(), projectId, title, source, description, severity, '处理中', now, now)
    }

    const verStmt = this.db.prepare(
      'INSERT INTO db_versions (id, projectId, version, channel, status, releaseAt, notes, createTime, updateTime) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    const weekAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString()
    verStmt.run(randomUUID(), projectId, 'v0.1.0', 'test', '已发布', weekAgo, '首个内部测试版：项目创建与知识库索引。', weekAgo, weekAgo)
    verStmt.run(randomUUID(), projectId, 'v0.2.0', 'production', '规划中', null, '计划包含需求溯源与版本发布清单。', now, now)
  }

  listRequirements(projectId: string): Requirement[] {
    return this.db.prepare('SELECT * FROM db_requirements WHERE projectId = ? ORDER BY updateTime DESC').all(projectId) as Requirement[]
  }

  listBugs(projectId: string): Bug[] {
    return this.db.prepare('SELECT * FROM db_bugs WHERE projectId = ? ORDER BY updateTime DESC').all(projectId) as Bug[]
  }

  listVersions(projectId: string): ReleaseVersion[] {
    return this.db.prepare('SELECT * FROM db_versions WHERE projectId = ? ORDER BY updateTime DESC').all(projectId) as ReleaseVersion[]
  }

  resetAll(): void {
    this.db.exec('DELETE FROM db_requirements; DELETE FROM db_bugs; DELETE FROM db_versions; DELETE FROM db_projects;')
  }
}

class MemoryStorage implements Storage {
  readonly kind = 'memory' as const
  private readonly projects: Project[] = []
  private readonly reqs: Requirement[] = []
  private readonly bugs: Bug[] = []
  private readonly vers: ReleaseVersion[] = []

  listProjects(): Project[] {
    return [...this.projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  createProject(input: ProjectInput): Project {
    const clash = this.findProjectByDirectory(input.directory ?? '')
    if (clash) throw new Error(`该文件夹已被项目「${clash.name}」使用`)
    const now = new Date().toISOString()
    const project: Project = {
      id: randomUUID(),
      name: input.name ?? '',
      description: input.description ?? '',
      icon: input.icon,
      directory: input.directory,
      types: input.types,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    }
    this.projects.push(project)
    this.reqs.push({ ...project, id: randomUUID(), projectId: project.id, title: '接入 Obsidian 知识库', source: '用户访谈', description: '示例需求：绑定 Vault 目录并索引文档。', priority: 'P1' as Requirement['priority'], status: 'planned' as Requirement['status'], versionId: undefined, createdAt: now, updatedAt: now })
    this.bugs.push({ ...project, id: randomUUID(), projectId: project.id, title: '示例 BUG：列表偶发不刷新', source: '自测', description: '内存存储示例数据。', severity: 'major' as Bug['severity'], status: 'open' as Bug['status'], versionId: undefined, createdAt: now, updatedAt: now })
    this.vers.push({ ...project, id: randomUUID(), projectId: project.id, version: 'v0.1.0', channel: 'test' as ReleaseVersion['channel'], status: 'released' as ReleaseVersion['status'], releaseAt: now, notes: '示例版本。', createdAt: now, updatedAt: now })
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
    if (input.icon !== undefined) p.icon = input.icon
    if (input.directory !== undefined) p.directory = input.directory
    if (input.types !== undefined) p.types = input.types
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

  deleteProject(id: string): void {
    const drop = <T extends { projectId?: string }>(arr: T[]) => {
      for (let i = arr.length - 1; i >= 0; i--) if (arr[i].projectId === id) arr.splice(i, 1)
    }
    drop(this.reqs); drop(this.bugs); drop(this.vers)
    const i = this.projects.findIndex((x) => x.id === id)
    if (i >= 0) this.projects.splice(i, 1)
  }

  listRequirements(projectId: string): Requirement[] {
    return this.reqs.filter((r) => r.projectId === projectId)
  }

  listBugs(projectId: string): Bug[] {
    return this.bugs.filter((b) => b.projectId === projectId)
  }

  listVersions(projectId: string): ReleaseVersion[] {
    return this.vers.filter((v) => v.projectId === projectId)
  }

  resetAll(): void {
    this.projects.length = 0
    this.reqs.length = 0
    this.bugs.length = 0
    this.vers.length = 0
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
  createProject(input: ProjectInput): Project { return this.storage.createProject(input) }
  listRequirements(projectId: string): Requirement[] { return this.storage.listRequirements(projectId) }
  listBugs(projectId: string): Bug[] { return this.storage.listBugs(projectId) }
  listVersions(projectId: string): ReleaseVersion[] { return this.storage.listVersions(projectId) }
  updateProject(id: string, input: ProjectInput): Project | null { return this.storage.updateProject(id, input) }
  deleteProject(id: string): void { this.storage.deleteProject(id) }
  findProjectByDirectory(directory: string, excludeId?: string): Project | null {
    return this.storage.findProjectByDirectory(directory, excludeId)
  }

  getProject(id: string): Project | null { return this.storage.getProject(id) }
  setVaultRoot(projectId: string, rootPath: string | null): void { this.storage.setVaultRoot(projectId, rootPath) }
  resetAll(): void { this.storage.resetAll() }
}
