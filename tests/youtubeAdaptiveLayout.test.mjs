import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DEFAULT_AMBIENT_DARK,
  DEFAULT_AMBIENT_LIGHT,
  YT_MIN_HEIGHT,
  YT_MIN_WIDTH,
  clampFloatingRect,
  classifyGestureIntent,
  computeDefaultFloatingRect,
  computeDockGeometry,
  computeFloatingBounds,
  computeFrameDimensions,
  computeFullscreenGeometry,
  computeVelocityThrowTarget,
  defaultModeForSurface,
  loadLayoutPref,
  registerYouTubeAnchor,
  getYouTubeAnchor,
  resolveFloatingGeometry,
  rgbToAmbientPalette,
  saveLayoutPref,
  snapFloatingPosition,
  subscribeYouTubeAnchors,
} from '../src/vibe/youtubeLayout.js'
import { installDomShims, loadVirtualJsxModule, renderComponent } from './helpers/renderReact.mjs'

function makeMemoryStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

test('Vibe, room and chat list all dock by default', () => {
  assert.equal(defaultModeForSurface('vibe'), 'dock')
  assert.equal(defaultModeForSurface('room'), 'dock')
  assert.equal(defaultModeForSurface('list'), 'dock')
  assert.equal(defaultModeForSurface(null), 'dock')
})

test('dynamic video framing preserves 16:9 without shrinking below YouTube 200x200 min', () => {
  const desktop = computeFrameDimensions(356)
  assert.deepEqual(desktop, { frameWidth: 356, frameHeight: 200 })

  const large = computeFrameDimensions(480)
  assert.deepEqual(large, { frameWidth: 480, frameHeight: 270 })

  const tiny = computeFrameDimensions(120)
  assert.ok(tiny.frameWidth >= YT_MIN_WIDTH)
  assert.ok(tiny.frameHeight >= YT_MIN_HEIGHT)

  const compact = computeFrameDimensions(260)
  assert.equal(compact.frameWidth, 260)
  assert.equal(compact.frameHeight, 200)
})

test('floating bounds, clamping, magnetic edge/corner snapping work across viewports', () => {
  // iPhone 12 (390x844), Android (360x800), Desktop (1280x800)
  for (const vp of [
    { viewportW: 390, viewportH: 844, topSafe: 66, bottomSafe: 92 },
    { viewportW: 360, viewportH: 800, topSafe: 66, bottomSafe: 92 },
    { viewportW: 1280, viewportH: 800, topSafe: 66, bottomSafe: 92 },
  ]) {
    const bounds = computeFloatingBounds(vp)
    const def = computeDefaultFloatingRect({ ...vp, chromeHeight: 52 })
    assert.ok(def.width >= YT_MIN_WIDTH)
    assert.ok(def.x >= bounds.minX)
    assert.ok(def.y >= bounds.minY)
    assert.ok(def.x + def.width <= bounds.maxX)
    assert.ok(def.y + def.height <= bounds.maxY)

    // Keyboard open lifts player cleanly to top-right safe corner
    const kb = computeDefaultFloatingRect({ ...vp, chromeHeight: 36, keyboardOpen: true })
    assert.equal(kb.y, bounds.minY)
    assert.ok(kb.x + kb.width <= bounds.maxX)

    // Out-of-bounds drag clamps strictly inside visible viewport
    const clamped = clampFloatingRect({ x: -500, y: 9999, width: 999, height: 240 }, bounds)
    assert.equal(clamped.x, bounds.minX)
    assert.ok(clamped.y + clamped.height <= bounds.maxY)
    assert.ok(clamped.width <= bounds.maxWidth)

    // Magnetic snapping locks near corners
    const snapped = snapFloatingPosition({ x: bounds.minX + 12, y: bounds.minY + 10, width: 260, height: 236 }, bounds)
    assert.equal(snapped.x, bounds.minX)
    assert.equal(snapped.y, bounds.minY)
    assert.equal(snapped.snappedEdgeX, 'left')
    assert.equal(snapped.snappedEdgeY, 'top')
  }
})

