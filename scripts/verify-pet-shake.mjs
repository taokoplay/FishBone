// node --experimental-strip-types scripts/verify-pet-shake.mjs
import assert from 'node:assert/strict'
import { ShakeDetector } from '../src/renderer/pet/shake.ts'

function count(samples) {
  const detector = new ShakeDetector()
  return samples.filter(([time, point]) => detector.sample(point, time)).length
}
function line(xs, interval = 75) {
  return xs.map((x, i) => [interval * i, { x, y: 0 }])
}
assert.equal(count(line([0, 48, 0, 48, 0, 48])), 1, 'four reversals / 240 DIP exactly')
assert.equal(count(line([0, 60, 0, 60, 0])), 0, 'three reversals')
assert.equal(count(line([0, 40, 0, 40, 0, 40])), 0, 'not enough travel')
assert.equal(count(line(Array.from({ length: 50 }, (_, i) => i * 80))), 0, 'straight cross-display pass')
assert.equal(count(line(Array.from({ length: 40 }, (_, i) => (i % 2) * 18), 20)), 0, 'tiny jitter')
assert.equal(count(line([0, 60, 0, 60, 0, 60], 230)), 0, 'expired first leg')
assert.equal(count([...line([0, 60, 0, 60]), [275, null], ...line([0, 60, 0, 60]).map(([t, p]) => [t + 300, p])]), 0, 'leaving range resets')
assert.equal(count(line([0, 60, 0, 60, 0, 60], 320)), 0, 'inactive gap resets')
assert.equal(count(line([0, 50, 0, 50, 0, 50]).map(([time, p]) => [time, { x: p.x * .7, y: p.x * .8 }])), 1, 'diagonal shake')
console.log('PASS pet pointer travel, timing, direction, jitter, radius reset, diagonal')
