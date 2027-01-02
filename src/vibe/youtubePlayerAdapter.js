/**
 * Isolated YouTube IFrame Player API adapter for JDLX Vibe.
 *
 * - Zero DOM or network side effects at module import time.
 * - Injectable API loader and player factory for clean Node unit testing.
 * - Does NOT alter HTMLAudioElement behavior, Vibe Together sync, or CSP.
 *
 * Lifecycle methods:
 *   load(videoId, options), play(), pause(), seekTo(seconds, allowSeekAhead),
 *   getCurrentTime(), getDuration(), setMuted(muted), getVolume(), setVolume(volume), destroy()
 *
 * Volume follows HTMLAudioElement convention (normalized 0..1 float) and is
 * mapped to YouTube's integer 0..100 range internally.
 */

export const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/
export const YOUTUBE_IFRAME_API_URL = 'https://www.youtube.com/iframe_api'
export const YOUTUBE_EMBED_HOST = 'https://www.youtube-nocookie.com'

// Numeric YT.PlayerState values (duplicated to stay import-safe before API loads).
export const YT_STATE = Object.freeze({
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
})

// Lowest -> highest YouTube IFrame quality ladder.
export const YT_QUALITY_ORDER = Object.freeze([
  'tiny',
  'small',
  'medium',
  'large',
  'hd720',
  'hd1080',
])

export const YT_QUALITY_LEVELS = Object.freeze([
  { value: 'auto', label: 'Auto' },
  { value: 'tiny', label: '144p' },
  { value: 'small', label: '240p' },
  { value: 'medium', label: '360p' },
  { value: 'large', label: '480p' },
  { value: 'hd720', label: '720p' },
  { value: 'hd1080', label: '1080p' },
])

const YT_QUALITY_LABEL_MAP = Object.freeze(
  Object.fromEntries(YT_QUALITY_LEVELS.map((item) => [item.value, item.label]))
)

export function normalizeYouTubeQuality(value) {
  const clean = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!clean || clean === 'auto' || clean === 'default') return 'auto'
  return YT_QUALITY_ORDER.includes(clean) ? clean : 'auto'
}

export function formatYouTubeQuality(value) {
  const normalized = normalizeYouTubeQuality(value)
  return YT_QUALITY_LABEL_MAP[normalized] || 'Auto'
}

// A player may report levels outside the room's selectable preference list.
// Never turn an unknown reading into an apparent quality selection.
const REPORT_LABELS = Object.freeze({
  ...YT_QUALITY_LABEL_MAP, highres: 'High res', hd1440: '1440p', hd2160: '2160p', hd4320: '4320p',
})

export function normalizeQualityReport(value) {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return key !== 'auto' && Object.hasOwn(REPORT_LABELS, key) ? key : null
}

export function describeYouTubeQuality({ videoQuality = 'auto', reportedQuality, autoDowngraded, effectiveQuality }) {
  const reported = REPORT_LABELS[normalizeQualityReport(reportedQuality)] || null
  const requested = formatYouTubeQuality(videoQuality)
  const preferred = videoQuality === 'auto' && autoDowngraded && effectiveQuality && effectiveQuality !== 'auto'
    ? `Auto · ${formatYouTubeQuality(effectiveQuality)} target` : requested
  const summary = `Preferred ${preferred} · YouTube ${reported || 'not reported'}`
  const hint = videoQuality !== 'auto' && reported !== requested
    ? `For ${requested}, open Settings → Quality in the video if available.`
    : 'YouTube chooses the final resolution.'
  return { preferred, reported, summary, hint }
}

export function stepDownYouTubeQuality(current) {
  const normalized = normalizeYouTubeQuality(current)
  if (normalized === 'auto') return 'large'
  const idx = YT_QUALITY_ORDER.indexOf(normalized)
  if (idx <= 0) return YT_QUALITY_ORDER[0]
  return YT_QUALITY_ORDER[idx - 1]
}

const YT_ERROR_MESSAGES = Object.freeze({
  2: 'Invalid YouTube video ID.',
  5: 'This video cannot be played in the embedded player.',
  100: 'This YouTube video is unavailable or private.',
  101: 'Embedding is disabled for this YouTube video.',
  150: 'Embedding is disabled for this YouTube video.',
  153: 'YouTube player configuration error.',
})