test('saved preferences persist per surface independently and re-clamp on viewport change', () => {
  const storage = makeMemoryStorage()
  assert.equal(saveLayoutPref('list', { mode: 'floating', x: 900, y: 600, width: 420 }, storage), true)
  assert.equal(saveLayoutPref('room', { mode: 'dock', width: 360 }, storage), true)
  assert.equal(saveLayoutPref('vibe', { mode: 'dock', width: 460 }, storage), true)

  assert.deepEqual(loadLayoutPref('list', storage), { mode: 'floating', x: 900, y: 600, width: 420 })
  assert.deepEqual(loadLayoutPref('room', storage), { mode: 'dock', width: 360 })
  assert.deepEqual(loadLayoutPref('vibe', storage), { mode: 'dock', width: 460 })

  // Shrinking desktop -> iPhone 12 viewport safely re-clamps saved coordinates & size
  const phoneBounds = computeFloatingBounds({ viewportW: 390, viewportH: 844, topSafe: 66, bottomSafe: 92 })
  const geo = resolveFloatingGeometry({
    saved: loadLayoutPref('list', storage),
    bounds: phoneBounds,
    chromeHeight: 52,
    keyboardOpen: false,
  })
  assert.ok(geo.left >= phoneBounds.minX)
  assert.ok(geo.left + geo.width <= phoneBounds.maxX)
  assert.ok(geo.top >= phoneBounds.minY)
  assert.ok(geo.top + geo.totalHeight <= phoneBounds.maxY)
  assert.equal(geo.width, 370)
  assert.equal(geo.frameHeight, 208)
  assert.equal(geo.totalHeight, geo.frameHeight + 52)

  const narrow = resolveFloatingGeometry({
    saved: { width: 520 },
    bounds: computeFloatingBounds({ viewportW: 320, viewportH: 640 }),
  })
  assert.equal(narrow.width, 300)
  assert.equal(narrow.frameHeight, YT_MIN_HEIGHT)
})

test('compact solo video leaves room for horizontal movement without losing a manual resize', () => {
  for (const viewportW of [320, 360, 390, 430, 1280]) {
    const bounds = computeFloatingBounds({ viewportW, viewportH: 844 })
    const initial = resolveFloatingGeometry({ bounds, compact: true })
    assert.ok(initial.width >= YT_MIN_WIDTH && initial.frameHeight >= YT_MIN_HEIGHT)
    assert.equal(initial.left + initial.width, bounds.maxX)
    assert.ok(initial.left - bounds.minX >= 64)
    const saved = { x: bounds.minX, y: 120, width: initial.width }
    const moved = resolveFloatingGeometry({ bounds, compact: true, saved })
    assert.equal(moved.left, saved.x)
    assert.equal(moved.top, saved.y)
    assert.equal(moved.width, initial.width)
    const large = resolveFloatingGeometry({ bounds, compact: true, saved: { width: bounds.maxWidth } })
    assert.equal(large.width, bounds.maxWidth)
    if (viewportW >= 640) assert.deepEqual(initial, resolveFloatingGeometry({ bounds }))
  }
})

