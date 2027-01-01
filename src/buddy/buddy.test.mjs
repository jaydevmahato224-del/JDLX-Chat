import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import {
  BUDDY_COSTUMES,
  BUDDY_DEFAULT_PREFS,
  BUDDY_HINTS,
  BUDDY_MANIFEST_VERSION,
  BUDDY_MOTION_INTENSITIES,
  BUDDY_REACTIONS,
  getBuddyCostumeById,
  resolveBuddyPageMode,
} from './buddyManifest.js'
import {
  BUDDY_PREFS_EVENT,
  dismissBuddyHint,
  normalizeBuddyPrefs,
  patchBuddyPrefs,
  readBuddyPrefs,
  resetBuddyHints,
  subscribeBuddyPrefs,
  writeBuddyPrefs,
} from './buddyPrefs.js'
import {
  BUDDY_TIMINGS,
  buddyFloorY,
  buddyPlayBottom,
  buddyPopupBounds,
  buddySpeechPlacement,
  clampTooltipLeft,
  computeNextHint,
  computeSafeRoamBounds,
  createBuddyErrorTracker,
  detectSweetKeywordKind,
  findDropBubblePerch,
  pickBuddyLine,
  pickBuddyRoomEntry,
  pickChatBubblePerch,
  pickNextRoamX,
  pickTapReaction,
  pickTypingComposerAntic,
  resolveBuddyAccessories,
  resolveBuddyExpression,
  resolveBuddyState,
  resolveEffectiveMotion,
} from './buddyEngine.js'

test('Buddy stays above system bars, the navigation dock and changing chat controls', () => {
  const mobile = { viewportBottom: 844, safeInset: 48 }
  const safeBottom = buddyPlayBottom(mobile)
  assert.equal(safeBottom, 796)
  assert.equal(buddyFloorY(safeBottom, 40) + 40, 790)
  // The nav position already includes the spacer and bottom inset.
  const list = { ...mobile, navTop: 680.75, spacer: 60 }
  assert.equal(buddyPlayBottom(list), 680)
  assert.equal(buddyPlayBottom({ ...list, viewportBottom: 500 }), 392)
  assert.equal(buddyPlayBottom({ ...mobile, messagesBottom: 725, composerTop: 734 }), 725)
  assert.equal(buddyPlayBottom({ ...mobile, messagesBottom: 725, composerTop: 630 }), 630)
  assert.equal(buddyPlayBottom({ ...mobile, messagesBottom: 716 }), 716)
  assert.equal(buddyPopupBounds({ viewportW: 390, viewportH: 844, roomBottom: 725 }, false).bottom, 725)
})

test('every typing pose including peek stays fully above the message bar', () => {
  const composerRect = { left: 8, right: 330, width: 322, top: 492 }
  for (const roll of [0.1, 0.35, 0.6, 0.85]) {
    const antic = pickTypingComposerAntic({
      composerRect, roomBottom: 480, spriteSize: 32, triggerChance: 1, rand: () => roll,
    })
    assert.equal(antic.y + 32, 474)
  }
})

test('room entry keeps both directions and checks visible message and player positions', () => {
  const room = { left: 0, top: 88, right: 390, bottom: 669 }
  const left = { left: 12, top: 80, right: 220, bottom: 160 }
  assert.equal(pickBuddyRoomEntry(room, 32, [], false, true).fromRight, false)
  assert.equal(pickBuddyRoomEntry(room, 32, [left], false, true).fromRight, true)
  const entry = pickBuddyRoomEntry(room, 32, [left, { ...left, top: 620, bottom: 670 }], true, true, true)
  assert.deepEqual(entry, { fromRight: true, useHeader: false, x: 300, y: 629 })
})

test('speech stays clear of the chat list, room header and composer while Buddy moves', () => {
  const layout = {
    viewportW: 1366, viewportH: 649,
    roomLeft: 384, roomRight: 1366, roomTop: 131, roomBottom: 533,
  }
  const room = buddyPopupBounds(layout, true)
  const entry = buddySpeechPlacement({ x: 367, y: 135 }, 34, room)
  assert.ok(entry.left - entry.width / 2 >= layout.roomLeft + 12)
  assert.ok(entry.top >= 135 + 34)
  const low = buddySpeechPlacement({ x: 1350, y: 502 }, 34, room)
  assert.ok(low.left + low.width / 2 <= layout.roomRight - 12)
  assert.ok(low.top + 44 <= 502)
  const scrolled = buddySpeechPlacement({ x: 1350, y: 442 }, 34, room)
  assert.equal(low.top - scrolled.top, 60)
  const viewport = buddyPopupBounds({ ...layout, viewportLeft: 32, viewportTop: 96, viewportW: 240, viewportH: 310 }, false)
  const login = buddySpeechPlacement({ x: 48, y: 110 }, 46, viewport, true)
  assert.ok(login.left - login.width / 2 >= viewport.left)
  assert.ok(login.left + login.width / 2 <= viewport.right)
  assert.ok(login.top >= viewport.top)
  assert.deepEqual(clampTooltipLeft({ viewportWidth: 170 }), { left: 12, width: 146 })
})

function createMemStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

test('manifest exposes versioned costumes, motion presets, and deterministic hints', () => {
  assert.equal(BUDDY_MANIFEST_VERSION, '1.0.0')
  assert.ok(BUDDY_COSTUMES.length >= 3)
  assert.equal(getBuddyCostumeById('classic_gold').id, 'classic_gold')
  assert.equal(getBuddyCostumeById('unknown_id').id, 'classic_gold')
  assert.deepEqual(BUDDY_MOTION_INTENSITIES.map((m) => m.id), ['off', 'calm', 'normal', 'lively'])
  assert.ok(BUDDY_HINTS.some((h) => h.id === 'first_launch'))
  assert.ok(BUDDY_HINTS.some((h) => h.id === 'repeated_error'))
  assert.ok(BUDDY_HINTS.some((h) => h.id === 'vibe_first_use'))
})

test('buddyPrefs normalizes corrupt storage and isolates accounts cleanly', () => {
  const storage = createMemStorage()
  storage.setItem('jdlx_chat_buddy_prefs_10', '{broken json')
  assert.deepEqual(readBuddyPrefs(10, storage), { ...BUDDY_DEFAULT_PREFS })

  const saved = writeBuddyPrefs(10, {
    enabled: false,
    hintsEnabled: true,
    roamingEnabled: false,
    vibeIntegration: true,
    motionIntensity: 'calm',
    costumeId: 'obsidian_night',
    accessoryIds: ['headphones', 'invalid_item'],
  }, storage)
  assert.equal(saved.enabled, false)
  assert.equal(saved.costumeId, 'obsidian_night')
  assert.deepEqual(saved.accessoryIds, ['headphones'])

  // Account 20 gets clean defaults (no cross-account leakage)
  assert.equal(readBuddyPrefs(20, storage).enabled, true)
  assert.equal(readBuddyPrefs(20, storage).costumeId, 'classic_gold')

  // Invalid values fail closed
  const bad = normalizeBuddyPrefs({ motionIntensity: 'turbo', costumeId: 'paid_vip', dismissedHints: 'nope' })
  assert.equal(bad.motionIntensity, 'normal')
  assert.equal(bad.costumeId, 'classic_gold')
  assert.deepEqual(bad.dismissedHints, {})

  // Dismiss + reset hints
  const d1 = dismissBuddyHint(saved, 'first_launch', { permanent: true, nowMs: 1234 })
  assert.equal(d1.dismissedHints.first_launch, true)
  assert.equal(d1.seenHints.first_launch, 1234)
  const r1 = resetBuddyHints(d1)
  assert.deepEqual(r1.dismissedHints, {})
  assert.deepEqual(r1.seenHints, {})
  assert.equal(patchBuddyPrefs(saved, { enabled: true }).enabled, true)
})

test('live Buddy settings ignore other accounts, guest updates and unrelated storage writes', () => {
  const target = new EventTarget()
  const updates = []
  const unsubscribe = subscribeBuddyPrefs(10, prefs => updates.push(prefs.enabled), target)
  const change = userId => target.dispatchEvent(new CustomEvent(BUDDY_PREFS_EVENT, {
    detail: { userId, prefs: { enabled: false } },
  }))
  const storage = key => target.dispatchEvent(Object.assign(new Event('storage'), { key }))
  change(20)
  change(null)
  storage('jdlx_chat_buddy_prefs_20')
  storage('unrelated')
  assert.deepEqual(updates, [])
  change('10')
  storage('jdlx_chat_buddy_prefs_10')
  assert.deepEqual(updates, [false, true])
  unsubscribe()
  change(10)
  storage(null)
  assert.equal(updates.length, 2)
})

