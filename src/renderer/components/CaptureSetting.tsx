import { useEffect, useState } from 'react'
import type { CaptureAutoConfirm } from '../../shared/capture'

const SECOND_OPTIONS = [3, 5, 8, 10] as const

/** Settings → General → Agent 收录：自动确认开关与倒计时秒数。 */
export function CaptureSetting() {
  const api = window.desktopApi?.capture
  const [settings, setSettings] = useState<CaptureAutoConfirm | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!api) return
    let alive = true
    void api.getSettings()
      .then((next) => { if (alive) setSettings(next) })
      .catch(() => { if (alive) setError('暂时无法读取收录设置') })
    return () => { alive = false }
  }, [api])

  async function update(patch: Partial<CaptureAutoConfirm>): Promise<void> {
    if (!api || busy || !settings) return
    setBusy(true)
    setError('')
    try {
      setSettings(await api.setSettings(patch))
    } catch {
      setError('收录设置更新失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  const enabled = settings?.enabled ?? true
  const seconds = settings?.seconds ?? 5
  const options = [...new Set([...SECOND_OPTIONS, seconds])].sort((left, right) => left - right)

  return (
    <>
      <div className="set-caption">Agent 收录</div>
      <div className="set-group">
        <div className="set-item">
          <div>
            <div className="t">自动确认收录</div>
            <div className="d">
              {api
                ? 'Agent 提交后，右上角确认卡在倒计时结束时自动写入；关闭后需要手动点「确认收录」。'
                : '请在 FishBone 桌面端开启。'}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="自动确认收录"
            aria-checked={enabled}
            className={`switch${enabled ? ' on' : ''}`}
            disabled={!api || settings === null || busy}
            onClick={() => { void update({ enabled: !enabled }) }}
          >
            <span className="switch-knob" />
          </button>
        </div>
        <div className="set-item">
          <div>
            <div className="t">自动确认倒计时</div>
            <div className="d">到点后自动写入；编辑内容时暂停，失焦后重新计时。</div>
          </div>
          <div className="task-tabs" role="group" aria-label="自动确认秒数">
            {options.map((value) => (
              <button
                key={value}
                type="button"
                className={seconds === value ? 'active' : undefined}
                aria-pressed={seconds === value}
                disabled={!api || settings === null || busy || !enabled}
                onClick={() => { void update({ seconds: value }) }}
              >
                {value} 秒
              </button>
            ))}
          </div>
        </div>
        {error ? (
          <div className="set-item">
            <div className="d" role="alert">{error}</div>
          </div>
        ) : null}
      </div>
    </>
  )
}
