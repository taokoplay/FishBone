import type {
  Project,
  Requirement,
  Bug,
  ReleaseVersion,
  ReleaseVersionStatus,
  ReleaseVersionWithBuilds,
  VersionBuild,
  VersionBuildKind,
  VaultBinding,
  VaultDocEntry,
  VaultDocument,
  AgentChangePreview,
  TaskAttachment,
} from './models'

/** 新建/编辑需求与 BUG 的输入（字段按类型可选） */
export interface TaskInput {
  title: string
  source?: string
  contact?: string
  description?: string
  priority?: string
  severity?: string
  status?: string
  category?: string
  tags?: string[]
  /** 目标版本：版本容器 id（关联即确定） */
  versionId?: string
  /** 版本文本快照（由主进程按容器回填，渲染层不需要传） */
  version?: string
  fixVersion?: string
  projectTypes?: string[]
  acceptance?: string
  reproRate?: string
  environment?: string
  reproSteps?: string
  expected?: string
  actual?: string
  closeReason?: string
  attachments?: TaskAttachment[]
}

export interface ProjectManifest {
  app?: 'FishBone'
  schemaVersion?: number
  id: string
  name: string
  types?: string[]
}

export type ProjectDraft = Partial<Pick<Project, 'name' | 'description' | 'icon' | 'directory' | 'types'>>

/** 新建/编辑版本容器的输入 */
export interface VersionContainerInput {
  /** 三段数字版本号（0.2.0），输入容忍 v 前缀，存库归一化 */
  version: string
  plannedAt?: string
}

/** 新增发布记录的输入 */
export interface VersionBuildInput {
  versionId: string
  kind: VersionBuildKind
  downloadUrl?: string
  /** 缺省为当前时间 */
  releasedAt?: string
}

/** 三段式 changelog 草稿 */
export interface VersionChangelog {
  added: string[]
  improved: string[]
  fixed: string[]
}

