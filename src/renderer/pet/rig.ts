import { Matrix } from 'pixi.js'
import type { Pose } from './motion'
import tailUrl from './art/tail.png'
import waveBodyUrl from './art/body.png'
import headUrl from './art/head.png'
import standHeadUrl from './art/stand-head.png'
import eyesUrl from './art/eyes.png'
import handUrl from './art/hand.png'
import standBodyUrl from './art/stand-body.png'
import leftLegUrl from './art/stand-leg-l.png'
import rightLegUrl from './art/stand-leg-r.png'
import halfUrl from './art/lid-half.png'
import closedUrl from './art/lid-closed.png'

export const WIDTH = 420
export const HEIGHT = 720
export type Lid = 'open' | 'half' | 'closed'
export type Walk = { phase: number; direction: -1 | 1; active: boolean }
// Back-to-front registration is shared by the two renderers and the alpha hit test.
export const parts = { tail: tailUrl, leftLeg: leftLegUrl, rightLeg: rightLegUrl, standBody: standBodyUrl,
  waveBody: waveBodyUrl, head: headUrl, standHead: standHeadUrl, eyes: eyesUrl, half: halfUrl, closed: closedUrl, hand: handUrl }
export type Part = keyof typeof parts
export const names = Object.keys(parts) as Part[]
export type RigFrame = Partial<Record<Part, Matrix>>

function pivot(x: number, y: number, angle: number, dx = 0, dy = 0) {
  const rad = angle * Math.PI / 180
  const a = Math.cos(rad), b = Math.sin(rad)
  return new Matrix(a, b, -b, a, x + dx - a * x + b * y, y + dy - b * x - a * y)
}
export function rigFrame(pose: Pose, wave: boolean, lid: Lid, walk: Walk): RigFrame {
  const step = walk.active ? Math.sin(walk.phase * Math.PI * 2) : 0
  const body = pivot(210, 360, pose.lean, 0, pose.y - Math.abs(step) * 2)
  const face = body.clone().append(pivot(189, 274, pose.face, 0, pose.faceY))
  const layers: RigFrame = {
    tail: body.clone().append(pivot(248, 454, pose.tail - step * 3)),
    [wave ? 'head' : 'standHead']: face, eyes: face.clone().append(new Matrix(1, 0, 0, 1, pose.eyeX, pose.eyeY)),
  }
  if (lid !== 'open') layers[lid] = face
  if (wave) {
    layers.waveBody = body
    layers.hand = body.clone().append(pivot(84, 288, pose.wrist))
  } else {
    layers.standBody = body
    // Stance foot tracks back under the translating hip, swing foot clears the floor.
    // One full travel cycle = 24 DIP. Frames are clocked by actual window displacement.
    const leg = (hipX: number, offset: number) => {
      if (!walk.active || walk.phase === 0) return body
      const cycle = (walk.phase + offset) % 1
      // Both legs start under the hip at zero, then alternate planted and swinging halves.
      const t = (cycle + 0.25) % 1
      const planted = t < 0.5
      const u = planted ? t * 2 : (t - 0.5) * 2
      const footX = walk.direction * (planted ? (0.5 - u) : (u - 0.5)) * 42
      const footY = planted ? 0 : -Math.sin(Math.PI * u) * 14
      return body.clone().append(pivot(hipX, 457, -Math.atan2(footX, 229) * 180 / Math.PI, 0, footY + Math.abs(step) * 2))
    }
    layers.leftLeg = leg(139, 0)
    layers.rightLeg = leg(229, 0.5)
  }
  return layers
}

// One byte of alpha per source pixel. Inverse sampling reuses the exact matrices used
// for painting, so a raised hand or moving shoe becomes clickable where it appears.
const alpha = new Map<Part, Uint8Array>()
let hitFrame: RigFrame = {}
export function registerAlpha(name: Part, image: HTMLImageElement, ctx: CanvasRenderingContext2D) {
  ctx.clearRect(0, 0, WIDTH, HEIGHT)
  ctx.drawImage(image, 0, 0, WIDTH, HEIGHT)
  const rgba = ctx.getImageData(0, 0, WIDTH, HEIGHT).data
  const mask = new Uint8Array(WIDTH * HEIGHT)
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
    const transform = hitFrame[name], mask = alpha.get(name)
    if (!transform || !mask) continue
    const local = transform.applyInverse({ x, y })
    const px = Math.floor(local.x), py = Math.floor(local.y)
    if (px < 0 || py < 0 || px >= WIDTH || py >= HEIGHT) continue
    transmission *= 1 - mask[py * WIDTH + px] / 255
    if (transmission <= 1 - 48 / 255) return true
  }
  return false
}