export function isValidYouTubeVideoId(value) {
  return typeof value === 'string' && YOUTUBE_VIDEO_ID_RE.test(value)
}

export function validateYouTubeVideoId(value) {
  if (typeof value !== 'string') {
    throw new Error('YouTube video ID must be a string.')
  }
  const cleaned = value.trim()
  if (!YOUTUBE_VIDEO_ID_RE.test(cleaned)) {
    throw new Error('YouTube video ID must be exactly 11 characters (A-Z, a-z, 0-9, _, -).')
  }
  return cleaned
}

let cachedApiPromise = null

export function resetYouTubeIframeApiLoaderForTests() {
  cachedApiPromise = null
}

/**
 * Lazily load the official YouTube IFrame API script exactly once.
 * Never invoked at module import time.
 */
export function loadYouTubeIframeApi({
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null,
  timeoutMs = 15_000,
} = {}) {
  if (!win || !doc) {
    return Promise.reject(new Error('YouTube IFrame API requires a browser environment.'))
  }
  if (win.YT?.Player) {
    return Promise.resolve(win.YT)
  }
  // Only share the singleton promise when using default globals.
  const isDefaultGlobals =
    typeof window !== 'undefined' && win === window &&
    typeof document !== 'undefined' && doc === document
  if (isDefaultGlobals && cachedApiPromise) {
    return cachedApiPromise
  }

  const promise = new Promise((resolve, reject) => {
    let settled = false
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (prevReady === undefined) {
        if (win.onYouTubeIframeAPIReady === onReady) {
          try { delete win.onYouTubeIframeAPIReady } catch { win.onYouTubeIframeAPIReady = undefined }
        }
      } else if (win.onYouTubeIframeAPIReady === onReady) {
        win.onYouTubeIframeAPIReady = prevReady
      }
      fn(value)
    }

    const prevReady = win.onYouTubeIframeAPIReady
    const onReady = () => {
      if (typeof prevReady === 'function') {
        try { prevReady() } catch { /* isolate external handler */ }
      }
      if (win.YT?.Player) finish(resolve, win.YT)
      else finish(reject, new Error('YouTube IFrame API loaded without YT.Player.'))
    }
    win.onYouTubeIframeAPIReady = onReady

    let injectedScript = null
    const cleanupScript = () => {
      if (injectedScript) {
        try { injectedScript.remove?.() } catch { /* ignore */ }
        injectedScript = null
      }
    }

    const timer = timeoutMs > 0
      ? setTimeout(() => {
        if (isDefaultGlobals) cachedApiPromise = null
        cleanupScript()
        finish(reject, new Error('Timed out loading YouTube IFrame API.'))
      }, timeoutMs)
      : null

    const existing = doc.querySelector?.(`script[src="${YOUTUBE_IFRAME_API_URL}"]`)
    if (!existing) {
      const script = doc.createElement('script')
      script.src = YOUTUBE_IFRAME_API_URL
      script.async = true
      script.onerror = () => {
        if (isDefaultGlobals) cachedApiPromise = null
        cleanupScript()
        finish(reject, new Error('Failed to load YouTube IFrame API script.'))
      }
      injectedScript = script
      const target = doc.head || doc.body || doc.documentElement
      target.appendChild(script)
    }
  })

  if (isDefaultGlobals) {
    cachedApiPromise = promise
  }
  return promise
}

function defaultCreatePlayer(YT, container, options) {
  return new YT.Player(container, options)
}

function clamp(num, min, max) {
  if (!Number.isFinite(num)) return min
  return Math.max(min, Math.min(max, num))
}

