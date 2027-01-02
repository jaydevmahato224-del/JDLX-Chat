import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import {
  buildVibeCategoryParams,
  formatDurationMs,
  formatSeconds,
  getCategoryDisplayLabel,
  normalizeVibeTrack,
  sanitizeHttpsUrl,
} from './vibeHelpers.js'
import { VibePlayerController } from './vibePlayerController.js'
import { bindPlayerNavigation } from './vibeNavHelpers.js'

function createFakeAudio() {
  const listeners = new Map()
  return {
    src: '',
    preload: 'none',
    currentTime: 0,
    duration: 180,
    paused: true,
    loadCalls: 0,
    playCalls: 0,
    pauseCalls: 0,
    attributes: {},
    setAttribute(k, v) {
      this.attributes[k] = v
    },
    removeAttribute(k) {
      if (k === 'src') this.src = ''
      if (k === 'title') this.title = ''
      delete this.attributes[k]
    },
    addEventListener(name, fn) {
      const list = listeners.get(name) || []
      list.push(fn)
      listeners.set(name, list)
    },
    emit(name) {
      for (const fn of listeners.get(name) || []) fn()
    },
    load() {
      this.loadCalls += 1
    },
    async play() {
      this.playCalls += 1
      this.paused = false
    },
    pause() {
      this.pauseCalls += 1
      this.paused = true
    },
  }
}

function makeHarness({ initialOnline = true, startNow = 1_000_000 } = {}) {
  let online = initialOnline
  let clock = startNow
  let audioCreatedCount = 0
  const audio = createFakeAudio()
  const winListeners = new Map()
  const streamCalls = []

  const ctrl = new VibePlayerController({
    createAudio: () => {
      audioCreatedCount += 1
      return audio
    },
    getOnline: () => online,
    now: () => clock,
    addWindowListener: (evt, fn) => {
      const arr = winListeners.get(evt) || []
      arr.push(fn)
      winListeners.set(evt, arr)
    },
    removeWindowListener: (evt, fn) => {
      const arr = (winListeners.get(evt) || []).filter((f) => f !== fn)
      winListeners.set(evt, arr)
    },
    requestStream: async (trackId) => {
      streamCalls.push({ trackId, at: clock })
      return {
        trackId,
        url: `https://s3.eu-central-003.backblazeb2.com/jdlx-vibe-audio/tracks/${trackId}.mp3?sig=${streamCalls.length}`,
        expiresAtMs: clock + 180_000,
        mimeType: 'audio/mpeg',
        durationMs: 180_000,
      }
    },
  })

  return {
    ctrl,
    audio,
    streamCalls,
    getAudioCreatedCount: () => audioCreatedCount,
    advanceTime: (ms) => {
      clock += ms
    },
    setOnline: (val) => {
      online = val
      for (const fn of winListeners.get(val ? 'online' : 'offline') || []) fn()
    },
    expireSession: () => {
      for (const fn of winListeners.get('jdlx:chat-session-expired') || []) fn()
    },
  }
}

