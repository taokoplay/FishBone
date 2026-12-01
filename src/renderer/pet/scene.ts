/// <reference types="vite/client" />
import { Application, Container, Sprite, Texture } from 'pixi.js'
import 'pixi.js/unsafe-eval'
import { liftAt, motionTime, poseAt } from './motion'
import { WIDTH, HEIGHT, names, parts, registerAlpha, setHitFrame, rigFrame, type RigFrame, type Walk, type Lid } from './rig'

type Feedback = 'requirement' | 'inspiration'
type Gaze = { x: number; y: number }
declare global {
  interface Window {
    fishbonePet?: {
      onGaze(handler: (point: Gaze) => void): () => void
      onWalk?(handler: (event: Walk) => void): () => void
      onFeedback(handler: (event: Feedback) => void): () => void
    }
  }
}

const frame = document.querySelector<HTMLElement>('main')!
const layers = frame.querySelector<HTMLElement>('.layers')!
const caption = document.querySelector<HTMLElement>('.response')!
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
  const lookX = walking.active && !held && !kind ? walking.direction : target.x
  current.x += (lookX - current.x) * mix
  current.y += (target.y - current.y) * mix
  const progress = (start: number, duration: number) => Math.max(0, Math.min(1, (time - start) / duration))
  const p = progress(started, kind === 'requirement' ? 400 : 500)
  const pulse = reduced.matches || !kind || p >= 1 ? 0 : Math.sin(p * Math.PI) ** 2
  const wave = progress(waveStart, motionTime.wave)
  const idle = progress(idleStart, motionTime.idle)
  const lift = reduced.matches ? 0 : liftAt(held, liftFrom, time - liftStart)
  let state = 'rest'
  if (kind) state = kind
  else if (!reduced.matches) {
    if (held) state = 'held'
    else if (time - liftStart < motionTime.drop) state = 'settle'
    else if (wave < 1) state = 'wave'
    else if (walking.active) state = traveled ? 'walk' : 'glance'
    else if (idle < 1) state = 'idle'
  }
  if (document.body.dataset.pose !== state) document.body.dataset.pose = state
  const lid = blinking(time)
  const waveRig = state === 'wave' || (state === 'inspiration' && !reduced.matches)
  const stepping = state === 'walk' ? walking : stopped
  document.body.dataset.blink = lid
  document.body.dataset.rig = waveRig ? 'wave' : 'stand'
  document.body.dataset.walkPhase = String(stepping.phase)
  const pose = poseAt(current.x, current.y, lift, wave === 1 ? 0 : wave, idle === 1 ? 0 : idle,
    idleDirection, kind === 'requirement' ? pulse : 0, kind === 'inspiration' ? pulse : 0)
  if (walking.active && !kind && !held) pose.eyeX += current.x * 2
  paint?.(rigFrame(pose, waveRig, lid, stepping))
  if (idle === 1 && Number.isFinite(idleStart)) scheduleIdle()
  const settling = time - liftStart < (held ? motionTime.lift : motionTime.drop)
  if ((!reduced.matches && ((kind && p < 1) || wave < 1 || idle < 1 || settling || lid !== 'open')) ||
    Math.abs(lookX - current.x) + Math.abs(target.y - current.y) > 0.005) wake()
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
  waveStart = -Infinity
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
    case 'tap':
      if (held || kind || reduced.matches || now - waveStart < motionTime.wave) return
      waveStart = now
      break
    case 'lift':
    case 'drop': {
      const nextHeld = event.detail === 'lift'
      if (held === nextHeld) return
      liftFrom = liftAt(held, liftFrom, now - liftStart)
      held = nextHeld
      liftStart = now
      waveStart = -Infinity
      break
    }
    default: return
  }
  scheduleIdle()
  wake()
}
function visibilityChanged() {
  resetBlink()
  if (document.hidden) { held = false; liftFrom = 0; liftStart = waveStart = -Infinity }
  scheduleIdle()
  wake()
}
function motionChanged() {
  walking = stopped
  resetBlink()
  waveStart = -Infinity
  scheduleIdle()
  gaze({ x: 0, y: 0 })
}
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
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Cannot load character hit masks')
  names.forEach((name, index) => registerAlpha(name, images[index], ctx))
  const app = new Application()
  try {
    await app.init({ width: frame.clientWidth, height: frame.clientHeight, backgroundAlpha: 0,
      resolution: Math.min(window.devicePixelRatio || 1, 2), autoDensity: true,
      antialias: true, preference: 'webgl', autoStart: false, sharedTicker: false })
    const rig = new Container()
    rig.scale.set(app.screen.width / WIDTH, app.screen.height / HEIGHT)
    app.stage.addChild(rig)
    const sprites = images.map(image => rig.addChild(new Sprite(Texture.from(image))))
    paint = state => {
      names.forEach((name, i) => {
        const matrix = state[name]
        sprites[i].visible = !!matrix
        if (matrix) sprites[i].setFromMatrix(matrix)
      })
      app.render()
      setHitFrame(state)
    }
    layers.before(app.canvas)
    layers.hidden = true
    document.body.dataset.engine = 'pixi'
  } catch (error) {
    console.warn('桌宠已切换到分层图像渲染', error)
    images.forEach(image => { image.style.transformOrigin = '0 0' })
    paint = state => {
      names.forEach((name, i) => {
        const m = state[name]
        images[i].hidden = !m
        if (m) images[i].style.transform = `matrix(${m.a},${m.b},${m.c},${m.d},${m.tx * frame.clientWidth / WIDTH},${m.ty * frame.clientHeight / HEIGHT})`
      })
      setHitFrame(state)
    }
    document.body.dataset.engine = 'layers'
  }
  wake()
}
void init().catch(error => console.error('桌宠素材加载失败', error))
window.addEventListener('pagehide', () => {
  disposed = true
  window.removeEventListener('pet-gesture', gesture)
  document.removeEventListener('visibilitychange', visibilityChanged)
  reduced.removeEventListener('change', motionChanged)
  clearTimeout(blinkTimer); stopWalk?.(); stopGaze?.(); stopFeedback?.(); cancelAnimationFrame(frameId); clearTimeout(hideTimer); clearTimeout(idleTimer)
}, { once: true })
