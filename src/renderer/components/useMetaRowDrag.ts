import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { flushSync } from 'react-dom'
import { projectsT as t } from '../messages/projects'
import { toast } from './common/Toast'
import type { MetaGroup } from './ProjectMetaCard'

export interface RowPosition { group: number; row: number }
export type DragPosition = RowPosition | { group: number; row?: never }

/** gap 是拖动前的组间位置；往下移动时，原分组移除后位置前移一格。 */
export function moveMetaGroup(groups: MetaGroup[], from: number, gap: number) {
  if (!groups[from] || gap < 0 || gap > groups.length) return null
  const group = gap > from ? gap - 1 : gap
  if (group === from) return null
  const next = groups.slice()
  next.splice(from, 1)
  next.splice(group, 0, groups[from])
  return { groups: next, position: { group } }
}

/** Destination is a gap in the original list. Group -1 creates the ungrouped section. */
export function moveMetaRow(groups: MetaGroup[], from: RowPosition, to: RowPosition) {
  const source = groups[from.group]
  const field = source?.rows[from.row]
  const createPlain = to.group === -1 && !groups.some(group => !group.name.trim())
  const target = createPlain ? { name: '', rows: [] } : groups[to.group]
  if (!field || !target || to.row < 0 || to.row > target.rows.length) return null
  const same = source === target
  let index = same && from.row < to.row ? to.row - 1 : to.row
  if (same && index === from.row) return null
  const key = field.key.trim()
  if (!same && key) {
    if (target.rows.some(item => item.key.trim() === key)) return { error: 'duplicateFieldName' as const }
    if (!target.name.trim() && groups.some(group => group.name.trim() === key)) return { error: 'groupNameConflict' as const }
  }

  const remaining = source.rows.filter((_, i) => i !== from.row)
  const rows = same ? remaining : [...target.rows]
  // A newly added group starts with a single empty editor, not a real field.
  if (!same && rows.length === 1 && !rows[0].key && !rows[0].value) {
    rows.length = 0
    index = 0
  }
  rows.splice(index, 0, field)
  const next = [...groups]
  next[from.group] = { ...source, rows: remaining }
  if (createPlain) next.unshift({ name: '', rows })
  else next[to.group] = { ...target, rows }
  return { groups: next, position: { group: createPlain ? 0 : to.group, row: index } }
}

type Move = { groups: MetaGroup[]; position: DragPosition; error?: never }
  | { error: 'duplicateFieldName' | 'groupNameConflict' } | null

/** 按原列表的中线找插入位置，元素之间的留白也能接收拖放。 */
function gapAt(list: NodeListOf<HTMLElement>, y: number) {
  for (let i = 0; i < list.length; i++) {
    const rect = list[i].getBoundingClientRect()
    if (y < rect.top + rect.height / 2) return i
  }
  return list.length
}

/** 拖影使用当前表单的显示值和布局，不挂载第二套可编辑控件。 */
function createDragPreview(source: HTMLElement, rect: DOMRect) {
  const preview = source.cloneNode(true) as HTMLElement
  preview.classList.add('dash-meta-drag-preview')
  preview.removeAttribute('data-meta-group')
  preview.inert = true
  preview.setAttribute('aria-hidden', 'true')
  preview.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'))
  preview.querySelectorAll('[aria-describedby]').forEach(el => el.removeAttribute('aria-describedby'))
  preview.style.width = `${rect.width}px`
  preview.style.height = `${rect.height}px`
  const inputs = source.querySelectorAll('input')
  preview.querySelectorAll('input').forEach((input, index) => { input.value = inputs[index].value })

  // 插入线跟随目标间隙，拖影跟随抓取点。
  const line = document.createElement('div')
  line.className = 'dash-meta-drop-line'
  line.setAttribute('aria-hidden', 'true')
  document.body.append(preview, line)
  return { preview, line }
}