const TRACK_A = normalizeVibeTrack({
  id: 'track-aaa',
  title: 'Evening Bansuri',
  artist_name: 'Independent Artist',
  region_tag: 'instrumental',
  duration_ms: 180_000,
  cover_url: 'https://example.com/cover.jpg',
  audio_object_key: 'MUST_NOT_PASS_THROUGH',
  license: { code: 'cc0', version: '1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
})

const TRACK_B = normalizeVibeTrack({
  id: 'track-bbb',
  title: 'Monsoon Tanpura',
  artist_name: 'Folk Collective',
  region_tag: 'relaxing',
  duration_ms: 120_000,
  cover_url: 'http://insecure.example/cover.jpg',
  license: { code: 'pdm', version: '1.0', url: 'https://creativecommons.org/publicdomain/mark/1.0/' },
})

test('vibeApi helpers map categories, sanitize URLs, and strip private fields', () => {
  assert.deepEqual(buildVibeCategoryParams('all'), {})
  assert.deepEqual(buildVibeCategoryParams('indian_instrumental'), { region_tag: 'instrumental' })
  assert.deepEqual(buildVibeCategoryParams('indian_independent'), { region_tag: 'indian_independent' })
  assert.deepEqual(buildVibeCategoryParams('relaxing'), { region_tag: 'relaxing' })
  assert.deepEqual(buildVibeCategoryParams('lofi'), { region_tag: 'lofi' })
  assert.deepEqual(buildVibeCategoryParams('classical'), { region_tag: 'classical' })
  assert.deepEqual(buildVibeCategoryParams('international'), { region_tag: 'international' })

  assert.equal(sanitizeHttpsUrl('http://example.com/a.jpg'), null)
  assert.equal(sanitizeHttpsUrl('javascript:alert(1)'), null)
  assert.equal(sanitizeHttpsUrl('https://example.com/a.jpg'), 'https://example.com/a.jpg')

  assert.equal('audio_object_key' in TRACK_A, false)
  assert.equal(TRACK_B.cover_url, null)
  assert.equal(TRACK_A.streaming_policy.mode, 'online_only')
  assert.equal(TRACK_A.streaming_policy.download_allowed, false)
  assert.equal(TRACK_A.streaming_policy.offline_allowed, false)

  assert.equal(formatSeconds(0), '0:00')
  assert.equal(formatSeconds(65.9), '1:05')
  assert.equal(formatSeconds(3661), '1:01:01')
  assert.equal(formatDurationMs(125_000), '2:05')
  assert.equal(formatDurationMs(null), '--:--')
  assert.equal(getCategoryDisplayLabel('lofi', null), 'Lo-Fi')
})

test('controller keeps a single audio instance and deduplicates concurrent stream calls', async () => {
  const h = makeHarness()
  await Promise.all([
    h.ctrl.playTrack(TRACK_A, [TRACK_A, TRACK_B]),
    h.ctrl.playTrack(TRACK_A, [TRACK_A, TRACK_B]),
  ])
  assert.equal(h.getAudioCreatedCount(), 1)
  assert.equal(h.streamCalls.length, 1)
  assert.equal(h.audio.preload, 'none')
  assert.equal(h.audio.attributes.controlslist, 'nodownload noplaybackrate')
  assert.equal(h.ctrl.getState().status, 'playing')

  // Switching track reuses the same single audio instance.
  await h.ctrl.playTrack(TRACK_B, [TRACK_A, TRACK_B])
  assert.equal(h.getAudioCreatedCount(), 1)
  assert.equal(h.ctrl.getState().currentTrack.id, 'track-bbb')

  // Playing Track A again within TTL reuses the short-lived memory signed URL.
  await h.ctrl.playTrack(TRACK_A, [TRACK_A, TRACK_B])
  assert.equal(h.streamCalls.length, 2)
  h.ctrl.destroy()
})

test('a selection opens immediately, reopens without restarting, and stays minimized on Next', async t => {
  const { ctrl, audio } = makeHarness()
  t.after(() => ctrl.destroy())
  const loading = ctrl.openTrack(TRACK_A, [TRACK_A, TRACK_B])
  assert.equal(ctrl.getState().sheetOpen, true)
  ctrl.setSheetOpen(false)
  await loading
  assert.equal(ctrl.getState().sheetOpen, false)
  await ctrl.seekTo(36)
  const session = ctrl.getState().playSession
  await ctrl.openTrack(TRACK_A, [TRACK_A])
  assert.equal(ctrl.getState().sheetOpen, true)
  assert.equal(audio.currentTime, 36)
  assert.equal(audio.playCalls, 1)
  assert.equal(ctrl.getState().playSession, session)
  assert.equal(ctrl.getState().queue.length, 2)
  ctrl.pause()
  ctrl.setSheetOpen(false)
  await ctrl.openTrack(TRACK_A)
  assert.equal(ctrl.getState().status, 'playing')
  assert.equal(ctrl.getState().playSession, session)
  ctrl.setSheetOpen(false)
  audio.emit('ended')
  assert.equal(ctrl.getState().currentTrack.id, TRACK_B.id)
  assert.equal(ctrl.getState().sheetOpen, false)
  await ctrl.openTrack(TRACK_B, [TRACK_B, TRACK_A], { restart: true })
  assert.equal(ctrl.getState().currentIndex, 0)
  assert.equal(ctrl.getState().sheetOpen, true)
  const open = t.mock.fn()
  ctrl.setRoom({ id: 'shared', open })
  ctrl.openTrack(TRACK_A)
  assert.equal(open.mock.callCount(), 1)
  assert.equal(ctrl.getState().sheetOpen, false)
})

test('Back, swipe and switching pages dismiss only the player history entry', async t => {
  const { ctrl, audio } = makeHarness()
  t.after(() => ctrl.destroy())
  const browser = new EventTarget()
  const base = { idx: 2, key: 'vibe' }
  browser.location = { href: 'https://example.test/vibe' }
  browser.history = {
    state: base,
    pushState: t.mock.fn(state => { browser.history.state = state }),
    back: t.mock.fn(() => {
      browser.history.state = base
      browser.dispatchEvent(new Event('popstate'))
    }),
  }
  const unbind = bindPlayerNavigation(ctrl, browser)
  await ctrl.openTrack(TRACK_A, [TRACK_A, TRACK_B])
  await ctrl.openTrack(TRACK_B, [TRACK_A, TRACK_B])
  assert.equal(browser.history.pushState.mock.callCount(), 1)
  assert.deepEqual(browser.history.state, { ...base, jdlxVibePlayer: true })
  browser.history.back()
  assert.equal(ctrl.getState().sheetOpen, false)
  assert.equal(browser.history.back.mock.callCount(), 1)
  ctrl.setSheetOpen(true)
  ctrl.setSheetOpen(false)
  assert.equal(browser.history.back.mock.callCount(), 2)
  ctrl.setSheetOpen(true)
  browser.location.href = 'https://example.test/chat'
  unbind()
  assert.equal(ctrl.getState().sheetOpen, false)
  assert.equal(browser.history.back.mock.callCount(), 2)
  assert.equal(ctrl.getState().currentIndex, 1)
  assert.equal(audio.paused, false)
})

test('both player header buttons dismiss the sheet without changing playback or the queue', async () => {
  const sheet = readFileSync(new URL('./VibePlayerSheet.jsx', import.meta.url), 'utf8')
  assert.equal(sheet.match(/onClick=\{dismissPlayerSheet\}/g)?.length, 2)
  assert.doesNotMatch(sheet, /stopAndReset|Stop playback/)

  const h = makeHarness()
  await h.ctrl.playTrack(TRACK_A, [TRACK_A, TRACK_B])
  await h.ctrl.seekTo(30)
  for (const paused of [false, true]) {
    if (paused) h.ctrl.pause()
    h.ctrl.setSheetOpen(true)
    const before = h.ctrl.getState()
    h.ctrl.setSheetOpen(false)
    assert.deepEqual(h.ctrl.getState(), { ...before, sheetOpen: false })
    assert.equal(h.audio.paused, paused)
    assert.equal(h.audio.currentTime, 30)
    assert.equal(h.audio.playCalls, 1)
  }
  h.ctrl.clearQueue()
  assert.equal(h.ctrl.getState().status, 'idle')
  assert.equal(h.ctrl.getState().queue.length, 0)
  h.ctrl.destroy()
})

function mockMediaSession(t, platform) {
  const handlers = {}
  const mediaSession = { metadata: null, setActionHandler(action, fn) { handlers[action] = fn } }
  t.mock.getter(globalThis, 'navigator', () => ({ ...platform, mediaSession }))
  if (typeof MediaMetadata === 'undefined') {
    globalThis.MediaMetadata = class { constructor(fields) { Object.assign(this, fields) } }
    t.after(() => { delete globalThis.MediaMetadata })
  }
  return { mediaSession, handlers }
}

test('iOS Home Screen keeps native Now Playing metadata and the Vibe transport controls', async t => {
  const { mediaSession, handlers } = mockMediaSession(t, { userAgent: 'iPhone', standalone: true })
  const h = makeHarness()
  await h.ctrl.playTrack(TRACK_A, [TRACK_A, TRACK_B])
  assert.equal(mediaSession.metadata, null)
  assert.equal(h.audio.title, `${TRACK_A.title} · ${TRACK_A.artist_name} · JDLX Chat`)
  handlers.seekto({ seekTime: 22 })
  handlers.pause()
  assert.equal(h.audio.paused, true)
  await handlers.play()
  assert.equal(h.audio.paused, false)
  await handlers.play()
  assert.equal(h.audio.paused, false)
  assert.equal(h.audio.currentTime, 22)
  handlers.nexttrack()
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(h.audio.title.includes(TRACK_B.title))
  assert.equal(mediaSession.metadata, null)
  handlers.previoustrack()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.ctrl.getState().currentTrack, TRACK_A)
  h.expireSession()
  assert.equal(h.audio.title, '')
  assert.equal(handlers.play, null)
  assert.equal(handlers.seekto, null)
  h.ctrl.destroy()
})

