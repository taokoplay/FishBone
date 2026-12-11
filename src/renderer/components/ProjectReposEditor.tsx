import { useEffect, useRef, useState } from 'react'
import type { ProjectRepo } from '../../shared/models'

interface ProbeInfo {
  ok: boolean
  info?: { root: string; remoteUrl: string | null; branch: string | null }
  error?: string
}

interface Props {
  repos: ProjectRepo[]
  onChange: (repos: ProjectRepo[]) => void
}

/**
 * 开发配置 tab 的仓库列表：一个项目可绑多个 git 仓库。
 * 「扫描目录」自动发现所选目录下的所有 .git（monorepo 场景），
 * 「手动添加」逐个选目录加入；每行显示分支/远程供确认，可单独移除。
 */
export function ProjectReposEditor({ repos, onChange }: Props) {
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

  /* 已有仓库（编辑打开时）立即探测一轮，让用户看到分支确认没绑错 */
  useEffect(() => {
    for (const repo of repos) probeOne(repo.path)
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
            const probe = probes.get(repo.path)
            return (
              <li className="repo-row" key={repo.path} role="listitem">
                <span className={`repo-dot${probe?.ok ? ' ok' : probe ? ' bad' : ''}`} aria-hidden="true" />
                <div className="repo-info">
                  <code className="repo-path" title={repo.path}>{repo.path}</code>
                  <span className="repo-meta">
                    <em className="repo-source">{repo.source === 'auto' ? '扫描' : '手动'}</em>
                    {probe === undefined && ' 探测中…'}
                    {probe?.ok && probe.info && (
                      <>
                        {probe.info.branch ? ` 分支 ${probe.info.branch}` : ' 游离 HEAD'}
                        {probe.info.remoteUrl ? ` · ${probe.info.remoteUrl}` : ' · 无远程'}
                      </>
                    )}
                    {probe && !probe.ok && <span className="repo-error"> {probe.error}</span>}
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

      <div className="repo-actions">
        <button type="button" className="btn-soft" disabled={scanning} onClick={scanDirectory}>
          {scanning ? '扫描中…' : '扫描目录'}
        </button>
        <button type="button" className="btn-soft" onClick={addManual}>手动添加</button>
      </div>

      {scanNote && <span className="hint">{scanNote}</span>}

      <span className="hint">
        「扫描目录」自动发现所选目录下的全部仓库（限 4 层深，跳过 node_modules 等）；路径只保存在本机，不会随项目文件夹同步。
      </span>
    </div>
  )
}
