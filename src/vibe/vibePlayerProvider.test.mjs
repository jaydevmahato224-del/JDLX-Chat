import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { VibePlayerController } from './vibePlayerController.js'
import { vibeProviders } from './vibeProviders.js'
import { normalizeVibeTrack } from './vibeHelpers.js'
import { installDomShims, loadVirtualJsxModule, renderComponent } from '../../tests/helpers/renderReact.mjs'

const YT_ID = 'dQw4w9WgXcQ'
const YT_ID_2 = 'aB3_-9xYz01'

const B2_TRACK = normalizeVibeTrack({
  id: 'b2-track-01',
  title: 'B2 Song',
  artist_name: 'Local Artist',
  duration_ms: 180_000,
})

const YT_TRACK = normalizeVibeTrack({
  id: 'yt-track-01',
  title: 'YT Song',
  artist_name: 'YT Artist',
  duration_ms: 210_000,
  playback_provider: 'youtube',
  youtube_video_id: YT_ID,
})

const YT_TRACK_2 = normalizeVibeTrack({
  id: 'yt-track-02',
  title: 'YT Song 2',
  artist_name: 'YT Artist',
  duration_ms: 120_000,
  playback_provider: 'youtube',
  youtube_video_id: YT_ID_2,
})

function createFakeAudio() {
  const listeners = new Map()
  return {
    src: '',
    preload: 'none',
    currentTime: 0,
    duration: 180,
    paused: true,
    playbackRate: 1,
    playCalls: 0,
    pauseCalls: 0,
    addEventListener(name, fn) {
      const list = listeners.get(name) || []
      list.push(fn)
      listeners.set(name, list)
    },
    emit(name) {
      for (const fn of listeners.get(name) || []) fn()
    },
    setAttribute() {},
    removeAttribute(k) { if (k === 'src') this.src = ''; if (k === 'title') this.title = '' },
    load() {},
    async play() { this.playCalls += 1; this.paused = false },
    pause() { this.pauseCalls += 1; this.paused = true },
  }
}

function createFakeAdapter() {
  const listeners = new Map()
  let ready = false
  let destroyed = false
  let currentTime = 0
  let duration = 210
  let muted = false
  const calls = []
  return {
    calls,
    get destroyed() { return destroyed },
    get muted() { return muted },
    on(name, fn) {
      const list = listeners.get(name) || []
      list.push(fn)
      listeners.set(name, list)
      return () => {}
    },
    emit(name, payload) {
      for (const fn of listeners.get(name) || []) fn(payload)
    },
    async load(videoId, opts) {
      calls.push(['load', videoId, opts])
      currentTime = opts?.startSeconds || 0
      ready = true
      this.emit('ready', { videoId })
    },
    play() { calls.push(['play']) },
    pause() { calls.push(['pause']) },
    seekTo(sec, allow) { calls.push(['seekTo', sec, allow]); currentTime = sec },
    getCurrentTime() { return currentTime },
    getDuration() { return duration },
    setTime(v) { currentTime = v },
    setDuration(v) { duration = v },
    setMuted(v) { muted = Boolean(v); calls.push(['setMuted', muted]) },
    setVolume(v) { calls.push(['setVolume', v]) },
    setPlaybackQuality(q) { calls.push(['setPlaybackQuality', q]) },
    getPlaybackQuality() { return 'hd720' },
    getAvailableQualityLevels() { return ['hd1080', 'hd720', 'large', 'medium', 'small', 'tiny'] },
    isReady() { return ready && !destroyed },
    isDestroyed() { return destroyed },
    destroy() { destroyed = true; ready = false; calls.push(['destroy']) },
  }
}

function makeHarness() {
  let audioCreated = 0
  let adaptersCreated = 0
  let online = true
  const audio = createFakeAudio()
  const adapters = []
  const streamCalls = []
  const winListeners = new Map()

  const ctrl = new VibePlayerController({
    createAudio: () => { audioCreated += 1; return audio },
    createYouTubeAdapter: ({ container, playerVars }) => {
      adaptersCreated += 1
      const adapter = createFakeAdapter()
      adapter.playerVars = playerVars
      adapter.container = container
      adapters.push(adapter)
      return adapter
    },
    getOnline: () => online,
    addWindowListener: (evt, fn) => {
      const list = winListeners.get(evt) || []
      list.push(fn)
      winListeners.set(evt, list)
    },
    removeWindowListener: (evt, fn) => {
      winListeners.set(evt, (winListeners.get(evt) || []).filter((f) => f !== fn))
    },
    requestStream: async (trackId, opts) => {
      streamCalls.push({ trackId, opts })
      if (trackId.startsWith('yt-')) {
        return {
          trackId,
          provider: 'youtube',
          youtubeVideoId: trackId === 'yt-track-01' ? YT_ID : YT_ID_2,
          durationMs: trackId === 'yt-track-01' ? 210_000 : 120_000,
        }
      }
      return {
        trackId,
        url: `https://s3.eu-central-003.backblazeb2.com/jdlx-vibe-audio/tracks/${trackId}.mp3`,
        expiresAtMs: Date.now() + 180_000,
        mimeType: 'audio/mpeg',
        durationMs: 180_000,
      }
    },
  })

  return {
    ctrl,
    audio,
    adapters,
    streamCalls,
    getAudioCreated: () => audioCreated,
    getAdaptersCreated: () => adaptersCreated,
    setOnline: (v) => {
      online = v
      for (const fn of winListeners.get(v ? 'online' : 'offline') || []) fn()
    },
    expireSession: () => {
      for (const fn of winListeners.get('jdlx:chat-session-expired') || []) fn()
    },
  }
}

test('iOS PWA can select native fullscreen playback at the saved position without a second stream request', async t => {
  t.mock.getter(globalThis, 'navigator', () => ({ userAgent: 'iPhone', standalone: true }))
  const { ctrl, adapters, streamCalls } = makeHarness()
  t.after(() => ctrl.destroy())
  ctrl.setYouTubeContainer({})
  await ctrl.playTrack(YT_TRACK, [YT_TRACK, YT_TRACK_2])
  adapters[0].setTime(61)
  adapters[0].emit('playing')
  const before = ctrl.getState()
  assert.equal(ctrl.setIOSFullscreenPlayback(true), true)
  assert.equal(ctrl.setIOSFullscreenPlayback(true), false)
  assert.equal(adapters[0].destroyed, true)
  assert.equal(adapters[1].playerVars.playsinline, 0)
  assert.deepEqual(adapters[1].calls.at(-1), ['load', YT_ID, { startSeconds: 61, autoplay: true }])
  assert.equal(ctrl.getState().playSession, before.playSession)
  assert.equal(ctrl.getState().queue, before.queue)
  assert.equal(streamCalls.length, 1)
  adapters[1].emit('playing')
  await ctrl.playTrack(YT_TRACK_2, before.queue)
  assert.equal(adapters.length, 2)
  assert.equal(ctrl.isIOSFullscreenPlayback(), true)
  adapters[1].emit('playing')
  ctrl.pause()
  assert.equal(ctrl.setIOSFullscreenPlayback(false), true)
  assert.equal(adapters[2].playerVars.playsinline, 1)
  assert.equal(adapters[2].calls.at(-1)[2].autoplay, false)
  ctrl.setRoom({ id: 'shared' })
  assert.equal(ctrl.setIOSFullscreenPlayback(true), false)
})

