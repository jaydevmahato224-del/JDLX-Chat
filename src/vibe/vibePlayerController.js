/**
 * Centralized, isolated singleton audio playback controller for JDLX Vibe.
 *
 * Guarantees:
 * - Strictly ONE HTMLAudioElement instance exists across the app.
 * - Online streaming only (no downloads, no offline playback, no persistent
 *   audio file caching in localStorage/IndexedDB/Service Worker).
 * - In-flight request deduplication prevents repeated `/stream` token calls.
 * - Short-lived signed URLs stay strictly in memory and refresh once on expiry
 *   or stream error, restoring the exact seek position.
 * - Stops immediately and wipes references on `jdlx:chat-session-expired`.
 *
 * Kept React-free with injectable dependencies so Node unit tests can verify
 * every state transition cleanly.
 */

import { isIOSDevice } from '../utils/iosPlatformHelpers.js'

const STREAM_REUSE_MARGIN_MS = 25_000
const STREAM_RESUME_MARGIN_MS = 10_000
const PREV_RESTART_THRESHOLD_S = 3

const INITIAL_STATE = Object.freeze({
  queue: [],
  currentIndex: -1,
  currentTrack: null,
  status: 'idle', // idle | loading | buffering | playing | paused | error
  currentTime: 0,
  duration: 0,
  error: null,
  offline: false,
  isRefreshingUrl: false,
  sheetOpen: false,
})

function defaultCreateAudio() {
  if (typeof Audio === 'undefined') return null
  const audio = new Audio()
  // Allow only necessary temporary buffering during active playback; avoid
  // pre-fetching audio bytes when idle and never advertise download controls.
  audio.preload = 'none'
  try {
    audio.setAttribute('controlslist', 'nodownload noplaybackrate')
  } catch {
    /* ignore unsupported attribute */
  }
  return audio
}

function defaultGetOnline() {
  if (typeof navigator === 'undefined') return true
  return navigator.onLine !== false
}

function isIOSHomeScreenApp() {
  return isIOSDevice() && (
    navigator.standalone === true ||
    (typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)')?.matches)
  )
}

export class VibePlayerController {
  constructor({
    createAudio = defaultCreateAudio,
    requestStream = null,
    getOnline = defaultGetOnline,
    now = () => Date.now(),
    addWindowListener = (evt, fn) => {
      if (typeof window !== 'undefined') window.addEventListener(evt, fn)
    },
    removeWindowListener = (evt, fn) => {
      if (typeof window !== 'undefined') window.removeEventListener(evt, fn)
    },
    getMediaSession = () => (typeof navigator !== 'undefined' ? navigator.mediaSession || null : null),
  } = {}) {
    this._createAudio = createAudio
    this._requestStream = requestStream
    this._getOnline = getOnline
    this._now = now
    this._addWindowListener = addWindowListener
    this._removeWindowListener = removeWindowListener
    this._getMediaSession = getMediaSession

    this._audio = null
    this._audioBound = false
    this._listeners = new Set()
    this._streamCache = new Map() // trackId -> { url, expiresAtMs, durationMs }
    this._inFlightStream = new Map() // trackId -> Promise<streamInfo>
    this._playToken = 0
    this._refreshedForAttempt = new Set()
    this._pendingSeekSeconds = null
    this._activeUrlExpiresAtMs = 0
    this._socialSuspended = false
    this._fadeTimer = null
    this._roomVolume = 1
    this._beforeStatus = null
    this._windowListenersBound = false
    this._state = { ...INITIAL_STATE, offline: !this._getOnline() }

    this._onOnline = () => this._handleOnline()
    this._onOffline = () => this._handleOffline()
    this._onSessionExpired = () => {
      this._parked = null
      this._clearRoomAudio()
      this._room = null
      this.stopAndReset()
    }
    this._bindWindowListeners()
  }

