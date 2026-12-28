/**
 * Real 2D kinematic & spring physics engine for JDLX Buddy (zero dependencies,
 * React-free, unit-testable). Drives smooth acceleration, gravity, parabolic
 * perch hops, squash-and-stretch landings, skid braking, belly slides, 360° flips,
 * wall bounces, and drag-and-toss throwing — stopping automatically at rest
 * for zero idle CPU usage.
 */

export const PHYSICS_CONSTANTS = Object.freeze({
  gravity: 1180,          // px/s² downward
  maxDt: 0.05,            // clamp frame spike so tab resume never teleports
  floorRestitution: 0.42, // playful vertical bounce on landing
  wallRestitution: 0.64,  // crisp bounce off viewport/header walls
  ceilingRestitution: 0.52,
  groundFriction: 7.2,    // normal deceleration damping (1/s)
  slideFriction: 2.15,    // low-friction penguin belly slide (1/s)
  walkAccel: 420,         // px/s²
  walkMaxSpeed: 105,      // px/s
  thinkWalkAccel: 280,    // px/s² calm deliberate thinking pace
  thinkWalkMaxSpeed: 64,  // px/s hands-behind-back stroll
  runAccel: 860,          // px/s²
  runMaxSpeed: 235,       // px/s
  springK: 260,           // squash/stretch & tilt spring stiffness
  springDamp: 24,         // near-critical damping (ζ≈0.74) for silky zero-jitter settle
  restSpeedThreshold: 6,  // px/s
  restDistThreshold: 2.5, // px
  maxTossSpeed: 880,      // px/s clamp for thrown Buddy (high enough for punchy slams)
  bumpThreshold: 190,     // px/s normal impact -> light bump / ouch
  dizzyThreshold: 330,    // px/s normal impact -> dizzy (chakkar aana)
  koThreshold: 495,       // px/s normal impact -> KO / fainted (behos hona)
  dizzyScoreWarn: 1.15,   // accumulated stun score -> dizzy even on lighter hit
  dizzyScoreKo: 2.0,      // accumulated stun score -> KO / faint on repeat slam
  dizzyDecayPerSec: 0.28, // dizzy meter cools off naturally
  bumpDurationSec: 0.85,
  dizzyDurationSec: 2.8,
  koDurationSec: 3.8,
})

export const TRICK_KINDS = Object.freeze([
  'think_walk',
  'sit_perch',
  'run_dash',
  'think_pause',
  'belly_slide',
  'spin_flip',
  'hop_skip',
  'peek_back',
  'waddle_patrol',
  'peek_bounce',
])

export function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v))
}

/**
 * Solves initial velocity `(vx, vy)` to launch cleanly from `(fromX, fromY)`
 * to `(toX, toY)` under gravity with a natural parabolic arc peaking above
 * the higher endpoint. Never teleports!
 */
export function solveParabolicJump(fromX, fromY, toX, toY, { arcHeight = 28, gravity = PHYSICS_CONSTANTS.gravity } = {}) {
  const apexY = Math.min(fromY, toY) - Math.max(12, arcHeight)
  const rise = Math.max(4, fromY - apexY)
  const fall = Math.max(4, toY - apexY)
  const vy = -Math.sqrt(2 * gravity * rise)
  const tUp = Math.sqrt((2 * rise) / gravity)
  const tDown = Math.sqrt((2 * fall) / gravity)
  const flightTime = Math.max(0.26, tUp + tDown)
  const vx = (toX - fromX) / flightTime
  return { vx, vy, flightTime }
}

/**
 * Classifies collision impact severity from normal impact speed (px/s) and
 * accumulated `dizzyScore`. Returns 'soft' | 'bump' | 'dizzy' | 'ko'.
 */
export function classifyImpact(impactSpeed = 0, dizzyScore = 0) {
  const speed = Math.abs(Number(impactSpeed) || 0)
  const score = Math.max(0, Number(dizzyScore) || 0)
  if (speed >= PHYSICS_CONSTANTS.koThreshold || (speed >= PHYSICS_CONSTANTS.bumpThreshold && score >= PHYSICS_CONSTANTS.dizzyScoreKo)) {
    return 'ko'
  }
  if (speed >= PHYSICS_CONSTANTS.dizzyThreshold || score >= PHYSICS_CONSTANTS.dizzyScoreWarn) {
    return 'dizzy'
  }
  if (speed >= PHYSICS_CONSTANTS.bumpThreshold) {
    return 'bump'
  }
  return 'soft'
}

