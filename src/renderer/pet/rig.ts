import type { GesturePlate, Pose } from './motion'
import idleUrl from './art/production/idle.png'
import waveStartUrl from './art/production/wave-1.png'
import wavePeakUrl from './art/production/wave-2.png'
import dizzyEnterUrl from './art/production/dizzy-enter.png'
import dizzyHoldUrl from './art/production/dizzy-hold.png'
import nodUrl from './art/production/nod.png'
import reachUrl from './art/production/reach.png'
import stepLeftUrl from './art/production/step-l.png'
import stepRightUrl from './art/production/step-r.png'
import eyesUrl from './art/production/eyes.png'
import openUrl from './art/production/lid-open.png'
import halfUrl from './art/production/lid-half.png'
import closedUrl from './art/production/lid-closed.png'

export const WIDTH = 420
export const HEIGHT = 720
export type Lid = 'open' | 'half' | 'closed'
export type Walk = { phase: number; direction: -1 | 1; active: boolean }
export const parts = { idle: idleUrl, waveStart: waveStartUrl, wavePeak: wavePeakUrl, dizzyEnter: dizzyEnterUrl, dizzyHold: dizzyHoldUrl, nod: nodUrl,
  reach: reachUrl, stepLeft: stepLeftUrl, stepRight: stepRightUrl, eyes: eyesUrl, open: openUrl, half: halfUrl, closed: closedUrl }
export type Part = keyof typeof parts
export const names = Object.keys(parts) as Part[]
type Matrix = { a: number; b: number; c: number; d: number; tx: number; ty: number }
export type RigFrame = Partial<Record<Part, Matrix>>

function actionBody(gesture: GesturePlate, nod: number, reach: number, walk: Walk): Part {
  if (reach > .1) return 'reach'
  if (nod > .14) return 'nod'
  if (gesture !== 'idle') return gesture
  const stride = walk.active ? Math.sin(2 * Math.PI * walk.phase) * walk.direction : 0
  if (stride > .30) return 'stepLeft'
  if (stride < -.30) return 'stepRight'
  return 'idle'
}

export function rigFrame(pose: Pose, gesture: GesturePlate, nod: number, reach: number, lid: Lid, walk: Walk): RigFrame {
  const bodyPart = actionBody(gesture, nod, reach, walk)
  // All baked poses share the eye sockets and ground point; rotate the assembled
  // character only while held/settling or gently swaying at idle.
  const angle = pose.lean * Math.PI / 180
  const a = Math.cos(angle), b = Math.sin(angle)
  const body = { a, b, c: -b, d: a, tx: 210 * (1 - a) + 360 * b, ty: 360 * (1 - a) - 210 * b + pose.y }
  const result: RigFrame = { [bodyPart]: body }
  const socketY = bodyPart === 'nod' ? 2 : 0
  const sockets = { ...body, tx: body.tx - b * socketY, ty: body.ty + a * socketY }
  if (lid !== 'closed') {
    const dx = Math.max(-4, Math.min(4, pose.eyeX)), dy = Math.max(-2, Math.min(2, pose.eyeY))
    result.eyes = { ...sockets, tx: sockets.tx + a * dx - b * dy, ty: sockets.ty + b * dx + a * dy }
  }
  result[lid] = sockets
  return result
}

// Hit testing uses the same visible parts and transforms as the composited image.
// A half-size alpha map still provides ~2 samples per DIP at the default pet size.
const MASK_WIDTH = WIDTH / 2, MASK_HEIGHT = HEIGHT / 2
const alpha = new Map<Part, Uint8Array>()
let hitFrame: RigFrame = {}
export function registerAlpha(name: Part, image: HTMLImageElement, ctx: CanvasRenderingContext2D) {
  if (name === 'eyes' || name === 'open' || name === 'half' || name === 'closed') return
  ctx.clearRect(0, 0, MASK_WIDTH, MASK_HEIGHT)
  ctx.drawImage(image, 0, 0, MASK_WIDTH, MASK_HEIGHT)
  const rgba = ctx.getImageData(0, 0, MASK_WIDTH, MASK_HEIGHT).data
  const mask = new Uint8Array(MASK_WIDTH * MASK_HEIGHT)
  for (let i = 0; i < mask.length; i++) mask[i] = rgba[i * 4 + 3]
  alpha.set(name, mask)
}
export function setHitFrame(frame: RigFrame) {
  hitFrame = frame
  window.dispatchEvent(new Event('pet-painted'))
}
export function hitCharacter(x: number, y: number) {
  let transmission = 1
  for (const name of names) {
    const matrix = hitFrame[name], mask = alpha.get(name)
    if (!matrix || !mask) continue
    const dx = x - matrix.tx, dy = y - matrix.ty
    const px = Math.floor((matrix.a * dx + matrix.b * dy) / 2)
    const py = Math.floor((matrix.c * dx + matrix.d * dy) / 2)
    if (px < 0 || py < 0 || px >= MASK_WIDTH || py >= MASK_HEIGHT) continue
    transmission *= 1 - mask[py * MASK_WIDTH + px] / 255
    if (transmission <= 1 - 48 / 255) return true
  }
  return false
}
