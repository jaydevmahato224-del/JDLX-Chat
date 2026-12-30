import { buildAccountPrefKey } from '../utils/accountPrefsStorage.js'

const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(id)
const keyFor = uid => String(uid ?? '').trim() ? buildAccountPrefKey('jdlx_vibe_resume_v1', uid) : null
const MAX_QUEUE = 50 // one authenticated catalogue lookup
const changed = 'jdlx:vibe-draft'

export function readVibeDraft(uid) {
  const key = keyFor(uid)
  if (!key) return null
  try {
    const draft = JSON.parse(localStorage.getItem(key))
    if (validId(draft?.id) && Number.isSafeInteger(draft.seconds) && draft.seconds > 0 &&
        Array.isArray(draft.ids) && draft.ids.length <= MAX_QUEUE && draft.ids.every(validId) &&
        draft.ids.includes(draft.id)) {
      return { id: draft.id, seconds: draft.seconds, ids: [...new Set(draft.ids)] }
    }
  } catch { /* private browsing or a damaged record */ }
  return null
}

function write(uid, draft) {
  const key = keyFor(uid)
  if (!key) return
  try {
    if (draft) localStorage.setItem(key, JSON.stringify(draft))
    else localStorage.removeItem(key)
    window.dispatchEvent(new CustomEvent(changed, { detail: { key, cleared: !draft } }))
  } catch { /* storage is optional */ }
}

export function clearVibeDraft(uid, id = null) {
  const draft = readVibeDraft(uid)
  if (!draft) return
  if (!id || id === draft.id) write(uid, null)
  else if (draft.ids.includes(id)) write(uid, { ...draft, ids: draft.ids.filter(item => item !== id) })
}

export function subscribeVibeDraft(uid, sync, win = window) {
  const key = keyFor(uid)
  const update = event => {
    if (event.type === 'storage') {
      if (!event.key || event.key === key) sync(!event.newValue)
    } else if (event.detail?.key === key) sync(event.detail.cleared)
  }
  win.addEventListener(changed, update)
  win.addEventListener('storage', update)
  return () => {
    win.removeEventListener(changed, update)
    win.removeEventListener('storage', update)
  }
}

// Rehydrate only from currently playable catalogue entries. Neither a signed
// URL nor a social context is ever stored or accepted from localStorage.
export function resolveVibeDraft(draft, tracks) {
  if (!draft) return null
  const available = new Map(tracks.filter(track => !track.social).map(track => [track.id, track]))
  const track = available.get(draft.id)
  if (!track || (track.duration_ms > 0 && draft.seconds >= track.duration_ms / 1000 - 2)) return null
  return { track, seconds: draft.seconds, queue: draft.ids.map(id => available.get(id)).filter(Boolean) }
}

function queueIds({ currentTrack, queue, currentIndex }) {
  // Keep the next songs first, then use remaining capacity for Previous.
  const start = Math.max(0, Math.min(currentIndex, queue.length - MAX_QUEUE))
  const ids = queue.slice(start, start + MAX_QUEUE).filter(t => !t?.social && validId(t?.id)).map(t => t.id)
  if (!ids.includes(currentTrack.id)) ids.unshift(currentTrack.id)
  return [...new Set(ids)].slice(0, MAX_QUEUE)
}

export function bindVibeDraft(uid, player, win = window) {
  if (!keyFor(uid)) return
  let session, lastQueue, lastSeconds, lastStatus, lastId
  let dismissedSession
  // Clearing history or dismissing a card in another tab must also survive
  // the next progress event from an already playing song.
  const stopListening = subscribeVibeDraft(uid, cleared => {
    if (lastId && cleared) dismissedSession = session
  }, win)
  const discardCurrent = () => {
    const id = lastId
    lastId = null
    if (id && readVibeDraft(uid)?.id === id) write(uid, null)
  }
  const watch = (state, flush = false) => {
    const { currentTrack: track, status, currentTime, duration, playSession, queue } = state
    if (!track || track.social || !validId(track.id)) {
      if (!track && lastId && !player.hasParkedQueue()) discardCurrent()
      lastId = null
      lastQueue = null
      return
    }
    // A failed request or a paused, unplayed selection cannot replace a draft.
    if (!playSession || playSession === dismissedSession) return
    // A seek or temporary stall can still be buffering when the app closes.
    // Only flush a session which has already reached playback.
    const stalled = flush && session === playSession && (status === 'buffering' || status === 'loading')
    if (status !== 'playing' && status !== 'paused' && !stalled) return
    const seconds = Math.floor(currentTime)
    if (!Number.isSafeInteger(seconds) || seconds < 0) return
    if (session !== playSession) {
      if (status !== 'playing') {
        // End of queue resets the play session and position together.
        if (lastId === track.id && seconds === 0) discardCurrent()
        return
      }
      session = playSession
      lastQueue = null
    }
    const finished = duration > 0 && currentTime >= duration - 2
    const elapsed = seconds - lastSeconds
    if (queue === lastQueue && status === lastStatus) {
      if (!elapsed && (!finished || !lastId)) return
      if (!flush && !finished && lastId && status === 'playing' && elapsed > 0 && elapsed < 3) return
    }
    lastQueue = queue
    lastStatus = status
    lastSeconds = seconds
    lastId = track.id
    if (!seconds || finished) {
      discardCurrent()
      return
    }
    write(uid, { id: track.id, seconds, ids: queueIds(state) })
  }
  const flush = () => watch(player.getState(), true)
  const hidden = () => { if (win.document.hidden) flush() }
  const unsubscribe = player.subscribe(watch)
  win.addEventListener('pagehide', flush)
  win.document.addEventListener('pause', flush)
  win.document.addEventListener('visibilitychange', hidden)
  return () => {
    unsubscribe()
    stopListening()
    win.removeEventListener('pagehide', flush)
    win.document.removeEventListener('pause', flush)
    win.document.removeEventListener('visibilitychange', hidden)
  }
}