for (const platform of [{ userAgent: 'iPhone', standalone: false }, { userAgent: 'Android', standalone: true }]) {
  test(`${platform.userAgent} ${platform.standalone ? 'app' : 'tab'} retains custom track metadata and artwork`, async t => {
    const { mediaSession } = mockMediaSession(t, platform)
    const h = makeHarness()
    await h.ctrl.playTrack(TRACK_A)
    assert.equal(mediaSession.metadata.title, TRACK_A.title)
    assert.equal(mediaSession.metadata.artwork[0].src, TRACK_A.cover_url)
    h.ctrl.destroy()
  })
}

test('unsupported media actions leave other controls usable and released actions are ignored', async t => {
  const { mediaSession, handlers } = mockMediaSession(t, { userAgent: 'iPhone', standalone: true })
  const register = mediaSession.setActionHandler
  mediaSession.setActionHandler = (action, callback) => {
    if (action === 'previoustrack') throw new Error('not supported')
    register(action, callback)
  }
  const { ctrl, audio } = makeHarness()
  t.after(() => ctrl.destroy())
  await ctrl.playTrack(TRACK_A, [TRACK_A, TRACK_B])
  handlers.seekto({ seekTime: 27 })
  assert.equal(audio.currentTime, 27)
  assert.equal(typeof handlers.nexttrack, 'function')
  const latePause = handlers.pause
  ctrl.stopAndReset()
  const calls = audio.pauseCalls
  latePause()
  assert.equal(audio.pauseCalls, calls)
})

