import React, { useEffect, useRef, useState } from 'react'

export function PetSetting() {
  const api = window.desktopApi?.pet
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const revision = useRef(0)

  useEffect(() => {
    if (!api) return
    const refresh = async () => {
      const current = ++revision.current
      try {
        const value = await api.get()
        if (current === revision.current) { setEnabled(value); setError('') }
      } catch {
        if (current === revision.current) setError('暂时无法读取桌宠状态')
      }
    }
    void refresh()
    window.addEventListener('focus', refresh)
    return () => { revision.current++; window.removeEventListener('focus', refresh) }
  }, [api])

  async function toggle() {
    if (!api || enabled === null || busy) return
    ++revision.current
    setBusy(true)
    try { setEnabled(await api.set(!enabled)); setError('') }
    catch { setError('桌宠状态更新失败，请重试') }
    finally { setBusy(false) }
  }

  return <>
    <div className="set-caption">桌面伙伴</div>
    <div className="set-group"><div className="set-item">
      <div><div className="t">显示 FishBone 桌宠</div>
        <div className="d" role="status">{error || (api ? '轻点招手，按住拖动。可在菜单栏或托盘选择「附近散步」或「跟随鼠标」。' : '请在 FishBone 桌面端开启。')}</div>
      </div>
      <button type="button" role="switch" aria-label="显示 FishBone 桌宠" aria-checked={enabled === true}
        className={`switch${enabled ? ' on' : ''}`} disabled={!api || enabled === null || busy} onClick={toggle}>
        <span className="switch-knob" />
      </button>
    </div></div>
  </>
}
