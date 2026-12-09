import { IconCloudDownload, IconRefresh, IconRocket } from '@tabler/icons-react'
import { useEffect, useState } from 'react'
import type { UpdateState } from '../../../shared/desktop-api'

/**
 * 首页标题行右侧的更新入口，与顶栏「新版本」标签共用同一份主进程状态：
 * - 已是最新 → 灰字「已是最新 vX.Y.Z」，不打扰
 * - 有新版本（auto 渠道）→ 下载中显示进度，下载完变「立即更新」
 * - 有新版本（未签名 macOS）→ 点击打开发布页
 * - 检查中 / 失败 → 灰字，失败可点击重试
 * - 商店 / 开发模式 → 不渲染
 *
 * 进入首页时主动检查一次（主进程按 10 分钟去重），之后每小时定时检查由主进程负责。
 */
export function CockpitUpdateStatus() {
  const api = window.desktopApi?.updater
  const [state, setState] = useState<UpdateState | null>(null)

  useEffect(() => {
    if (!api) return
    let alive = true
    api.get().then((next) => { if (alive) setState(next) }).catch(() => undefined)
    /* 首页是用户停留最久的一页：进来就查一次，不等启动 8 秒那次 */
    api.checkIfStale().then((next) => { if (alive) setState(next) }).catch(() => undefined)
    const unsubscribe = api.onState((next) => { if (alive) setState(next) })
    return () => { alive = false; unsubscribe() }
  }, [api])

  if (!state || (state.channel !== 'auto' && state.channel !== 'manual')) return null
  const version = state.version ? state.version.replace(/^v/i, '') : ''

  if (state.channel === 'manual') {
    if (state.status === 'available') {
      return (
        <button
          type="button"
          className="cockpit-update available"
          title={`发现新版本 v${version}，点击打开发布页`}
          onClick={() => { void api?.openRelease() }}
        >
          <IconCloudDownload size={15} stroke={1.8} aria-hidden="true" />
          新版本 v{version}
        </button>
      )
    }
    return <UpdateQuiet state={state} version={version} />
  }

  if (state.status === 'downloaded') {
    return (
      <button
        type="button"
        className="cockpit-update ready"
        title={`v${version} 已下载，点击立即更新并重启`}
        onClick={() => { void api?.install() }}
      >
        <IconRocket size={15} stroke={1.8} aria-hidden="true" />
        立即更新
      </button>
    )
  }

  if (state.status === 'available' || state.status === 'downloading') {
    const percent = state.status === 'downloading' ? Math.max(0, Math.min(100, Math.round(state.progress ?? 0))) : 0
    return (
      <button
        type="button"
        className="cockpit-update available"
        title={state.status === 'downloading' ? `新版本 v${version} 正在下载 ${percent}%` : `新版本 v${version}，准备下载`}
        onClick={() => { void api?.download() }}
      >
        <IconCloudDownload size={15} stroke={1.8} aria-hidden="true" />
        新版本 v{version}
        {state.status === 'downloading' && <em>{percent}%</em>}
      </button>
    )
  }

  return <UpdateQuiet state={state} version={version} />
}

/** 没有新版本时的低调状态：已是最新 / 检查中 / 失败可重试 */
function UpdateQuiet({ state, version }: { state: UpdateState; version: string }) {
  const api = window.desktopApi?.updater
  if (state.status === 'checking') {
    return <span className="cockpit-update quiet" role="status">正在检查更新…</span>
  }
  if (state.status === 'error') {
    return (
      <button
        type="button"
        className="cockpit-update quiet error"
        title={state.message ?? '检查更新失败，点击重试'}
        onClick={() => { void api?.check() }}
      >
        <IconRefresh size={14} stroke={1.8} aria-hidden="true" />
        检查更新失败
      </button>
    )
  }
  return (
    <span className="cockpit-update quiet" title={`当前 v${state.currentVersion}，每小时自动检查一次`}>
      已是最新 v{state.currentVersion}
    </span>
  )
}