test('an interrupted audio start or resume leaves the same play session ready to retry', async t => {
  const { ctrl, audio, streamCalls } = makeHarness()
  t.after(() => ctrl.destroy())
  const play = audio.play
  audio.play = async () => { throw new DOMException('Interrupted', 'AbortError') }
  await ctrl.playTrack(TRACK_A, [TRACK_A, TRACK_B], { startSeconds: 18 })
  const session = ctrl.getState().playSession
  assert.equal(ctrl.getState().status, 'paused')
  await ctrl.togglePlayPause()
  assert.equal(ctrl.getState().status, 'paused')
  assert.match(ctrl.getState().error, /tap play/i)
  audio.play = play
  await ctrl.togglePlayPause()
  assert.equal(ctrl.getState().status, 'playing')
  assert.equal(ctrl.getState().playSession, session)
  assert.equal(ctrl.getState().currentTime, 18)
  assert.equal(streamCalls.length, 1)
})

test('controller refreshes expired signed URL once on stream error and restores seek time', async () => {
  const h = makeHarness()
  await h.ctrl.playTrack(TRACK_A, [TRACK_A])
  await h.ctrl.seekTo(42)
  assert.equal(h.ctrl.getState().currentTime, 42)
  assert.equal(h.streamCalls.length, 1)

  // Simulate B2 rejecting expired signed URL mid-playback.
  h.advanceTime(175_000)
  h.audio.emit('error')
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(h.streamCalls.length, 2)
  h.audio.emit('loadedmetadata')
  assert.equal(h.audio.currentTime, 42)
  assert.equal(h.ctrl.getState().status, 'playing')

  // A second consecutive error for the same attempt does NOT loop forever.
  h.audio.emit('error')
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(h.streamCalls.length, 2)
  assert.equal(h.ctrl.getState().status, 'error')
  h.ctrl.destroy()
})

