import test from 'node:test'
import assert from 'node:assert/strict'

import {
  YOUTUBE_EMBED_HOST,
  YOUTUBE_IFRAME_API_URL,
  YT_STATE,
  YouTubePlayerAdapter,
  describeYouTubeQuality,
  isValidYouTubeVideoId,
  loadYouTubeIframeApi,
  resetYouTubeIframeApiLoaderForTests,
  validateYouTubeVideoId,
} from './youtubePlayerAdapter.js'
import { normalizeVibeTrack } from './vibeHelpers.js'

const VALID_ID = 'dQw4w9WgXcQ'
const ALT_ID = 'aB3_-9xYz01'

function createFakeYouTubePlayer() {
  const calls = []
  let currentTime = 0
  let duration = 212
  return {
    calls,
    setTime(v) { currentTime = v },
    setDuration(v) { duration = v },
    playVideo() { calls.push(['playVideo']) },
    pauseVideo() { calls.push(['pauseVideo']) },
    stopVideo() { calls.push(['stopVideo']) },
    seekTo(sec, allow) {
      calls.push(['seekTo', sec, allow])
      currentTime = sec
    },
    getCurrentTime() { return currentTime },
    getDuration() { return duration },
    mute() { calls.push(['mute']) },
    unMute() { calls.push(['unMute']) },
    setVolume(v) { calls.push(['setVolume', v]) },
    setPlaybackQuality(q) { calls.push(['setPlaybackQuality', q]) },
    setPlaybackQualityRange(min, max) { calls.push(['setPlaybackQualityRange', min, max]) },
    getPlaybackQuality() { return 'medium' },
    getAvailableQualityLevels() { return ['hd720', 'large', 'medium', 'small', 'tiny'] },
    loadVideoById(opts) { calls.push(['loadVideoById', opts]) },
    cueVideoById(opts) { calls.push(['cueVideoById', opts]) },
    destroy() { calls.push(['destroy']) },
  }
}

test('validates YouTube video IDs strictly and preserves B2 track normalization', () => {
  assert.equal(isValidYouTubeVideoId(VALID_ID), true)
  assert.equal(isValidYouTubeVideoId(ALT_ID), true)
  assert.equal(validateYouTubeVideoId(`  ${VALID_ID}  `), VALID_ID)

  for (const bad of [null, undefined, 123, '', 'short', 'way_too_long_id', 'https://youtu.be/dQw4w9WgXcQ', 'abc/def1234', 'abc def1234']) {
    assert.equal(isValidYouTubeVideoId(bad), false)
    assert.throws(() => validateYouTubeVideoId(bad))
  }

  const b2 = normalizeVibeTrack({ id: 'b2-1', title: 'Local Song' })
  assert.equal('playback_provider' in b2, false)
  assert.equal('youtube_video_id' in b2, false)
  assert.equal(b2.streaming_policy.range_supported, true)

  const yt = normalizeVibeTrack({
    id: 'yt-1',
    title: 'YT Song',
    playback_provider: 'youtube',
    youtube_video_id: VALID_ID,
    audio_object_key: 'MUST_STRIP',
  })
  assert.equal(yt.playback_provider, 'youtube')
  assert.equal(yt.youtube_video_id, VALID_ID)
  assert.equal(yt.streaming_policy.range_supported, false)
  assert.equal('audio_object_key' in yt, false)

  const badYt = normalizeVibeTrack({
    id: 'yt-bad',
    title: 'Bad YT',
    playback_provider: 'youtube',
    youtube_video_id: 'invalid!',
  })
  assert.equal('playback_provider' in badYt, false)
  assert.equal('youtube_video_id' in badYt, false)
})