  _setRequestStream(fn, authorize) {
    this._requestStream = fn
    this._authorize = authorize
  }

  _bindWindowListeners() {
    if (this._windowListenersBound) return
    this._windowListenersBound = true
    this._addWindowListener('online', this._onOnline)
    this._addWindowListener('offline', this._onOffline)
    this._addWindowListener('jdlx:chat-session-expired', this._onSessionExpired)
  }

  destroy() {
    this.stopAndReset()
    if (this._windowListenersBound) {
      this._windowListenersBound = false
      this._removeWindowListener('online', this._onOnline)
      this._removeWindowListener('offline', this._onOffline)
      this._removeWindowListener('jdlx:chat-session-expired', this._onSessionExpired)
    }
    this._listeners.clear()
  }

  getState() {
    return this._state
  }

  subscribe(listener) {
    this._listeners.add(listener)
    return () => this._listeners.delete(listener)
  }

  _emit(patch) {
    this._state = { ...this._state, ...patch }
    this._listeners.forEach((fn) => {
      try {
        fn(this._state)
      } catch {
        /* isolate subscriber errors */
      }
    })
  }

  _ensureAudio() {
    if (!this._audio) {
      this._audio = this._createAudio()
    }
    if (this._audio && !this._audioBound) {
      this._audioBound = true
      try {
        this._audio.preload = 'none'
        this._audio.setAttribute?.('controlslist', 'nodownload noplaybackrate')
      } catch {
        /* ignore unsupported attribute */
      }
      this._audio.addEventListener('loadedmetadata', () => this._onLoadedMetadata())
      this._audio.addEventListener('timeupdate', () => this._onTimeUpdate())
      this._audio.addEventListener('durationchange', () => this._onDurationChange())
      this._audio.addEventListener('waiting', () => {
        if (this._state.currentTrack && this._state.status === 'playing') {
          this._emit({ status: 'buffering' })
        }
      })
      this._audio.addEventListener('playing', () => {
        if (this._state.offline || (this._socialSuspended && this._state.currentTrack?.social)) {
          this.pause()
          return
        }
        if (this._audio.paused) return
        if (this._room?.together) this._ramp(this._roomVolume, 400)
        if (this._state.currentTrack) {
          this._emit({ status: 'playing', error: null, isRefreshingUrl: false })
        }
      })
      this._audio.addEventListener('pause', () => {
        if (
          this._state.currentTrack &&
          this._state.status !== 'idle' &&
          this._state.status !== 'loading' &&
          this._state.status !== 'error'
        ) {
          this._emit({ status: 'paused' })
        }
      })
      this._audio.addEventListener('ended', () => this._onEnded())
      this._audio.addEventListener('error', () => {
        this._handleAudioError()
      })
    }
    return this._audio
  }

  _syncMediaSession(track) {
    // On iOS Home Screen apps, custom MediaMetadata can make a Now Playing
    // tap reopen a different installed web app. Let WebKit supply the app
    // identity and read the track label from the audio element instead.
    if (this._room?.together) track = { title: 'Vibe Together', artist_name: 'JDLX Vibe' }
    const useElementTitle = isIOSHomeScreenApp()
    if (useElementTitle) {
      this._audio.title = [track.title, track.artist_name, 'JDLX Chat'].filter(Boolean).join(' · ')
    }
    const ms = this._getMediaSession()
    if (!ms) return
    try {
      if (useElementTitle) {
        ms.metadata = null
      } else if (typeof MediaMetadata !== 'undefined') {
        ms.metadata = new MediaMetadata({
          title: track.title,
          artist: track.artist_name || 'JDLX Vibe',
          album: 'JDLX Vibe',
          artwork: track.cover_url ? [{ src: track.cover_url, sizes: '512x512' }] : [],
        })
      }
    } catch {
      /* Metadata support is independent of playback controls. */
    }
    try {
      ms.setActionHandler?.('play', () => this.togglePlayPause())
      ms.setActionHandler?.('pause', () => {
        if (this._room) this._room.interrupt()
        this.pause()
      })
      ms.setActionHandler?.('previoustrack', () => this.playPrevious())
      ms.setActionHandler?.('nexttrack', () => this.playNext())
      ms.setActionHandler?.('seekto', (details) => {
        if (typeof details?.seekTime === 'number') this.seekTo(details.seekTime)
      })
    } catch {
      /* MediaSession unavailable */
    }
  }