/**
 * Maps current velocity, stun, & physical mode to a visual animation pose string.
 */
export function resolvePhysicsPose(body) {
  if (body.dragging) return body.dizzyScore >= PHYSICS_CONSTANTS.dizzyScoreWarn ? 'dizzy' : 'drag'
  if (body.stunState === 'fainted') return 'fainted'
  if (body.stunState === 'dizzy' && body.onGround && Math.abs(body.vx) < 85) return 'dizzy'
  if (body.crouchTimer > 0) return 'crouch'
  if (body.sliding && body.onGround && Math.abs(body.vx) > 28) return 'slide'
  if (!body.onGround) return body.flipping ? 'flip' : (body.stunState === 'dizzy' ? 'dizzy' : 'air')
  if (body.stunState === 'bump' && Math.abs(body.vx) < 85) return 'ouch'
  if (body.skidding) return 'skid'
  const speed = Math.abs(body.vx)
  if (body.moveMode === 'think_walk' && speed >= 8) return 'think_walk'
  if (speed >= 102) return 'run'
  if (speed >= 10) return 'walk'
  return 'idle'
}

/**
 * Creates a mutable physics body instance driven by `stepBuddyPhysics(body, dt, bounds)`.
 * No timers or DOM calls inside — caller runs rAF only while `!body.atRest`.
 */
export function createBuddyBody({ x = 44, y = 6, floorY = 26 } = {}) {
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    floorY,
    targetX: null,
    targetY: null,
    moveMode: 'idle', // 'idle' | 'walk' | 'run' | 'slide' | 'jump_arc' | 'hop_skip' | 'free'
    facing: 'right',
    onGround: true,
    dragging: false,
    sliding: false,
    skidding: false,
    flipping: false,
    crouchTimer: 0,
    hopRemaining: 0,
    pendingArc: null, // { toX, toY, arcHeight, floorYAfter, onComplete }
    pendingSpin: false,
    // Visual spring states (squash/stretch + rotation + flip spin)
    scaleX: 1,
    scaleY: 1,
    vScaleX: 0,
    vScaleY: 0,
    tiltDeg: 0,
    vTiltDeg: 0,
    spinDeg: 0,
    spinVel: 0,
    // Discrete event callbacks emitted cleanly from step()
    lastPose: 'idle',
    atRest: true,
    restFrames: 0,
    landedBounceCount: 0,
    // Collision / stun / dizzy / KO physics state
    stunState: 'none', // 'none' | 'bump' | 'dizzy' | 'fainted'
    stunTimer: 0,
    dizzyScore: 0,
    koRestAngle: 0,
    wasThrown: false,        // true only when the user actually flung/shook Buddy
    lastStunWasThrown: false,
    lastCollision: null, // { surface, speed, severity, x, y }
  }
}

export function triggerSquash(body, sx, sy) {
  body.scaleX = sx
  body.scaleY = sy
  body.atRest = false
  body.restFrames = 0
}

/**
 * Applies a surface-accurate impact reaction (wall/ceiling/floor slam),
 * incrementing the dizzy meter and escalating bump -> dizzy -> fainted KO.
 */