test('a late audio event cannot skip a newly selected track or overwrite its position', async t => {
  const { ctrl, audio } = makeHarness()
  t.after(() => ctrl.destroy())
  const third = { ...TRACK_A, id: 'track-ccc' }
  const queue = [TRACK_A, TRACK_B, third]
  await ctrl.playTrack(TRACK_A, queue)
  const switching = ctrl.playTrack(TRACK_B, queue)
  audio.currentTime = 62
  audio.emit('timeupdate')
  audio.emit('ended')
  assert.equal(ctrl.getState().currentTime, 0)
  assert.equal(ctrl.getState().currentTrack.id, TRACK_B.id)
  await switching
  assert.equal(ctrl.getState().status, 'playing')
})

test('seeking a paused, expired recording waits for Play, including after room restoration', async t => {
  const { ctrl, audio, advanceTime, streamCalls } = makeHarness()
  t.after(() => ctrl.destroy())
  await ctrl.playTrack(TRACK_A)
  const session = ctrl.getState().playSession
  ctrl.pause()
  advanceTime(181_000)
  await ctrl.seekTo(36)
  assert.equal(ctrl.getState().status, 'paused')
  assert.equal(streamCalls.length, 1)
  audio.emit('timeupdate')
  assert.equal(ctrl.getState().currentTime, 36)
  ctrl.setRoom({ id: 'shared' })
  ctrl.setRoom(null)
  await ctrl.seekTo(51)
  assert.equal(ctrl.getState().currentTime, 51)
  assert.equal(audio.playCalls, 1)
  await ctrl.togglePlayPause()
  audio.emit('loadedmetadata')
  assert.equal(audio.currentTime, 51)
  assert.equal(ctrl.getState().playSession, session)
  assert.equal(streamCalls.length, 2)
})

test('a paused stream error waits for Play and preserves the selected position', async t => {
  const { ctrl, audio, streamCalls } = makeHarness()
  t.after(() => ctrl.destroy())
  await ctrl.playTrack(TRACK_A)
  ctrl.pause()
  audio.emit('error')
  await ctrl.seekTo(48)
  audio.emit('timeupdate')
  assert.equal(audio.playCalls, 1)
  assert.equal(ctrl.getState().status, 'paused')
  assert.equal(ctrl.getState().currentTime, 48)
  await ctrl.togglePlayPause()
  audio.emit('loadedmetadata')
  assert.equal(audio.currentTime, 48)
  assert.equal(streamCalls.length, 2)
})

test('removing the paused song leaves the next choice paused until Play', async t => {
  const { ctrl, audio, streamCalls } = makeHarness()
  t.after(() => ctrl.destroy())
  await ctrl.openTrack(TRACK_A, [TRACK_A, TRACK_B])
  ctrl.pause()
  ctrl.removeFromQueue(TRACK_A.id)
  assert.equal(ctrl.getState().currentTrack.id, TRACK_B.id)
  assert.equal(ctrl.getState().status, 'paused')
  assert.equal(ctrl.getState().sheetOpen, true)
  assert.equal(streamCalls.length, 1)
  await ctrl.togglePlayPause()
  assert.equal(audio.playCalls, 2)
  assert.equal(streamCalls.at(-1).trackId, TRACK_B.id)
  ctrl.removeFromQueue(TRACK_B.id)
  assert.equal(ctrl.getState().sheetOpen, false)
  assert.equal(audio.paused, true)
})

