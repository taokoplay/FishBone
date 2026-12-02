import { useCallback, useEffect, useRef, useState } from 'react'
import type { UpdateChannel, UpdateChangelog, UpdateState } from '../../shared/desktop-api'
import type { ReleaseNoteEntry } from '../../shared/release-notes'
import { Modal } from './Modal'

const channelNote: Record<UpdateChannel, string> = {
  auto: '直发版：检测到新版本会自动下载，点击「立即更新」后重启安装',
  manual: '当前是未签名的 macOS 直发包，检查到新版本会引导你去发布页下载',
  'app-store': '此版本通过 Mac App Store 分发，更新由 App Store 负责',
  'microsoft-store': '此版本通过 Microsoft Store 分发，更新由商店负责',
  development: '开发模式下不检查更新，打包后按渠道生效',
}

const formatDay = (iso: string): string => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('zh-CN')
}

function statusText(state: UpdateState): string {
  switch (state.status) {
    case 'checking': return '正在检查…'
    case 'none': return state.message ?? '已是最新版本'
    case 'available': return `发现新版本 v${state.version}`
    case 'downloading': return `正在下载 ${state.progress ?? 0}%`
    case 'downloaded': return `v${state.version} 已下载，点击「立即更新」完成安装`
    case 'error': return state.message ?? '更新失败'
    default: return '尚未检查'
  }
}

export function UpdateSettings() {
  const api = window.desktopApi?.updater
  const appApi = window.desktopApi?.app
  const [state, setState] = useState<UpdateState | null>(null)
  const [busy, setBusy] = useState(false)
  const [changelog, setChangelog] = useState<UpdateChangelog | null>(null)
  const [changelogLoading, setChangelogLoading] = useState(false)
  const [changelogError, setChangelogError] = useState('')
  const [selectedVersion, setSelectedVersion] = useState<ReleaseNoteEntry | null>(null)

  useEffect(() => {
    if (!api) return
    let alive = true
    api.get().then((next) => { if (alive) setState(next) }).catch(() => undefined)
    const unsubscribe = api.onState((next) => setState(next))
    return () => { alive = false; unsubscribe() }
  }, [api])

  const loadChangelog = useCallback(() => {
    if (!api) { setChangelogError('当前环境无法读取更新日志'); return }
    setChangelogError('')
    setChangelogLoading(true)
    api.changelog()
      .then((data) => setChangelog(data))
      .catch((error: Error) => setChangelogError(error.message || '读取更新日志失败'))
      .finally(() => setChangelogLoading(false))
  }, [api])

  useEffect(() => { loadChangelog() }, [loadChangelog])

  /* 进入更新页自动检查一次；auto 渠道由主进程自动下载，这里只负责触发探测 */
  const autoCheckedRef = useRef(false)
  useEffect(() => {
    if (!state || !api || autoCheckedRef.current) return
    autoCheckedRef.current = true
    if (state.channel !== 'auto' && state.channel !== 'manual') return
    if (state.status === 'checking' || state.status === 'available' ||
        state.status === 'downloading' || state.status === 'downloaded') return
    void api.check().then(setState).catch(() => undefined)
  }, [state, api])

  async function run(action: () => Promise<UpdateState>) {
    setBusy(true)
    try { setState(await action()) } finally { setBusy(false) }
  }

  if (!state) return <p className="set-hint">正在读取更新状态…</p>

  const checkable = state.channel === 'auto' || state.channel === 'manual'
  // 开发模式没有更新来源，但保留按钮并明确禁用，避免状态行看起来缺少操作
  const canCheck = checkable || state.channel === 'development'
  const canDownload = state.channel === 'auto' && state.status === 'available'
  const canInstall = state.channel === 'auto' && state.status === 'downloaded'
  const canOpenRelease = state.channel === 'manual' && (state.status === 'available' || state.status === 'none' || state.status === 'error')
  const currentVersion = state.currentVersion.replace(/^v/i, '')
  const versions = changelog?.entries ?? []

  return (
    <>
      <h4>更新</h4>
      <div className="set-caption">版本与渠道</div>
      <div className="set-group">
        <div className="set-item">
          <div>
            <div className="t">当前版本</div>
            <div className="d">{channelNote[state.channel]}</div>
          </div>
          <strong className="v">v{state.currentVersion}</strong>
        </div>
        <div className="set-item">
          <div>
            <div className="t">状态</div>
            <div className="d">{statusText(state)}</div>
          </div>
          <div className="set-inline-actions">
            {canOpenRelease && (
              <button className="set-btn" onClick={() => { void api?.openRelease() }}>打开发布页</button>
            )}
            {canDownload && (
              <button className="set-btn" disabled={busy} onClick={() => { if (api) void run(() => api.download()) }}>
                {busy ? '下载中…' : '下载更新'}
              </button>
            )}
            {canInstall && (
              <button className="set-btn" onClick={() => { void api?.install() }}>立即更新</button>
            )}
            {canCheck && state.status !== 'downloading' && !canDownload && !canInstall && (
              <button
                className="set-btn"
                disabled={busy || state.status === 'checking' || !checkable}
                title={checkable ? undefined : '开发模式下不检查更新'}
                onClick={() => { if (api && checkable) void run(() => api.check()) }}
              >
                {busy ? '检查中…' : '检查更新'}
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="set-caption">
        版本历史{changelog ? ` · ${versions.length} 个版本` : ''}
      </div>
      {changelogLoading && <p className="set-hint">正在读取版本列表…</p>}
      {changelogError && (
        <div className="update-changelog-error">
          <p className="form-error">{changelogError}</p>
          <button className="set-btn" onClick={loadChangelog}>重试</button>
        </div>
      )}
      {!changelogLoading && !changelogError && versions.length === 0 && (
        <p className="set-hint">暂无版本记录</p>
      )}
      {versions.length > 0 && (
        <div className="set-group update-versions">
          {versions.map((entry) => {
            const current = entry.version === currentVersion
            return (
              <div key={`${entry.version}-${entry.url}`} className={`update-version-row${current ? ' current' : ''}`}>
                <div className="update-version-main">
                  <strong>v{entry.version}</strong>
                  {current && <span className="update-changelog-current">当前版本</span>}
                  <span className="update-version-date">{formatDay(entry.publishedAt)}</span>
                </div>
                <button className="set-btn" onClick={() => setSelectedVersion(entry)}>查看日志</button>
              </div>
            )
          })}
        </div>
      )}

      <Modal
        open={Boolean(selectedVersion)}
        onClose={() => setSelectedVersion(null)}
        title={selectedVersion ? `v${selectedVersion.version} 更新日志` : '更新日志'}
        width={620}
        footer={<>
          <button
            className="btn-ghost"
            onClick={() => {
              const url = selectedVersion?.url || changelog?.sourceUrl
              if (url) void appApi?.openUrl(url)
            }}
          >在 GitHub 查看</button>
          <button className="btn-primary" onClick={() => setSelectedVersion(null)}>关闭</button>
        </>}
      >
        {selectedVersion && (
          <>
            <div className="update-changelog-head">
              <strong>v{selectedVersion.version}</strong>
              {selectedVersion.version === currentVersion && (
                <span className="update-changelog-current">当前版本</span>
              )}
              <span className="update-changelog-date">{formatDay(selectedVersion.publishedAt)}</span>
            </div>
            <div className="update-changelog-single">
              <pre className="update-changelog-notes">{selectedVersion.notes}</pre>
            </div>
          </>
        )}
      </Modal>
    </>
  )
}