export function applyImpact(body, surface, rawImpactSpeed, hitX, hitY, events = []) {
  const speed = Math.abs(Number(rawImpactSpeed) || 0)
  const projectedScore = body.dizzyScore + (speed >= PHYSICS_CONSTANTS.koThreshold ? 1.35 : speed >= PHYSICS_CONSTANTS.dizzyThreshold ? 0.95 : speed >= PHYSICS_CONSTANTS.bumpThreshold ? 0.45 : 0)
  const severity = classifyImpact(speed, projectedScore)
  if (severity === 'soft') return severity

  body.dizzyScore = Math.min(3.5, projectedScore)
  body.lastCollision = { surface, speed: Math.round(speed), severity, x: Math.round(hitX), y: Math.round(hitY) }
  body.atRest = false
  body.restFrames = 0

  const isHorizontalWall = surface === 'left' || surface === 'right'
  if (isHorizontalWall) {
    if (severity === 'ko') triggerSquash(body, 0.62, 1.34)
    else if (severity === 'dizzy') triggerSquash(body, 0.68, 1.28)
    else triggerSquash(body, 0.78, 1.18)
  } else {
    if (severity === 'ko') triggerSquash(body, 1.38, 0.62)
    else if (severity === 'dizzy') triggerSquash(body, 1.3, 0.7)
    else triggerSquash(body, 1.22, 0.8)
  }

  if (severity === 'ko') {
    const alreadyFainted = body.stunState === 'fainted'
    body.stunState = 'fainted'
    body.lastStunWasThrown = Boolean(body.wasThrown)
    body.stunTimer = alreadyFainted ? body.stunTimer : PHYSICS_CONSTANTS.koDurationSec
    body.koRestAngle = surface === 'left' ? 88 : surface === 'right' ? -88 : (body.vx >= 0 ? 88 : -88)
    if (!alreadyFainted) events.push('impact_ko')
  } else if (severity === 'dizzy') {
    if (body.stunState !== 'fainted') {
      body.stunState = 'dizzy'
      body.lastStunWasThrown = Boolean(body.wasThrown)
      body.stunTimer = Math.max(body.stunTimer, PHYSICS_CONSTANTS.dizzyDurationSec)
    }
    events.push('impact_dizzy')
  } else if (severity === 'bump') {
    if (body.stunState === 'none') {
      body.stunState = 'bump'
      body.lastStunWasThrown = Boolean(body.wasThrown)
      body.stunTimer = PHYSICS_CONSTANTS.bumpDurationSec
    }
    events.push('impact_bump')
  }

  if (surface === 'ceiling') events.push('ceiling_bonk')
  return severity
}

/**
 * Gently wakes Buddy up early from dizzy/fainted stun (e.g. user pokes/taps it).
 */
export function wakeFromStun(body, { hopImpulse = -195 } = {}) {
  const previous = body.stunState
  body.stunState = 'none'
  body.stunTimer = 0
  body.koRestAngle = 0
  body.wasThrown = false
  body.dizzyScore = Math.max(0, body.dizzyScore * 0.25)
  if (hopImpulse < 0) {
    body.vy = hopImpulse
    body.onGround = false
    body.scaleX = 0.86
    body.scaleY = 1.18
  }
  body.atRest = false
  body.restFrames = 0
  return previous
}

export function launchJumpTo(body, toX, toY, {
  arcHeight = 32,
  floorYAfter = toY,
  spin = false,
  crouchSec = 0.09,
} = {}) {
  body.targetX = toX
  body.targetY = toY
  body.sliding = false
  body.skidding = false
  body.moveMode = 'jump_arc'
  body.pendingSpin = Boolean(spin)
  if (toX < body.x - 2) body.facing = 'left'
  else if (toX > body.x + 2) body.facing = 'right'
  body.pendingArc = { toX, toY, arcHeight, floorYAfter }
  body.crouchTimer = Math.max(0, crouchSec)
  body.atRest = false
  body.restFrames = 0
  if (crouchSec > 0) {
    body.scaleX = 1.18
    body.scaleY = 0.78
  } else {
    _firePendingArc(body)
  }
}

function _firePendingArc(body) {
  const arc = body.pendingArc
  if (!arc) return
  body.pendingArc = null
  body.floorY = arc.floorYAfter
  const { vx, vy, flightTime } = solveParabolicJump(body.x, body.y, arc.toX, arc.toY, {
    arcHeight: arc.arcHeight,
  })
  body.vx = vx
  body.vy = vy
  body.onGround = false
  body.scaleX = 0.86
  body.scaleY = 1.18
  if (body.pendingSpin) {
    body.flipping = true
    body.spinDeg = 0
    body.spinVel = (body.facing === 'left' ? -1 : 1) * (360 / Math.max(0.32, flightTime))
    body.pendingSpin = false
  }
}

