import { create } from 'zustand'
import toast from 'react-hot-toast'
import { useChatStore } from '../store/useChatStore'
import { buildAccountPrefKey } from '../utils/accountPrefsStorage'
import { vibePlayer } from './useVibePlayerStore'
import { musicApi, normalizeVibeTrack } from './vibeApi'
import { canRetryTransport, clockSample, roomPosition, togetherMessage,
  togetherTarget } from './socialCore'
import { entryPlayback, pairContext } from './together'

const initial = { panel: null, room: null, connection: '', busy: false, profileVersion: 0,
  muted: false, lyricsHidden: false, away: false, deliveryFailed: false }
export const useSocial = create(() => initial)
const get = useSocial.getState
const set = useSocial.setState
const account = () => useChatStore.getState().chatUser?.id

export function favouriteIds(uid) {
  if (!uid) return []
  try {
    const ids = JSON.parse(localStorage.getItem(buildAccountPrefKey('vibe_hearts', uid)) || '[]')
    return Array.isArray(ids) ? ids.filter(id => typeof id === 'string').slice(0, 100) : []
  } catch { return [] }
}

export function openMusic(view, options = {}) {
  if (view === 'room' && !get().room) return
  if (view === 'room' && get().away) view = 'switch'
  set({ panel: view ? { ...options, view } : null })
}

export function closeMusic() {
  const back = get().panel?.back
  set({ panel: back || null })
}

export function openTogether(roomId, name, back) {
  if (!roomId || String(useChatStore.getState().activeRoomId) !== String(roomId)) return
  const { room } = get()
  if (room?.mode === 'together' && String(room.room_id) === String(roomId)) return openMusic('room')
  openMusic('together', { roomId, name, back })
}

export function profileChanged() {
  set({ profileVersion: get().profileVersion + 1 })
  useChatStore.getState().fetchMoodState()
}

const rawTogetherDelay = Number(import.meta.env.VITE_VIBE_SYNC_DELAY_SECONDS)
const togetherSyncDelayMs = (Number.isFinite(rawTogetherDelay)
  ? Math.max(0, Math.min(3, rawTogetherDelay))
  : 0.7) * 1000
const MAX_SYNC_AGE_MS = 35000
let generation = 0
let syncing = false
let refreshPending = false
let finishing = false
let needTap = false
let localPaused = false
let lastSync = 0
let stalledSince = 0
let autoPlayedForKey = ''
let pendingSeekKey = ''
let lastAppliedRoomQuality = ''
let suspended = false
let reconnecting = false
let scheduledStart
let holdPending = false
let autoReady = false
let leftChat = false
const scoped = room => room.mode === 'together' ? pairContext(room.room_id) : {}
const withProviders = body => useChatStore.getState().featureFlags?.music_youtube
  ? { ...body, providers: ['b2', 'youtube'] } : body
// Server-side same-chat gate proof: only claim chat presence while this
// device is actually viewing the session's original direct chat.
const inTogetherChat = room => room?.mode === 'together' &&
  String(useChatStore.getState().activeRoomId) === String(room.room_id)

export function muteTogether() {
  const muted = !get().muted
  vibePlayer.muteRoom(muted)
  set({ muted })
}

export async function setRoomVideoQuality(quality) {
  vibePlayer.setVideoQuality(quality)
  const room = get().room
  if (!room || room.mode !== 'together' || String(account()) !== String(room.host_id)) return
  if (room.waiting || room.held || suspended) return
  try {
    await command('quality', { quality })
    lastAppliedRoomQuality = quality
  } catch (err) {
    // Older backends may not recognize the additive quality action yet;
    // local quality control still works seamlessly without surfacing an error.
    if (err?.status !== 400) {
      toast.error?.(err?.message || 'Could not update room quality.')
    }
  }
}

