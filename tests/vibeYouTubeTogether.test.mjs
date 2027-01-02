import test from 'node:test'
import assert from 'node:assert/strict'
import {
  YOUTUBE_BIG_JUMP_SECONDS,
  YOUTUBE_DRIFT_THRESHOLD_S,
  YOUTUBE_SEEK_COOLDOWN_MS,
  driftCorrection,
  togetherSyncDecision,
} from '../src/vibe/socialCore.js'
import { installDomShims, loadVirtualJsxModule, renderComponent } from './helpers/renderReact.mjs'

const YT_VID = 'dQw4w9WgXcQ'
const ROOM_ID = 'b'.repeat(32)
const YT_TRACK = {
  id: 'yt_phase5_01',
  title: 'YT Song',
  artist_name: 'YT Artist',
  duration_ms: 210_000,
  playback_provider: 'youtube',
  youtube_video_id: YT_VID,
}

test('YouTube sync uses discrete seek-only with wider threshold and cooldown while preserving B2 rate nudging', () => {
  // B2 remains unchanged (fractional rate nudging).
  const b2Gentle = togetherSyncDecision({ delta: 0.8 })
  assert.equal(b2Gentle.seek, false)
  assert.ok(b2Gentle.rate > 1 && b2Gentle.rate <= 1.08)
  assert.ok(driftCorrection(0.8).rate > 1)

  // YouTube NEVER emits fractional playback speeds.
  for (const delta of [-12, -3.5, -1.5, -0.8, 0, 0.8, 1.5, 3.5, 12]) {
    const decision = togetherSyncDecision({ delta, provider: 'youtube' })
    assert.equal(decision.rate, 1)
    assert.equal(driftCorrection(delta, 1.2, 'youtube').rate, 1)
  }

  // Below threshold (2.0s) -> no seek.
  assert.deepEqual(
    togetherSyncDecision({ delta: YOUTUBE_DRIFT_THRESHOLD_S - 0.1, provider: 'youtube' }),
    { seek: false, rate: 1 }
  )
  // Above threshold when settled -> seek.
  assert.deepEqual(
    togetherSyncDecision({ delta: YOUTUBE_DRIFT_THRESHOLD_S + 0.5, sinceSeekMs: YOUTUBE_SEEK_COOLDOWN_MS + 1, provider: 'youtube' }),
    { seek: true, rate: 1 }
  )
  // Inside cooldown -> suppress seek to avoid feedback loop.
  assert.deepEqual(
    togetherSyncDecision({ delta: YOUTUBE_DRIFT_THRESHOLD_S + 1.0, sinceSeekMs: 1000, provider: 'youtube' }),
    { seek: false, rate: 1 }
  )
  assert.deepEqual(
    togetherSyncDecision({ delta: YOUTUBE_DRIFT_THRESHOLD_S + 1.0, sinceBufferMs: 1000, provider: 'youtube' }),
    { seek: false, rate: 1 }
  )
  // Very large jump (e.g. post-ad / tab resume) overrides cooldown.
  assert.deepEqual(
    togetherSyncDecision({ delta: YOUTUBE_BIG_JUMP_SECONDS + 1, sinceSeekMs: 500, provider: 'youtube' }),
    { seek: true, rate: 1 }
  )
})

