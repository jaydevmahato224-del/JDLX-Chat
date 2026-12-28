import assert from 'node:assert/strict'
import test from 'node:test'
import { buddyFloorY, buddyPlayBottom } from './buddyEngine.js'
import {
  classifyImpact,
  createBuddyBody,
  launchJumpTo,
  releaseToss,
  solveParabolicJump,
  startMoveTo,
  stepBuddyPhysics,
  wakeFromStun,
} from './buddyPhysics.js'

function simulate(body, seconds, bounds = { minX: 120, maxX: 800, minY: 2, maxY: 60 }) {
  const allEvents = []
  const frames = Math.ceil(seconds * 60)
  for (let i = 0; i < frames; i += 1) {
    const ev = stepBuddyPhysics(body, 1 / 60, bounds)
    allEvents.push(...ev)
    if (body.atRest && i > 10) break
  }
  return allEvents
}

test('solveParabolicJump launches along a smooth upward arc and lands on target', () => {
  const { vx, vy, flightTime } = solveParabolicJump(44, 4, 300, 26, { arcHeight: 28 })
  assert.ok(vx > 0)
  assert.ok(vy < 0)
  assert.ok(flightTime > 0.25 && flightTime < 1.2)

  const body = createBuddyBody({ x: 44, y: 4, floorY: 26 })
  launchJumpTo(body, 300, 26, { arcHeight: 28, floorYAfter: 26, crouchSec: 0 })
  const events = simulate(body, 2.0, { minX: 0, maxX: 800, minY: -80, maxY: 60 })
  assert.ok(events.includes('land'))
  assert.ok(Math.abs(body.x - 300) < 2)
  assert.ok(Math.abs(body.y - 26) < 1)
  assert.equal(body.onGround, true)
  assert.equal(body.atRest, true)
})

test('jumping from the composer to a higher message lands only on the way down', () => {
  const body = createBuddyBody({ x: 450, y: 520, floorY: 520 })
  const bounds = { minX: 386, maxX: 1300, minY: 130, maxY: 520 }
  launchJumpTo(body, 840, 186, { crouchSec: 0, spin: true })
  const first = stepBuddyPhysics(body, 1 / 60, bounds)
  assert.ok(!first.includes('land'))
  assert.ok(body.x > 450 && body.x < 840 && body.y < 520 && body.y > 186)
  assert.ok(body.flipping)
  const events = simulate(body, 2, bounds)
  assert.equal(events.filter(event => event === 'land').length, 1)
  assert.deepEqual([body.x, body.y, body.atRest], [840, 186, true])
})

test('rotation or a narrower pane cannot leave a walking Buddy running against a wall', () => {
  for (const mode of ['walk', 'run', 'think_walk', 'hop_skip']) {
    const body = createBuddyBody({ x: 150, y: 26, floorY: 26 })
    startMoveTo(body, 560, mode, 26)
    simulate(body, 0.3)
    simulate(body, 4, { minX: 8, maxX: 278, minY: 0, maxY: 600 })
    assert.equal(body.atRest, true, mode)
    assert.equal(body.x, 278)
  }
})

test('run movement accelerates, triggers skid-to-stop, and settles to rest without teleporting', () => {
  const body = createBuddyBody({ x: 180, y: 26, floorY: 26 })
  startMoveTo(body, 600, 'run', 26)
  let maxVx = 0
  let sawRun = false
  let sawSkid = false
  for (let i = 0; i < 300; i += 1) {
    const ev = stepBuddyPhysics(body, 1 / 60, { minX: 120, maxX: 800, minY: 2, maxY: 60 })
    maxVx = Math.max(maxVx, Math.abs(body.vx))
    if (body.lastPose === 'run') sawRun = true
    if (ev.includes('skid')) sawSkid = true
    if (body.atRest && i > 20) break
  }
  assert.equal(sawRun, true)
  assert.equal(sawSkid, true)
  assert.ok(maxVx > 150)
  assert.ok(Math.abs(body.x - 600) < 8)
  assert.equal(body.atRest, true)
})

