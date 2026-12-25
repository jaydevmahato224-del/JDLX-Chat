import test from 'node:test'
import assert from 'node:assert/strict'
import { VibePlayerController } from '../src/vibe/vibePlayerController.js'
import { cueIndex, togetherMessage, musicReference, canRetryTransport } from '../src/vibe/socialCore.js'
import { installDomShims, loadVirtualJsxModule, renderComponent } from './helpers/renderReact.mjs'

const id = 'a'.repeat(32)
const song = { id: 'track_one', title: 'Private track', artist_name: 'Test', duration_ms: 120000 }
const base = { id, mode: 'together', room_id: 7, host_id: 1, queue: [], revision: 1,
  members: [{ id: 1, name: 'Test admin' }, { id: 2, name: 'Test listener' }],
  track: song, track_id: song.id, control_version: 1, state: 'joined', playing: false,
  position_ms: 0, anchor_ms: 100, server_ms: 1000, expires_ms: 1000000 }

test('invitation marker is distinct and timing seeks clear lyrics through instrumental gaps', () => {
  assert.deepEqual(musicReference(togetherMessage(id)), { kind: 'together', id, note: '' })
  assert.equal(musicReference(togetherMessage('small_id')), null)
  assert.ok(!togetherMessage(id).includes(song.title))
  const cues = [[500, 'A'], [3333, 'B'], [4000, '']]
  for (const [ms, idx] of [[0,-1], [499,-1], [500,0], [3333,1], [5000,2], [900,0]]) {
    assert.equal(cueIndex(cues, ms), idx)
  }
  assert.equal(canRetryTransport('play', base, { ...base, revision: 3, control_version: 3 }), false)
})

test('room fades cancel cleanly on rapid navigation, mute stays local, privacy stops immediately', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const listeners = {}
  const audio = {
    volume: .75, muted: false, currentTime: 0,
    addEventListener(type, fn) { listeners[type] = fn },
    pause() { this.paused = true }, removeAttribute() {},
    play() { this.paused = false; listeners.playing() },
  }
  const player = new VibePlayerController({ createAudio: () => audio, requestStream: async () =>
    ({ url: 'https://example.invalid/stream', expiresAtMs: Date.now() + 200000 }) })
  t.after(() => player.destroy())
  await player.playTrack(song)
  player.setRoom({ id, together: true })
  const track = { ...song, social: { use: 'listen', subject: id } }
  await player.playTrack(track)
  assert.equal(audio.volume, 0)
  t.mock.timers.tick(200)
  assert.ok(audio.volume > 0 && audio.volume < .75)
  t.mock.timers.tick(240)
  assert.equal(audio.volume, .75)
  player.setSocialSuspended(true, true)
  t.mock.timers.tick(128)
  assert.ok(audio.volume > 0 && audio.volume < .75 && !audio.paused)
  player.setSocialSuspended(false)
  await player.togglePlayPause(true, 1)
  t.mock.timers.tick(500)
  assert.ok(!audio.paused && audio.volume === .75)
  player.muteRoom(true)
  assert.equal(audio.muted, true)
  player.setSocialSuspended(true, true)
  t.mock.timers.tick(350)
  assert.ok(audio.paused)
  player.setSocialSuspended(false)
  await player.togglePlayPause(true, 2)
  player.setSocialSuspended(true)
  assert.ok(audio.paused)
  player.setRoom(null)
  t.mock.timers.tick(600)
  assert.equal(audio.muted, false)
  assert.equal(audio.volume, .75)
  assert.equal(player.getState().currentTrack, song)
  assert.equal(player.getState().status, 'paused')
})

async function setup(t) {
  installDomShims(t)
  const app = await loadVirtualJsxModule(`
    export { default as Bar, TogetherOptions } from './src/vibe/VibeTogether.jsx'
    export { default as Sheet } from './src/vibe/MusicSheet.jsx'
    export { useChatStore } from './src/store/useChatStore.js'
    export { useSocial, suspendRoom, resetSocial, openTogether, closeMusic, syncRoom, command } from './src/vibe/socialStore.js'
    export { entryPlayback, recentTogetherInvite } from './src/vibe/together.js'
    export { vibePlayer } from './src/vibe/useVibePlayerStore.js'
    export { supabase } from './src/utils/supabaseClient.js'
  `, 'vibe-together-test')
  t.after(() => {
    app.resetSocial()
    app.supabase?.auth?.stopAutoRefresh?.()
  })
  app.useChatStore.setState({ chatUser: { id: 1 }, activeRoomId: 7 })
  app.useSocial.setState({ room: base })
  return app
}

