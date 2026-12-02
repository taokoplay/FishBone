import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Project, VaultDocEntry, VaultPermission } from '../../shared/models'
import { findOwnPermission, isSameVaultRoot, resolveVaultAccess } from '../../shared/vault-permissions'
import { Icon } from './common/ui'
import {
  docSmall, folderSmall, fileGlyph, imageGlyph, denyReadGlyph, denyWriteGlyph, textGlyph, videoGlyph,
} from './knowledge/icons'
import './VaultPermissionSettings.css'

interface Row {
  path: string
  title: string
  kind: 'file' | 'dir'
  fileKind?: VaultDocEntry['kind']
}

type FilterId = 'all' | 'read' | 'write' | 'restricted'

const FILTERS: Array<{ id: FilterId; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'read', label: '禁止读' },
  { id: 'write', label: '禁止写' },
  { id: 'restricted', label: '仅已限制' },
]

function rowGlyph(row: Row): ReactNode {
  if (row.kind === 'dir') return folderSmall
  if (row.fileKind === 'image') return imageGlyph
  if (row.fileKind === 'video') return videoGlyph
  if (row.fileKind === 'text') return textGlyph
  if (row.fileKind === 'other') return fileGlyph
  return docSmall
}

/**
 * 设置 → 集成 → 知识库权限。
 * 列出当前项目的全部知识库文件与文件夹，就地开关两把 MCP 访问锁。
 */