test('resolveBuddyState obeys strict priority order and hiding gates', () => {
  assert.equal(resolveBuddyState({ enabled: false, vibeStatus: 'playing' }), 'hidden')
  assert.equal(resolveBuddyState({ suppressed: true, vibeStatus: 'playing' }), 'hidden')
  assert.equal(resolveBuddyState({ pageVisible: false, vibeStatus: 'playing' }), 'hidden')
  assert.equal(resolveBuddyState({ reaction: 'celebrate', vibeStatus: 'playing' }), 'celebrate')
  assert.equal(resolveBuddyState({ reaction: 'wave', hasActiveHint: true }), 'greet')
  assert.equal(resolveBuddyState({ reaction: 'bounce' }), 'react')
  assert.equal(resolveBuddyState({ hasActiveHint: true, hintsEnabled: true, vibeStatus: 'playing' }), 'guide')
  assert.equal(resolveBuddyState({ vibeIntegration: true, vibeStatus: 'playing', isAsleep: true }), 'vibe')
  assert.equal(resolveBuddyState({ vibeIntegration: false, vibeStatus: 'playing', isAsleep: true }), 'sleep')
  assert.equal(resolveBuddyState({ isGreeting: true, isWalking: true }), 'greet')
  assert.equal(resolveBuddyState({ isWalking: true, roamingEnabled: true, canRoam: true }), 'walk')
  assert.equal(resolveBuddyState({ isWalking: true, roamingEnabled: false, canRoam: true }), 'idle')
  assert.equal(resolveBuddyState({ isWalking: true, roamingEnabled: true, canRoam: false }), 'idle')
  assert.equal(resolveBuddyState({}), 'idle')
})

test('expression and accessory mapping reflect Vibe playback and sleep state', () => {
  assert.equal(resolveBuddyExpression({ state: 'sleep' }), 'sleepy')
  assert.equal(resolveBuddyExpression({ reaction: 'wink' }), 'wink')
  assert.equal(resolveBuddyExpression({ state: 'vibe' }), 'happy')
  assert.equal(resolveBuddyExpression({ state: 'celebrate' }), 'excited')
  assert.equal(resolveBuddyExpression({ state: 'guide' }), 'curious')
  assert.deepEqual(
    resolveBuddyAccessories({ accessoryIds: [], vibeIntegration: true, vibeStatus: 'playing', state: 'vibe' }),
    ['headphones']
  )
  assert.deepEqual(
    resolveBuddyAccessories({ accessoryIds: [], vibeIntegration: false, vibeStatus: 'playing', state: 'idle' }),
    []
  )
  assert.deepEqual(
    resolveBuddyAccessories({ accessoryIds: [], vibeIntegration: true, vibeStatus: 'buffering', state: 'idle' }),
    ['headphones']
  )
})

test('Buddy keeps the inbox welcome out of a mobile conversation and waits during chat actions', () => {
  const prefs = normalizeBuddyPrefs(BUDDY_DEFAULT_PREFS)
  const signals = { mobileChatRoom: true }
  assert.equal(computeNextHint({ prefs, signals }), null)
  assert.equal(computeNextHint({ prefs, signals: { ...signals, activeRoomEmpty: true } })?.id, 'chat_created_first')
  assert.equal(computeNextHint({ prefs, signals: { chatInteraction: true }, repeatedErrorCount: 2 }), null)
  assert.equal(computeNextHint({ prefs, signals: {} })?.id, 'first_launch')
})

test('computeNextHint evaluates rules, respects dismiss/seen/cooldown/cap, and handles repeated errors', () => {
  const basePrefs = normalizeBuddyPrefs({ ...BUDDY_DEFAULT_PREFS })
  assert.equal(computeNextHint({ prefs: basePrefs, nowMs: 1000 })?.id, 'first_launch')

  const afterFirst = dismissBuddyHint(basePrefs, 'first_launch', { permanent: true, nowMs: 1000 })
  assert.equal(computeNextHint({ prefs: afterFirst, nowMs: 2000 }), null)

  // Repeated error overrides normal priority and bypasses cooldown when requested
  assert.equal(
    computeNextHint({
      prefs: afterFirst,
      repeatedErrorCount: 2,
      signals: { showFirstFriendAction: true },
      bypassCooldown: true,
      nowMs: 2000,
    })?.id,
    'repeated_error'
  )

  // Empty chat list hint fires when no repeated errors
  assert.equal(
    computeNextHint({
      prefs: afterFirst,
      signals: { showFirstFriendAction: true },
      nowMs: 2000,
    })?.id,
    'empty_chat_list'
  )

  // Vibe first use hint fires on /vibe
  assert.equal(
    computeNextHint({ prefs: afterFirst, isVibeRoute: true, nowMs: 2000 })?.id,
    'vibe_first_use'
  )

  // Vibe default-home suggestion fires on /vibe after vibe_first_use when not already set
  const afterVibeFirst = dismissBuddyHint(afterFirst, 'vibe_first_use', { permanent: true, nowMs: 2500 })
  const homeTip = computeNextHint({
    prefs: afterVibeFirst,
    isVibeRoute: true,
    signals: { canSetDefaultHome: true, defaultHome: 'chat' },
    nowMs: 3000,
    bypassCooldown: true,
  })
  assert.equal(homeTip?.id, 'vibe_default_home_tip')
  assert.equal(homeTip?.actionId, 'set_default_home_vibe')
  assert.equal(
    computeNextHint({
      prefs: afterVibeFirst,
      isVibeRoute: true,
      signals: { canSetDefaultHome: true, defaultHome: 'vibe' },
      nowMs: 3000,
      bypassCooldown: true,
    }),
    null
  )
  assert.equal(
    computeNextHint({
      prefs: afterVibeFirst,
      isVibeRoute: false,
      signals: { canSetDefaultHome: true, defaultHome: 'chat' },
      nowMs: 3000,
      bypassCooldown: true,
    }),
    null
  )

  // Disabled hints never emit
  assert.equal(
    computeNextHint({ prefs: { ...afterFirst, hintsEnabled: false }, repeatedErrorCount: 5, bypassCooldown: true }),
    null
  )

  // Session cap honored
  assert.equal(
    computeNextHint({
      prefs: afterFirst,
      signals: { showFirstFriendAction: true },
      sessionHintCount: BUDDY_TIMINGS.maxHintsPerSession,
    }),
    null
  )
})