test('socialStore gates providers by music_youtube flag and preserves legacy payloads', async t => {
  installDomShims(t)
  const mod = await loadVirtualJsxModule(`
    export { useChatStore } from './src/store/useChatStore.js'
    export { useSocial, startTogether, syncRoom, command, resetSocial, applyPlaybackProviders } from './src/vibe/socialStore.js'
    export { resolveMusic } from './src/vibe/vibeApi.js'
    export { vibePlayer } from './src/vibe/useVibePlayerStore.js'
    export { supabase } from './src/utils/supabaseClient.js'
  `, 'yt-social-phase5')
  t.after(() => {
    mod.resetSocial()
    mod.supabase?.auth?.stopAutoRefresh?.()
  })

  const bodies = []
  let revision = 1
  t.mock.method(globalThis, 'fetch', async (_url, opts) => {
    const parsed = opts?.body ? JSON.parse(opts.body) : null
    bodies.push(parsed)
    return Response.json({
      success: true,
      data: {
        id: ROOM_ID,
        mode: 'together',
        room_id: 7,
        host_id: 1,
        state: 'joined',
        waiting: false,
        held: false,
        needs_ready: false,
        control_version: 1,
        revision: ++revision,
        playing: false,
        position_ms: 0,
        anchor_ms: Date.now(),
        server_ms: Date.now(),
        expires_ms: Date.now() + 3600_000,
        track_id: YT_TRACK.id,
        track: YT_TRACK,
        queue: [{ id: 'manual_audio', title: 'Stored audio' }],
        members: [{ id: 1, name: 'Host' }, { id: 2, name: 'Peer' }],
      },
    })
  })

  mod.useChatStore.setState({ chatUser: { id: 1 }, activeRoomId: 7, featureFlags: { music_listen: true, music_chat_listen: true } })
  await mod.startTogether(7, YT_TRACK.id)
  assert.equal(bodies[0].providers, undefined) // flag OFF -> legacy payload

  mod.useChatStore.setState({ featureFlags: { music_listen: true, music_chat_listen: true, music_youtube: true } })
  await mod.syncRoom()
  assert.deepEqual(bodies.at(-1).providers, ['b2', 'youtube'])

  await mod.command('play')
  assert.deepEqual(bodies.at(-1).providers, ['b2', 'youtube'])

  assert.equal(mod.useSocial.getState().room.queue[0].title, 'Stored audio')
  mod.useChatStore.setState({ featureFlags: { music_listen: true, music_chat_listen: true, music_youtube: true, vibe_youtube_only: true } })
  const pending = mod.applyPlaybackProviders(['youtube'])
  assert.deepEqual(mod.useSocial.getState().room.queue, [{ id: 'manual_audio', unavailable: true }])
  await pending
  assert.equal(mod.useSocial.getState().room.track.id, YT_TRACK.id)
  assert.deepEqual(mod.useSocial.getState().room.queue, [{ id: 'manual_audio', unavailable: true }])
  assert.deepEqual(bodies.at(-1).providers, ['youtube'])

  // resolveMusic keeps legacy body when providers omitted.
  await mod.resolveMusic(YT_TRACK.id, { use: 'share' })
  assert.equal(bodies.at(-1).providers, undefined)
  await mod.resolveMusic(YT_TRACK.id, { use: 'share' }, undefined, ['b2', 'youtube'])
  assert.deepEqual(bodies.at(-1).providers, ['b2', 'youtube'])

  // Reset tears down room cleanly.
  mod.resetSocial()
  assert.equal(mod.useSocial.getState().room, null)
})

