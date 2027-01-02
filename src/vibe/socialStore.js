import { acceptsTrack, vibeProviders } from './vibeProviders'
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
let manualSyncPending = false
let holdPending = false
let autoReady = false
let leftChat = false
const playbackKey = room => JSON.stringify([room.id, room.track_id, room.anchor_ms, room.position_ms])
const scoped = room => room.mode === 'together' ? pairContext(room.room_id) : {}
const withProviders = body => {
  const providers = vibeProviders(useChatStore.getState().featureFlags)
  return providers ? { ...body, providers } : body
}

// Keep room membership and queue positions intact when a provider is disabled.
// Recheck late responses too, since they may predate the latest flag refresh.
function restrictRoom(room, providers) {
  const track = acceptsTrack(providers, room.track) ? room.track : null
  const queue = room.queue.map(item => item.unavailable || acceptsTrack(providers, item)
    ? item : { id: item.id, unavailable: true })
  return { ...room, track, queue, lyricsVersion: track ? room.lyricsVersion : undefined }
}

export function applyPlaybackProviders(providers) {
  vibePlayer.setPlaybackProviders(providers)
  const { room } = get()
  if (!room) return
  set({ room: restrictRoom(room, providers) })
  return syncRoom()
}
// Server-side same-chat gate proof: only claim chat presence while this
// device is actually viewing the session's original direct chat.
const inTogetherChat = room => room?.mode === 'together' &&
  String(useChatStore.getState().activeRoomId) === String(room.room_id)

export function muteTogether() {
  const muted = !vibePlayer.getState().streamMuted
  vibePlayer.muteRoom(muted)
  set({ muted })
}

export async function setRoomVideoQuality(quality) {
  const room = get().room
  const admin = room?.mode === 'together' && String(account()) === String(room.host_id)
  vibePlayer.setVideoQuality(quality, { fromRoom: admin })
  if (!admin) return
  if (room.waiting || room.held || suspended) return
  try {
    await command('quality', { quality })
    if (get().room?.id === room.id) lastAppliedRoomQuality = quality
  } catch (err) {
    // Older backends may not recognize the additive quality action yet;
    // local quality control still works seamlessly without surfacing an error.
    if (err?.status !== 400) {
      toast.error?.(err?.message || 'Could not update room quality.')
    }
  }
}

export async function manualSyncRoom() {
  const { room } = get()
  if (!room || suspended || (room.mode === 'together' && !inTogetherChat(room))) return
  // Consume this request once, on the next successful poll. A pending poll
  // already calls align(), so a second transport command here can undo it.
  manualSyncPending = true
  set({ connection: 'Synchronizing' })
  await syncRoom()
}

