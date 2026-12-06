// After build. Virtual monotonic time, production thresholds, negative-origin display.
const assert = require('node:assert/strict')
const { AmbientClock, idleMotionAt } = require('../dist/shared/pet-ambient.js')
for (const [key, start, end] of [['hairpin', 11520, 14080], ['notebook', 25600, 29560], ['peek', 41080, 45000]]) {
  assert.equal(idleMotionAt(start - 1).key, 'gentle')
  assert.deepEqual(idleMotionAt(start), { key, elapsed: 0 })
  assert.deepEqual(idleMotionAt(end - 1), { key, elapsed: end - start - 1 })
  assert.deepEqual(idleMotionAt(end), { key: 'gentle', elapsed: 0 })
}
assert.deepEqual(idleMotionAt(45000 + 11520), { key: 'hairpin', elapsed: 0 })

const clock = new AmbientClock(0, () => 0)
const area = {x:-1500, y:-50, width:1500, height:950}
const pet = {x:-830, y:280, width:180, height:220}
const at = (now, allow=true) => clock.sample(now, pet, area, allow)
assert.equal(at(54000).pose,'rest')
assert.equal(at(55000).pose,'affection')
assert.equal(at(57400).pose,'rest')
assert.equal(at(240000,false).pose,'affection')
assert.equal(at(243000).pose,'corner-walk')
const midway=at(246000); assert.ok(midway.position.y>pet.y && midway.position.y<664)
assert.deepEqual(at(260000).position,{x:-196,y:664})
assert.equal(at(260075).pose,'corner-settle')
assert.equal(at(260919).pose,'corner-settle')
assert.equal(at(260920).pose,'corner-poke')
assert.equal(at(272920).pose,'rest')
clock.reset(300000)
assert.equal(at(354999).pose,'rest')
assert.equal(at(355000).pose,'affection')
clock.reset(355010); assert.equal(at(355020).pose,'rest')
console.log('PASS deterministic idle, recurring affection, corner travel on secondary display, poking, interruption')