test('native Android player does not reload when iOS presentation is requested', async t => {
  t.mock.getter(globalThis, 'navigator', () => ({ userAgent: 'Android' }))
  const { ctrl, adapters } = makeHarness()
  t.after(() => ctrl.destroy())
  ctrl.setYouTubeContainer({})
  await ctrl.playTrack(YT_TRACK)
  adapters[0].emit('playing')
  assert.equal(ctrl.setIOSFullscreenPlayback(true), false)
  assert.equal(adapters.length, 1)
  assert.equal(adapters[0].destroyed, false)
})

test('desktop PiP keeps one authorized iframe, position, play identity, mute and queue across transfers', async t => {
  const { ctrl, adapters, streamCalls } = makeHarness()
  t.after(() => ctrl.destroy())
  const home = {}, pip = {}
  ctrl.setYouTubeContainer(home)
  await ctrl.playTrack(YT_TRACK, [YT_TRACK, YT_TRACK_2])
  adapters[0].emit('playing')
  adapters[0].setTime(42)
  ctrl.setStreamMuted(true)
  ctrl.setVideoQuality('medium')
  const before = ctrl.getState()
  assert.equal(ctrl.transferYouTubeContainer(home, pip), true)
  assert.equal(adapters[0].destroyed, true)
  assert.equal(adapters[1].container, pip)
  assert.equal(adapters[1].muted, true)
  assert.deepEqual(adapters[1].calls.at(-1), ['load', YT_ID, { startSeconds: 42, autoplay: true }])
  adapters[0].emit('ended')
  adapters[1].emit('playing')
  adapters[1].setTime(63)
  ctrl.pause()
  assert.equal(ctrl.transferYouTubeContainer(pip, home, { returning: true }), true)
  assert.equal(ctrl.transferYouTubeContainer(pip, home), false)
  assert.equal(adapters[1].destroyed, true)
  assert.deepEqual(adapters[2].calls.at(-1), ['load', YT_ID, { startSeconds: 63, autoplay: false }])
  assert.equal(ctrl.getState().status, 'paused')
  assert.equal(ctrl.getState().queue, before.queue)
  assert.equal(ctrl.getState().playSession, before.playSession)
  assert.equal(ctrl.getState().effectiveQuality, 'medium')
  assert.equal(streamCalls.length, 1)
})

test('Auto does not pin the last observation on PiP transfer and a manual target survives new reports', async t => {
  const { ctrl, adapters } = makeHarness()
  t.after(() => ctrl.destroy())
  const home = {}, pip = {}
  ctrl.setYouTubeContainer(home)
  await ctrl.playTrack(YT_TRACK, [YT_TRACK, YT_TRACK_2])
  adapters[0].emit('playing')
  adapters[0].emit('qualitychange', { videoId: YT_ID, quality: 'hd720' })
  assert.equal(ctrl.getState().reportedQuality, 'hd720')
  assert.equal(ctrl.transferYouTubeContainer(home, pip), true)
  assert.equal(ctrl.getState().effectiveQuality, 'auto')
  assert.equal(ctrl.getState().reportedQuality, null)
  adapters[0].emit('qualitychange', { quality: 'hd1080' })
  assert.equal(ctrl.getState().reportedQuality, null)
  adapters[1].emit('playing')
  ctrl.setVideoQuality('tiny')
  adapters[1].emit('qualitychange', { videoId: YT_ID, quality: 'hd720' })
  assert.equal(ctrl.getState().reportedQuality, 'hd720')
  assert.equal(ctrl.getState().videoQuality, 'tiny')
  adapters[1].emit('qualitychange', { rawQuality: 'unknown', quality: 'hd720' })
  assert.equal(ctrl.getState().reportedQuality, null)
  await ctrl.playTrack(YT_TRACK_2)
  adapters[1].emit('qualitychange', { videoId: YT_ID, quality: 'hd1080' })
  assert.equal(ctrl.getState().reportedQuality, null)
  assert.equal(ctrl.getState().effectiveQuality, 'tiny')
})

test('blocked startup during buffering retries muted once and then offers a manual start', async t => {
  const { ctrl, adapters } = makeHarness()
  t.after(() => ctrl.destroy())
  ctrl.setYouTubeContainer({})
  await ctrl.playTrack(YT_TRACK)
  const adapter = adapters[0]
  adapter.emit('buffering')
  adapter.emit('autoplayblocked')
  assert.equal(ctrl.getState().status, 'loading')
  assert.equal(adapter.muted, true)
  adapter.emit('autoplayblocked')
  assert.equal(ctrl.getState().status, 'paused')
  assert.match(ctrl.getState().error, /tap play/i)
  assert.equal(adapter.calls.filter(([name]) => name === 'play').length, 1)
})

test('closing PiP during next track authorization mounts only the new video in the main tab', async t => {
  const { ctrl, adapters } = makeHarness()
  t.after(() => ctrl.destroy())
  const home = {}, pip = {}
  ctrl.setYouTubeContainer(pip)
  await ctrl.playTrack(YT_TRACK)
  adapters[0].emit('playing')
  const next = ctrl.playTrack(YT_TRACK_2)
  ctrl.transferYouTubeContainer(pip, home, { returning: true })
  await next
  assert.equal(adapters[1].container, home)
  assert.equal(adapters[1].calls.at(-1)[1], YT_ID_2)
})

test('a paused iframe keeps its video surface but a restored queue needs the regular mini player', async t => {
  const h = makeHarness()
  t.after(() => h.ctrl.destroy())
  h.ctrl.setYouTubeContainer({ id: 'yt-host' })
  const starting = h.ctrl.playTrack(YT_TRACK)
  assert.equal(h.ctrl.usesVideoSurface(), true)
  await starting
  h.ctrl.pause()
  assert.equal(h.ctrl.usesVideoSurface(), true)
  h.ctrl.setRoom({ id: 'shared' })
  h.ctrl.setRoom(null)
  assert.equal(h.ctrl.getState().currentTrack.id, YT_TRACK.id)
  assert.equal(h.ctrl.getState().status, 'paused')
  assert.equal(h.ctrl.usesVideoSurface(), false)
  assert.equal(h.streamCalls.length, 1)
  await h.ctrl.togglePlayPause()
  assert.equal(h.ctrl.usesVideoSurface(), true)
  assert.equal(h.streamCalls.length, 2)
})

