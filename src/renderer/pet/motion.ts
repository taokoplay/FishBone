// Common coordinates for the registered 420 × 720 artwork (degrees and source pixels).
export type Pose = ReturnType<typeof poseAt>
export const motionTime = { dizzyEnter: 180, dizzyRelease: 1180, dizzy: 1400, struggle: 600, waveRaise: 170, waveLower: 730, wave: 930, lift: 180, drop: 360, idle: 1280 } as const

export type GesturePlate = 'idle' | 'waveStart' | 'wavePeak' | 'dizzyEnter' | 'dizzyHold'
export function gesturePlateAt(action: string, elapsed: number): GesturePlate {
  if (elapsed < 0) return 'idle'
  if (action === 'wave' && elapsed < motionTime.wave) {
    return elapsed >= motionTime.waveRaise && elapsed < motionTime.waveLower ? 'wavePeak' : 'waveStart'
  }
  if (action === 'dizzy' && elapsed < motionTime.dizzy) {
    return elapsed >= motionTime.dizzyEnter && elapsed < motionTime.dizzyRelease ? 'dizzyHold' : 'dizzyEnter'
  }
  return 'idle'
}
export function nextGestureBoundary(action: string, elapsed: number): number | undefined {
  const boundaries = action === 'wave' ? [motionTime.waveRaise, motionTime.waveLower, motionTime.wave]
    : action === 'dizzy' ? [motionTime.dizzyEnter, motionTime.dizzyRelease, motionTime.dizzy] : []
  return boundaries.find(ms => ms > elapsed)
}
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
