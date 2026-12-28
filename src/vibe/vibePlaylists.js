import { buildAccountPrefKey } from '../utils/accountPrefsStorage.js'

// Keep only playlist metadata and catalogue track IDs on this device.
// Never persist track objects, media URLs, room details or chat references.
export const MAX_PLAYLISTS = 30
export const MAX_PLAYLIST_NAME = 48
export const MAX_PLAYLIST_TRACKS = 100

export const PLAYLIST_ACCENTS = Object.freeze([
  { id: 'gold', label: 'Gold', from: '#facc15', to: '#f59e0b' },
  { id: 'rose', label: 'Rose', from: '#fb7185', to: '#e11d48' },
  { id: 'ocean', label: 'Ocean', from: '#38bdf8', to: '#2563eb' },
  { id: 'mint', label: 'Mint', from: '#34d399', to: '#059669' },
  { id: 'violet', label: 'Violet', from: '#a78bfa', to: '#7c3aed' },
  { id: 'sunset', label: 'Sunset', from: '#fb923c', to: '#db2777' },
])

const ACCENT_IDS = new Set(PLAYLIST_ACCENTS.map(item => item.id))
const validTrackId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(id)
const validPlaylistId = id => typeof id === 'string' && /^pl_[a-zA-Z0-9_-]{6,48}$/.test(id)
const cleanName = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_PLAYLIST_NAME) : ''
const cleanAccent = value => ACCENT_IDS.has(value) ? value : 'gold'
const keyFor = uid => uid && String(uid).trim() ? buildAccountPrefKey('jdlx_vibe_playlists_v1', uid) : null

const STORAGE_EVENT = 'jdlx:vibe-playlists'
const OPEN_EVENT = 'jdlx:vibe-playlists-open'
const STATE_EVENT = 'jdlx:vibe-playlists-state'

export function getPlaylistAccent(accentId) {
  return PLAYLIST_ACCENTS.find(item => item.id === accentId) || PLAYLIST_ACCENTS[0]
}