test('pausing a slow YouTube switch cannot resume or advance the previous video', async t => {
  const h = makeHarness()
  t.after(() => h.ctrl.destroy())
  h.ctrl.setYouTubeContainer({ id: 'yt-host' })
  const queue = [YT_TRACK, YT_TRACK_2, B2_TRACK]
  await h.ctrl.playTrack(YT_TRACK, queue)
  const adapter = h.adapters[0]
  adapter.emit('playing')
  adapter.setTime(89)
  const switching = h.ctrl.playTrack(YT_TRACK_2, queue)
  assert.equal(adapter.calls.at(-1)[0], 'pause')
  adapter.emit('paused', { videoId: YT_ID })
  adapter.emit('ended', { videoId: YT_ID })
  assert.equal(h.ctrl.getState().currentTrack, YT_TRACK_2)
  assert.equal(h.ctrl.getState().currentTime, 0)
  h.ctrl.pause()
  await switching
  await h.ctrl.seekTo(14)
  assert.equal(h.ctrl.getState().status, 'paused')
  await h.ctrl.togglePlayPause()
  assert.equal(h.getAdaptersCreated(), 1)
  assert.deepEqual(adapter.calls.at(-1), ['load', YT_ID_2, { startSeconds: 14, autoplay: true }])
  adapter.emit('playing', { videoId: YT_ID_2 })
  adapter.emit('ended', { videoId: YT_ID })
  assert.equal(h.ctrl.getState().currentTrack, YT_TRACK_2)
  assert.equal(h.ctrl.getState().status, 'playing')
})

test('seeking after the last video ends waits for Play before resuming at the requested position', async t => {
  const h = makeHarness()
  t.after(() => h.ctrl.destroy())
  h.ctrl.setYouTubeContainer({ id: 'yt-host' })
  await h.ctrl.playTrack(YT_TRACK)
  const adapter = h.adapters[0]
  adapter.emit('playing')
  adapter.getState = () => 'ended'
  adapter.emit('ended')
  const count = adapter.calls.length
  await h.ctrl.seekTo(32)
  assert.equal(adapter.calls.length, count)
  assert.equal(h.ctrl.getState().currentTime, 32)
  assert.equal(h.ctrl.getState().status, 'paused')
  await h.ctrl.togglePlayPause()
  assert.deepEqual(adapter.calls.at(-1), ['load', YT_ID, { startSeconds: 32, autoplay: true }])
})

test('provider switching prevents simultaneous audio, avoids duplicate iframes, and preserves B2', async () => {
  const h = makeHarness()
  const container = { id: 'yt-host' }
  h.ctrl.setYouTubeContainer(container)

  // Start with a YouTube track: should NOT create HTMLAudioElement at all.
  await h.ctrl.playTrack(YT_TRACK, [YT_TRACK, YT_TRACK_2, B2_TRACK])
  assert.equal(h.getAudioCreated(), 0)
  assert.equal(h.getAdaptersCreated(), 1)
  assert.deepEqual(h.streamCalls[0].opts.providers, ['youtube'])

  const adapter = h.adapters[0]
  adapter.emit('playing')
  assert.equal(h.ctrl.getState().status, 'playing')

  // Delayed stray B2 audio event cannot corrupt YouTube state (if audio existed).
  // Switching YT -> YT reuses the single YouTube adapter instance.
  await h.ctrl.playTrack(YT_TRACK_2, [YT_TRACK, YT_TRACK_2, B2_TRACK])
  assert.equal(h.getAdaptersCreated(), 1)
  assert.equal(h.ctrl.getState().currentTrack.id, YT_TRACK_2.id)
  assert.equal(adapter.calls.at(-1)[1], YT_ID_2)

  // Seek, pause, resume, and setRate no-op for YouTube.
  await h.ctrl.seekTo(25)
  assert.deepEqual(adapter.calls.at(-1), ['seekTo', 25, true])
  h.ctrl.setRate(1.035) // Must not throw or affect B2.
  h.ctrl.pause()
  assert.equal(h.ctrl.getState().status, 'paused')
  await h.ctrl.togglePlayPause()
  assert.equal(adapter.calls.at(-1)[0], 'play')

  // Switch YT -> B2: destroys YouTube adapter so no hidden iframe stays playing.
  await h.ctrl.playTrack(B2_TRACK, [YT_TRACK, YT_TRACK_2, B2_TRACK])
  assert.equal(adapter.destroyed, true)
  assert.equal(h.getAudioCreated(), 1)
  assert.equal(h.audio.paused, false)
  assert.equal(h.ctrl.getState().status, 'playing')
  assert.equal(h.streamCalls.at(-1).opts.providers, undefined)

  // Switch B2 -> YT: pauses B2 immediately before starting YouTube.
  await h.ctrl.playTrack(YT_TRACK, [YT_TRACK, YT_TRACK_2, B2_TRACK])
  assert.equal(h.audio.paused, true)
  assert.equal(h.getAdaptersCreated(), 2)

  // Stray delayed B2 error/timeupdate/pause while YouTube is active must be ignored.
  h.adapters[1].emit('playing')
  h.audio.emit('error')
  h.audio.emit('pause')
  assert.equal(h.ctrl.getState().status, 'playing')
  assert.equal(h.ctrl.getState().error, null)

  // Session expiry destroys YouTube adapter and resets state cleanly.
  h.expireSession()
  assert.equal(h.adapters[1].destroyed, true)
  assert.equal(h.ctrl.getState().currentTrack, null)
  assert.equal(h.audio.src, '')
  h.ctrl.destroy()
})

test('YouTube autoplay blocked (cued), unavailable error, offline pause, and mixed-queue ended', async () => {
  const h = makeHarness()
  h.ctrl.setYouTubeContainer({ id: 'yt-host' })

  await h.ctrl.playTrack(YT_TRACK, [YT_TRACK, B2_TRACK])
  const adapter = h.adapters[0]

  // First cued event retries once with muted autoplay so the user isn't stuck
  // clicking the center YouTube play button.
  adapter.emit('cued')
  assert.equal(h.ctrl.getState().mutedByAutoplay, true)
  assert.equal(h.ctrl.getState().status, 'loading')
  assert.equal(adapter.muted, true)

  // Calling unmuteAutoplay restores sound cleanly once playback starts.
  adapter.emit('playing')
  assert.equal(h.ctrl.getState().mutedByAutoplay, true)
  h.ctrl.unmuteAutoplay()
  assert.equal(h.ctrl.getState().mutedByAutoplay, false)
  assert.equal(adapter.muted, false)

  // If even the muted retry is blocked (second cued while loading), show tap-to-play.
  h.ctrl.pause()
  await h.ctrl.playTrack(YT_TRACK, [YT_TRACK, B2_TRACK])
  adapter.emit('cued')
  assert.equal(adapter.muted, true)
  adapter.emit('cued')
  assert.equal(h.ctrl.getState().status, 'paused')
  assert.match(h.ctrl.getState().error, /tap play/i)

  // Unavailable video error does NOT trigger B2 URL refresh loop.
  const callsBeforeErr = h.streamCalls.length
  adapter.emit('error', { code: 150, message: 'Embedding is disabled for this YouTube video.' })
  assert.equal(h.ctrl.getState().status, 'error')
  assert.match(h.ctrl.getState().error, /embedding is disabled/i)
  assert.equal(h.streamCalls.length, callsBeforeErr)

  // Offline pauses YouTube cleanly.
  adapter.emit('playing')
  h.setOnline(false)
  assert.equal(h.ctrl.getState().offline, true)
  assert.equal(adapter.calls.at(-1)[0], 'pause')
  h.setOnline(true)

  // Ending YouTube track advances seamlessly to the queued B2 track.
  adapter.emit('ended')
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(adapter.destroyed, true)
  assert.equal(h.ctrl.getState().currentTrack.id, B2_TRACK.id)
  assert.equal(h.audio.paused, false)
  h.ctrl.destroy()
})