test('VibeTogether and MusicSheet apply YouTube status, offset, and hide unsupported lyrics', async t => {
  installDomShims(t)
  const mod = await loadVirtualJsxModule(`
    export { default as Bar, TogetherOptions } from './src/vibe/VibeTogether.jsx'
    export { default as Sheet } from './src/vibe/MusicSheet.jsx'
    export { vibePlayer } from './src/vibe/useVibePlayerStore.js'
    export { useChatStore } from './src/store/useChatStore.js'
    export { useSocial, resetSocial } from './src/vibe/socialStore.js'
    export { supabase } from './src/utils/supabaseClient.js'
  `, 'yt-together-ui-phase6')
  t.after(() => {
    mod.resetSocial()
    mod.supabase?.auth?.stopAutoRefresh?.()
  })

  const ytRoom = {
    id: ROOM_ID,
    mode: 'together',
    room_id: 7,
    host_id: 1,
    state: 'joined',
    waiting: false,
    held: false,
    needs_ready: false,
    control_version: 1,
    revision: 2,
    playing: true,
    position_ms: 1000,
    anchor_ms: Date.now(),
    server_ms: Date.now(),
    expires_ms: Date.now() + 3600_000,
    lyricsVersion: 1,
    track_id: YT_TRACK.id,
    track: YT_TRACK,
    queue: [],
    members: [{ id: 1, name: 'Host' }, { id: 2, name: 'Peer' }],
  }

  mod.useChatStore.setState({
    chatUser: { id: 1 },
    activeRoomId: 7,
    featureFlags: { music_listen: true, music_chat_listen: true, music_youtube: true },
    featureFlagStatus: 'ready',
  })
  mod.useSocial.setState({ room: ytRoom, connection: 'Synced' })

  const barHtml = renderComponent(mod.Bar, { roomId: 7, light: false })
  assert.match(barHtml, /YouTube · Synced/)
  assert.doesNotMatch(barHtml, /vt-line|vt-lyrics|Loading lyrics/)

  const optsHtml = renderComponent(mod.TogetherOptions, { room: ytRoom, uid: 1, busy: false })
  assert.match(optsHtml, /Synced lyrics aren’t available for YouTube tracks\./)
  assert.doesNotMatch(optsHtml, /Hide lyrics|Show lyrics/)
  assert.match(optsHtml, /Pass music control/)

  const waitingSheet = renderComponent(mod.Sheet, { panel: { view: 'room' }, activeChat: 7, targets: () => [] })
  assert.doesNotMatch(waitingSheet, /data-yt-room="true"/)
  mod.vibePlayer._emit({ currentTrack: YT_TRACK, status: 'playing' })
  for (const view of ['room', 'change', 'enqueue']) {
    const ytSheetHtml = renderComponent(mod.Sheet, {
      panel: { view, roomId: 7 },
      light: false,
      activeChat: 7,
      targets: () => [],
    })
    assert.match(ytSheetHtml, /data-yt-room="true"/)
  }

  // B2 room omits data-yt-room and retains lyrics toggle.
  const b2Room = {
    ...ytRoom,
    track_id: 'b2_track_01',
    track: { id: 'b2_track_01', title: 'B2 Song', artist_name: 'Local', duration_ms: 180_000 },
  }
  mod.useSocial.setState({ room: b2Room })
  const b2OptsHtml = renderComponent(mod.TogetherOptions, { room: b2Room, uid: 1, busy: false })
  assert.match(b2OptsHtml, /Hide lyrics/)
  assert.doesNotMatch(b2OptsHtml, /YouTube/)
  for (const view of ['room', 'change', 'enqueue']) {
    const b2SheetHtml = renderComponent(mod.Sheet, {
      panel: { view, roomId: 7 },
      light: false,
      activeChat: 7,
      targets: () => [],
    })
    assert.doesNotMatch(b2SheetHtml, /data-yt-room="true"/)
  }
})