export async function manualSyncRoom() {
  const current = get().room
  if (!current || suspended) return
  localPaused = false
  needTap = false
  autoPlayedForKey = ''
  pendingSeekKey = ''
  stalledSince = 0
  set({ connection: 'Synchronizing' })
  await syncRoom()
  const room = get().room
  if (!room || suspended || navigator.onLine === false) return
  if (!room.playing || !room.track) {
    if (vibePlayer.getState().status !== 'paused' && vibePlayer.getState().currentTrack) {
      vibePlayer.pause()
    }
    return
  }
  const direct = room.mode === 'together'
  const isYouTube = room.track?.playback_provider === 'youtube'
  const lagMs = direct ? togetherSyncDelayMs : 0
  const target = direct ? togetherTarget(room, performance.now(), lagMs) : roomPosition(room, performance.now())
  const state = vibePlayer.getState()
  const same = state.currentTrack?.id === room.track_id
  if (!same) {
    const track = { ...room.track, social: { use: 'listen', subject: room.id, ...scoped(room) } }
    autoPlayedForKey = `${room.id}|${room.track_id}|${room.anchor_ms}|${room.position_ms}|1`
    await vibePlayer.playTrack(track, [track], { startSeconds: target, startAt: isYouTube ? null : performance.now() })
  } else if (state.status !== 'playing') {
    autoPlayedForKey = `${room.id}|${room.track_id}|${room.anchor_ms}|${room.position_ms}|1`
    await vibePlayer.togglePlayPause(true, target)
  } else {
    await vibePlayer.seekTo(target, true)
  }
  set({ connection: 'In sync' })
  toast.success?.('Synced', { id: 'vibe-manual-sync', duration: 1500 })
}

function disconnect() {
  generation++
  clearTimeout(scheduledStart)
  holdPending = autoReady = leftChat = false
  syncing = refreshPending = finishing = needTap = localPaused = reconnecting = false
  lastSync = stalledSince = 0
  autoPlayedForKey = pendingSeekKey = lastAppliedRoomQuality = ''
  vibePlayer.setRoom(null)
  set({ room: null, busy: false, connection: '', panel: null, away: false, muted: false,
    lyricsHidden: false, deliveryFailed: false })
}

export function resetSocial() {
  disconnect()
  suspended = false
  vibePlayer.setSocialSuspended(false)
  vibePlayer.stopAndReset()
  set(initial)
}

function ended() {
  if (finishing) return
  finishing = true
  if (String(get().room?.host_id) === String(account())) {
    command('finished').catch(() => { finishing = false })
  }
}

function align() {
  const { room } = get()
  clearTimeout(scheduledStart)
  if (!room || suspended || holdPending) return
  if (performance.now() + room.offset >= room.expires_ms) {
    disconnect()
    toast('Listening room expired.')
    return
  }
  const state = vibePlayer.getState()
  const same = state.currentTrack?.id === room.track_id
  const setConnection = connection => {
    if (get().connection !== connection) set({ connection })
  }
  const direct = room.mode === 'together'
  const stale = navigator.onLine === false || performance.now() - lastSync > (direct ? 15000 : MAX_SYNC_AGE_MS)
  if (!room.playing || !room.track || stale) {
    if (state.status !== 'paused' && state.currentTrack) vibePlayer.pause()
    if (!room.track || !same) {
      if (state.currentTrack) vibePlayer.stopAndReset()
    }
    if (!room.track) setConnection('Track unavailable')
    else if (stale) setConnection('Reconnecting')
    else if (room.waiting) setConnection('Invitation pending')
    else if (room.needs_ready) setConnection('Tap to return')
    else if (room.held) setConnection('Waiting for partner')
    else setConnection('Paused')
    return
  }
  const isYouTube = room.track?.playback_provider === 'youtube'
  const playNew = (startSeconds, startAt = null) => {
    const track = { ...room.track, social: { use: 'listen', subject: room.id, ...scoped(room) } }
    vibePlayer.playTrack(track, [track], { startSeconds, startAt: isYouTube ? null : startAt })
  }
  const lagMs = direct ? togetherSyncDelayMs : 0
  const delay = room.anchor_ms + lagMs - (performance.now() + room.offset)
  if (direct && delay > 0) {
    if (!isYouTube && !same && !needTap) playNew(room.position_ms / 1000, room.anchor_ms + lagMs - room.offset)
    else if (state.status === 'playing' || state.status === 'buffering') vibePlayer.pause()
    setConnection('Starting together')
    scheduledStart = setTimeout(align, Math.ceil(delay))
    return
  }
  if (finishing) {
    if (state.status === 'playing') vibePlayer.pause()
    setConnection('Waiting for next song')
    return
  }
  if (needTap && same && !state.error && state.status === 'playing') {
    needTap = false
  }
  if (needTap) {
    setConnection('Tap to resume')
    return
  }
  const now = performance.now()
  const target = direct ? togetherTarget(room, now, lagMs) : roomPosition(room, now)
  if (room.track.duration_ms && target * 1000 >= room.track.duration_ms) {
    ended()
    return
  }
  if (!same) {
    setConnection('Synchronizing')
    const playKey = `${room.id}|${room.track_id}|${room.anchor_ms}|${room.position_ms}|1`
    if (autoPlayedForKey !== playKey) {
      autoPlayedForKey = playKey
      pendingSeekKey = ''
      playNew(target, direct ? now : null)
    }
    return
  }
  const playKey = `${room.id}|${room.track_id}|${room.anchor_ms}|${room.position_ms}|1`
  if (state.error) {
    needTap = true
    setConnection('Tap to resume')
  } else if (state.status === 'paused') {
    if (localPaused) {
      setConnection('Paused here')
    } else if (autoPlayedForKey !== playKey) {
      // Trigger play ONCE per server play/seek/resume event; avoid hammering
      // the player every 900ms if autoplay was blocked or buffering is slow.
      autoPlayedForKey = playKey
      setConnection('Synchronizing')
      vibePlayer.togglePlayPause(true, target)
    }
  } else if (state.status === 'playing') {
    stalledSince = 0
    localPaused = false
    vibePlayer.setRate(1)
    if (pendingSeekKey === playKey) {
      // Apply an explicit seek from Admin exactly once.
      pendingSeekKey = ''
      vibePlayer.seekTo(target, true)
      setConnection('In sync')
      return
    }
    // Event-driven playback: do NOT auto-seek or nudge playback rate during
    // steady-state listening so streams stay smooth with zero buffering loops.
    // Listeners can press Sync anytime to re-align manually.
    const delta = Math.abs(target - state.currentTime)
    setConnection(reconnecting ? 'Reconnecting' : delta >= 4 ? 'Out of sync' : 'In sync')
  } else {
    setConnection('Buffering')
    stalledSince ||= performance.now()
    if (performance.now() - stalledSince > 45000) {
      vibePlayer.pause()
      needTap = true
      setConnection('Tap to resume')
    }
  }
}