test('YouTube quality control supports manual selection, slow-network auto-downgrade, and external pause forwarding', async () => {
  const adapters = []
  let fakeConn = { effectiveType: '3g', downlink: 1.1, saveData: false }
  const pauseEvents = []
  const playEvents = []
  const ctrl = new VibePlayerController({
    createAudio: createFakeAudio,
    getNetworkConnection: () => fakeConn,
    createYouTubeAdapter: () => {
      const adapter = createFakeAdapter()
      adapters.push(adapter)
      return adapter
    },
    requestStream: async () => ({
      trackId: YT_TRACK.id,
      provider: 'youtube',
      youtubeVideoId: YT_ID,
      durationMs: 210_000,
    }),
  })
  ctrl.setRoom({
    id: 'r'.repeat(32),
    together: true,
    onExternalPause: () => pauseEvents.push('pause'),
    onExternalPlay: () => playEvents.push('play'),
  })
  ctrl.setYouTubeContainer({ id: 'yt-q' })

  await ctrl.playTrack({ ...YT_TRACK, social: { use: 'listen', subject: 'r'.repeat(32) } })
  const adapter = adapters[0]
  // 3g starts capped smoothly at medium (360p).
  assert.equal(ctrl.getState().effectiveQuality, 'medium')
  assert.equal(ctrl.getState().autoDowngraded, true)

  // Repeated buffering steps quality down one rung automatically.
  adapter.emit('playing', { external: false })
  adapter.emit('buffering')
  adapter.emit('buffering')
  assert.equal(ctrl.getState().effectiveQuality, 'small')
  assert.equal(adapter.calls.at(-1)[0], 'setPlaybackQuality')
  assert.equal(adapter.calls.at(-1)[1], 'small')

  // Manual selection overrides auto-downgrade cleanly.
  ctrl.setVideoQuality('hd720')
  assert.equal(ctrl.getState().videoQuality, 'hd720')
  assert.equal(ctrl.getState().effectiveQuality, 'hd720')
  assert.equal(ctrl.getState().autoDowngraded, false)

  // Switching back to auto on 2g caps to small (240p).
  fakeConn = { effectiveType: '2g', downlink: 0.2, saveData: true }
  ctrl.setVideoQuality('auto')
  assert.equal(ctrl.getState().effectiveQuality, 'small')
  assert.equal(ctrl.getState().autoDowngraded, true)

  // Only external iframe pause/play notifies room callbacks.
  adapter.emit('paused', { external: false })
  assert.deepEqual(pauseEvents, [])
  adapter.emit('playing', { external: true })
  assert.deepEqual(playEvents, ['play'])
  adapter.emit('paused', { external: true })
  assert.deepEqual(pauseEvents, ['pause'])
  ctrl.destroy()
})

test('playTrack waits for persistent container mount and errors cleanly if never mounted', async () => {
  const h = makeHarness()
  const promise = h.ctrl.playTrack(YT_TRACK, [YT_TRACK])
  await new Promise((r) => setTimeout(r, 15))
  h.ctrl.setYouTubeContainer({ id: 'late-host' })
  await promise
  assert.equal(h.getAdaptersCreated(), 1)
  assert.equal(h.ctrl.getState().currentTrack.id, YT_TRACK.id)
  h.ctrl.destroy()
})

test('requestVibeStreamUrl handles YouTube descriptor without stream_url and preserves B2', async t => {
  installDomShims(t)
  const mod = await loadVirtualJsxModule(`
    export { requestVibeStreamUrl } from './src/vibe/vibeApi.js'
    export { supabase } from './src/utils/supabaseClient.js'
  `, 'yt-api-test')
  t.after(() => mod.supabase?.auth?.stopAutoRefresh?.())
  const calls = []
  t.mock.method(globalThis, 'fetch', async (_url, opts) => {
    calls.push(opts?.body ? JSON.parse(opts.body) : null)
    if (calls.length === 1) {
      return Response.json({
        success: true,
        data: { playback_provider: 'youtube', youtube_video_id: YT_ID, duration_ms: 210_000 },
      })
    }
    if (calls.length === 2) {
      return Response.json({
        success: true,
        data: { playback_provider: 'youtube', youtube_video_id: 'bad!' },
      })
    }
    return Response.json({
      success: true,
      data: {
        stream_url: 'https://s3.eu-central-003.backblazeb2.com/jdlx-vibe-audio/tracks/a.mp3',
        expires_in_seconds: 180,
        mime_type: 'audio/mpeg',
        duration_ms: 180_000,
      },
    })
  })

  const yt = await mod.requestVibeStreamUrl('yt-1', { providers: ['youtube'] })
  assert.deepEqual(yt, { trackId: 'yt-1', provider: 'youtube', youtubeVideoId: YT_ID, durationMs: 210_000 })
  assert.deepEqual(calls[0], { providers: ['youtube'] })

  await assert.rejects(() => mod.requestVibeStreamUrl('yt-bad', { providers: ['youtube'] }), /invalid YouTube/i)

  const b2 = await mod.requestVibeStreamUrl('b2-1')
  assert.equal(calls[2], null)
  assert.equal(b2.url, 'https://s3.eu-central-003.backblazeb2.com/jdlx-vibe-audio/tracks/a.mp3')
})

