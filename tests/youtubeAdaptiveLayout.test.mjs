import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_AMBIENT_DARK,
  DEFAULT_AMBIENT_LIGHT,
  YT_MIN_HEIGHT,
  YT_MIN_WIDTH,
  clampFloatingRect,
  computeDefaultFloatingRect,
  computeDockGeometry,
  computeFloatingBounds,
  computeFrameDimensions,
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

test('surface default modes map Vibe -> dock, room -> dock, list -> floating', () => {
  assert.equal(defaultModeForSurface('vibe'), 'dock')
  assert.equal(defaultModeForSurface('room'), 'dock')
  assert.equal(defaultModeForSurface('list'), 'floating')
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
  assert.ok(geo.frameHeight >= YT_MIN_HEIGHT)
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

test('adaptive VibeYouTubeHost renders surface-specific UI and removes duplicate VibeChatPlayer disc', async (t) => {
  installDomShims(t)
  const mod = await loadVirtualJsxModule(`
    export { default as Host, VibeHeaderStatus } from './src/vibe/VibeYouTubeHost.jsx'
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

  // Chat list defaults to freely movable floating player with external resize footer below iframe
  const listHtml = renderComponent(mod.Host, { surface: 'list', isLight: false })
  assert.match(listHtml, /data-surface="list"/)
  assert.match(listHtml, /data-mode="floating"/)
  assert.match(listHtml, /data-drag-handle="true"/)
  assert.match(listHtml, /jdlx-yt-resize-footer/)
  assert.ok(listHtml.indexOf('jdlx-yt-resize-footer') > listHtml.indexOf('jdlx-yt-frame-wrap'))

  // Navigating between list, room, and vibe leaves playback state untouched
  renderComponent(mod.Host, { surface: 'room', isLight: true })
  renderComponent(mod.Host, { surface: 'vibe', isLight: false })
  const stateAfter = mod.vibePlayer.getState()
  assert.equal(stateAfter.currentTrack.id, stateBefore.currentTrack.id)
  assert.equal(stateAfter.currentTime, 42)
  assert.equal(stateAfter.status, 'playing')
  assert.equal(stateAfter.queue.length, 1)

  // Solo YouTube track suppresses duplicate floating VibeChatPlayer disc
  assert.equal(renderComponent(mod.ChatPlayer, { placement: 'floating' }), '')
  assert.equal(renderComponent(mod.ChatPlayer, { placement: 'header' }), '')

  // B2 track keeps VibeChatPlayer disc intact
  mod.vibePlayer._emit({
    currentTrack: { id: 'b2-1', title: 'B2 Track' },
    status: 'playing',
  })
  assert.match(renderComponent(mod.ChatPlayer, { placement: 'floating' }), /data-placement="floating"/)
})