export function startMoveTo(body, targetX, mode = 'run', floorY = body.floorY) {
  body.floorY = floorY
  body.targetX = targetX
  body.moveMode = mode
  body.sliding = mode === 'slide'
  body.skidding = false
  body.flipping = false
  body.pendingArc = null
  body.crouchTimer = mode === 'slide' ? 0.08 : 0
  body.atRest = false
  body.restFrames = 0
  if (mode === 'slide') {
    const dir = targetX < body.x ? -1 : 1
    body.facing = dir < 0 ? 'left' : 'right'
    body.vx = dir * 275
    body.scaleX = 1.24
    body.scaleY = 0.72
  } else if (mode === 'hop_skip') {
    body.hopRemaining = 3
  }
}

export function applyVerticalHop(body, impulseVy = -225, { spin = false } = {}) {
  body.vy = impulseVy
  body.onGround = false
  body.sliding = false
  body.skidding = false
  body.scaleX = 0.84
  body.scaleY = 1.2
  if (spin) {
    body.flipping = true
    body.spinDeg = 0
    body.spinVel = (body.facing === 'left' ? -1 : 1) * 760
  }
  body.atRest = false
  body.restFrames = 0
}

export function releaseToss(body, vx, vy, floorY, { shakeIntensity = 0, userThrew = null } = {}) {
  body.dragging = false
  body.onGround = false
  body.sliding = false
  body.skidding = false
  body.targetX = null
  body.targetY = null
  body.pendingArc = null
  body.moveMode = 'free'
  body.floorY = floorY
  body.vx = clamp(vx, -PHYSICS_CONSTANTS.maxTossSpeed, PHYSICS_CONSTANTS.maxTossSpeed)
  body.vy = clamp(vy, -PHYSICS_CONSTANTS.maxTossSpeed, PHYSICS_CONSTANTS.maxTossSpeed)
  body.landedBounceCount = 0
  if (Math.abs(body.vx) > 20) body.facing = body.vx < 0 ? 'left' : 'right'

  const speed = Math.hypot(body.vx, body.vy)
  const thrown = userThrew != null ? Boolean(userThrew) : (speed >= 240 || shakeIntensity >= 0.55)
  body.wasThrown = thrown

  // Aggressive shaking while grabbed induces dizzy spin right on release!
  if (shakeIntensity >= 0.7) {
    body.dizzyScore = Math.min(3.0, body.dizzyScore + 1.05 * shakeIntensity)
    if (body.stunState !== 'fainted') {
      body.stunState = 'dizzy'
      body.lastStunWasThrown = true
      body.stunTimer = Math.max(body.stunTimer, PHYSICS_CONSTANTS.dizzyDurationSec * 0.9)
    }
  }

  if (thrown && (Math.abs(body.vx) > 260 || speed > 360)) {
    body.flipping = true
    body.spinDeg = body.tiltDeg
    const dir = Math.abs(body.vx) > 40 ? Math.sign(body.vx) : (body.facing === 'left' ? -1 : 1)
    body.spinVel = dir * clamp(speed * 1.15, 380, 920)
  }
  body.atRest = false
  body.restFrames = 0
}

/**
 * Advances physics by `rawDt` seconds and returns discrete events emitted
 * (`['takeoff']`, `['land']`, `['skid']`, `['wall_bounce']`, `['ceiling_bonk']`,
 * `['impact_bump']`, `['impact_dizzy']`, `['impact_ko']`, `['stun_recover']`).
 */