export function VaultPermissionSettings({ projects }: { projects: Project[] }) {
  const api = window.desktopApi
  const vaultProjects = useMemo(() => projects.filter((item) => !!item.vaultRoot), [projects])
  const [projectId, setProjectId] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [permissions, setPermissions] = useState<VaultPermission[]>([])
  const [rootPath, setRootPath] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<FilterId>('all')
  const [mcp, setMcp] = useState<{ enabled: boolean; allowWrite: boolean } | null>(null)
  const [mcpLoaded, setMcpLoaded] = useState(false)

  useEffect(() => {
    if (vaultProjects.some((item) => item.id === projectId)) return
    setProjectId(vaultProjects[0]?.id ?? '')
  }, [vaultProjects, projectId])

  const project = vaultProjects.find((item) => item.id === projectId)

  useEffect(() => {
    if (!api) { setMcpLoaded(true); return }
    api.mcp.status()
      .then((status) => setMcp({ enabled: status.enabled, allowWrite: status.allowWrite }))
      .catch(() => undefined)
      .finally(() => setMcpLoaded(true))
  }, [api])

  const load = useCallback(async () => {
    if (!api || !project?.vaultRoot) {
      setRows([])
      setPermissions([])
      setRootPath(null)
      return
    }
    setLoading(true)
    setError('')
    try {
      const [files, folders, perms] = await Promise.all([
        api.vault.listDocs(project.id),
        api.vault.listFolders(project.id).catch(() => [] as string[]),
        api.vault.permissions(project.id),
      ])
      setRows([
        ...folders.map((path) => ({
          path,
          title: path.split('/').pop() ?? path,
          kind: 'dir' as const,
        })),
        ...files.map((file) => ({
          path: file.path,
          title: file.title,
          kind: 'file' as const,
          fileKind: file.kind,
        })),
      ])
      setPermissions(perms.items)
      setRootPath(perms.rootPath)
    } catch (cause) {
      setRows([])
      setError(cause instanceof Error ? cause.message : '读取知识库失败')
    } finally {
      setLoading(false)
    }
  }, [api, project?.id, project?.vaultRoot])

  useEffect(() => { void load() }, [load])

  const accessOf = useCallback(
    (row: Row) => resolveVaultAccess(permissions, rootPath, row.path),
    [permissions, rootPath],
  )

  const stale = useMemo(
    () => permissions.filter((item) => !isSameVaultRoot(item.vaultRoot, rootPath)),
    [permissions, rootPath],
  )

  const counts = useMemo(() => {
    let files = 0
    let dirs = 0
    for (const row of rows) {
      const access = resolveVaultAccess(permissions, rootPath, row.path)
      if (!access.denyRead && !access.denyWrite) continue
      if (row.kind === 'dir') dirs += 1
      else files += 1
    }
    return { files, dirs }
  }, [rows, permissions, rootPath])

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return rows.filter((row) => {
      if (keyword && !`${row.title} ${row.path}`.toLowerCase().includes(keyword)) return false
      const access = resolveVaultAccess(permissions, rootPath, row.path)
      if (filter === 'read') return access.denyRead
      if (filter === 'write') return access.denyWrite
      if (filter === 'restricted') return access.denyRead || access.denyWrite
      return true
    })
  }, [rows, permissions, rootPath, query, filter])

  async function toggle(row: Row, patch: { denyRead?: boolean; denyWrite?: boolean }) {
    if (!api || !project) return
    try {
      const result = await api.vault.setPermission(project.id, row.path, row.kind, patch)
      setPermissions((current) => {
        const rest = current.filter((item) => !(
          isSameVaultRoot(item.vaultRoot, rootPath) && item.path.toLowerCase() === row.path.toLowerCase()
        ))
        return result ? [...rest, result] : rest
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存访问限制失败')
    }
  }

  async function clearRow(row: Row) {
    if (!api || !project) return
    try {
      await api.vault.clearPermission(project.id, row.path)
      setPermissions((current) => current.filter((item) => !(
        isSameVaultRoot(item.vaultRoot, rootPath) && item.path.toLowerCase() === row.path.toLowerCase()
      )))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '清除访问限制失败')
    }
  }

  async function clearStale() {
    if (!api || !project) return
    try {
      for (const item of stale) await api.vault.clearPermission(project.id, item.path)
      setPermissions((current) => current.filter((item) => isSameVaultRoot(item.vaultRoot, rootPath)))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '清理失效记录失败')
    }
  }

  return (
    <>
      <h4>知识库权限</h4>
      <p className="set-hint">
        这里设置 Agent 通过 MCP 访问知识库文件的权限。锁只约束 MCP：桌面端预览、编辑与 Obsidian 都不受影响；
        禁止读取的文件不会出现在 Agent 的文档列表与搜索结果中，禁止写入的文件会标记为不可写。
      </p>

      {mcpLoaded && (
        <div className={`vp-notice ${!mcp?.enabled ? 'off' : mcp.allowWrite ? 'ok' : 'warn'}`}>
          <Icon name="info" size={14} />
          <span>
            {!mcp?.enabled
              ? '当前 MCP 服务未启用，这些限制暂不会作用于任何 Agent。'
              : mcp.allowWrite
                ? 'MCP 已启用且允许写入：两把锁会按你的设置生效。'
                : '当前为只读模式：写锁已配置，但 Agent 本来就不能写入。'}
          </span>
        </div>
      )}

      <div className="set-caption">项目</div>
      {vaultProjects.length === 0 ? (
        <div className="set-group">
          <div className="set-item">
            <span className="d">还没有绑定知识库的项目。先在项目的知识库页绑定 Obsidian 仓库，再回到这里配置权限。</span>
          </div>
        </div>
      ) : (
        <div className="vp-projects">
          {vaultProjects.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`vp-project${item.id === projectId ? ' active' : ''}`}
              title={item.vaultRoot}
              onClick={() => setProjectId(item.id)}
            >
              <span className="vp-project-name">{item.name}</span>
              <span className="vp-project-path">{item.vaultRoot?.split(/[\\/]/).pop() ?? ''}</span>
            </button>
          ))}
        </div>
      )}

      {project && (
        <>
          <div className="set-caption">访问限制</div>
          <div className="vp-toolbar">
            <label className="vp-search">
              <Icon name="search" size={14} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索标题或路径"
                spellCheck={false}
              />
            </label>
            <div className="vp-filters">
              {FILTERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`vp-filter${filter === item.id ? ' active' : ''}`}
                  onClick={() => setFilter(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <span className="vp-stats">已限制 {counts.files} 个文件 · {counts.dirs} 个文件夹</span>
            <button type="button" className="set-btn" onClick={() => void load()} disabled={loading}>
              刷新
            </button>
          </div>

          {error && <p className="form-error">{error}</p>}

          {stale.length > 0 && (
            <div className="vp-stale">
              <span>
                有 {stale.length} 条权限属于旧知识库位置，当前不生效。
              </span>
              <button type="button" className="set-btn" onClick={() => void clearStale()}>清理</button>
            </div>
          )}

          <div className="set-group vp-list">
            {loading && <div className="set-item"><span className="d">读取中…</span></div>}
            {!loading && filtered.length === 0 && (
              <div className="set-item">
                <span className="d">{rows.length === 0 ? '这个知识库还没有文件' : '没有匹配的文件'}</span>
              </div>
            )}
            {!loading && filtered.map((row) => {
              const own = findOwnPermission(permissions, rootPath, row.path)
              const access = accessOf(row)
              const readInherited = access.denyRead && !own?.denyRead
              const writeInherited = access.denyWrite && !own?.denyWrite
              return (
                <div className="set-item vp-row" key={`${row.kind}:${row.path}`}>
                  <div className="vp-row-main">
                    <span className={`vp-row-icon${row.kind === 'dir' ? ' dir' : ''}`}>{rowGlyph(row)}</span>
                    <div className="vp-row-text">
                      <div className="t">{row.title}</div>
                      <div className="d">{row.path}{row.kind === 'dir' ? ' · 文件夹' : ''}</div>
                    </div>
                  </div>
                  <div className="vp-row-side">
                    {row.kind === 'file' && access.denyRead && !access.denyWrite && (
                      <span className="vp-tag" title="Agent 看不到该文件，但知道确切路径时仍可写入">只写</span>
                    )}
                    {access.readFrom && <span className="vp-source">读锁继承自「{access.readFrom}」</span>}
                    {access.writeFrom && <span className="vp-source">写锁继承自「{access.writeFrom}」</span>}
                    <button
                      type="button"
                      className={`vp-lock${access.denyRead ? ' on' : ''}${readInherited ? ' inherited' : ''}`}
                      aria-pressed={access.denyRead}
                      disabled={readInherited}
                      title={readInherited
                        ? `由上级文件夹「${access.readFrom}」禁止读取，请在该文件夹上解除`
                        : own?.denyRead ? '解除禁止读取' : '禁止 MCP 读取'}
                      onClick={() => void toggle(row, { denyRead: !(own?.denyRead ?? false) })}
                    >
                      {denyReadGlyph(10)}
                      <span>禁止读</span>
                    </button>
                    <button
                      type="button"
                      className={`vp-lock${access.denyWrite ? ' on' : ''}${writeInherited ? ' inherited' : ''}`}
                      aria-pressed={access.denyWrite}
                      disabled={writeInherited}
                      title={writeInherited
                        ? `由上级文件夹「${access.writeFrom}」禁止写入，请在该文件夹上解除`
                        : own?.denyWrite ? '解除禁止写入' : '禁止 MCP 写入'}
                      onClick={() => void toggle(row, { denyWrite: !(own?.denyWrite ?? false) })}
                    >
                      {denyWriteGlyph(10)}
                      <span>禁止写</span>
                    </button>
                    {own && (
                      <button
                        type="button"
                        className="set-btn vp-clear"
                        title="只清除这个条目自身的限制；上级文件夹的继承锁仍在"
                        onClick={() => void clearRow(row)}
                      >
                        清除
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}
    </>
  )
}