test('dock geometry adapts across wide Vibe, narrow Vibe, wide room, narrow room, and keyboard', () => {
  const wideVibe = computeDockGeometry({ surface: 'vibe', slotWidth: 1100, viewportH: 800, slotTop: 80 })
  assert.equal(wideVibe.layout, 'split')
  assert.ok(wideVibe.frameWidth >= 356)
  assert.ok(wideVibe.frameHeight >= YT_MIN_HEIGHT)

  const narrowVibe = computeDockGeometry({ surface: 'vibe', slotWidth: 358, viewportH: 844, slotTop: 100 })
  assert.equal(narrowVibe.layout, 'stacked')
  assert.equal(narrowVibe.frameWidth, 358)
  assert.ok(narrowVibe.frameHeight >= YT_MIN_HEIGHT)

  const wideRoom = computeDockGeometry({ surface: 'room', slotWidth: 860, viewportH: 800, slotTop: 64 })
  assert.equal(wideRoom.layout, 'split')
  assert.equal(wideRoom.frameWidth, 356)
  assert.equal(wideRoom.frameHeight, 200)

  // Locked 16:9 prevents black side bars on capped split widths and larger mobile screens.
  const locked = computeFrameDimensions(560, { maxFrameHeight: 300, lockAspect: true })
  assert.deepEqual(locked, { frameWidth: 533, frameHeight: 300 })

  const phabletRoom = computeDockGeometry({ surface: 'room', slotWidth: 480, viewportH: 900, slotTop: 64 })
  assert.equal(phabletRoom.layout, 'stacked')
  assert.equal(phabletRoom.frameWidth, 480)
  assert.equal(phabletRoom.frameHeight, 270)

  const maxWideVibe = computeDockGeometry({ surface: 'vibe', slotWidth: 1280, viewportH: 800, slotTop: 80, preferredWidth: 560 })
  assert.equal(maxWideVibe.layout, 'split')
  assert.equal(maxWideVibe.frameWidth, 560)
  assert.equal(maxWideVibe.frameHeight, 315)

  const narrowRoomKb = computeDockGeometry({
    surface: 'room',
    slotWidth: 360,
    viewportH: 360,
    slotTop: 64,
    keyboardOpen: true,
  })
  assert.equal(narrowRoomKb.layout, 'stacked')
  assert.equal(narrowRoomKb.insufficientSpace, true)
})