test('direct chat entry works outside the recent list and respects availability and chat scope', async t => {
  const { Sheet, useSocial, useChatStore, openTogether, closeMusic } = await setup(t)
  useSocial.setState({ room: null })
  const chat = { view: 'chat', roomId: 7, onDeviceAudio() {} }
  const render = (panel, activeChat) => renderComponent(Sheet, {
    panel, activeChat, activeChatName: 'Friend', targets: () => [],
  })
  useChatStore.setState({ featureFlags: { music_listen: true }, featureFlagStatus: 'ready' })
  assert.match(render(chat, '7'), /Vibe Together/)
  assert.match(render(chat, 7), /Send from device/)
  assert.match(render(chat, null), /Listen Together/)
  assert.doesNotMatch(render(chat, null), /Vibe Together/)
  assert.doesNotMatch(render(chat, 8), /Vibe Together/)
  openTogether(8, 'Other')
  assert.equal(useSocial.getState().panel, null)
  openTogether(7, 'Friend', chat)
  const entry = useSocial.getState().panel
  assert.equal(render(entry, null), '')
  assert.equal(render(entry, 8), '')
  assert.match(render(entry, 7), /turned off.*Check again/s)
  assert.doesNotMatch(render(entry, 7), /Search music|Auto-play/)
  useChatStore.setState({ featureFlagStatus: 'error' })
  assert.match(render(entry, 7), /Check your connection/)
  useChatStore.setState({ featureFlagStatus: 'loading' })
  assert.match(render(entry, 7), /Checking availability/)
  const flags = { music_listen: true, music_chat_listen: true }
  useChatStore.setState({ featureFlagStatus: 'ready', featureFlags: flags })
  assert.match(render(entry, 7), /Listen with Friend.*Auto-play on chat entry.*Search music/s)
  assert.doesNotMatch(render(entry, 7), /Only songs with synced lyrics/)
  useChatStore.setState({ featureFlags: { ...flags, music_lyrics: true } })
  assert.match(render(entry, 7), /Only songs with synced lyrics/)
  const confirm = { ...entry, view: 'togetherConfirm', track: song }
  assert.match(render(confirm, 7), /Send invitation/)
  useSocial.setState({ room: { ...base, room_id: 8 } })
  assert.match(render(confirm, 7), /Switch sessions to continue/)
  assert.doesNotMatch(render(confirm, 7), /Send invitation/)
  useChatStore.setState({ featureFlags: { music_chat_listen: true } })
  assert.doesNotMatch(render(confirm, 7), /Send invitation|Switch sessions|Private track/)
  closeMusic()
  assert.equal(useSocial.getState().panel, chat)
  useSocial.setState({ room: base })
  openTogether('7', 'Friend')
  assert.equal(useSocial.getState().panel.view, 'room')
})

test('the private player needs an eligible track and explicit invitation', async t => {
  const { Sheet, useSocial, useChatStore, vibePlayer } = await setup(t)
  useSocial.setState({ room: null })
  useChatStore.setState({ featureFlags: { music_listen: true, music_chat_listen: true } })
  const render = () => renderComponent(Sheet, { panel: { view: 'together', roomId: 7 }, activeChat: 7 })
  const permissions = { stream: true, listen: true }
  vibePlayer._emit({ currentTrack: { ...song, permissions }, status: 'playing' })
  assert.match(render(), /Private player.*isn’t approved/s)
  assert.doesNotMatch(render(), /Invite with this song/)
  vibePlayer._emit({ currentTrack: { ...song, permissions: { ...permissions, reference: true } } })
  assert.match(render(), /Invite with this song/)
  assert.equal(useSocial.getState().room, null)
  assert.equal(vibePlayer.getState().status, 'playing')
})

test('only fresh incoming direct invitations in the current chat qualify for server preview', async t => {
  const { recentTogetherInvite } = await setup(t)
  const now = Date.now()
  const row = { user_id: 2, room_id: '7', message_type: 'text', message: togetherMessage(id), created_at: new Date(now).toISOString() }
  assert.equal(recentTogetherInvite([row], 7, 1, now).sid, id)
  assert.equal(recentTogetherInvite([row], 7, 1, now+120000), null)
  for (const patch of [{ user_id: 1 }, { room_id: 9 }, { _unencryptedWarning: true }, { is_deleted: true },
    { media_url: 'media' }, { message_type: 'image' }, { created_at: null }, { message: 'hello' }]) {
    assert.equal(recentTogetherInvite([{ ...row, ...patch }], 7, 1, now), null)
  }
})