function disconnect() {
  generation++
  manualSyncPending = false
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

function align(manual = false) {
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
  if (!room.playing || !room.track || stale || room.held || room.waiting) {
    if (stale) autoPlayedForKey = ''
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
  const playKey = playbackKey(room)
  if (manual) {
    needTap = localPaused = false
    autoPlayedForKey = ''
    stalledSince = 0
    pendingSeekKey = same && ['playing', 'loading', 'buffering'].includes(state.status) ? playKey : ''
  }
  const isYouTube = room.track?.playback_provider === 'youtube'
  const playNew = (startSeconds, startAt = null) => {
    const track = { ...room.track, social: { use: 'listen', subject: room.id, ...scoped(room) } }
    vibePlayer.playTrack(track, [track], { startSeconds, startAt: isYouTube ? null : startAt })
  }
  const lagMs = direct ? togetherSyncDelayMs : 0
  const delay = room.anchor_ms + lagMs - (performance.now() + room.offset)
  if (direct && delay > 0) {
    // Keep the same video running through the lead-in of a seek or native
    // Play. A different track must stop before the scheduled start.
    if (!same) {
      if (!isYouTube && !needTap) playNew(room.position_ms / 1000, room.anchor_ms + lagMs - room.offset)
      else if (state.currentTrack && state.status !== 'paused') vibePlayer.pause()
    }
    setConnection('Starting together')
    scheduledStart = setTimeout(() => align(manual), Math.ceil(delay))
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
    if (autoPlayedForKey !== playKey) {
      autoPlayedForKey = playKey
      pendingSeekKey = ''
      playNew(target, direct ? now : null)
    }
    return
  }
  if (state.error && !manual) {
    needTap = true
    setConnection('Tap to resume')
  } else if (state.status === 'paused' || state.status === 'error') {
    if (localPaused) {
      setConnection('Paused here')
    } else if (autoPlayedForKey !== playKey) {
      // Trigger play ONCE per server play/seek/resume event; avoid hammering
      // the player every 900ms if autoplay was blocked or buffering is slow.
      autoPlayedForKey = playKey
      pendingSeekKey = ''
      setConnection('Synchronizing')
      return vibePlayer.togglePlayPause(true, target)
    } else {
      setConnection('Tap to resume')
    }
  } else if (state.status === 'playing') {
    autoPlayedForKey = playKey
    stalledSince = 0
    localPaused = false
    vibePlayer.setRate(1)
    if (pendingSeekKey === playKey) {
      // Apply a host seek or listener Sync only once the player is ready.
      pendingSeekKey = ''
      vibePlayer.seekTo(target, true)
      setConnection('In sync')
      if (manual) toast.success?.('Synced', { id: 'vibe-manual-sync', duration: 1500 })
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
  const room = get().room
  if (!room?.playing || !room.track || room.held || room.waiting) return
  if (room.mode === 'together' && !inTogetherChat(room)) return
  const { status, currentTrack } = vibePlayer.getState()
  if (currentTrack?.id === room.track_id && ['loading', 'buffering', 'playing'].includes(status)) return
  return align(true)
}

function receive(data, start, polled = false) {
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
      pendingSeekKey = playbackKey(data)
    } else if (!data.playing || trackChanged) {
      pendingSeekKey = ''
    }
  }
  if (trackChanged || (prev && prev.playing && !data.playing) || (prev && !prev.playing && data.playing)) {
    needTap = false
  }
  reconnecting = false
  lastSync = performance.now()
  const room = restrictRoom({
    ...data, requested: start, ...clockSample(prev, start, lastSync, data),
    lyricsVersion: data.track?.lyrics_version,
    track: normalizeVibeTrack(data.track),
    queue: data.queue.map(t => t.unavailable ? t : normalizeVibeTrack(t)).filter(Boolean),
  }, vibeProviders(useChatStore.getState().featureFlags))
  if (!prev) vibePlayer.setRoom({
    id: room.id, together: room.mode === 'together', ended, open: () => openMusic('room'),
    interrupt: () => { needTap = true; set({ connection: 'Tap to resume' }) },
    onExternalPause: () => {
      const live = get().room
      if (!live?.playing || live.held || live.waiting || suspended) return
      if (String(account()) === String(live.host_id)) {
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
  if (data.video_quality && data.video_quality !== lastAppliedRoomQuality) {
    lastAppliedRoomQuality = data.video_quality
    vibePlayer.setVideoQuality(data.video_quality, { fromRoom: true })
  }
  set({ room, ...(!prev ? {
    muted: room.mode === 'together' && vibePlayer.getState().streamMuted,
    panel: room.mode === 'together' ? null : { view: 'room' },
  } : {}) })
  const manual = polled && manualSyncPending
  if (manual) manualSyncPending = false
  align(manual)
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
    if (epoch !== generation) return
    if (data.state === 'joined') receive(data, start, true)
    else if (data.state === 'ended' || data.state === 'left') disconnect()
  } catch (err) {
    if (epoch !== generation) return
    if ([401, 403, 404, 410].includes(err.status)) {
      disconnect()
      toast(room.mode === 'together' && err.status === 404 ? 'Vibe Together ended' : err.message)
    } else {
      manualSyncPending = false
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
      const directExit = room.mode === 'together' && ['hold', 'leave', 'end'].includes(action)
      if (epoch !== generation || error.status !== 409 || (!directExit && !['play', 'pause', 'seek'].includes(action))) throw error
      const latest = await musicApi(path,
        withProviders({ ...scoped(room), ...(inTogetherChat(room) ? { chat_present: true } : {}) }))
      if (action === 'end' && (latest.id !== room.id || latest.state !== 'joined' ||
          latest.host_id !== room.host_id || latest.control_version !== room.control_version ||
          String(account()) !== String(latest.host_id))) throw error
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
    manualSyncPending = false
    lastSync = -Infinity
    set({ connection: 'Interrupted' })
  } else if (!value) syncRoom()
}
