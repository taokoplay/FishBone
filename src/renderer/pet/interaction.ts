import { WIDTH, HEIGHT, hitCharacter } from './rig'
import { ShakeDetector, type Point } from './shake'
type Gesture = 'tap' | 'lift' | 'drop' | 'dizzy' | 'struggle'
type Input = {
  setHit(hit: boolean): void
  drag(phase: 'press' | 'move' | 'end', x: number, y: number): void
  openMain(): void
  onPointer(handler: (point: Point) => void): () => void
}
declare global { interface Window { petInput?: Input } }

function enable(frame: HTMLElement, input: Input) {
  function hit(x: number, y: number) {
    const bounds = frame.getBoundingClientRect()
    return hitCharacter((x - bounds.left) * WIDTH / bounds.width, (y - bounds.top) * HEIGHT / bounds.height)
  }
  const nearby = new ShakeDetector()
  const dragging = new ShakeDetector()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const isBookmark = (x: number, y: number) => {
    const button = document.querySelector<HTMLButtonElement>('.activity-bookmark')
    if (!button || button.hidden || button.disabled || !button.getClientRects().length || getComputedStyle(button).visibility === 'hidden') return false
    const b = button.getBoundingClientRect()
    return x >= b.left && x < b.right && y >= b.top && y < b.bottom
  }
  const isHead = (x: number, y: number) => {
    const b = frame.getBoundingClientRect()
    // Registered head ellipse excludes the dangling pigtails, sleeves and the waist.
    const headX = ((x - b.left) / b.width - .49) / .32
    const headY = ((y - b.top) / b.height - .26) / .17
    return headX ** 2 + headY ** 2 <= 1
  }
  let active = false
  let press: { id: number; x: number; y: number; moved: boolean; head: boolean } | undefined
  let completedTap: { head: boolean } | undefined
  let previousTap = false
  let discardDragClick = false
  const setHit = (next: boolean) => {
    if (next !== active) { active = next; input.setHit(next) }
  }
  let pointer: Point | undefined
  const hover = (point: Point) => { pointer = point; if (!press) setHit(isBookmark(point.x, point.y) || hit(point.x, point.y)) }
  const gesture = (detail: Gesture) => window.dispatchEvent(new CustomEvent('pet-gesture', { detail }))
  const events = new AbortController()
  const options = { capture: true, signal: events.signal }
  frame.style.pointerEvents = 'auto'
  frame.style.touchAction = 'none'
  const stopPointer = input.onPointer(hover)
  const stopNearby = window.fishbonePet?.onNearbyPointer?.(point => {
    if (document.hidden || press || reduced.matches || !point) { nearby.reset(); return }
    // Distance for recognition is relative to the pet; actual movement uses screen DIP
    // to avoid counting the pet's own drift as a reversal.
    const screenPoint = { x: point.x + window.screenX, y: point.y + window.screenY }
    if (nearby.sample(screenPoint, performance.now())) gesture('dizzy')
  })
  const refreshHit = () => { if (pointer && !press) hover(pointer) }
  window.addEventListener('pet-activity-layout', refreshHit, options)
  window.addEventListener('pet-painted', () => {
    document.body.dataset.petInput = 'ready'
    refreshHit()
  }, options)
  window.addEventListener('mousemove', e => hover({ x: e.clientX, y: e.clientY }), options)
  window.addEventListener('mouseout', e => { if (!press && !e.relatedTarget) { pointer = undefined; setHit(false) } }, options)
  window.addEventListener('pointerdown', e => {
    completedTap = undefined
    discardDragClick = false
    if (e.button !== 0 || press || (e.target instanceof Element && e.target.closest('.activity-bookmark')) ||
        isBookmark(e.clientX, e.clientY) || !hit(e.clientX, e.clientY)) {
      previousTap = false
      return
    }
    e.preventDefault()
    nearby.reset(); dragging.reset()
    setHit(true)
    frame.setPointerCapture(e.pointerId)
    press = { id: e.pointerId, x: e.screenX, y: e.screenY, moved: false, head: isHead(e.clientX, e.clientY) }
    input.drag('press', e.screenX, e.screenY)
  }, options)
  const move = (e: PointerEvent) => {
    if (!press || e.pointerId !== press.id) return
    if (!press.moved) {
      if (Math.hypot(e.screenX - press.x, e.screenY - press.y) < 5) return
      press.moved = true
      gesture('lift')
    }
    if (!reduced.matches && dragging.sample({ x:e.screenX, y:e.screenY }, performance.now())) gesture('struggle')
    input.drag('move', e.screenX, e.screenY)
  }
  window.addEventListener('pointermove', move, options)
  const finish = (e?: PointerEvent, canceled = false) => {
    if (!press || (e && e.pointerId !== press.id)) return
    if (e && !canceled) move(e)
    const state = press
    press = undefined
    input.drag('end', e?.screenX ?? state.x, e?.screenY ?? state.y)
    if (state.moved) gesture('drop')
    discardDragClick = state.moved || canceled
    const hitAtRelease = !!e && !canceled && hit(e.clientX, e.clientY)
    const bookmarkAtRelease = !!e && !canceled && isBookmark(e.clientX, e.clientY)
    if (!state.moved && hitAtRelease && !bookmarkAtRelease) completedTap = { head: state.head }
    else previousTap = false
    dragging.reset(); nearby.reset()
    if (frame.hasPointerCapture(state.id)) frame.releasePointerCapture(state.id)
    setHit(hitAtRelease || bookmarkAtRelease)
  }
  window.addEventListener('pointerup', e => finish(e), options)
  window.addEventListener('pointercancel', e => finish(e, true), options)
  window.addEventListener('lostpointercapture', e => finish(e, true), options)
  window.addEventListener('click', event => {
    if (!event.isTrusted || event.button !== 0) return
    if (discardDragClick && event.detail > 0) {
      discardDragClick = false
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    const tap = completedTap
    // Chromium supplies the native click count after the pointer gesture completes.
    completedTap = undefined
    const open = tap && previousTap && event.detail === 2
    previousTap = Boolean(tap && event.detail === 1)
    if (open) input.openMain()
    else if (tap && event.detail === 1) {
      gesture('tap')
      if (tap.head) window.dispatchEvent(new Event('pet-head-tap'))
    }
  }, options)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { finish(undefined, true); completedTap = undefined; previousTap = false; setHit(false) }
  }, options)
  window.addEventListener('pagehide', () => {
    finish(undefined, true); setHit(false); stopPointer(); stopNearby?.(); events.abort()
  }, { once: true })
  if (document.body.dataset.rig && document.body.dataset.engine) document.body.dataset.petInput = 'ready'
}

function start() {
  const frame = document.querySelector('main')
  if (frame && window.petInput) enable(frame, window.petInput)
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
else start()
export {}