test('a reused iframe cannot report the previous video ending as the new selection', async t => {
  const player = createFakeYouTubePlayer()
  let events
  const adapter = new YouTubePlayerAdapter({
    container: {},
    loadApi: async () => ({}),
    createPlayer: (_YT, _el, options) => {
      events = options.events
      return player
    },
  })
  t.after(() => adapter.destroy())
  const ended = []
  adapter.on('ended', payload => ended.push(payload.videoId))
  await adapter.load(VALID_ID)
  events.onReady()
  await adapter.load(ALT_ID)
  player.getVideoData = () => ({ video_id: VALID_ID })
  events.onStateChange({ data: YT_STATE.ENDED, target: player })
  assert.deepEqual(ended, [])
  assert.equal(adapter.getState(), 'loading')
  player.getVideoData = () => ({ video_id: ALT_ID })
  events.onStateChange({ data: YT_STATE.PLAYING, target: player })
  events.onStateChange({ data: YT_STATE.ENDED, target: player })
  assert.deepEqual(ended, [ALT_ID])
})

test('a 144p preference never masquerades as the reported resolution, including after video changes', async t => {
  const player = createFakeYouTubePlayer()
  delete player.getPlaybackQuality
  player.setPlaybackQualityRange = () => { throw new Error('unsupported') }
  let events
  const adapter = new YouTubePlayerAdapter({
    container: {}, loadApi: async () => ({}),
    createPlayer: (_, el, opts) => { events = opts.events; return player },
  })
  t.after(() => adapter.destroy())
  const reports = []
  const errors = []
  adapter.on('qualitychange', report => reports.push(report))
  adapter.on('error', error => errors.push(error))
  adapter.setPlaybackQuality('tiny')
  await adapter.load(VALID_ID)
  events.onReady()
  assert.equal(adapter.getPlaybackQuality(), null)
  events.onStateChange({ data: YT_STATE.PLAYING })
  assert.deepEqual(player.calls.at(-1), ['setPlaybackQuality', 'tiny'])
  events.onPlaybackQualityChange({ data: 'hd720' })
  assert.equal(adapter.getPlaybackQuality(), 'hd720')
  const display = describeYouTubeQuality({ videoQuality: 'tiny', reportedQuality: reports.at(-1).quality })
  assert.equal(display.preferred, '144p')
  assert.equal(display.reported, '720p')
  assert.match(display.hint, /144p.*Settings.*Quality/)
  const count = player.calls.length
  events.onStateChange({ data: YT_STATE.BUFFERING })
  events.onStateChange({ data: YT_STATE.PLAYING })
  assert.equal(player.calls.length, count)
  await adapter.load(ALT_ID)
  player.getVideoData = () => ({ video_id: VALID_ID })
  events.onPlaybackQualityChange({ data: 'hd1080', target: player })
  events.onError({ data: 150, target: player })
  assert.equal(reports.length, 1)
  assert.equal(errors.length, 0)
  assert.equal(adapter.getPlaybackQuality(), null)
  player.getVideoData = () => ({ video_id: ALT_ID })
  events.onPlaybackQualityChange({ data: 'highres', target: player })
  assert.equal(reports.at(-1).videoId, ALT_ID)
  assert.equal(describeYouTubeQuality({ reportedQuality: reports.at(-1).quality }).reported, 'High res')
  events.onPlaybackQualityChange({ data: 'unknown', target: player })
  assert.equal(reports.at(-1).quality, null)
  assert.equal(describeYouTubeQuality({ videoQuality: 'tiny' }).reported, null)
})

test('a browser autoplay block is forwarded once per active request and ignored after pause', async t => {
  let events
  const adapter = new YouTubePlayerAdapter({
    container: {}, loadApi: async () => ({}),
    createPlayer: (_, el, opts) => { events = opts.events; return createFakeYouTubePlayer() },
  })
  t.after(() => adapter.destroy())
  const blocked = []
  adapter.on('autoplayblocked', payload => blocked.push(payload.videoId))
  await adapter.load(VALID_ID, { autoplay: true })
  events.onReady()
  events.onAutoplayBlocked()
  events.onAutoplayBlocked()
  adapter.play()
  adapter.pause()
  events.onAutoplayBlocked()
  assert.deepEqual(blocked, [VALID_ID])
})