test('availability checks coalesce and recover after a network failure', async t => {
  const { useChatStore } = await setup(t)
  const { fetchFeatureFlags } = useChatStore.getState()
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    calls++
    assert.equal(options.cache, 'no-store')
    if (calls === 1) return Response.json({ success: false }, { status: 503 })
    return Response.json({ success: true, data: { flags: { music_chat_listen: true, music_listen: true } } })
  })
  const request = fetchFeatureFlags()
  assert.equal(useChatStore.getState().featureFlagStatus, 'loading')
  await Promise.all([request, fetchFeatureFlags()])
  assert.equal(calls, 1)
  assert.equal(useChatStore.getState().featureFlagStatus, 'error')
  await fetchFeatureFlags()
  assert.equal(useChatStore.getState().featureFlagStatus, 'ready')
  assert.equal(useChatStore.getState().featureFlags.music_chat_listen, true)
})

test('only the original chat shows a strip and only the admin receives transport', async t => {
  const { Bar, TogetherOptions, useChatStore, useSocial } = await setup(t)
  assert.equal(renderComponent(Bar, { roomId: 8 }), '')
  assert.match(renderComponent(Bar, { roomId: '7' }), /Pause for both|Play for both/)
  useChatStore.setState({ chatUser: { id: 2 } })
  const listener = renderComponent(Bar, { roomId: 7 })
  assert.doesNotMatch(listener, /Pause for both|Play for both/)
  assert.match(listener, /Mute here/)
  assert.match(renderComponent(TogetherOptions, { room: base, uid: 2 }), /Request music control/)
  assert.match(renderComponent(TogetherOptions, { room: base, uid: 1 }), /Pass music control/)
  const offer = { ...base, pending: { from: 1 } }
  assert.match(renderComponent(TogetherOptions, { room: offer, uid: 2 }), /Accept/)
  assert.doesNotMatch(renderComponent(TogetherOptions, { room: offer, uid: 1 }), /Accept/)
  useSocial.setState({ room: null })
  assert.equal(renderComponent(Bar, { roomId: 7 }), '')
})

test('auto-play setting is isolated per chat and account, a lock always needs explicit recovery', async t => {
  const { entryPlayback, suspendRoom, useSocial } = await setup(t)
  const actions = []
  let revision = 1
  let held = false
  t.mock.method(globalThis, 'fetch', async (_, opts) => {
    const data = JSON.parse(opts.body)
    assert.equal(data.room_id, 7)
    assert.equal(data.mode, 'together')
    if (data.action) {
      actions.push(data.action)
      held = data.action === 'hold'
      revision++
    }
    return Response.json({ success: true, data: { ...base, revision, held, needs_ready: held } })
  })
  const settle = () => new Promise(done => setImmediate(done))
  entryPlayback(1, 7, false)
  assert.equal(entryPlayback(2, 7), true)
  assert.equal(entryPlayback(1, 8), true)
  suspendRoom(true, true, true)
  await settle()
  suspendRoom(false, false, true)
  await settle()
  assert.deepEqual(actions, ['hold'])
  assert.ok(useSocial.getState().room.needs_ready)
  entryPlayback(1, 7, true)
  suspendRoom(true, true, true)
  suspendRoom(false, false, true)
  await settle()
  assert.deepEqual(actions, ['hold', 'hold', 'ready'])
  suspendRoom(true, false, false)
  await settle()
  suspendRoom(false, false, true)
  await settle()
  assert.equal(actions.at(-1), 'hold')
})

test('chat presence is claimed only while viewing the original chat', async t => {
  const { useSocial, useChatStore, syncRoom, command } = await setup(t)
  const bodies = []
  let revision = 1
  t.mock.method(globalThis, 'fetch', async (_, opts) => {
    bodies.push(JSON.parse(opts.body))
    return Response.json({ success: true, data: { ...base, revision: ++revision } })
  })
  await syncRoom()
  assert.equal(bodies.length, 1)
  assert.equal(bodies[0].chat_present, true)
  assert.equal(bodies[0].mode, 'together')
  useChatStore.setState({ activeRoomId: 8 })
  await syncRoom()
  assert.equal(bodies.length, 1)
  useChatStore.setState({ activeRoomId: 7 })
  await syncRoom()
  assert.equal(bodies.length, 2)
  assert.equal(bodies[1].chat_present, true)
  await command('pause')
  assert.equal(bodies.at(-1).action, 'pause')
  assert.equal(bodies.at(-1).chat_present, true)
  await command('hold')
  assert.equal(bodies.at(-1).action, 'hold')
  assert.equal(bodies.at(-1).chat_present, undefined)
  assert.equal(useSocial.getState().room.mode, 'together')
})

