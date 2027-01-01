import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { VibePlayerController } from '../src/vibe/vibePlayerController.js'
import { normalizeVibeTrack } from '../src/vibe/vibeHelpers.js'
import { installDomShims, loadVirtualJsxModule, renderComponent } from './helpers/renderReact.mjs'

const YT_ID = 'dQw4w9WgXcQ'

const B2_1 = normalizeVibeTrack({ id: 'b2-s1', title: 'Track 1', artist_name: 'A', duration_ms: 180_000 })
const B2_2 = normalizeVibeTrack({ id: 'b2-s2', title: 'Track 2', artist_name: 'B', duration_ms: 180_000 })
const YT_1 = normalizeVibeTrack({
  id: 'yt-s1',
  title: 'YT Video 1',
  artist_name: 'Y',
  duration_ms: 200_000,
  playback_provider: 'youtube',
  youtube_video_id: YT_ID,
})

function createFakeAudio() {
  const listeners = new Map()
  return {
    src: '',
    preload: 'none',
    currentTime: 0,
    duration: 180,
    paused: true,
    muted: false,
    playbackRate: 1,
    addEventListener(name, fn) {
      const list = listeners.get(name) || []
      list.push(fn)
      listeners.set(name, list)
    },
    emit(name) { for (const fn of listeners.get(name) || []) fn() },
    setAttribute() {},
    removeAttribute(k) { if (k === 'src') this.src = ''; if (k === 'title') this.title = '' },
    load() {},
    async play() { this.paused = false },
    pause() { this.paused = true },
  }
}

function createFakeAdapter() {
  const listeners = new Map()
  const calls = []
  let ready = false
  let destroyed = false
  return {
    calls,
    on(name, fn) {
      const list = listeners.get(name) || []
      list.push(fn)
      listeners.set(name, list)
      return () => {}
    },
    emit(name, payload) { for (const fn of listeners.get(name) || []) fn(payload) },
    async load(videoId, opts) { calls.push(['load', videoId, opts]); ready = true },
    play() { calls.push(['play']) },
    pause() { calls.push(['pause']) },
    seekTo(sec, allow) { calls.push(['seekTo', sec, allow]) },
    getCurrentTime() { return 0 },
    getDuration() { return 200 },
    setMuted(v) { calls.push(['setMuted', Boolean(v)]) },
    setPlaybackQuality(q) { calls.push(['setPlaybackQuality', q]) },
    getPlaybackQuality() { return 'hd720' },
    getAvailableQualityLevels() { return ['hd1080', 'hd720', 'large', 'medium', 'small', 'tiny'] },
    isReady() { return ready && !destroyed },
    isDestroyed() { return destroyed },
    destroy() { destroyed = true; ready = false },
  }
}

