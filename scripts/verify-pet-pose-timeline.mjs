// node --experimental-strip-types scripts/verify-pet-pose-timeline.mjs
import assert from 'node:assert/strict'
import { gesturePlateAt, motionTime, nextGestureBoundary } from '../src/renderer/pet/motion.ts'

function expectPhases(action, duration, expected) {
  const observed = []
  for (let ms = 0; ms <= duration; ms++) {
    const plate = gesturePlateAt(action, ms)
    if (plate !== observed.at(-1)) observed.push(plate)
    const next = nextGestureBoundary(action, ms)
    if (next !== undefined) {
      assert.ok(next > ms)
      assert.equal(gesturePlateAt(action, next - 1), plate)
      assert.notEqual(gesturePlateAt(action, next), plate)
    } else assert.equal(plate, 'idle')
  }
  assert.deepEqual(observed, expected)
}
expectPhases('dizzy', motionTime.dizzy, ['dizzyEnter', 'dizzyHold', 'dizzyEnter', 'idle'])
expectPhases('wave', motionTime.wave, ['waveStart', 'wavePeak', 'waveStart', 'idle'])
assert.ok(motionTime.dizzyRelease - motionTime.dizzyEnter >= 1000)
assert.ok(motionTime.waveLower - motionTime.waveRaise >= 500)
for (const interrupt of ['work-read', 'work-write', 'attention', 'held', 'settle', 'rest', 'inspiration']) {
  assert.equal(gesturePlateAt(interrupt, 500), 'idle')
  assert.equal(nextGestureBoundary(interrupt, 500), undefined)
}
console.log('PASS three-phase forehead hold and palm greeting, dwell duration and interruption')
