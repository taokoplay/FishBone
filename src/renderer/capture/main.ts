import type {
  CaptureDraft, CaptureItem, CaptureKind, CapturePreloadApi, CaptureState, CloseDraft,
} from '../../shared/capture'

declare global {
  interface Window { fishboneCapture?: CapturePreloadApi }
}

const api = window.fishboneCapture
const root = document.getElementById('app')
if (!root) throw new Error('capture window is missing #app')

const KIND_LABELS: Record<CaptureKind, string> = {
  requirement: '需求',
  bug: 'BUG',
  inspiration: '灵感',
  document: '知识库',
}
const DEFAULT_AUTO_CONFIRM_SECONDS = 5
const CONTENT_MAX_HEIGHT = 220

let state: CaptureState = {
  pending: [],
  collapsed: false,
  theme: window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  autoConfirm: { enabled: true, seconds: DEFAULT_AUTO_CONFIRM_SECONDS },
}
let selectedId: string | undefined
let draft: CaptureDraft | undefined
let closeDraft: CloseDraft | undefined
let renderedId: string | undefined
let busy = false
let error = ''
let autoLabel: HTMLElement | null = null
let autoTimer: number | undefined
let autoRemaining = DEFAULT_AUTO_CONFIRM_SECONDS
let autoSeconds = DEFAULT_AUTO_CONFIRM_SECONDS
let autoItemId: string | undefined
let autoPaused = false
let autoDisabled = false
let resizeFrame = 0

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function applyTheme(value: CaptureState): void {
  document.documentElement.dataset.theme = value.theme
}

function selected(): CaptureItem | undefined {
  return state.pending.find((item) => item.id === selectedId) ?? state.pending[0]
}

function indexOf(item: CaptureItem): number {
  return state.pending.findIndex((row) => row.id === item.id)
}

function syncDraft(item: CaptureItem | undefined): void {
  if (!item) {
    renderedId = undefined
    draft = undefined
    closeDraft = undefined
    return
  }
  if (renderedId === item.id && (draft || closeDraft)) return
  renderedId = item.id
  selectedId = item.id
  if (item.action === 'capture') {
    draft = {
      kind: item.kind,
      title: item.title,
      summary: item.summary,
      project: item.project ?? '',
      docGroup: item.docGroup ?? '',
    }
    closeDraft = undefined
  } else {
    closeDraft = {
      taskId: item.taskId,
      taskQuery: item.taskQuery,
      project: item.project,
      status: item.status ?? 'auto',
      title: item.title,
      summary: item.summary,
    }
    draft = undefined
  }
}

function logo(): HTMLImageElement {
  const image = document.createElement('img')
  image.className = 'logo'
  image.src = './branding/app-icon-dock.png'
  image.alt = 'FishBone'
  return image
}

function kindBadge(item: CaptureItem): HTMLElement {
  const box = el('span', 'kind')
  const dot = el('span', 'dot')
  dot.dataset.kind = item.action === 'close' ? 'close' : item.kind
  box.append(dot, el('span', undefined, item.action === 'close' ? '关闭' : KIND_LABELS[item.kind]))
  return box
}

function head(item: CaptureItem | undefined): HTMLElement {
  const box = el('div', 'head')
  box.append(logo())
  if (item?.source) box.append(el('span', 'credential', item.source))
  const meta = el('div', 'meta')
  if (item) meta.append(kindBadge(item))
  if (item) {
    const project = el('span', 'project', item.project || '默认项目')
    project.title = item.project || '默认项目'
    meta.append(project)
  }
  box.append(meta)
  return box
}

function select(index: number): void {
  const item = state.pending[index]
  if (!item) return
  selectedId = item.id
  renderedId = undefined
  render()
}

function nav(item: CaptureItem): HTMLElement | null {
  if (state.pending.length <= 1) return null
  const box = el('div', 'nav')
  const index = Math.max(0, indexOf(item))
  const prev = el('button', 'nav-button', '‹')
  prev.type = 'button'
  prev.setAttribute('aria-label', '上一条')
  prev.addEventListener('click', () => select(Math.max(0, index - 1)))
  const count = el('span', 'count', `${index + 1}/${state.pending.length}`)
  const next = el('button', 'nav-button', '›')
  next.type = 'button'
  next.setAttribute('aria-label', '下一条')
  next.addEventListener('click', () => select(Math.min(state.pending.length - 1, index + 1)))
  box.append(prev, count, next)
  return box
}

function actions(item: CaptureItem, parent: HTMLElement): void {
  const footer = el('div', 'actions')

  const later = el('button', 'button ghost', '忽略')
  later.type = 'button'
  later.disabled = busy
  later.addEventListener('click', () => { void dismiss(item.id) })
  const save = el('button', 'button primary', busy ? '写入中…' : item.action === 'close' ? '确认关闭' : '确认收录')
  save.type = 'button'
  save.disabled = busy
  save.addEventListener('click', () => { void approve(item.id) })
  footer.append(later, save)

  const pager = nav(item)
  if (pager) footer.append(pager)
  footer.append(el('span', 'spacer'))
  if (item.action === 'capture') footer.append(el('span', 'auto'))
  parent.append(footer)
}