test('YouTubePlayerAdapter implements full lifecycle without side effects', async () => {
  const player = createFakeYouTubePlayer()
  let capturedOptions = null
  let apiLoads = 0
  const events = []
  const container = { id: 'yt-mount' }

  const adapter = new YouTubePlayerAdapter({
    container,
    origin: 'https://chat.jdlxmobile.in',
    loadApi: async () => {
      apiLoads += 1
      return { Player: class {} }
    },
    createPlayer: (_YT, el, options) => {
      assert.equal(el, container)
      capturedOptions = options
      return player
    },
  })

  for (const name of ['ready', 'playing', 'paused', 'buffering', 'ended', 'cued', 'error']) {
    adapter.on(name, (payload) => events.push([name, payload]))
  }

  // Calls before ready are safe no-ops; preferences are queued for onReady.
  adapter.setMuted(true)
  adapter.setVolume(0.45)
  assert.equal(adapter.getVolume(), 0.45)
  adapter.play()
  adapter.pause()
  adapter.seekTo(12)
  assert.equal(adapter.getCurrentTime(), 0)
  assert.equal(adapter.getDuration(), 0)

  await adapter.load(VALID_ID, { startSeconds: 15, autoplay: true })
  assert.equal(apiLoads, 1)
  assert.equal(capturedOptions.host, YOUTUBE_EMBED_HOST)
  assert.equal(capturedOptions.videoId, VALID_ID)
  assert.equal(capturedOptions.playerVars.origin, 'https://chat.jdlxmobile.in')
  assert.equal(capturedOptions.playerVars.autoplay, 1)
  assert.equal(capturedOptions.playerVars.start, 15)
  assert.equal(capturedOptions.playerVars.playsinline, 1)
  assert.equal(capturedOptions.playerVars.controls, 1)
  assert.equal(capturedOptions.playerVars.fs, 1)

  capturedOptions.events.onReady()
  assert.equal(adapter.isReady(), true)
  assert.deepEqual(player.calls.slice(0, 5), [
    ['setVolume', 45],
    ['mute'],
    ['setPlaybackQualityRange', 'tiny', 'highres'],
    ['setPlaybackQuality', 'default'],
    ['playVideo'],
  ])
  assert.equal(adapter.setPlaybackQuality('hd720'), 'hd720')
  assert.deepEqual(player.calls.slice(-2), [
    ['setPlaybackQualityRange', 'tiny', 'hd720'],
    ['setPlaybackQuality', 'hd720'],
  ])
  assert.deepEqual(adapter.getAvailableQualityLevels(), ['hd720', 'large', 'medium', 'small', 'tiny'])
  assert.equal(adapter.getPlaybackQuality(), 'medium')

  adapter.setMuted(false)
  adapter.setVolume(1.5) // clamps to 1.0 -> 100
  player.getVolume = () => 35
  assert.equal(adapter.getVolume(), 0.35)
  adapter.play()
  adapter.seekTo(42.5)
  assert.equal(adapter.getCurrentTime(), 42.5)
  assert.equal(adapter.getDuration(), 212)
  adapter.pause()

  capturedOptions.events.onStateChange({ data: YT_STATE.BUFFERING })
  capturedOptions.events.onStateChange({ data: YT_STATE.PLAYING })
  capturedOptions.events.onStateChange({ data: YT_STATE.PAUSED })
  capturedOptions.events.onStateChange({ data: YT_STATE.ENDED })
  capturedOptions.events.onStateChange({ data: YT_STATE.CUED })
  capturedOptions.events.onError({ data: 150 })

  assert.equal(adapter.getState(), 'error')
  assert.deepEqual(events.map(([n]) => n), ['ready', 'buffering', 'playing', 'paused', 'ended', 'cued', 'error'])
  assert.equal(events.at(-1)[1].code, 150)

  // Loading a second video reuses the existing player instance.
  await adapter.load(ALT_ID, { startSeconds: 5, autoplay: false })
  assert.equal(apiLoads, 1)
  assert.deepEqual(player.calls.at(-1), ['cueVideoById', { videoId: ALT_ID, startSeconds: 5 }])

  // Destroy stops and destroys player cleanly and blocks further loads.
  adapter.destroy()
  assert.equal(adapter.isDestroyed(), true)
  assert.equal(adapter.isReady(), false)
  assert.deepEqual(player.calls.slice(-2), [['stopVideo'], ['destroy']])
  await assert.rejects(() => adapter.load(VALID_ID))
  adapter.destroy() // idempotent
})

