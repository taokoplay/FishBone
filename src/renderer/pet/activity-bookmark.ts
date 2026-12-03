import type { ActivityItem, ActivitySnapshot } from '../../shared/activity'

type State = 'read' | 'write' | 'attention' | 'idle'
declare global {
  interface Window { petActivity?: {
    get(): Promise<ActivitySnapshot>
    onChange(cb: (snapshot: ActivitySnapshot) => void): () => void
    open(): Promise<unknown>
  } }
}
const button = document.querySelector<HTMLButtonElement>('.activity-bookmark')!
const message = button.querySelector('span')!
const api = window.petActivity
const opened = Date.now()
let cursor = -1
let current: ActivitySnapshot | undefined
let timer: number | undefined
let baseline = true
// Accumulate terminal operations only while this window is watching. Reopening the
// pet shows in-flight work, while the panel keeps past work available on demand.
const batch = new Map<string, ActivityItem>()
let lastTerminal = 0
let shownAt = 0
let summary = ''
let issue = false
let receiptUntil = 0
let held = false

let notifiedDomain: string | undefined
function paint(state: State, text = '') {
  const domain = document.body.dataset.workDomain
  if (document.body.dataset.workState !== state || domain !== notifiedDomain) {
    notifiedDomain = domain
    document.body.dataset.workState = state
    window.dispatchEvent(new CustomEvent('pet-work-state', { detail: state }))
  }
  const changed = message.textContent !== text || button.hidden === !!text
  button.hidden = !text
  button.dataset.state = state
  message.textContent = text
  button.title = `${text} · 查看项目活动`
  if (changed) window.dispatchEvent(new Event('pet-activity-layout'))
}
function summarize(items: ActivityItem[]) {
  const projects = new Set(items.map(row => row.projectId))
  if (projects.size > 1) return `${projects.size} 个项目有活动`
  const trouble = items.filter(row => row.phase !== 'succeeded')
  const ok = items.filter(row => row.phase === 'succeeded')
  const docs = ok.filter(row => row.subject === 'document')
  const resources = new Set(docs.map(row => row.resourceKey ?? row.id)).size
  const hasVersion = ok.some(row => row.subject === 'version' && row.action === 'create')
  const vault = ok.find(row => row.subject === 'vault')
  const label = resources ? `文档变更 ${resources} 篇` : hasVersion ? '已创建规划版本' : vault ? (vault.action === 'bind' ? '知识库已连接' : '知识库已创建') : ok.some(row => row.domain === 'knowledge') ? '知识库已更新' : ok.length ? `${ok.length} 项操作已完成` : ''
  return [label, trouble.length ? `${trouble.length} 项待查看` : ''].filter(Boolean).join(' · ')
}
function redraw() {
  clearTimeout(timer)
  const now = Date.now(), active = current?.active ?? []
  const writes = active.filter(row => row.action !== 'read')
  const long = (rows: ActivityItem[], ms: number) => rows.filter(row => now - row.startedAt >= ms)
  const visible = long(writes, 400), reads = long(active.filter(row => row.action === 'read'), 600)
  if (visible.length) {
    const row = visible.find(item => item.domain === 'knowledge') ?? visible[0]
    document.body.dataset.workDomain = row.domain
    let label = row.subject === 'vault' ? row.action === 'bind' ? '正在连接知识库' : '正在创建知识库' : row.domain === 'knowledge' ? '知识库正在更新' : row.subject === 'version' && row.action === 'create' ? '正在创建版本' : '正在写入项目'
    if (writes.length > 1) label += ` · ${writes.length} 项`
    paint('write', label)
  } else if (!writes.length && now < receiptUntil) {
    document.body.dataset.workDomain = 'knowledge'
    paint('write', '知识库已更新')
  } else if (!writes.length && reads.length) {
    document.body.dataset.workDomain = reads[0].domain
    paint('read', '正在读取项目')
  } else if (batch.size && !writes.length && now - lastTerminal >= 2000 && !held) {
    const rows = [...batch.values()]; summary = summarize(rows); issue = rows.some(row => row.phase !== 'succeeded'); shownAt = now; batch.clear()
    paint(issue ? 'attention' : 'idle', summary)
  } else if (summary && now - shownAt < 6000) paint(issue ? 'attention' : 'idle', summary)
  else paint('idle')
  // Sleep when idle. Advance only at the next relevant deadline.
  const deadlines = active.map(row => row.startedAt + (row.action === 'read' ? 600 : 400))
  if (batch.size && !writes.length && !held) deadlines.push(lastTerminal + 2000)
  if (receiptUntil > now) deadlines.push(receiptUntil)
  if (summary) deadlines.push(shownAt + 6000)
  const next = Math.min(...deadlines.filter(t => t > now))
  if (Number.isFinite(next)) timer = window.setTimeout(redraw, Math.max(20, next - now + 1))
}
let lastSeen = new Map<string, string>()
function accept(snapshot: ActivitySnapshot) {
  if (snapshot.cursor < cursor) return
  cursor = snapshot.cursor
  for (const item of snapshot.recent) {
    if (item.action === 'read' || item.updatedAt < opened || lastSeen.get(item.id) === item.phase) continue
    if (item.source === 'gui' && item.phase === 'succeeded' && ['task','inspiration'].includes(item.domain)) continue
    if (!baseline || item.startedAt >= opened) {
      if (item.domain === 'knowledge' && item.phase === 'succeeded') receiptUntil = Date.now() + 1800
      batch.set(item.id, item); lastTerminal = Math.max(lastTerminal, item.updatedAt)
    }
  }
  baseline = false
  lastSeen = new Map(snapshot.recent.map(row => [row.id, row.phase]))
  current = snapshot
  redraw()
}
const unsubscribe = api?.onChange(accept)
void api?.get().then(accept).catch(() => {})
button.addEventListener('click', () => { void api?.open().catch(() => {}) })
window.addEventListener('pet-gesture', (event) => {
  const gesture = (event as CustomEvent).detail
  if (gesture === 'lift' || gesture === 'drop') { held = gesture === 'lift'; redraw() }
})
const feedbackObserver = new MutationObserver(() => window.dispatchEvent(new Event('pet-activity-layout')))
feedbackObserver.observe(document.body, { attributes: true, attributeFilter: ['data-feedback'] })
window.addEventListener('pagehide', () => { feedbackObserver.disconnect(); clearTimeout(timer); unsubscribe?.() }, { once: true })