test('Vibe Together shows quality control for admin, manual Sync button for listener, and never auto-seeks while playing', async t => {
  installDomShims(t)
  const mod = await loadVirtualJsxModule(`
    export { default as Bar, TogetherOptions } from './src/vibe/VibeTogether.jsx'
    export { useChatStore } from './src/store/useChatStore.js'
    export { useSocial, syncRoom, manualSyncRoom, resumeRoom, setRoomVideoQuality, resetSocial } from './src/vibe/socialStore.js'
    export { vibePlayer } from './src/vibe/useVibePlayerStore.js'
    export { supabase } from './src/utils/supabaseClient.js'
  `, 'yt-event-sync-test')
  t.after(() => {
    mod.resetSocial()
    mod.supabase?.auth?.stopAutoRefresh?.()
  })

  const anchorNow = Date.now() - 10_000
  let revision = 2
  let playing = true
  let positionMs = 15_000
  let anchorMs = anchorNow
  const actions = []
  t.mock.method(globalThis, 'fetch', async (_url, opts) => {
    const parsed = opts?.body ? JSON.parse(opts.body) : {}
    if (parsed.action) actions.push(parsed)
    if (parsed.action === 'quality') revision += 1
    return Response.json({
      success: true,
      data: {
        id: ROOM_ID,
        mode: 'together',
        room_id: 7,
        host_id: 1,
        state: 'joined',
        waiting: false,
        held: false,
        needs_ready: false,
        control_version: 1,
        revision,
        playing,
        position_ms: positionMs,
        anchor_ms: anchorMs,
        server_ms: Date.now(),
        expires_ms: Date.now() + 3600_000,
        video_quality: parsed.quality || 'auto',
        track_id: YT_TRACK.id,
        track: YT_TRACK,
        queue: [],
        members: [{ id: 1, name: 'Host' }, { id: 2, name: 'Peer' }],
      },
    })
  })

  // Render UI checks: manual video quality selector is removed; Peer keeps Sync button.
  const ytRoom = {
    id: ROOM_ID, mode: 'together', room_id: 7, host_id: 1, state: 'joined',
    waiting: false, held: false, needs_ready: false, control_version: 1, revision: 2,
    playing: true, position_ms: 15_000, anchor_ms: anchorNow, server_ms: anchorNow,
    expires_ms: anchorNow + 3600_000, video_quality: 'medium',
    track_id: YT_TRACK.id, track: YT_TRACK, queue: [],
    members: [{ id: 1, name: 'Host' }, { id: 2, name: 'Peer' }],
  }
  mod.useChatStore.setState({ chatUser: { id: 1 }, activeRoomId: 7, featureFlags: { music_listen: true, music_chat_listen: true, music_youtube: true } })
  mod.useSocial.setState({ room: ytRoom, connection: 'In sync' })
  const adminOpts = renderComponent(mod.TogetherOptions, { room: ytRoom, uid: 1, busy: false })
  assert.doesNotMatch(adminOpts, /Video quality/)
  assert.doesNotMatch(adminOpts, /Sync now/)

  mod.useChatStore.setState({ chatUser: { id: 2 } })
  const peerBar = renderComponent(mod.Bar, { roomId: 7, light: false })
  assert.match(peerBar, /aria-label="Sync with admin"/)
  const peerOpts = renderComponent(mod.TogetherOptions, { room: ytRoom, uid: 2, busy: false })
  assert.match(peerOpts, /Sync now/)
  assert.doesNotMatch(peerOpts, /Video quality/)

  // Event-driven sync: once playing, periodic sync polls MUST NOT auto-seek or change playback rate.
  let seekCalls = 0
  let pauseCalls = 0
  const origSeek = mod.vibePlayer.seekTo.bind(mod.vibePlayer)
  const origPause = mod.vibePlayer.pause.bind(mod.vibePlayer)
  const origRate = mod.vibePlayer.setRate.bind(mod.vibePlayer)
  let nonUnityRates = 0
  mod.vibePlayer.seekTo = async (...args) => { seekCalls += 1; return origSeek(...args) }
  mod.vibePlayer.pause = (...args) => { pauseCalls += 1; return origPause(...args) }
  mod.vibePlayer.setRate = (r = 1) => { if (r !== 1) nonUnityRates += 1; return origRate(r) }
  t.after(() => {
    mod.vibePlayer.seekTo = origSeek
    mod.vibePlayer.pause = origPause
    mod.vibePlayer.setRate = origRate
  })

  mod.vibePlayer._emit({
    currentTrack: { ...YT_TRACK, social: { use: 'listen', subject: ROOM_ID } },
    status: 'playing',
    currentTime: 5, // 10s drift! Still must NOT auto-seek on periodic sync.
  })
  await mod.syncRoom()
  await mod.syncRoom()
  assert.equal(seekCalls, 0)
  assert.equal(nonUnityRates, 0)

  // Manual sync explicitly seeks once.
  await mod.manualSyncRoom()
  assert.equal(seekCalls, 1)

  for (const status of ['loading', 'buffering']) {
    mod.vibePlayer._emit({ status })
    await mod.manualSyncRoom()
    await mod.resumeRoom()
    assert.equal(mod.vibePlayer.getState().status, status)
    assert.equal(pauseCalls, 0)
    assert.equal(seekCalls, 1)
  }
  mod.vibePlayer._emit({ status: 'playing' })
  await mod.syncRoom()
  await mod.syncRoom()
  assert.equal(seekCalls, 2)

  // A future anchor on a seek must not toggle an already running player.
  anchorMs = Date.now() + 1200
  revision += 1
  await mod.syncRoom()
  await mod.syncRoom()
  assert.equal(pauseCalls, 0)
  assert.equal(mod.vibePlayer.getState().status, 'playing')

  // Admin pause syncs immediately and pauses listener.
  playing = false
  revision += 1
  anchorMs = Date.now()
  positionMs = 17_000
  await mod.syncRoom()
  assert.ok(pauseCalls >= 1)
  assert.equal(mod.useSocial.getState().connection, 'Paused')
})