export function stepBuddyPhysics(body, rawDt, {
  minX = 0,
  maxX = 800,
  minY = 2,
  maxY = 600,
  allowHorizontalBounce = true,
  speedScale = 1,
} = {}) {
  const dt = clamp(rawDt, 0.001, PHYSICS_CONSTANTS.maxDt)
  const events = []

  if (body.dragging) {
    // Subtle dangle spring while held (wider swing when shaken rapidly)
    const targetTilt = clamp(-body.vx * 0.048, -32, 32)
    body.tiltDeg += (targetTilt - body.tiltDeg) * Math.min(1, dt * 14)
    body.scaleX += (0.94 - body.scaleX) * Math.min(1, dt * 12)
    body.scaleY += (1.08 - body.scaleY) * Math.min(1, dt * 12)
    body.lastPose = resolvePhysicsPose(body)
    body.atRest = false
    return events
  }

  // Cool down dizzy meter gently over time
  if (body.dizzyScore > 0 && body.stunState !== 'fainted') {
    body.dizzyScore = Math.max(0, body.dizzyScore - PHYSICS_CONSTANTS.dizzyDecayPerSec * dt)
  }

  // Count down active stun (bump / dizzy / fainted) once settled on the ground
  if (body.stunTimer > 0 && body.onGround && body.moveMode !== 'free') {
    body.stunTimer -= dt
    if (body.stunTimer <= 0) {
      const recoveredFrom = body.stunState
      body.stunTimer = 0
      body.stunState = 'none'
      body.koRestAngle = 0
      if (recoveredFrom === 'fainted' || recoveredFrom === 'dizzy') {
        body.dizzyScore = Math.max(0, body.dizzyScore * 0.2)
        body.vy = recoveredFrom === 'fainted' ? -175 : -95
        body.onGround = false
        triggerSquash(body, 0.88, 1.16)
        events.push('stun_recover')
      }
    }
  }

  // Anticipation crouch before takeoff
  if (body.crouchTimer > 0) {
    body.crouchTimer -= dt
    if (body.crouchTimer <= 0) {
      body.crouchTimer = 0
      if (body.pendingArc) {
        _firePendingArc(body)
        events.push('takeoff')
      }
    }
  } else {
    // Horizontal steering / momentum / friction
    if (body.onGround) {
      if (body.moveMode === 'walk' || body.moveMode === 'think_walk' || body.moveMode === 'run' || body.moveMode === 'hop_skip') {
        if (body.targetX != null) {
          // Rotation and split-screen can move the destination past a wall.
          // Retarget so the walk can finish and release its animation frame.
          body.targetX = clamp(body.targetX, minX, maxX)
          const dx = body.targetX - body.x
          const dist = Math.abs(dx)
          const dir = dx < 0 ? -1 : 1
          const isRun = body.moveMode === 'run'
          const isThinkWalk = body.moveMode === 'think_walk'
          const maxSpd = (isRun ? PHYSICS_CONSTANTS.runMaxSpeed : isThinkWalk ? PHYSICS_CONSTANTS.thinkWalkMaxSpeed : PHYSICS_CONSTANTS.walkMaxSpeed) * speedScale
          const accel = (isRun ? PHYSICS_CONSTANTS.runAccel : isThinkWalk ? PHYSICS_CONSTANTS.thinkWalkAccel : PHYSICS_CONSTANTS.walkAccel) * speedScale

          if (dist <= 1.5) {
            body.x = body.targetX
            body.vx = 0
            body.targetX = null
            body.skidding = false
            body.moveMode = 'idle'
          } else {
            // Braking distance check for realistic skid-to-stop with silky arrival
            const stopDist = (body.vx * body.vx) / (2 * Math.max(260, accel))
            if (dist <= Math.max(28, stopDist + 8)) {
              const prevSpeed = Math.abs(body.vx)
              if (prevSpeed > 68 && Math.sign(body.vx) === dir) {
                if (!body.skidding) events.push('skid')
                body.skidding = true
              } else {
                body.skidding = false
              }
              const dampedSpeed = prevSpeed * Math.exp(-PHYSICS_CONSTANTS.groundFriction * 1.15 * dt)
              const approachFloor = Math.min(maxSpd * 0.45, Math.max(14, dist * 4.5))
              body.vx = dir * Math.max(dampedSpeed, approachFloor)
              body.facing = dir < 0 ? 'left' : 'right'
            } else {
              body.skidding = false
              body.vx += dir * accel * dt
              body.vx = clamp(body.vx, -maxSpd, maxSpd)
              body.facing = dir < 0 ? 'left' : 'right'
            }

            if (body.moveMode === 'hop_skip' && body.hopRemaining > 0 && dist > 18) {
              body.hopRemaining -= 1
              applyVerticalHop(body, -195)
              events.push('takeoff')
            }
          }
        } else {
          body.moveMode = 'idle'
        }
      } else if (body.moveMode === 'slide') {
        body.vx *= Math.exp(-PHYSICS_CONSTANTS.slideFriction * dt)
        if (Math.abs(body.vx) < 22) {
          body.vx = 0
          body.sliding = false
          body.targetX = null
          body.moveMode = 'idle'
          triggerSquash(body, 0.9, 1.12)
        }
      } else {
        // Free / idle ground damping
        body.vx *= Math.exp(-PHYSICS_CONSTANTS.groundFriction * dt)
        if (Math.abs(body.vx) < PHYSICS_CONSTANTS.restSpeedThreshold) body.vx = 0
      }
    }

    // Apply horizontal motion
    body.x += body.vx * dt

    // Safe horizontal wall collisions (bounce + surface-accurate impact reactions)
    if (body.x < minX) {
      const impactVx = Math.abs(body.vx)
      body.x = minX
      if (allowHorizontalBounce && impactVx > 35) {
        body.vx = impactVx * PHYSICS_CONSTANTS.wallRestitution
        body.facing = 'right'
        if (body.flipping) body.spinVel = -body.spinVel * 0.65
        if (body.moveMode === 'free' && body.wasThrown) {
          applyImpact(body, 'left', impactVx, minX, body.y, events)
        } else {
          triggerSquash(body, 0.82, 1.14)
        }
        events.push('wall_bounce')
      } else {
        body.vx = 0
      }
    } else if (body.x > maxX) {
      const impactVx = Math.abs(body.vx)
      body.x = maxX
      if (allowHorizontalBounce && impactVx > 35) {
        body.vx = -impactVx * PHYSICS_CONSTANTS.wallRestitution
        body.facing = 'left'
        if (body.flipping) body.spinVel = -body.spinVel * 0.65
        if (body.moveMode === 'free' && body.wasThrown) {
          applyImpact(body, 'right', impactVx, maxX, body.y, events)
        } else {
          triggerSquash(body, 0.82, 1.14)
        }
        events.push('wall_bounce')
      } else {
        body.vx = 0
      }
    }

    // Vertical gravity & landing bounce
    if (!body.onGround) {
      body.vy += PHYSICS_CONSTANTS.gravity * dt
      body.y += body.vy * dt

      // Top ceiling collision with real bonk reaction when thrown hard
      if (body.y < minY) {
        const impactVy = Math.abs(body.vy)
        body.y = minY
        if (body.vy < 0) {
          body.vy = impactVy * (body.moveMode === 'free' ? PHYSICS_CONSTANTS.ceilingRestitution : 0.3)
          if (body.flipping) body.spinVel = -body.spinVel * 0.7
          if (body.moveMode === 'free' && body.wasThrown) {
            applyImpact(body, 'ceiling', impactVy, body.x, minY, events)
          }
        }
      }

      // Spin angle integration during flips / hard toss tumbles
      if (body.flipping) {
        body.spinDeg += body.spinVel * dt
      }

      const activeFloor = clamp(body.floorY, minY, maxY)
      // A jump to a higher perch starts below its landing surface.
      if (body.y >= activeFloor && (body.moveMode !== 'jump_arc' || body.vy >= 0)) {
        const impactVy = body.vy
        // Mild gravity drops shouldn't instantly KO; slamming downward or high falls do!
        const effectiveFloorImpact = impactVy * 0.62
        body.y = activeFloor
        if (body.moveMode === 'jump_arc') {
          // Crisp arc landing right at target coordinate (zero overshoot off avatar/bubble perch)
          if (body.targetX != null) body.x = clamp(body.targetX, minX, maxX)
          body.vx = 0
          body.vy = 0
          body.onGround = true
          body.moveMode = 'idle'
          body.targetX = null
          body.targetY = null
          body.flipping = false
          body.spinDeg = 0
          body.spinVel = 0
          triggerSquash(body, 1.24, 0.76)
          events.push('land')
        } else if (impactVy > 155 && body.landedBounceCount < 2) {
          const isSoftSelfFall = body.moveMode === 'slip_fall' || !body.wasThrown
          body.vy = -impactVy * (isSoftSelfFall ? 0.32 : PHYSICS_CONSTANTS.floorRestitution)
          body.vx *= isSoftSelfFall ? 0.55 : 0.78
          body.landedBounceCount += 1
          body.flipping = false
          body.spinDeg = 0
          body.spinVel = 0
          if (body.moveMode === 'free' && body.wasThrown && effectiveFloorImpact >= PHYSICS_CONSTANTS.bumpThreshold) {
            applyImpact(body, 'floor', effectiveFloorImpact, body.x, activeFloor, events)
          } else {
            triggerSquash(body, 1.24, 0.76)
          }
          events.push('land')
        } else {
          body.vy = 0
          body.onGround = true
          body.landedBounceCount = 0
          body.flipping = false
          body.spinDeg = 0
          body.spinVel = 0
          const wasFree = body.moveMode === 'free'
          const wasThrown = Boolean(body.wasThrown)
          if (wasFree || body.moveMode === 'slip_fall') {
            body.moveMode = 'idle'
            body.wasThrown = false
          }
          if (wasFree && wasThrown && effectiveFloorImpact >= PHYSICS_CONSTANTS.bumpThreshold) {
            applyImpact(body, 'floor', effectiveFloorImpact, body.x, activeFloor, events)
            events.push('land')
          } else if (impactVy > 65) {
            triggerSquash(body, 1.18, 0.82)
            events.push('land')
          }
        }
      }
    } else if (body.y > maxY) {
      body.y = maxY
    }
  }

  // Smooth posture tilt target from real physics + stun states
  let targetTilt = 0
  if (body.stunState === 'fainted' && body.onGround) {
    targetTilt = body.koRestAngle || 88
  } else if (body.stunState === 'dizzy' && body.onGround) {
    targetTilt = Math.sin(body.stunTimer * 10.5) * 12
  } else if (body.sliding) {
    targetTilt = body.facing === 'left' ? -58 : 58
  } else if (body.skidding) {
    targetTilt = body.facing === 'left' ? 14 : -14
  } else if (!body.onGround && !body.flipping) {
    targetTilt = clamp(body.vx * 0.045, -18, 18)
  } else if (Math.abs(body.vx) > 20) {
    targetTilt = clamp(body.vx * 0.055, -13, 13)
  }

  // Spring settle for squash/stretch & tilt
  const k = PHYSICS_CONSTANTS.springK
  const d = PHYSICS_CONSTANTS.springDamp
  body.vScaleX += ((1 - body.scaleX) * k - body.vScaleX * d) * dt
  body.vScaleY += ((1 - body.scaleY) * k - body.vScaleY * d) * dt
  body.scaleX += body.vScaleX * dt
  body.scaleY += body.vScaleY * dt

  body.vTiltDeg += ((targetTilt - body.tiltDeg) * k - body.vTiltDeg * d) * dt
  body.tiltDeg += body.vTiltDeg * dt

  body.lastPose = resolvePhysicsPose(body)

  // Detect true rest state so rAF loop cleanly shuts down (0% idle CPU!)
  const springsCalm =
    Math.abs(1 - body.scaleX) < 0.004 &&
    Math.abs(1 - body.scaleY) < 0.004 &&
    Math.abs(body.tiltDeg - targetTilt) < 0.3 &&
    Math.abs(body.vScaleX) < 0.02 &&
    Math.abs(body.vScaleY) < 0.02

  const motionless =
    body.onGround &&
    body.stunTimer <= 0 &&
    body.stunState === 'none' &&
    body.crouchTimer <= 0 &&
    !body.pendingArc &&
    !body.sliding &&
    !body.skidding &&
    body.moveMode === 'idle' &&
    Math.abs(body.vx) < PHYSICS_CONSTANTS.restSpeedThreshold &&
    Math.abs(body.vy) < PHYSICS_CONSTANTS.restSpeedThreshold &&
    springsCalm

  if (motionless) {
    body.restFrames += 1
    if (body.restFrames >= 4) {
      body.vx = 0
      body.vy = 0
      body.scaleX = 1
      body.scaleY = 1
      body.tiltDeg = 0
      body.spinDeg = 0
      body.atRest = true
    }
  } else {
    body.restFrames = 0
    body.atRest = false
  }

  return events
}