test('error tracker prunes outside rolling window and safe bounds protect controls', () => {
  const tracker = createBuddyErrorTracker(1000)
  assert.equal(tracker.record('vibe_error', 100), 1)
  assert.equal(tracker.record('app_error', 500), 2)
  assert.equal(tracker.count(1200), 1)
  assert.equal(tracker.count(1600), 0)
  tracker.record('app_error', 2000)
  tracker.clear()
  assert.equal(tracker.count(2001), 0)

  assert.equal(computeSafeRoamBounds({ leftEndX: 160, rightStartX: 900, isWideViewport: false }).canRoam, false)
  assert.equal(computeSafeRoamBounds({ leftEndX: 160, rightStartX: 900, isWideViewport: true, isVibeRoute: true }).canRoam, false)
  assert.equal(computeSafeRoamBounds({ leftEndX: 160, rightStartX: 250, isWideViewport: true }).canRoam, false)

  const bounds = computeSafeRoamBounds({ leftEndX: 180, rightStartX: 920, isWideViewport: true })
  assert.equal(bounds.canRoam, true)
  const nextX = pickNextRoamX({ currentX: bounds.minX, minX: bounds.minX, maxX: bounds.maxX, rand: () => 0.8 })
  assert.ok(nextX >= bounds.minX && nextX <= bounds.maxX)

  const tipMobile = clampTooltipLeft({ anchorCenterX: 300, tooltipWidth: 238, viewportWidth: 320 })
  assert.ok(tipMobile.left >= 12)
  assert.ok(tipMobile.left + tipMobile.width <= 308)

  assert.equal(resolveEffectiveMotion('lively', true), 'off')
  assert.equal(resolveEffectiveMotion('calm', false), 'calm')
  assert.equal(pickTapReaction(1, { isAsleep: true }), 'wake')
  assert.equal(pickTapReaction(1, { tripleTap: true }), 'celebrate')
  assert.equal(pickTapReaction(1), 'wave')
  assert.equal(pickTapReaction(2), 'bounce')
  assert.equal(pickTapReaction(3), 'wink')
})