test('Together honors host and local listener pauses and cannot reopen after End', async t => {
  installDomShims(t)
  const mod = await loadVirtualJsxModule(`
    export { useChatStore } from './src/store/useChatStore.js'
    export { useSocial, startTogether, syncRoom, manualSyncRoom, command, resetSocial } from './src/vibe/socialStore.js'
    export { vibePlayer } from './src/vibe/useVibePlayerStore.js'
    export { supabase } from './src/utils/supabaseClient.js'
  `, 'yt-session-lifecycle')
  t.after(() => {
    mod.resetSocial()
    mod.supabase?.auth?.stopAutoRefresh?.()
  })
  const { vibePlayer: player } = mod
  const parked = { ...YT_TRACK, id: 'solo_track' }
  player._emit({ currentTrack: parked, currentIndex: 0, queue: [parked], currentTime: 19, status: 'playing' })
  const starts = t.mock.method(player, 'playTrack', async track => {
    player._emit({ currentTrack: track, status: 'loading' })
  })
  mod.useChatStore.setState({ chatUser: { id: 1 }, activeRoomId: 7, featureFlags: { music_youtube: true } })
  const actions = []
  const now = Date.now()
  let delayed
  const room = {
    id: ROOM_ID, mode: 'together', room_id: 7, host_id: 1, state: 'joined',
    control_version: 1, revision: 2, playing: true, position_ms: 0,
    anchor_ms: now - 5000, server_ms: now, expires_ms: now + 3600000,
    track_id: YT_TRACK.id, track: YT_TRACK, queue: [], members: [{ id: 1 }, { id: 2 }],
  }
  t.mock.method(globalThis, 'fetch', async (_, opts) => {
    const { action } = JSON.parse(opts.body)
    const response = data => Response.json({ success: true, data })
    if (action) actions.push(action)
    if (action === 'end') return response({ state: 'ended' })
    if (action === 'pause') {
      room.playing = false
      room.revision++
    }
    if (!action && delayed) await delayed.promise
    return response(room)
  })

  await mod.startTogether(7, null, { id: ROOM_ID, revision: 1, state: 'invited' })
  assert.equal(starts.mock.callCount(), 1)
  await mod.manualSyncRoom()
  await player.togglePlayPause(true, 10)
  assert.equal(player.getState().status, 'loading')
  assert.equal(starts.mock.callCount(), 1)

  mod.useChatStore.setState({ chatUser: { id: 2 } })
  player._emit({ status: 'paused' })
  player._room.onExternalPause()
  await mod.syncRoom()
  assert.equal(mod.useSocial.getState().connection, 'Paused here')
  assert.equal(player.getState().status, 'paused')
  player._emit({ status: 'playing' })
  player._room.onExternalPlay()
  assert.deepEqual(actions, ['join'])

  mod.useChatStore.setState({ chatUser: { id: 1 } })
  player._emit({ status: 'paused' })
  player._room.onExternalPause()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(actions, ['join', 'pause'])
  assert.equal(mod.useSocial.getState().connection, 'Paused')

  delayed = Promise.withResolvers()
  const pending = mod.manualSyncRoom()
  await mod.command('end')
  delayed.resolve()
  await pending
  assert.equal(mod.useSocial.getState().room, null)
  assert.equal(player.getState().currentTrack.id, parked.id)
  assert.equal(player.getState().currentTime, 19)
  assert.equal(player.getState().status, 'paused')
  assert.equal(player.hasYouTubePlayer(), false)
  assert.equal(starts.mock.callCount(), 1)

  room.playing = true
  room.revision++
  await mod.startTogether(7, null, { id: ROOM_ID, revision: 1, state: 'invited' })
  assert.equal(starts.mock.callCount(), 2)
  room.state = 'ended'
  await mod.syncRoom()
  assert.equal(mod.useSocial.getState().room, null)
  assert.equal(player.getState().currentTrack.id, parked.id)
  assert.equal(player.getState().status, 'paused')
})
