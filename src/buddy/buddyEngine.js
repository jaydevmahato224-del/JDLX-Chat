/**
 * Pure deterministic Buddy Engine — React-free state machine, rule-based
 * guidance evaluator, recoverable error tracker, Vibe mood mapper, and safe
 * bounded placement calculator.
 *
 * Strictly event-driven: never reads message content, never simulates clicks,
 * never claims to detect emotions or analyze audio.
 */

import { BUDDY_HINTS, BUDDY_REACTIONS } from './buddyManifest.js'

export const BUDDY_TIMINGS = Object.freeze({
  greetMs: 3200,
  reactionMs: 1400,
  celebrateMs: 2400,
  hintAutoDismissMs: 9500,
  hintCooldownMs: 25_000,
  inactivityNudgeMs: 95_000,
  sleepAfterMs: 120_000,
  roamMinDelayMs: 11_000,
  roamMaxDelayMs: 22_000,
  roamWalkDurationMs: 2600,
  errorWindowMs: 120_000,
  vibeSlowBufferMs: 4500,
  maxHintsPerSession: 4,
})

export const MIN_ROAM_GAP_PX = 104
export const BUDDY_ROAM_SPRITE_PX = 36
export const BUDDY_PERCH_SPRITE_PX = 30

// The overlay, drag bounds and landing targets share one bottom edge in
// viewport coordinates. The message pane ends above the entire input bar,
// including replies and the recording controls when the text field is gone.
export function buddyPlayBottom({
  viewportBottom, safeInset = 0, spacer = 0, navTop, messagesBottom, composerTop,
}) {
  return Math.floor(Math.min(
    viewportBottom - Math.max(12, safeInset) - spacer,
    navTop ?? Infinity,
    messagesBottom ?? Infinity,
    composerTop ?? Infinity,
  ))
}

export function buddyFloorY(bottom, size) {
  return Math.floor(bottom - size - 6)
}

/**
 * Resolves the active rig state deterministically from known app signals.
 * Valid outputs: 'hidden' | 'idle' | 'greet' | 'walk' | 'guide' | 'sleep' | 'vibe' | 'celebrate' | 'react'
 */
export function resolveBuddyState({
  enabled = true,
  suppressed = false,
  pageVisible = true,
  reaction = null,
  celebrating = false,
  hasActiveHint = false,
  hintsEnabled = true,
  vibeIntegration = true,
  vibeStatus = 'idle',
  isAsleep = false,
  isGreeting = false,
  isWalking = false,
  roamingEnabled = true,
  canRoam = false,
} = {}) {
  if (!enabled || suppressed || !pageVisible) return 'hidden'
  if (reaction) return reaction === 'celebrate' ? 'celebrate' : reaction === 'wave' ? 'greet' : 'react'
  if (celebrating) return 'celebrate'
  if (hasActiveHint && hintsEnabled) return 'guide'
  if (vibeIntegration && vibeStatus === 'playing') return 'vibe'
  if (isAsleep) return 'sleep'
  if (isGreeting) return 'greet'
  if (isWalking && roamingEnabled && canRoam) return 'walk'
  return 'idle'
}

/**
 * Resolves modular facial expression for the current Buddy state/reaction.
 */
export function resolveBuddyExpression({ state = 'idle', reaction = null, vibeStatus = 'idle' } = {}) {
  if (state === 'fainted') return 'fainted'
  if (state === 'dizzy') return 'dizzy'
  if (state === 'ouch') return 'ouch'
  if (state === 'love') return 'love'
  if (state === 'miss') return 'miss'
  if (state === 'funny') return 'funny'
  if (state === 'climb') return 'curious'
  if (state === 'climb_caught') return 'innocent'
  if (state === 'vibe_chill') return 'sleepy'
  if (state === 'vibe_wave') return 'laugh'
  if (state === 'vibe_dj') return 'excited'
  if (state === 'innocent' || state === 'inspect_type' || state === 'peek_behind') return 'innocent'
  if (state === 'laugh') return 'laugh'
  if (state === 'sleep') return 'sleepy'
  if (reaction === 'wink' || state === 'secret_hush') return 'wink'
  if (state === 'celebrate' || state === 'flip') return 'excited'
  if (state === 'vibe' || state === 'greet' || state === 'slide' || state === 'sit_perch') return 'happy'
  if (state === 'guide' || state === 'search' || state === 'think' || state === 'think_walk' || state === 'peek' || state === 'air' || state === 'drag') return 'curious'
  if (vibeStatus === 'buffering' || vibeStatus === 'loading') return 'curious'
  return 'default'
}

