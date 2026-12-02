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
export function poseAt(x: number, y: number, lift: number, idle: number, glanceDirection: number) {
  const glance = Math.sin(idle * Math.PI) ** 2 * glanceDirection
  return {
    y: -7 * lift, lean: -2.4 * lift + glance * 1.5,
    eyeX: x * 4 + glance * 1.4, eyeY: y * 2 + lift,
  }
}