export interface DesktopApi {
  projects: {
    list(): Promise<Project[]>
    create(input: ProjectDraft): Promise<Project>
    update(id: string, input: ProjectDraft): Promise<Project | null>
    remove(id: string): Promise<void>
    checkDirectory(directory: string, excludeId?: string): Promise<{ ok: true } | { ok: false; name: string; id: string }>
  }
  requirements: {
    list(projectId: string): Promise<Requirement[]>
    create(projectId: string, input: TaskInput): Promise<Requirement>
    update(id: string, input: TaskInput): Promise<Requirement | null>
    remove(id: string): Promise<void>
  }
  bugs: {
    list(projectId: string): Promise<Bug[]>
    create(projectId: string, input: TaskInput): Promise<Bug>
    update(id: string, input: TaskInput): Promise<Bug | null>
    remove(id: string): Promise<void>
  }
  tasks: {
    addAttachment(payload: { projectId: string; taskId: string; fileName: string; dataBase64: string }):
      Promise<{ ok: true; attachment: TaskAttachment } | { ok: false; error: string }>
  }
  versions: {
    /** 版本容器列表（内嵌发布记录与范围统计） */
    list(projectId: string): Promise<ReleaseVersionWithBuilds[]>
    createContainer(projectId: string, input: VersionContainerInput): Promise<ReleaseVersion>
    updateContainer(id: string, input: Partial<VersionContainerInput> & { status?: ReleaseVersionStatus; releaseAt?: string; notes?: string }): Promise<ReleaseVersion | null>
    removeContainer(id: string): Promise<void>
    addBuild(input: VersionBuildInput): Promise<VersionBuild>
    /** 内测/公测包可修正类型、Build 号与发布时间；正式包与锁定版本不可改 */
    updateBuild(id: string, input: Partial<VersionBuildInput & { buildNumber: number }>): Promise<VersionBuild | null>
    removeBuild(id: string): Promise<void>
    /** 结转：把选中需求/BUG 的版本关联改到目标容器（null = 退回未分配池） */
    transferItems(payload: { requirementIds: string[]; bugIds: string[]; targetVersionId: string | null }): Promise<void>
    /** 按容器关联项生成三段式 changelog 草稿 */
    generateChangelog(versionId: string): Promise<VersionChangelog>
  }
  vault: {
    bind(projectId: string, rootPath: string): Promise<VaultBinding>
    unbind(projectId: string): Promise<void>
    listKnown(projectId?: string): Promise<Array<{ name: string; path: string }>>
    inspect(rootPath: string): Promise<{ hasConfig: boolean; mdCount: number; name: string }>
    initConfig(rootPath: string): Promise<void>
    createInProject(projectId: string): Promise<VaultBinding>
    listDocs(projectId: string): Promise<VaultDocEntry[]>
    listFolders(projectId: string): Promise<string[]>
    read(projectId: string, path: string): Promise<VaultDocument>
    createDoc(projectId: string, path: string, content?: string): Promise<VaultDocEntry>
    createFolder(projectId: string, path: string): Promise<string>
    trash(projectId: string, path: string): Promise<{ movedTo: string }>
    writeDoc(projectId: string, path: string, content: string): Promise<VaultDocEntry>
    importAsset(projectId: string, input: { fileName: string; dataBase64: string; subdir?: string }): Promise<{ path: string; kind: 'image' | 'video' | 'other' }>
    reveal(projectId: string, path?: string): Promise<void>
    openInObsidian(projectId: string, path?: string): Promise<{ url: string; needsRestart: boolean; needsInstall: boolean }>
    obsidianStatus(): Promise<{ installed: boolean; appPath?: string }>
  }
  mcp: {
    preview(change: AgentChangePreview): Promise<AgentChangePreview>
    approve(changeId: string): Promise<void>
    status(): Promise<{
      enabled: boolean
      allowWrite: boolean
      configPath: string
      tools: ReadonlyArray<{ name: string; description: string; write: boolean; group: string; params?: ReadonlyArray<{ name: string; description: string; required?: boolean }> }>
      groups: ReadonlyArray<{ id: string; label: string }>
      cli: { command: string; args: string[] }
    }>
    setConfig(patch: { enabled?: boolean; allowWrite?: boolean }): Promise<{ enabled: boolean; allowWrite: boolean }>
    copyClientConfig(): Promise<{ command: string; args: string[] }>
  }
  storageMode(): Promise<'sqlite' | 'memory'>
  localUser(): Promise<{ name: string; initial: string }>
  fs: {
    defaultDir(): Promise<string>
    ensureProjectFolder(baseDir: string, projectName: string): Promise<{ path: string; created: boolean } | { error: string }>
    saveProjectIcon(directory: string, dataUrl: string): Promise<{ path: string } | { error: string }>
    removeProjectIcon(directory: string): Promise<{ ok: true } | { error: string }>
    pathExists(target: string): Promise<boolean>
    openPath(target: string): Promise<{ ok: true } | { error: string }>
    writeProjectManifest(directory: string, manifest: ProjectManifest): Promise<{ path: string } | { error: string }>
    inspectProjectFolder(directory: string): Promise<
      { status: 'none' } | { status: 'missing' } | { status: 'incomplete' } | { status: 'ok'; manifest: unknown }
    >
  }
  dialog: {
    pickDirectory(): Promise<string | null>
    pickImage(): Promise<{ dataUrl: string; error?: undefined } | { error: string; dataUrl?: undefined } | null>
  }
  app: {
    openUrl(url: string): Promise<{ ok: true } | { error: string }>
    info(): Promise<{ storage: 'sqlite' | 'memory'; dbPath: string; version: string; electron: string }>
    openDataFolder(): Promise<void>
    revealDataFile(): Promise<void>
    resetData(): Promise<void>
    setAppearance(mode: 'system' | 'light' | 'dark'): Promise<boolean>
  }
}

declare global {
  interface Window {
    desktopApi: DesktopApi
  }
}