function makePlaylistId() {
  const bytes = globalThis.crypto?.randomUUID?.().replace(/-/g, '').slice(0, 16)
  if (bytes) return `pl_${bytes}`
  return `pl_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
}

function normalise(raw) {
  if (!Array.isArray(raw)) return []
  const playlists = []
  const seenIds = new Set()
  for (const item of raw) {
    const id = item?.id
    const name = cleanName(item?.name)
    if (!validPlaylistId(id) || seenIds.has(id) || !name) continue
    seenIds.add(id)
    const trackIds = []
    const seenTracks = new Set()
    if (Array.isArray(item?.trackIds)) {
      for (const tid of item.trackIds) {
        if (!validTrackId(tid) || seenTracks.has(tid)) continue
        seenTracks.add(tid)
        trackIds.push(tid)
        if (trackIds.length >= MAX_PLAYLIST_TRACKS) break
      }
    }
    const updatedAt = Number.isSafeInteger(item?.updatedAt) && item.updatedAt > 0 ? item.updatedAt : 0
    playlists.push({
      id,
      name,
      accent: cleanAccent(item?.accent),
      trackIds,
      updatedAt,
    })
    if (playlists.length >= MAX_PLAYLISTS) break
  }
  return playlists.sort((a, b) => b.updatedAt - a.updatedAt)
}

export function readVibePlaylists(uid) {
  const key = keyFor(uid)
  try {
    if (key) return normalise(JSON.parse(localStorage.getItem(key)))
  } catch { /* private browsing or corrupt data */ }
  return []
}

function write(uid, playlists) {
  const key = keyFor(uid)
  if (!key) return false
  try {
    if (!playlists.length) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(playlists))
  } catch {
    return false
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent?.(new CustomEvent(STORAGE_EVENT, { detail: key }))
  }
  return true
}

export function subscribeVibePlaylists(uid, sync) {
  if (typeof window === 'undefined') return () => {}
  const key = keyFor(uid)
  const onChange = e => { if (e.detail === key) sync() }
  const onStorage = e => { if (!e.key || e.key === key) sync() }
  window.addEventListener(STORAGE_EVENT, onChange)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(STORAGE_EVENT, onChange)
    window.removeEventListener('storage', onStorage)
  }
}

export function createVibePlaylist(uid, { name, accent = 'gold', initialTrackId = null } = {}) {
  const key = keyFor(uid)
  if (!key) return { ok: false, error: 'Sign in to create playlists.' }
  const trimmed = cleanName(name)
  if (!trimmed) return { ok: false, error: 'Enter a playlist name.' }
  const current = readVibePlaylists(uid)
  if (current.length >= MAX_PLAYLISTS) {
    return { ok: false, error: 'Playlist limit reached. Delete an unused playlist first.' }
  }
  const trackIds = validTrackId(initialTrackId) ? [initialTrackId] : []
  const playlist = {
    id: makePlaylistId(),
    name: trimmed,
    accent: cleanAccent(accent),
    trackIds,
    updatedAt: Date.now(),
  }
  if (!write(uid, [playlist, ...current])) {
    return { ok: false, error: 'Could not save playlist on this device.' }
  }
  return { ok: true, playlist }
}

export function renameVibePlaylist(uid, playlistId, { name, accent } = {}) {
  const trimmed = cleanName(name)
  if (!trimmed) return { ok: false, error: 'Enter a playlist name.' }
  const current = readVibePlaylists(uid)
  const idx = current.findIndex(item => item.id === playlistId)
  if (idx === -1) return { ok: false, error: 'Playlist not found.' }
  const updated = {
    ...current[idx],
    name: trimmed,
    accent: accent ? cleanAccent(accent) : current[idx].accent,
    updatedAt: Date.now(),
  }
  const next = [updated, ...current.filter(item => item.id !== playlistId)]
  if (!write(uid, next)) return { ok: false, error: 'Could not update playlist on this device.' }
  return { ok: true, playlist: updated }
}

export function deleteVibePlaylist(uid, playlistId) {
  const current = readVibePlaylists(uid)
  const next = current.filter(item => item.id !== playlistId)
  if (next.length === current.length) return { ok: false, error: 'Playlist not found.' }
  if (!write(uid, next)) return { ok: false, error: 'Could not delete playlist on this device.' }
  return { ok: true }
}

export function addTrackToPlaylist(uid, playlistId, trackId) {
  if (!validTrackId(trackId)) return { ok: false, error: 'Invalid song.' }
  const current = readVibePlaylists(uid)
  const target = current.find(item => item.id === playlistId)
  if (!target) return { ok: false, error: 'Playlist not found.' }
  if (target.trackIds.includes(trackId)) return { ok: true, added: false, playlist: target }
  if (target.trackIds.length >= MAX_PLAYLIST_TRACKS) {
    return { ok: false, error: 'This playlist is full. Remove a song to add another.' }
  }
  const updated = { ...target, trackIds: [...target.trackIds, trackId], updatedAt: Date.now() }
  const next = [updated, ...current.filter(item => item.id !== playlistId)]
  if (!write(uid, next)) return { ok: false, error: 'Could not update playlist on this device.' }
  return { ok: true, added: true, playlist: updated }
}

export function removeTrackFromPlaylist(uid, playlistId, trackId) {
  const current = readVibePlaylists(uid)
  const target = current.find(item => item.id === playlistId)
  if (!target) return { ok: false, error: 'Playlist not found.' }
  if (!target.trackIds.includes(trackId)) return { ok: true, removed: false, playlist: target }
  const updated = { ...target, trackIds: target.trackIds.filter(id => id !== trackId), updatedAt: Date.now() }
  const next = [updated, ...current.filter(item => item.id !== playlistId)]
  if (!write(uid, next)) return { ok: false, error: 'Could not update playlist on this device.' }
  return { ok: true, removed: true, playlist: updated }
}

export function toggleTrackInPlaylist(uid, playlistId, trackId) {
  const current = readVibePlaylists(uid)
  const target = current.find(item => item.id === playlistId)
  if (!target) return { ok: false, error: 'Playlist not found.' }
  if (target.trackIds.includes(trackId)) {
    const res = removeTrackFromPlaylist(uid, playlistId, trackId)
    return res.ok ? { ...res, added: false } : res
  }
  return addTrackToPlaylist(uid, playlistId, trackId)
}

export function requestOpenVibePlaylists(detail = {}) {
  if (typeof window === 'undefined') return
  window.dispatchEvent?.(new CustomEvent(OPEN_EVENT, { detail }))
}

export function subscribeOpenVibePlaylists(listener) {
  if (typeof window === 'undefined') return () => {}
  const handler = e => listener(e?.detail || {})
  window.addEventListener(OPEN_EVENT, handler)
  return () => window.removeEventListener(OPEN_EVENT, handler)
}

export function notifyVibePlaylistsState(open) {
  if (typeof window === 'undefined') return
  window.dispatchEvent?.(new CustomEvent(STATE_EVENT, { detail: { open: Boolean(open) } }))
}

export function subscribeVibePlaylistsState(listener) {
  if (typeof window === 'undefined') return () => {}
  const handler = e => listener(Boolean(e?.detail?.open))
  window.addEventListener(STATE_EVENT, handler)
  return () => window.removeEventListener(STATE_EVENT, handler)
}