test('main SPA CSP adds minimal YouTube origins and keeps /sponsored isolated', () => {
  const vercel = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'))
  const spaCsp = vercel.headers.find((h) => h.source === '/(.*)').headers.find((h) => h.key === 'Content-Security-Policy').value
  assert.match(spaCsp, /script-src 'self' 'sha256-[^']+' https:\/\/www\.youtube\.com https:\/\/s\.ytimg\.com;/)
  assert.match(spaCsp, /frame-src 'self' https:\/\/www\.youtube-nocookie\.com https:\/\/www\.youtube\.com;/)
  assert.doesNotMatch(spaCsp, /script-src[^;]*\*/)
  assert.doesNotMatch(spaCsp, /frame-src[^;]*\*/)
  assert.doesNotMatch(spaCsp, /script-src[^;]*'unsafe-inline'/)

  const cf = readFileSync(new URL('../../public/_headers', import.meta.url), 'utf8')
  const cfSpaLine = cf.split('\n').find((line) => line.trim().startsWith('Content-Security-Policy:'))
  assert.match(cfSpaLine, /script-src 'self' 'sha256-[^']+' https:\/\/www\.youtube\.com https:\/\/s\.ytimg\.com;/)
  assert.match(cfSpaLine, /frame-src 'self' https:\/\/www\.youtube-nocookie\.com https:\/\/www\.youtube\.com;/)
})