/**
 * Randomly decides whether Buddy feels like reacting while the user types,
 * and computes a safe target perched along the top rim of the composer bar
 * (never inside the text input or over action buttons).
 * Accepts strictly numeric `typingLength` — never message text!
 */
export const TYPING_ANTICS = Object.freeze([
  'composer_sit',
  'composer_funny',
  'composer_peek_behind',
  'composer_inspect',
])

export function pickTypingComposerAntic({
  composerRect = null,
  roomBottom = Infinity,
  viewportW = 390,
  spriteSize = 34,
  typingLength = 0,
  lastAntic = null,
  triggerChance = 0.58,
  obstacles = [],
  rand = Math.random,
} = {}) {
  if (!composerRect || composerRect.width < spriteSize + 44 || composerRect.top < spriteSize + 18) {
    return null
  }
  // Only react when Buddy "feels like it" — feels natural & never repetitive
  if (rand() > triggerChance) return null

  const pool = TYPING_ANTICS.filter((a) => a !== lastAntic)
  const kind = pool[Math.floor(rand() * pool.length) % pool.length] || TYPING_ANTICS[0]

  // Keep away from emoji button (left ~44px) and right action corner (~14px)
  const safeLeft = Math.max(8, composerRect.left + 44)
  const safeRight = Math.min(viewportW - spriteSize - 8, composerRect.right - spriteSize - 22)
  const span = Math.max(0, safeRight - safeLeft)

  let x
  if (kind === 'composer_inspect') {
    // Track numeric typing progress loosely across the bar (zero text content!)
    const ratio = Math.min(1, Math.max(0.08, (Math.max(1, Number(typingLength) || 1) % 36) / 36))
    x = Math.round(safeLeft + span * ratio)
  } else {
    x = Math.round(safeLeft + span * rand())
  }

  // The peek pose is clipped by the rig itself. Keep its touch target above the input.
  const y = buddyFloorY(Math.min(composerRect.top, roomBottom), spriteSize)

  if (Array.isArray(obstacles) && obstacles.length > 0) {
    const blockedAt = (candX) => obstacles.some((o) => (
      o && o.left < candX + spriteSize + 4 && o.right > candX - 4 &&
      o.top < y + spriteSize + 4 && o.bottom > y - 4
    ))
    if (blockedAt(x)) {
      const candidates = [safeLeft, safeLeft + span * 0.25, safeLeft + span * 0.5, safeLeft + span * 0.75, safeRight]
        .map((c) => Math.round(Math.max(safeLeft, Math.min(safeRight, c))))
        .filter((c) => !blockedAt(c))
      if (candidates.length === 0) return null
      x = candidates[Math.floor(rand() * candidates.length) % candidates.length]
    }
  }

  const pose =
    kind === 'composer_funny'
      ? 'funny'
      : kind === 'composer_peek_behind'
        ? 'peek_behind'
        : kind === 'composer_inspect'
          ? 'inspect_type'
          : 'innocent'

  const linePool =
    kind === 'composer_funny'
      ? 'composer_funny'
      : kind === 'composer_peek_behind'
        ? 'composer_peek'
        : kind === 'composer_inspect'
          ? 'composer_inspect'
          : 'composer_sit'

  return { kind, pose, x, y, linePool, ratioX: span > 0 ? (x - safeLeft) / span : 0.5 }
}