export class YouTubePlayerAdapter {
  constructor({
    container = null,
    // A Document PiP window has its own postMessage target. Create the
    // official player in the window that owns its iframe.
    loadApi = () => loadYouTubeIframeApi({
      win: container?.ownerDocument?.defaultView,
      doc: container?.ownerDocument,
    }),
    createPlayer = defaultCreatePlayer,
    host = YOUTUBE_EMBED_HOST,
    origin = typeof window !== 'undefined' ? window.location?.origin : undefined,
    playerVars = {},
  } = {}) {
    this._container = container
    this._loadApi = loadApi
    this._createPlayer = createPlayer
    this._host = host
    this._origin = origin
    this._basePlayerVars = playerVars && typeof playerVars === 'object' ? { ...playerVars } : {}

    this._player = null
    this._ready = false
    this._destroyed = false
    this._loadToken = 0
    this._videoId = null
    this._muted = false
    this._volume = 1 // Normalized 0..1 float; mapped to 0..100 for YouTube.
    this._state = 'idle' // idle | loading | ready | buffering | playing | paused | ended | cued | error
    this._pauseTimer = null
    this._listeners = new Map()
    this._pendingCall = null
    this._autoplayPending = false
    this._autoplayRetried = false
    this._preferredQuality = 'auto'
    this._reportedQuality = null
    this._firstPlay = false
    this._availableQualities = []
    this._suppressExternalPauseUntil = 0
    this._suppressExternalPlayUntil = 0
  }

  on(eventName, handler) {
    if (typeof handler !== 'function') return () => {}
    let set = this._listeners.get(eventName)
    if (!set) {
      set = new Set()
      this._listeners.set(eventName, set)
    }
    set.add(handler)
    return () => set.delete(handler)
  }

  off(eventName, handler) {
    this._listeners.get(eventName)?.delete(handler)
  }

  _emit(eventName, payload) {
    const set = this._listeners.get(eventName)
    if (!set || set.size === 0) return
    for (const handler of Array.from(set)) {
      try {
        handler(payload)
      } catch {
        /* isolate subscriber errors */
      }
    }
  }

  getVideoId() {
    return this._videoId
  }

  getState() {
    return this._state
  }

  isReady() {
    return this._ready && !this._destroyed
  }

  isDestroyed() {
    return this._destroyed
  }

  _applyAudioPreferences({ skipUnmute = false } = {}) {
    if (!this._player || !this._ready || this._destroyed) return
    try {
      this._player.setVolume?.(Math.round(this._volume * 100))
    } catch { /* ignore unsupported call */ }
    try {
      if (this._muted) this._player.mute?.()
      else if (!skipUnmute) this._player.unMute?.()
    } catch { /* ignore unsupported call */ }
  }

  _applyQualityPreferences() {
    if (!this._player || !this._ready || this._destroyed) return
    // Compatibility hints only. The public iframe API no longer guarantees
    // either setter. Only onPlaybackQualityChange confirms a resolution.
    const target = this._preferredQuality || 'auto'
    try {
      this._player.setPlaybackQualityRange?.('tiny', target === 'auto' ? 'highres' : target)
    } catch { /* independent legacy capability */ }
    try {
      this._player.setPlaybackQuality?.(target === 'auto' ? 'default' : target)
    } catch { /* ignore unsupported call */ }
  }

  _isCurrentEvent(event) {
    if (this._destroyed) return false
    try {
      const id = event?.target?.getVideoData?.()?.video_id
      return !id || id === this._videoId
    } catch { return true /* metadata is optional during startup */ }
  }

  _handleQualityChange(event) {
    if (!this._isCurrentEvent(event)) return
    const raw = typeof event?.data === 'string' ? event.data : ''
    this._reportedQuality = normalizeQualityReport(raw)
    this._emit('qualitychange', {
      videoId: this._videoId,
      quality: this._reportedQuality,
      rawQuality: raw || 'unknown',
      availableQualities: this.getAvailableQualityLevels(),
    })
  }

  _ensureIframeAutoplayAllow() {
    try {
      const iframe = this._player?.getIframe?.() || this._container?.querySelector?.('iframe')
      if (!iframe || typeof iframe.getAttribute !== 'function' || typeof iframe.setAttribute !== 'function') return
      const current = String(iframe.getAttribute('allow') || '').trim()
      const present = new Set(current.split(';').map(rule => rule.trim().split(/\s+/)[0]))
      const missing = ['autoplay', 'encrypted-media', 'picture-in-picture', 'fullscreen']
        .filter(name => !present.has(name))
      if (missing.length) iframe.setAttribute('allow', [current, ...missing].filter(Boolean).join('; '))
    } catch { /* ignore unsupported iframe attribute access */ }
  }