/** Keep tracking local to the gesture; only commit the draft once, on pointerup. */
export function useMetaRowDrag(groups: MetaGroup[], onMove: (next: MetaGroup[], at: DragPosition) => void) {
  const cancel = useRef<(() => void) | null>(null)
  const settle = useRef<(() => void) | null>(null)
  useLayoutEffect(() => () => cancel.current?.(), [groups])
  useLayoutEffect(() => () => settle.current?.(), [])

  function commit(move: Move) {
    if (!move) return
    if (move.error) toast(t(move.error))
    else onMove(move.groups, move.position)
  }

  function step(from: DragPosition, direction: -1 | 1) {
    if (cancel.current) return
    if (from.row === undefined) {
      commit(moveMetaGroup(groups, from.group, from.group + (direction > 0 ? 2 : -1)))
      return
    }
    const row = from.row + direction
    if (row < 0) {
      const prev = groups[from.group - 1]
      commit(moveMetaRow(groups, from, { group: from.group - 1, row: prev?.rows.length ?? 0 }))
    } else if (row >= groups[from.group].rows.length) {
      commit(moveMetaRow(groups, from, { group: from.group + 1, row: 0 }))
    } else {
      commit(moveMetaRow(groups, from, { group: from.group, row: direction > 0 ? row + 1 : row }))
    }
  }

  function begin(event: ReactPointerEvent<HTMLButtonElement>, from: DragPosition) {
    if (event.button !== 0 || !event.isPrimary || cancel.current) return
    settle.current?.()
    const handle: HTMLButtonElement = event.currentTarget
    const source = handle.closest<HTMLElement>(from.row === undefined ? '.dash-meta-group' : '.dash-meta-row')
    const editor = handle.closest<HTMLElement>('.dash-meta-edit')
    const scroller = handle.closest<HTMLElement>('.modal-body')
    if (!source || !editor || !scroller) return
    event.preventDefault()
    handle.focus({ preventScroll: true })
    const { pointerId, clientX: startX, clientY: startY } = event
    const rect = source.getBoundingClientRect()
    const offsetX = startX - rect.left, offsetY = startY - rect.top
    handle.setPointerCapture(pointerId)
    const controller = new AbortController()
    const { signal } = controller
    let x = startX, y = startY, frame = 0
    let overlay: ReturnType<typeof createDragPreview> | null = null
    let marked: HTMLElement | null = null
    let section: HTMLElement | null = null
    let groupGap = -1
    let move: Move = null
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false

    function clearTarget() {
      marked?.classList.remove('meta-insert-after', 'meta-group-before', 'meta-group-after')
      section?.classList.remove('meta-drop-target', 'meta-drop-blocked')
      groupGap = -1
      marked = section = move = null
    }

    const locate = () => {
      const element = document.elementFromPoint(x, y)
      if (!element || !editor.contains(element)) { clearTarget(); return }
      if (from.row === undefined) {
        const list = editor.querySelectorAll<HTMLElement>('.dash-meta-group')
        const gap = gapAt(list, y)
        if (gap === groupGap) return
        clearTarget()
        groupGap = gap
        move = moveMetaGroup(groups, from.group, gap)
        if (!move) return
        marked = list[gap] ?? list[list.length - 1]
        marked.classList.add(gap === list.length ? 'meta-group-after' : 'meta-group-before')
        return
      }
      const hit = element.closest<HTMLElement>('[data-meta-group]')
      if (!hit) { clearTarget(); return }
      const group = Number(hit.dataset.metaGroup)
      const list = hit.querySelectorAll<HTMLElement>('.dash-meta-row')
      const row = gapAt(list, y)
      const after = row ? list[row - 1] : hit.querySelector<HTMLElement>('.dash-meta-group-head')
      if (section === hit && marked === after) return
      clearTarget()
      section = hit
      marked = after
      move = moveMetaRow(groups, from, { group, row })
      if (!move) return
      hit.classList.add(move.error ? 'meta-drop-blocked' : 'meta-drop-target')
      if (!move.error) marked?.classList.add('meta-insert-after')
    }

    const paint = () => {
      frame = 0
      if (!overlay) return
      const { preview, line } = overlay
      const bounds = scroller.getBoundingClientRect()
      if (x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom) {
        const edge = Math.max(0, y - bounds.bottom + 36) - Math.max(0, bounds.top + 36 - y)
        const before = scroller.scrollTop
        if (edge) scroller.scrollTop += edge / 3
        if (before !== scroller.scrollTop) frame = requestAnimationFrame(paint)
      }
      locate()
      const left = Math.max(0, Math.min(x - offsetX, window.innerWidth - rect.width))
      const top = rect.height > window.innerHeight ? y - offsetY : Math.max(0, Math.min(y - offsetY, window.innerHeight - rect.height))
      preview.style.translate = `${left}px ${top}px`
      preview.classList.toggle('blocked', Boolean(move?.error))
      if (marked && move && !move.error) {
        const target = marked.getBoundingClientRect()
        const edge = marked.classList.contains('meta-group-before') ? target.top - 4
          : marked.classList.contains('meta-group-after') ? target.bottom : target.bottom + 4
        line.hidden = edge < bounds.top || edge > bounds.bottom
        if (!line.hidden) {
          const extension = 12
          line.style.width = `${target.width + 2 * extension}px`
          line.style.transform = `translate3d(${target.left - extension}px, ${edge - 1}px, 0)`
        }
      } else line.hidden = true
    }

    const finish = (keepPreview = false) => {
      controller.abort()
      cancelAnimationFrame(frame)
      if (!keepPreview) overlay?.preview.remove()
      overlay?.line.remove()
      source.classList.remove('meta-drag-source')
      clearTarget()
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId)
      cancel.current = null
    }

    cancel.current = finish
    handle.addEventListener('pointermove', e => {
      if (e.pointerId !== pointerId) return
      x = e.clientX; y = e.clientY
      if (!overlay) {
        if (Math.hypot(x - startX, y - startY) < 4) return
        overlay = createDragPreview(source, rect)
        source.classList.add('meta-drag-source')
        if (!reducedMotion) requestAnimationFrame(() => overlay?.preview.classList.add('lifted'))
        paint()
        return
      }
      if (!frame) frame = requestAnimationFrame(paint)
    }, { signal })
    handle.addEventListener('pointerup', e => {
      if (e.pointerId !== pointerId) return
      x = e.clientX; y = e.clientY
      if (overlay) locate()
      const result = move
      const previewEl = overlay?.preview ?? null
      const origin = previewEl?.getBoundingClientRect() ?? null
      const animate = Boolean(result && !result.error && previewEl && origin && !reducedMotion)
      finish(animate)
      if (animate && previewEl && origin && result && !result.error) {
        /* 先把新顺序提交到 DOM，量到真实落点，再从松手处滑到目标位置。 */
        flushSync(() => onMove(result.groups, result.position))
        const groupEl = editor.querySelectorAll<HTMLElement>('.dash-meta-group')[result.position.group]
        const target = result.position.row === undefined
          ? groupEl
          : groupEl?.querySelectorAll<HTMLElement>('.dash-meta-row')[result.position.row]
        if (!target) { previewEl.remove(); return }
        const to = target.getBoundingClientRect()
        target.classList.add('meta-settle-target')
        previewEl.classList.remove('lifted')
        let stopped = false
        const cleanup = () => {
          if (stopped) return
          stopped = true
          previewEl.remove()
          target.classList.remove('meta-settle-target')
          if (settle.current === stop) settle.current = null
        }
        const animation = previewEl.animate([
          { translate: previewEl.style.translate || `${origin.left}px ${origin.top}px` },
          { translate: `${to.left}px ${to.top}px` },
        ], { duration: 190, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'forwards' })
        const stop = () => { animation.cancel(); cleanup() }
        settle.current = stop
        animation.finished.then(cleanup, () => undefined)
      } else {
        previewEl?.remove()
        commit(result)
      }
    }, { signal })
    for (const type of ['pointercancel', 'lostpointercapture'] as const) {
      handle.addEventListener(type, e => { if (e.pointerId === pointerId) finish() }, { signal })
    }
    window.addEventListener('blur', () => finish(), { signal })
    window.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      finish()
    }, { capture: true, signal })
  }

  return { begin, step }
}