test('JdlxBuddySvg and BuddySettingsCard render cleanly with unique gradient IDs and modular layers', async () => {
  const { build } = await import('esbuild')
  const React = (await import('react')).default
  const { renderToStaticMarkup } = await import('react-dom/server')

  async function loadComponent(relPath) {
    const res = await build({
      entryPoints: [fileURLToPath(new URL(relPath, import.meta.url))],
      bundle: true,
      write: false,
      format: 'cjs',
      platform: 'node',
      jsx: 'automatic',
      logLevel: 'silent',
      external: ['react', 'react/jsx-runtime', 'lucide-react'],
      plugins: [{
        name: 'stub-css',
        setup(b) {
          b.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }))
        },
      }],
    })
    const mod = { exports: {} }
    const req = createRequire(import.meta.url)
    new Function('require', 'module', 'exports', res.outputFiles[0].text)(req, mod, mod.exports)
    return mod.exports.default
  }

  const JdlxBuddySvg = await loadComponent('../components/buddy/JdlxBuddySvg.jsx')
  const BuddySettingsCard = await loadComponent('../components/buddy/BuddySettingsCard.jsx')

  const dualHtml = renderToStaticMarkup(
    React.createElement('div', null,
      React.createElement(JdlxBuddySvg, { state: 'vibe', costumeId: 'classic_gold', motionIntensity: 'normal', size: 40 }),
      React.createElement(JdlxBuddySvg, { state: 'sleep', costumeId: 'obsidian_night', motionIntensity: 'off', size: 40 }),
    )
  )
  // Every linear/radialGradient ID must be globally unique across simultaneous mounts
  const ids = [...dualHtml.matchAll(/id="([^"]+)"/g)].map((m) => m[1])
  assert.equal(ids.length, new Set(ids).size, 'Duplicate SVG gradient IDs found')
  assert.match(dualHtml, /jb-headphones/)
  assert.match(dualHtml, /jb-sleep-eyes/)
  assert.match(dualHtml, /data-buddy-motion="off"/)

  const settingsHtml = renderToStaticMarkup(
    React.createElement(BuddySettingsCard, {
      prefs: { ...BUDDY_DEFAULT_PREFS, dismissedHints: { first_launch: true } },
      isLight: false,
      onUpdate: () => {},
      onResetHints: () => {},
    })
  )
  assert.match(settingsHtml, /Enable JDLX Buddy/)
  assert.match(settingsHtml, /Contextual Tips/)
  assert.match(settingsHtml, /Safe Roaming/)
  assert.match(settingsHtml, /JDLX Vibe Companion/)
  assert.match(settingsHtml, /Animation Intensity/)
  assert.match(settingsHtml, /Gold Hoodie/)
  assert.match(settingsHtml, /Obsidian/)
  assert.match(settingsHtml, /Mint Chill/)
  assert.match(settingsHtml, /Reset tips/)

  // Page modes and hands-behind-back SVG layer order during think_walk
  assert.equal(resolveBuddyPageMode('/chat'), 'chat')
  assert.equal(resolveBuddyPageMode('/vibe'), 'vibe')
  assert.equal(resolveBuddyPageMode('/login'), 'login')
  assert.equal(resolveBuddyPageMode('/about'), 'about')
  assert.equal(resolveBuddyPageMode('/support'), 'support')
  assert.equal(resolveBuddyPageMode('/privacy'), 'quiet')
  assert.equal(resolveBuddyPageMode('/delete-account'), 'quiet')

  const thinkHtml = renderToStaticMarkup(
    React.createElement(JdlxBuddySvg, { state: 'think_walk', costumeId: 'classic_gold', size: 40 })
  )
  assert.ok(thinkHtml.indexOf('jb-wing-left') < thinkHtml.indexOf('jb-body'), 'Wings must render behind body in think_walk')
  assert.match(thinkHtml, /jb-think-dots/)

  assert.equal(
    computeNextHint({ prefs: { ...BUDDY_DEFAULT_PREFS, seenHints: { first_launch: 1 } }, pageMode: 'quiet' }),
    null
  )
  assert.equal(
    computeNextHint({ prefs: { ...BUDDY_DEFAULT_PREFS, seenHints: { first_launch: 1 } }, pageMode: 'login' })?.id,
    'login_welcome'
  )
  assert.equal(
    computeNextHint({ prefs: { ...BUDDY_DEFAULT_PREFS, seenHints: { first_launch: 1 } }, pageMode: 'support' })?.id,
    'support_tip'
  )

  // New expressions: ouch, dizzy, fainted, laugh + SVG overlays
  assert.equal(resolveBuddyExpression({ state: 'fainted' }), 'fainted')
  assert.equal(resolveBuddyExpression({ state: 'dizzy' }), 'dizzy')
  assert.equal(resolveBuddyExpression({ state: 'ouch' }), 'ouch')
  assert.equal(resolveBuddyExpression({ state: 'laugh' }), 'laugh')

  const dizzyHtml = renderToStaticMarkup(
    React.createElement(JdlxBuddySvg, { state: 'dizzy', expression: 'dizzy', size: 40 })
  )
  assert.match(dizzyHtml, /jb-dizzy-eyes/)
  assert.match(dizzyHtml, /jb-dizzy-stars/)

  const faintedHtml = renderToStaticMarkup(
    React.createElement(JdlxBuddySvg, { state: 'fainted', expression: 'fainted', size: 40 })
  )
  assert.match(faintedHtml, /jb-ko-eyes/)
  assert.match(faintedHtml, /jb-ko-stars/)

  const ouchHtml = renderToStaticMarkup(
    React.createElement(JdlxBuddySvg, { state: 'ouch', expression: 'ouch', size: 40 })
  )
  assert.match(ouchHtml, /jb-ouch-eyes/)
  assert.match(ouchHtml, /jb-ouch-mark/)

  // Reaction line picker avoids immediate duplicates
  const lineA = pickBuddyLine('wall_dizzy', '')
  const lineB = pickBuddyLine('wall_dizzy', lineA)
  assert.ok(lineA.length > 0 && lineB.length > 0 && lineA !== lineB)

  // Chat bubble perch skips blocked bubbles and sits cleanly above open bubble corner
  const perch = pickChatBubblePerch({
    containerRect: { left: 300, right: 900, top: 64, bottom: 700, width: 600, height: 636 },
    viewportW: 1200,
    spriteSize: 34,
    bubbles: [
      { id: 'm1', side: 'left', rect: { left: 320, right: 560, top: 200, bottom: 250, width: 240, height: 50 } },
      // m2 sits directly underneath m1 with only 8px gap -> blocked!
      { id: 'm2', side: 'left', rect: { left: 320, right: 560, top: 258, bottom: 300, width: 240, height: 42 } },
      // m3 is on the right with clear headroom above!
      { id: 'm3', side: 'right', rect: { left: 660, right: 880, top: 340, bottom: 390, width: 220, height: 50 } },
    ],
    preferNewest: true,
  })
  assert.equal(perch?.id, 'm3')
  assert.equal(perch?.y, 340 - 34 + 5)
  assert.ok(perch.x >= 660 && perch.x + 34 <= 880)

  // Typing composer antics: respects mood roll, keeps away from buttons, zero text access
  assert.equal(
    pickTypingComposerAntic({
      composerRect: { left: 300, right: 860, top: 700, bottom: 744, width: 560, height: 44 },
      viewportW: 1200,
      spriteSize: 34,
      typingLength: 14,
      triggerChance: 0.5,
      rand: () => 0.9,
    }),
    null
  )
  const antic = pickTypingComposerAntic({
    composerRect: { left: 300, right: 860, top: 700, bottom: 744, width: 560, height: 44 },
    viewportW: 1200,
    spriteSize: 34,
    typingLength: 18,
    triggerChance: 1,
    rand: () => 0.52,
  })
  assert.ok(antic && ['composer_sit', 'composer_funny', 'composer_peek_behind', 'composer_inspect'].includes(antic.kind))
  assert.ok(antic.x >= 344 && antic.x + 34 <= 838)
  assert.equal(resolveBuddyExpression({ state: 'funny' }), 'funny')
  assert.equal(resolveBuddyExpression({ state: 'innocent' }), 'innocent')
  assert.equal(resolveBuddyExpression({ state: 'peek_behind' }), 'innocent')
  assert.equal(resolveBuddyExpression({ state: 'inspect_type' }), 'innocent')

  const funnyHtml = renderToStaticMarkup(
    React.createElement(JdlxBuddySvg, { state: 'funny', expression: 'funny', size: 40 })
  )
  assert.match(funnyHtml, /jb-funny-eyes/)
  assert.match(funnyHtml, /jb-funny-note/)
  const peekBehindHtml = renderToStaticMarkup(
    React.createElement(JdlxBuddySvg, { state: 'peek_behind', expression: 'innocent', size: 40 })
  )
  assert.match(peekBehindHtml, /jb-peek-curious/)

  // Manual drop over a chat bubble seats Buddy cleanly on its top rim
  const dropped = findDropBubblePerch({
    containerRect: { left: 300, right: 900, top: 64, bottom: 700, width: 600, height: 636 },
    viewportW: 1200,
    spriteSize: 34,
    dropX: 410,
    dropY: 222,
    bubbles: [
      { id: 'b1', side: 'left', rect: { left: 320, right: 560, top: 260, bottom: 320, width: 240, height: 60 } },
      { id: 'b2', side: 'right', rect: { left: 680, right: 880, top: 420, bottom: 470, width: 200, height: 50 } },
    ],
  })
  assert.equal(dropped?.id, 'b1')
  assert.equal(dropped?.y, 260 - 34 + 5)
  assert.equal(dropped?.offsetX, 410 - 320)

  // Dropping far from any bubble returns null so normal floor physics runs
  assert.equal(
    findDropBubblePerch({
      containerRect: { left: 300, right: 900, top: 64, bottom: 700, width: 600, height: 636 },
      viewportW: 1200,
      spriteSize: 34,
      dropX: 700,
      dropY: 120,
      bubbles: [
        { id: 'b1', side: 'left', rect: { left: 320, right: 560, top: 260, bottom: 320, width: 240, height: 60 } },
      ],
    }),
    null
  )

  // Slow typing & long message reaction pools exist
  assert.ok(pickBuddyLine('typing_slow').length > 0)
  assert.ok(pickBuddyLine('typing_long').length > 0)
  assert.ok(pickBuddyLine('drop_on_bubble').length > 0)

  // In-memory sweet keyword matcher returns ONLY enum ('love' | 'miss' | null)
  assert.equal(detectSweetKeywordKind('I love you so much'), 'love')
  assert.equal(detectSweetKeywordKind('luv u!'), 'love')
  assert.equal(detectSweetKeywordKind('i miss you yaar'), 'miss')
  assert.equal(detectSweetKeywordKind('yaad aa rahi hai'), 'miss')
  assert.equal(detectSweetKeywordKind('hello friend'), null)
  assert.equal(detectSweetKeywordKind(''), null)

  // Love & Miss expressions + SVG vector layers
  assert.equal(resolveBuddyExpression({ state: 'love' }), 'love')
  assert.equal(resolveBuddyExpression({ state: 'miss' }), 'miss')
  const loveHtml = renderToStaticMarkup(
    React.createElement(JdlxBuddySvg, { state: 'love', expression: 'love', size: 40 })
  )
  assert.match(loveHtml, /jb-love-eyes/)
  assert.match(loveHtml, /jb-love-hearts/)
  const missHtml = renderToStaticMarkup(
    React.createElement(JdlxBuddySvg, { state: 'miss', expression: 'miss', size: 40 })
  )
  assert.match(missHtml, /jb-miss-eyes/)
  assert.match(missHtml, /jb-miss-hearts/)
  assert.ok(pickBuddyLine('sweet_love').length > 0)
  assert.ok(pickBuddyLine('sweet_miss').length > 0)
  assert.ok(pickBuddyLine('send_slow').length > 0)
  assert.ok(pickBuddyLine('send_very_slow').length > 0)
  assert.ok(pickBuddyLine('send_slow_upload').length > 0)
  assert.ok(pickBuddyLine('send_recovered').length > 0)
  assert.ok(pickBuddyLine('send_failed').length > 0)
  assert.ok(pickBuddyLine('room_switch').length > 0)

  // Vibe music-listening & dance choreography states + equalizer + headphones
  assert.equal(resolveBuddyExpression({ state: 'vibe_chill' }), 'sleepy')
  assert.equal(resolveBuddyExpression({ state: 'vibe_dj' }), 'excited')
  assert.equal(resolveBuddyExpression({ state: 'vibe_wave' }), 'laugh')
  assert.deepEqual(
    resolveBuddyAccessories({ accessoryIds: [], vibeIntegration: true, vibeStatus: 'paused', state: 'sit_perch' }),
    ['headphones']
  )
  const djHtml = renderToStaticMarkup(
    React.createElement(JdlxBuddySvg, { state: 'vibe_dj', expression: 'excited', size: 44 })
  )
  assert.match(djHtml, /jb-headphones/)
  assert.match(djHtml, /jb-vibe-eq/)
  const chillHtml = renderToStaticMarkup(
    React.createElement(JdlxBuddySvg, { state: 'vibe_chill', expression: 'sleepy', size: 44 })
  )
  assert.match(chillHtml, /jb-headphones/)
  assert.match(chillHtml, /jb-sleep-eyes/)
  assert.ok(pickBuddyLine('vibe_play').length > 0)
  assert.ok(pickBuddyLine('vibe_track_change').length > 0)
  assert.ok(pickBuddyLine('vibe_chill').length > 0)
  assert.ok(pickBuddyLine('vibe_dj').length > 0)
  assert.ok(pickBuddyLine('vibe_wave').length > 0)

  // Rope/ladder climb & wall-peek reactions
  assert.equal(resolveBuddyExpression({ state: 'climb' }), 'curious')
  assert.equal(resolveBuddyExpression({ state: 'climb_caught' }), 'innocent')
  const caughtHtml = renderToStaticMarkup(
    React.createElement(JdlxBuddySvg, { state: 'climb_caught', expression: 'innocent', size: 40 })
  )
  assert.match(caughtHtml, /jb-ouch-mark/)
  assert.ok(pickBuddyLine('header_fell').length > 0)
  assert.ok(pickBuddyLine('climb_start').length > 0)
  assert.ok(pickBuddyLine('climb_caught').length > 0)
  assert.ok(pickBuddyLine('climb_done').length > 0)
  assert.ok(pickBuddyLine('wall_peek_enter').length > 0)
  assert.match(pickBuddyLine('login_hi'), /your JDLX Buddy/i)
  assert.match(pickBuddyLine('login_welcome_line'), /Welcome to JDLX Chat/i)

  // Magnifying-glass search pose + grid/guide reaction lines + unique SVG IDs
  assert.equal(resolveBuddyExpression({ state: 'search' }), 'curious')
  const searchHtml = renderToStaticMarkup(
    React.createElement(JdlxBuddySvg, { state: 'search', expression: 'curious', size: 46 })
  )
  assert.match(searchHtml, /jb-magnifying-glass/)
  assert.match(searchHtml, /jb-glass-glint/)
  assert.match(searchHtml, /jb-search-sparkle/)
  const searchIds = [...searchHtml.matchAll(/id="([^"]+)"/g)].map((m) => m[1])
  assert.equal(searchIds.length, new Set(searchIds).size)
  const guideHtml = renderToStaticMarkup(
    React.createElement(JdlxBuddySvg, { state: 'guide', expression: 'curious', size: 46 })
  )
  assert.match(guideHtml, /jb-guide-dot/)
  assert.ok(pickBuddyLine('search_music').length > 0)
  assert.ok(pickBuddyLine('search_chats').length > 0)
  assert.ok(pickBuddyLine('search_messages').length > 0)
  assert.ok(pickBuddyLine('search_found').length > 0)
  assert.ok(pickBuddyLine('search_empty').length > 0)
  assert.ok(pickBuddyLine('grid_vibe_track').length > 0)
  assert.ok(pickBuddyLine('grid_vibe_spot').length > 0)
  assert.ok(pickBuddyLine('grid_card_sit').length > 0)
  assert.ok(pickBuddyLine('guide_point').length > 0)
  assert.ok(pickBuddyLine('recover_drop').length > 0)
  assert.ok(BUDDY_REACTIONS.recover_drop.every((line) => !/feko/i.test(line)))
  for (const poolKey of ['grid_vibe_track', 'grid_vibe_playing', 'grid_vibe_video', 'grid_vibe_spot', 'grid_card_sit', 'outfit_gold', 'outfit_obsidian', 'outfit_mint']) {
    assert.ok(BUDDY_REACTIONS[poolKey].every((line) => !/\b(card|grid|seat)\b/i.test(line)))
  }

  // Stealth hidden-chats guide: high priority, one-time, ignores cap when urgent, secret_hush rig
  const afterFirstLaunch = dismissBuddyHint(BUDDY_DEFAULT_PREFS, 'first_launch', { permanent: true, nowMs: 1000 })
  assert.equal(
    computeNextHint({ prefs: afterFirstLaunch, signals: { hasHiddenChats: false, inHiddenView: false } }),
    null
  )
  assert.equal(
    computeNextHint({ prefs: afterFirstLaunch, signals: { hasHiddenChats: true, inHiddenView: true } }),
    null
  )
  assert.equal(
    computeNextHint({ prefs: afterFirstLaunch, signals: { hasHiddenChats: true, mobileChatRoom: true } }),
    null
  )
  assert.equal(
    computeNextHint({ prefs: afterFirstLaunch, isVibeRoute: true, signals: { hasHiddenChats: true } })?.id,
    'vibe_first_use'
  )
  const hiddenTip = computeNextHint({
    prefs: afterFirstLaunch,
    signals: { hasHiddenChats: true, inHiddenView: false, showFirstFriendAction: true },
    sessionHintCount: BUDDY_TIMINGS.maxHintsPerSession,
    bypassCooldown: true,
    ignoreSessionCap: true,
    nowMs: 2000,
  })
  assert.equal(hiddenTip?.id, 'hidden_chats_access')
  assert.equal(hiddenTip?.oneTime, true)
  const afterHiddenSeen = dismissBuddyHint(afterFirstLaunch, 'hidden_chats_access', { permanent: false, nowMs: 3000 })
  assert.equal(
    computeNextHint({ prefs: afterHiddenSeen, signals: { hasHiddenChats: true, inHiddenView: false } }),
    null
  )
  assert.equal(resolveBuddyExpression({ state: 'secret_hush' }), 'wink')
  assert.ok(pickBuddyLine('hidden_unlocked').length > 0)
  const secretHtml = renderToStaticMarkup(
    React.createElement(JdlxBuddySvg, { state: 'secret_hush', expression: 'wink', size: 46 })
  )
  assert.match(secretHtml, /jb-secret-lock/)
  const secretIds = [...secretHtml.matchAll(/id="([^"]+)"/g)].map((m) => m[1])
  assert.equal(secretIds.length, new Set(secretIds).size)
})