test('scheduled room playback respects a privacy interruption before its start time', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let plays = 0
  const audio = {
    currentTime: 0, addEventListener() {}, pause() {}, removeAttribute() {},
    play() { plays++ },
  }
  const player = new VibePlayerController({
    createAudio: () => audio,
    requestStream: async () => ({ url: 'https://example.invalid/test', expiresAtMs: Date.now() + 180000 }),
  })
  t.after(() => player.destroy())
  player.setRoom({ id, together: true })
  const entry = player.playTrack({ ...song, social: { use: 'listen', subject: id } }, null,
    { startAt: performance.now() + 1500 })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(plays, 0)
  assert.ok(audio.src)
  player.setSocialSuspended(true)
  t.mock.timers.tick(2000)
  await entry
  assert.equal(plays, 0)
  assert.equal(player.getState().status, 'paused')
})

test('togglePlayPause clears stale error, avoids NotAllowedError refetch loops, and guards volume 0 in rooms', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  let streamCalls = 0
  let playCalls = 0
  let gate = null
  let blockNext = true
  const audio = {
    volume: 0, muted: false, currentTime: 0, paused: true, src: '',
    addEventListener() {},
    pause() { this.paused = true },
    removeAttribute() { this.src = '' },
    play() {
      playCalls++
      if (blockNext) {
        blockNext = false
        return Promise.reject(Object.assign(new Error('Autoplay blocked'), { name: 'NotAllowedError' }))
      }
      this.paused = false
      return gate ? gate.promise : Promise.resolve()
    },
  }
  const player = new VibePlayerController({
    createAudio: () => audio,
    requestStream: async () => {
      streamCalls++
      return { url: 'https://example.invalid/stream', expiresAtMs: Date.now() + 200000 }
    },
  })
  t.after(() => player.destroy())

  player.setRoom({ id, together: true })
  const track = { ...song, social: { use: 'listen', subject: id } }
  await player.playTrack(track)
  assert.equal(streamCalls, 1)
  assert.equal(player.getState().status, 'paused')
  assert.equal(player.getState().error, 'Tap play to start streaming.')
  assert.equal(audio.src, 'https://example.invalid/stream')

  // Subsequent NotAllowedError on resume must NOT re-fetch /stream or clear audio.src.
  blockNext = true
  await player.togglePlayPause(true, 10)
  assert.equal(streamCalls, 1)
  assert.equal(playCalls, 2)
  assert.equal(player.getState().status, 'paused')
  assert.equal(player.getState().error, 'Tap play to start streaming.')

  // On user retry, status switches to loading and stale error clears synchronously
  // before audio.play() resolves, and volume recovers from 0 even without a `playing` event.
  gate = Promise.withResolvers()
  const resuming = player.togglePlayPause(true, 10)
  assert.equal(player.getState().status, 'loading')
  assert.equal(player.getState().error, null)
  assert.equal(streamCalls, 1)
  gate.resolve()
  await resuming
  assert.equal(player.getState().status, 'playing')
  t.mock.timers.tick(500)
  assert.equal(audio.volume, 1)
})

test('ListeningRoom displays autoplay prompt and stream error details for joined listeners', async t => {
  const { Sheet, useSocial, vibePlayer } = await setup(t)
  useSocial.setState({ room: { ...base, mode: undefined, playing: true }, connection: 'Tap to resume' })
  vibePlayer._emit({ currentTrack: song, status: 'paused', error: 'Tap play to start streaming.' })
  const promptHtml = renderComponent(Sheet, { panel: { view: 'room' }, activeChat: 7 })
  assert.match(promptHtml, /Tap play to start streaming\./)
  assert.match(promptHtml, /Tap to resume audio/)

  vibePlayer._emit({ currentTrack: song, status: 'error', error: 'Streaming rate limit reached. Try again in 45s.' })
  const errHtml = renderComponent(Sheet, { panel: { view: 'room' }, activeChat: 7 })
  assert.match(errHtml, /role="alert"/)
  assert.match(errHtml, /Streaming rate limit reached\. Try again in 45s\./)
})