test('VibeYouTubeHost stays null for B2/suspended and keeps >=200x200 visible viewport for YouTube', async t => {
  installDomShims(t)
  const mod = await loadVirtualJsxModule(`
    export { default as Host, VibeHeaderStatus } from './src/vibe/VibeYouTubeHost.jsx'
    export { default as Sheet } from './src/vibe/VibePlayerSheet.jsx'
    export { useSocial, resetSocial } from './src/vibe/socialStore.js'
    export { vibePlayer } from './src/vibe/useVibePlayerStore.js'
    export { supabase } from './src/utils/supabaseClient.js'
  `, 'yt-host-test')
  t.after(() => {
    mod.resetSocial()
    mod.vibePlayer.destroy()
    mod.supabase?.auth?.stopAutoRefresh?.()
  })

  assert.equal(renderComponent(mod.Host, {}), '')
  assert.equal(renderComponent(mod.VibeHeaderStatus, {}), '')

  mod.vibePlayer._emit({ currentTrack: B2_TRACK, status: 'playing', sheetOpen: true })
  assert.equal(renderComponent(mod.Host, {}), '')
  assert.equal(renderComponent(mod.VibeHeaderStatus, {}), '')
  const b2SheetHtml = renderComponent(mod.Sheet, { isLight: false })
  assert.match(b2SheetHtml, /class="jdlx-vibe-sheet-backdrop"/)
  assert.doesNotMatch(b2SheetHtml, /data-provider="youtube"/)

  mod.vibePlayer._emit({
    currentTrack: YT_TRACK,
    status: 'paused',
    error: 'Tap play in the player to start watching.',
    sheetOpen: false,
  })
  const dockHtml = renderComponent(mod.Host, { isLight: false, suspended: false })
  assert.match(dockHtml, /class="jdlx-yt-host"/)
  assert.match(dockHtml, /data-mode="dock"/)
  assert.match(dockHtml, /data-size="compact"/)
  assert.match(dockHtml, /data-keyboard="false"/)
  assert.match(dockHtml, /aria-label="Enlarge YouTube player"/)
  assert.match(dockHtml, /YT Song/)
  assert.match(dockHtml, /Tap play in the player/)
  assert.match(dockHtml, />Play</)
  assert.equal(renderComponent(mod.Host, { suspended: true }), '')

  mod.vibePlayer._emit({ videoQuality: 'tiny', reportedQuality: 'hd720' })
  const qualityHtml = renderComponent(mod.Host, {})
  assert.doesNotMatch(qualityHtml, /jdlx-yt-quality-btn|Video quality/)
  mod.vibePlayer._emit({ reportedQuality: null })
  assert.doesNotMatch(renderComponent(mod.Host, {}), /jdlx-yt-quality-btn|Video quality/)

  // Keyboard-open dock mode marks attribute so CSS repositions above composer.
  const kbHtml = renderComponent(mod.Host, { isLight: true, suspended: false, keyboardOpen: true })
  assert.match(kbHtml, /data-theme="light"/)
  assert.match(kbHtml, /data-keyboard="true"/)
  assert.match(kbHtml, /data-mode="dock"/)

  // The list must wait until the fade completes to detach the iframe.
  t.mock.method(mod.vibePlayer, 'hasYouTubePlayer', () => true)
  mod.vibePlayer._fadingOutToPause = true
  mod.vibePlayer._emit({ status: 'paused', error: null })
  assert.match(renderComponent(mod.Host, { surface: 'list' }), /class="jdlx-yt-host"/)
  mod.vibePlayer._fadingOutToPause = false
  mod.vibePlayer._emit({ status: 'paused' })
  assert.equal(renderComponent(mod.Host, { surface: 'list' }), '')

  // Buffering & error/retry states render inline status prompts without hiding player.
  mod.vibePlayer._emit({ status: 'buffering', error: null })
  assert.match(renderComponent(mod.Host, {}), /Loading YouTube video…/)
  assert.match(renderComponent(mod.VibeHeaderStatus, {}), /jdlx-yt-header-pill[^>]*data-status="buffering"/)
  assert.match(renderComponent(mod.VibeHeaderStatus, {}), /Buffering/)

  mod.vibePlayer._emit({ status: 'error', error: 'Video unavailable.' })
  const errHtml = renderComponent(mod.Host, {})
  assert.match(errHtml, /Video unavailable\./)
  assert.match(errHtml, />Retry</)
  assert.match(renderComponent(mod.VibeHeaderStatus, {}), /Error/)

  mod.vibePlayer._emit({ status: 'playing', error: null })
  const playingPill = renderComponent(mod.VibeHeaderStatus, { isLight: true })
  assert.match(playingPill, /data-theme="light"/)
  assert.match(playingPill, /data-status="playing"/)
  assert.match(playingPill, /YT/)
  assert.match(playingPill, /Playing/)

  // Sheet mode aligns host & VibePlayerSheet backdrop.
  mod.vibePlayer._emit({ sheetOpen: true })
  const ytSheetHost = renderComponent(mod.Host, {})
  assert.match(ytSheetHost, /data-mode="sheet"/)
  assert.doesNotMatch(ytSheetHost, /Enlarge YouTube player/)
  assert.doesNotMatch(ytSheetHost, /class="jdlx-yt-bar"|jdlx-yt-resize-footer/)
  assert.match(ytSheetHost, /class="jdlx-yt-frame-wrap"><div class="jdlx-yt-mount"/)
  const videoSheet = renderComponent(mod.Sheet, { isLight: false })
  assert.match(videoSheet, /data-provider="youtube"/)
  assert.match(videoSheet, /class="vd-player-video-tools"/)
  assert.match(videoSheet, /aria-label="Minimize player"/)

  // Room mode only engages for a YouTube Vibe Together room (not a B2 room).
  mod.useSocial.setState({
    panel: { view: 'room' },
    room: { id: 'r'.repeat(32), mode: 'together', room_id: 7, track: B2_TRACK },
  })
  assert.match(renderComponent(mod.Host, {}), /data-mode="sheet"/)

  mod.useSocial.setState({
    panel: { view: 'room' },
    room: { id: 'r'.repeat(32), mode: 'together', room_id: 7, track: YT_TRACK },
  })
  assert.match(renderComponent(mod.Host, {}), /data-mode="room"/)
  for (const pickerView of ['change', 'enqueue']) {
    mod.useSocial.setState({ panel: { view: pickerView } })
    assert.match(renderComponent(mod.Host, {}), /data-mode="room"/)
  }
  mod.useSocial.setState({
    panel: { view: 'change' },
    room: { id: 'r'.repeat(32), mode: 'together', room_id: 7, track: B2_TRACK },
  })
  assert.match(renderComponent(mod.Host, {}), /data-mode="sheet"/)

  const css = readFileSync(new URL('./youtubeHost.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.match(css, /min-width:\s*200px/)
  assert.match(css, /min-height:\s*200px/)
  assert.doesNotMatch(css, /opacity:\s*0\b/)
  // Short landscape screens hide the gesture hint to leave room for the video.
  // Check each selector so a grouped rule cannot also hide the player.
  for (const [, selectors, rules] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/display\s*:\s*none\b/i.test(rules)) {
      for (const selector of selectors.split(',')) {
        assert.match(selector.trim(), /\.jdlx-yt-fs-hint$/)
      }
    }
  }
  assert.match(css, /--yt-glow:/)
  assert.match(css, /box-sizing:\s*border-box/)
  assert.match(css, /padding-top:\s*calc\(env\(safe-area-inset-top, 0px\) \+ var\(--jdlx-yt-host-height,/)
  assert.doesNotMatch(css, /max\(\d+px,\s*var\(--jdlx-yt-host-height/)
  assert.match(css, /data-keyboard='true'/)
  assert.match(css, /data-provider='youtube'/)
  assert.match(css, /data-yt-room='true'/)
  assert.match(css, /@media\s*\(max-width:\s*390px\)/)
  assert.match(css, /@media\s*\(max-height:\s*520px\)\s*and\s*\(orientation:\s*landscape\)/)
  assert.match(css, /@media\s*\(max-height:\s*520px\)\s*and\s*\(max-width:\s*640px\)\s*and\s*\(orientation:\s*landscape\)/)
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/)
})

test('social YouTube resume re-authorizes, skips unnecessary calls, and honours cued gesture retry', async () => {
  const h = makeHarness()
  const authCalls = []
  let authError = null
  h.ctrl._setRequestStream(h.ctrl._requestStream, async (trackId, social, signal, providers) => {
    authCalls.push({ trackId, social, signal, providers })
    if (authError) throw authError
    return YT_TRACK
  })
  h.ctrl.setYouTubeContainer({ id: 'yt-social-auth' })

  // Non-social YouTube resume does not call _authorize.
  await h.ctrl.playTrack(YT_TRACK, [YT_TRACK])
  h.adapters[0].emit('playing')
  h.ctrl.pause()
  await h.ctrl.togglePlayPause()
  assert.equal(authCalls.length, 0)

  // Social YouTube track: cued autoplay retry within window skips _authorize to keep user gesture.
  const socialYt = { ...YT_TRACK, id: 'yt-track-social', social: { use: 'share' } }
  const origReq = h.ctrl._requestStream
  h.ctrl._setRequestStream(async (trackId, opts) => ({
    trackId,
    provider: 'youtube',
    youtubeVideoId: YT_ID,
    durationMs: 210_000,
    seenSocial: opts?.social,
  }), h.ctrl._authorize)
  await h.ctrl.playTrack(socialYt, [socialYt])
  h.adapters[0].emit('cued')
  await h.ctrl.togglePlayPause()
  assert.equal(authCalls.length, 0)

  // Playing clears the retry window; manual pause -> resume MUST re-authorize with ['youtube'].
  h.adapters[0].emit('playing')
  h.ctrl.pause()
  const playsBefore = h.adapters[0].calls.filter((c) => c[0] === 'play').length
  await h.ctrl.togglePlayPause()
  assert.equal(authCalls.length, 1)
  assert.deepEqual(authCalls[0], {
    trackId: 'yt-track-social',
    social: { use: 'share' },
    signal: undefined,
    providers: ['youtube'],
  })
  assert.equal(h.adapters[0].calls.filter((c) => c[0] === 'play').length, playsBefore + 1)

  // fromRoom === true bypasses redundant _authorize (room sync already authorized).
  h.adapters[0].emit('playing')
  h.ctrl.pause()
  await h.ctrl.togglePlayPause(true, 10)
  assert.equal(authCalls.length, 1)

  // Revoked authorization blocks resume and surfaces error without calling adapter.play().
  h.adapters[0].emit('playing')
  h.ctrl.pause()
  authError = new Error('Music unavailable or access has changed.')
  const playsBeforeDeny = h.adapters[0].calls.filter((c) => c[0] === 'play').length
  await h.ctrl.togglePlayPause()
  assert.equal(authCalls.length, 2)
  assert.equal(h.adapters[0].calls.filter((c) => c[0] === 'play').length, playsBeforeDeny)
  assert.equal(h.ctrl.getState().status, 'error')
  assert.match(h.ctrl.getState().error, /access has changed/i)

  h.ctrl._setRequestStream(origReq, null)
  h.ctrl.destroy()
})

test('fetchVibeCategories omits providers for legacy callers and opts in only when requested', async t => {
  installDomShims(t)
  const mod = await loadVirtualJsxModule(`
    export { fetchVibeCategories, fetchVibeTracks } from './src/vibe/vibeApi.js'
    export { supabase } from './src/utils/supabaseClient.js'
  `, 'yt-categories-test')
  t.after(() => mod.supabase?.auth?.stopAutoRefresh?.())
  const urls = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(String(url))
    return Response.json({
      success: true,
      data: { tracks: [B2_TRACK, YT_TRACK], categories: [{ slug: 'yt-only', name: 'YouTube Only', published_count: 1 }] },
    })
  })

  await mod.fetchVibeCategories()
  assert.match(urls[0], /\/vibe\/categories$/)

  const cats = await mod.fetchVibeCategories({ providers: ['b2', 'youtube'] })
  assert.match(urls[1], /\/vibe\/categories\?providers=b2%2Cyoutube$/)
  assert.equal(cats[0].slug, 'yt-only')

  const youtube = { music_youtube: true, vibe_youtube_only: true }
  assert.equal(vibeProviders({}), undefined)
  assert.deepEqual(vibeProviders({ music_youtube: true }, true), ['b2'])
  assert.deepEqual(vibeProviders({ music_youtube: true }), ['b2', 'youtube'])
  assert.deepEqual(vibeProviders(youtube), ['youtube'])
  assert.deepEqual(vibeProviders(youtube, true), [])
  const providers = vibeProviders(youtube)
  await mod.fetchVibeCategories({ providers })
  assert.match(urls.at(-1), /categories\?providers=youtube$/)
  const result = await mod.fetchVibeTracks({ providers })
  assert.match(urls.at(-1), /providers=youtube/)
  assert.deepEqual(result.tracks.map(track => track.id), [YT_TRACK.id])
  const off = vibeProviders({ vibe_youtube_only: true, music_youtube: false })
  const count = urls.length
  assert.deepEqual(await mod.fetchVibeCategories({ providers: off }), [])
  assert.deepEqual((await mod.fetchVibeTracks({ providers: off })).tracks, [])
  assert.equal(urls.length, count)
})

test('switching to YouTube only stops audio, keeps eligible queue entries and invalidates cached streams', async t => {
  const { ctrl, audio, streamCalls } = makeHarness()
  t.after(() => ctrl.destroy())
  const mixed = vibeProviders({ music_youtube: true })
  const video = vibeProviders({ music_youtube: true, vibe_youtube_only: true })
  ctrl.setPlaybackProviders(mixed)
  await ctrl.playTrack(B2_TRACK, [B2_TRACK, YT_TRACK])
  assert.ok(audio.src)
  ctrl.setPlaybackProviders(video)
  assert.equal(audio.src, '')
  assert.equal(audio.paused, true)
  assert.equal(ctrl.getState().currentTrack, null)
  assert.deepEqual(ctrl.getState().queue, [YT_TRACK])
  ctrl.enqueueTrack(B2_TRACK)
  await ctrl.openTrack(B2_TRACK)
  await ctrl.playTrack(B2_TRACK)
  assert.deepEqual(ctrl.getState().queue, [YT_TRACK])
  assert.equal(streamCalls.length, 1)
  ctrl.setPlaybackProviders(mixed)
  await ctrl.playTrack(B2_TRACK)
  assert.equal(streamCalls.length, 2)
})

test('switching providers preserves active video and filters parked queues before room exit', async t => {
  const { ctrl, adapters, streamCalls } = makeHarness()
  t.after(() => ctrl.destroy())
  const mixed = vibeProviders({ music_youtube: true })
  const video = vibeProviders({ music_youtube: true, vibe_youtube_only: true })
  ctrl.setYouTubeContainer({})
  ctrl.setPlaybackProviders(mixed)
  await ctrl.playTrack(YT_TRACK, [B2_TRACK, YT_TRACK, YT_TRACK_2])
  adapters[0].emit('playing')
  ctrl.setPlaybackProviders(video)
  assert.equal(ctrl.getState().status, 'playing')
  assert.equal(ctrl.getState().currentIndex, 0)
  assert.deepEqual(ctrl.getState().queue, [YT_TRACK, YT_TRACK_2])
  assert.equal(streamCalls.length, 1)
  ctrl.setPlaybackProviders(mixed)
  ctrl.enqueueTrack(B2_TRACK)
  ctrl.setRoom({ id: 'local-room' })
  ctrl.setPlaybackProviders(video)
  ctrl.setRoom(null)
  assert.equal(ctrl.getState().currentTrack.id, YT_TRACK.id)
  assert.deepEqual(ctrl.getState().queue, [YT_TRACK, YT_TRACK_2])
})

test('requestVibeStreamUrl exposes 429 reset time from JSON body and Retry-After header', async t => {
  installDomShims(t)
  const mod = await loadVirtualJsxModule(`
    export { requestVibeStreamUrl } from './src/vibe/vibeApi.js'
    export { buildVibeErrorMessage, formatRetryAfter } from './src/vibe/vibeHelpers.js'
    export { supabase } from './src/utils/supabaseClient.js'
  `, 'yt-rate-limit-test')
  t.after(() => mod.supabase?.auth?.stopAutoRefresh?.())

  assert.equal(mod.formatRetryAfter(42), '42s')
  assert.equal(mod.formatRetryAfter(125), '3 min')
  assert.equal(mod.formatRetryAfter(3660), '1h 1m')
  assert.equal(mod.buildVibeErrorMessage(429), 'Streaming limit reached. Please wait a moment and retry.')
  assert.equal(
    mod.buildVibeErrorMessage(429, 'Daily streaming bandwidth limit reached. Please try again tomorrow.'),
    'Daily streaming bandwidth limit reached. Please try again tomorrow.'
  )

  let call = 0
  t.mock.method(globalThis, 'fetch', async () => {
    call += 1
    if (call === 1) {
      return Response.json(
        {
          success: false,
          message: 'Daily streaming bandwidth limit reached.',
          data: {
            retry_after_seconds: 5400,
            reset_at: new Date(Date.now() + 5400 * 1000).toISOString(),
            limit_type: 'daily_egress',
          },
        },
        { status: 429, headers: { 'Retry-After': '5400' } }
      )
    }
    return Response.json(
      { success: false, message: 'Rate limited.' },
      { status: 429, headers: { 'Retry-After': '35' } }
    )
  })

  await assert.rejects(
    () => mod.requestVibeStreamUrl('b2-1'),
    (err) => {
      assert.equal(err.status, 429)
      assert.equal(err.retryAfterSeconds, 5400)
      assert.equal(err.limitType, 'daily_egress')
      assert.match(err.message, /Daily streaming bandwidth limit reached\. Resets in 1h 30m/)
      return true
    }
  )

  await assert.rejects(
    () => mod.requestVibeStreamUrl('b2-2'),
    (err) => {
      assert.equal(err.status, 429)
      assert.equal(err.retryAfterSeconds, 35)
      assert.match(err.message, /Try again in 35s\./)
      return true
    }
  )
})

test('resume selection opens the player at the requested time after fresh authorization for either provider', async t => {
  for (const track of [YT_TRACK, B2_TRACK]) {
    const { ctrl, streamCalls, adapters, audio } = makeHarness()
    t.after(() => ctrl.destroy())
    ctrl.setYouTubeContainer({})
    const queue = [YT_TRACK_2, track]
    await ctrl.openTrack(track, queue, { startSeconds: 47 })
    assert.equal(streamCalls.length, 1)
    assert.equal(streamCalls[0].trackId, track.id)
    assert.equal(ctrl.getState().sheetOpen, true)
    assert.equal(ctrl.getState().currentIndex, 1)
    if (track === YT_TRACK) {
      assert.deepEqual(adapters[0].calls.find(call => call[0] === 'load'),
        ['load', YT_ID, { startSeconds: 47, autoplay: true }])
    } else {
      audio.emit('loadedmetadata')
      assert.equal(audio.currentTime, 47)
    }
    assert.equal(ctrl.getState().currentTime, 47)
    await ctrl.openTrack(track, queue, { restart: true, startSeconds: 47 })
    assert.equal(ctrl.getState().currentTime, 0)
  }
})

test('mixed queue switches at silence and YouTube-only mode cancels a pending audio selection', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const { ctrl, adapters, audio, streamCalls } = makeHarness()
  t.after(() => ctrl.destroy())
  ctrl.setYouTubeContainer({})
  audio.volume = 0.8
  const tick = ms => t.mock.timers.tick(ms)
  await ctrl.playTrack(YT_TRACK, [YT_TRACK, B2_TRACK])
  adapters[0].emit('playing')
  tick(800)
  const toAudio = ctrl.playNext()
  tick(80)
  assert.equal(adapters[0].destroyed, false)
  assert.equal(audio.playCalls, 0)
  tick(140)
  await toAudio
  assert.equal(adapters[0].destroyed, true)
  assert.equal(audio.volume, 0)
  tick(800)
  const toVideo = ctrl.playPrevious()
  tick(80)
  assert.ok(audio.volume > 0 && audio.volume < 0.8)
  assert.equal(adapters.length, 1)
  tick(140)
  await toVideo
  assert.equal(audio.paused, true)
  const video = adapters[1]
  video.emit('playing')
  tick(800)
  const blocked = ctrl.playNext()
  tick(60)
  ctrl.setPlaybackProviders(vibeProviders({ music_youtube: true, vibe_youtube_only: true }))
  await blocked
  tick(800)
  assert.equal(ctrl.getState().currentTrack.id, YT_TRACK.id)
  assert.equal(ctrl.getState().queue.length, 1)
  assert.equal(video.destroyed, false)
  assert.deepEqual(video.calls.filter(call => call[0] === 'setVolume').at(-1), ['setVolume', 1])
  assert.equal(audio.playCalls, 1)
  assert.equal(streamCalls.filter(call => call.trackId === B2_TRACK.id).length, 1)
})

test('YouTube video playback fades in on play/next/prev, fades out on user pause, and restores volume on autoplay fallback', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const { ctrl, adapters } = makeHarness()
  t.after(() => ctrl.destroy())
  ctrl.setYouTubeContainer({})

  const lastVol = (ad) => {
    const entry = [...ad.calls].reverse().find((c) => c[0] === 'setVolume')
    return entry ? entry[1] : undefined
  }
  const tick = (ms) => {
    for (let i = 0; i < ms; i += 20) t.mock.timers.tick(20)
  }

  await ctrl.playTrack(YT_TRACK, [YT_TRACK, YT_TRACK_2])
  const ad = adapters[0]
  assert.equal(lastVol(ad), 0)
  ad.emit('playing')
  tick(360)
  assert.ok(lastVol(ad) > 0 && lastVol(ad) < 1)
  tick(440)
  assert.equal(lastVol(ad), 1)

  // User pause fades down then pauses and restores target volume
  await ctrl.togglePlayPause()
  assert.equal(ctrl.getState().status, 'paused')
  assert.equal(ctrl.getState().fadingToPause, true)
  tick(100)
  assert.ok(lastVol(ad) > 0 && lastVol(ad) < 1)
  tick(140)
  assert.ok(ad.calls.some((c) => c[0] === 'pause'))
  assert.equal(ctrl.getState().fadingToPause, false)
  assert.equal(lastVol(ad), 1)

  // Resume fades back in smoothly
  await ctrl.togglePlayPause()
  assert.equal(lastVol(ad), 0)
  ad.emit('playing')
  tick(600)
  assert.equal(lastVol(ad), 1)

  // The same iframe plays the outgoing video to silence before loading the next.
  const next = ctrl.playNext()
  tick(80)
  assert.ok(lastVol(ad) > 0 && lastVol(ad) < 1)
  assert.equal(ad.calls.filter(c => c[0] === 'load').length, 1)
  tick(120)
  await next
  assert.equal(ctrl.getState().currentTrack.id, YT_TRACK_2.id)
  assert.equal(lastVol(ad), 0)
  ad.emit('playing')
  tick(800)
  assert.equal(lastVol(ad), 1)

  // Autoplay blocked fallback restores target volume and unmuteAutoplay fades in cleanly
  const previous = ctrl.playPrevious()
  tick(80)
  assert.ok(lastVol(ad) > 0 && lastVol(ad) < 1)
  tick(120)
  await previous
  assert.equal(ctrl.getState().currentTrack.id, YT_TRACK.id)
  assert.equal(lastVol(ad), 0)
  ad.emit('autoplayblocked')
  assert.equal(ad.muted, true)
  assert.equal(lastVol(ad), 1)
  ctrl.unmuteAutoplay()
  assert.equal(ad.muted, false)
  assert.equal(lastVol(ad), 0)
  tick(600)
  assert.equal(lastVol(ad), 1)

  // Muting before YouTube `playing` fires, then unmuting, restores full target volume
  await ctrl.playTrack(YT_TRACK, [YT_TRACK, YT_TRACK_2])
  const ad2 = adapters[adapters.length - 1]
  assert.equal(lastVol(ad2), 0)
  ctrl.setStreamMuted(true)
  assert.equal(ad2.muted, true)
  assert.equal(lastVol(ad2), 1)
  ad2.emit('playing')
  ctrl.setStreamMuted(false)
  assert.equal(ad2.muted, false)
  assert.equal(lastVol(ad2), 1)

  // Honor a volume change made inside the iframe, including after a restart.
  ad2.getVolume = () => 0.45
  ad2.emit('paused', { external: true })
  assert.equal(lastVol(ad2), 0)
  ad2.emit('playing', { external: true })
  tick(600)
  assert.equal(lastVol(ad2), 0.45)
  await ctrl.seekTo(12)
  const restart = ctrl.playPrevious()
  tick(80)
  assert.ok(lastVol(ad2) > 0 && lastVol(ad2) < 0.45)
  tick(140)
  await restart
  assert.equal(ad2.getCurrentTime(), 0)
  tick(600)
  assert.equal(lastVol(ad2), 0.45)

  // A late event from the outgoing song must not override a user pause.
  await ctrl.togglePlayPause()
  tick(60)
  ad2.emit('playing')
  ad2.emit('ended')
  tick(800)
  assert.equal(ctrl.getState().status, 'paused')
  assert.equal(ctrl.getState().currentTrack.id, YT_TRACK.id)

  // A silent native volume slider must never be ramped up to full volume.
  await ctrl.togglePlayPause()
  ad2.emit('playing')
  tick(600)
  ad2.getVolume = () => 0
  const beforeSkip = ad2.calls.length
  await ctrl.playNext()
  ad2.emit('playing')
  tick(800)
  assert.equal(ctrl.getState().currentTrack.id, YT_TRACK_2.id)
  assert.equal(lastVol(ad2), 0)
  assert.ok(!ad2.calls.slice(beforeSkip).some(([event, volume]) => event === 'setVolume' && volume > 0))
})
