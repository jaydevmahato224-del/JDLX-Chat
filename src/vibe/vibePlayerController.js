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

import { acceptsTrack } from './vibeProviders.js'
import { isIOSDevice } from '../utils/iosPlatformHelpers.js'
import {
  YouTubePlayerAdapter,
  isValidYouTubeVideoId,
  normalizeQualityReport,
  normalizeYouTubeQuality,
  stepDownYouTubeQuality,
} from './youtubePlayerAdapter.js'

const STREAM_REUSE_MARGIN_MS = 25_000
const STREAM_RESUME_MARGIN_MS = 10_000
const PREV_RESTART_THRESHOLD_S = 3
const YOUTUBE_PROGRESS_INTERVAL_MS = 500
const YOUTUBE_AUTOPLAY_CHECK_MS = 4500
const YOUTUBE_CONTAINER_WAIT_MS = 2000
const YOUTUBE_BUFFER_DOWNGRADE_MS = 3500
const YOUTUBE_BUFFER_WINDOW_MS = 20_000
const YOUTUBE_DOWNGRADE_COOLDOWN_MS = 10_000
const FADE_IN_START_MS = 750
const FADE_IN_RESUME_MS = 550
const FADE_OUT_PAUSE_MS = 200
const FADE_OUT_CHANGE_MS = 180
const FADE_ROOM_MS = 400
const STREAM_PREFS_STORAGE_KEY = 'jdlx_vibe_stream_prefs_v1'
export const VIBE_PLAYBACK_SPEEDS = Object.freeze([0.75, 1, 1.25, 1.5])

function normalizePlaybackSpeed(value) {
  const num = Number(value)
  return VIBE_PLAYBACK_SPEEDS.includes(num) ? num : 1
}

function readStreamPrefs(getStorage) {
  const defaults = {
    videoQuality: 'auto',
    autoQualityDrop: true,
    dataSaver: false,
    playbackSpeed: 1,
    autoPlayNext: true,
  }
  try {
    const storage = getStorage?.()
    const raw = storage?.getItem?.(STREAM_PREFS_STORAGE_KEY)
    if (!raw) return defaults
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return defaults
    return {
      videoQuality: normalizeYouTubeQuality(parsed.videoQuality),
      autoQualityDrop: parsed.autoQualityDrop !== false,
      dataSaver: Boolean(parsed.dataSaver),
      playbackSpeed: normalizePlaybackSpeed(parsed.playbackSpeed),
      autoPlayNext: parsed.autoPlayNext !== false,
    }
  } catch {
    return defaults
  }
}

function isYouTubeTrack(track) {
  return Boolean(
    track &&
    track.playback_provider === 'youtube' &&
    isValidYouTubeVideoId(track.youtube_video_id)
  )
}