  _cancelPendingPause() {
    clearTimeout(this._pauseTimer)
    this._pauseTimer = null
  }

  _handleStateChange(event) {
    // loadVideoById reuses the iframe. A late event from its previous
    // video must not be relabelled with the newly requested ID.
    if (!this._isCurrentEvent(event)) return
    const code = event?.data
    if (code !== YT_STATE.PAUSED) this._cancelPendingPause()
    const now = Date.now()
    if (code === YT_STATE.PLAYING) {
      const external = now > this._suppressExternalPlayUntil
      this._suppressExternalPlayUntil = 0
      this._autoplayPending = false
      this._autoplayRetried = false
      this._state = 'playing'
      // A reused iframe may reset its settings when loading a new video.
      // Never fight a viewer's own Quality menu after playback starts.
      if (this._firstPlay) {
        this._firstPlay = false
        if (this._preferredQuality !== 'auto') this._applyQualityPreferences()
      }
      this._emit('playing', { videoId: this._videoId, external })
    } else if (code === YT_STATE.PAUSED) {
      // Seeking and switching quality can report PAUSED just before BUFFERING.
      // Wait for a stable native pause before closing the list player or
      // broadcasting it to a partner. Explicit pause() stays immediate.
      if (this._pauseTimer || this._autoplayPending) return
      const external = now > this._suppressExternalPauseUntil && this._state === 'playing'
      this._suppressExternalPauseUntil = 0
      const paused = () => {
        this._pauseTimer = null
        this._state = 'paused'
        this._emit('paused', { videoId: this._videoId, external })
      }
      if (external) this._pauseTimer = setTimeout(paused, 350)
      else paused()
    } else if (code === YT_STATE.BUFFERING) {
      this._state = 'buffering'
      this._emit('buffering', { videoId: this._videoId })
    } else if (code === YT_STATE.ENDED) {
      this._suppressExternalPauseUntil = 0
      this._suppressExternalPlayUntil = 0
      this._autoplayPending = false
      this._state = 'ended'
      this._emit('ended', { videoId: this._videoId })
    } else if (code === YT_STATE.UNSTARTED) {
      // YouTube sometimes emits UNSTARTED immediately after loadVideoById / onReady;
      // issue one explicit playVideo() call instead of forcing a second user tap.
      if (this._autoplayPending && !this._autoplayRetried && this._player && this._ready) {
        this._autoplayRetried = true
        this._suppressExternalPlayUntil = now + 2000
        try { this._player.playVideo?.() } catch { /* ignore */ }
      }
    } else if (code === YT_STATE.CUED) {
      if (this._autoplayPending && !this._autoplayRetried && this._player && this._ready) {
        this._autoplayRetried = true
        this._suppressExternalPlayUntil = now + 2000
        try { this._player.playVideo?.() } catch { /* ignore */ }
        return
      }
      this._autoplayPending = false
      this._state = 'cued'
      this._emit('cued', { videoId: this._videoId })
    }
  }

  _handleError(event) {
    if (!this._isCurrentEvent(event)) return
    this._cancelPendingPause()
    this._autoplayPending = false
    const rawCode = Number(event?.data)
    const code = Number.isFinite(rawCode) ? rawCode : 0
    const message = YT_ERROR_MESSAGES[code] || 'Unable to play this YouTube video.'
    this._state = 'error'
    this._emit('error', { code, message, recoverable: false, videoId: this._videoId })
  }

