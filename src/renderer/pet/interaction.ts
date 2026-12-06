import { petDragThresholdDip, type PetInput } from '../../shared/pet-input'
import { WIDTH, HEIGHT, hitCharacter } from './rig'
import { ShakeDetector, type Point } from './shake'

type Gesture = 'tap' | 'lift' | 'drop' | 'dizzy' | 'struggle'
type Press = Point & { pointerId: number; moved: boolean; onHead: boolean }
type Release = { kind: 'tap'; onHead: boolean } | { kind: 'suppress-click' }

declare global { interface Window { petInput?: PetInput } }

function enable(frame: HTMLElement, input: PetInput) {
  const nearby = new ShakeDetector()
  const dragging = new ShakeDetector()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const events = new AbortController()
  const options = { capture: true, signal: events.signal }
  let active = false
  let pointer: Point | undefined
  let press: Press | undefined
  let release: Release | undefined
  let awaitingSecondTap = false

  function hit(x: number, y: number) {
    const bounds = frame.getBoundingClientRect()
    return hitCharacter((x - bounds.left) * WIDTH / bounds.width, (y - bounds.top) * HEIGHT / bounds.height)
  }

  function isBookmark(x: number, y: number) {
    const button = document.querySelector<HTMLButtonElement>('.activity-bookmark')
    if (!button || button.hidden || button.disabled || !button.getClientRects().length ||
        getComputedStyle(button).visibility === 'hidden') return false
    const bounds = button.getBoundingClientRect()
    return x >= bounds.left && x < bounds.right && y >= bounds.top && y < bounds.bottom
  }

  function isHead(x: number, y: number) {
    const bounds = frame.getBoundingClientRect()
    // Keep the head ellipse inside the hair and above the shoulders.
    const headX = ((x - bounds.left) / bounds.width - .49) / .32
    const headY = ((y - bounds.top) / bounds.height - .26) / .17
    return headX ** 2 + headY ** 2 <= 1
  }

  function setHit(next: boolean) {
    if (next === active) return
    active = next
    input.setHit(next)
  }

  function refreshHit() {
    if (pointer && !press) setHit(isBookmark(pointer.x, pointer.y) || hit(pointer.x, pointer.y))
  }

  function hover(point: Point) {
    pointer = point
    refreshHit()
  }

  function gesture(detail: Gesture) {
    window.dispatchEvent(new CustomEvent('pet-gesture', { detail }))
  }

  function startPress(event: PointerEvent) {
    release = undefined
    const { clientX, clientY } = event
    if (event.button !== 0 || press || (event.target instanceof Element && event.target.closest('.activity-bookmark')) ||
        isBookmark(clientX, clientY) || !hit(clientX, clientY)) {
      awaitingSecondTap = false
      return
    }
    event.preventDefault()
    nearby.reset()
    dragging.reset()
    setHit(true)
    frame.setPointerCapture(event.pointerId)
    press = { pointerId: event.pointerId, x: event.screenX, y: event.screenY, moved: false, onHead: isHead(clientX, clientY) }
    input.drag('press', event.screenX, event.screenY)
  }

  function movePress(event: PointerEvent) {
    if (!press || event.pointerId !== press.pointerId) return
    const { screenX, screenY } = event
    if (!press.moved) {
      if (Math.hypot(screenX - press.x, screenY - press.y) < petDragThresholdDip) return
      press.moved = true
      gesture('lift')
    }
    if (!reduced.matches && dragging.sample({ x: screenX, y: screenY }, performance.now())) gesture('struggle')
    input.drag('move', screenX, screenY)
  }

  function finishPress(event?: PointerEvent, canceled = false) {
    if (!press || (event && event.pointerId !== press.pointerId)) return
    if (event && !canceled) movePress(event)
    const finished = press
    press = undefined
    input.drag('end', event?.screenX ?? finished.x, event?.screenY ?? finished.y)
    if (finished.moved) gesture('drop')

    const hitAtRelease = !!event && !canceled && hit(event.clientX, event.clientY)
    const bookmarkAtRelease = !!event && !canceled && isBookmark(event.clientX, event.clientY)
    if (finished.moved || canceled) {
      release = { kind: 'suppress-click' }
    } else if (hitAtRelease && !bookmarkAtRelease) {
      release = { kind: 'tap', onHead: finished.onHead }
    }
    if (release?.kind !== 'tap') awaitingSecondTap = false
    dragging.reset()
    nearby.reset()
    if (frame.hasPointerCapture(finished.pointerId)) frame.releasePointerCapture(finished.pointerId)
    setHit(hitAtRelease || bookmarkAtRelease)
  }

  function click(event: MouseEvent) {
    if (!event.isTrusted || event.button !== 0) return
    if (release?.kind === 'suppress-click') {
      // Chromium can dispatch a click after pointer capture is released on a drag.
      if (event.detail > 0) {
        release = undefined
        event.preventDefault()
        event.stopImmediatePropagation()
      }
      return
    }

    const tap = release
    release = undefined
    // The native click count is available after the pointer gesture completes.
    const isDoubleTap = tap && awaitingSecondTap && event.detail === 2
    awaitingSecondTap = Boolean(tap && event.detail === 1)
    if (isDoubleTap) input.openMain()
    else if (tap && event.detail === 1) {
      gesture('tap')
      if (tap.onHead) window.dispatchEvent(new Event('pet-head-tap'))
    }
  }

  frame.style.pointerEvents = 'auto'
  frame.style.touchAction = 'none'
  const stopPointer = input.onPointer(hover)
  const stopNearby = window.fishbonePet?.onNearbyPointer?.(point => {
    if (document.hidden || press || reduced.matches || !point) {
      nearby.reset()
      return
    }
    // Screen coordinates exclude the window's own movement when detecting pointer reversals.
    const screenPoint = { x: point.x + window.screenX, y: point.y + window.screenY }
    if (nearby.sample(screenPoint, performance.now())) gesture('dizzy')
  })
  window.addEventListener('pet-activity-layout', refreshHit, options)
  window.addEventListener('pet-painted', () => {
    document.body.dataset.petInput = 'ready'
    refreshHit()
  }, options)
  window.addEventListener('mousemove', event => hover({ x: event.clientX, y: event.clientY }), options)
  window.addEventListener('mouseout', event => {
    if (press || event.relatedTarget) return
    pointer = undefined
    setHit(false)
  }, options)
  window.addEventListener('pointerdown', startPress, options)
  window.addEventListener('pointermove', movePress, options)
  window.addEventListener('pointerup', event => finishPress(event), options)
  window.addEventListener('pointercancel', event => finishPress(event, true), options)
  window.addEventListener('lostpointercapture', event => finishPress(event, true), options)
  window.addEventListener('click', click, options)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return
    finishPress(undefined, true)
    if (release?.kind === 'tap') release = undefined
    awaitingSecondTap = false
    setHit(false)
  }, options)
  window.addEventListener('pagehide', () => {
    finishPress(undefined, true)
    setHit(false)
    stopPointer()
    stopNearby?.()
    events.abort()
  }, { once: true })
  if (document.body.dataset.rig && document.body.dataset.engine) document.body.dataset.petInput = 'ready'
}

function start() {
  const frame = document.querySelector('main')
  if (frame && window.petInput) enable(frame, window.petInput)
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
else start()
