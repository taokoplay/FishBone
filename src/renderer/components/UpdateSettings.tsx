import { useEffect, useState } from 'react'
import type { UpdateChannel, UpdateState } from '../../shared/desktop-api'

const channelNote: Record<UpdateChannel, string> = {
  auto: '直发版：检查到新版本后可下载安装包，重启完成更新',
  manual: '当前是未签名的 macOS 直发包，检查到新版本会引导你去发布页下载',
  'app-store': '此版本通过 Mac App Store 分发，更新由 App Store 负责',
  'microsoft-store': '此版本通过 Microsoft Store 分发，更新由商店负责',
  development: '开发模式下不检查更新，打包后按渠道生效',
}

function statusText(state: UpdateState): string {
  switch (state.status) {
    case 'checking': return '正在检查…'
    case 'none': return state.message ?? '已是最新版本'
    case 'available': return `发现新版本 v${state.version}`
    case 'downloading': return `正在下载 ${state.progress ?? 0}%`
    case 'downloaded': return `v${state.version} 已下载，重启后完成安装`
    case 'error': return state.message ?? '更新失败'
    default: return '尚未检查'
  }
}

export function UpdateSettings() {
  const api = window.desktopApi?.updater
  const [state, setState] = useState<UpdateState | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!api) return
    let alive = true
    api.get().then((next) => { if (alive) setState(next) }).catch(() => undefined)
    const unsubscribe = api.onState((next) => setState(next))
    return () => { alive = false; unsubscribe() }
  }, [api])

  async function run(action: () => Promise<UpdateState>) {
    setBusy(true)
    try { setState(await action()) } finally { setBusy(false) }
  }

  if (!state) return <p className="set-hint">正在读取更新状态…</p>

  const canCheck = state.channel === 'auto' || state.channel === 'manual'
  const canDownload = state.channel === 'auto' && state.status === 'available'
  const canInstall = state.channel === 'auto' && state.status === 'downloaded'
  const canOpenRelease = state.channel === 'manual' && (state.status === 'available' || state.status === 'none' || state.status === 'error')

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
              <button className="set-btn" onClick={() => { void api?.install() }}>重启并安装</button>
            )}
            {canCheck && !canDownload && !canInstall && (
              <button className="set-btn" disabled={busy || state.status === 'checking'} onClick={() => { if (api) void run(() => api.check()) }}>
                {busy ? '检查中…' : '检查更新'}
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  )
}