test('a partial or duplicated queue keeps the chosen track and advances exactly once', async t => {
  const { ctrl, audio } = makeHarness()
  t.after(() => ctrl.destroy())
  await ctrl.playTrack(TRACK_A, [null, TRACK_B, TRACK_B])
  assert.deepEqual(ctrl.getState().queue, [TRACK_A, TRACK_B])
  assert.equal(ctrl.getState().currentIndex, 0)
  audio.emit('ended')
  assert.equal(ctrl.getState().currentTrack.id, TRACK_B.id)
  assert.equal(ctrl.getState().currentIndex, 1)
})

test('controller handles queue next/prev/restart, offline/online, and logout cleanup', async () => {
  const h = makeHarness()
  await h.ctrl.playTrack(TRACK_A, [TRACK_A, TRACK_B])
  h.ctrl.playNext()
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(h.ctrl.getState().currentTrack.id, 'track-bbb')

  // Past 3s -> Previous restarts current track instead of jumping back.
  await h.ctrl.seekTo(12)
  h.ctrl.playPrevious()
  assert.equal(h.ctrl.getState().currentTrack.id, 'track-bbb')
  assert.equal(h.ctrl.getState().currentTime, 0)

  // At 0s -> Previous goes to Track A.
  h.ctrl.playPrevious()
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(h.ctrl.getState().currentTrack.id, 'track-aaa')

  // Offline pauses gracefully without offline playback.
  h.setOnline(false)
  assert.equal(h.ctrl.getState().offline, true)
  assert.equal(h.ctrl.getState().status, 'paused')
  assert.match(h.ctrl.getState().error, /offline/i)

  // Back online clears offline error.
  h.setOnline(true)
  assert.equal(h.ctrl.getState().offline, false)
  assert.equal(h.ctrl.getState().error, null)

  // Session expiry wipes active audio source, queue, and memory URL cache.
  h.expireSession()
  assert.equal(h.ctrl.getState().currentTrack, null)
  assert.equal(h.ctrl.getState().queue.length, 0)
  assert.equal(h.audio.src, '')
  h.ctrl.destroy()
})

test('service worker never caches audio streams and Vibe UI has no download controls', () => {
  const sw = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')
  assert.match(sw, /event\.request\.destination === 'audio'/)
  assert.match(sw, /mp3\|ogg\|opus\|m4a\|aac\|flac\|wav\|webm/)

  for (const file of ['VibePage.jsx', 'VibeMiniPlayer.jsx', 'VibeChatPlayer.jsx', 'VibePlayerSheet.jsx']) {
    const src = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8')
    assert.doesNotMatch(src, /\bdownload\s*=/i, `${file} must not expose download attribute`)
    assert.doesNotMatch(src, /Save offline|Download track|Download audio/i, `${file} must stay online-only`)
    assert.doesNotMatch(src, /localStorage|indexedDB|caches\.open/i, `${file} must not persist audio`)
  }
})

test('play identity survives pauses, URL refresh, seeking and room restoration, then changes on replay', async t => {
  const h = makeHarness()
  t.after(() => h.ctrl.destroy())
  const track = { id: 'demo_song_a', title: 'Example' }
  const identity = () => h.ctrl.getState().playSession
  await h.ctrl.playTrack(track, [track])
  const first = identity()
  assert.ok(first)
  h.ctrl.pause()
  h.advanceTime(181_000)
  await h.ctrl.togglePlayPause()
  assert.equal(identity(), first)
  await h.ctrl.seekTo(32)
  assert.equal(identity(), first)
  h.ctrl.setRoom({ id: 'test' })
  h.ctrl.setRoom(null)
  await h.ctrl.togglePlayPause()
  assert.equal(identity(), first)
  h.audio.emit('ended')
  await h.ctrl.togglePlayPause()
  const replay = identity()
  assert.notEqual(replay, first)
  await h.ctrl.playTrack(track)
  assert.notEqual(identity(), replay)
})