const SWEET_LOVE_RE = /\b(?:i\s+love\s+(?:you|u)|love\s+(?:you|u)|luv\s+(?:you|u)|ily)\b/i
const SWEET_MISS_RE = /\b(?:i\s+miss\s+(?:you|u|ya)|miss\s+(?:you|u|ya)|yaad\s+aa\s+(?:rahi|raha|rhi|rha)|yaad\s+aati)\b/i

/**
 * Pure, strictly in-memory phrase check returning ONLY an enum
 * ('love' | 'miss' | null). Never logs, stores, or returns message text.
 */
export function detectSweetKeywordKind(rawText = '') {
  if (typeof rawText !== 'string' || rawText.length < 3) return null
  const sample = rawText.slice(0, 240)
  if (SWEET_LOVE_RE.test(sample)) return 'love'
  if (SWEET_MISS_RE.test(sample)) return 'miss'
  return null
}

/**
 * Finds the best chat message bubble directly under a gentle manual drop so
 * Buddy lands smoothly on that bubble's top rim and stays scroll-anchored.
 */
export function findDropBubblePerch({
  bubbles = [],
  containerRect = null,
  dropX = 0,
  dropY = 0,
  viewportW = 390,
  spriteSize = 34,
  obstacles = [],
} = {}) {
  if (!containerRect || !Array.isArray(bubbles) || bubbles.length === 0) return null
  const centerX = dropX + spriteSize / 2
  const footY = dropY + spriteSize
  let best = null
  let bestScore = Infinity

  for (let i = 0; i < bubbles.length; i += 1) {
    const b = bubbles[i]
    const r = b?.rect
    if (!b?.id || !r) continue
    if (r.width < spriteSize + 8) continue
    if (r.top < containerRect.top + spriteSize * 0.6 || r.top > containerRect.bottom - 8) continue

    const insideX = centerX >= r.left - 18 && centerX <= r.right + 18
    // Generous vertical grab zone: from well above top rim down to middle of bubble
    const nearTopOrBody = footY >= r.top - 52 && dropY <= r.bottom + 14
    if (!insideX || !nearTopOrBody) continue

    const clampedX = Math.round(
      Math.max(
        containerRect.left + 6,
        Math.min(
          Math.min(containerRect.right, viewportW) - spriteSize - 6,
          Math.max(r.left + 6, Math.min(r.right - spriteSize - 6, dropX))
        )
      )
    )
    const perchY = Math.round(r.top - spriteSize + 5)
    if (Array.isArray(obstacles) && obstacles.some((o) => (
      o && o.left < clampedX + spriteSize + 2 && o.right > clampedX - 2 &&
      o.top < perchY + spriteSize + 2 && o.bottom > perchY - 2
    ))) {
      continue
    }

    const dist = Math.abs(footY - r.top) + Math.abs(centerX - Math.max(r.left, Math.min(r.right, centerX))) * 0.5
    if (dist < bestScore) {
      bestScore = dist
      best = {
        id: b.id,
        x: clampedX,
        y: perchY,
        offsetX: clampedX - r.left,
        side: b.side || 'left',
      }
    }
  }
  return best
}

/**
 * Picks a playful reaction line without repeating the exact same phrase twice.
 */
export function pickBuddyLine(poolKey, lastLine = '', rand = Math.random) {
  const pool = BUDDY_REACTIONS[poolKey]
  if (!Array.isArray(pool) || pool.length === 0) return ''
  if (pool.length === 1) return pool[0]
  const filtered = pool.filter((line) => line !== lastLine)
  const source = filtered.length > 0 ? filtered : pool
  return source[Math.floor(rand() * source.length) % source.length]
}