export async function resumeRoom() {
  if (suspended) return
  const epoch = generation
  if (performance.now() - lastSync > 15000) await syncRoom()
  if (suspended || epoch !== generation || navigator.onLine === false ||
      performance.now() - lastSync > MAX_SYNC_AGE_MS) return
  const state = vibePlayer.getState()
  const room = get().room
  if (!room?.playing || !room.track) return
  needTap = false
  localPaused = false
  autoPlayedForKey = `${room.id}|${room.track_id}|${room.anchor_ms}|${room.position_ms}|1`
  stalledSince = 0
  if (state.currentTrack?.id !== room.track_id) return align()
  set({ connection: 'Synchronizing' })
  const target = room.mode === 'together'
    ? togetherTarget(room, performance.now(), togetherSyncDelayMs)
    : roomPosition(room, performance.now())
  return vibePlayer.togglePlayPause(true, target)
}

function receive(data, start) {
  const prev = get().room
  if (prev && (data.id !== prev.id || prev.revision > data.revision ||
      (prev.revision === data.revision && start < prev.requested))) return
  const trackChanged = !prev || prev.track_id !== data.track_id
  const playChanged = !prev || prev.playing !== data.playing
  const timelineChanged = !prev || prev.anchor_ms !== data.anchor_ms || prev.position_ms !== data.position_ms
  if (!prev || prev.host_id !== data.host_id || trackChanged || playChanged || timelineChanged) {
    finishing = false
    stalledSince = 0
    autoPlayedForKey = ''
    localPaused = false
    if (prev && !trackChanged && prev.playing && data.playing && timelineChanged) {
      pendingSeekKey = `${data.id}|${data.track_id}|${data.anchor_ms}|${data.position_ms}|1`
    } else if (!data.playing || trackChanged) {
      pendingSeekKey = ''
    }
  }
  if (trackChanged || (prev && prev.playing && !data.playing) || (prev && !prev.playing && data.playing)) {
    needTap = false
  }
  reconnecting = false
  lastSync = performance.now()
  const room = {
    ...data, requested: start, ...clockSample(prev, start, lastSync, data),
    lyricsVersion: data.track?.lyrics_version,
    track: normalizeVibeTrack(data.track),
    queue: data.queue.map(t => t.unavailable ? t : normalizeVibeTrack(t)),
  }
  if (data.video_quality && data.video_quality !== lastAppliedRoomQuality) {
    lastAppliedRoomQuality = data.video_quality
    vibePlayer.setVideoQuality(data.video_quality, { fromRoom: true })
  }
  if (!prev) vibePlayer.setRoom({
    id: room.id, together: room.mode === 'together', ended, open: () => openMusic('room'),
    interrupt: () => { needTap = true; set({ connection: 'Tap to resume' }) },
    onExternalPause: () => {
      const live = get().room
      if (!live || suspended) return
      if (String(account()) === String(live.host_id) && live.playing && !live.held && !live.waiting) {
        command('pause').catch(() => {})
      } else {
        localPaused = true
        set({ connection: 'Paused here' })
      }
    },
    onExternalPlay: () => {
      const live = get().room
      if (!live || suspended) return
      if (String(account()) === String(live.host_id) && !live.playing && !live.held && !live.waiting) {
        command('play').catch(() => {})
      } else {
        localPaused = false
      }
    },
  })
  set({ room, ...(!prev ? { panel: room.mode === 'together' ? null : { view: 'room' } } : {}) })
  align()
}

