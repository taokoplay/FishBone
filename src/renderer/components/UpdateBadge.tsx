import { useEffect, useState } from 'react'
import type { UpdateState } from '../../shared/desktop-api'

/**
 * 顶栏更新指示：
 * - 检测到新版本 → 绿色「新版本」标签，主进程自动下载并实时显示进度
 * - 下载完成 → 变成「立即更新」按钮，用户点击后才重启安装
 * - 未签名/手动渠道 → 只显示「新版本」标签，点击打开发布页
 */
export function UpdateBadge() {
  const api = window.desktopApi?.updater
  const [state, setState] = useState<UpdateState | null>(null)

  useEffect(() => {
    if (!api) return
    let alive = true
    api.get().then((next) => { if (alive) setState(next) }).catch(() => undefined)
    const unsubscribe = api.onState((next) => setState(next))
    return () => { alive = false; unsubscribe() }
  }, [api])

  if (!state) return null
  const version = state.version ? state.version.replace(/^v/i, '') : ''

  if (state.channel === 'manual') {
    if (state.status !== 'available') return null
    return (
      <button
        type="button"
        className="topbar-update-badge"
        title={`发现新版本 v${version}，点击打开发布页`}
        onClick={() => { void api?.openRelease() }}
      >新版本</button>
    )
  }

  if (state.channel !== 'auto') return null

  if (state.status === 'downloaded') {
    return (
      <button
        type="button"
        className="topbar-update-badge action"
        title={`v${version} 已下载，点击立即更新并重启`}
        onClick={() => { void api?.install() }}
      >立即更新</button>
    )
  }

  if (state.status !== 'available' && state.status !== 'downloading') return null
  const percent = state.status === 'downloading'
    ? Math.max(0, Math.min(100, Math.round(state.progress ?? 0)))
    : 0

  return (
    <span
      className={`topbar-update-badge${state.status === 'downloading' ? ' downloading' : ''}`}
      role="status"
      title={state.status === 'downloading'
        ? `发现新版本 v${version}，正在下载 ${percent}%`
        : `发现新版本 v${version}，准备下载`}
    >
      新版本
      {state.status === 'downloading' && <em>{percent}%</em>}
      <i style={{ width: `${percent}%` }} aria-hidden="true" />
    </span>
  )
}