test('load() ignores stale async API resolution after destroy() or newer load()', async () => {
  let resolveApi
  let created = 0
  const adapter = new YouTubePlayerAdapter({
    container: {},
    loadApi: () => new Promise((resolve) => { resolveApi = resolve }),
    createPlayer: () => {
      created += 1
      return createFakeYouTubePlayer()
    },
  })

  const first = adapter.load(VALID_ID)
  adapter.destroy()
  resolveApi({ Player: class {} })
  await first
  assert.equal(created, 0)
})

test('loadYouTubeIframeApi loads script lazily and preserves previous ready callback', async () => {
  resetYouTubeIframeApiLoaderForTests()
  const appended = []
  let prevCalled = false
  const win = {
    onYouTubeIframeAPIReady: () => { prevCalled = true },
  }
  const doc = {
    querySelector: () => null,
    createElement: () => ({}),
    head: { appendChild: (el) => appended.push(el) },
  }

  const pending = loadYouTubeIframeApi({ win, doc, timeoutMs: 2000 })
  assert.equal(appended.length, 1)
  assert.equal(appended[0].src, YOUTUBE_IFRAME_API_URL)
  assert.equal(appended[0].async, true)

  win.YT = { Player: class {} }
  win.onYouTubeIframeAPIReady()
  const YT = await pending
  assert.equal(YT, win.YT)
  assert.equal(prevCalled, true)
})

test('uses the iframe owner window and adds the missing PiP permission even with autoplay present', async () => {
  const player = createFakeYouTubePlayer()
  let allow = 'autoplay; fullscreen; encrypted-media'
  player.getIframe = () => ({
    getAttribute: () => allow,
    setAttribute: (_, value) => { allow = value },
  })
  const YT = { Player: function () { return player } }
  const container = { ownerDocument: { defaultView: { YT } } }
  const adapter = new YouTubePlayerAdapter({ container })
  await adapter.load(VALID_ID)
  assert.equal(allow, 'autoplay; fullscreen; encrypted-media; picture-in-picture')
  adapter.destroy()
})

test('autoplay calls playVideo on ready, skips pre-play unMute, retries once on CUED/UNSTARTED, and sets allow=autoplay', async () => {
  const player = createFakeYouTubePlayer()
  let capturedOptions = null
  const attrs = new Map([['allow', 'fullscreen']])
  const fakeIframe = {
    getAttribute: (name) => attrs.get(name) ?? null,
    setAttribute: (name, value) => attrs.set(name, value),
  }
  const container = { querySelector: () => fakeIframe }
  const events = []

  const adapter = new YouTubePlayerAdapter({
    container,
    loadApi: async () => ({ Player: class {} }),
    createPlayer: (_YT, _el, options) => {
      capturedOptions = options
      return player
    },
  })
  adapter.on('cued', () => events.push('cued'))
  adapter.on('playing', () => events.push('playing'))

  await adapter.load(VALID_ID, { startSeconds: 0, autoplay: true })
  assert.match(attrs.get('allow'), /\bautoplay\b/)
  assert.match(attrs.get('allow'), /\bfullscreen\b/)

  capturedOptions.events.onReady()
  // Skips unMute() before initial autoplay starts, and explicitly calls playVideo().
  assert.deepEqual(player.calls.filter((c) => c[0] !== 'setPlaybackQualityRange' && c[0] !== 'setPlaybackQuality'), [['setVolume', 100], ['playVideo']])

  // First CUED after autoplay retries playVideo() once instead of immediately forcing a second user tap.
  capturedOptions.events.onStateChange({ data: YT_STATE.CUED })
  assert.equal(player.calls.filter((c) => c[0] === 'playVideo').length, 2)
  assert.deepEqual(events, [])

  // Second CUED (browser genuinely blocked autoplay) emits cued so the UI can show Tap play.
  capturedOptions.events.onStateChange({ data: YT_STATE.CUED })
  assert.deepEqual(events, ['cued'])

  // Switching videos with autoplay: true skips pre-play unMute and invokes playVideo() immediately.
  player.calls.length = 0
  await adapter.load(ALT_ID, { startSeconds: 3, autoplay: true })
  assert.deepEqual(player.calls.filter((c) => c[0] !== 'setPlaybackQualityRange' && c[0] !== 'setPlaybackQuality'), [
    ['setVolume', 100],
    ['loadVideoById', { videoId: ALT_ID, startSeconds: 3 }],
    ['playVideo'],
  ])

  // Explicit pause cancels any pending UNSTARTED/CUED retry.
  player.calls.length = 0
  adapter.pause()
  capturedOptions.events.onStateChange({ data: YT_STATE.UNSTARTED })
  capturedOptions.events.onStateChange({ data: YT_STATE.CUED })
  assert.deepEqual(player.calls, [['pauseVideo']])
  assert.deepEqual(events, ['cued', 'cued'])

  // autoplay: false never triggers playVideo() on ready.
  const cuePlayer = createFakeYouTubePlayer()
  let cueOptions = null
  const cueAdapter = new YouTubePlayerAdapter({
    container: {},
    loadApi: async () => ({ Player: class {} }),
    createPlayer: (_YT, _el, options) => {
      cueOptions = options
      return cuePlayer
    },
  })
  await cueAdapter.load(VALID_ID, { autoplay: false })
  cueOptions.events.onReady()
  assert.deepEqual(cuePlayer.calls.filter((c) => c[0] !== 'setPlaybackQualityRange' && c[0] !== 'setPlaybackQuality'), [['setVolume', 100], ['unMute']])
})