test('ambient palette falls back cleanly to JDLX yellow/amber for flat or dark artwork', () => {
  assert.deepEqual(rgbToAmbientPalette(20, 20, 20, false), DEFAULT_AMBIENT_DARK)
  assert.deepEqual(rgbToAmbientPalette(180, 180, 180, true), DEFAULT_AMBIENT_LIGHT)
  const vivid = rgbToAmbientPalette(240, 120, 60, false)
  assert.match(vivid.glowA, /rgba\(240, 120, 60,/)
})

test('anchor registry tracks mount/unmount cleanly without leaks', () => {
  const fakeEl = { id: 'slot-room' }
  let hits = 0
  const unsub = subscribeYouTubeAnchors(() => { hits += 1 })
  const unregister = registerYouTubeAnchor('room', fakeEl)
  assert.equal(getYouTubeAnchor('room'), fakeEl)
  assert.equal(hits, 1)
  unregister()
  assert.equal(getYouTubeAnchor('room'), null)
  assert.equal(hits, 2)
  unsub()
})

test('changing player sheets preserves the new controls and the separate chat dock', () => {
  const dock = { id: 'chat' }
  const tools = { id: 'sheet' }
  const releaseDock = registerYouTubeAnchor('room', dock)
  const releaseOld = registerYouTubeAnchor('sheet-tools', { id: 'previous' })
  const releaseNew = registerYouTubeAnchor('sheet-tools', tools)
  releaseOld()
  assert.equal(getYouTubeAnchor('sheet-tools'), tools)
  releaseNew()
  assert.equal(getYouTubeAnchor('sheet-tools'), null)
  assert.equal(getYouTubeAnchor('room'), dock)
  releaseDock()
})

test('adaptive VibeYouTubeHost renders surface-specific UI and removes duplicate VibeChatPlayer disc', async (t) => {
  installDomShims(t)
  const mod = await loadVirtualJsxModule(`
    export { default as Host, VibeHeaderStatus } from './src/vibe/VibeYouTubeHost.jsx'
    export { visibleFrame, pauseHiddenVibeVideo } from './src/vibe/useVibePictureInPicture.js'
    export { default as ChatPlayer } from './src/vibe/VibeChatPlayer.jsx'
    export { vibePlayer } from './src/vibe/useVibePlayerStore.js'
    export { resetSocial } from './src/vibe/socialStore.js'
    export { supabase } from './src/utils/supabaseClient.js'
  `, 'yt-adaptive-test')
  t.after(() => {
    mod.resetSocial()
    mod.vibePlayer.destroy()
    mod.supabase?.auth?.stopAutoRefresh?.()
  })

  // The Android transition must start inside the video. Never include
  // surrounding content, a covered frame or a partially scrolled-out player.
  const viewport = { innerWidth: 390, innerHeight: 810, devicePixelRatio: 2.5, document: { elementFromPoint: () => 'iframe' } }
  const bounds = { left: 10.3, top: 70.3, right: 380.3, bottom: 278.3, width: 370, height: 208 }
  const mount = { getBoundingClientRect: () => bounds, contains: el => el === 'iframe' }
  assert.deepEqual(mod.visibleFrame(mount, viewport), { left: 26, top: 176, right: 950, bottom: 695 })
  assert.equal(mod.visibleFrame(mount, { ...viewport, innerHeight: 260 }), null)
  assert.equal(mod.visibleFrame({ ...mount, contains: () => false }, viewport), null)

  // Screen-off / hidden-window pause applies only to active solo YouTube video.
  // B2 audio and shared Listen/Vibe Together rooms remain independent.
  let pauseCalls = 0
  const makePlayer = (currentTrack, status) => ({
    getState: () => ({ currentTrack, status }),
    pause: () => { pauseCalls += 1 },
  })
  const soloSocial = { getState: () => ({ room: null }) }
  const roomSocial = { getState: () => ({ room: { id: 'room-1' } }) }
  const yt = { id: 'yt-1', playback_provider: 'youtube' }
  const b2 = { id: 'b2-1', playback_provider: 'b2' }
  assert.equal(mod.pauseHiddenVibeVideo(makePlayer(yt, 'playing'), soloSocial), true)
  assert.equal(mod.pauseHiddenVibeVideo(makePlayer(yt, 'loading'), soloSocial), true)
  assert.equal(mod.pauseHiddenVibeVideo(makePlayer(yt, 'buffering'), soloSocial), true)
  assert.equal(pauseCalls, 3)
  assert.equal(mod.pauseHiddenVibeVideo(makePlayer(yt, 'paused'), soloSocial), false)
  assert.equal(mod.pauseHiddenVibeVideo(makePlayer(b2, 'playing'), soloSocial), false)
  assert.equal(mod.pauseHiddenVibeVideo(makePlayer(yt, 'playing'), roomSocial), false)
  assert.equal(pauseCalls, 3)

  const ytTrack = {
    id: 'yt-adaptive-1',
    title: 'Adaptive Track',
    artist_name: 'JDLX Artist',
    duration_ms: 210_000,
    playback_provider: 'youtube',
    youtube_video_id: 'dQw4w9WgXcQ',
  }
  mod.vibePlayer._emit({
    currentTrack: ytTrack,
    queue: [ytTrack],
    currentIndex: 0,
    status: 'playing',
    currentTime: 42,
    sheetOpen: false,
  })
  const stateBefore = mod.vibePlayer.getState()

  // Chat list starts in the header, retaining an explicit pop-out control.
  const listHtml = renderComponent(mod.Host, { surface: 'list', isLight: false })
  assert.match(listHtml, /data-surface="list"/)
  assert.match(listHtml, /data-mode="dock"/)
  assert.match(listHtml, /data-solo-video="true"/)
  assert.equal(renderComponent(mod.Host, { surface: 'vibe', suspended: true }), '')
  assert.match(listHtml, /data-drag-handle="true"/)
  assert.doesNotMatch(listHtml, /data-drag-surface/)
  assert.match(listHtml, /Float YouTube player/)
  assert.doesNotMatch(listHtml, /jdlx-yt-resize-footer/)

  // Navigating between list, room, and vibe leaves playback state untouched
  // Without a dock slot the compact player can be moved from its video.
  for (const surface of ['room', 'vibe']) {
    const floating = renderComponent(mod.Host, { surface, isLight: surface === 'room' })
    assert.match(floating, /data-mode="floating"/)
    assert.match(floating, /class="jdlx-yt-mount" data-drag-surface="true"/)
  }
  mod.vibePlayer._emit({ sheetOpen: true })
  assert.doesNotMatch(renderComponent(mod.Host, { surface: 'vibe' }), /data-drag-surface/)
  mod.vibePlayer._emit({ sheetOpen: false })
  const stateAfter = mod.vibePlayer.getState()
  assert.equal(stateAfter.currentTrack.id, stateBefore.currentTrack.id)
  assert.equal(stateAfter.currentTime, 42)
  assert.equal(stateAfter.status, 'playing')
  assert.equal(stateAfter.queue.length, 1)

  // Solo YouTube track suppresses duplicate floating VibeChatPlayer disc
  assert.equal(renderComponent(mod.ChatPlayer, { placement: 'floating' }), '')
  assert.equal(renderComponent(mod.ChatPlayer, { placement: 'header' }), '')

  // Leave restores the parked queue, but there is no live iframe to show.
  mod.vibePlayer.setRoom({ id: 'shared', together: true })
  mod.vibePlayer.setRoom(null)
  assert.equal(mod.vibePlayer.getState().currentTime, 42)
  assert.equal(mod.vibePlayer.getState().status, 'paused')
  for (const surface of ['list', 'room', 'vibe']) {
    assert.equal(renderComponent(mod.Host, { surface }), '')
  }
  mod.vibePlayer._emit({ status: 'loading' })
  assert.match(renderComponent(mod.Host, { surface: 'list' }), /Loading YouTube video/)
  assert.doesNotMatch(renderComponent(mod.Host, { surface: 'vibe' }), /data-drag-surface/)

  // B2 track keeps VibeChatPlayer disc intact
  mod.vibePlayer._emit({
    currentTrack: { id: 'b2-1', title: 'B2 Track' },
    status: 'playing',
  })
  assert.match(renderComponent(mod.ChatPlayer, { placement: 'floating' }), /data-placement="floating"/)
})

test('CSS stacking layers keep docked YouTube hosts visible above VibePage and mobile chat pane with GPU-only motion', () => {
  const ytCss = readFileSync(new URL('../src/vibe/youtubeHost.css', import.meta.url), 'utf8')
  const vibeCss = readFileSync(new URL('../src/vibe/vibe.css', import.meta.url), 'utf8')
  const indexCss = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
  const vibePageSrc = readFileSync(new URL('../src/vibe/VibePage.jsx', import.meta.url), 'utf8')

  const extractZ = (css, selectorRegex, label) => {
    const m = css.match(new RegExp(`${selectorRegex}\\s*\\{[^}]*z-index:\\s*(\\d+)`, 's'))
    assert.ok(m, `Missing z-index for ${label}`)
    return Number(m[1])
  }

  const vibePageZ = extractZ(vibeCss, '\\.jdlx-vibe-page', '.jdlx-vibe-page')
  const vibeMiniZ = extractZ(vibeCss, '\\.jdlx-vibe-mini-anchor', '.jdlx-vibe-mini-anchor')
  const vibeNavZ = extractZ(vibeCss, '\\.jdlx-vibe-nav-anchor', '.jdlx-vibe-nav-anchor')
  const mobilePaneZ = extractZ(indexCss, '\\.mobile-chat-pane', '.mobile-chat-pane')
  const dockVibeZ = extractZ(ytCss, "\\.jdlx-yt-host\\[data-mode='dock'\\]\\[data-surface='vibe'\\]", 'dock vibe host')
  const dockRoomZ = extractZ(ytCss, "\\.jdlx-yt-host\\[data-mode='dock'\\]\\[data-surface='room'\\]", 'dock room host')
  const floatingZ = extractZ(ytCss, "\\.jdlx-yt-host\\[data-mode='floating'\\]", 'floating host')
  const sheetZ = extractZ(ytCss, "\\.jdlx-yt-host\\[data-mode='sheet'\\]", 'sheet host')
  const roomModalZ = extractZ(ytCss, "\\.jdlx-yt-host\\[data-mode='room'\\]", 'room modal host')

  assert.ok(dockVibeZ > vibePageZ, `dock vibe (${dockVibeZ}) must sit above .jdlx-vibe-page (${vibePageZ})`)
  assert.ok(dockVibeZ < vibeMiniZ, `dock vibe (${dockVibeZ}) must sit below mini player (${vibeMiniZ})`)
  assert.ok(dockVibeZ < vibeNavZ, `dock vibe (${dockVibeZ}) must sit below bottom nav (${vibeNavZ})`)
  assert.ok(dockRoomZ > mobilePaneZ, `dock room (${dockRoomZ}) must sit above .mobile-chat-pane (${mobilePaneZ})`)
  assert.ok(dockRoomZ < vibePageZ, `dock room (${dockRoomZ}) must sit below .jdlx-vibe-page (${vibePageZ})`)
  assert.ok(floatingZ > vibeNavZ && floatingZ < sheetZ && sheetZ < roomModalZ)

  // Ensure smooth GPU transform transitions — never sluggish left/top transitions.
  assert.doesNotMatch(ytCss, /transition:[^;]*\b(left|top)\s+\d+ms/)
  assert.match(ytCss, /@keyframes\s+jdlx-yt-enter/)
  assert.match(ytCss, /prefers-reduced-motion:\s*reduce[\s\S]*animation:\s*none;/)

  // Reserve clearance for the regular controls only when the video surface
  // is absent, including a paused queue restored after a room ends.
  assert.match(vibePageSrc, /hasMiniPlayer\s*=\s*!pair\s*&&\s*Boolean\(room\s*\|\|\s*\(currentTrack\s*\?\s*!vibePlayer\.usesVideoSurface\(\)\s*:\s*queue\.length\)\)/)
  assert.match(vibePageSrc, /data-has-player=\{hasMiniPlayer\}/)

  // Borderless player invariants: zero hard border, squircle radius, fullscreen layer between sheet (65) and room modal (190).
  const fullscreenZ = extractZ(ytCss, "\\.jdlx-yt-host\\[data-mode='fullscreen'\\]", 'fullscreen host')
  assert.ok(fullscreenZ > sheetZ && fullscreenZ < 182 && fullscreenZ < roomModalZ)
  assert.match(ytCss, /\.jdlx-yt-host\s*\{[\s\S]*?border:\s*0;[\s\S]*?border-radius:\s*26px;/)
  assert.match(ytCss, /\.jdlx-yt-host\[data-mode='dock'\]\[data-surface='room'\]\s*\{[\s\S]*?border-radius:\s*0 0 22px 22px;/)
  assert.match(ytCss, /\.jdlx-yt-grabber-pill/)
})

test('fullscreen geometry, velocity-aware PiP fling, and gesture classifier behave cleanly', () => {
  // Portrait phone fills full width edge-to-edge with vertical cinema letterbox bands.
  const portrait = computeFullscreenGeometry({ viewportW: 390, viewportH: 844 })
  assert.equal(portrait.frameWidth, 390)
  assert.equal(portrait.frameHeight, 219)
  assert.equal(portrait.hasVerticalBands, true)
  assert.equal(portrait.topBand + portrait.frameHeight + portrait.bottomBand, 844)

  // Landscape phone & desktop fill maximum 16:9 viewport with zero crop.
  const landscape = computeFullscreenGeometry({ viewportW: 844, viewportH: 390 })
  assert.equal(landscape.frameHeight, 390)
  assert.equal(landscape.frameWidth, 693)
  const desktop = computeFullscreenGeometry({ viewportW: 1280, viewportH: 800 })
  assert.equal(desktop.frameWidth, 1280)
  assert.equal(desktop.frameHeight, 720)

  // Tiny viewport respects YouTube 200x200 floor.
  const tiny = computeFullscreenGeometry({ viewportW: 180, viewportH: 180 })
  assert.ok(tiny.frameWidth >= YT_MIN_WIDTH && tiny.frameHeight >= YT_MIN_HEIGHT)

  // Velocity-aware throw snaps swiftly to flung corner while clamping strictly inside bounds.
  const bounds = computeFloatingBounds({ viewportW: 390, viewportH: 844, topSafe: 56, bottomSafe: 80 })
  const flungTopLeft = computeVelocityThrowTarget(
    { x: 120, y: 200, width: 280, height: 226, vx: -0.9, vy: -0.8 },
    bounds,
  )
  assert.equal(flungTopLeft.x, bounds.minX)
  assert.equal(flungTopLeft.y, bounds.minY)
  assert.equal(flungTopLeft.snappedEdgeX, 'left')
  assert.equal(flungTopLeft.snappedEdgeY, 'top')

  const flungBottomRight = computeVelocityThrowTarget(
    { x: 20, y: 120, width: 280, height: 226, vx: 0.9, vy: 0.85 },
    bounds,
  )
  assert.equal(flungBottomRight.x, bounds.maxX - 280)
  assert.equal(flungBottomRight.y, bounds.maxY - 226)
  assert.equal(flungBottomRight.snappedEdgeX, 'right')
  assert.equal(flungBottomRight.snappedEdgeY, 'bottom')

  // Phone default floating card uses edge-to-edge width matching borderless iOS PiP look.
  const phoneDefault = computeDefaultFloatingRect({ viewportW: 390, viewportH: 844, topSafe: 56, bottomSafe: 80, chromeHeight: 26 })
  assert.equal(phoneDefault.width, 370)

  // Gesture classifier covers tap, directional swipes, and free drag.
  assert.equal(classifyGestureIntent({ dx: 2, dy: 3 }), 'tap')
  assert.equal(classifyGestureIntent({ dx: 4, dy: 70 }), 'swipe-down')
  assert.equal(classifyGestureIntent({ dx: -6, dy: -64 }), 'swipe-up')
  assert.equal(classifyGestureIntent({ dx: -80, dy: 8 }), 'swipe-left')
  assert.equal(classifyGestureIntent({ dx: 82, dy: -5 }), 'swipe-right')
  assert.equal(classifyGestureIntent({ dx: 40, dy: 38 }), 'drag')

  // Host stability invariants: Android Back exits fullscreen, pointercancel aborts cleanly, chrome heights match CSS.
  const hostSrc = readFileSync(new URL('../src/vibe/VibeYouTubeHost.jsx', import.meta.url), 'utf8')
  const ytCss = readFileSync(new URL('../src/vibe/youtubeHost.css', import.meta.url), 'utf8')
  assert.match(hostSrc, /registerNativeBackHandler\(/)
  assert.equal((hostSrc.match(/ev\.type === 'pointercancel'/g) || []).length, 3)
  assert.match(hostSrc, /effectiveChromeVisible \? 51 : 14/)
  assert.match(hostSrc, /showResizeFooter \? 14 : 0/)
  assert.match(hostSrc, /floatingChromeHeight = .* \+ qualityHeight/)
  assert.match(ytCss, /\.jdlx-yt-grabber-rail\s*\{[\s\S]*?height:\s*14px;/)
  assert.match(ytCss, /\.jdlx-yt-resize-footer\s*\{[^}]*height:\s*14px;[^}]*background:\s*transparent;/)
  assert.match(ytCss, /\.jdlx-yt-host\[data-layout='stacked'\][^{]*\[data-mode='floating'\][^{]*\{[^}]*background:\s*transparent;/)
  assert.doesNotMatch(ytCss, /\.jdlx-yt-host:focus-within\s+\.jdlx-yt-bar-collapse/)

  // Stacked fullscreen flow keeps top/bottom HUD outside iframe on landscape phones & desktop.
  assert.match(hostSrc, /data-fs-flow=/)
  assert.match(hostSrc, /hudReserveY/)
  assert.match(hostSrc, /readSafeAreaInsets/)
  assert.match(ytCss, /\[data-fs-flow='stacked'\]/)
  // An absolute quality popover used to cover the embedded video on wide screens.
  assert.doesNotMatch(ytCss, /\.jdlx-yt-quality-row-fs\s*\{[^}]*position:\s*absolute/)
  assert.match(hostSrc, /jdlx-yt-fs-top"[\s\S]*?jdlx-yt-quality-row-fs"[\s\S]*?jdlx-yt-fs-actions"/)

  const landscapeStacked = computeFullscreenGeometry({ viewportW: 844, viewportH: 390, hudReserveY: 102 })
  assert.ok(landscapeStacked.frameHeight <= 390 - 102 && landscapeStacked.frameHeight >= YT_MIN_HEIGHT)
  const desktopStacked = computeFullscreenGeometry({ viewportW: 1280, viewportH: 800, hudReserveY: 162 })
  assert.ok(desktopStacked.frameHeight <= 800 - 162)
})