test('rapid skips share a fade and pause, queue edits, offline and logout cancel pending playback', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const h = makeHarness()
  const { ctrl, audio, streamCalls } = h
  t.after(() => ctrl.destroy())
  const tick = ms => {
    h.advanceTime(ms)
    t.mock.timers.tick(ms)
  }
  const third = { ...TRACK_B, id: 'track-ccc' }
  audio.volume = 0.7
  await ctrl.playTrack(TRACK_A, [TRACK_A, TRACK_B, third])
  tick(800)
  const first = ctrl.playNext()
  tick(60)
  const second = ctrl.playNext()
  tick(140)
  await Promise.all([first, second])
  assert.equal(ctrl.getState().currentTrack.id, third.id)
  assert.deepEqual(streamCalls.map(call => call.trackId), [TRACK_A.id, third.id])
  tick(800)

  const removed = ctrl.playPrevious()
  tick(80)
  ctrl.removeFromQueue(TRACK_B.id)
  await removed
  tick(600)
  assert.equal(audio.volume, 0.7)
  assert.equal(ctrl.getState().currentTrack.id, third.id)

  const interrupted = ctrl.playPrevious()
  tick(80)
  const partial = audio.volume
  await ctrl.togglePlayPause()
  tick(80)
  assert.ok(audio.volume < partial && audio.volume > 0)
  tick(160)
  await interrupted
  assert.equal(audio.paused, true)
  assert.equal(audio.volume, 0.7)
  assert.equal(ctrl.getState().currentTrack.id, third.id)

  for (const interrupt of [() => h.setOnline(false), h.expireSession]) {
    h.setOnline(true)
    await ctrl.togglePlayPause()
    tick(600)
    const pending = ctrl.playPrevious()
    tick(60)
    interrupt()
    assert.equal(audio.paused, true)
    tick(900)
    await pending
    assert.equal(audio.paused, true)
    assert.equal(audio.volume, 0.7)
  }
  assert.equal(ctrl.getState().currentTrack, null)
  assert.equal(audio.playCalls, 4)
})

test('removing the outgoing song during Next stays committed after an immediate pause', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const { ctrl, audio, advanceTime } = makeHarness()
  t.after(() => ctrl.destroy())
  audio.volume = 0.6
  await ctrl.playTrack(TRACK_A, [TRACK_A, TRACK_B])
  advanceTime(800)
  t.mock.timers.tick(800)
  const pending = ctrl.playNext()
  advanceTime(80)
  t.mock.timers.tick(80)
  ctrl.removeFromQueue(TRACK_A.id)
  ctrl.pause()
  await pending
  advanceTime(1000)
  t.mock.timers.tick(1000)
  assert.deepEqual(ctrl.getState().queue, [TRACK_B])
  assert.equal(ctrl.getState().currentTrack.id, TRACK_B.id)
  assert.equal(ctrl.getState().status, 'paused')
  assert.equal(audio.paused, true)
})