test('pausing during YouTube startup cancels pending autoplay and seeks do not broadcast pause', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const player = createFakeYouTubePlayer()
  let options
  const adapter = new YouTubePlayerAdapter({
    container: {},
    loadApi: async () => ({ Player: class {} }),
    createPlayer: (_api, _el, opts) => { options = opts; return player },
  })
  const pauses = []
  adapter.on('paused', event => pauses.push(event.external))
  const loading = adapter.load(VALID_ID, { autoplay: true })
  adapter.pause()
  await loading
  assert.equal(options.playerVars.autoplay, 0)
  options.events.onReady()
  options.events.onStateChange({ data: YT_STATE.CUED })
  assert.equal(player.calls.some(([name]) => name === 'playVideo'), false)
  const emit = data => options.events.onStateChange({ data })
  adapter.play()
  emit(YT_STATE.PLAYING)
  adapter.seekTo(10)
  emit(YT_STATE.PAUSED)
  emit(YT_STATE.BUFFERING)
  t.mock.timers.tick(1000)
  assert.deepEqual(pauses, [])
  emit(YT_STATE.PLAYING)
  emit(YT_STATE.PAUSED)
  emit(YT_STATE.PLAYING)
  t.mock.timers.tick(500)
  assert.deepEqual(pauses, [])
  emit(YT_STATE.PAUSED)
  t.mock.timers.tick(500)
  assert.deepEqual(pauses, [true])
  emit(YT_STATE.PLAYING)
  adapter.pause()
  emit(YT_STATE.PAUSED)
  assert.deepEqual(pauses, [true, false])
  emit(YT_STATE.PLAYING)
  emit(YT_STATE.PAUSED)
  adapter.destroy()
  t.mock.timers.tick(500)
  assert.deepEqual(pauses, [true, false])
})

test('the system player option passes playsinline=0 with official controls and fullscreen enabled', async () => {
  let captured
  const adapter = new YouTubePlayerAdapter({
    container: {}, loadApi: async () => ({}), playerVars: { playsinline: 0 },
    createPlayer: (_api, _el, options) => {
      captured = options.playerVars
      return createFakeYouTubePlayer()
    },
  })
  await adapter.load(VALID_ID, { startSeconds: 83, autoplay: true })
  assert.equal(captured.playsinline, 0)
  assert.equal(captured.fs, 1)
  assert.equal(captured.controls, 1)
  assert.equal(captured.start, 83)
  adapter.destroy()
})
