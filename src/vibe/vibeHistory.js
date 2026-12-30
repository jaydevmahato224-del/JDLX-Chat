import { buildAccountPrefKey } from '../utils/accountPrefsStorage.js'
import { clearVibeDraft } from './vibeDraft.js'

// Keep only catalogue IDs, play frequency and submitted searches on this device.
// Never persist track objects, media URLs, room details or chat references.
const MAX_PLAYS = 250
const MAX_SEARCHES = 12
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(id)
const keyFor = uid => uid && String(uid).trim() ? buildAccountPrefKey('jdlx_vibe_history_v1', uid) : null
const cleanQuery = text => typeof text === 'string' ? text.trim().slice(0, 80) : ''
const eventName = 'jdlx:vibe-history'
const counted = new WeakSet()

function normalise(raw) {
  const plays = []
  const searches = []
  const seen = new Set()
  if (Array.isArray(raw?.plays)) {
    for (const item of raw.plays) {
      if (!validId(item?.id) || seen.has(item.id) || !Number.isSafeInteger(item.plays) || item.plays < 1) continue
      seen.add(item.id)
      plays.push({ id: item.id, plays: item.plays })
      if (plays.length >= MAX_PLAYS) break
    }
  }
  if (Array.isArray(raw?.searches)) {
    for (const value of raw.searches) {
      const text = cleanQuery(value)
      if (!text || searches.some(term => term.toLowerCase() === text.toLowerCase())) continue
      searches.push(text)
      if (searches.length >= MAX_SEARCHES) break
    }
  }
  return { plays, searches }
}

export function readVibeHistory(uid) {
  const key = keyFor(uid)
  try {
    if (key) return normalise(JSON.parse(localStorage.getItem(key)))
  } catch { /* private browsing or corrupt data */ }
  return normalise()
}

function update(uid, change) {
  const key = keyFor(uid)
  if (!key) return false
  const history = readVibeHistory(uid)
  change(history)
  try {
    if (!history.plays.length && !history.searches.length) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(history))
  } catch { return false }
  window.dispatchEvent?.(new CustomEvent(eventName, { detail: key }))
  return true
}

export function subscribeVibeHistory(uid, sync) {
  const key = keyFor(uid)
  const onChange = e => { if (e.detail === key) sync() }
  const onStorage = e => { if (!e.key || e.key === key) sync() }
  window.addEventListener(eventName, onChange)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(eventName, onChange)
    window.removeEventListener('storage', onStorage)
  }
}

export function recordVibePlay(uid, { currentTrack, status, playSession }) {
  if (status !== 'playing' || !playSession || counted.has(playSession) || !uid) return
  counted.add(playSession)
  const id = currentTrack?.id
  if (!validId(id) || (currentTrack.social && currentTrack.social.use !== 'listen')) return
  update(uid, history => {
    const previous = history.plays.find(item => item.id === id)
    const plays = Math.min(Number.MAX_SAFE_INTEGER, (previous?.plays || 0) + 1)
    history.plays = [{ id, plays }, ...history.plays.filter(item => item.id !== id)].slice(0, MAX_PLAYS)
  })
}

export function historyTrackIds(plays, section) {
  // Stable sort preserves latest-first order for equally popular tracks.
  if (section !== 'most' && section !== 'home') return plays.slice(0, 50).map(item => item.id)
  const most = [...plays].sort((a, b) => b.plays - a.plays)
  // Include older favourites as well as recent listens in one catalogue request.
  const ordered = section === 'home' ? [...plays.slice(0, 25), ...most] : most
  return [...new Set(ordered.map(item => item.id))].slice(0, 50)
}

export function clearVibePlays(uid, id = null) {
  clearVibeDraft(uid, id)
  return update(uid, history => {
    history.plays = id === null ? [] : history.plays.filter(item => item.id !== id)
  })
}

export function saveVibeSearch(uid, value) {
  const term = cleanQuery(value)
  if (!term) return
  update(uid, history => {
    history.searches = [term, ...history.searches.filter(q => q.toLowerCase() !== term.toLowerCase())]
      .slice(0, MAX_SEARCHES)
  })
}

export function removeVibeSearch(uid, term) {
  return update(uid, history => {
    history.searches = term == null ? [] : history.searches.filter(q => q !== term)
  })
}