// Keep the same random entry when its path is clear. If it crosses a message
// or a music control, try the other corners before walking into the room.
export function pickBuddyRoomEntry(rect, size, obstacles, preferRight, preferHeader, floatingPlayer = false) {
  let fallback
  for (const useHeader of [preferHeader, !preferHeader]) {
    for (const fromRight of [preferRight, !preferRight]) {
      // The disc may still be sliding into position with the mobile pane.
      if (floatingPlayer && useHeader && fromRight) continue
      const inset = Math.min(useHeader ? 42 : 58, (rect.right - rect.left - size) / 2)
      const x = Math.round(fromRight ? rect.right - size - inset : rect.left + inset)
      const y = Math.round(useHeader ? rect.top + 4 : rect.bottom - size - 8)
      const left = fromRight ? x - 8 : rect.left
      const right = fromRight ? rect.right : x + size + 8
      const blocked = obstacles.some(r => r.left < right && r.right > left &&
        r.top < y + size + 8 && r.bottom > y - 8)
      const entry = { fromRight, useHeader, x, y }
      if (!blocked) return entry
      fallback ??= entry
    }
  }
  return fallback
}

/**
 * Selects a visible chat message bubble where Buddy can perch safely on top of
 * its upper edge WITHOUT overlapping message text or neighboring bubbles.
 * Accepts plain rect objects so it stays 100% pure and unit-testable.
 */
export function pickChatBubblePerch({
  bubbles = [],
  containerRect = null,
  viewportW = 390,
  spriteSize = 32,
  currentBubbleId = null,
  preferNewest = false,
  obstacles = [],
  rand = Math.random,
} = {}) {
  if (!containerRect || !Array.isArray(bubbles) || bubbles.length === 0) return null
  const minTop = containerRect.top + spriteSize + 8
  const maxTop = containerRect.bottom - 14
  const padX = 14
  const candidates = []

  for (let i = 0; i < bubbles.length; i += 1) {
    const b = bubbles[i]
    const r = b?.rect
    if (!b?.id || !r) continue
    if (r.width < spriteSize + 20) continue
    if (r.top < minTop || r.top > maxTop) continue
    if (r.bottom > containerRect.bottom + 80) continue

    // Check clear headroom at outer corner against neighboring visible bubbles
    const isMine = b.side === 'right'
    const perchX = Math.round(
      Math.max(
        containerRect.left + 8,
        Math.min(
          Math.min(containerRect.right, viewportW) - spriteSize - 8,
          isMine ? r.right - spriteSize - padX : r.left + padX
        )
      )
    )
    const perchY = Math.round(r.top - spriteSize + 5)

    // Ensure no other bubble or floating overlay (e.g. YouTube popup) overlaps Buddy
    const blockedByBubble = bubbles.some((other) => {
      if (!other?.rect || other.id === b.id) return false
      const or = other.rect
      const horizOverlap = or.right > perchX + 2 && or.left < perchX + spriteSize - 2
      const vertOverlap = or.bottom > perchY + 4 && or.top < perchY + spriteSize - 4
      return horizOverlap && vertOverlap
    })
    const blockedByObstacle = Array.isArray(obstacles) && obstacles.some((o) => (
      o && o.right > perchX + 2 && o.left < perchX + spriteSize - 2 &&
      o.bottom > perchY + 4 && o.top < perchY + spriteSize - 4
    ))
    if (blockedByBubble || blockedByObstacle) continue

    candidates.push({ id: b.id, x: perchX, y: perchY, side: b.side || 'left', top: r.top })
  }

  if (candidates.length === 0) return null
  if (preferNewest) return candidates[candidates.length - 1]
  const others = candidates.length > 1 ? candidates.filter((c) => c.id !== currentBubbleId) : candidates
  return others[Math.floor(rand() * others.length) % others.length]
}

/**
 * Resolves active modular accessories from user prefs + real playback state.
 */