test('belly slide glides with momentum and decelerates smoothly to rest', () => {
  const body = createBuddyBody({ x: 200, y: 26, floorY: 26 })
  startMoveTo(body, 650, 'slide', 26)
  let sawSlide = false
  for (let i = 0; i < 300; i += 1) {
    stepBuddyPhysics(body, 1 / 60, { minX: 120, maxX: 800, minY: 2, maxY: 60 })
    if (body.lastPose === 'slide') sawSlide = true
    if (body.atRest && i > 20) break
  }
  assert.equal(sawSlide, true)
  assert.ok(body.x > 280)
  assert.equal(body.sliding, false)
  assert.equal(body.atRest, true)
})

test('tossed Buddy bounces off safe header walls and floor before settling inside bounds', () => {
  const body = createBuddyBody({ x: 400, y: 14, floorY: 26 })
  releaseToss(body, 580, -240, 26)
  const events = simulate(body, 7.5, { minX: 160, maxX: 500, minY: 2, maxY: 26 })
  assert.ok(events.includes('wall_bounce'))
  assert.ok(events.includes('land'))
  assert.ok(body.x >= 160 && body.x <= 500)
  assert.equal(body.y, 26)
  assert.equal(body.atRest, true)
})

test('crouch anticipation launches flip jump cleanly and stops flipping on landing', () => {
  const body = createBuddyBody({ x: 300, y: 26, floorY: 26 })
  launchJumpTo(body, 480, 26, { arcHeight: 36, floorYAfter: 26, spin: true, crouchSec: 0.08 })
  let sawFlip = false
  for (let i = 0; i < 180; i += 1) {
    stepBuddyPhysics(body, 1 / 60, { minX: 120, maxX: 800, minY: -80, maxY: 60 })
    if (body.lastPose === 'flip') sawFlip = true
    if (body.atRest && i > 20) break
  }
  assert.equal(sawFlip, true)
  assert.equal(body.flipping, false)
  assert.equal(body.spinDeg, 0)
  assert.equal(body.atRest, true)
})

test('think_walk paces calmly at deliberate thinking speed and settles cleanly', () => {
  const body = createBuddyBody({ x: 200, y: 26, floorY: 26 })
  startMoveTo(body, 420, 'think_walk', 26)
  let sawThinkWalk = false
  let maxVx = 0
  for (let i = 0; i < 420; i += 1) {
    stepBuddyPhysics(body, 1 / 60, { minX: 120, maxX: 800, minY: 2, maxY: 60 })
    maxVx = Math.max(maxVx, Math.abs(body.vx))
    if (body.lastPose === 'think_walk') sawThinkWalk = true
    if (body.atRest && i > 20) break
  }
  assert.equal(sawThinkWalk, true)
  assert.ok(maxVx <= 70)
  assert.ok(Math.abs(body.x - 420) < 6)
  assert.equal(body.atRest, true)
})

test('classifyImpact scales bump -> dizzy -> ko cleanly from speed and dizzy meter', () => {
  assert.equal(classifyImpact(100, 0), 'soft')
  assert.equal(classifyImpact(240, 0), 'bump')
  assert.equal(classifyImpact(380, 0), 'dizzy')
  assert.equal(classifyImpact(560, 0), 'ko')
  assert.equal(classifyImpact(220, 2.2), 'ko')
})

test('a hard downward throw and recovery stay above a rising composer', () => {
  const size = 32
  const start = buddyPlayBottom({ viewportBottom: 844, messagesBottom: 778 })
  const body = createBuddyBody({ x: 190, y: 690 })
  releaseToss(body, 0, 880, buddyFloorY(start, size))
  let fainted = false
  for (let i = 0; i < 500 && !body.atRest; i++) {
    const bottom = i < 60 ? start : 440
    stepBuddyPhysics(body, 1 / 60, { minY: 6, maxY: buddyFloorY(bottom, size) })
    assert.ok(body.y + size < bottom)
    if (body.stunState === 'fainted') fainted = true
  }
  assert.ok(fainted && body.atRest)
  assert.equal(body.stunState, 'none')
})

