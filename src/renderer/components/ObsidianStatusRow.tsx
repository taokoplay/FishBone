import { useEffect, useState } from 'react'

type Detection = 'checking' | 'installed' | 'not-detected' | 'failed'

const statusLabels: Record<Detection, string> = {
  checking: '正在检测…',
  installed: '已检测到 Obsidian',
  'not-detected': '未检测到 Obsidian',
  failed: '检测失败，可重新检测',
}

export function ObsidianStatusRow() {
  const [status, setStatus] = useState<Detection>('checking')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const vault = window.desktopApi?.vault
    if (!vault?.obsidianStatus) {
      setStatus('failed')
      return
    }
    let current = true
    vault.obsidianStatus().then(result => {
      if (current) setStatus(result.installed ? 'installed' : 'not-detected')
    }).catch(() => {
      if (current) setStatus('failed')
    })
    return () => { current = false }
  }, [attempt])

  return (
    <div className="set-item">
      <div>
        <div className="t">Obsidian 检测</div>
        <div className="d" role="status">{statusLabels[status]}</div>
        {status === 'not-detected' && <div className="d">仍可在 FishBone 中使用知识库。安装后可在 Obsidian 中打开文档。</div>}
      </div>
      <button type="button" className="set-btn" disabled={status === 'checking'} onClick={() => {
        setStatus('checking')
        setAttempt(value => value + 1)
      }}>重新检测</button>
    </div>
  )
}
