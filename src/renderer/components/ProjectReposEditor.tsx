import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Dropdown } from './common/Dropdown'
import { Icon } from './common/ui'
import type { ProjectRepo } from '../../shared/models'

interface ProbeInfo {
  ok: boolean
  info?: { root: string; remoteUrl: string | null; branch: string | null }
  error?: string
}

interface Props {
  repos: ProjectRepo[]
  onChange: (repos: ProjectRepo[]) => void
  /** 弹窗 tabs 行右侧的挂载点：「添加仓库」下拉 portal 到这里，和「添加一项」同位 */
  toolbarSlot?: HTMLElement | null
}

/** 条目类型中文名 */
const KIND_LABEL: Record<string, string> = { git: 'Git 仓库', dbml: '数据库设计', openapi: '接口设计' }

/**
 * 开发配置 tab 的仓库列表：一个项目可绑多个 git 仓库。
 * 「扫描目录」自动发现所选目录下的所有 .git（monorepo 场景），
 * 「手动添加」逐个选目录加入；每行显示分支/远程供确认，可单独移除。
 */
export function ProjectReposEditor({ repos, onChange, toolbarSlot }: Props) {
  /* 每行仓库的探测结果：path → 结果；选中/发现后即时探测 */
  const [probes, setProbes] = useState<Map<string, ProbeInfo>>(new Map())
  const [scanning, setScanning] = useState(false)
  const [scanNote, setScanNote] = useState('')
  const aliveRef = useRef(true)
  useEffect(() => {
    aliveRef.current = true
    return () => { aliveRef.current = false }
  }, [])

  const probeOne = (repoPath: string) => {
    window.desktopApi?.git.probeRepo(repoPath).then((result) => {
      if (!aliveRef.current) return
      setProbes((prev) => new Map(prev).set(repoPath, result ?? { ok: false, error: '探测失败' }))
    }).catch(() => undefined)
  }

  /* 已有仓库（编辑打开时）立即探测一轮，让用户看到分支确认没绑错；设计文件不需要 git 探测 */
  useEffect(() => {
    for (const repo of repos) if ((repo.kind ?? 'git') === 'git') probeOne(repo.path)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const mergeRepos = (found: string[], source: 'manual' | 'auto') => {
    const known = new Set(repos.map((repo) => repo.path))
    const added: ProjectRepo[] = found.filter((p) => !known.has(p)).map((p) => ({ path: p, source }))
    onChange([...repos, ...added])
    for (const repo of added) probeOne(repo.path)
    return added.length
  }

  const scanDirectory = () => {
    window.desktopApi?.dialog.pickDirectory().then(async (dir) => {
      if (!dir) return
      setScanning(true)
      setScanNote('')
      try {
        const found = await window.desktopApi?.git.discover(dir) ?? []
        const added = mergeRepos(found, 'auto')
        setScanNote(found.length === 0
          ? '这个目录下没有找到 git 仓库'
          : added > 0 ? `发现 ${found.length} 个仓库，新增 ${added} 个` : `发现 ${found.length} 个仓库，都已在列表里`)
      } finally {
        if (aliveRef.current) setScanning(false)
      }
    }).catch(() => undefined)
  }

  const addManual = () => {
    window.desktopApi?.dialog.pickDirectory().then(async (dir) => {
      if (!dir) return
      const result = await window.desktopApi?.git.probeRepo(dir)
      if (!result?.ok) {
        setProbes((prev) => new Map(prev).set(dir, { ok: false, error: result?.error ?? '不是 git 仓库' }))
        return
      }
      /* 探测出的 root 才是仓库根（所选可能是子目录） */
      const root = result.info?.root ?? dir
      if (!repos.some((repo) => repo.path === root)) onChange([...repos, { path: root, source: 'manual' }])
      probeOne(root)
    }).catch(() => undefined)
  }

  /* 添加数据库 / 接口设计文件（单文件，非目录） */
  const addDesignFile = (kind: 'dbml' | 'openapi') => {
    window.desktopApi?.dialog.pickDesignFile(kind).then((file) => {
      if (!file) return
      if (repos.some((repo) => repo.path === file)) return
      onChange([...repos, { path: file, source: 'manual', kind }])
    }).catch(() => undefined)
  }

  const remove = (repoPath: string) => {
    onChange(repos.filter((repo) => repo.path !== repoPath))
    setProbes((prev) => { const next = new Map(prev); next.delete(repoPath); return next })
  }

  return (
    <div className="field">
      <label>本地 Git 仓库（可多个）</label>

      {repos.length > 0 && (
        <ul className="repo-list" role="list">
          {repos.map((repo) => {
            const kind = repo.kind ?? 'git'
            const probe = probes.get(repo.path)
            return (
              <li className="repo-row" key={repo.path} role="listitem">
                <span className={`repo-dot${kind !== 'git' ? ' ok' : probe?.ok ? ' ok' : probe ? ' bad' : ''}`} aria-hidden="true" />
                <div className="repo-info">
                  <code className="repo-path" title={repo.path}>{repo.path}</code>
                  <span className="repo-meta">
                    <em className="repo-source">{KIND_LABEL[kind] ?? kind} · {repo.source === 'auto' ? '扫描' : '手动'}</em>
                    {kind === 'git' && probe === undefined && ' 探测中…'}
                    {kind === 'git' && probe?.ok && probe.info && (
                      <>
                        {probe.info.branch ? ` 分支 ${probe.info.branch}` : ' 游离 HEAD'}
                        {probe.info.remoteUrl ? ` · ${probe.info.remoteUrl}` : ' · 无远程'}
                      </>
                    )}
                    {kind === 'git' && probe && !probe.ok && <span className="repo-error"> {probe.error}</span>}
                  </span>
                </div>
                <button type="button" className="btn-ghost repo-remove" title="移除这个仓库" aria-label={`移除 ${repo.path}`} onClick={() => remove(repo.path)}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {/* 「添加仓库」下拉：portal 到弹窗 tabs 行右侧（DOM 后代，样式仍走 .project-modal-bar 作用域） */}
      {toolbarSlot && createPortal(
        <Dropdown
          trigger={<button type="button" className="task-create"><Icon name="plus" size={14} />添加仓库</button>}
          triggerTitle="扫描目录自动发现，或手动选单个仓库"
          align="right"
          width={160}
          menuClassName="project-modal-menu"
          items={[
            { key: 'scan', label: scanning ? '扫描中…' : '扫描目录', icon: <Icon name="folder" size={15} />, disabled: scanning, onSelect: scanDirectory },
            { key: 'manual', label: '手动添加', icon: <Icon name="plus" size={15} />, onSelect: addManual },
            { key: 'dbml', label: '数据库设计 (.dbml)', icon: <Icon name="database" size={15} />, onSelect: () => addDesignFile('dbml') },
            { key: 'openapi', label: '接口设计 (openapi.yaml)', icon: <Icon name="api" size={15} />, onSelect: () => addDesignFile('openapi') },
          ]}
        />,
        toolbarSlot,
      )}

      {scanNote && <span className="hint">{scanNote}</span>}

      <span className="hint">
        「扫描目录」自动发现所选目录下的全部仓库（限 4 层深，跳过 node_modules 等）；路径只保存在本机，不会随项目文件夹同步。
      </span>
    </div>
  )
}