export function resolveBuddyAccessories({
  accessoryIds = [],
  vibeIntegration = true,
  vibeStatus = 'idle',
  state = 'idle',
} = {}) {
  const active = new Set(Array.isArray(accessoryIds) ? accessoryIds : [])
  const shouldWearHeadphones =
    vibeIntegration && (
      String(state || '').startsWith('vibe') ||
      vibeStatus === 'playing' ||
      vibeStatus === 'buffering' ||
      vibeStatus === 'paused'
    )
  if (shouldWearHeadphones) active.add('headphones')
  return [...active]
}

/**
 * Deterministic rule evaluator picking the highest-priority eligible hint.
 */
export function computeNextHint({
  prefs,
  signals = {},
  pageMode = 'chat',
  isVibeRoute = false,
  vibeStatus = 'idle',
  vibeSlowBuffering = false,
  repeatedErrorCount = 0,
  isIdleNudgeReady = false,
  sessionShownIds = {},
  sessionHintCount = 0,
  lastHintAt = 0,
  nowMs = Date.now(),
  bypassCooldown = false,
  ignoreSessionCap = false,
} = {}) {
  if (!prefs?.enabled || !prefs?.hintsEnabled) return null
  if (pageMode === 'chat' && signals?.chatInteraction) return null
  if (pageMode === 'quiet') return null
  if (!ignoreSessionCap && sessionHintCount >= BUDDY_TIMINGS.maxHintsPerSession) return null
  if (!bypassCooldown && lastHintAt > 0 && nowMs - lastHintAt < BUDDY_TIMINGS.hintCooldownMs) {
    return null
  }

  const dismissed = prefs.dismissedHints || {}
  const seen = prefs.seenHints || {}
  const ctx = {
    prefs,
    signals,
    pageMode,
    isVibeRoute,
    vibeStatus,
    vibeSlowBuffering,
    repeatedErrorCount,
    isIdleNudgeReady,
    seenHints: seen,
  }

  let best = null
  for (const rule of BUDDY_HINTS) {
    if (dismissed[rule.id]) continue
    if (rule.oneTime && (seen[rule.id] || sessionShownIds[rule.id])) continue
    if (!rule.oneTime && sessionShownIds[rule.id] && !rule.cooldownMs) continue
    if (rule.cooldownMs && seen[rule.id] && nowMs - seen[rule.id] < rule.cooldownMs) continue
    let matched = false
    try {
      matched = Boolean(rule.when(ctx))
    } catch {
      matched = false
    }
    if (!matched) continue
    if (!best || rule.priority > best.priority) best = rule
  }
  return best
}

/**
 * Rolling-window tracker for recoverable error events (stores only category
 * and timestamp — never chat text, URLs, credentials, or user identifiers).
 */
export function createBuddyErrorTracker(windowMs = BUDDY_TIMINGS.errorWindowMs) {
  let events = []

  const prune = (nowMs) => {
    events = events.filter((ev) => nowMs - ev.at <= windowMs)
  }

  return {
    record(category = 'generic', nowMs = Date.now()) {
      prune(nowMs)
      events.push({ category: String(category || 'generic').slice(0, 32), at: nowMs })
      return events.length
    },
    count(nowMs = Date.now()) {
      prune(nowMs)
      return events.length
    },
    clear() {
      events = []
    },
  }
}

/**
 * Computes safe roaming boundaries inside the open horizontal shelf between
 * the header's left identity block and right action buttons. Returns
 * `{ canRoam: false }` whenever space is tight so controls are never covered.
 */
export function computeSafeRoamBounds({
  leftEndX = 0,
  rightStartX = 0,
  spriteSize = BUDDY_ROAM_SPRITE_PX,
  paddingPx = 18,
  isWideViewport = false,
  isVibeRoute = false,
} = {}) {
  if (!isWideViewport || isVibeRoute) {
    return { canRoam: false, minX: 0, maxX: 0, width: 0 }
  }
  const minX = Math.round(leftEndX + paddingPx)
  const maxX = Math.round(rightStartX - spriteSize - paddingPx)
  const width = maxX - minX
  if (!Number.isFinite(width) || width < MIN_ROAM_GAP_PX) {
    return { canRoam: false, minX: 0, maxX: 0, width: 0 }
  }
  return { canRoam: true, minX, maxX, width }
}