  async load(videoId, { startSeconds = 0, autoplay = false } = {}) {
    if (this._destroyed) {
      throw new Error('YouTubePlayerAdapter has been destroyed.')
    }
    const safeId = validateYouTubeVideoId(videoId)
    const safeStart = Math.max(0, Number.isFinite(Number(startSeconds)) ? Number(startSeconds) : 0)
    const shouldAutoplay = Boolean(autoplay)

    this._cancelPendingPause()
    this._suppressExternalPauseUntil = 0
    const token = ++this._loadToken
    this._videoId = safeId
    this._firstPlay = true
    this._reportedQuality = null
    this._availableQualities = []
    this._state = 'loading'
    this._pendingCall = { videoId: safeId, startSeconds: safeStart, autoplay: shouldAutoplay }
    this._autoplayPending = shouldAutoplay
    this._autoplayRetried = false

    if (this._player && this._ready) {
      this._applyAudioPreferences({ skipUnmute: shouldAutoplay })
      this._applyQualityPreferences()
      const method = shouldAutoplay ? 'loadVideoById' : 'cueVideoById'
      if (shouldAutoplay) {
        this._suppressExternalPlayUntil = Date.now() + 3000
      }
      this._player[method]?.({ videoId: safeId, startSeconds: safeStart })
      if (shouldAutoplay) {
        try { this._player.playVideo?.() } catch { /* ignore */ }
      }
      this._pendingCall = null
      return
    }

    if (this._player && !this._ready) {
      // Wait for the in-progress player initialization; onReady will apply _pendingCall.
      return
    }

    if (!this._container) {
      this._state = 'error'
      throw new Error('A mounted container element is required to initialize the YouTube player.')
    }

    let YT
    try {
      YT = await this._loadApi()
    } catch (err) {
      if (token === this._loadToken && !this._destroyed) {
        this._state = 'error'
        this._emit('error', { code: 0, message: err?.message || 'Failed to load YouTube API.', recoverable: false, videoId: safeId })
      }
      throw err
    }

    if (this._destroyed || token !== this._loadToken) return

    const playerVars = {
      ...this._basePlayerVars,
      controls: 1,
      playsinline: this._basePlayerVars.playsinline === 0 ? 0 : 1,
      rel: 0,
      fs: 1,
      iv_load_policy: 3,
      enablejsapi: 1,
      ...(this._origin ? { origin: this._origin } : {}),
      autoplay: this._pendingCall?.autoplay ? 1 : 0,
      ...(safeStart > 0 ? { start: Math.floor(safeStart) } : {}),
    }

    // Give YT.Player its own disposable child slot so its DOM replacement
    // (replacing the target element with <iframe>) never breaks React's ref ownership.
    let targetEl = this._container
    const ownerDoc = this._container?.ownerDocument
    if (
      ownerDoc &&
      typeof ownerDoc.createElement === 'function' &&
      typeof this._container.replaceChildren === 'function'
    ) {
      const slot = ownerDoc.createElement('div')
      this._container.replaceChildren(slot)
      targetEl = slot
    }

    this._player = this._createPlayer(YT, targetEl, {
      host: this._host,
      videoId: safeId,
      playerVars,
      events: {
        onReady: () => {
          if (this._destroyed) return
          this._ready = true
          this._state = 'ready'
          this._ensureIframeAutoplayAllow()
          const pending = this._pendingCall
          this._pendingCall = null
          const targetAutoplay = pending ? Boolean(pending.autoplay) : shouldAutoplay
          // Avoid issuing unMute() right before initial autoplay starts, as
          // browsers treat pre-playback unMute() as a reason to block autoplay.
          this._applyAudioPreferences({ skipUnmute: targetAutoplay })
          this._applyQualityPreferences()
          if (pending && (pending.videoId !== safeId || pending.startSeconds !== safeStart || pending.autoplay !== shouldAutoplay)) {
            const method = pending.autoplay ? 'loadVideoById' : 'cueVideoById'
            if (pending.autoplay) {
              this._suppressExternalPlayUntil = Date.now() + 3000
            }
            this._player?.[method]?.({ videoId: pending.videoId, startSeconds: pending.startSeconds })
            if (pending.autoplay) {
              try { this._player?.playVideo?.() } catch { /* ignore */ }
            }
          } else if (shouldAutoplay) {
            this._suppressExternalPlayUntil = Date.now() + 3000
            try { this._player?.playVideo?.() } catch { /* ignore */ }
          }
          const available = this.getAvailableQualityLevels()
          if (available.length > 0) this._availableQualities = available
          this._emit('ready', { videoId: this._videoId, availableQualities: this._availableQualities })
        },
        onStateChange: (ev) => this._handleStateChange(ev),
        onPlaybackQualityChange: (ev) => this._handleQualityChange(ev),
        onAutoplayBlocked: (ev) => {
          if (!this._autoplayPending || !this._isCurrentEvent(ev)) return
          this._autoplayPending = false
          this._emit('autoplayblocked', { videoId: this._videoId })
        },
        onError: (ev) => this._handleError(ev),
      },
    })
    this._ensureIframeAutoplayAllow()
  }

