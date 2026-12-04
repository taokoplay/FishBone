import React, { useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'

import { feedbackIssue, feedbackLimits } from '../../shared/feedback-validation'
import { Modal } from './Modal'
import { Switch } from './common/ui'

type Service = NonNullable<Window['desktopApi']>['taokoplay']
const website = 'https://www.taokoplay.com'

export function OfficialWebsite() {
  const [error, setError] = useState('')
  async function openWebsite() {
    setError('')
    try {
      const result = await window.desktopApi?.app.openUrl(website)
      if (!result || 'error' in result) setError('无法打开官网，请稍后重试。')
    } catch { setError('无法打开官网，请稍后重试。') }
  }
  return <div className="set-item">
    <div><div className="t">官网</div>{error && <p role="alert">{error}</p>}</div>
    <button type="button" className="set-btn" onClick={openWebsite}>打开官网</button>
  </div>
}

function Feedback({ service }: { service: Service }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [content, setContent] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [showThanks, setShowThanks] = useState(false)

  useEffect(() => {
    if (!showThanks) return
    const timer = window.setTimeout(() => setShowThanks(false), 3000)
    return () => window.clearTimeout(timer)
  }, [showThanks])

  const issue = feedbackIssue(content, name, email)
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy || Boolean(issue)) return
    setBusy(true); setStatus('')
    try {
      await service.feedback({authorName: name.trim(), authorEmail: email.trim() || undefined, content: content.trim()})
      setOpen(false)
      setShowThanks(true)
      setContent(''); setName(''); setEmail('')
    } catch { setStatus('未能确认发送结果。你的草稿仍在此处。') }
    finally { setBusy(false) }
  }
  return <><div className="set-caption">意见反馈</div>
    <div className="set-group"><div className="set-item">
      <div className="t">问题与建议</div>
      <button className="set-btn" onClick={() => { setShowThanks(false); setStatus(''); setOpen(true) }}>填写反馈</button>
    </div></div>
    {createPortal(
      <div className={showThanks ? 'feedback-toast' : undefined} role="status">
        {showThanks && '感谢您的反馈'}
      </div>,
      document.body,
    )}
    <Modal open={open} title="意见反馈" closable={!busy} onClose={() => { if (!busy) { setOpen(false); setStatus('') } }}>
    <form className="tp-form" onSubmit={submit}>
    <div className="field">
      <label htmlFor="feedback-content">反馈内容</label>
      <textarea id="feedback-content" autoFocus required aria-describedby="feedback-hint" maxLength={feedbackLimits.maxContent} disabled={busy} value={content} onChange={e => setContent(e.target.value)} rows={4}/>
      <small id="feedback-hint" className="hint">{content.trim() && issue ? issue : `反馈内容需 ${feedbackLimits.minContent}–${feedbackLimits.maxContent} 个字符`}</small>
    </div>
    <div className="field">
      <label htmlFor="feedback-name">称呼（可用昵称）</label>
      <input id="feedback-name" required maxLength={feedbackLimits.maxName} disabled={busy} value={name} onChange={e => setName(e.target.value)}/>
    </div>
    <div className="field">
      <label htmlFor="feedback-email">邮箱（选填）</label>
      <input id="feedback-email" type="email" maxLength={254} disabled={busy} value={email} onChange={e => setEmail(e.target.value)}/>
    </div>
    <div className="modal-actions"><button type="submit" className="btn-primary" disabled={busy || Boolean(issue)}>{busy ? '发送中…' : '发送反馈'}</button></div>
    {status && <p role="status">{status}</p>}
  </form></Modal></>
}

export function UsageReportingSettings() {
  const service = window.desktopApi?.taokoplay
  const titleId = useId()
  const descriptionId = useId()
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [readAttempt, setReadAttempt] = useState(0)

  useEffect(() => {
    if (!service) return
    let active = true
    service.reportingEnabled().then((value) => {
      if (active) setEnabled(value)
    }).catch(() => {
      if (active) setError('无法读取统计设置。')
    })
    return () => { active = false }
  }, [service, readAttempt])

  async function save(next: boolean) {
    if (!service || saving) return
    setSaving(true)
    setError('')
    try {
      setEnabled(await service.setReportingEnabled(next))
    } catch {
      setError('未能确认设置已保存，请重试。')
      setEnabled(await service.reportingEnabled().catch(() => null))
    } finally {
      setSaving(false)
    }
  }

  if (!service) return null
  return <>
    <div className="set-caption">隐私</div>
    <div className="set-group">
      <div className="set-item">
        <div>
          <div className="t" id={titleId}>发送使用统计</div>
          <div className="d" id={descriptionId}>
            开启后，FishBone 会向 TaokoPlay 发送启动记录、前台使用时长、随机安装标识、机型、系统和应用版本。服务端可根据 IP 估算所在国家或地区。
          </div>
          {error && <div className="d" role="alert">{error}</div>}
        </div>
        {enabled !== null ? (
          <Switch checked={enabled} disabled={saving} onChange={save} aria-labelledby={titleId} aria-describedby={descriptionId} />
        ) : error ? (
          <button type="button" className="set-btn" onClick={() => { setError(''); setReadAttempt((attempt) => attempt + 1) }}>重试</button>
        ) : <span className="d" role="status">读取中…</span>}
      </div>
    </div>
  </>
}

export function TaokoPlaySettings() {
  const service = window.desktopApi?.taokoplay
  return <div className="tp-settings">{service ? <Feedback service={service}/> : <p role="status">当前运行环境无法连接桌面服务。</p>}</div>
}
