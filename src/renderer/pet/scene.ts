/// <reference types="vite/client" />
import { gesturePlateAt, nextGestureBoundary, liftAt, motionTime, poseAt } from './motion'
import { WIDTH, HEIGHT, names, parts, registerAlpha, setHitFrame, rigFrame, type RigFrame, type Walk, type Lid } from './rig'

type Feedback = 'requirement' | 'inspiration'
type Gaze = { x: number; y: number }
declare global {
  interface Window {
    fishbonePet?: {
      onNearbyPointer?(handler: (point: Gaze | null) => void): () => void
      onGaze(handler: (point: Gaze) => void): () => void
      onWalk?(handler: (event: Walk) => void): () => void
      onFeedback(handler: (event: Feedback) => void): () => void
    }
  }
}

const frame = document.querySelector<HTMLElement>('main')!
const layers = frame.querySelector<HTMLElement>('.layers')!
const caption = document.querySelector<HTMLElement>('.response')!
const flourish = document.createElement('span')
flourish.setAttribute('aria-hidden','true')
flourish.textContent = '✧ · ✦'
flourish.hidden = true
flourish.style.cssText = 'position:absolute;left:24%;top:3%;color:#e5b55c;text-shadow:0 1px 2px #735b37;pointer-events:none;font:16px/1 system-ui;white-space:nowrap;'
frame.append(flourish)
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const images = names.map(name => {
  const image = new Image()
  image.alt = ''
  image.src = parts[name]
  image.hidden = true
  image.dataset.layer = name
  layers.append(image)
  return image
})

const target = { x: 0, y: 0 }
const current = { x: 0, y: 0 }
let kind: Feedback | null = null
let started = 0
let frameId = 0
let poseTimer = 0
let previous = 0
let hideTimer = 0
let paint: ((frame: RigFrame) => void) | undefined
let held = false
let liftFrom = 0
let liftStart = -Infinity
let waveStart = -Infinity
let idleStart = -Infinity
let idleDirection = 1
let idleTimer = 0
let dizzyStart = -Infinity, struggleStart = -Infinity, headStart = -Infinity
let nextDizzy = 0, nextStruggle = 0
function cancelPlay() { dizzyStart = struggleStart = headStart = waveStart = -Infinity }
function isWorking() { return ['read', 'write', 'attention'].includes(document.body.dataset.workState ?? '') }
let disposed = false
const stopped: Walk = { phase: 0, direction: 1, active: false }
let walking = stopped
let traveled = false
let blinkStart = -Infinity
let blinkTimer = 0
function resetBlink() {
  clearTimeout(blinkTimer)
  blinkStart = -Infinity
  if (disposed || document.hidden || reduced.matches) return
  blinkTimer = window.setTimeout(() => { blinkStart = performance.now(); wake() }, 2700 + Math.random() * 4400)
}
function blinking(time: number): Lid {
  const dt = time - blinkStart
  if (dt < 45) return 'half'
  if (dt < 110) return 'closed'
  if (dt < 165) return 'half'
  if (Number.isFinite(blinkStart)) resetBlink()
  return 'open'
}
function walk(event: Walk) {
  if (!event || !Number.isFinite(event.phase) || typeof event.active !== 'boolean' ||
    (event.direction !== -1 && event.direction !== 1)) return
  if (!walking.active || !event.active) traveled = false
  if (event.active && event.phase !== 0) traveled = true
  walking = event.active && !reduced.matches ? { ...event, phase: ((event.phase % 1) + 1) % 1 } : stopped
  if (!walking.active || Number.isFinite(idleStart)) scheduleIdle()
  wake()
}

function scheduleIdle() {
  clearTimeout(idleTimer)
  idleStart = -Infinity
  if (disposed || document.hidden || held || walking.active || reduced.matches) return
  idleTimer = window.setTimeout(() => {
    if (kind || held || walking.active || document.hidden || reduced.matches) return
    idleDirection *= -1
    idleStart = performance.now()
    wake()
  }, 11000 + Math.random() * 9000)
}