function paintAuto(): void {
  if (!autoLabel) return
  if (!state.autoConfirm.enabled || autoDisabled) {
    autoLabel.textContent = ''
    return
  }
  if (autoPaused) {
    autoLabel.textContent = '编辑中 · 暂停自动确认'
    return
  }
  autoLabel.textContent = autoRemaining > 0
    ? `${autoRemaining} 秒后自动确认`
    : '正在自动确认…'
}

function stopAuto(): void {
  if (autoTimer !== undefined) {
    window.clearInterval(autoTimer)
    autoTimer = undefined
  }
  autoLabel = null
}

function startAuto(item: CaptureItem): void {
  const config = state.autoConfirm
  if (busy || item.action !== 'capture' || autoDisabled || !config.enabled) {
    stopAuto()
    return
  }
  const seconds = Math.max(1, Math.round(config.seconds || DEFAULT_AUTO_CONFIRM_SECONDS))
  if (autoItemId !== item.id || autoSeconds !== seconds) {
    stopAuto()
    autoItemId = item.id
    autoSeconds = seconds
    autoRemaining = seconds
    autoPaused = false
    autoDisabled = false
  }
  autoLabel = root?.querySelector<HTMLElement>('.auto') ?? null
  if (autoTimer !== undefined) {
    paintAuto()
    return
  }
  paintAuto()
  autoTimer = window.setInterval(() => {
    if (autoPaused) return
    autoRemaining -= 1
    paintAuto()
    if (autoRemaining <= 0) {
      stopAuto()
      void approve(item.id)
    }
  }, 1000)
}

function fitContent(content: HTMLTextAreaElement): void {
  content.style.height = 'auto'
  const height = Math.min(content.scrollHeight + 2, CONTENT_MAX_HEIGHT)
  content.style.height = `${height}px`
  content.style.overflowY = content.scrollHeight > CONTENT_MAX_HEIGHT ? 'auto' : 'hidden'
}

function scheduleResize(): void {
  if (resizeFrame) return
  resizeFrame = window.requestAnimationFrame(() => {
    resizeFrame = 0
    const card = document.querySelector<HTMLElement>('.card')
    if (!card || !api) return
    api.resize(Math.ceil(card.getBoundingClientRect().height + 6))
  })
}

function captureBody(item: CaptureItem & { action: 'capture' }): HTMLElement {
  const box = el('div', 'body')
  const content = el('textarea', 'input content')
  content.value = draft?.summary ?? ''
  content.rows = 2
  content.placeholder = '内容'
  content.setAttribute('aria-label', '内容')
  content.addEventListener('input', () => {
    if (draft) draft.summary = content.value
    fitContent(content)
    scheduleResize()
  })
  content.addEventListener('focus', () => {
    autoPaused = true
    paintAuto()
  })
  content.addEventListener('blur', () => {
    if (autoDisabled) return
    autoPaused = false
    autoRemaining = autoSeconds
    paintAuto()
  })
  box.append(content)
  if (error) box.append(el('p', 'error', error))
  actions(item, box)
  window.requestAnimationFrame(() => fitContent(content))
  return box
}

function closeBody(item: CaptureItem & { action: 'close' }): HTMLElement {
  const box = el('div', 'body')
  box.append(el('p', 'subject', closeDraft?.title || item.title || item.taskId || item.taskQuery || '未提供任务'))
  if (closeDraft?.summary) box.append(el('p', 'subject muted', closeDraft.summary))
  if (error) box.append(el('p', 'error', error))
  actions(item, box)
  return box
}

function render(): void {
  if (!root) return
  applyTheme(state)
  stopAuto()
  if (!api) {
    const card = el('div', 'card')
    card.append(el('p', 'error', '收录窗口没有连上主进程，请从 FishBone 里重新打开。'))
    root.replaceChildren(card)
    return
  }
  const item = selected()
  syncDraft(item)
  if (!item) {
    autoItemId = undefined
    root.replaceChildren()
    return
  }
  const card = el('div', 'card')
  card.append(head(item))
  card.append(item.action === 'capture' ? captureBody(item) : closeBody(item))
  root.replaceChildren(card)
  startAuto(item)
  scheduleResize()
}

async function approve(id: string): Promise<void> {
  if (!api || busy) return
  if (draft && !draft.summary.trim()) {
    error = '内容不能为空'
    render()
    return
  }
  stopAuto()
  busy = true
  error = ''
  render()
  const patch = draft
    ? { kind: draft.kind, title: draft.title, summary: draft.summary, project: draft.project, docGroup: draft.docGroup }
    : { status: closeDraft?.status ?? 'auto' }
  const result = await api.approve(id, patch)
  busy = false
  if (!result.ok) {
    error = result.message || '写入失败'
    autoDisabled = true
    render()
  }
}

async function dismiss(id: string): Promise<void> {
  if (!api || busy) return
  stopAuto()
  busy = true
  error = ''
  render()
  await api.dismiss(id)
  busy = false
}

if (api) {
  api.onState((next) => {
    state = { ...next, autoConfirm: next.autoConfirm ?? { enabled: true, seconds: DEFAULT_AUTO_CONFIRM_SECONDS } }
    render()
  })
  void api.get().then((next) => {
    state = { ...next, autoConfirm: next.autoConfirm ?? { enabled: true, seconds: DEFAULT_AUTO_CONFIRM_SECONDS } }
    render()
  })
}
render()