test('hard wall slam makes Buddy dizzy, severe slam causes fainted KO then recovery', () => {
  // Moderate slam -> dizzy (chakkar aana), then wakes up cleanly
  const dizzyBody = createBuddyBody({ x: 300, y: 180, floorY: 360 })
  releaseToss(dizzyBody, 410, -40, 360)
  const dizzyEvents = simulate(dizzyBody, 7.5, { minX: 6, maxX: 460, minY: 6, maxY: 360 })
  assert.ok(dizzyEvents.includes('impact_dizzy'))
  assert.ok(dizzyEvents.includes('stun_recover'))
  assert.equal(dizzyBody.stunState, 'none')
  assert.equal(dizzyBody.atRest, true)

  // Severe slam -> fainted KO (behos hona) with sideways flop angle then recovery
  const koBody = createBuddyBody({ x: 320, y: 160, floorY: 360 })
  releaseToss(koBody, 760, -80, 360)
  let sawFainted = false
  let sawKoEvent = false
  let sawRecover = false
  for (let i = 0; i < 500; i += 1) {
    const ev = stepBuddyPhysics(koBody, 1 / 60, { minX: 6, maxX: 460, minY: 6, maxY: 360 })
    if (ev.includes('impact_ko')) sawKoEvent = true
    if (ev.includes('stun_recover')) sawRecover = true
    if (koBody.lastPose === 'fainted') sawFainted = true
    if (koBody.atRest && i > 40) break
  }
  assert.equal(sawKoEvent, true)
  assert.equal(sawFainted, true)
  assert.equal(sawRecover, true)
  assert.equal(koBody.stunState, 'none')
  assert.equal(koBody.atRest, true)
})

test('ceiling bonk triggers impact reaction and wakeFromStun clears KO early', () => {
  const body = createBuddyBody({ x: 200, y: 80, floorY: 360 })
  releaseToss(body, 20, -680, 360)
  const ev = simulate(body, 0.6, { minX: 6, maxX: 460, minY: 6, maxY: 360 })
  assert.ok(ev.includes('ceiling_bonk'))
  assert.ok(body.stunState === 'dizzy' || body.stunState === 'fainted')

  const prev = wakeFromStun(body, { hopImpulse: -195 })
  assert.ok(prev === 'dizzy' || prev === 'fainted')
  assert.equal(body.stunState, 'none')
  assert.equal(body.stunTimer, 0)
  assert.equal(body.onGround, false)
})

test('aggressive shake on release immediately induces dizzy stun', () => {
  const body = createBuddyBody({ x: 220, y: 200, floorY: 360 })
  releaseToss(body, 90, -20, 360, { shakeIntensity: 0.9 })
  assert.equal(body.stunState, 'dizzy')
  assert.equal(body.lastStunWasThrown, true)
  assert.ok(body.stunTimer > 1.5)
})

test('autonomous header slip_fall and gentle drops never faint or blame the user for throwing', () => {
  // High autonomous slip from chat header (~560px drop)
  const slipBody = createBuddyBody({ x: 180, y: 80, floorY: 640 })
  slipBody.moveMode = 'slip_fall'
  slipBody.wasThrown = false
  slipBody.onGround = false
  slipBody.vx = 36
  slipBody.vy = 25
  const slipEvents = simulate(slipBody, 6, { minX: 6, maxX: 390, minY: 6, maxY: 640 })
  assert.ok(slipEvents.includes('land'))
  assert.equal(slipEvents.includes('impact_ko'), false)
  assert.equal(slipEvents.includes('impact_dizzy'), false)
  assert.equal(slipEvents.includes('impact_bump'), false)
  assert.equal(slipBody.stunState, 'none')
  assert.equal(slipBody.lastStunWasThrown, false)
  assert.equal(slipBody.atRest, true)

  // Gentle manual drop with zero fling velocity from high up
  const dropBody = createBuddyBody({ x: 180, y: 80, floorY: 640 })
  releaseToss(dropBody, 0, 0, 640, { shakeIntensity: 0, userThrew: false })
  const dropEvents = simulate(dropBody, 6, { minX: 6, maxX: 390, minY: 6, maxY: 640 })
  assert.ok(dropEvents.includes('land'))
  assert.equal(dropEvents.includes('impact_ko'), false)
  assert.equal(dropEvents.includes('impact_dizzy'), false)
  assert.equal(dropBody.stunState, 'none')
  assert.equal(dropBody.wasThrown, false)
  assert.equal(dropBody.atRest, true)

  // Real hard fling still triggers KO and flags lastStunWasThrown = true
  const throwBody = createBuddyBody({ x: 180, y: 80, floorY: 640 })
  releaseToss(throwBody, 0, 880, 640)
  simulate(throwBody, 1.5, { minX: 6, maxX: 390, minY: 6, maxY: 640 })
  assert.equal(throwBody.lastStunWasThrown, true)
})