function draw(time: number) {
  frameId = 0
  if (disposed || document.hidden) return
  const dt = Math.min(80, time - previous)
  previous = time
  const mix = reduced.matches ? 1 : 1 - Math.exp(-dt / 65)
  const work = isWorking()
  const dizzyTime = time - dizzyStart, struggleTime = time - struggleStart, headTime = time - headStart
  const dizzy = !reduced.matches && !held && !work && !kind && dizzyTime < motionTime.dizzy
  const struggle = !reduced.matches && held && struggleTime < motionTime.struggle
  const workReading = !held && !kind && !reduced.matches && document.body.dataset.workState === 'read'
  const lookX = dizzy ? 0 : walking.active && !held && !kind && !work ? walking.direction : target.x
  const lookY = dizzy ? 0 : workReading ? .8 : target.y
  current.x += (lookX - current.x) * mix
  current.y += (lookY - current.y) * mix
  const progress = (start: number, duration: number) => Math.max(0, Math.min(1, (time - start) / duration))
  const p = progress(started, kind === 'requirement' ? 400 : 500)
  const pulse = reduced.matches || !kind || p >= 1 ? 0 : Math.sin(p * Math.PI) ** 2
  const wave = progress(waveStart, motionTime.wave)
  const idle = progress(idleStart, motionTime.idle)
  const lift = reduced.matches ? 0 : liftAt(held, liftFrom, time - liftStart)
  let state = 'rest'
  if (held && !reduced.matches) state = struggle ? 'struggle' : 'held'
  else if (!reduced.matches && time - liftStart < motionTime.drop) state = 'settle'
  else if (kind) state = kind
  else if (work) state = `work-${document.body.dataset.workState}`
  else if (!reduced.matches) {
    if (dizzy) state = 'dizzy'
    else if (wave < 1) state = 'wave'
    else if (walking.active) state = traveled ? 'walk' : 'glance'
    else if (idle < 1) state = 'idle'
  }
  if (document.body.dataset.pose !== state) document.body.dataset.pose = state
  let lid = blinking(time)
  // A discrete, soft acknowledgement leads into the existing approved hand wave.
  if (!work && !held && !kind && !reduced.matches && headTime < 220) lid = headTime < 48 || headTime > 150 ? 'half' : 'closed'
  const plate = gesturePlateAt(state, state === 'dizzy' ? dizzyTime : time - waveStart)
  if (dizzy) lid = plate === 'dizzyHold' ? 'closed' : 'half'
  // Contact and posture carry the reaction; the small marker stays still at the peak.
  flourish.hidden = plate !== 'dizzyHold'
  const waveRig = state === 'wave' || (state === 'inspiration' && !reduced.matches)
  const stepping = state === 'walk' ? walking : stopped
  document.body.dataset.blink = lid
  document.body.dataset.rig = waveRig ? 'wave' : 'stand'
  document.body.dataset.walkPhase = String(stepping.phase)
  const pose = poseAt(current.x, current.y, lift, state === 'idle' ? idle : 0, idleDirection)
  // Transform the whole registered character while it is held, keeping the native
  // window at its original grab point. A single reach plate briefly braces the hand.
  const brace = struggle ? Math.sin(Math.PI * struggleTime / motionTime.struggle) ** 2 : 0
  if (struggle) pose.lean += 2.4 * brace * Math.sin(struggleTime * Math.PI * 4 / motionTime.struggle)
  if (state === 'walk' || state === 'glance') pose.eyeX += current.x * 2
  paint?.(rigFrame(pose, plate, state === 'requirement' ? pulse : 0, state === 'inspiration' ? pulse : brace, lid, stepping))
  if (idle === 1 && Number.isFinite(idleStart)) scheduleIdle()
  const settling = time - liftStart < (held ? motionTime.lift : motionTime.drop)
  const elapsed = state === 'dizzy' ? dizzyTime : time - waveStart
  const nextBoundary = nextGestureBoundary(state, elapsed)
  clearTimeout(poseTimer)
  if ((!reduced.matches && ((kind && p < 1) || idle < 1 || settling || struggle || headTime < 220 || Number.isFinite(blinkStart))) ||
    Math.abs(lookX - current.x) + Math.abs(lookY - current.y) > 0.005) wake()
  else if (nextBoundary !== undefined) poseTimer = window.setTimeout(wake, Math.ceil(nextBoundary - elapsed) + 1)
}
function wake() {
  if (!frameId && !disposed && !document.hidden) frameId = requestAnimationFrame(draw)
}
function gaze(point: Gaze) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return
  target.x = reduced.matches ? 0 : Math.min(1, Math.max(-1, point.x))
  target.y = reduced.matches ? 0 : Math.min(1, Math.max(-1, point.y))
  wake()
}
function feedback(next: Feedback) {
  if (next !== 'requirement' && next !== 'inspiration') return
  cancelPlay()
  // Bursts extend the confirmation without repeatedly restarting the gesture.
  if (next !== kind || performance.now() - started > 650) started = performance.now()
  kind = next
  caption.textContent = next === 'requirement' ? '需求已记下' : '接住灵感了'
  document.body.dataset.feedback = next
  clearTimeout(hideTimer)
  hideTimer = window.setTimeout(() => { kind = null; delete document.body.dataset.feedback; caption.textContent = ''; scheduleIdle(); wake() }, 1200)
  scheduleIdle()
  wake()
}
function gesture(event: Event) {
  if (!(event instanceof CustomEvent)) return
  const now = performance.now()
  switch (event.detail) {
    case 'dizzy':
      if (held || kind || isWorking() || reduced.matches || now < nextDizzy) return
      cancelPlay(); dizzyStart = now; nextDizzy = now + 15000
      break
    case 'struggle':
      if (!held || reduced.matches || now < nextStruggle) return
      struggleStart = now; nextStruggle = now + 1800
      break
    case 'tap':
      if (held || kind || isWorking() || reduced.matches || now - waveStart < motionTime.wave) return
      cancelPlay(); waveStart = now
      break
    case 'lift':
    case 'drop': {
      const nextHeld = event.detail === 'lift'
      if (held === nextHeld) return
      liftFrom = liftAt(held, liftFrom, now - liftStart)
      held = nextHeld
      liftStart = now
      cancelPlay()
      break
    }
    default: return
  }
  scheduleIdle()
  wake()
}
function visibilityChanged() {
  resetBlink()
  if (document.hidden) { clearTimeout(poseTimer); held = false; liftFrom = 0; liftStart = -Infinity; cancelPlay(); flourish.hidden = true }
  scheduleIdle()
  wake()
}
function motionChanged() {
  walking = stopped
  resetBlink()
  cancelPlay()
  scheduleIdle()
  gaze({ x: 0, y: 0 })
}
function headTap() {
  if (!disposed && !document.hidden && !held && !kind && !isWorking() && !reduced.matches && performance.now() - waveStart < 60) {
    headStart = performance.now(); wake()
  }
}
function workChanged() { if (isWorking()) cancelPlay(); scheduleIdle(); wake() }
window.addEventListener('pet-head-tap', headTap)
window.addEventListener('pet-work-state', workChanged)
const stopGaze = window.fishbonePet?.onGaze(gaze)
const stopWalk = window.fishbonePet?.onWalk?.(walk)
const stopFeedback = window.fishbonePet?.onFeedback(feedback)
reduced.addEventListener('change', motionChanged)
window.addEventListener('pet-gesture', gesture)
document.addEventListener('visibilitychange', visibilityChanged)
scheduleIdle()
resetBlink()

