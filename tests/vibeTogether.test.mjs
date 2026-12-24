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
    export { useChatStore } from './src/store/useChatStore.js'
    export { useSocial, suspendRoom, resetSocial } from './src/vibe/socialStore.js'
    export { entryPlayback } from './src/vibe/together.js'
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
