import { WIDTH, HEIGHT, hitCharacter } from './rig'
type Point = { x: number; y: number }
type Gesture = 'tap' | 'lift' | 'drop'
type Input = {
  setHit(hit: boolean): void
  drag(phase: 'press' | 'move' | 'end', x: number, y: number): void
  onPointer(handler: (point: Point) => void): () => void
}
declare global { interface Window { petInput?: Input } }

function enable(frame: HTMLElement, input: Input) {
  function hit(x: number, y: number) {
    const bounds = frame.getBoundingClientRect()
    return hitCharacter((x - bounds.left) * WIDTH / bounds.width, (y - bounds.top) * HEIGHT / bounds.height)
  }
  let active = false
  let press: { id: number; x: number; y: number; moved: boolean } | undefined
  const setHit = (next: boolean) => {
    if (next !== active) { active = next; input.setHit(next) }
  }
  let pointer: Point | undefined
  const hover = (point: Point) => { pointer = point; if (!press) setHit(hit(point.x, point.y)) }
  const gesture = (detail: Gesture) => window.dispatchEvent(new CustomEvent('pet-gesture', { detail }))
  const events = new AbortController()
  const options = { capture: true, signal: events.signal }
  frame.style.pointerEvents = 'auto'
  frame.style.touchAction = 'none'
  const stopPointer = input.onPointer(hover)
  window.addEventListener('pet-painted', () => {
    document.body.dataset.petInput = 'ready'
    if (pointer && !press) setHit(hit(pointer.x, pointer.y))
  }, options)
  window.addEventListener('mousemove', e => hover({ x: e.clientX, y: e.clientY }), options)
  window.addEventListener('mouseout', e => { if (!press && !e.relatedTarget) { pointer = undefined; setHit(false) } }, options)
  window.addEventListener('pointerdown', e => {
    if (e.button !== 0 || press || !hit(e.clientX, e.clientY)) return
    e.preventDefault()
    setHit(true)
    frame.setPointerCapture(e.pointerId)
    press = { id: e.pointerId, x: e.screenX, y: e.screenY, moved: false }
    input.drag('press', e.screenX, e.screenY)
  }, options)
  const move = (e: PointerEvent) => {
    if (!press || e.pointerId !== press.id) return
    if (!press.moved) {
      if (Math.hypot(e.screenX - press.x, e.screenY - press.y) < 5) return
      press.moved = true
      gesture('lift')
    }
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
    else if (!canceled) gesture('tap')
    if (frame.hasPointerCapture(state.id)) frame.releasePointerCapture(state.id)
    setHit(!!e && !canceled && hit(e.clientX, e.clientY))
  }
  window.addEventListener('pointerup', e => finish(e), options)
  window.addEventListener('pointercancel', e => finish(e, true), options)
  window.addEventListener('lostpointercapture', e => finish(e, true), options)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { finish(undefined, true); setHit(false) }
  }, options)
  window.addEventListener('pagehide', () => {
    finish(undefined, true); setHit(false); stopPointer(); events.abort()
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
