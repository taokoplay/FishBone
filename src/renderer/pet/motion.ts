// Common coordinates for the registered 420 × 720 artwork (degrees and source pixels).
export type Pose = ReturnType<typeof poseAt>
export const motionTime = { wave: 620, lift: 180, drop: 360, idle: 1280 } as const
const clamp01 = (n: number) => Math.min(1, Math.max(0, n))
const smooth = (n: number) => n * n * (3 - 2 * n)
export function liftAt(held: boolean, from: number, elapsed: number) {
  if (held) return from + (1 - from) * smooth(clamp01(elapsed / motionTime.lift))
  // Brief compression on contact followed by a smaller rebound. Start at the actual
  // pickup amount, so a quick release or a mid-settle regrab stays continuous.
  const t = clamp01(elapsed / motionTime.drop)
  return from * (1 - smooth(t)) * Math.cos(t * Math.PI * 2.5)
}
export function poseAt(x: number, y: number, lift: number, wave: number, idle: number,
  glanceDirection: number, nod: number, reach: number) {
  const waveBeat = Math.sin(wave * Math.PI * 4) * Math.sin(wave * Math.PI)
  const glance = Math.sin(idle * Math.PI) ** 2 * glanceDirection
  return {
    y: -7 * lift, lean: -2.4 * lift,
    face: x * 1.8 + nod * 1.3 - reach * 1.2 + lift * 1.5 + glance * 2.1,
    faceY: y * 1.2 + nod * 4 + lift * 1.4,
    eyeX: x * 2 + glance * 1.4, eyeY: y * 1.3 + lift,
    wrist: waveBeat * 13 + lift * 5 + reach * 3,
    tail: nod * 6 - reach * 4 + lift * 5 - waveBeat * 2 + Math.sin(idle * Math.PI * 2) * Math.sin(idle * Math.PI) * 7,
  }
}