const INITIAL_STATE = Object.freeze({
  queue: [],
  currentIndex: -1,
  currentTrack: null,
  playSession: null,
  status: 'idle', // idle | loading | buffering | playing | paused | error
  fadingToPause: false,
  currentTime: 0,
  duration: 0,
  error: null,
  offline: false,
  isRefreshingUrl: false,
  sheetOpen: false,
  sheetOrigin: null,
  videoQuality: 'auto',
  effectiveQuality: 'auto',
  reportedQuality: null,
  availableQualities: [],
  autoDowngraded: false,
  mutedByAutoplay: false,
  autoQualityDrop: true,
  dataSaver: false,
  playbackSpeed: 1,
  autoPlayNext: true,
  streamMuted: false,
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
    createYouTubeAdapter = (options) => new YouTubePlayerAdapter(options),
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
    getNetworkConnection = () => (typeof navigator !== 'undefined' ? navigator.connection || navigator.mozConnection || navigator.webkitConnection || null : null),
    getStorage = () => (typeof localStorage !== 'undefined' ? localStorage : null),
  } = {}) {
    this._createAudio = createAudio
    this._createYouTubeAdapter = createYouTubeAdapter
    this._requestStream = requestStream
    this._getOnline = getOnline
    this._now = now
    this._addWindowListener = addWindowListener
    this._removeWindowListener = removeWindowListener
    this._getMediaSession = getMediaSession
    this._getNetworkConnection = getNetworkConnection
    this._getStorage = getStorage

    const savedPrefs = readStreamPrefs(this._getStorage)

    this._audio = null
    this._audioBound = false
    this._audioAttached = false
    this._loadedVideoId = null
    this._activeProvider = 'b2' // 'b2' | 'youtube'
    this._youtubeContainer = null
    this._youtube = null
    this._iosFullscreen = false
    this._youtubeProgressTimer = null
    this._youtubeAutoplayTimer = null
    this._youtubeBufferTimer = null
    this._youtubeWaiters = new Set()
    this._youtubeMuted = false
    this._streamMuted = false
    this._autoMutedForPlay = false
    this._autoMuteRetriedForToken = -1
    this._videoQuality = savedPrefs.videoQuality
    this._personalQuality = savedPrefs.videoQuality
    this._autoQualityDrop = savedPrefs.autoQualityDrop
    this._dataSaver = savedPrefs.dataSaver
    this._playbackSpeed = savedPrefs.playbackSpeed
    this._autoPlayNext = savedPrefs.autoPlayNext
    this._effectiveQuality = 'auto'
    this._availableQualities = []
    this._autoDowngraded = false
    this._bufferEvents = []
    this._lastAutoDowngradeAt = 0
    this._listeners = new Set()
    this._providers = null
    this._streamCache = new Map() // trackId -> { url, expiresAtMs, durationMs }
    this._inFlightStream = new Map() // trackId -> Promise<streamInfo>
    this._playToken = 0
    this._refreshedForAttempt = new Set()
    this._pendingSeekSeconds = null
    this._activeUrlExpiresAtMs = 0
    this._socialSuspended = false
    this._fadeTimer = null
    this._ytFadeTimer = null
    this._targetAudioVolume = 1
    this._targetYouTubeVolume = 1
    this._ytVolume = 1
    this._audioFadeInPending = false
    this._youtubeFadeInPending = false
    this._fadingOutToPause = false
    this._pendingChange = null
    this._fadeInDurationMs = FADE_IN_START_MS
    this._roomVolume = 1
    this._beforeStatus = null
    this._windowListenersBound = false
    this._state = {
      ...INITIAL_STATE,
      offline: !this._getOnline(),
      videoQuality: this._videoQuality,
      autoQualityDrop: this._autoQualityDrop,
      dataSaver: this._dataSaver,
      playbackSpeed: this._playbackSpeed,
      autoPlayNext: this._autoPlayNext,
    }

    this._onOnline = () => this._handleOnline()
    this._onOffline = () => this._handleOffline()
    this._onConnectionChange = () => {
      if (this._videoQuality === 'auto' && this._autoQualityDrop) this._refreshAutoQuality()
    }
    this._onSessionExpired = () => {
      this._parked = null
      this._clearRoomAudio()
      this._room = null
      this._videoQuality = this._personalQuality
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
    try {
      this._connection = this._getNetworkConnection?.()
      this._connection?.addEventListener?.('change', this._onConnectionChange)
    } catch { /* connection information is optional */ }
  }

  destroy() {
    this.stopAndReset()
    if (this._windowListenersBound) {
      this._windowListenersBound = false
      this._removeWindowListener('online', this._onOnline)
      this._removeWindowListener('offline', this._onOffline)
      this._removeWindowListener('jdlx:chat-session-expired', this._onSessionExpired)
      this._connection?.removeEventListener?.('change', this._onConnectionChange)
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
    this._state = { ...this._state, ...patch, fadingToPause: this._fadingOutToPause }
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
      this._audio.addEventListener('loadedmetadata', () => {
        if (!this._audioAttached) return
        this._onLoadedMetadata()
      })
      this._audio.addEventListener('timeupdate', () => {
        if (!this._audioAttached) return
        this._onTimeUpdate()
      })
      this._audio.addEventListener('durationchange', () => {
        if (!this._audioAttached) return
        this._onDurationChange()
      })
      this._audio.addEventListener('waiting', () => {
        if (!this._audioAttached) return
        if (this._state.currentTrack && this._state.status === 'playing') {
          this._emit({ status: 'buffering' })
        }
      })
      this._audio.addEventListener('playing', () => {
        if (!this._audioAttached) return
        if (this._state.offline || (this._socialSuspended && this._state.currentTrack?.social)) {
          this.pause()
          return
        }
        if (this._audio.paused || this._fadingOutToPause) return
        if (this._room?.together || this._audioFadeInPending) {
          this._startAudioFadeIn(this._audio)
        }
        if (this._state.currentTrack) {
          this._emit({ status: 'playing', error: null, isRefreshingUrl: false })
        }
      })
      this._audio.addEventListener('pause', () => {
        if (!this._audioAttached) return
        if (
          this._state.currentTrack &&
          this._state.status !== 'idle' &&
          this._state.status !== 'loading' &&
          this._state.status !== 'error'
        ) {
          this._emit({ status: 'paused' })
        }
      })
      this._audio.addEventListener('ended', () => {
        if (!this._audioAttached) return
        this._onEnded()
      })
      this._audio.addEventListener('error', () => {
        if (!this._audioAttached) return
        this._handleAudioError()
      })
    }
    return this._audio
  }

  hasYouTubePlayer() {
    return Boolean(this._loadedVideoId && this._youtube && !this._youtube.isDestroyed?.())
  }

  isIOSFullscreenPlayback() {
    return this._iosFullscreen
  }

  // WebKit's system player owns the PiP control for cross-origin video.
  // YouTube only reads playsinline at creation, so switch on an explicit tap.
  setIOSFullscreenPlayback(enabled) {
    const { currentTrack, status, offline } = this._state
    if (!isIOSDevice() || globalThis.window?.Capacitor?.isNativePlatform?.() ||
        this._room || currentTrack?.social || offline || !this.hasYouTubePlayer() ||
        !this._youtubeContainer || this._iosFullscreen === enabled ||
        !['playing', 'paused', 'buffering'].includes(status)) return false
    return this._reopenYouTube(this._youtubeContainer, true, enabled)
  }

  // Leaving a shared session restores the personal queue paused, without
  // mounting a video. Keep the regular mini controls available until Play.
  usesVideoSurface() {
    const { currentTrack, status, error } = this._state
    return Boolean(isYouTubeTrack(currentTrack) && (status !== 'paused' || error || this.hasYouTubePlayer()))
  }

  setYouTubeContainer(container) {
    if (this._youtubeContainer === container) return
    // Tear down any existing adapter bound to a previous DOM node to prevent
    // duplicate or orphaned iframes.
    if (this._youtube) {
      this._destroyYouTubeAdapter()
    }
    this._youtubeContainer = container || null
    if (this._youtubeContainer) {
      for (const resolve of Array.from(this._youtubeWaiters)) {
        resolve(this._youtubeContainer)
      }
      this._youtubeWaiters.clear()
    }
  }

  // Cross-document iframe moves reload the embed. Transfer the already
  // authorized solo video to a fresh player, keeping one playback session.
  transferYouTubeContainer(from, to, { resume = true, returning = false } = {}) {
    if (!from || !to || this._youtubeContainer !== from || from === to) return false
    if (this._pendingChange) {
      if (!returning) return false
      this._finishTrackChange()
    }
    const { currentTrack } = this._state
    if (!this._loadedVideoId || this._room || currentTrack?.social || !isYouTubeTrack(currentTrack)) {
      // A queue change can still be awaiting its stream response as PiP
      // closes. It must initialize in the main window, never a closed one.
      if (returning) this.setYouTubeContainer(to)
      return false
    }
    return this._reopenYouTube(to, resume)
  }

  _reopenYouTube(to, resume, iosFullscreen = false) {
    const { currentTime, status } = this._state
    const videoId = this._loadedVideoId
    let position = currentTime
    try { position = this._youtube?.getCurrentTime() || currentTime } catch { /* closing window */ }
    const autoplay = resume && !this._state.offline && ['playing', 'buffering', 'loading'].includes(status)
    const token = ++this._playToken
    if (to === this._youtubeContainer) this._destroyYouTubeAdapter()
    else this.setYouTubeContainer(to)
    this._loadedVideoId = videoId
    this._iosFullscreen = iosFullscreen
    const adapter = this._ensureYouTubeAdapter({ keepQuality: true })
    adapter.setMuted(this._youtubeMuted || this._autoMutedForPlay)
    if (autoplay) this._prepareYouTubeFadeIn(adapter, FADE_IN_RESUME_MS)
    this._emit({
      currentTime: position, status: autoplay ? 'loading' : 'paused',
      reportedQuality: null, availableQualities: [], effectiveQuality: this._effectiveQuality,
      autoDowngraded: this._autoDowngraded,
    })
    adapter.load(videoId, { startSeconds: position, autoplay }).then(() => {
      if (token === this._playToken && autoplay && this._state.status === 'loading') {
        this._scheduleYouTubeAutoplayCheck(token)
      }
    }).catch(() => {
      if (token === this._playToken && this._youtube === adapter) {
        this._emit({ status: 'error', error: 'Could not move video. Tap Retry to continue.' })
      }
    })
    return true
  }

  _waitForYouTubeContainer(timeoutMs = YOUTUBE_CONTAINER_WAIT_MS) {
    if (this._youtubeContainer) return Promise.resolve(this._youtubeContainer)
    return new Promise((resolve) => {
      const done = (el) => {
        clearTimeout(timer)
        this._youtubeWaiters.delete(done)
        resolve(el)
      }
      const timer = setTimeout(() => done(null), timeoutMs)
      this._youtubeWaiters.add(done)
    })
  }

  _clearYouTubeTimers() {
    if (this._youtubeProgressTimer) {
      clearInterval(this._youtubeProgressTimer)
      this._youtubeProgressTimer = null
    }
    if (this._youtubeAutoplayTimer) {
      clearTimeout(this._youtubeAutoplayTimer)
      this._youtubeAutoplayTimer = null
    }
    if (this._youtubeBufferTimer) {
      clearTimeout(this._youtubeBufferTimer)
      this._youtubeBufferTimer = null
    }
  }

  _persistStreamPrefs() {
    try {
      const storage = this._getStorage?.()
      storage?.setItem?.(STREAM_PREFS_STORAGE_KEY, JSON.stringify({
        videoQuality: this._personalQuality,
        autoQualityDrop: this._autoQualityDrop,
        dataSaver: this._dataSaver,
        playbackSpeed: this._playbackSpeed,
        autoPlayNext: this._autoPlayNext,
      }))
    } catch { /* ignore private mode / quota errors */ }
  }

  _resolveNetworkInitialQuality() {
    if (this._dataSaver) return 'small'
    if (!this._autoQualityDrop) return 'auto'
    try {
      const conn = this._getNetworkConnection?.()
      if (!conn) return 'auto'
      const type = String(conn.effectiveType || '').toLowerCase()
      const downlink = Number(conn.downlink)
      if (conn.saveData || type === 'slow-2g' || type === '2g') return 'small'
      if (type === '3g' || (Number.isFinite(downlink) && downlink > 0 && downlink < 1.5)) return 'medium'
      if (Number.isFinite(downlink) && downlink >= 1.5 && downlink < 3.5) return 'large'
    } catch { /* ignore */ }
    return 'auto'
  }

  _maybeAutoDowngradeQuality() {
    if (!this._autoQualityDrop || this._activeProvider !== 'youtube' || this._videoQuality !== 'auto') return
    if (!this._youtube || !this._youtube.isReady?.()) return
    const ts = this._now()
    if (this._lastAutoDowngradeAt && ts - this._lastAutoDowngradeAt < YOUTUBE_DOWNGRADE_COOLDOWN_MS) return
    const current = this._effectiveQuality !== 'auto'
      ? this._effectiveQuality
      : this._youtube.getPlaybackQuality?.() || 'large'
    const next = stepDownYouTubeQuality(current)
    if (next === current && current === 'tiny') return
    if (next === this._effectiveQuality && this._autoDowngraded) return
    this._lastAutoDowngradeAt = ts
    this._effectiveQuality = next
    this._autoDowngraded = true
    try { this._youtube.setPlaybackQuality?.(next) } catch { /* ignore */ }
    this._emit({ effectiveQuality: next, autoDowngraded: true })
  }

  setVideoQuality(quality, { fromRoom = false } = {}) {
    const normalized = normalizeYouTubeQuality(quality)
    if (fromRoom && normalized === this._videoQuality && this._autoDowngraded) return
    if (this._youtubeBufferTimer) {
      clearTimeout(this._youtubeBufferTimer)
      this._youtubeBufferTimer = null
    }
    this._bufferEvents = []
    this._lastAutoDowngradeAt = 0
    this._videoQuality = normalized
    const target = normalized === 'auto' ? this._resolveNetworkInitialQuality() : normalized
    const downgraded = normalized === 'auto' && target !== 'auto'
    this._effectiveQuality = target
    this._autoDowngraded = downgraded
    if (this._youtube) {
      try { this._youtube.setPlaybackQuality?.(target) } catch { /* ignore */ }
    }
    if (!fromRoom) {
      this._personalQuality = normalized
      this._persistStreamPrefs()
    }
    this._emit({
      videoQuality: normalized,
      effectiveQuality: target,
      autoDowngraded: downgraded,
    })
  }

  _refreshAutoQuality() {
    if (this._youtubeBufferTimer) {
      clearTimeout(this._youtubeBufferTimer)
      this._youtubeBufferTimer = null
    }
    this._bufferEvents = []
    if (this._videoQuality === 'auto') {
      const target = this._resolveNetworkInitialQuality()
      this._effectiveQuality = target
      this._autoDowngraded = target !== 'auto'
      if (this._youtube) {
        try { this._youtube.setPlaybackQuality?.(target) } catch { /* ignore */ }
      }
    }
    this._emit({
      autoQualityDrop: this._autoQualityDrop,
      dataSaver: this._dataSaver,
      effectiveQuality: this._effectiveQuality,
      autoDowngraded: this._autoDowngraded,
    })
  }

  setAutoQualityDrop(enabled) {
    this._autoQualityDrop = Boolean(enabled)
    this._refreshAutoQuality()
    this._persistStreamPrefs()
  }

  setDataSaver(enabled) {
    this._dataSaver = Boolean(enabled)
    this._refreshAutoQuality()
    this._persistStreamPrefs()
  }

  setPlaybackSpeed(speed) {
    const next = normalizePlaybackSpeed(speed)
    this._playbackSpeed = next
    if (!this._room && this._activeProvider === 'b2' && this._audio) {
      try { this._audio.playbackRate = next } catch { /* unsupported */ }
    }
    this._persistStreamPrefs()
    this._emit({ playbackSpeed: next })
  }

  setAutoPlayNext(enabled) {
    this._autoPlayNext = Boolean(enabled)
    this._persistStreamPrefs()
    this._emit({ autoPlayNext: this._autoPlayNext })
  }

  setStreamMuted(muted) {
    const next = Boolean(muted)
    if (this._room?.together) {
      this.muteRoom(next)
      return
    }
    this._streamMuted = next
    this._youtubeMuted = next
    this._autoMutedForPlay = false
    if (next) {
      if (this._pendingChange) this._finishTrackChange()
      if (this._fadingOutToPause) {
        this._clearFadeTimers()
        this._audioFadeInPending = false
        this._youtubeFadeInPending = false
        if (this._activeProvider === 'youtube') {
          try { this._youtube?.pause() } catch { /* ignore */ }
        } else {
          try { this._audio?.pause() } catch { /* ignore */ }
        }
      } else {
        this._clearFadeTimers()
        this._audioFadeInPending = false
        this._youtubeFadeInPending = false
      }
      this._restoreAudioTargetVolume(this._audio)
      this._restoreYouTubeTargetVolume(this._youtube)
    } else if (this._state.status === 'playing') {
      if (this._activeProvider === 'youtube' && this._youtube && (this._youtubeFadeInPending || this._ytVolume === 0)) {
        this._youtubeFadeInPending = false
        this._rampYouTube(this._youtube, this._targetYouTubeVolume, FADE_IN_RESUME_MS)
      } else if (this._activeProvider !== 'youtube' && this._audio && (this._audioFadeInPending || this._audio.volume === 0)) {
        this._audioFadeInPending = false
        this._ramp(this._targetAudioVolume || 1, FADE_IN_RESUME_MS)
      }
    } else {
      this._audioFadeInPending = false
      this._youtubeFadeInPending = false
      this._restoreAudioTargetVolume(this._audio)
      this._restoreYouTubeTargetVolume(this._youtube)
    }
    if (this._audio) {
      try { this._audio.muted = next } catch { /* ignore */ }
    }
    if (this._youtube) {
      try { this._youtube.setMuted(next) } catch { /* ignore */ }
    }
    this._emit({ streamMuted: next, mutedByAutoplay: false })
  }

  resetStreamPreferences() {
    this._videoQuality = 'auto'
    this._personalQuality = 'auto'
    this._autoQualityDrop = true
    this._dataSaver = false
    this._playbackSpeed = 1
    this._autoPlayNext = true
    this._streamMuted = false
    this._youtubeMuted = Boolean(this._room?.muted)
    this._autoMutedForPlay = false
    this._bufferEvents = []
    this._lastAutoDowngradeAt = 0
    if (this._youtubeBufferTimer) {
      clearTimeout(this._youtubeBufferTimer)
      this._youtubeBufferTimer = null
    }
    const target = this._resolveNetworkInitialQuality()
    this._effectiveQuality = target
    this._autoDowngraded = target !== 'auto'
    if (this._youtube) {
      try { this._youtube.setPlaybackQuality?.(target) } catch { /* ignore */ }
      try { this._youtube.setMuted(Boolean(this._room?.muted)) } catch { /* ignore */ }
    }
    if (this._audio) {
      if (!this._room?.together) {
        try { this._audio.muted = false } catch { /* ignore */ }
      }
      if (!this._room) {
        try { this._audio.playbackRate = 1 } catch { /* ignore */ }
      }
    }
    try { this._getStorage?.()?.removeItem?.(STREAM_PREFS_STORAGE_KEY) } catch { /* ignore */ }
    this._emit({
      videoQuality: 'auto',
      effectiveQuality: target,
      autoDowngraded: this._autoDowngraded,
      autoQualityDrop: true,
      dataSaver: false,
      playbackSpeed: 1,
      autoPlayNext: true,
      streamMuted: Boolean(this._room?.muted),
      mutedByAutoplay: false,
    })
  }

  unmuteAutoplay() {
    const wasAutoMuted = this._autoMutedForPlay
    this._autoMutedForPlay = false
    if (this._youtube) {
      if (wasAutoMuted && !this._youtubeMuted) {
        this._prepareYouTubeFadeIn(this._youtube, FADE_IN_RESUME_MS)
        try { this._youtube.setMuted(false) } catch { /* ignore */ }
        this._startYouTubeFadeIn(this._youtube)
      } else {
        try { this._youtube.setMuted(Boolean(this._youtubeMuted)) } catch { /* ignore */ }
      }
    }
    this._emit({ mutedByAutoplay: false })
  }

  _startYouTubeProgressTimer() {
    if (this._youtubeProgressTimer) return
    this._youtubeProgressTimer = setInterval(() => {
      if (this._activeProvider !== 'youtube' || !this._youtube || !this._state.currentTrack) {
        this._clearYouTubeTimers()
        return
      }
      const nextTime = this._youtube.getCurrentTime()
      const nextDur = this._youtube.getDuration()
      const patch = {}
      if (Math.abs(nextTime - this._state.currentTime) >= 0.25) patch.currentTime = nextTime
      if (nextDur > 0 && Math.abs(nextDur - this._state.duration) >= 0.25) patch.duration = nextDur
      if (Object.keys(patch).length > 0) this._emit(patch)
    }, YOUTUBE_PROGRESS_INTERVAL_MS)
  }

  _scheduleYouTubeAutoplayCheck(token) {
    if (this._youtubeAutoplayTimer) clearTimeout(this._youtubeAutoplayTimer)
    this._youtubeAutoplayTimer = setTimeout(() => {
      this._youtubeAutoplayTimer = null
      if (
        token !== this._playToken ||
        this._activeProvider !== 'youtube' ||
        !this._state.currentTrack
      ) return
      if (this._state.status === 'loading') {
        this._gestureRetryUntil = this._now() + 8000
        this._emit({
          status: 'paused',
          isRefreshingUrl: false,
          error: 'Tap play in the player to start watching.',
        })
      }
    }, YOUTUBE_AUTOPLAY_CHECK_MS)
  }

  _destroyYouTubeAdapter() {
    this._clearYouTubeTimers()
    if (this._activeProvider === 'youtube') this._cancelTrackChange()
    if (this._ytFadeTimer) {
      clearInterval(this._ytFadeTimer)
      this._ytFadeTimer = null
    }
    this._youtubeFadeInPending = false
    this._fadingOutToPause = false
    this._iosFullscreen = false
    const adapter = this._youtube
    this._loadedVideoId = null
    this._youtube = null
    if (adapter) {
      try { adapter.destroy() } catch { /* ignore */ }
    }
  }

  _ensureYouTubeAdapter({ keepQuality = false } = {}) {
    if (this._youtube && !this._youtube.isDestroyed?.()) {
      return this._youtube
    }
    if (!this._youtubeContainer) return null
    const adapter = this._createYouTubeAdapter({
      container: this._youtubeContainer,
      playerVars: { playsinline: this._iosFullscreen ? 0 : 1 },
    })
    const isCurrent = payload => this._youtube === adapter && this._loadedVideoId &&
      (!payload?.videoId || payload.videoId === this._loadedVideoId)
    adapter.on('ready', (payload) => {
      if (!isCurrent(payload)) return
      const dur = adapter.getDuration()
      const levels = Array.isArray(payload?.availableQualities)
        ? payload.availableQualities
        : adapter.getAvailableQualityLevels?.() || []
      if (levels.length > 0) this._availableQualities = levels
      this._emit({
        ...(dur > 0 ? { duration: dur } : {}),
        ...(levels.length > 0 ? { availableQualities: levels } : {}),
      })
    })
    adapter.on('qualitychange', (payload) => {
      if (!isCurrent(payload)) return
      const patch = {}
      if (Array.isArray(payload?.availableQualities) && payload.availableQualities.length > 0) {
        this._availableQualities = payload.availableQualities
        patch.availableQualities = payload.availableQualities
      }
      const report = normalizeQualityReport(payload?.rawQuality ?? payload?.quality)
      patch.reportedQuality = report
      if (this._videoQuality === 'auto' && !this._autoDowngraded) {
        this._effectiveQuality = normalizeYouTubeQuality(report)
        patch.effectiveQuality = this._effectiveQuality
      }
      this._emit(patch)
    })
    adapter.on('buffering', (payload) => {
      if (!isCurrent(payload)) return
      if (this._state.currentTrack && (this._state.status === 'playing' || this._state.status === 'loading')) {
        this._emit({ status: 'buffering' })
      }
      if (this._autoQualityDrop && this._videoQuality === 'auto' && this._state.currentTrack) {
        const ts = this._now()
        this._bufferEvents = [...this._bufferEvents.filter((t) => ts - t < YOUTUBE_BUFFER_WINDOW_MS), ts]
        if (this._bufferEvents.length >= 2) {
          this._maybeAutoDowngradeQuality()
        }
        if (this._youtubeBufferTimer) clearTimeout(this._youtubeBufferTimer)
        this._youtubeBufferTimer = setTimeout(() => {
          this._youtubeBufferTimer = null
          if (this._activeProvider === 'youtube' && this._youtube === adapter && this._state.status === 'buffering') {
            this._maybeAutoDowngradeQuality()
          }
        }, YOUTUBE_BUFFER_DOWNGRADE_MS)
      }
    })
    adapter.on('playing', (payload) => {
      if (!isCurrent(payload)) return
      if (this._fadingOutToPause) return
      if (this._state.offline || (this._socialSuspended && this._state.currentTrack?.social)) {
        this.pause()
        return
      }
      if (this._youtubeAutoplayTimer) {
        clearTimeout(this._youtubeAutoplayTimer)
        this._youtubeAutoplayTimer = null
      }
      if (this._youtubeBufferTimer) {
        clearTimeout(this._youtubeBufferTimer)
        this._youtubeBufferTimer = null
      }
      this._gestureRetryUntil = 0
      if (this._youtubeFadeInPending) this._startYouTubeFadeIn(adapter)
      const dur = adapter.getDuration()
      this._emit({
        status: 'playing',
        error: null,
        isRefreshingUrl: false,
        mutedByAutoplay: this._autoMutedForPlay,
        ...(dur > 0 ? { duration: dur } : {}),
      })
      this._startYouTubeProgressTimer()
      if (payload?.external && this._room?.onExternalPlay) {
        try { this._room.onExternalPlay() } catch { /* ignore */ }
      }
    })
    adapter.on('paused', (payload) => {
      if (!isCurrent(payload)) return
      if (payload?.external && !this._room && !this._fadingOutToPause) {
        // Native iframe controls report Pause after the media has stopped.
        // Prepare silence now so even a native Play fades back in.
        this._captureYouTubeTargetVolume()
        this._cancelTrackChange()
        this._prepareYouTubeFadeIn(adapter, FADE_IN_RESUME_MS)
      }
      if (this._youtubeProgressTimer) {
        clearInterval(this._youtubeProgressTimer)
        this._youtubeProgressTimer = null
      }
      if (this._youtubeBufferTimer) {
        clearTimeout(this._youtubeBufferTimer)
        this._youtubeBufferTimer = null
      }
      if (
        this._state.currentTrack &&
        this._state.status !== 'idle' &&
        this._state.status !== 'error'
      ) {
        this._emit({ status: 'paused', currentTime: adapter.getCurrentTime() })
        if (payload?.external && this._room?.onExternalPause) {
          try { this._room.onExternalPause() } catch { /* ignore */ }
        }
      }
    })
    const handleBlockedStart = (payload) => {
      if (!isCurrent(payload)) return
      if (this._youtubeAutoplayTimer) {
        clearTimeout(this._youtubeAutoplayTimer)
        this._youtubeAutoplayTimer = null
      }
      if (this._state.currentTrack && ['loading', 'buffering'].includes(this._state.status)) {
        // Fallback once to muted autoplay so clicking a track never stalls on
        // YouTube's center play button when the browser drops user activation.
        if (!this._youtubeMuted && this._autoMuteRetriedForToken !== this._playToken) {
          this._autoMuteRetriedForToken = this._playToken
          this._autoMutedForPlay = true
          this._youtubeFadeInPending = false
          this._restoreYouTubeTargetVolume(adapter)
          try { adapter.setMuted(true) } catch { /* ignore */ }
          this._scheduleYouTubeAutoplayCheck(this._playToken)
          this._emit({ status: 'loading', mutedByAutoplay: true })
          try { adapter.play() } catch { /* ignore */ }
          return
        }
        this._gestureRetryUntil = this._now() + 8000
        this._emit({
          status: 'paused',
          isRefreshingUrl: false,
          error: 'Tap play in the player to start watching.',
        })
      }
    }
    adapter.on('cued', handleBlockedStart)
    adapter.on('autoplayblocked', handleBlockedStart)
    adapter.on('ended', (payload) => {
      if (!isCurrent(payload)) return
      this._clearYouTubeTimers()
      this._onEnded()
    })
    adapter.on('error', (err) => {
      if (!isCurrent(err)) return
      if (this._pendingChange) return this._finishTrackChange()
      this._clearYouTubeTimers()
      this._emit({
        status: 'error',
        isRefreshingUrl: false,
        error: err?.message || 'Unable to play this YouTube video.',
      })
    })
    adapter.setMuted(this._youtubeMuted)
    // An observed resolution in Auto is not a cap for the next PiP window.
    const initialQuality = keepQuality && this._autoDowngraded ? this._effectiveQuality :
      this._videoQuality === 'auto' ? this._resolveNetworkInitialQuality() : this._videoQuality
    this._effectiveQuality = initialQuality
    this._autoDowngraded = this._videoQuality === 'auto' && initialQuality !== 'auto'
    try { adapter.setPlaybackQuality?.(initialQuality) } catch { /* ignore */ }
    this._youtube = adapter
    return adapter
  }

  _syncMediaSession(track) {
    if (this._activeProvider === 'youtube') return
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
    this._audioMediaSession = ms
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
    // A browser may support only a subset of the hardware controls.
    const bind = (action, handler) => {
      try {
        ms.setActionHandler?.(action, details => {
          if (this._audioMediaSession === ms) return handler(details)
        })
      } catch { /* unsupported action */ }
    }
    bind('play', () => {
      if (['paused', 'error'].includes(this._state.status)) return this.togglePlayPause()
    })
    bind('pause', () => {
      if (this._room) this._room.interrupt()
      this.pause({ fade: !this._room })
    })
    bind('previoustrack', () => this.playPrevious())
    bind('nexttrack', () => this.playNext())
    bind('seekto', details => {
      if (typeof details?.seekTime === 'number') this.seekTo(details.seekTime)
    })
  }

  _releaseAudioMediaSession() {
    const ms = this._audioMediaSession
    if (!ms) return
    this._audioMediaSession = null
    try { ms.metadata = null } catch { /* optional */ }
    for (const action of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto']) {
      try { ms.setActionHandler?.(action, null) } catch { /* unsupported action */ }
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

  _allowsTrack(track) {
    return this._providers === null || acceptsTrack(this._providers, track)
  }

  // A rollout can change with the player open or the personal queue parked
  // behind a status or room. Invalidate signed audio and pending requests too.
  setPlaybackProviders(providers) {
    if (this._providers === providers) return
    this._providers = providers
    if (this._pendingChange && !this._allowsTrack(this._pendingChange.track)) this._cancelTrackChange(true)
    this._streamCache.clear()
    this._inFlightStream.clear()
    const restrict = snapshot => {
      if (!snapshot) return snapshot
      const queue = snapshot.queue.filter(track => this._allowsTrack(track))
      const currentTrack = snapshot.currentTrack
      if (currentTrack && !this._allowsTrack(currentTrack)) {
        return { queue, currentIndex: -1, currentTrack: null, playSession: null, currentTime: 0, duration: 0 }
      }
      return { ...snapshot, queue, currentIndex: queue.findIndex(t => t.id === currentTrack?.id) }
    }
    this._parked = restrict(this._parked)
    this._beforeStatus = restrict(this._beforeStatus)
    const next = restrict(this._queueSnapshot())
    if (this._state.currentTrack && !next.currentTrack) {
      const restore = this._beforeStatus || next
      this.stopAndReset()
      this._emit({ ...restore, status: restore.currentTrack ? 'paused' : 'idle' })
    } else if (next.queue.length !== this._state.queue.length) {
      this._emit(next)
    }
  }

  _queueSnapshot() {
    const { currentTrack, currentIndex, currentTime, duration, queue, playSession } = this._state
    return { currentTrack, currentIndex, currentTime, duration, queue, playSession }
  }

  hasParkedQueue() {
    return Boolean(this._parked || this._beforeStatus)
  }

  closeStatus(id) {
    const context = this._state.currentTrack?.social
    if (context?.use !== 'status' || context.subject !== id) return
    const previous = this._beforeStatus
    this.stopAndReset()
    if (previous) this._emit({ ...previous, status: previous.currentTrack ? 'paused' : 'idle' })
  }

  _clearFadeTimers() {
    this._cancelTrackChange()
    if (this._fadeTimer) {
      clearInterval(this._fadeTimer)
      this._fadeTimer = null
    }
    if (this._ytFadeTimer) {
      clearInterval(this._ytFadeTimer)
      this._ytFadeTimer = null
    }
    this._fadingOutToPause = false
  }

  _canFadeOut() {
    if (this._room || this._socialSuspended || this._state.offline ||
        this._state.status !== 'playing' || !this._getOnline()) return false
    if (this._activeProvider === 'youtube') {
      this._captureYouTubeTargetVolume()
      return !this._youtubeMuted && !this._autoMutedForPlay && this._ytVolume > 0 &&
        this._youtube?.isReady?.() && typeof this._youtube.setVolume === 'function'
    }
    const audio = this._audio
    return this._audioAttached && !this._streamMuted && !audio?.muted && !audio?.paused &&
      Number.isFinite(audio?.volume) && audio.volume > 0
  }

  _fadeOut(duration, done) {
    this._playToken++
    this._gestureRetryUntil = 0
    this._clearYouTubeTimers()
    if (this._activeProvider === 'b2') this._captureAudioTargetVolume(this._audio)
    this._audioFadeInPending = false
    this._youtubeFadeInPending = false
    if (this._activeProvider === 'youtube') this._rampYouTube(this._youtube, 0, duration, done)
    else this._ramp(0, duration, done)
  }

  // Keep the outgoing media mounted until it is quiet. Consecutive skips
  // share one ramp and only the final selection requests a stream.
  _fadeBeforeChange(track, queue, start) {
    return new Promise(resolve => {
      const previous = this._pendingChange
      this._pendingChange = { track, queue, start, resolve }
      if (previous) previous.resolve()
      else this._fadeOut(FADE_OUT_CHANGE_MS, () => this._finishTrackChange())
    })
  }

  _finishTrackChange() {
    const change = this._pendingChange
    if (!change) return
    this._pendingChange = null
    change.resolve(change.start(change.queue))
  }

  _cancelTrackChange(restore = false) {
    const change = this._pendingChange
    if (!change) return
    this._pendingChange = null
    change.resolve()
    if (restore) this._fadeBackIn()
  }

  _fadeBackIn() {
    if (this._activeProvider === 'youtube') {
      this._startYouTubeProgressTimer()
      this._rampYouTube(this._youtube, this._targetYouTubeVolume, FADE_IN_RESUME_MS)
    } else {
      this._ramp(this._targetAudioVolume, FADE_IN_RESUME_MS)
    }
  }

  _captureAudioTargetVolume(audio) {
    if (
      !this._fadeTimer &&
      !this._audioFadeInPending &&
      !this._fadingOutToPause &&
      typeof audio?.volume === 'number' &&
      Number.isFinite(audio.volume) &&
      audio.volume > 0
    ) {
      this._targetAudioVolume = Math.min(1, audio.volume)
    }
    return this._targetAudioVolume > 0 ? this._targetAudioVolume : 1
  }

  _restoreAudioTargetVolume(audio) {
    if (typeof audio?.volume !== 'number' || !Number.isFinite(audio.volume)) return
    const target = this._targetAudioVolume > 0 ? this._targetAudioVolume : 1
    if (audio.volume === target) return
    try { audio.volume = target } catch { /* hardware volume */ }
  }

  _captureYouTubeTargetVolume() {
    if (this._ytFadeTimer || this._youtubeFadeInPending || this._youtubeMuted || this._autoMutedForPlay) return
    const level = this._youtube?.getVolume?.()
    if (Number.isFinite(level) && level >= 0 && level <= 1) {
      // Zero set by the viewer in the iframe is a real volume preference.
      this._ytVolume = level
      this._targetYouTubeVolume = level
    }
  }

  _restoreYouTubeTargetVolume(adapter) {
    const target = this._targetYouTubeVolume
    if (this._ytVolume === target) return
    this._ytVolume = target
    if (!adapter || adapter.isDestroyed?.()) return
    try { adapter.setVolume?.(target) } catch { /* ignore */ }
  }

  // Some mobile engines keep volume under hardware control. Always run the
  // pause callback, even if the media element rejects a volume change.
  _ramp(target, duration, done) {
    if (this._fadeTimer) {
      clearInterval(this._fadeTimer)
      this._fadeTimer = null
    }
    const audio = this._audio
    const from = audio?.volume
    if (!Number.isFinite(from) || from === target) return done?.()
    const started = this._now()
    this._fadeTimer = setInterval(() => {
      const t = Math.min(1, Math.max(0, (this._now() - started) / duration))
      try { audio.volume = from + (target - from) * t * t * (3 - 2 * t) } catch { /* hardware volume */ }
      if (t >= 1) {
        clearInterval(this._fadeTimer)
        this._fadeTimer = null
        done?.()
      }
    }, 16)
  }

  _rampYouTube(adapter, target, duration, done) {
    if (this._ytFadeTimer) {
      clearInterval(this._ytFadeTimer)
      this._ytFadeTimer = null
    }
    if (!adapter || adapter.isDestroyed?.()) return done?.()
    const from = Number.isFinite(this._ytVolume) ? this._ytVolume : 1
    if (from === target) return done?.()
    const started = this._now()
    this._ytFadeTimer = setInterval(() => {
      if (this._activeProvider !== 'youtube' || this._youtube !== adapter || adapter.isDestroyed?.()) {
        clearInterval(this._ytFadeTimer)
        this._ytFadeTimer = null
        this._cancelTrackChange()
        return
      }
      const t = Math.min(1, Math.max(0, (this._now() - started) / duration))
      const next = from + (target - from) * t * t * (3 - 2 * t)
      this._ytVolume = next
      try { adapter.setVolume?.(next) } catch { /* hardware volume */ }
      if (t >= 1) {
        clearInterval(this._ytFadeTimer)
        this._ytFadeTimer = null
        done?.()
      }
    }, 16)
  }

  _prepareRoomAudio(audio) {
    if (!this._room?.together || !audio) return
    this._clearFadeTimers()
    audio.muted = Boolean(this._room.muted)
    try { audio.volume = 0 } catch { /* hardware volume */ }
  }

  _prepareAudioFadeIn(audio, durationMs = FADE_IN_START_MS) {
    if (!audio) return
    if (this._room?.together) {
      this._prepareRoomAudio(audio)
      return
    }
    this._captureAudioTargetVolume(audio)
    this._clearFadeTimers()
    if (this._streamMuted || typeof audio.volume !== 'number' || !Number.isFinite(audio.volume)) {
      this._audioFadeInPending = false
      return
    }
    this._audioFadeInPending = true
    this._fadeInDurationMs = durationMs
    try { audio.volume = 0 } catch { /* hardware volume */ }
  }

  _startAudioFadeIn(audio) {
    if (!audio) return
    if (this._room?.together) {
      this._ramp(this._roomVolume || 1, FADE_ROOM_MS)
      return
    }
    if (!this._audioFadeInPending || this._streamMuted || this._fadingOutToPause) return
    this._audioFadeInPending = false
    this._ramp(this._targetAudioVolume || 1, this._fadeInDurationMs || FADE_IN_START_MS)
  }

  _prepareYouTubeFadeIn(adapter, durationMs = FADE_IN_START_MS) {
    if (this._ytFadeTimer) {
      clearInterval(this._ytFadeTimer)
      this._ytFadeTimer = null
    }
    this._fadingOutToPause = false
    if (!adapter || this._youtubeMuted || this._autoMutedForPlay) {
      this._youtubeFadeInPending = false
      this._restoreYouTubeTargetVolume(adapter)
      return
    }
    this._youtubeFadeInPending = true
    this._fadeInDurationMs = durationMs
    this._ytVolume = 0
    try { adapter.setVolume?.(0) } catch { /* hardware volume */ }
  }

  _startYouTubeFadeIn(adapter) {
    if (!adapter || !this._youtubeFadeInPending || this._youtubeMuted || this._autoMutedForPlay || this._fadingOutToPause) return
    this._youtubeFadeInPending = false
    this._rampYouTube(adapter, this._targetYouTubeVolume, this._fadeInDurationMs || FADE_IN_START_MS)
  }

  muteRoom(value) {
    if (!this._room?.together) return
    const next = Boolean(value)
    this._room.muted = next
    this._youtubeMuted = next
    this._autoMutedForPlay = false
    if (next) {
      this._audioFadeInPending = false
      this._youtubeFadeInPending = false
      this._clearFadeTimers()
      this._restoreAudioTargetVolume(this._audio)
      this._restoreYouTubeTargetVolume(this._youtube)
    } else if (this._state.status === 'playing') {
      if (this._activeProvider === 'youtube' && this._youtube && (this._youtubeFadeInPending || this._ytVolume === 0)) {
        this._youtubeFadeInPending = false
        this._rampYouTube(this._youtube, this._targetYouTubeVolume, FADE_IN_RESUME_MS)
      } else if (this._activeProvider !== 'youtube' && this._audio && (this._audioFadeInPending || this._audio.volume === 0)) {
        this._audioFadeInPending = false
        this._ramp(this._roomVolume || 1, FADE_ROOM_MS)
      }
    }
    if (this._audio) this._audio.muted = next
    if (this._youtube) this._youtube.setMuted(next)
    this._emit({ streamMuted: next, mutedByAutoplay: false })
  }

  _clearRoomAudio() {
    if (this._fadeTimer) {
      clearInterval(this._fadeTimer)
      this._fadeTimer = null
    }
    this._youtubeMuted = this._streamMuted
    if (this._youtube) {
      try { this._youtube.setMuted(this._streamMuted) } catch { /* optional */ }
    }
    if (!this._room?.together || !this._audio) return
    this._audio.pause()
    this._audio.muted = this._streamMuted
    try { this._audio.volume = this._roomVolume || 1 } catch { /* hardware volume */ }
    const ms = this._getMediaSession()
    if (ms) { try { ms.metadata = null } catch { /* optional */ } }
  }

  setSocialSuspended(value, fade = false) {
    if (!value && !this._socialSuspended) return
    this._socialSuspended = Boolean(value)
    if (value && (this._pendingChange || this._fadingOutToPause)) this.pause()
    if (this._room?.together) {
      if (this._fadeTimer) {
        clearInterval(this._fadeTimer)
        this._fadeTimer = null
      }
      if (!value && this._state.status === 'playing') this.pause()
    }
    if (value && this._state.currentTrack?.social) {
      // Invalidate a pending authorization even if the player still looks paused.
      this._gestureRetryUntil = 0
      if (fade && this._room?.together && this._state.status === 'playing' && this._activeProvider === 'b2') {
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
      if (room.together) {
        this._roomVolume = this._audio?.volume > 0 ? this._audio.volume : 1
        this.muteRoom(room.muted ?? this._streamMuted)
      }
    } else if (this._room) {
      this._clearRoomAudio()
      this._room = null
      this._videoQuality = this._personalQuality
      this.stopAndReset()
      if (this._parked) this._emit({ ...this._parked, status: this._parked.currentTrack ? 'paused' : 'idle' })
      this._parked = null
    }
  }

  setRate(rate = 1) {
    if (this._activeProvider === 'youtube') return
    if (this._audio && this._audio.playbackRate !== rate) {
      try { this._audio.playbackRate = rate } catch { /* unsupported */ }
    }
  }

  _onEnded() {
    if (this._pendingChange) return this._finishTrackChange()
    if (this._fadingOutToPause) {
      this.pause()
      this._emit({ currentTime: 0, playSession: {} })
      return
    }
    if (this._room) {
      this._emit({ status: 'paused' })
      this._room.ended()
      return
    }
    if (this._autoPlayNext && this._state.currentIndex + 1 < this._state.queue.length) {
      this.playTrack(this._state.queue[this._state.currentIndex + 1], this._state.queue, { fadeOut: false })
      return
    }
    this._emit({ status: 'paused', currentTime: 0, playSession: {} })
    if (this._activeProvider === 'youtube') {
      // Do not call seekTo() while YouTube is in ENDED state: YouTube's IFrame
      // API restarts playback on seekTo() after ENDED, causing an infinite loop.
      return
    }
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
    this._clearFadeTimers()
    this._audioFadeInPending = false
    this._youtubeFadeInPending = false
    this._playToken += 1
    this._inFlightStream.clear()
    this._gestureRetryUntil = 0
    this._clearYouTubeTimers()
    this.setRate()
    try { this._audio?.pause() } catch { /* unsupported */ }
    this._restoreAudioTargetVolume(this._audio)
    try { this._youtube?.pause() } catch { /* unsupported */ }
    this._restoreYouTubeTargetVolume(this._youtube)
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

  async _fetchSignedStream(trackId, { forceRefresh = false, providers = null } = {}) {
    const social = this._state.currentTrack?.social
    const key = this._streamKey(trackId)
    const isYtRequest = Array.isArray(providers) && providers.includes('youtube') && providers.length === 1
    if (!forceRefresh && !isYtRequest) {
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
      .then(() => this._requestStream(trackId, {
        social,
        ...(Array.isArray(providers) ? { providers } : {}),
      }))
      .then((info) => {
        if (info?.provider !== 'youtube' && this._inFlightStream.get(key) === promise) {
          this._streamCache.set(key, info)
        }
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
    if (this._pendingChange) return this._finishTrackChange()
    const track = this._state.currentTrack
    if (!track) return
    if (this._state.status === 'paused') {
      this._clearFadeTimers()
      this._audioFadeInPending = false
      this._audioAttached = false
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
    this._audioAttached = true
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
    this._prepareAudioFadeIn(audio, FADE_IN_START_MS)
    if (!this._room?.together) {
      try { audio.muted = Boolean(this._streamMuted) } catch { /* ignore */ }
    }
    if (!this._room && this._playbackSpeed !== 1) {
      try { audio.playbackRate = this._playbackSpeed } catch { /* unsupported */ }
    }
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
      if (this._state.offline || (this._socialSuspended && track.social)) {
        this.pause()
        return
      }
      this._gestureRetryUntil = 0
      // Guarantee playback volume ramps up even if a WebView resolved
      // play() without emitting a fresh `playing` event after fade prep.
      if (!audio.paused && !this._fadeTimer && (this._room?.together ? audio.volume === 0 : this._audioFadeInPending)) {
        this._startAudioFadeIn(audio)
      }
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
      if (err?.name === 'AbortError') return this._handleInterruptedStart()
      this._emit({
        status: 'error',
        error: err?.message || 'Playback interrupted. Tap retry.',
        isRefreshingUrl: false,
      })
    }
  }

  // A superseded play has already returned at the token check. An OS
  // interruption of the current request must leave a usable Play button.
  _handleInterruptedStart() {
    if (!this._state.isRefreshingUrl && ['loading', 'buffering'].includes(this._state.status)) {
      this._emit({ status: 'paused', error: 'Playback interrupted. Tap play to continue.' })
    }
  }

  setSheetOpen(open, origin = null) {
    this._emit({ sheetOpen: Boolean(open), sheetOrigin: open ? origin : null })
  }

  // Only an explicit song selection opens the player. Queue advance, media
  // keys, room sync and stream retries must keep the user's current view.
  openTrack(track, queue, { restart = false, startSeconds = 0 } = {}) {
    if (!track?.id || !this._allowsTrack(track) || (track.social && this._socialSuspended)) return
    if (this._room) return this._room.open()
    const { currentTrack, status, sheetOpen } = this._state
    const current = currentTrack?.id === track.id &&
      currentTrack.social?.use === track.social?.use &&
      currentTrack.social?.subject === track.social?.subject
    let playback
    if (current && !restart) this._cancelTrackChange(true)
    if (restart || !current) playback = this.playTrack(track, queue, { startSeconds: restart ? 0 : startSeconds })
    else if (status === 'error') this.retryCurrent()
    else if (status === 'paused' || status === 'idle') playback = this.togglePlayPause()
    // Open synchronously, even on a slow connection. A late stream response
    // must never re-open the sheet after the user has already minimized it.
    if (!sheetOpen && (this._state.currentTrack?.id === track.id || this._pendingChange?.track.id === track.id)) {
      this.setSheetOpen(true)
    }
    return playback
  }

  async playTrack(track, queue = null, options = {}) {
    const { startSeconds = 0, startAt = null, resume = false, startPaused = false, fadeOut = true } = options
    if (this._room && track?.social?.subject !== this._room.id) return this._room.open()
    if (!track?.id || !this._allowsTrack(track) || (track.social && this._socialSuspended)) return
    if (fadeOut && !resume && !startPaused && !track.social && !this._state.currentTrack?.social && this._canFadeOut()) {
      return this._fadeBeforeChange(track, queue || this._state.queue,
        nextQueue => this.playTrack(track, nextQueue, { ...options, fadeOut: false }))
    }
    if (track.social?.use === 'status') this._beforeStatus ||= this._queueSnapshot()
    else this._beforeStatus = null
    this.setRate()
    this._activeUrlExpiresAtMs = 0
    // A selection can come from a partial list or from overlapping pages.
    // Always anchor transport to the requested song, exactly once.
    const source = Array.isArray(queue) && queue.length ? queue : this._state.queue
    const byId = new Map()
    for (const item of source) {
      if (item?.id && this._allowsTrack(item) && !byId.has(item.id)) byId.set(item.id, item.id === track.id ? track : item)
    }
    const nextQueue = [...byId.values()]
    if (!byId.has(track.id)) nextQueue.unshift(track)
    const nextIndex = nextQueue.findIndex(item => item.id === track.id)

    // The shared media elements still belong to the previous selection
    // until the new stream is authorized. Ignore any events in this gap.
    const targetIsYouTube = isYouTubeTrack(track)
    this._clearFadeTimers()
    this._audioFadeInPending = false
    this._youtubeFadeInPending = false
    if (this._audio && !targetIsYouTube) {
      try { this._audio.pause() } catch { /* ignore */ }
      this._restoreAudioTargetVolume(this._audio)
    }
    this._audioAttached = false
    this._loadedVideoId = null
    this._pendingSeekSeconds = null
    this._clearYouTubeTimers()
    if (targetIsYouTube || startPaused) this._releaseAudioMediaSession()
    if (this._youtube) {
      // Keep the selected presentation for subsequent solo videos. Shared
      // playback must always start with its own inline controls.
      if (!startPaused && targetIsYouTube && (!this._iosFullscreen || (!track.social && !this._room))) {
        try { this._youtube.pause() } catch { /* ignore */ }
      } else this._destroyYouTubeAdapter()
    }

    this._playToken += 1
    const token = this._playToken
    this._refreshedForAttempt.delete(track.id)

    // One identity per play, including when the same track is chosen again.
    // Retries, seeks, room resyncs and parked queues keep their original identity.
    const sameTrack = this._state.currentTrack?.id === track.id
    const playSession = sameTrack && (resume || this._room) ? this._state.playSession || {} : {}

    const knownDur =
      typeof track.duration_ms === 'number' && track.duration_ms > 0 ? track.duration_ms / 1000 : 0

    this._autoMutedForPlay = false
    this._activeProvider = targetIsYouTube ? 'youtube' : 'b2'
    const offline = !this._getOnline()
    if (offline || startPaused) {
      this._audio?.pause()
      this._emit({
        queue: nextQueue,
        isRefreshingUrl: false,
        currentIndex: nextIndex,
        currentTrack: track,
        playSession,
        duration: knownDur,
        currentTime: startSeconds,
        offline,
        status: 'paused',
        error: offline ? 'You are offline. Online streaming needs an internet connection.' : null,
        mutedByAutoplay: false,
        reportedQuality: null,
        availableQualities: [],
      })
      return
    }

    // Never allow simultaneous B2 and YouTube audio playback.
    if (targetIsYouTube) {
      this._clearFadeTimers()
      this._audioFadeInPending = false
      if (this._audio) {
        try { this._audio.pause() } catch { /* ignore */ }
        this._restoreAudioTargetVolume(this._audio)
      }
    }

    this._emit({
      queue: nextQueue,
      isRefreshingUrl: false,
      currentIndex: nextIndex,
      currentTrack: track,
      playSession,
      duration: knownDur,
      currentTime: startSeconds,
      status: 'loading',
      mutedByAutoplay: false,
      reportedQuality: null,
      availableQualities: [],
      error: null,
      offline: false,
    })

    if (targetIsYouTube) {
      try {
        // Wait for both server stream authorization and container mount in parallel
        // so cold-starting a YouTube track wastes fewer ms after the user's tap.
        const [streamInfo, container] = await Promise.all([
          this._fetchSignedStream(track.id, { providers: ['youtube'] }),
          this._waitForYouTubeContainer(),
        ])
        if (token !== this._playToken) return
        if (streamInfo?.provider !== 'youtube' || !isValidYouTubeVideoId(streamInfo.youtubeVideoId)) {
          throw new Error('This YouTube track is unavailable right now.')
        }
        if (!container) {
          throw new Error('Video player viewport is not mounted.')
        }
        const adapter = this._ensureYouTubeAdapter()
        if (!adapter) {
          throw new Error('Unable to initialize the YouTube player.')
        }
        const dur = typeof streamInfo.durationMs === 'number' && streamInfo.durationMs > 0
          ? streamInfo.durationMs / 1000
          : knownDur
        this._autoMutedForPlay = false
        this._autoMuteRetriedForToken = -1
        this._bufferEvents = []
        this._lastAutoDowngradeAt = 0
        const initQuality = this._videoQuality === 'auto' ? this._resolveNetworkInitialQuality() : this._videoQuality
        this._effectiveQuality = initQuality
        this._autoDowngraded = this._videoQuality === 'auto' && initQuality !== 'auto'
        try { adapter.setPlaybackQuality?.(initQuality) } catch { /* ignore */ }
        try { adapter.setMuted(Boolean(this._youtubeMuted)) } catch { /* ignore */ }
        this._prepareYouTubeFadeIn(adapter, FADE_IN_START_MS)
        this._emit({
          duration: dur,
          currentTime: startSeconds,
          isRefreshingUrl: false,
          mutedByAutoplay: false,
          effectiveQuality: initQuality,
          autoDowngraded: this._autoDowngraded,
        })
        this._loadedVideoId = streamInfo.youtubeVideoId
        await adapter.load(streamInfo.youtubeVideoId, { startSeconds, autoplay: true })
        if (token !== this._playToken) return
        if (this._state.status === 'loading') {
          this._scheduleYouTubeAutoplayCheck(token)
        }
      } catch (err) {
        if (token !== this._playToken) return
        this._clearYouTubeTimers()
        this._emit({
          status: 'error',
          isRefreshingUrl: false,
          error: err?.message || 'Could not start playing this YouTube video.',
        })
      }
      return
    }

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

  pause({ fade = false } = {}) {
    if (fade && this._canFadeOut()) {
      this._cancelTrackChange()
      this._fadeOut(FADE_OUT_PAUSE_MS, () => this.pause())
      this._fadingOutToPause = true
      this._emit({ status: 'paused', isRefreshingUrl: false })
      return
    }

    this._clearFadeTimers()
    this._audioFadeInPending = false
    this._youtubeFadeInPending = false
    this._clearYouTubeTimers()
    this._gestureRetryUntil = 0
    this._playToken += 1
    this.setRate()
    if (this._activeProvider === 'youtube') {
      try { this._youtube?.pause() } catch { /* ignore */ }
      this._restoreYouTubeTargetVolume(this._youtube)
    } else {
      try { this._audio?.pause() } catch { /* ignore */ }
      this._restoreAudioTargetVolume(this._audio)
    }
    this._emit({ status: this._state.currentTrack ? 'paused' : 'idle', isRefreshingUrl: false })
  }

  async togglePlayPause(fromRoom = false, roomPosition = null) {
    if (this._room && !fromRoom) return this._room.open()
    const track = this._state.currentTrack
    if (!track || (track.social && this._socialSuspended)) return
    if (this._state.status === 'playing' || this._state.status === 'buffering' || this._state.status === 'loading') {
      // Room callers request a resume. A second sync must never toggle it off.
      if (!fromRoom) this.pause({ fade: !this._room && this._state.status === 'playing' })
      return
    }
    if (!this._getOnline()) {
      this._handleOffline()
      return
    }
    if (isYouTubeTrack(track)) {
      if (!fromRoom && this._fadingOutToPause && this._youtube?.isReady?.()) {
        this._clearFadeTimers()
        const target = this._targetYouTubeVolume > 0 ? this._targetYouTubeVolume : 1
        const remainRatio = Math.max(0.25, Math.min(1, 1 - this._ytVolume / target))
        this._emit({ status: 'playing', error: null, isRefreshingUrl: false })
        this._startYouTubeProgressTimer()
        this._rampYouTube(this._youtube, target, Math.round(FADE_IN_RESUME_MS * remainRatio))
        return
      }
      const target = fromRoom && Number.isFinite(roomPosition)
        ? Math.max(0, roomPosition) : Math.max(0, this._state.currentTime || 0)
      const replayFromSeek = !fromRoom && target > 0 && this._youtube?.getState?.() === 'ended'
      if (!this._loadedVideoId || !this._youtube?.isReady() || this._state.status === 'error' || replayFromSeek) {
        await this.playTrack(track, this._state.queue, { resume: true, startSeconds: target })
        return
      }
      this._playToken += 1
      const token = this._playToken
      if (track.social && !fromRoom && !(this._gestureRetryUntil > this._now())) {
        try {
          await this._authorize(track.id, track.social, undefined, ['youtube'])
        } catch (err) {
          if (token === this._playToken) {
            this._clearYouTubeTimers()
            this._emit({ status: 'error', isRefreshingUrl: false, error: err?.message || 'Playback access changed.' })
          }
          return
        }
        if (token !== this._playToken) return
      }
      this._gestureRetryUntil = 0
      this._autoMutedForPlay = false
      this._autoMuteRetriedForToken = -1
      try { this._youtube.setMuted(Boolean(this._youtubeMuted)) } catch { /* ignore */ }
      if (fromRoom && Math.abs(this._youtube.getCurrentTime() - target) > 0.25) {
        this._youtube.seekTo(target, true)
      }
      this._prepareYouTubeFadeIn(this._youtube, FADE_IN_RESUME_MS)
      this._emit({ status: 'loading', error: null, mutedByAutoplay: false })
      this._scheduleYouTubeAutoplayCheck(token)
      this._youtube.play()
      return
    }
    const audio = this._audio
    if (!fromRoom && this._fadingOutToPause && audio && !audio.paused) {
      this._clearFadeTimers()
      const target = this._targetAudioVolume > 0 ? this._targetAudioVolume : 1
      const remainRatio = Math.max(0.25, Math.min(1, 1 - (Number(audio.volume) || 0) / target))
      this._emit({ status: 'playing', error: null, isRefreshingUrl: false })
      this._ramp(target, Math.round(FADE_IN_RESUME_MS * remainRatio))
      return
    }
    const target = fromRoom && Number.isFinite(roomPosition)
      ? Math.max(0, roomPosition) : Math.max(0, this._state.currentTime || 0)
    const needsFreshUrl =
      !this._audioAttached || !audio?.src ||
      this._state.status === 'error' ||
      this._activeUrlExpiresAtMs - this._now() <= STREAM_RESUME_MARGIN_MS
    if (needsFreshUrl) {
      await this.playTrack(track, this._state.queue, { resume: true, startSeconds: target })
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
    this._prepareAudioFadeIn(audio, FADE_IN_RESUME_MS)
    if (!this._room && this._playbackSpeed !== 1) {
      try { audio.playbackRate = this._playbackSpeed } catch { /* unsupported */ }
    }
    if (!this._room?.together) {
      try { audio.muted = Boolean(this._streamMuted) } catch { /* ignore */ }
    }
    // Mark loading & clear stale error synchronously so socialStore.align()
    // does not abort/restart an in-flight audio.play() or revert to Tap to resume.
    this._emit({ status: 'loading', error: null, isRefreshingUrl: false })
    try {
      const maybePromise = audio.play()
      if (maybePromise && typeof maybePromise.then === 'function') {
        await maybePromise
      }
      if (token !== this._playToken) return
      if (this._state.offline || (this._socialSuspended && track.social)) {
        this.pause()
        return
      }
      this._gestureRetryUntil = 0
      if (!audio.paused && !this._fadeTimer && (this._room?.together ? audio.volume === 0 : this._audioFadeInPending)) {
        this._startAudioFadeIn(audio)
      }
      this._emit({ status: 'playing', error: null, isRefreshingUrl: false })
    } catch (err) {
      if (token !== this._playToken) return
      if (err?.name === 'NotAllowedError') {
        this._gestureRetryUntil = this._now() + 8000
        this._emit({
          status: 'paused',
          error: 'Tap play to start streaming.',
          isRefreshingUrl: false,
        })
        return
      }
      if (err?.name === 'AbortError') return this._handleInterruptedStart()
      await this.playTrack(track, this._state.queue, { resume: true, startSeconds: target })
    }
  }

  async seekTo(targetSeconds, fromRoom = false) {
    if (this._room && !fromRoom) return this._room.open()
    this._cancelTrackChange(true)
    if (this._fadingOutToPause) this.pause()
    const track = this._state.currentTrack
    if (!track) return
    const dur = this._state.duration || 0
    const raw = Number(targetSeconds)
    if (!Number.isFinite(raw)) return
    const clamped = dur > 0 ? Math.max(0, Math.min(dur, raw)) : Math.max(0, raw)
    this._emit({ currentTime: clamped })

    if (isYouTubeTrack(track)) {
      // Seeking an ended iframe restarts playback. Keep the position for Play.
      if (!fromRoom && this._state.status === 'paused' && this._youtube?.getState?.() === 'ended') return
      if (!this._loadedVideoId || !this._youtube?.isReady()) {
        if (!fromRoom && this._state.status === 'paused') return
        if (!this._getOnline()) {
          this._handleOffline()
          return
        }
        await this.playTrack(track, this._state.queue, { resume: true, startSeconds: clamped })
        return
      }
      this._youtube.seekTo(clamped, true)
      return
    }

    const audio = this._audio
    if (!this._audioAttached || !audio?.src || this._activeUrlExpiresAtMs - this._now() <= STREAM_RESUME_MARGIN_MS) {
      // Remember the requested position without acquiring a new stream
      // or starting a parked recording until the listener presses Play.
      if (!fromRoom && this._state.status === 'paused') {
        this._audioAttached = false
        return
      }
      if (!this._getOnline()) {
        this._handleOffline()
        return
      }
      this._pendingSeekSeconds = clamped
      await this.playTrack(track, this._state.queue, { resume: true, startSeconds: clamped })
      return
    }
    try {
      audio.currentTime = clamped
      this._pendingSeekSeconds = null
    } catch {
      this._pendingSeekSeconds = clamped
    }
  }

  _navigationState() {
    if (!this._pendingChange) return this._state
    const { queue, track } = this._pendingChange
    return { queue, currentIndex: queue.findIndex(item => item?.id === track.id), currentTime: 0 }
  }

  playNext() {
    const { queue, currentIndex } = this._navigationState()
    const next = queue[currentIndex + 1]
    if (next) return this.playTrack(next, queue)
  }

  playPrevious() {
    const { queue, currentIndex, currentTime } = this._navigationState()
    if (!queue.length) return
    if (currentTime <= PREV_RESTART_THRESHOLD_S && currentIndex > 0) {
      return this.playTrack(queue[currentIndex - 1], queue)
    }
    if (this._pendingChange) return
    // Previous after three seconds restarts the same authorized media.
    // A paused restart must remain paused and a room owns its own transport.
    if (!this._canFadeOut()) return this.seekTo(0)
    return this._fadeBeforeChange(this._state.currentTrack, queue, () => {
      const seek = this.seekTo(0)
      if (['playing', 'buffering'].includes(this._state.status)) this._fadeBackIn()
      return seek
    })
  }

  retryCurrent() {
    const track = this._state.currentTrack
    if (!track) return
    this._streamCache.delete(this._streamKey(track.id))
    this._refreshedForAttempt.delete(track.id)
    this.playTrack(track, this._state.queue, {
      resume: true,
      startSeconds: Math.max(0, this._state.currentTime || 0),
    })
  }

  enqueueTrack(track) {
    if (this._room) return this._room.open()
    if (!track?.id || !this._allowsTrack(track)) return
    const exists = this._state.queue.some((item) => item.id === track.id)
    if (exists) return
    const nextQueue = [...this._state.queue, track]
    if (this._pendingChange?.queue === this._state.queue) this._pendingChange.queue = nextQueue
    this._emit({ queue: nextQueue })
  }

  removeFromQueue(trackId) {
    const idx = this._state.queue.findIndex((item) => item.id === trackId)
    if (idx === -1) return
    const nextQueue = this._state.queue.filter((item) => item.id !== trackId)
    if (this._pendingChange?.track.id === trackId) this._cancelTrackChange(true)
    else if (this._pendingChange?.queue === this._state.queue) this._pendingChange.queue = nextQueue
    if (this._state.currentTrack?.id === trackId) {
      if (nextQueue.length === 0) {
        this.stopAndReset()
        return
      }
      const nextIdx = Math.min(idx, nextQueue.length - 1)
      // Commit explicit removal immediately. A subsequent Pause must never
      // cancel the edit and restore a song the listener just removed.
      this.playTrack(nextQueue[nextIdx], nextQueue, { startPaused: this._state.status === 'paused', fadeOut: false })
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
    this._releaseAudioMediaSession()
    this._clearFadeTimers()
    this._audioFadeInPending = false
    this._youtubeFadeInPending = false
    this._beforeStatus = null
    this.setRate()
    this._playToken += 1
    this._pendingSeekSeconds = null
    this._activeUrlExpiresAtMs = 0
    this._gestureRetryUntil = 0
    this._autoMutedForPlay = false
    this._autoMuteRetriedForToken = -1
    this._bufferEvents = []
    this._lastAutoDowngradeAt = 0
    this._effectiveQuality = 'auto'
    this._availableQualities = []
    this._autoDowngraded = false
    this._refreshedForAttempt.clear()
    this._streamCache.clear()
    this._inFlightStream.clear()
    this._audioAttached = false
    this._destroyYouTubeAdapter()
    this._activeProvider = 'b2'
    for (const resolve of Array.from(this._youtubeWaiters)) {
      resolve(null)
    }
    this._youtubeWaiters.clear()
    if (this._audio) {
      try {
        this._audio.pause()
        this._restoreAudioTargetVolume(this._audio)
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
      videoQuality: this._videoQuality,
      autoQualityDrop: this._autoQualityDrop,
      dataSaver: this._dataSaver,
      playbackSpeed: this._playbackSpeed,
      autoPlayNext: this._autoPlayNext,
      streamMuted: this._room?.together ? Boolean(this._room.muted) : this._streamMuted,
    })
  }
}

export const vibePlayer = new VibePlayerController()