function createMemoryStorage(initial = null) {
  const map = new Map()
  if (initial !== null) map.set('jdlx_vibe_stream_prefs_v1', initial)
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

test('stream preferences persist, survive corrupted storage, and apply to audio & YouTube', async () => {
  // Corrupted storage falls back cleanly to defaults.
  const badCtrl = new VibePlayerController({
    createAudio: createFakeAudio,
    getStorage: () => createMemoryStorage('{not-json'),
  })
  assert.equal(badCtrl.getState().videoQuality, 'auto')
  assert.equal(badCtrl.getState().autoQualityDrop, true)
  assert.equal(badCtrl.getState().dataSaver, false)
  assert.equal(badCtrl.getState().playbackSpeed, 1)
  assert.equal(badCtrl.getState().autoPlayNext, true)
  badCtrl.destroy()

  const storage = createMemoryStorage()
  const audio = createFakeAudio()
  const adapters = []
  const ctrl = new VibePlayerController({
    createAudio: () => audio,
    getStorage: () => storage,
    getNetworkConnection: () => ({ effectiveType: '4g', downlink: 10, saveData: false }),
    createYouTubeAdapter: () => {
      const a = createFakeAdapter()
      adapters.push(a)
      return a
    },
    requestStream: async (trackId) => trackId.startsWith('yt-')
      ? { trackId, provider: 'youtube', youtubeVideoId: YT_ID, durationMs: 200_000 }
      : { trackId, url: `https://example.invalid/${trackId}.mp3`, expiresAtMs: Date.now() + 180_000, durationMs: 180_000 },
  })
  ctrl.setYouTubeContainer({ id: 'yt-settings' })

  // Solo B2 playback speed + mute + autoplay-next OFF.
  ctrl.setPlaybackSpeed(1.25)
  ctrl.setStreamMuted(true)
  ctrl.setAutoPlayNext(false)
  await ctrl.playTrack(B2_1, [B2_1, B2_2])
  assert.equal(audio.playbackRate, 1.25)
  assert.equal(audio.muted, true)

  // Pause -> resume preserves playback speed cleanly.
  ctrl.pause()
  assert.equal(audio.playbackRate, 1)
  await ctrl.togglePlayPause()
  assert.equal(audio.playbackRate, 1.25)

  // With autoPlayNext OFF, ending B2_1 stops instead of advancing to B2_2.
  audio.emit('ended')
  assert.equal(ctrl.getState().currentTrack.id, B2_1.id)
  assert.equal(ctrl.getState().status, 'paused')

  // Data saver caps YouTube Auto mode to small (240p) immediately.
  ctrl.setDataSaver(true)
  await ctrl.playTrack(YT_1, [YT_1])
  assert.equal(ctrl.getState().effectiveQuality, 'small')
  assert.equal(ctrl.getState().autoDowngraded, true)
  assert.equal(adapters[0].calls.some(([m, v]) => m === 'setMuted' && v === true), true)

  // Turning autoQualityDrop OFF stops buffering step-downs.
  ctrl.setDataSaver(false)
  ctrl.setAutoQualityDrop(false)
  assert.equal(ctrl.getState().effectiveQuality, 'auto')
  adapters[0].emit('buffering')
  adapters[0].emit('buffering')
  assert.equal(ctrl.getState().effectiveQuality, 'auto')

  // Preferences reload into a fresh controller instance.
  const reloaded = new VibePlayerController({
    createAudio: createFakeAudio,
    getStorage: () => storage,
  })
  assert.equal(reloaded.getState().playbackSpeed, 1.25)
  assert.equal(reloaded.getState().autoPlayNext, false)
  assert.equal(reloaded.getState().autoQualityDrop, false)
  assert.equal(reloaded.getState().dataSaver, false)

  // Reset restores defaults cleanly.
  ctrl.resetStreamPreferences()
  assert.equal(ctrl.getState().videoQuality, 'auto')
  assert.equal(ctrl.getState().autoQualityDrop, true)
  assert.equal(ctrl.getState().dataSaver, false)
  assert.equal(ctrl.getState().playbackSpeed, 1)
  assert.equal(ctrl.getState().autoPlayNext, true)
  assert.equal(ctrl.getState().streamMuted, false)
  assert.equal(storage.getItem('jdlx_vibe_stream_prefs_v1'), null)

  ctrl.destroy()
  reloaded.destroy()
})

test('room quality stays temporary and a muted room stays muted after Reset and reload', async t => {
  const storage = createMemoryStorage()
  const adapter = createFakeAdapter()
  const events = new EventTarget()
  const player = new VibePlayerController({
    getStorage: () => storage,
    addWindowListener: (name, fn) => events.addEventListener(name, fn),
    removeWindowListener: (name, fn) => events.removeEventListener(name, fn),
    createYouTubeAdapter: () => adapter,
    requestStream: async () => ({ provider: 'youtube', youtubeVideoId: YT_ID }),
  })
  t.after(() => player.destroy())
  player.setVideoQuality('large')
  player.setStreamMuted(true)
  player.setRoom({ id: 'room', together: true })
  player.setVideoQuality('tiny', { fromRoom: true })
  player.setDataSaver(true)
  assert.equal(JSON.parse(storage.getItem('jdlx_vibe_stream_prefs_v1')).videoQuality, 'large')
  assert.equal(player.getState().streamMuted, true)
  player.setRoom(null)
  assert.equal(player.getState().videoQuality, 'large')

  player.setRoom({ id: 'room', together: true })
  player.resetStreamPreferences()
  player.setYouTubeContainer({})
  await player.playTrack({ ...YT_1, social: { use: 'listen', subject: 'room' } })
  adapter.emit('playing')
  assert.equal(player.getState().streamMuted, true)
  assert.deepEqual(adapter.calls.findLast(([name]) => name === 'setMuted'), ['setMuted', true])
  player.muteRoom(false)
  assert.deepEqual(adapter.calls.at(-1), ['setMuted', false])
  player.setVideoQuality('tiny', { fromRoom: true })
  events.dispatchEvent(new Event('jdlx:chat-session-expired'))
  assert.equal(player.getState().videoQuality, 'auto')
  assert.equal(player.getState().currentTrack, null)
})

test('network hints, reported YouTube resolution and autoplay mute follow the current provider', async t => {
  const connection = Object.assign(new EventTarget(), { effectiveType: '4g', downlink: 10 })
  const adapter = createFakeAdapter()
  const player = new VibePlayerController({
    createAudio: createFakeAudio,
    getNetworkConnection: () => connection,
    createYouTubeAdapter: () => adapter,
    requestStream: async id => id === YT_1.id
      ? { provider: 'youtube', youtubeVideoId: YT_ID }
      : { url: 'https://example.invalid/test.mp3' },
  })
  t.after(() => player.destroy())
  player.setYouTubeContainer({})
  await player.playTrack(YT_1)
  adapter.emit('cued')
  adapter.emit('playing')
  assert.equal(player.getState().mutedByAutoplay, true)
  connection.effectiveType = '3g'
  connection.dispatchEvent(new Event('change'))
  assert.equal(player.getState().effectiveQuality, 'medium')
  player.setVideoQuality('hd720')
  connection.effectiveType = '2g'
  connection.dispatchEvent(new Event('change'))
  adapter.emit('qualitychange', { quality: 'small', rawQuality: 'small' })
  assert.equal(player.getState().reportedQuality, 'small')
  assert.equal(player.getState().effectiveQuality, 'hd720')
  await player.playTrack(B2_1)
  assert.equal(player.getState().reportedQuality, null)
  assert.equal(player.getState().mutedByAutoplay, false)
})

test('VibePage renders 3-dot button and VibeStreamSettingsModal renders all controls in light/dark themes', async t => {
  installDomShims(t)
  const vibePageSrc = readFileSync(new URL('../src/vibe/VibePage.jsx', import.meta.url), 'utf8')
  assert.match(vibePageSrc, /<MoreVertical\b/)
  assert.match(vibePageSrc, /aria-label="Stream settings and more"/)
  assert.match(vibePageSrc, /title="Stream settings"/)
  assert.match(vibePageSrc, /<VibeStreamSettingsModal\b/)
  assert.match(vibePageSrc, /const expanded = streamSettingsOpen \|\| playlistsOpen \|\| Boolean\(sheetOpen && currentTrack\)/)
  assert.match(vibePageSrc, /data-expanded=\{expanded\}/)
  assert.match(vibePageSrc, /registerNativeBackHandler\(\(\) => \{\s*setStreamSettingsOpen\(false\)/)

  const mod = await loadVirtualJsxModule(`
    export { default as SettingsModal } from './src/vibe/VibeStreamSettingsModal.jsx'
    export { writeDefaultHomePref } from './src/vibe/vibeNavHelpers.js'
    export { writeNotificationTap } from './src/utils/notificationNavigation.js'
    export { useChatStore } from './src/store/useChatStore.js'
    export { useSocial, resetSocial } from './src/vibe/socialStore.js'
    export { vibePlayer } from './src/vibe/useVibePlayerStore.js'
    export { supabase } from './src/utils/supabaseClient.js'
  `, 'vibe-stream-settings-ui')
  t.after(() => {
    mod.resetSocial()
    mod.vibePlayer.destroy()
    mod.supabase?.auth?.stopAutoRefresh?.()
  })

  mod.useChatStore.setState({
    chatUser: { id: 1 },
    featureFlags: { music_listen: true, music_mood: true, music_youtube: true },
  })
  mod.vibePlayer._emit({
    currentTrack: B2_1,
    queue: [B2_1, B2_2],
    videoQuality: 'medium',
    playbackSpeed: 1.25,
    dataSaver: false,
    autoQualityDrop: true,
    autoPlayNext: true,
  })

  const modalDark = renderComponent(mod.SettingsModal, { open: true, isLight: false, onClose: () => {} })
  assert.match(modalDark, /Stream settings/)
  assert.doesNotMatch(modalDark, /Video quality preference/)
  assert.doesNotMatch(modalDark, /Preferred quality/)
  assert.match(modalDark, /Auto-lower quality on slow internet/)
  assert.match(modalDark, /Data saver mode \(240p target\)/)
  assert.match(modalDark, /Autoplay next track/)
  assert.match(modalDark, /Mute playback/)
  assert.match(modalDark, /Audio playback speed/)
  assert.match(modalDark, /Music &amp; visibility/)
  assert.match(modalDark, /Clear queue/)
  assert.doesNotMatch(modalDark, /Clear queue \(/)
  assert.match(modalDark, /Default home page/)
  assert.match(modalDark, /aria-label="Default home page"/)
  assert.match(modalDark, />Chats<\/span>/)
  assert.match(modalDark, />Vibe<\/span>/)
  assert.match(modalDark, /Reset defaults/)
  assert.match(modalDark, /aria-label="On notification tap"/)
  assert.match(modalDark, /Go straight to the conversation/)

  mod.writeDefaultHomePref(1, 'vibe')
  const modalLight = renderComponent(mod.SettingsModal, { open: true, isLight: true, onClose: () => {} })
  assert.match(modalLight, /data-theme="light"/)
  assert.match(modalLight, /Open Vibe without showing the conversation/)
  mod.writeNotificationTap(1, 'direct')
  const direct = renderComponent(mod.SettingsModal, { open: true })
  assert.match(direct, /Go straight to the conversation/)
  assert.match(direct, /Locked chats still require unlocking/)

  mod.useSocial.setState({ room: { mode: 'together', host_id: '1', track: YT_1 }, busy: true })
  mod.vibePlayer._emit({ currentTrack: YT_1, autoPlayNext: false, reportedQuality: 'small' })
  const shared = renderComponent(mod.SettingsModal, { open: true })
  assert.match(shared, /YouTube reports<\/small><strong>240p/)
  assert.match(shared, /Queue playback is managed by the room host/)
  assert.match(shared, /disabled="" aria-pressed="true" aria-disabled="true">1×/)
  const reset = shared.split('<button ').find(button => button.includes('Reset defaults'))
  assert.match(reset, /^[^>]*disabled=""/)
  assert.doesNotMatch(shared, /Clear queue/)
  assert.equal(renderComponent(mod.SettingsModal, { open: false, isLight: false, onClose: () => {} }), '')
})
