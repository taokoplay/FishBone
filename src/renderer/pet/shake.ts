export type Point = { x: number; y: number }

export const shakeThreshold = {
  windowMs: 1000, travelDip: 240, minLegDip: 20, reversals: 4, maxGapMs: 250,
  // A direction change of at least 125° excludes a smooth turn around the pet.
  maxCosine: Math.cos(125 * Math.PI / 180),
} as const

// The host samples in DIP. Keep a bounded one-second window of significant direction
// changes, with no persistent pointer history. Drag uses the same detector in screen space.
export class ShakeDetector {
  private anchor?: Point
  private anchorTime = -Infinity
  private lastTime = -Infinity
  private lastDirection?: Point
  private moves: { time: number; distance: number; reversed: boolean }[] = []

  reset() {
    this.anchor = this.lastDirection = undefined
    this.lastTime = -Infinity
    this.moves = []
  }

  sample(point: Point | null, time: number): boolean {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(time)) {
      this.reset()
      return false
    }
    if (time < this.lastTime || time - this.lastTime > shakeThreshold.maxGapMs) this.reset()
    this.lastTime = time
    this.moves = this.moves.filter(move => time - move.time <= shakeThreshold.windowMs)
    if (!this.anchor) { this.anchor = point; this.anchorTime = time; return false }
    const dx = point.x - this.anchor.x, dy = point.y - this.anchor.y
    const distance = Math.hypot(dx, dy)
    if (distance < shakeThreshold.minLegDip) return false
    this.anchor = point
    const direction = { x: dx / distance, y: dy / distance }
    const reversed = !!this.lastDirection && this.moves.length > 0 &&
      direction.x * this.lastDirection.x + direction.y * this.lastDirection.y <= shakeThreshold.maxCosine
    this.lastDirection = direction
    this.moves.push({ time: this.anchorTime, distance, reversed })
    this.anchorTime = time
    this.moves = this.moves.filter(move => time - move.time <= shakeThreshold.windowMs)
    let travel = 0, turns = 0
    this.moves.forEach((move, i) => {
      travel += move.distance
      if (i > 0 && move.reversed) turns++
    })
    if (travel < shakeThreshold.travelDip || turns < shakeThreshold.reversals) return false
    this.reset()
    return true
  }
}
