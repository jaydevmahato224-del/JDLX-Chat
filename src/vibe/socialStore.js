import { create } from 'zustand'
import toast from 'react-hot-toast'
import { useChatStore } from '../store/useChatStore'
import { buildAccountPrefKey } from '../utils/accountPrefsStorage'
import { vibePlayer } from './useVibePlayerStore'
import { musicApi, normalizeVibeTrack } from './vibeApi'
import { canRetryTransport, clockSample, driftCorrection, roomPosition } from './socialCore'

const initial = { panel: null, room: null, connection: '', busy: false, profileVersion: 0 }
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
  set({ panel: view ? { ...options, view } : null })
}

export function closeMusic() {
  const back = get().panel?.back
  set({ panel: back || null })
}

export function profileChanged() {
  set({ profileVersion: get().profileVersion + 1 })
  useChatStore.getState().fetchMoodState()
}

const seekThreshold = Math.max(0.6, Math.min(4, Number(import.meta.env.VITE_VIBE_DRIFT_SECONDS) || 1.2))
const MAX_SYNC_AGE_MS = 35000
let generation = 0
let syncing = false
let refreshPending = false
let finishing = false
let needTap = false
let lastSync = 0
let lastAligned = 0
let stalledSince = 0
let suspended = false
let reconnecting = false

function disconnect() {
  generation++
  syncing = refreshPending = finishing = needTap = reconnecting = false
  lastSync = lastAligned = stalledSince = 0
  vibePlayer.setRoom(null)
  set({ room: null, busy: false, connection: '', panel: null })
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
  if (!room || suspended) return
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
  const stale = !navigator.onLine || performance.now() - lastSync > MAX_SYNC_AGE_MS
  if (!room.playing || !room.track || stale) {
    if (state.status !== 'paused' && state.currentTrack) vibePlayer.pause()
    if (!room.track || !same) {
      if (state.currentTrack) vibePlayer.stopAndReset()
    }
    if (!room.track) setConnection('Track unavailable')
    else if (stale) setConnection('Reconnecting')
    else setConnection('Paused')
    return
  }
  if (finishing) {
    if (state.status === 'playing') vibePlayer.pause()
    setConnection('Waiting for next song')
    return
  }
  if (needTap) {
    setConnection('Tap to resume')
    return
  }
  const target = roomPosition(room, performance.now())
  if (room.track.duration_ms && target * 1000 >= room.track.duration_ms) {
    ended()
    return
  }
  if (!same) {
    setConnection('Synchronizing')
    const track = { ...room.track, social: { use: 'listen', subject: room.id } }
    vibePlayer.playTrack(track, [track], { startSeconds: target })
    return
  }
  if (state.error) {
    needTap = true
    setConnection('Tap to resume')
  } else if (state.status === 'paused') {
    setConnection('Synchronizing')
    vibePlayer.togglePlayPause(true, target)
  } else if (state.status === 'playing') {
    stalledSince = 0
    const delta = target - state.currentTime
    const { seek, rate } = driftCorrection(delta, seekThreshold)
    vibePlayer.setRate(rate)
    if (seek && performance.now() - lastAligned > 1600) {
      lastAligned = performance.now()
      vibePlayer.seekTo(target, true)
    }
    setConnection(reconnecting ? 'Reconnecting' : seek ? 'Synchronizing' : 'In sync')
  } else {
    setConnection('Buffering')
    stalledSince ||= performance.now()
    if (performance.now() - stalledSince > 18000) {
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
  if (suspended || epoch !== generation || !navigator.onLine ||
      performance.now() - lastSync > MAX_SYNC_AGE_MS) return
  const state = vibePlayer.getState()
  const room = get().room
  if (!needTap || !room?.playing || !room.track) return
  needTap = false
  stalledSince = 0
  if (state.currentTrack?.id !== room.track_id) return align()
  set({ connection: 'Synchronizing' })
  return vibePlayer.togglePlayPause(true, roomPosition(room, performance.now()))
}

function receive(data, start) {
  const prev = get().room
  if (prev && (data.id !== prev.id || prev.revision > data.revision ||
      (prev.revision === data.revision && start < prev.requested))) return
  if (!prev || prev.host_id !== data.host_id || prev.track_id !== data.track_id || prev.anchor_ms !== data.anchor_ms || !data.playing) {
    finishing = false
    stalledSince = 0
  }
  if (prev && prev.track_id !== data.track_id) needTap = false
  reconnecting = false
  lastSync = performance.now()
  const room = {
    ...data, requested: start, ...clockSample(prev, start, lastSync, data),
    track: normalizeVibeTrack(data.track),
    queue: data.queue.map(t => t.unavailable ? t : normalizeVibeTrack(t)),
  }
  if (!prev) vibePlayer.setRoom({
    id: room.id, ended, open: () => openMusic('room'),
    interrupt: () => { needTap = true; set({ connection: 'Tap to resume' }) },
  })
  set({ room, ...(!prev ? { panel: { view: 'room' } } : {}) })
  align()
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
      data = await musicApi(path, {})
      if (!active()) return
      if (data.state === 'invited') {
        start = performance.now()
        data = await musicApi(path, { action: 'join', revision: data.revision })
      }
    } else data = await musicApi('/sessions', { track_id: trackId })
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
  if (refreshPending && !syncing && !get().busy) syncRoom()
}

export async function syncRoom() {
  const { room, busy } = get()
  if (!room || suspended) return
  if (busy || syncing) {
    refreshPending = true
    return
  }
  refreshPending = false
  syncing = true
  const epoch = generation
  const start = performance.now()
  try {
    const data = await musicApi('/sessions/' + room.id, {})
    if (epoch === generation && data.state === 'joined') receive(data, start)
  } catch (err) {
    if (epoch !== generation) return
    if ([401, 403, 404, 410].includes(err.status)) {
      disconnect()
      toast(err.message)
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
  const send = revision => musicApi(path, { ...params, action, revision })
  let start = performance.now()
  set({ busy: true })
  try {
    let data
    try {
      data = await send(room.revision)
    } catch (error) {
      if (epoch !== generation || error.status !== 409 || !['play', 'pause', 'seek'].includes(action)) throw error
      const latest = await musicApi(path, {})
      if (epoch !== generation || !canRetryTransport(action, room, latest)) throw error
      start = performance.now()
      data = await send(latest.revision)
    }
    if (epoch !== generation) return
    if (data.state !== 'joined') disconnect()
    else receive(data, start)
  } catch (err) {
    if (epoch === generation) {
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
      if (navigator.onLine) syncRoom()
      schedule()
    }, document.hidden ? 24000 : privateLive ? 16000 : 5000)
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

export function suspendRoom(value) {
  suspended = value
  vibePlayer.setSocialSuspended(value)
  if (value && get().room) {
    lastSync = -Infinity
    set({ connection: 'Interrupted' })
  } else if (!value) syncRoom()
}