  play() {
    this._cancelPendingPause()
    this._suppressExternalPauseUntil = 0
    if (this._pendingCall) this._pendingCall.autoplay = true
    this._autoplayPending = true
    this._autoplayRetried = false
    this._suppressExternalPlayUntil = Date.now() + 2000
    if (this._destroyed || !this._player || !this._ready) return
    this._player.playVideo?.()
  }

  pause() {
    this._cancelPendingPause()
    if (this._pendingCall) this._pendingCall.autoplay = false
    this._autoplayPending = false
    this._suppressExternalPauseUntil = Date.now() + 1500
    if (this._destroyed || !this._player || !this._ready) return
    this._player.pauseVideo?.()
  }

  seekTo(seconds, allowSeekAhead = true) {
    if (this._destroyed || !this._player || !this._ready) return
    const target = Math.max(0, Number(seconds))
    if (!Number.isFinite(target)) return
    this._player.seekTo?.(target, Boolean(allowSeekAhead))
  }

  getCurrentTime() {
    if (this._destroyed || !this._player || !this._ready) return 0
    const value = Number(this._player.getCurrentTime?.())
    return Number.isFinite(value) && value >= 0 ? value : 0
  }

  getDuration() {
    if (this._destroyed || !this._player || !this._ready) return 0
    const value = Number(this._player.getDuration?.())
    return Number.isFinite(value) && value > 0 ? value : 0
  }

  setMuted(muted) {
    this._muted = Boolean(muted)
    if (this._destroyed || !this._player || !this._ready) return
    if (this._muted) this._player.mute?.()
    else this._player.unMute?.()
  }

  getVolume() {
    if (this.isReady()) {
      try {
        const level = this._player.getVolume?.()
        if (Number.isFinite(level)) return clamp(level / 100, 0, 1)
      } catch { /* iframe may be detaching */ }
    }
    return this._volume
  }

  setVolume(volume) {
    this._volume = clamp(Number(volume), 0, 1)
    if (this._destroyed || !this._player || !this._ready) return
    this._player.setVolume?.(Math.round(this._volume * 100))
  }

  setPlaybackQuality(quality) {
    const normalized = normalizeYouTubeQuality(quality)
    this._preferredQuality = normalized
    this._applyQualityPreferences()
    return normalized
  }

  getPlaybackQuality() {
    if (this._destroyed || !this._player || !this._ready) return null
    if (this._reportedQuality) return this._reportedQuality
    try {
      return normalizeQualityReport(this._player.getPlaybackQuality?.())
    } catch { /* ignore */ }
    return null
  }

  getAvailableQualityLevels() {
    if (this._destroyed || !this._player || !this._ready) return this._availableQualities
    try {
      const levels = this._player.getAvailableQualityLevels?.()
      if (Array.isArray(levels)) {
        const filtered = levels.filter((lvl) => typeof lvl === 'string' && YT_QUALITY_ORDER.includes(lvl))
        if (filtered.length > 0) {
          this._availableQualities = filtered
          return filtered
        }
      }
    } catch { /* ignore */ }
    return this._availableQualities
  }

  destroy() {
    if (this._destroyed) return
    this._cancelPendingPause()
    this._destroyed = true
    this._loadToken += 1
    this._ready = false
    this._pendingCall = null
    this._autoplayPending = false
    this._autoplayRetried = false
    this._suppressExternalPauseUntil = 0
    this._suppressExternalPlayUntil = 0
    this._state = 'idle'
    const player = this._player
    this._player = null
    if (player) {
      try { player.stopVideo?.() } catch { /* ignore */ }
      try { player.destroy?.() } catch { /* ignore */ }
    }
    try {
      if (typeof this._container?.replaceChildren === 'function') {
        this._container.replaceChildren()
      }
    } catch { /* ignore */ }
    this._listeners.clear()
  }
}