export async function deliverTogether() {
  const { room } = get()
  if (room?.mode !== 'together' || !room.waiting) return
  const epoch = generation
  set({ deliveryFailed: false })
  try {
    const result = await useChatStore.getState().sendRoomMessage(room.room_id, togetherMessage(room.id), null, 'text')
    if (!result?.success) throw new Error(result?.error || 'Could not send invitation.')
  } catch (err) {
    if (epoch === generation) {
      set({ deliveryFailed: true })
      toast.error(err.message)
    }
  }
}

export async function startTogether(roomId, trackId, invitation, fromPlayer = false) {
  if (get().busy) return
  if (get().room) return openMusic('room')
  const epoch = generation
  const uid = account()
  const panel = get().panel
  const context = pairContext(roomId)
  const active = () => epoch === generation && uid === account() && get().panel === panel &&
    String(useChatStore.getState().activeRoomId) === String(roomId) && !suspended
  if (!active()) return
  context.chat_present = true
  if (fromPlayer && !invitation) {
    const { currentTrack, currentTime } = vibePlayer.getState()
    if (currentTrack?.id !== trackId || currentTrack.social) {
      throw new Error('The song changed. Choose it again before inviting.')
    }
    const position = Math.floor(currentTime * 1000)
    if (position > 0 && position < (currentTrack.duration_ms || 21600000)) context.position_ms = position
  }
  const start = performance.now()
  set({ busy: true })
  try {
    const data = invitation
      ? await musicApi('/sessions/' + invitation.id, withProviders({ ...context, revision: invitation.revision,
        action: invitation.state === 'joined' ? 'claim' : 'join' }))
      : await musicApi('/sessions', withProviders({ ...context, track_id: trackId }))
    if (data.existing) {
      if (active()) openMusic('invitation', { sid: data.id, together: true, roomId })
      return
    }
    if (!active()) {
      if (uid === account()) musicApi('/sessions/' + data.id, { ...context, chat_present: false,
        action: invitation ? 'hold' : 'end', revision: data.revision }).catch(() => {})
      return
    }
    receive(data, start)
    if (!invitation) await deliverTogether()
  } finally {
    if (epoch === generation) {
      set({ busy: false })
      flushRefresh()
    }
  }
}

export async function startRoom(trackId, sid) {
  if (get().room) return openMusic('room')
  if (get().busy) return
  const epoch = generation
  const user = account()
  const panel = get().panel
  const active = () => epoch === generation && user === account() && get().panel === panel
  set({ busy: true })
  try {
    let start = performance.now()
    let data
    if (sid) {
      const path = '/sessions/' + sid
      data = await musicApi(path, withProviders({}))
      if (!active()) return
      if (data.state === 'invited') {
        start = performance.now()
        data = await musicApi(path, withProviders({ action: 'join', revision: data.revision }))
      }
    } else data = await musicApi('/sessions', withProviders({ track_id: trackId }))
    if (active()) receive(data, start)
  } finally {
    if (epoch === generation) {
      set({ busy: false })
      flushRefresh()
    }
  }
}

// Collapse hints received during a request into one trailing refresh. A hint
// can describe a change committed just after the server read our snapshot.
function flushRefresh() {
  if (get().busy || syncing) return
  if (holdPending && get().room?.mode === 'together') {
    holdPending = false
    command('hold').catch(() => {})
    return
  }
  if (autoReady && !suspended && get().room?.needs_ready) {
    autoReady = false
    command('ready').catch(() => {})
    return
  }
  if (!refreshPending && !suspended) autoReady = false
  if (refreshPending && !syncing && !get().busy) syncRoom()
}