/**
 * Picks a bounded next X position along the measured safe roam track.
 */
export function pickNextRoamX({ currentX, minX, maxX, rand = Math.random } = {}) {
  const span = maxX - minX
  if (span <= 0) return minX
  const candidate = minX + rand() * span
  const clamped = Math.max(minX, Math.min(maxX, Math.round(candidate)))
  if (Math.abs(clamped - currentX) < 36) {
    return currentX - minX > span / 2 ? minX : maxX
  }
  return clamped
}

/**
 * Clamps a tooltip bubble inside the viewport horizontally so it never clips
 * off small phones or narrow split windows.
 */
export function clampTooltipLeft({
  anchorCenterX = 48,
  tooltipWidth = 232,
  viewportWidth = 390,
  marginPx = 12,
} = {}) {
  const safeWidth = Math.max(0, Math.min(tooltipWidth, viewportWidth - marginPx * 2))
  const ideal = anchorCenterX - 36
  const maxLeft = Math.max(marginPx, viewportWidth - safeWidth - marginPx)
  const left = Math.max(marginPx, Math.min(maxLeft, Math.round(ideal)))
  return { left, width: safeWidth }
}

// All coordinates are in the same space as getBoundingClientRect, including
// visual viewport offsets when a mobile keyboard pans the page.
export function buddyPopupBounds(layout, inRoom) {
  if (inRoom && layout.roomRight - layout.roomLeft >= 120 && layout.roomBottom - layout.roomTop >= 72) {
    return { left: layout.roomLeft, right: layout.roomRight, top: layout.roomTop, bottom: layout.roomBottom }
  }
  const { viewportLeft: left = 0, viewportTop: top = 0, viewportW, viewportH } = layout
  return { left, right: left + viewportW, top, bottom: Math.min(top + viewportH, layout.roomBottom ?? Infinity) }
}

export function buddySpeechPlacement(body, size, bounds, login = false, speechWidth = 244) {
  const { left, right, top, bottom } = bounds
  const width = Math.min(244, Math.max(0, right - left - 24))
  const beside = login && right - left < 920 && body.y < top + 120
  const center = body.x + size / 2 + (beside ? 92 : 0)
  const half = Math.min(width, speechWidth) / 2
  const minX = left + 12 + half
  const maxX = right - 12 - half
  // Allow two lines of text above the sprite. Near the room header place
  // speech underneath so call, search and connection controls stay readable.
  const y = beside ? body.y + 10 : body.y >= top + 56 ? body.y - 48 : body.y + size + 8
  return {
    left: Math.round(Math.max(minX, Math.min(maxX, center))),
    top: Math.round(Math.max(top + 8, Math.min(bottom - 52, y))),
    width,
  }
}

/**
 * Resolves effective motion intensity honoring OS prefers-reduced-motion.
 */
export function resolveEffectiveMotion(requested = 'normal', prefersReducedMotion = false) {
  if (prefersReducedMotion) return 'off'
  if (requested === 'off' || requested === 'calm' || requested === 'normal' || requested === 'lively') {
    return requested
  }
  return 'normal'
}

/**
 * Deterministic tap reaction cycle for tactile touch responses.
 */
const REACTION_CYCLE = ['wave', 'bounce', 'wink', 'celebrate']
export function pickTapReaction(tapCount = 1, { isAsleep = false, tripleTap = false } = {}) {
  if (isAsleep) return 'wake'
  if (tripleTap) return 'celebrate'
  const idx = Math.abs(Math.max(0, Number(tapCount) - 1)) % REACTION_CYCLE.length
  return REACTION_CYCLE[idx]
}
