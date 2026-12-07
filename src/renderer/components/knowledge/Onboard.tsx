import type { Project } from '../../../shared/models'

interface Props {
  project: Project
  busy: boolean
  error: string
  /** 已绑定但磁盘上找不到的路径：文案改为「目录失联」，按钮改为重新选择 */
  missingPath?: string
  onPickVault: () => void
  onCreateVault: () => void
  onSetupFolder?: (project: Project) => void
}

/** 未绑定 Vault 时的引导页：选择已有库或在项目目录新建；目录丢失时同一页换文案 */
export function KnowledgeOnboard({ project, busy, error, missingPath, onPickVault, onCreateVault, onSetupFolder }: Props) {
  return (
<div className="kb-onboard">
  <div className="kb-onboard-inner">
    <h4 className="kb-onboard-title">{missingPath ? '知识库目录找不到' : '连接知识库'}</h4>
    {missingPath ? (
      <p className="kb-onboard-sub">
        之前绑定的目录已不存在，可能被移动、重命名或所在磁盘未挂载：
        <code className="kb-onboard-path">{missingPath}</code>
        重新选回原目录会恢复全部文档；换目录或新建都不会删除磁盘上的文件。
      </p>
    ) : (
      <p className="kb-onboard-sub">FishBone 直接读取磁盘上的 Markdown，不复制、不上传。</p>
    )}

    <div className="kb-choices">
      <section className="kb-choice">
        <span className="kb-choice-icon">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5V18a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z" />
          </svg>
        </span>
        <h5>{missingPath ? '重新选择目录' : '选择已有 Vault 目录'}</h5>
        <p>{missingPath ? '选回原来的目录，或指向库现在所在的位置。' : '已经用 Obsidian 写好的库，绑定后立刻可浏览、搜索与预览。'}</p>
        <button className="btn-primary kb-choice-btn" onClick={onPickVault} disabled={busy}>
          {busy ? '处理中…' : missingPath ? '重新选择' : '选择目录'}
        </button>
      </section>

      <section className="kb-choice">
        <span className="kb-choice-icon">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5V18a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z" />
            <path d="M12 11.5v5M9.5 14h5" />
          </svg>
        </span>
        <h5>新建 Vault</h5>
        <p>在当前项目目录下自动建好知识库文件夹与初始文档，随点随用。</p>
        <button
          className="kb-choice-btn outline"
          onClick={onCreateVault}
          disabled={busy || !project.directory}
          title={project.directory ? `将创建 ${project.directory}/知识库` : '请先为项目设置文件夹'}
        >
          {busy ? '创建中…' : '新建 Vault'}
        </button>
      </section>
    </div>

    {project.directory ? (
      <p className="kb-onboard-note">
        新建位置：<code>{project.directory}/知识库</code>　（含欢迎文档、项目总览与 Obsidian 配置）
      </p>
    ) : (
      <p className="kb-onboard-note warn">
        当前项目还没有文件夹，暂时无法新建 Vault。
        {onSetupFolder && (
          <button className="kb-inline-link" onClick={() => onSetupFolder(project)}>先设置项目文件夹</button>
        )}
      </p>
    )}

    {error && <p className="form-error">{error}</p>}
  </div>
</div>
  )
}