export async function syncRoom() {
  const { room, busy } = get()
  if (!room || suspended) return
  if (room.mode === 'together' && !inTogetherChat(room)) return
  if (busy || syncing) {
    refreshPending = true
    return
  }
  refreshPending = false
  syncing = true
  const epoch = generation
  const start = performance.now()
  try {
    const data = await musicApi('/sessions/' + room.id,
      withProviders({ ...scoped(room), ...(inTogetherChat(room) ? { chat_present: true } : {}) }))
    if (epoch === generation && data.state === 'joined') receive(data, start)
  } catch (err) {
    if (epoch !== generation) return
    if ([401, 403, 404, 410].includes(err.status)) {
      disconnect()
      toast(room.mode === 'together' && err.status === 404 ? 'Vibe Together ended' : err.message)
    } else {
      reconnecting = true
      set({ connection: 'Reconnecting' })
    }
  } finally {
    if (epoch === generation) {
      syncing = false
      flushRefresh()
    }
  }
}

export async function command(action, params = {}) {
  const { room, busy } = get()
  if (!room || busy) throw new Error('Wait for the room to sync.')
  const epoch = generation
  const path = '/sessions/' + room.id
  if (room.mode === 'together' && suspended && !['hold','leave','end'].includes(action)) {
    throw new Error('Return to the original chat to use Vibe Together.')
  }
  const send = revision => musicApi(path, withProviders({ ...params, ...scoped(room), action, revision,
    control_version: room.control_version,
    ...(inTogetherChat(room) && !['hold', 'leave', 'end'].includes(action) ? { chat_present: true } : {}) }))
  let start = performance.now()
  set({ busy: true })
  try {
    let data
    try {
      data = await send(room.revision)
    } catch (error) {
      const directExit = room.mode === 'together' && ['hold', 'leave'].includes(action)
      if (epoch !== generation || error.status !== 409 || (!directExit && !['play', 'pause', 'seek'].includes(action))) throw error
      const latest = await musicApi(path,
        withProviders({ ...scoped(room), ...(inTogetherChat(room) ? { chat_present: true } : {}) }))
      if (epoch !== generation || (!directExit && !canRetryTransport(action, room, latest))) throw error
      start = performance.now()
      data = await send(latest.revision)
    }
    if (epoch !== generation) return
    if (data.state !== 'joined') disconnect()
    else {
      if (action === 'ready') needTap = false
      receive(data, start)
    }
  } catch (err) {
    if (epoch === generation) {
      if (room.mode === 'together' && ['leave', 'end'].includes(action) && [401,403,404,410].includes(err.status)) {
        disconnect()
        return
      }
      if (action === 'leave' && !err.status) {
        disconnect()
        toast('Left locally. Presence will time out.')
        return
      }
      refreshPending = true
    }
    throw err
  } finally {
    if (epoch === generation) {
      set({ busy: false })
      flushRefresh()
    }
  }
}

export function monitorRoom() {
  let timeout
  let hint
  const schedule = () => {
    const channel = useChatStore.getState().supabaseUserChannel
    const privateLive = channel?.state === 'joined' && channel?.private
    timeout = setTimeout(() => {
      if (navigator.onLine !== false) syncRoom()
      schedule()
    }, get().room?.mode === 'together' ? (privateLive ? 4000 : 2000)
      : document.hidden ? 24000 : privateLive ? 16000 : 5000)
  }
  const wake = () => {
    clearTimeout(hint)
    hint = setTimeout(syncRoom, 120)
  }
  const foreground = () => {
    if (!document.hidden) wake()
  }
  const timer = setInterval(align, 900)
  schedule()
  window.addEventListener('online', wake)
  window.addEventListener('jdlx:music-changed', wake)
  document.addEventListener('visibilitychange', foreground)
  return () => {
    refreshPending = false
    clearInterval(timer)
    clearTimeout(timeout)
    clearTimeout(hint)
    window.removeEventListener('online', wake)
    window.removeEventListener('jdlx:music-changed', wake)
    document.removeEventListener('visibilitychange', foreground)
  }
}

export function suspendRoom(value, away = false, smooth = false) {
  const { room } = get()
  const direct = room?.mode === 'together'
  const returning = suspended && !value
  const leaving = !suspended && value
  suspended = value
  vibePlayer.setSocialSuspended(value, smooth)
  if (direct) {
    set({ away, ...(value ? { panel: null } : {}) })
    if (leaving) {
      leftChat = smooth && away
      autoReady = false
      holdPending = true
      flushRefresh()
    } else if (returning) {
      autoReady = leftChat && smooth && entryPlayback(account(), room.room_id)
      if (!autoReady) needTap = true
      leftChat = false
    } else if (!smooth) {
      leftChat = false
    }
  }
  if (value && room) {
    lastSync = -Infinity
    set({ connection: 'Interrupted' })
  } else if (!value) syncRoom()
}