async function init() {
  await Promise.all(images.map(image => image.decode()))
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH / 2
  canvas.height = HEIGHT / 2
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Cannot load character hit masks')
  names.forEach((name, index) => registerAlpha(name, images[index], ctx))
  // The window composites a body, two irises (one registered image) and optional lids.
  // Create no continuous render loop: update visible images only when a pose changes.
  images.forEach(image => { image.style.transformOrigin = '0 0' })
  const previousTransforms: string[] = []
  paint = state => {
    const sx = frame.clientWidth / WIDTH, sy = frame.clientHeight / HEIGHT
    names.forEach((name, index) => {
      const matrix = state[name], image = images[index]
      if (!matrix) {
        if (!image.hidden) image.hidden = true
        return
      }
      if (image.hidden) image.hidden = false
      const transform = `matrix(${matrix.a},${matrix.b},${matrix.c},${matrix.d},${matrix.tx * sx},${matrix.ty * sy})`
      if (transform !== previousTransforms[index]) {
        previousTransforms[index] = transform
        image.style.transform = transform
      }
    })
    setHitFrame(state)
  }
  document.body.dataset.engine = 'layers'
  document.body.dataset.art = 'pet-master'

  wake()
}
void init().catch(error => console.error('桌宠素材加载失败', error))
window.addEventListener('pagehide', () => {
  disposed = true
  window.removeEventListener('pet-gesture', gesture)
  window.removeEventListener('pet-head-tap', headTap)
  window.removeEventListener('pet-work-state', workChanged)
  document.removeEventListener('visibilitychange', visibilityChanged)
  reduced.removeEventListener('change', motionChanged)
  clearTimeout(poseTimer); clearTimeout(blinkTimer); stopWalk?.(); stopGaze?.(); stopFeedback?.(); cancelAnimationFrame(frameId); clearTimeout(hideTimer); clearTimeout(idleTimer)
}, { once: true })