test('solo B2 audio fades in smoothly on play/next/prev, fades out on user pause, and recovers cleanly', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const listeners = new Map()
  const audio = {
    src: '',
    preload: 'none',
    volume: 0.8,
    muted: false,
    currentTime: 0,
    duration: 180,
    paused: true,
    pauseCalls: 0,
    setAttribute() {},
    removeAttribute() {},
    addEventListener(name, fn) {
      const list = listeners.get(name) || []
      list.push(fn)
      listeners.set(name, list)
    },
    emit(name) {
      for (const fn of listeners.get(name) || []) fn()
    },
    load() {},
    async play() {
      this.paused = false
      this.emit('playing')
    },
    pause() {
      this.pauseCalls += 1
      this.paused = true
    },
  }
  let clock = 1_000_000
  const ctrl = new VibePlayerController({
    createAudio: () => audio,
    now: () => clock,
    requestStream: async (trackId) => ({
      trackId,
      url: `https://example.invalid/${trackId}.mp3`,
      expiresAtMs: clock + 180_000,
      durationMs: 180_000,
    }),
  })
  t.after(() => ctrl.destroy())
  const tick = (ms) => {
    for (let i = 0; i < ms; i += 20) {
      clock += 20
      t.mock.timers.tick(20)
    }
  }

  // Play starts at 0 and smoothly ramps to 0.8 over ~750ms
  await ctrl.playTrack(TRACK_A, [TRACK_A, TRACK_B])
  assert.equal(audio.volume, 0)
  tick(360)
  assert.ok(audio.volume > 0 && audio.volume < 0.8)
  tick(440)
  assert.equal(audio.volume, 0.8)

  // Mid-song buffering recovery must NOT dip volume back to 0
  audio.emit('waiting')
  audio.emit('playing')
  assert.equal(audio.volume, 0.8)

  // User pause via togglePlayPause fades out smoothly then pauses & restores 0.8
  const pausesBefore = audio.pauseCalls
  await ctrl.togglePlayPause()
  assert.equal(ctrl.getState().status, 'paused')
  tick(100)
  assert.ok(audio.volume > 0 && audio.volume < 0.8 && !audio.paused)
  tick(140)
  assert.equal(audio.pauseCalls, pausesBefore + 1)
  assert.equal(audio.paused, true)
  assert.equal(audio.volume, 0.8)

  // Resume fades back in smoothly from 0 -> 0.8
  await ctrl.togglePlayPause()
  assert.equal(audio.volume, 0)
  tick(300)
  assert.ok(audio.volume > 0 && audio.volume < 0.8)
  tick(300)
  assert.equal(audio.volume, 0.8)

  // Rapid pause -> play mid fade-out resumes smoothly without pausing audio
  const pausesMid = audio.pauseCalls
  await ctrl.togglePlayPause()
  tick(100)
  const midVol = audio.volume
  assert.ok(midVol > 0 && midVol < 0.8)
  await ctrl.togglePlayPause()
  assert.equal(audio.pauseCalls, pausesMid)
  assert.equal(ctrl.getState().status, 'playing')
  assert.ok(audio.volume >= midVol)
  tick(600)
  assert.equal(audio.volume, 0.8)

  // Keep the outgoing song playing until it is quiet. Then start the new
  // song at zero and return to the listener's original volume.
  for (const [skip, next] of [['playNext', TRACK_B], ['playPrevious', TRACK_A]]) {
    const previous = audio.src
    const changed = ctrl[skip]()
    tick(80)
    assert.ok(audio.volume > 0 && audio.volume < 0.8 && !audio.paused)
    assert.equal(audio.src, previous)
    tick(140)
    await changed
    assert.equal(ctrl.getState().currentTrack.id, next.id)
    assert.equal(audio.volume, 0)
    tick(800)
    assert.equal(audio.volume, 0.8)
  }

  await ctrl.seekTo(12)
  const pausesBeforeRestart = audio.pauseCalls
  const restarting = ctrl.playPrevious()
  tick(80)
  assert.ok(audio.volume > 0 && audio.volume < 0.8)
  assert.equal(audio.currentTime, 12)
  tick(100)
  await restarting
  assert.equal(audio.currentTime, 0)
  assert.equal(audio.pauseCalls, pausesBeforeRestart)
  tick(600)
  assert.equal(audio.volume, 0.8)

  // Direct immediate pause() (e.g. privacy/offline) pauses synchronously & restores 0.8
  const pausesSync = audio.pauseCalls
  ctrl.pause()
  assert.equal(audio.pauseCalls, pausesSync + 1)
  assert.equal(audio.paused, true)
  assert.equal(audio.volume, 0.8)

  // Muting before fade-in completes and unmuting while playing never sticks at volume 0
  await ctrl.playTrack(TRACK_A, [TRACK_A, TRACK_B])
  ctrl.setStreamMuted(true)
  assert.equal(audio.muted, true)
  assert.equal(audio.volume, 0.8)
  ctrl.setStreamMuted(false)
  assert.equal(audio.muted, false)
  assert.equal(audio.volume, 0.8)

  // Muting mid fade-out completes pause cleanly and restores target volume
  const pausesMute = audio.pauseCalls
  await ctrl.togglePlayPause()
  tick(80)
  ctrl.setStreamMuted(true)
  assert.equal(audio.pauseCalls, pausesMute + 1)
  assert.equal(audio.volume, 0.8)
})