  _onLoadedMetadata() {
    const audio = this._audio
    if (!audio) return
    const dur = Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : this._state.duration
    if (this._pendingSeekSeconds !== null) {
      const target = dur > 0
        ? Math.max(0, Math.min(dur, this._pendingSeekSeconds))
        : Math.max(0, this._pendingSeekSeconds)
      this._pendingSeekSeconds = null
      try {
        audio.currentTime = target
      } catch {
        /* ignore seek error before seekable */
      }
      this._emit({ duration: dur, currentTime: target })
      return
    }
    this._emit({ duration: dur })
  }

  _onTimeUpdate() {
    const audio = this._audio
    // A queued timeupdate from removing src must not overwrite a restored position.
    if (!audio?.src || !this._state.currentTrack || this._pendingSeekSeconds !== null) return
    const nextTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0
    if (Math.abs(nextTime - this._state.currentTime) >= 0.25) {
      this._emit({ currentTime: nextTime })
    }
  }

  _onDurationChange() {
    const audio = this._audio
    if (!audio) return
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      this._emit({ duration: audio.duration })
    }
  }

  _queueSnapshot() {
    const { currentTrack, currentIndex, currentTime, duration, queue } = this._state
    return { currentTrack, currentIndex, currentTime, duration, queue }
  }

  closeStatus(id) {
    const context = this._state.currentTrack?.social
    if (context?.use !== 'status' || context.subject !== id) return
    const previous = this._beforeStatus
    this.stopAndReset()
    if (previous) this._emit({ ...previous, status: previous.currentTrack ? 'paused' : 'idle' })
  }

  // Some mobile engines keep volume under hardware control. Always run the
  // pause callback, even if the media element rejects a volume change.
  _ramp(target, duration, done) {
    clearInterval(this._fadeTimer)
    const audio = this._audio
    const from = audio?.volume
    if (!Number.isFinite(from) || from === target) return done?.()
    const started = this._now()
    this._fadeTimer = setInterval(() => {
      const t = Math.min(1, Math.max(0, (this._now() - started) / duration))
      try { audio.volume = from + (target - from) * t * t * (3 - 2 * t) } catch { /* hardware volume */ }
      if (t >= 1) {
        clearInterval(this._fadeTimer)
        done?.()
      }
    }, 16)
  }

  _prepareRoomAudio(audio) {
    if (!this._room?.together || !audio) return
    clearInterval(this._fadeTimer)
    audio.muted = Boolean(this._room.muted)
    try { audio.volume = 0 } catch { /* hardware volume */ }
  }

  muteRoom(value) {
    if (!this._room?.together) return
    this._room.muted = Boolean(value)
    if (this._audio) this._audio.muted = Boolean(value)
  }

  _clearRoomAudio() {
    clearInterval(this._fadeTimer)
    if (!this._room?.together || !this._audio) return
    this._audio.pause()
    this._audio.muted = false
    try { this._audio.volume = this._roomVolume } catch { /* hardware volume */ }
    const ms = this._getMediaSession()
    if (ms) { try { ms.metadata = null } catch { /* optional */ } }
  }

  setSocialSuspended(value, fade = false) {
    if (!value && !this._socialSuspended) return
    this._socialSuspended = Boolean(value)
    if (this._room?.together) {
      clearInterval(this._fadeTimer)
      if (!value && this._state.status === 'playing') this.pause()
    }
    if (value && this._state.currentTrack?.social) {
      // Invalidate a pending authorization even if the player still looks paused.
      this._gestureRetryUntil = 0
      if (fade && this._room?.together && this._state.status === 'playing') {
        this._playToken++
        return this._ramp(0, 280, () => this.pause())
      }
      this.pause()
    }
  }

  // Listen Together owns transport only while joined. Keep the local queue
  // parked and restore it paused without requesting any audio on exit.
  setRoom(room) {
    if (room) {
      if (this._room) return
      this._parked = this._beforeStatus || this._queueSnapshot()
      this.stopAndReset()
      this._room = room
      if (room.together) this._roomVolume = this._audio?.volume ?? 1
    } else if (this._room) {
      this._clearRoomAudio()
      this._room = null
      this.stopAndReset()
      if (this._parked) this._emit({ ...this._parked, status: this._parked.currentTrack ? 'paused' : 'idle' })
      this._parked = null
    }
  }

  setRate(rate = 1) {
    if (this._audio && this._audio.playbackRate !== rate) {
      try { this._audio.playbackRate = rate } catch { /* unsupported */ }
    }
  }

  _onEnded() {
    if (this._room) {
      this._emit({ status: 'paused' })
      this._room.ended()
      return
    }
    if (this._state.currentIndex + 1 < this._state.queue.length) {
      this.playNext()
      return
    }
    this._emit({ status: 'paused', currentTime: 0 })
    if (this._audio) {
      try {
        this._audio.currentTime = 0
      } catch {
        /* ignore */
      }
    }
  }

  _handleOffline() {
    // A signed URL or audio.play() can resolve after the network comes back.
    this._playToken += 1
    this._inFlightStream.clear()
    this._gestureRetryUntil = 0
    this.setRate()
    try { this._audio?.pause() } catch { /* unsupported */ }
    this._emit({
      offline: true,
      isRefreshingUrl: false,
      status: this._state.currentTrack ? 'paused' : 'idle',
      error: this._state.currentTrack
        ? 'You are offline. Online streaming needs an internet connection.'
        : null,
    })
  }

  _handleOnline() {
    const hadOfflineErr = this._state.offline
    this._emit({
      offline: false,
      error: hadOfflineErr ? null : this._state.error,
    })
  }

  _streamKey(trackId) {
    const social = this._state.currentTrack?.social
    return social ? JSON.stringify([trackId, social.use, social.subject]) : trackId
  }

  async _fetchSignedStream(trackId, { forceRefresh = false } = {}) {
    const social = this._state.currentTrack?.social
    const key = this._streamKey(trackId)
    if (!forceRefresh) {
      const cached = this._streamCache.get(key)
      if (cached && cached.expiresAtMs - this._now() > STREAM_REUSE_MARGIN_MS) {
        if (social) await this._authorize(trackId, social)
        return cached
      }
    } else {
      this._streamCache.delete(key)
    }

    const inFlight = this._inFlightStream.get(key)
    if (inFlight) return inFlight

    if (typeof this._requestStream !== 'function') {
      throw new Error('Streaming service is not initialized.')
    }

    const promise = Promise.resolve()
      .then(() => this._requestStream(trackId, { social }))
      .then((info) => {
        if (this._inFlightStream.get(key) === promise) this._streamCache.set(key, info)
        return info
      })
      .finally(() => {
        if (this._inFlightStream.get(key) === promise) {
          this._inFlightStream.delete(key)
        }
      })

    this._inFlightStream.set(key, promise)
    return promise
  }

  async _handleAudioError() {
    const track = this._state.currentTrack
    if (!track) return
    if (this._state.status === 'paused' && track.social) {
      this._activeUrlExpiresAtMs = 0
      this._streamCache.delete(this._streamKey(track.id))
      return
    }
    const token = this._playToken
    if (!this._getOnline()) {
      this._handleOffline()
      return
    }
    // Attempt exactly ONE automatic refresh of an expired/rejected signed URL.
    if (!this._refreshedForAttempt.has(track.id)) {
      this._refreshedForAttempt.add(track.id)
      const resumeAt = Math.max(0, this._state.currentTime || 0)
      this._emit({ status: 'loading', isRefreshingUrl: true, error: null })
      try {
        const fresh = await this._fetchSignedStream(track.id, { forceRefresh: true })
        if (token !== this._playToken) return
        await this._loadAndPlay(track, fresh, resumeAt, token)
        return
      } catch (err) {
        if (token !== this._playToken) return
        this._emit({
          status: 'error',
          isRefreshingUrl: false,
          error: err?.message || 'Could not refresh audio stream. Tap retry.',
        })
        return
      }
    }

    this._streamCache.delete(this._streamKey(track.id))
    this._emit({
      status: 'error',
      isRefreshingUrl: false,
      error: 'Unable to play this track right now. Check your connection and retry.',
    })
  }

  async _loadAndPlay(track, streamInfo, startSeconds, token, startAt = null) {
    const audio = this._ensureAudio()
    if (!audio) {
      throw new Error('Audio playback is not supported on this device.')
    }
    this._activeUrlExpiresAtMs = streamInfo.expiresAtMs || 0
    this._gestureRetryUntil = 0
    this._pendingSeekSeconds = startSeconds > 0 ? startSeconds : null

    const knownDuration =
      typeof streamInfo.durationMs === 'number' && streamInfo.durationMs > 0
        ? streamInfo.durationMs / 1000
        : typeof track.duration_ms === 'number' && track.duration_ms > 0
          ? track.duration_ms / 1000
          : 0

    audio.src = streamInfo.url
    try {
      audio.load?.()
    } catch {
      /* ignore */
    }
    this._syncMediaSession(track)
    this._prepareRoomAudio(audio)
    this._emit({
      duration: knownDuration || this._state.duration,
      currentTime: startSeconds > 0 ? startSeconds : 0,
      isRefreshingUrl: false,
    })

    // Load the authorized recording during the lead-in. A lock, room switch,
    // pause or newer track invalidates this start even if the timer fires late.
    if (startAt !== null && this._room?.together) {
      const delay = startAt - performance.now()
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, Math.ceil(delay)))
      if (token !== this._playToken || this._socialSuspended || !this._getOnline()) return
      const late = (performance.now() - startAt) / 1000
      if (late > .1) {
        const position = startSeconds + late
        if (this._pendingSeekSeconds !== null || !audio.readyState) this._pendingSeekSeconds = position
        else try { audio.currentTime = position } catch { this._pendingSeekSeconds = position }
      }
    }

    try {
      const maybePromise = audio.play()
      if (maybePromise && typeof maybePromise.then === 'function') {
        await maybePromise
      }
      if (token !== this._playToken) return
      this._emit({ status: 'playing', error: null, isRefreshingUrl: false })
    } catch (err) {
      if (token !== this._playToken) return
      if (err?.name === 'NotAllowedError') {
        // A direct second tap can reuse a just-authorized source synchronously
        // on browsers that discard activation during the stream request.
        this._gestureRetryUntil = this._now() + 8000
        this._emit({
          status: 'paused',
          error: 'Tap play to start streaming.',
          isRefreshingUrl: false,
        })
        return
      }
      if (err?.name === 'AbortError') return
      this._emit({
        status: 'error',
        error: err?.message || 'Playback interrupted. Tap retry.',
        isRefreshingUrl: false,
      })
    }
  }

  setSheetOpen(open) {
    this._emit({ sheetOpen: Boolean(open) })
  }

  async playTrack(track, queue = null, { startSeconds = 0, startAt = null } = {}) {
    if (this._room && track?.social?.subject !== this._room.id) return this._room.open()
    if (!track?.id || (track.social && this._socialSuspended)) return
    if (track.social?.use === 'status') this._beforeStatus ||= this._queueSnapshot()
    else this._beforeStatus = null
    this.setRate()
    this._activeUrlExpiresAtMs = 0
    const nextQueue = Array.isArray(queue) && queue.length > 0
      ? queue.filter((item) => item && item.id)
      : this._state.queue.some((item) => item.id === track.id)
        ? this._state.queue
        : [track, ...this._state.queue]
    const nextIndex = nextQueue.findIndex((item) => item.id === track.id)

    this._playToken += 1
    const token = this._playToken
    this._refreshedForAttempt.delete(track.id)

    const knownDur =
      typeof track.duration_ms === 'number' && track.duration_ms > 0 ? track.duration_ms / 1000 : 0

    if (!this._getOnline()) {
      this._audio?.pause()
      this._emit({
        queue: nextQueue,
        currentIndex: nextIndex,
        currentTrack: track,
        duration: knownDur,
        currentTime: startSeconds,
        offline: true,
        status: 'paused',
        error: 'You are offline. Online streaming needs an internet connection.',
      })
      return
    }

    this._emit({
      queue: nextQueue,
      currentIndex: nextIndex,
      currentTrack: track,
      duration: knownDur,
      currentTime: startSeconds,
      status: 'loading',
      error: null,
      offline: false,
    })

    // Pause any existing playback on the single shared audio instance immediately.
    if (this._audio) {
      try {
        this._audio.pause()
      } catch {
        /* ignore */
      }
    }

    try {
      const streamInfo = await this._fetchSignedStream(track.id)
      if (token !== this._playToken) return
      await this._loadAndPlay(track, streamInfo, startSeconds, token, startAt)
    } catch (err) {
      if (token !== this._playToken) return
      this._emit({
        status: 'error',
        isRefreshingUrl: false,
        error: err?.message || 'Could not start streaming this track.',
      })
    }
  }

  pause() {
    clearInterval(this._fadeTimer)
    this._playToken += 1
    this.setRate()
    try {
      this._audio?.pause()
    } catch {
      /* ignore */
    }
    this._emit({ status: this._state.currentTrack ? 'paused' : 'idle', isRefreshingUrl: false })
  }

  async togglePlayPause(fromRoom = false, roomPosition = null) {
    if (this._room && !fromRoom) return this._room.open()
    const track = this._state.currentTrack
    if (!track || (track.social && this._socialSuspended)) return
    if (this._state.status === 'playing' || this._state.status === 'buffering') {
      this.pause()
      return
    }
    if (!this._getOnline()) {
      this._handleOffline()
      return
    }
    const audio = this._audio
    const target = fromRoom && Number.isFinite(roomPosition)
      ? Math.max(0, roomPosition) : Math.max(0, this._state.currentTime || 0)
    const needsFreshUrl =
      !audio?.src ||
      this._state.status === 'error' ||
      this._activeUrlExpiresAtMs - this._now() <= STREAM_RESUME_MARGIN_MS
    if (needsFreshUrl) {
      await this.playTrack(track, this._state.queue, { startSeconds: target })
      return
    }
    this._playToken += 1
    const token = this._playToken
    if (track.social && !fromRoom && !(this._gestureRetryUntil > this._now())) {
      try {
        await this._authorize(track.id, track.social)
      } catch (err) {
        if (token === this._playToken) this._emit({ status: 'error', error: err.message })
        return
      }
      if (token !== this._playToken) return
    }
    if (fromRoom && Math.abs(audio.currentTime - target) > 0.25) {
      try { audio.currentTime = target } catch { this._pendingSeekSeconds = target }
    }
    this._prepareRoomAudio(audio)
    try {
      const maybePromise = audio.play()
      if (maybePromise && typeof maybePromise.then === 'function') {
        await maybePromise
      }
      if (token !== this._playToken) return
      this._emit({ status: 'playing', error: null })
    } catch (err) {
      if (token !== this._playToken) return
      if (err?.name === 'AbortError') return
      await this.playTrack(track, this._state.queue, { startSeconds: target })
    }
  }

  async seekTo(targetSeconds, fromRoom = false) {
    if (this._room && !fromRoom) return this._room.open()
    const track = this._state.currentTrack
    if (!track) return
    const dur = this._state.duration || 0
    const raw = Number(targetSeconds)
    if (!Number.isFinite(raw)) return
    const clamped = dur > 0 ? Math.max(0, Math.min(dur, raw)) : Math.max(0, raw)
    this._emit({ currentTime: clamped })

    const audio = this._audio
    if (!audio?.src || this._activeUrlExpiresAtMs - this._now() <= STREAM_RESUME_MARGIN_MS) {
      if (!this._getOnline()) {
        this._handleOffline()
        return
      }
      this._pendingSeekSeconds = clamped
      await this.playTrack(track, this._state.queue, { startSeconds: clamped })
      return
    }
    try {
      audio.currentTime = clamped
    } catch {
      this._pendingSeekSeconds = clamped
    }
  }

  playNext() {
    const { queue, currentIndex } = this._state
    if (!queue.length) return
    const nextIdx = currentIndex + 1
    if (nextIdx < queue.length) {
      this.playTrack(queue[nextIdx], queue)
    }
  }

  playPrevious() {
    const { queue, currentIndex, currentTime } = this._state
    if (!queue.length) return
    if (currentTime > PREV_RESTART_THRESHOLD_S) {
      this.seekTo(0)
      return
    }
    const prevIdx = currentIndex - 1
    if (prevIdx >= 0) {
      this.playTrack(queue[prevIdx], queue)
    } else {
      this.seekTo(0)
    }
  }

  retryCurrent() {
    const track = this._state.currentTrack
    if (!track) return
    this._streamCache.delete(this._streamKey(track.id))
    this._refreshedForAttempt.delete(track.id)
    this.playTrack(track, this._state.queue, {
      startSeconds: Math.max(0, this._state.currentTime || 0),
    })
  }

  enqueueTrack(track) {
    if (this._room) return this._room.open()
    if (!track?.id) return
    const exists = this._state.queue.some((item) => item.id === track.id)
    if (exists) return
    const nextQueue = [...this._state.queue, track]
    this._emit({ queue: nextQueue })
  }

  removeFromQueue(trackId) {
    const idx = this._state.queue.findIndex((item) => item.id === trackId)
    if (idx === -1) return
    const nextQueue = this._state.queue.filter((item) => item.id !== trackId)
    if (this._state.currentTrack?.id === trackId) {
      if (nextQueue.length === 0) {
        this.stopAndReset()
        return
      }
      const nextIdx = Math.min(idx, nextQueue.length - 1)
      this.playTrack(nextQueue[nextIdx], nextQueue)
      return
    }
    const adjustedIndex = idx < this._state.currentIndex
      ? this._state.currentIndex - 1
      : this._state.currentIndex
    this._emit({ queue: nextQueue, currentIndex: adjustedIndex })
  }

  clearQueue() {
    this.stopAndReset()
  }

  stopAndReset() {
    clearInterval(this._fadeTimer)
    this._beforeStatus = null
    this.setRate()
    this._playToken += 1
    this._pendingSeekSeconds = null
    this._activeUrlExpiresAtMs = 0
    this._gestureRetryUntil = 0
    this._refreshedForAttempt.clear()
    this._streamCache.clear()
    this._inFlightStream.clear()
    if (this._audio) {
      try {
        this._audio.pause()
        this._audio.removeAttribute('title')
        this._audio.removeAttribute('src')
        this._audio.load?.()
      } catch {
        /* ignore */
      }
    }
    this._emit({
      ...INITIAL_STATE,
      offline: !this._getOnline(),
    })
  }
}

export const vibePlayer = new VibePlayerController()
