import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { UpdateState } from '../../shared/desktop-api'

/**
 * 右下角更新悬浮窗（顶栏更新按钮已移除，提示统一收口到这里）：
 * - auto 渠道：检测到新版本 → 正在下载（进度条）→ 已下载（「立即更新」）
 * - manual 渠道：检测到新版本 → 引导「打开发布页」
 * - 用户可关闭；关闭的是当前阶段，状态推进（如下载完成）会再次弹出
 * - 商店 / 开发渠道不弹，检查失败保持静默（设置·更新页有详情）
 */
export function UpdateToast() {
  const api = window.desktopApi?.updater
  const [state, setState] = useState<UpdateState | null>(null)
  const [dismissedKey, setDismissedKey] = useState('')

  useEffect(() => {
    if (!api) return
    let alive = true
    api.get().then((next) => { if (alive) setState(next) }).catch(() => undefined)
    const unsubscribe = api.onState((next) => setState(next))
    return () => { alive = false; unsubscribe() }
  }, [api])

  if (!state || !api) return null

  const actionable = (state.channel === 'auto' && (state.status === 'available' || state.status === 'downloading' || state.status === 'downloaded'))
    || (state.channel === 'manual' && state.status === 'available')
  if (!actionable) return null

  const version = state.version?.replace(/^v/i, '') ?? ''
  /* 关闭按「版本 + 阶段」记忆：下载完成后阶段变化，浮窗再次出现 */
  const key = `${version}:${state.status}`
  if (key === dismissedKey) return null

  const percent = state.status === 'downloading'
    ? Math.max(0, Math.min(100, Math.round(state.progress ?? 0)))
    : state.status === 'downloaded' ? 100 : 0
  const detail = state.status === 'downloaded'
    ? `v${version} 已下载完成，重启后安装`
    : state.status === 'downloading' ? `正在下载 v${version}（${percent}%）` : `发现新版本，准备下载`

  const close = () => setDismissedKey(key)

  return createPortal(
    <div className="update-toast" role="status">
      <div className="update-toast-head">
        <span className="update-toast-dot" aria-hidden="true" />
        <span className="update-toast-title">发现新版本 v{version}</span>
        <button type="button" className="update-toast-close" title="关闭" onClick={close}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </div>
      <p className="update-toast-detail">{detail}</p>
      {(state.status === 'downloading' || state.status === 'downloaded') && (
        <div className="update-toast-progress" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <i style={{ width: `${percent}%` }} />
        </div>
      )}
      <div className="update-toast-actions">
        {state.status === 'downloaded' && (
          <button type="button" className="update-toast-install" onClick={() => { void api.install() }}>立即更新</button>
        )}
        {state.channel === 'manual' && (
          <button type="button" className="update-toast-install" onClick={() => { void api.openRelease() }}>打开发布页</button>
        )}
      </div>
    </div>,
    document.body,
  )
}
