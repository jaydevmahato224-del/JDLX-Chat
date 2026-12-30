import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import {
  ChevronDown,
  Expand,
  Loader2,
  Maximize2,
  Minimize2,
  MonitorUp,
  Pause,
  Move,
  Pin,
  Play,
  RotateCcw,
  Shrink,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
  Volume2,
  X,
} from 'lucide-react'
import { openMusic, resumeRoom, setRoomVideoQuality, useSocial } from './socialStore'
import { useVibeCatalogueState, useVibePlayerState, vibePlayer } from './useVibePlayerStore'
import { YT_QUALITY_LEVELS, formatYouTubeQuality, isValidYouTubeVideoId } from './youtubePlayerAdapter'
import { registerNativeBackHandler } from '../utils/nativeBackHandler'
import { useDesktopVibePip, useVibePictureInPicture } from './useVibePictureInPicture'
import { DesktopPipButton, DesktopPipContent } from './VibeDesktopPip'
import {
  DEFAULT_AMBIENT_DARK,
  DEFAULT_AMBIENT_LIGHT,
  YT_MIN_HEIGHT,
  YT_MIN_WIDTH,
  clampFloatingRect,
  classifyGestureIntent,
  compactFloatingWidth,
  computeDockGeometry,
  computeFloatingBounds,
  computeFullscreenGeometry,
  computeVelocityThrowTarget,
  defaultModeForSurface,
  extractAmbientPalette,
  getYouTubeAnchor,
  loadLayoutPref,
  normalizeSurface,
  registerYouTubeAnchor,
  resolveFloatingGeometry,
  resolveTrackArtworkUrl,
  saveLayoutPref,
  subscribeYouTubeAnchors,
} from './youtubeLayout'

const AUTO_HIDE_CHROME_MS = 3400
const DOUBLE_TAP_MS = 280

function triggerLightHaptic() {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(8)
    }
  } catch { /* ignore unsupported haptics */ }
}

function isActiveYouTubeTrack(track) {
  return Boolean(
    track &&
    track.playback_provider === 'youtube' &&
    isValidYouTubeVideoId(track.youtube_video_id)
  )
}

function statusLabel(status) {
  if (status === 'playing') return 'Playing'
  if (status === 'buffering' || status === 'loading') return 'Buffering'
  if (status === 'error') return 'Error'
  return 'Paused'
}

function readSafeAreaInsets() {
  if (typeof document === 'undefined' || !document.body || typeof window === 'undefined') {
    return { top: 0, right: 0, bottom: 0, left: 0 }
  }
  try {
    const probe = document.createElement('div')
    probe.style.cssText = [
      'position:fixed',
      'visibility:hidden',
      'pointer-events:none',
      'padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)',
    ].join(';')
    document.body.appendChild(probe)
    const cs = window.getComputedStyle(probe)
    const out = {
      top: Math.max(0, Math.round(parseFloat(cs.paddingTop) || 0)),
      right: Math.max(0, Math.round(parseFloat(cs.paddingRight) || 0)),
      bottom: Math.max(0, Math.round(parseFloat(cs.paddingBottom) || 0)),
      left: Math.max(0, Math.round(parseFloat(cs.paddingLeft) || 0)),
    }
    probe.remove()
    return out
  } catch {
    return { top: 0, right: 0, bottom: 0, left: 0 }
  }
}

function readViewportMetrics() {
  if (typeof window === 'undefined') {
    return { vw: 390, vh: 844, offsetTop: 0, offsetLeft: 0 }
  }
  const vv = window.visualViewport
  return {
    pipScale: Math.min((vv?.width || window.innerWidth) / 480, (vv?.height || window.innerHeight) / 270),
    vw: Math.max(240, Math.round(vv?.width || window.innerWidth || 390)),
    vh: Math.max(320, Math.round(vv?.height || window.innerHeight || 844)),
    offsetTop: Math.max(0, Math.round(vv?.offsetTop || 0)),
    offsetLeft: Math.max(0, Math.round(vv?.offsetLeft || 0)),
  }
}

/**
 * Isolated leaf badge rendered inside the existing chat header subtitle row.
 * Zero extra header height; disappears completely when YouTube playback ends.
 */
export const VibeHeaderStatus = memo(function VibeHeaderStatus({ isLight = false }) {
  const { currentTrack, status } = useVibeCatalogueState()
  if (!isActiveYouTubeTrack(currentTrack)) return null
  const label = statusLabel(status)
  return (
    <button
      type="button"
      className="jdlx-yt-header-pill"
      data-theme={isLight ? 'light' : 'dark'}
      data-status={status}
      aria-label={`YouTube ${label}: ${currentTrack.title}. Open player.`}
      onClick={(e) => {
        e.stopPropagation()
        if (useSocial.getState().room) openMusic('room')
        else vibePlayer.setSheetOpen(true)
      }}
    >
      <span aria-hidden="true">YT</span>
      <span className="jdlx-yt-header-pill-label">{label}</span>
    </button>
  )
})

/**
 * Empty layout anchor placed naturally inside VibePage or right below a chat
 * room's header. Reserves exact pixel height only while the single persistent
 * YouTube player host is docked into this surface — zero iframe remounting.
 */
export const VibeYouTubeSlot = memo(function VibeYouTubeSlot({ surface }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return undefined
    return registerYouTubeAnchor(surface, el)
  }, [surface])
  return <div ref={ref} className="jdlx-yt-slot" data-yt-slot={surface} aria-hidden="true" />
})

// Only the controls move into the dialog's action row. The playing iframe
// stays mounted even while the lazy chat sheet opens, closes or changes tab.
function VideoBar({ inSheet, onHover, children, ...props }) {
  const tools = useSyncExternalStore(
    subscribeYouTubeAnchors, () => getYouTubeAnchor('sheet-tools'), () => null
  )
  // An immediate hover reveal moves the rail out from under a click or drag.
  // Give pointer-down precedence and leave touch entirely to the tap handler.
  const hoverTimer = useRef()
  const cancelHover = useCallback(() => clearTimeout(hoverTimer.current), [])
  useEffect(() => cancelHover, [cancelHover, onHover, inSheet])
  const bar = (
    <div className="jdlx-yt-bar" {...props}
      onPointerEnter={(event) => {
        if (!onHover || event.buttons || event.pointerType !== 'mouse' || !window.matchMedia?.('(hover: hover)')?.matches) return
        hoverTimer.current = setTimeout(onHover, 220)
      }}
      onPointerDownCapture={cancelHover}
      onPointerLeave={cancelHover}
    >
      {children}
    </div>
  )
  if (!inSheet) return bar
  return tools && createPortal(bar, tools)
}

// Both the status and quality rows can wrap on narrow cards. Measure them
// only while present, including when switching between the sheet and a float.
function useStripHeight() {
  const [height, setHeight] = useState(0)
  const ref = useCallback((element) => {
    const measure = () => setHeight(Math.ceil(element.getBoundingClientRect().height))
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(element)
    return () => {
      observer?.disconnect()
      setHeight(0)
    }
  }, [])
  return [ref, height]
}

/**
 * Single persistent, policy-compliant YouTube iframe viewport host.
 *
 * Mounted once inside ChatConversation so the iframe survives switches across
 * /vibe, the chat list, individual chat rooms, and expanded/room sheets with
 * uninterrupted playback continuity.
 *
 * Adaptive positioning:
 * - JDLX Vibe page (`surface="vibe"`): inline inside the music page layout;
 *   promotes smoothly to floating when scrolled past so the video stays visible.
 * - Chat list (`surface="list"`): edge-to-edge below the profile header.
 * - Individual chat room (`surface="room"`): docked below the chat header by
 *   default, pushing messages down cleanly (never covering calls/menus/composer).
 *
 * Always respects YouTube's 200x200 CSS px minimum embedded viewport, keeps
 * drag/resize handles strictly outside the iframe, and pauses when suspended.
 */
function VibeYouTubeHost({
  isLight = false,
  suspended = false,
  keyboardOpen = false,
  sheetHidden = false,
  surface = null,
  topClearancePx = 12,
  bottomClearancePx = 78,
}) {
  const {
    currentTrack,
    status,
    error,
    sheetOpen,
    queue,
    currentIndex,
    isRefreshingUrl,
    offline,
    videoQuality = 'auto',
    effectiveQuality = 'auto',
    autoDowngraded = false,
    mutedByAutoplay = false,
  } = useVibePlayerState()
  const roomState = useSocial((s) => s.room)
  const roomModal = useSocial(
    (s) =>
      s.room?.track?.playback_provider === 'youtube' &&
      ['room', 'change', 'enqueue', 'invite', 'switch', 'actions'].includes(s.panel?.view)
  )

  const activeSurface = normalizeSurface(surface)
  const hostRef = useRef(null)
  const bodyRef = useRef(null)
  const mountRef = useRef(null)
  const [statusBarRef, statusHeight] = useStripHeight()
  const [qualityRowRef, qualityHeight] = useStripHeight()
  const dragStateRef = useRef(null)
  const resizeStateRef = useRef(null)
  const fsGestureRef = useRef(null)
  const activePointerCleanupRef = useRef(null)
  const rafRef = useRef(0)
  const prevSettledModeRef = useRef(null)
  const glideTimerRef = useRef(0)
  const chromeTimerRef = useRef(0)
  const fsChromeTimerRef = useRef(0)
  const fsToastTimerRef = useRef(0)
  const lastGrabberTapRef = useRef(0)
  const lastFsTapRef = useRef({ time: 0, side: null })

  const [size, setSize] = useState('compact') // compact | large (legacy/quick toggle)
  const [floatAfterSheet, setFloatAfterSheet] = useState(false)
  const [fullscreenOpen, setFullscreenOpen] = useState(false)
  const [qualityOpen, setQualityOpen] = useState(false)
  const [nativeFsActive, setNativeFsActive] = useState(false)
  const [chromeVisible, setChromeVisible] = useState(false)
  const [fsChromeVisible, setFsChromeVisible] = useState(true)
  const [fsToast, setFsToast] = useState('')
  const [surfacePrefs, setSurfacePrefs] = useState(() => ({
    vibe: loadLayoutPref('vibe'),
    list: loadLayoutPref('list'),
    room: loadLayoutPref('room'),
  }))
  const [viewport, setViewport] = useState(readViewportMetrics)
  const [anchorBox, setAnchorBox] = useState(null)
  const [scrolledOut, setScrolledOut] = useState(false)
  const [interacting, setInteracting] = useState(null) // null | 'drag' | 'resize' | 'fs-swipe'
  const [dragWidth, setDragWidth] = useState(null)
  const [gliding, setGliding] = useState(false)
  const [ambient, setAmbient] = useState(() => (isLight ? DEFAULT_AMBIENT_LIGHT : DEFAULT_AMBIENT_DARK))

  const sheetVisible = sheetOpen && !sheetHidden
  const showPrompt = Boolean(error && (status === 'paused' || status === 'error'))
  const isBuffering = status === 'buffering' || status === 'loading'
  const isPlaying = status === 'playing'
  const desktopPip = useDesktopVibePip(mountRef,
    Boolean(currentTrack && !suspended && !roomState && !currentTrack.social),
    isActiveYouTubeTrack(currentTrack))
  // End/Leave restores a paused solo queue without an iframe. Never reserve
  // an empty viewport for it. Keep loading, buffering and retry controls usable.
  const showPaused = status === 'paused' && vibePlayer.hasYouTubePlayer() &&
    (activeSurface !== 'list' || fullscreenOpen || sheetVisible || roomModal || floatAfterSheet || desktopPip)
  const isYouTube = isActiveYouTubeTrack(currentTrack) &&
    (isPlaying || isBuffering || showPrompt || showPaused)
  const isBusy = isBuffering || isRefreshingUrl
  const hasPrev = currentIndex > 0
  const hasNext = currentIndex + 1 < (queue?.length || 0)
  const qualityBadge = videoQuality === 'auto'
    ? (autoDowngraded && effectiveQuality !== 'auto' ? `Auto · ${formatYouTubeQuality(effectiveQuality)}` : 'Auto')
    : formatYouTubeQuality(videoQuality)
  const applyQuality = useCallback((value) => {
    if (roomState?.mode === 'together') setRoomVideoQuality(value)
    else vibePlayer.setVideoQuality(value)
    setQualityOpen(false)
  }, [roomState?.mode])

  // Auto-exit fullscreen if playback stops, switches to B2, or suspends (call/lock).
  useEffect(() => {
    if ((!isYouTube || suspended || roomModal) && fullscreenOpen) {
      setFullscreenOpen(false)
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        document.exitFullscreen?.().catch?.(() => {})
      }
    }
  }, [isYouTube, suspended, roomModal, fullscreenOpen])

  // Track native OS fullscreen state when user toggles OS fullscreen inside cinema view.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const onFsChange = () => {
      setNativeFsActive(Boolean(document.fullscreenElement === hostRef.current))
    }
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [])

  // Show toast briefly in the fullscreen letterbox band (outside the iframe).
  const flashFsToast = useCallback((label) => {
    setFsToast(label)
    if (fsToastTimerRef.current && typeof window !== 'undefined') {
      window.clearTimeout(fsToastTimerRef.current)
    }
    if (typeof window !== 'undefined') {
      fsToastTimerRef.current = window.setTimeout(() => {
        fsToastTimerRef.current = 0
        setFsToast('')
      }, 900)
    }
  }, [])

  const showChromeBriefly = useCallback(() => {
    setChromeVisible(true)
    if (chromeTimerRef.current && typeof window !== 'undefined') {
      window.clearTimeout(chromeTimerRef.current)
      chromeTimerRef.current = 0
    }
    if (typeof window !== 'undefined' && isPlaying && !showPrompt) {
      chromeTimerRef.current = window.setTimeout(() => {
        chromeTimerRef.current = 0
        setChromeVisible(false)
      }, AUTO_HIDE_CHROME_MS)
    }
  }, [isPlaying, showPrompt])

  // Auto-collapse borderless chrome while playing so video stays edge-to-edge.
  useEffect(() => {
    if (chromeTimerRef.current && typeof window !== 'undefined') {
      window.clearTimeout(chromeTimerRef.current)
      chromeTimerRef.current = 0
    }
    if (!isYouTube || suspended) {
      setChromeVisible(false)
      return undefined
    }
    if (!isPlaying || showPrompt || qualityOpen) {
      setChromeVisible(true)
      return undefined
    }
    // Freeze the current size for the entire gesture, including hidden controls.
    if (interacting) return undefined
    if (chromeVisible && typeof window !== 'undefined') {
      chromeTimerRef.current = window.setTimeout(() => {
        chromeTimerRef.current = 0
        setChromeVisible(false)
      }, AUTO_HIDE_CHROME_MS)
    }
    return undefined
  }, [isYouTube, suspended, isPlaying, showPrompt, qualityOpen, interacting, chromeVisible])

  // Escape and Android hardware Back exit fullscreen cinema mode before anything underneath handles it.
  useEffect(() => {
    if (!fullscreenOpen || typeof window === 'undefined') return undefined
    const closeFullscreen = () => {
      setFullscreenOpen(false)
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        document.exitFullscreen?.().catch?.(() => {})
      }
    }
    const unregisterBack = registerNativeBackHandler(() => {
      closeFullscreen()
      return true
    })
    const onKeyDown = (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopPropagation()
        closeFullscreen()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      unregisterBack()
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [fullscreenOpen])

  // Fullscreen HUD auto-hides softly on landscape/tight viewports when playing.
  useEffect(() => {
    if (fsChromeTimerRef.current && typeof window !== 'undefined') {
      window.clearTimeout(fsChromeTimerRef.current)
      fsChromeTimerRef.current = 0
    }
    if (!fullscreenOpen) {
      setFsChromeVisible(true)
      return undefined
    }
    if (isPlaying && !showPrompt && fsChromeVisible && typeof window !== 'undefined') {
      fsChromeTimerRef.current = window.setTimeout(() => {
        fsChromeTimerRef.current = 0
        setFsChromeVisible(false)
      }, AUTO_HIDE_CHROME_MS + 600)
    }
    return undefined
  }, [fullscreenOpen, isPlaying, showPrompt, fsChromeVisible])

  useEffect(() => () => {
    if (chromeTimerRef.current) window.clearTimeout(chromeTimerRef.current)
    if (fsChromeTimerRef.current) window.clearTimeout(fsChromeTimerRef.current)
    if (fsToastTimerRef.current) window.clearTimeout(fsToastTimerRef.current)
  }, [])

  // Sync saved preference when switching screens.
  useEffect(() => {
    if (!activeSurface) return
    const loaded = loadLayoutPref(activeSurface)
    setSurfacePrefs((prev) => ({ ...prev, [activeSurface]: loaded }))
  }, [activeSurface])

  const savedPref = activeSurface ? surfacePrefs[activeSurface] : null

  // A manual pop-out lasts until leaving the list or closing playback. Keep
  // the previous floating coordinates available for the next explicit pop-out.
  const [listFloating, setListFloating] = useState(false)
  // Minimize this solo session into the same persistent iframe. Keep the
  // saved dock preference intact for the next session and for shared rooms.
  useLayoutEffect(() => {
    if (!isYouTube || roomState) setFloatAfterSheet(false)
    else if (sheetVisible) setFloatAfterSheet(true)
  }, [isYouTube, roomState, sheetVisible])

  const commitSurfacePref = useCallback((targetSurface, patch) => {
    if (!targetSurface) return
    if (targetSurface === 'list' && patch.mode) setListFloating(patch.mode === 'floating')
    saveLayoutPref(targetSurface, targetSurface === 'list' ? { ...patch, mode: null } : patch)
    setSurfacePrefs((prev) => {
      const existing = prev[targetSurface] || {}
      const next = { ...existing, ...patch }
      if (patch.mode === null) delete next.mode
      return { ...prev, [targetSurface]: next }
    })
  }, [])

  useLayoutEffect(() => {
    if (!isYouTube || activeSurface !== 'list') setListFloating(false)
    if (!isYouTube) setQualityOpen(false)
  }, [isYouTube, activeSurface])

  // Pause active YouTube playback whenever calls, privacy shield, or locks suspend media.
  useEffect(() => {
    if (suspended && isYouTube && (status === 'playing' || status === 'buffering' || status === 'loading')) {
      vibePlayer.pause()
    }
  }, [suspended, isYouTube, status])

  // A mixed queue can start a video directly inside an existing PiP window.
  // The controller already owns the right node during an explicit transfer.
  const pipFrame = desktopPip?.moved ? desktopPip.mount : null
  useLayoutEffect(() => {
    if (isYouTube && !suspended) vibePlayer.setYouTubeContainer(pipFrame || mountRef.current)
  }, [isYouTube, suspended, pipFrame])
  useLayoutEffect(() => {
    if (isYouTube && !suspended) return () => vibePlayer.setYouTubeContainer(null)
  }, [isYouTube, suspended])

  // Dynamic ambient lighting sampled from permitted track artwork/thumbnail.
  const artworkUrl = isYouTube ? resolveTrackArtworkUrl(currentTrack) : ''
  useEffect(() => {
    const fallback = isLight ? DEFAULT_AMBIENT_LIGHT : DEFAULT_AMBIENT_DARK
    if (!isYouTube || !artworkUrl) {
      setAmbient(fallback)
      return undefined
    }
    let alive = true
    setAmbient(fallback)
    extractAmbientPalette(artworkUrl, isLight).then((palette) => {
      if (alive) setAmbient(palette)
    })
    return () => { alive = false }
  }, [isYouTube, artworkUrl, isLight])

  // Track viewport changes (keyboard open/close, rotation, window resize).
  useEffect(() => {
    if (typeof window === 'undefined' || !isYouTube) return undefined
    let frame = 0
    const update = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        setViewport(readViewportMetrics())
      })
    }
    window.addEventListener('resize', update, { passive: true })
    window.addEventListener('orientationchange', update, { passive: true })
    const vv = window.visualViewport
    vv?.addEventListener('resize', update, { passive: true })
    vv?.addEventListener('scroll', update, { passive: true })
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', update)
      window.removeEventListener('orientationchange', update)
      vv?.removeEventListener('resize', update)
      vv?.removeEventListener('scroll', update)
    }
  }, [isYouTube])

  // Resolve requested mode for this screen.
  const desiredBaseMode = floatAfterSheet && !roomState ? 'floating' : activeSurface === 'list'
    ? (listFloating ? 'floating' : defaultModeForSurface(activeSurface))
    : savedPref?.mode || defaultModeForSurface(activeSurface)

  // Observe the active surface's layout anchor slot and VibePage scroll position.
  const activeAnchorEl = useSyncExternalStore(
    subscribeYouTubeAnchors, () => getYouTubeAnchor(activeSurface), () => null
  )

  useLayoutEffect(() => {
    if (!isYouTube || suspended || !activeSurface) {
      setAnchorBox(null)
      setScrolledOut(false)
      return undefined
    }
    const el = activeAnchorEl
    if (!el || typeof window === 'undefined') {
      setAnchorBox(null)
      return undefined
    }
    const scrollHost = activeSurface === 'vibe' ? el.closest('.jdlx-vibe-scroll') : null
    const measureBox = (forceSetState = true) => {
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0) {
        if (forceSetState) setAnchorBox(null)
        return null
      }
      const box = {
        left: Math.round(rect.left * 2) / 2,
        top: Math.round(rect.top * 2) / 2,
        width: Math.round(rect.width),
      }
      if (forceSetState) {
        setAnchorBox((prev) =>
          prev &&
          prev.left === box.left &&
          prev.top === box.top &&
          prev.width === box.width
            ? prev
            : box
        )
      }
      if (activeSurface === 'vibe') {
        const scrollTop = scrollHost ? scrollHost.scrollTop : 0
        const hostTop = scrollHost ? scrollHost.getBoundingClientRect().top : Math.max(8, topClearancePx)
        setScrolledOut((prev) => {
          if (scrollTop <= 16) return false
          const threshold = prev ? hostTop + 8 : hostTop - 4
          return rect.top < threshold
        })
      } else {
        setScrolledOut(false)
      }
      return box
    }
    measureBox(true)

    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        measureBox(true)
      })
    }
    let ro = null
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(schedule)
      ro.observe(el)
      if (el.parentElement) ro.observe(el.parentElement)
    }
    let mo = null
    if (typeof MutationObserver === 'function' && el.parentElement) {
      mo = new MutationObserver(schedule)
      mo.observe(el.parentElement, { childList: true, subtree: false })
    }
    window.addEventListener('resize', schedule, { passive: true })
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      ro?.disconnect()
      mo?.disconnect()
      window.removeEventListener('resize', schedule)
    }
  }, [isYouTube, suspended, activeSurface, activeAnchorEl, viewport, topClearancePx])

  // Compute safe floating viewport boundaries.
  const floatingBounds = useMemo(() => {
    const safeTop = viewport.offsetTop + Math.max(10, Number(topClearancePx) || 10)
    const safeBottom = Math.max(
      10,
      keyboardOpen ? 10 : Number(bottomClearancePx) || 78,
    )
    return computeFloatingBounds({
      viewportW: viewport.vw,
      viewportH: viewport.vh,
      topSafe: safeTop,
      bottomSafe: safeBottom,
      leftSafe: viewport.offsetLeft + 10,
      rightSafe: 10,
    })
  }, [viewport, topClearancePx, bottomClearancePx, keyboardOpen])

  // Resolve whether external chrome bars should be expanded or collapsed to borderless pill.
  const effectiveChromeVisible = !activeSurface || chromeVisible || qualityOpen || !isPlaying || showPrompt
  const headerHeight = effectiveChromeVisible ? 51 : 14

  // Compute docked geometry when docked inside an active surface anchor.
  const dockGeometry = useMemo(() => {
    if (!activeSurface || !anchorBox || desiredBaseMode !== 'dock') return null
    const transportH = activeSurface === 'vibe' && effectiveChromeVisible ? 50 : 0
    return computeDockGeometry({
      surface: activeSurface,
      slotWidth: anchorBox.width,
      viewportH: viewport.vh,
      slotTop: anchorBox.top,
      keyboardOpen,
      statusHeight,
      headerHeight,
      transportHeight: transportH,
      preferredWidth: activeSurface === 'list' ? null : savedPref?.width ?? null,
    })
  }, [activeSurface, anchorBox, desiredBaseMode, viewport.vh, keyboardOpen, statusHeight, savedPref?.width, headerHeight, effectiveChromeVisible])

  // Determine final effective display mode:
  // room > fullscreen > sheet > floating > dock
  const mode = useMemo(() => {
    if (roomModal) return 'room'
    if (fullscreenOpen) return 'fullscreen'
    if (sheetVisible) return 'sheet'
    if (!activeSurface) return 'dock'
    if (desiredBaseMode === 'floating') return 'floating'
    if (activeSurface === 'vibe' && scrolledOut) return 'floating'
    if (activeSurface === 'room' && dockGeometry?.insufficientSpace) return 'floating'
    if (!anchorBox && activeSurface !== 'list') return 'floating'
    return 'dock'
  }, [roomModal, fullscreenOpen, sheetVisible, activeSurface, desiredBaseMode, scrolledOut, dockGeometry?.insufficientSpace, anchorBox])

  const soloVideo = isYouTube && !suspended && !roomState && !currentTrack.social
  useVibePictureInPicture(mountRef, soloVideo && isPlaying && !sheetHidden && !keyboardOpen, mode)

  // The cross-origin frame consumes its own gestures. Only a collapsed mini
  // player uses the mount for dragging. A tap gives input back to the player.
  const floatingSolo = mode === 'floating' && soloVideo && !desktopPip?.moved
  const canDragVideo = floatingSolo && !effectiveChromeVisible
  useLayoutEffect(() => {
    if (floatingSolo) setChromeVisible(false)
  }, [floatingSolo])

  const isDockedInSlot = Boolean(
    activeSurface &&
    mode === 'dock' &&
    activeAnchorEl &&
    anchorBox &&
    dockGeometry
  )

  // Enable a brief GPU glide transition only when flipping between settled dock <-> floating.
  useLayoutEffect(() => {
    if (!isYouTube || suspended || !activeSurface) {
      prevSettledModeRef.current = null
      setGliding(false)
      return undefined
    }
    const anchorPending = desiredBaseMode === 'dock' && activeAnchorEl && !anchorBox
    if (anchorPending) return undefined
    const prev = prevSettledModeRef.current
    prevSettledModeRef.current = mode
    if (
      prev &&
      prev !== mode &&
      ((prev === 'dock' && mode === 'floating') || (prev === 'floating' && mode === 'dock'))
    ) {
      setGliding(true)
      if (glideTimerRef.current) window.clearTimeout(glideTimerRef.current)
      glideTimerRef.current = window.setTimeout(() => {
        glideTimerRef.current = 0
        setGliding(false)
      }, 290)
    }
    return undefined
  }, [isYouTube, suspended, activeSurface, desiredBaseMode, activeAnchorEl, anchorBox, mode])

  useEffect(() => () => {
    if (glideTimerRef.current && typeof window !== 'undefined') {
      window.clearTimeout(glideTimerRef.current)
      glideTimerRef.current = 0
    }
  }, [])

  // Zero-lag GPU transform sync for scroll (VibePage) and ancestor slide/enter
  // transforms (.mobile-chat-pane, .jdlx-vibe-page) without React re-renders.
  useEffect(() => {
    if (!isYouTube || suspended || !activeSurface || !activeAnchorEl || typeof window === 'undefined') {
      return undefined
    }
    const scrollHost = activeSurface === 'vibe' ? activeAnchorEl.closest('.jdlx-vibe-scroll') : null
    const motionHost = activeAnchorEl.closest('.mobile-chat-pane, .jdlx-chat-list-pane, .jdlx-vibe-page')

    let scrollRaf = 0
    let followRaf = 0
    let lastLeft = Number.NaN
    let lastTop = Number.NaN
    let settledFrames = 0
    let followStart = 0

    const applyTransform = () => {
      const rect = activeAnchorEl.getBoundingClientRect()
      if (rect.width <= 0) return rect
      const x = Math.round(rect.left * 2) / 2
      const y = Math.round(rect.top * 2) / 2
      const host = hostRef.current
      if (host && mode === 'dock' && !dragStateRef.current && !resizeStateRef.current && !gliding) {
        host.style.transform = `translate3d(${x}px, ${y}px, 0)`
      }
      if (activeSurface === 'vibe') {
        const scrollTop = scrollHost ? scrollHost.scrollTop : 0
        const hostTop = scrollHost ? scrollHost.getBoundingClientRect().top : Math.max(8, topClearancePx)
        setScrolledOut((prev) => {
          if (scrollTop <= 16) return false
          const threshold = prev ? hostTop + 8 : hostTop - 4
          return rect.top < threshold
        })
      }
      return rect
    }

    const onScroll = () => {
      if (scrollRaf) return
      scrollRaf = window.requestAnimationFrame(() => {
        scrollRaf = 0
        applyTransform()
      })
    }

    const stepFollow = (ts) => {
      followRaf = 0
      const rect = applyTransform()
      const unchanged = rect &&
        Math.abs(rect.left - lastLeft) < 0.5 &&
        Math.abs(rect.top - lastTop) < 0.5
      if (rect) {
        lastLeft = rect.left
        lastTop = rect.top
      }
      settledFrames = unchanged ? settledFrames + 1 : 0
      if (settledFrames < 6 && ts - followStart < 450) {
        followRaf = window.requestAnimationFrame(stepFollow)
      }
    }

    const startFollow = () => {
      if (mode !== 'dock') return
      settledFrames = 0
      followStart = typeof performance !== 'undefined' ? performance.now() : 0
      if (!followRaf) {
        followRaf = window.requestAnimationFrame(stepFollow)
      }
    }

    // Sync immediately once docked (and follow any active page-enter or pane slide-in animation).
    if (mode === 'dock') {
      startFollow()
    }

    scrollHost?.addEventListener('scroll', onScroll, { passive: true })
    motionHost?.addEventListener('transitionstart', startFollow)
    motionHost?.addEventListener('transitionrun', startFollow)
    motionHost?.addEventListener('transitionend', onScroll)
    motionHost?.addEventListener('animationstart', startFollow)
    motionHost?.addEventListener('animationend', onScroll)
    motionHost?.addEventListener('touchmove', startFollow, { passive: true })
    motionHost?.addEventListener('touchend', startFollow, { passive: true })
    motionHost?.addEventListener('touchcancel', startFollow, { passive: true })
    return () => {
      if (scrollRaf) window.cancelAnimationFrame(scrollRaf)
      if (followRaf) window.cancelAnimationFrame(followRaf)
      scrollHost?.removeEventListener('scroll', onScroll)
      motionHost?.removeEventListener('transitionstart', startFollow)
      motionHost?.removeEventListener('transitionrun', startFollow)
      motionHost?.removeEventListener('transitionend', onScroll)
      motionHost?.removeEventListener('animationstart', startFollow)
      motionHost?.removeEventListener('animationend', onScroll)
      motionHost?.removeEventListener('touchmove', startFollow)
      motionHost?.removeEventListener('touchend', startFollow)
      motionHost?.removeEventListener('touchcancel', startFollow)
    }
  }, [isYouTube, suspended, activeSurface, activeAnchorEl, mode, gliding, topClearancePx])

  // Clear imperative transform/width when switching to CSS-positioned modes (fullscreen/sheet/room/legacy).
  useLayoutEffect(() => {
    const host = hostRef.current
    if (host && (mode === 'fullscreen' || mode === 'sheet' || mode === 'room' || !activeSurface)) {
      host.style.transform = ''
      host.style.width = ''
    }
    if (bodyRef.current && mode !== 'fullscreen') {
      bodyRef.current.style.transform = ''
    }
  }, [mode, activeSurface])

  // Reserve exact slot height so inline VibePage content and chat room messages
  // shift cleanly beneath the single persistent player with zero overlap or gap.
  useLayoutEffect(() => {
    if (typeof document === 'undefined') return undefined
    if (!isYouTube || suspended || !isDockedInSlot || !dockGeometry) return undefined
    const activeEl = activeAnchorEl
    activeEl.dataset.docked = 'true'
    activeEl.style.height = `${dockGeometry.totalHeight}px`
    activeEl.style.marginBottom = activeSurface === 'vibe' ? '16px' : '0px'
    const hostEl = hostRef.current
    let ro = null
    if (activeEl && hostEl && typeof ResizeObserver === 'function') {
      const syncRenderedHeight = () => {
        const measured = Math.ceil(hostEl.getBoundingClientRect().height)
        if (measured >= YT_MIN_HEIGHT && !dragStateRef.current && !resizeStateRef.current) {
          activeEl.style.height = `${measured}px`
        }
      }
      syncRenderedHeight()
      ro = new ResizeObserver(syncRenderedHeight)
      ro.observe(hostEl)
    }
    return () => {
      ro?.disconnect()
      delete activeEl.dataset.docked
      activeEl.style.height = '0px'
      activeEl.style.marginBottom = '0px'
    }
  }, [isYouTube, suspended, isDockedInSlot, activeSurface, dockGeometry, activeAnchorEl])

  // Also keep live height var so VibePlayerSheet / MusicSheet backdrops offset cleanly.
  useLayoutEffect(() => {
    if (typeof document === 'undefined') return undefined
    const rootStyle = document.documentElement.style
    if (!isYouTube || suspended || (mode !== 'sheet' && mode !== 'room')) {
      rootStyle.removeProperty('--jdlx-yt-host-height')
      return undefined
    }
    const el = hostRef.current
    if (!el) return undefined
    const syncHeight = () => {
      const h = el.getBoundingClientRect().height
      if (h > 0) rootStyle.setProperty('--jdlx-yt-host-height', `${h}px`)
    }
    syncHeight()
    let observer = null
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(syncHeight)
      observer.observe(el)
    }
    return () => {
      observer?.disconnect()
      rootStyle.removeProperty('--jdlx-yt-host-height')
    }
  }, [isYouTube, suspended, mode, status, error])

  // Compute floating & fullscreen geometries.
  const showResizeFooter = Boolean(activeSurface && mode === 'floating' && !keyboardOpen)
  const floatingChromeHeight = headerHeight + (showResizeFooter ? 14 : 0) + qualityHeight
  const floatingGeo = useMemo(() => {
    if (mode !== 'floating') return null
    const savedWidth = dragWidth ?? (size === 'large'
      ? Math.max(savedPref?.width || 0, Math.min(420, floatingBounds.maxWidth))
      : savedPref?.width)
    return resolveFloatingGeometry({
      saved: { ...savedPref, width: savedWidth },
      bounds: floatingBounds,
      chromeHeight: floatingChromeHeight,
      compact: soloVideo && size === 'compact',
      keyboardOpen,
      statusHeight,
    })
  }, [mode, savedPref, size, dragWidth, floatingBounds, floatingChromeHeight, keyboardOpen, statusHeight, soloVideo])

  const fsSafeInsets = useMemo(() => {
    if (mode !== 'fullscreen') return { top: 0, right: 0, bottom: 0, left: 0 }
    return readSafeAreaInsets()
    // Re-measure only on mode/viewport changes (never on HUD visibility toggles).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, viewport.vw, viewport.vh])

  const fullscreenGeo = useMemo(() => {
    if (mode !== 'fullscreen') return null
    const natural = computeFullscreenGeometry({
      viewportW: viewport.vw,
      viewportH: viewport.vh,
      topSafe: fsSafeInsets.top,
      bottomSafe: fsSafeInsets.bottom,
      leftSafe: fsSafeInsets.left,
      rightSafe: fsSafeInsets.right,
    })
    if (natural.hasVerticalBands) {
      return { ...natural, flow: 'bands', safe: fsSafeInsets }
    }
    // On landscape phones / desktop where vertical letterbox bands are too thin
    // for the HUD, keep fixed top/bottom flex bars strictly outside the iframe
    // so controls stay reachable (even on exact 16:9 screens) with zero overlap
    // and zero resize flicker during playback.
    const hudReserveY = viewport.vh <= 520
      ? (showPrompt ? 156 : 108)
      : (showPrompt ? 228 : 180)
    const stacked = computeFullscreenGeometry({
      viewportW: viewport.vw,
      viewportH: viewport.vh,
      topSafe: fsSafeInsets.top,
      bottomSafe: fsSafeInsets.bottom,
      leftSafe: fsSafeInsets.left,
      rightSafe: fsSafeInsets.right,
      hudReserveY,
    })
    return { ...stacked, flow: 'stacked', safe: fsSafeInsets }
  }, [mode, viewport.vw, viewport.vh, fsSafeInsets, showPrompt])

  const toggleFullscreen = useCallback((nextValue) => {
    setFullscreenOpen((prev) => {
      const next = typeof nextValue === 'boolean' ? nextValue : !prev
      if (next !== prev) triggerLightHaptic()
      if (!next && typeof document !== 'undefined' && document.fullscreenElement) {
        document.exitFullscreen?.().catch?.(() => {})
      }
      return next
    })
    setFsChromeVisible(true)
  }, [])

  const toggleNativeOsFullscreen = useCallback(() => {
    if (typeof document === 'undefined' || !hostRef.current) return
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch?.(() => {})
    } else {
      hostRef.current.requestFullscreen?.().catch?.(() => {
        flashFsToast('Use device rotate for full landscape')
      })
    }
  }, [flashFsToast])

  // Do not let an old pointer move a different surface, or save its position
  // after a sheet, call or external PiP session has taken over.
  useLayoutEffect(() => {
    setInteracting(null)
    setDragWidth(null)
    return () => {
      activePointerCleanupRef.current?.()
      activePointerCleanupRef.current = null
      dragStateRef.current = null
      resizeStateRef.current = null
      fsGestureRef.current = null
      if (rafRef.current && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
    }
  }, [activeSurface, mode, isYouTube, suspended, pipFrame])

  // Shared touch & mouse gestures for the floating video, rail and split side panel.
  // Supports: tap (toggle borderless controls), double-tap (fullscreen),
  // swipe-down on docked player (enter fullscreen), swipe left/right on split panel (skip),
  // and drag + velocity-aware iOS PiP corner flick snapping.
  const handleDragStart = useCallback((event) => {
    if (!activeSurface || mode === 'sheet' || mode === 'room' || mode === 'fullscreen') return
    if (event.isPrimary === false || (event.button != null && event.button !== 0)) return
    if (event.target?.closest?.('button')) return showChromeBriefly()

    const el = hostRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const startX = event.clientX
    const startY = event.clientY
    const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const originLeft = Math.round(rect.left)
    const originTop = Math.round(rect.top)
    const startWidth = Math.round(rect.width)
    const startHeight = Math.round(rect.height)
    const pointerId = event.pointerId
    const wasDocked = mode === 'dock'
    const fromVideo = event.currentTarget === mountRef.current
    const isSplitTarget = Boolean(event.currentTarget?.classList?.contains?.('jdlx-yt-side'))
    if (fromVideo) event.preventDefault()
    let width = startWidth
    let height = startHeight

    activePointerCleanupRef.current?.()
    dragStateRef.current = { moved: false, dx: 0, dy: 0, lastX: startX, lastY: startY, lastT: startTime, vx: 0, vy: 0 }
    try { event.currentTarget?.setPointerCapture?.(pointerId) } catch { /* ignore */ }

    const applyTransform = () => {
      rafRef.current = 0
      const ds = dragStateRef.current
      if (!ds || !hostRef.current) return
      hostRef.current.style.transform = `translate3d(${originLeft + ds.dx}px, ${originTop + ds.dy}px, 0)`
    }

    const onMove = (ev) => {
      if (ev.pointerId !== pointerId || !dragStateRef.current) return
      const ds = dragStateRef.current
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      const dt = Math.max(8, now - ds.lastT)
      ds.vx = (ev.clientX - ds.lastX) / dt
      ds.vy = (ev.clientY - ds.lastY) / dt
      ds.lastX = ev.clientX
      ds.lastY = ev.clientY
      ds.lastT = now

      const rawDx = ev.clientX - startX
      const rawDy = ev.clientY - startY
      if (!ds.moved && Math.hypot(rawDx, rawDy) <= (fromVideo ? 8 : 5)) return
      if (!ds.moved) {
        ds.moved = true
        // Older saved layouts may fill the entire phone width. A sideways
        // pull can still move them. Vertical drags keep the chosen size.
        if (fromVideo && width >= floatingBounds.maxX - floatingBounds.minX && Math.abs(rawDx) > Math.abs(rawDy)) {
          width = compactFloatingWidth(floatingBounds)
          height = Math.max(YT_MIN_HEIGHT, Math.round(width * 9 / 16)) + floatingChromeHeight + statusHeight
          setDragWidth(width)
        }
        setInteracting('drag')
      }
      if (wasDocked) {
        // Free preview while dragging out of a docked slot.
        ds.dx = Math.round(rawDx)
        ds.dy = Math.round(rawDy)
      } else {
        const offset = (startWidth - width) * (startX - originLeft) / startWidth
        const clamped = clampFloatingRect(
          { x: originLeft + offset + rawDx, y: originTop + rawDy, width, height },
          floatingBounds,
        )
        ds.dx = clamped.x - originLeft
        ds.dy = clamped.y - originTop
      }
      if (!rafRef.current && typeof window !== 'undefined') {
        rafRef.current = window.requestAnimationFrame(applyTransform)
      }
    }

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
      if (activePointerCleanupRef.current === cleanup) activePointerCleanupRef.current = null
    }

    const onEnd = (ev) => {
      if (ev.pointerId !== pointerId) return
      // A short flick can end between two pointermove samples.
      const last = dragStateRef.current
      if (ev.type === 'pointerup' && last && (ev.clientX !== last.lastX || ev.clientY !== last.lastY)) onMove(ev)
      cleanup()
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
      const ds = dragStateRef.current
      dragStateRef.current = null
      setInteracting(null)
      setDragWidth(null)
      if (!ds) return

      if (ev.type === 'pointercancel') {
        if (hostRef.current) {
          hostRef.current.style.transform = `translate3d(${originLeft}px, ${originTop}px, 0)`
        }
        return
      }

      // At a screen edge the card can be stationary during a real swipe.
      const intent = classifyGestureIntent({ dx: ds.lastX - startX, dy: ds.lastY - startY, tapThreshold: 8, swipeThreshold: 48 })

      if (!ds.moved || (!fromVideo && intent === 'tap')) {
        if (ds.moved && hostRef.current) {
          hostRef.current.style.transform = `translate3d(${originLeft}px, ${originTop}px, 0)`
        }
        if (fromVideo) {
          showChromeBriefly()
          return
        }
        const now = Date.now()
        if (now - lastGrabberTapRef.current < DOUBLE_TAP_MS) {
          lastGrabberTapRef.current = 0
          toggleFullscreen(true)
        } else {
          lastGrabberTapRef.current = now
          if (chromeVisible) setChromeVisible(false)
          else showChromeBriefly()
        }
        return
      }

      // On docked player, a crisp downward swipe opens true borderless Fullscreen cinema.
      if (wasDocked && intent === 'swipe-down') {
        if (hostRef.current) {
          hostRef.current.style.transform = `translate3d(${originLeft}px, ${originTop}px, 0)`
        }
        toggleFullscreen(true)
        return
      }

      // On wide split side panel, horizontal swipe skips Prev/Next track effortlessly.
      if (isSplitTarget && (intent === 'swipe-left' || intent === 'swipe-right')) {
        if (hostRef.current) {
          hostRef.current.style.transform = `translate3d(${originLeft}px, ${originTop}px, 0)`
        }
        if (intent === 'swipe-left' && hasNext) {
          triggerLightHaptic()
          vibePlayer.playNext()
        } else if (intent === 'swipe-right' && hasPrev) {
          triggerLightHaptic()
          vibePlayer.playPrevious()
        }
        return
      }

      if (wasDocked && Math.hypot(ds.dx, ds.dy) < 22) {
        if (hostRef.current) {
          hostRef.current.style.transform = `translate3d(${originLeft}px, ${originTop}px, 0)`
        }
        return
      }

      const targetW = wasDocked
        ? Math.min(396, soloVideo && size === 'compact' ? compactFloatingWidth(floatingBounds) : floatingBounds.maxWidth)
        : width
      const targetH = wasDocked
        ? Math.round(Math.max(YT_MIN_HEIGHT, targetW * 9 / 16)) + floatingChromeHeight + statusHeight
        : height
      // Holding still before release should place the card, not fling it.
      const flick = performance.now() - ds.lastT < 90
      const snapped = computeVelocityThrowTarget(
        { x: originLeft + ds.dx, y: originTop + ds.dy, width: targetW, height: targetH, vx: flick ? ds.vx : 0, vy: flick ? ds.vy : 0 },
        floatingBounds,
      )
      if (hostRef.current) {
        hostRef.current.style.transform = `translate3d(${snapped.x}px, ${snapped.y}px, 0)`
      }
      triggerLightHaptic()
      if (width !== startWidth) setSize('compact')
      commitSurfacePref(activeSurface, {
        mode: 'floating',
        x: snapped.x,
        y: snapped.y,
        width: snapped.width,
      })
    }

    activePointerCleanupRef.current = cleanup
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
  }, [activeSurface, mode, floatingBounds, floatingChromeHeight, statusHeight, commitSurfacePref, chromeVisible, showChromeBriefly, toggleFullscreen, hasNext, hasPrev, soloVideo, size])

  // Fullscreen cinema canvas gestures (strictly outside the iframe):
  // - Swipe DOWN -> smoothly dismisses fullscreen with live vertical drag & scale
  // - Swipe LEFT/RIGHT -> Next / Previous track
  // - Single tap -> toggles fullscreen HUD bars
  // - Double tap left/right -> Seek -10s / +10s
  const handleFullscreenPointerDown = useCallback((event) => {
    if (mode !== 'fullscreen') return
    if (event.button != null && event.button !== 0) return
    if (event.target?.closest?.('button') || event.target?.closest?.('.jdlx-yt-frame-wrap')) return

    const startX = event.clientX
    const startY = event.clientY
    const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const pointerId = event.pointerId

    activePointerCleanupRef.current?.()
    fsGestureRef.current = { dx: 0, dy: 0, lastY: startY, lastT: startTime, vy: 0, moved: false }
    try { event.currentTarget?.setPointerCapture?.(pointerId) } catch { /* ignore */ }

    const applyFsTransform = () => {
      rafRef.current = 0
      const gs = fsGestureRef.current
      if (!gs || !bodyRef.current) return
      if (gs.dy > 0 && Math.abs(gs.dy) >= Math.abs(gs.dx)) {
        const scale = Math.max(0.84, 1 - gs.dy / 1600)
        bodyRef.current.style.transform = `translate3d(0px, ${gs.dy}px, 0) scale(${scale.toFixed(3)})`
      } else if (Math.abs(gs.dx) > Math.abs(gs.dy)) {
        const shiftX = Math.max(-64, Math.min(64, gs.dx * 0.4))
        bodyRef.current.style.transform = `translate3d(${shiftX.toFixed(1)}px, 0px, 0)`
      }
    }

    const onMove = (ev) => {
      if (ev.pointerId !== pointerId || !fsGestureRef.current) return
      const gs = fsGestureRef.current
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      const dt = Math.max(8, now - gs.lastT)
      gs.vy = (ev.clientY - gs.lastY) / dt
      gs.lastY = ev.clientY
      gs.lastT = now
      gs.dx = ev.clientX - startX
      gs.dy = ev.clientY - startY
      if (!gs.moved && Math.hypot(gs.dx, gs.dy) >= 6) {
        gs.moved = true
        setInteracting('fs-swipe')
      }
      if (gs.moved && !rafRef.current && typeof window !== 'undefined') {
        rafRef.current = window.requestAnimationFrame(applyFsTransform)
      }
    }

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
      if (activePointerCleanupRef.current === cleanup) activePointerCleanupRef.current = null
    }

    const onEnd = (ev) => {
      if (ev.pointerId !== pointerId) return
      cleanup()
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
      const gs = fsGestureRef.current
      fsGestureRef.current = null
      setInteracting(null)
      if (bodyRef.current) bodyRef.current.style.transform = ''
      if (!gs || ev.type === 'pointercancel') return

      const intent = classifyGestureIntent({ dx: gs.dx, dy: gs.dy, tapThreshold: 10, swipeThreshold: 56 })
      if (intent === 'tap') {
        const vw = viewport.vw || 390
        const side = startX < vw / 2 ? 'left' : 'right'
        const now = Date.now()
        if (lastFsTapRef.current.side === side && now - lastFsTapRef.current.time < DOUBLE_TAP_MS) {
          lastFsTapRef.current = { time: 0, side: null }
          const curTime = vibePlayer.getState?.()?.currentTime || 0
          const dur = vibePlayer.getState?.()?.duration || 0
          const delta = side === 'left' ? -10 : 10
          const nextTime = Math.max(0, dur > 0 ? Math.min(dur, curTime + delta) : curTime + delta)
          vibePlayer.seekTo?.(nextTime)
          triggerLightHaptic()
          flashFsToast(side === 'left' ? '−10s' : '+10s')
        } else {
          lastFsTapRef.current = { time: now, side }
          setFsChromeVisible((prev) => !prev)
        }
        return
      }

      if (intent === 'swipe-down' || (gs.dy > 32 && gs.vy > 0.55)) {
        toggleFullscreen(false)
        return
      }
      if (intent === 'swipe-left' && hasNext) {
        triggerLightHaptic()
        vibePlayer.playNext()
        flashFsToast('Next track')
      } else if (intent === 'swipe-right' && hasPrev) {
        triggerLightHaptic()
        vibePlayer.playPrevious()
        flashFsToast('Previous track')
      }
    }

    activePointerCleanupRef.current = cleanup
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
  }, [mode, viewport.vw, hasNext, hasPrev, toggleFullscreen, flashFsToast])

  // Smooth aspect-ratio-locked resize via external corner handles.
  const handleResizeStart = useCallback((corner, event) => {
    if (!activeSurface || mode !== 'floating') return
    if (event.button != null && event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()

    const el = hostRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const startX = event.clientX
    const originLeft = Math.round(rect.left)
    const originRight = Math.round(rect.right)
    const originTop = Math.round(rect.top)
    const originWidth = Math.round(rect.width)
    const pointerId = event.pointerId
    const sign = corner === 'left' ? -1 : 1

    activePointerCleanupRef.current?.()
    resizeStateRef.current = { width: originWidth, left: originLeft }
    setInteracting('resize')
    try { event.currentTarget?.setPointerCapture?.(pointerId) } catch { /* ignore */ }

    const applyResize = () => {
      rafRef.current = 0
      const rs = resizeStateRef.current
      const node = hostRef.current
      if (!rs || !node) return
      const frameEl = node.querySelector('.jdlx-yt-frame-wrap')
      const frameH = Math.max(YT_MIN_HEIGHT, Math.round(rs.width * 9 / 16))
      node.style.width = `${rs.width}px`
      node.style.transform = `translate3d(${rs.left}px, ${originTop}px, 0)`
      if (frameEl) {
        frameEl.style.width = '100%'
        frameEl.style.height = `${frameH}px`
      }
    }

    const onMove = (ev) => {
      if (ev.pointerId !== pointerId || !resizeStateRef.current) return
      const deltaW = (ev.clientX - startX) * sign
      const maxW = Math.min(
        floatingBounds.maxWidth,
        corner === 'left' ? originRight - floatingBounds.minX : floatingBounds.maxX - originLeft,
      )
      const nextW = Math.round(Math.max(YT_MIN_WIDTH, Math.min(maxW, originWidth + deltaW)))
      const nextLeft = corner === 'left' ? originRight - nextW : originLeft
      resizeStateRef.current = { width: nextW, left: nextLeft }
      if (!rafRef.current && typeof window !== 'undefined') {
        rafRef.current = window.requestAnimationFrame(applyResize)
      }
    }

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
      if (activePointerCleanupRef.current === cleanup) activePointerCleanupRef.current = null
    }

    const onEnd = (ev) => {
      if (ev.pointerId !== pointerId) return
      cleanup()
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
      const rs = resizeStateRef.current
      resizeStateRef.current = null
      setInteracting(null)
      if (!rs) return
      if (ev.type === 'pointercancel') {
        if (hostRef.current) {
          const frameEl = hostRef.current.querySelector('.jdlx-yt-frame-wrap')
          hostRef.current.style.width = `${originWidth}px`
          hostRef.current.style.transform = `translate3d(${originLeft}px, ${originTop}px, 0)`
          if (frameEl) {
            frameEl.style.width = '100%'
            frameEl.style.height = `${Math.max(YT_MIN_HEIGHT, Math.round(originWidth * 9 / 16))}px`
          }
        }
        return
      }
      const frameH = Math.max(YT_MIN_HEIGHT, Math.round(rs.width * 9 / 16))
      const totalH = frameH + floatingChromeHeight + statusHeight
      const clamped = clampFloatingRect(
        { x: rs.left, y: originTop, width: rs.width, height: totalH },
        floatingBounds,
      )
      if (hostRef.current) {
        const frameEl = hostRef.current.querySelector('.jdlx-yt-frame-wrap')
        hostRef.current.style.width = `${clamped.width}px`
        hostRef.current.style.transform = `translate3d(${clamped.x}px, ${clamped.y}px, 0)`
        if (frameEl) {
          frameEl.style.width = '100%'
          frameEl.style.height = `${Math.max(YT_MIN_HEIGHT, Math.round(clamped.width * 9 / 16))}px`
        }
      }
      setSize(clamped.width >= 380 ? 'large' : 'compact')
      commitSurfacePref(activeSurface, {
        mode: 'floating',
        width: clamped.width,
        x: clamped.x,
        y: clamped.y,
      })
    }

    activePointerCleanupRef.current = cleanup
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
  }, [activeSurface, mode, floatingBounds, floatingChromeHeight, statusHeight, commitSurfacePref])

  const pipContent = desktopPip && <DesktopPipContent session={desktopPip} />
  if (!isYouTube || suspended) return pipContent

  const canDockOnSurface = Boolean(activeAnchorEl)
  const isSplitLayout = Boolean(isDockedInSlot && dockGeometry?.layout === 'split')
  const compactFloat = mode === 'floating' && floatingGeo.width < 275
  const pipButton = soloVideo && !offline && (isPlaying || showPaused || desktopPip) && <DesktopPipButton />

  // Compute GPU-composited transform positioning & exact iframe dimensions (zero CSS guesswork).
  const hostStyle = {
    '--yt-pip-scale': viewport.pipScale,
    '--yt-glow': ambient.glowA,
    '--yt-glow-secondary': ambient.glowB,
    '--yt-border-glow': ambient.borderGlow,
  }
  const frameWrapStyle = {}

  if (mode === 'fullscreen' && fullscreenGeo) {
    frameWrapStyle.width = `${fullscreenGeo.frameWidth}px`
    frameWrapStyle.height = `${fullscreenGeo.frameHeight}px`
  } else if (mode === 'floating' && floatingGeo) {
    hostStyle.left = '0px'
    hostStyle.top = '0px'
    hostStyle.right = 'auto'
    hostStyle.bottom = 'auto'
    hostStyle.width = `${floatingGeo.width}px`
    hostStyle.transform = `translate3d(${floatingGeo.left}px, ${floatingGeo.top}px, 0)`
    frameWrapStyle.width = '100%'
    frameWrapStyle.height = `${floatingGeo.frameHeight}px`
  } else if (isDockedInSlot && anchorBox && dockGeometry) {
    hostStyle.left = '0px'
    hostStyle.top = '0px'
    hostStyle.right = 'auto'
    hostStyle.bottom = 'auto'
    hostStyle.width = `${dockGeometry.width}px`
    if (activeSurface !== 'list') hostStyle.minHeight = `${dockGeometry.totalHeight}px`
    hostStyle.transform = `translate3d(${anchorBox.left}px, ${anchorBox.top}px, 0)`
    frameWrapStyle.width = isSplitLayout ? `${dockGeometry.frameWidth}px` : '100%'
    frameWrapStyle.height = `${dockGeometry.frameHeight}px`
  }

  const toggleSizeQuick = () => {
    const nextSize = size === 'large' ? 'compact' : 'large'
    setSize(nextSize)
    if (activeSurface && mode === 'floating') {
      const targetW = nextSize === 'large'
        ? Math.min(420, floatingBounds.maxWidth)
        : Math.min(300, soloVideo ? compactFloatingWidth(floatingBounds) : floatingBounds.maxWidth)
      const frameH = Math.max(YT_MIN_HEIGHT, Math.round(targetW * 9 / 16))
      const clamped = clampFloatingRect(
        {
          x: floatingGeo?.left ?? floatingBounds.maxX - targetW,
          y: floatingGeo?.top ?? floatingBounds.maxY - (frameH + floatingChromeHeight + statusHeight),
          width: targetW,
          height: frameH + floatingChromeHeight + statusHeight,
        },
        floatingBounds,
      )
      commitSurfacePref(activeSurface, {
        mode: 'floating',
        width: clamped.width,
        x: clamped.x,
        y: clamped.y,
      })
    }
  }

  const closePlayer = () => {
    if (fullscreenOpen) toggleFullscreen(false)
    if (roomState) {
      // Leaving a shared player needs the same confirmation as switching tracks.
      if (sheetOpen) vibePlayer.setSheetOpen(false)
      openMusic('switch', roomModal ? { back: { view: 'room' } } : {})
    } else vibePlayer.stopAndReset()
  }

  const openQueue = () => roomState ? openMusic('room')
    : vibePlayer.setSheetOpen(!sheetOpen, { bounds: hostRef.current?.getBoundingClientRect() })
  const togglePlayback = () => {
    if (roomState) return showPrompt && roomState.playing ? resumeRoom() : openMusic('room')
    return status === 'error' ? vibePlayer.retryCurrent() : vibePlayer.togglePlayPause()
  }

  const switchToDock = () => {
    if (!activeSurface) return
    setFloatAfterSheet(false)
    setScrolledOut(false)
    commitSurfacePref(activeSurface, { mode: 'dock' })
  }

  const switchToFloat = () => {
    if (!activeSurface) return
    commitSurfacePref(activeSurface, { mode: 'floating' })
  }

  return (
    <aside
      ref={hostRef}
      className="jdlx-yt-host"
      data-solo-video={soloVideo || undefined}
      style={hostStyle}
      data-theme={isLight ? 'light' : 'dark'}
      data-surface={activeSurface || 'legacy'}
      data-layout={isSplitLayout ? 'split' : 'stacked'}
      data-expanded={sheetVisible ? 'true' : 'false'}
      data-mode={mode}
      data-size={size}
      data-status={status}
      data-chrome={effectiveChromeVisible ? 'visible' : 'hidden'}
      data-fs-chrome={fsChromeVisible ? 'visible' : 'hidden'}
      data-fs-flow={mode === 'fullscreen' ? fullscreenGeo?.flow : undefined}
      data-keyboard={keyboardOpen ? 'true' : 'false'}
      data-interacting={interacting || undefined}
      data-gliding={gliding ? 'true' : undefined}
      onPointerDown={mode === 'fullscreen' ? handleFullscreenPointerDown : undefined}
      aria-label={`YouTube player: ${currentTrack.title}`}
    >
      {/* Fullscreen borderless top safe-area HUD (lives strictly outside iframe) */}
      {mode === 'fullscreen' && (
        <div className="jdlx-yt-fs-top">
          <button
            type="button"
            className="jdlx-yt-fs-icon-btn"
            aria-label="Exit fullscreen"
            title="Exit fullscreen (swipe down)"
            onClick={() => toggleFullscreen(false)}
          >
            <ChevronDown size={20} aria-hidden="true" />
          </button>
          <div className="jdlx-yt-fs-top-meta">
            <span className="jdlx-yt-fs-title" dir="auto">{currentTrack.title}</span>
            <span className="jdlx-yt-fs-artist" dir="auto">
              {currentTrack.artist_name || 'YouTube'} · {statusLabel(status)}
            </span>
          </div>
          <div className="jdlx-yt-fs-actions">
            {pipButton}
            <button
              type="button"
              className="jdlx-yt-quality-btn"
              aria-label={`Video quality: ${qualityBadge}`}
              aria-expanded={qualityOpen}
              title="Video quality"
              onClick={() => setQualityOpen((v) => !v)}
            >
              <SlidersHorizontal size={13} aria-hidden="true" />
              <span>{qualityBadge}</span>
            </button>
            <button
              type="button"
              className="jdlx-yt-fs-icon-btn"
              aria-label={nativeFsActive ? 'Exit full display' : 'Enter full display'}
              title={nativeFsActive ? 'Exit full display' : 'Full display'}
              onClick={toggleNativeOsFullscreen}
            >
              {nativeFsActive ? <Minimize2 size={17} aria-hidden="true" /> : <MonitorUp size={17} aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="jdlx-yt-fs-icon-btn"
              aria-label="Close YouTube player"
              title="Close player"
              onClick={closePlayer}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {mode === 'fullscreen' && qualityOpen && (
        <div className="jdlx-yt-quality-row jdlx-yt-quality-row-fs" role="group" aria-label="Video quality">
          {YT_QUALITY_LEVELS.map((level) => (
            <button
              key={level.value}
              type="button"
              className="jdlx-yt-quality-chip"
              aria-pressed={videoQuality === level.value}
              onClick={() => applyQuality(level.value)}
            >
              {level.label}
            </button>
          ))}
        </div>
      )}

      {mode === 'fullscreen' && fsToast && (
        <div className="jdlx-yt-fs-toast" role="status">{fsToast}</div>
      )}

      {/* Top borderless grabber pill & auto-collapsible chrome bar (never overlaps iframe) */}
      {!isSplitLayout && mode !== 'fullscreen' && (
        <VideoBar
          inSheet={mode === 'sheet'}
          data-drag-handle={activeSurface && mode !== 'sheet' && mode !== 'room' ? 'true' : undefined}
          onPointerDown={handleDragStart}
          onHover={!sheetVisible && !interacting ? showChromeBriefly : undefined}
        >
          {activeSurface && mode !== 'sheet' && mode !== 'room' && (
            <div
              className="jdlx-yt-grabber-rail"
              aria-label="Tap for controls, double-tap or swipe down for fullscreen, drag to move"
              title="Tap for controls · Double-tap for fullscreen · Drag to move"
            >
              <span className="jdlx-yt-grabber-pill" aria-hidden="true" />
            </div>
          )}
          <div className="jdlx-yt-bar-collapse">
            <div className="jdlx-yt-bar-collapse-inner">
              <div className="jdlx-yt-bar-row">
                {mode !== 'sheet' && !compactFloat && <span className="jdlx-yt-badge">YT</span>}
                {mode === 'room' && <span className="jdlx-yt-title" title={currentTrack.title} dir="auto">{currentTrack.title}</span>}
                {mode !== 'sheet' && mode !== 'room' && (
                  <button type="button" className="jdlx-yt-title text-start" title={currentTrack.title}
                    dir="auto" aria-label={`Open player for ${currentTrack.title}`} onClick={openQueue}>{currentTrack.title}</button>
                )}

                <button
                  type="button"
                  className="jdlx-yt-quality-btn"
                  aria-label={`Video quality: ${qualityBadge}`}
                  aria-expanded={qualityOpen}
                  title="Video quality (auto-lowers on slow internet)"
                  onClick={() => setQualityOpen((v) => !v)}
                >
                  {mode === 'sheet' && <span>{offline ? 'Offline' : 'YouTube'}</span>}
                  <SlidersHorizontal size={12} aria-hidden="true" />
                  {!compactFloat && <span>{qualityBadge}</span>}
                </button>

                {canDockOnSurface && mode === 'floating' && (
                  <button
                    type="button"
                    className="jdlx-yt-btn"
                    aria-label="Dock YouTube player"
                    title="Dock player"
                    onClick={switchToDock}
                  >
                    <Pin size={14} aria-hidden="true" />
                  </button>
                )}
                {mode !== 'sheet' && !compactFloat && pipButton}
                {activeSurface && mode === 'dock' && (
                  <button
                    type="button"
                    className="jdlx-yt-btn"
                    aria-label="Float YouTube player"
                    title="Float player"
                    onClick={switchToFloat}
                  >
                    <Move size={14} aria-hidden="true" />
                  </button>
                )}
                {(mode === 'floating' || (!activeSurface && mode === 'dock')) && (
                  <button
                    type="button"
                    className="jdlx-yt-btn"
                    aria-label={size === 'large' ? 'Shrink YouTube player' : 'Enlarge YouTube player'}
                    aria-pressed={size === 'large'}
                    title={size === 'large' ? 'Compact size' : 'Larger size'}
                    onClick={toggleSizeQuick}
                  >
                    {size === 'large' ? <Shrink size={14} aria-hidden="true" /> : <Expand size={14} aria-hidden="true" />}
                  </button>
                )}
                {mode !== 'room' && (
                  <button
                    type="button"
                    className="jdlx-yt-btn"
                    aria-label="Enter fullscreen"
                    title="Fullscreen view"
                    onClick={() => toggleFullscreen(true)}
                  >
                    <Maximize2 size={mode === 'sheet' ? 17 : 14} aria-hidden="true" />
                  </button>
                )}
                {mode !== 'room' && mode !== 'sheet' && (
                  <button
                    type="button"
                    className="jdlx-yt-btn"
                    aria-label="Open player queue"
                    title="Queue & details"
                    onClick={openQueue}
                  >
                    <MonitorUp size={14} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className="jdlx-yt-btn"
                  aria-label="Close YouTube player"
                  title={mode === 'sheet' ? 'Stop playback' : 'Close player'}
                  onClick={closePlayer}
                >
                  {mode === 'sheet' ? <Square size={14} fill="currentColor" aria-hidden="true" /> : <X size={15} aria-hidden="true" />}
                </button>
              </div>
              {qualityOpen && (
                <div ref={mode === 'floating' ? qualityRowRef : undefined}
                  className="jdlx-yt-quality-row" role="group" aria-label="Video quality">
                  {YT_QUALITY_LEVELS.map((level) => (
                    <button
                      key={level.value}
                      type="button"
                      className="jdlx-yt-quality-chip"
                      aria-pressed={videoQuality === level.value}
                      onClick={() => applyQuality(level.value)}
                    >
                      {level.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </VideoBar>
      )}

      {/* Permanent body depth so mountRef iframe never unmounts or reloads across mode switches */}
      <div ref={bodyRef} className={mode === 'fullscreen' ? 'jdlx-yt-fs-stage' : 'jdlx-yt-body'}>
        <div className="jdlx-yt-frame-wrap" style={frameWrapStyle}>
          <div ref={mountRef} className="jdlx-yt-mount"
            data-drag-surface={canDragVideo || undefined}
            title={canDragVideo ? 'Drag to move · Tap for controls' : undefined}
            onPointerDown={canDragVideo ? handleDragStart : undefined}
          />
          {desktopPip?.moved && <div className="jdlx-yt-pip-return">
            Playing in another window
            <DesktopPipButton className="jdlx-yt-action" returning />
          </div>}
        </div>

        {isSplitLayout && mode !== 'fullscreen' && (
          <div
            className="jdlx-yt-side"
            data-drag-handle="true"
            onPointerDown={handleDragStart}
          >
            <div className="jdlx-yt-side-head">
              <div className="jdlx-yt-side-meta">
                <span className="jdlx-yt-badge">YouTube · {statusLabel(status)}</span>
                <button type="button" className="jdlx-yt-side-title text-start" title={currentTrack.title} dir="auto"
                  aria-label={`Open player for ${currentTrack.title}`} onClick={openQueue}>
                  {currentTrack.title}
                </button>
                {currentTrack.artist_name && (
                  <span className="jdlx-yt-side-artist" dir="auto">
                    {currentTrack.artist_name}
                  </span>
                )}
              </div>
              <div className="jdlx-yt-side-modes">
                {pipButton}
                <button
                  type="button"
                  className="jdlx-yt-quality-btn"
                  aria-label={`Video quality: ${qualityBadge}`}
                  aria-expanded={qualityOpen}
                  title="Video quality"
                  onClick={() => setQualityOpen((v) => !v)}
                >
                  <SlidersHorizontal size={12} aria-hidden="true" />
                  <span>{qualityBadge}</span>
                </button>
                <button
                  type="button"
                  className="jdlx-yt-btn"
                  aria-label="Enter fullscreen"
                  title="Fullscreen view"
                  onClick={() => toggleFullscreen(true)}
                >
                  <Maximize2 size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="jdlx-yt-btn"
                  aria-label="Float YouTube player"
                  title="Switch to floating player"
                  onClick={switchToFloat}
                >
                  <Move size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="jdlx-yt-btn"
                  aria-label="Open player"
                  title="Expand player & queue"
                  onClick={openQueue}
                >
                  <MonitorUp size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="jdlx-yt-btn"
                  aria-label="Close YouTube player"
                  title="Close player"
                  onClick={closePlayer}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="jdlx-yt-transport">
              <button
                type="button"
                className="jdlx-yt-ctrl"
                disabled={!hasPrev}
                aria-label="Previous track"
                onClick={() => vibePlayer.playPrevious()}
              >
                <SkipBack size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="jdlx-yt-ctrl jdlx-yt-ctrl-primary"
                aria-label={status === 'error' ? 'Retry playback' : isPlaying ? 'Pause' : 'Play'}
                onClick={togglePlayback}
              >
                {isBusy ? (
                  <Loader2 size={17} className="jdlx-vibe-spin" aria-hidden="true" />
                ) : status === 'error' ? (
                  <RotateCcw size={16} aria-hidden="true" />
                ) : isPlaying ? (
                  <Pause size={16} aria-hidden="true" />
                ) : (
                  <Play size={16} aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                className="jdlx-yt-ctrl"
                disabled={!hasNext}
                aria-label="Next track"
                onClick={() => vibePlayer.playNext()}
              >
                <SkipForward size={16} aria-hidden="true" />
              </button>
              {activeSurface === 'vibe' && (
                <button
                  type="button"
                  className="jdlx-yt-pill-btn"
                  onClick={openQueue}
                >
                  Queue ({queue?.length || 1})
                </button>
              )}
            </div>

            {qualityOpen && (
              <div className="jdlx-yt-quality-row" role="group" aria-label="Video quality">
                {YT_QUALITY_LEVELS.map((level) => (
                  <button
                    key={level.value}
                    type="button"
                    className="jdlx-yt-quality-chip"
                    aria-pressed={videoQuality === level.value}
                    onClick={() => applyQuality(level.value)}
                  >
                    {level.label}
                  </button>
                ))}
              </div>
            )}

            {mutedByAutoplay && (
              <div className="jdlx-yt-side-status" role="status">
                <span>Playing muted to start immediately</span>
                <button
                  type="button"
                  className="jdlx-yt-action"
                  onClick={() => vibePlayer.unmuteAutoplay()}
                >
                  <Volume2 size={12} aria-hidden="true" /> Unmute
                </button>
              </div>
            )}

            {showPrompt && (
              <div className="jdlx-yt-side-status" role="status">
                <span>{error}</span>
                <button
                  type="button"
                  className="jdlx-yt-action"
                  onClick={togglePlayback}
                >
                  {status === 'error' ? 'Retry' : 'Play'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Collapsible borderless transport strip on narrow Vibe page */}
      {activeSurface === 'vibe' && mode === 'dock' && !isSplitLayout && (
        <div className="jdlx-yt-vibe-collapse">
          <div className="jdlx-yt-bar-collapse-inner">
            <div className="jdlx-yt-vibe-bar">
              <span className="jdlx-yt-vibe-artist" dir="auto">
                {currentTrack.artist_name || 'YouTube'} · {statusLabel(status)}
              </span>
              <div className="jdlx-yt-vibe-btns">
                <button
                  type="button"
                  className="jdlx-yt-ctrl"
                  disabled={!hasPrev}
                  aria-label="Previous track"
                  onClick={() => vibePlayer.playPrevious()}
                >
                  <SkipBack size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="jdlx-yt-ctrl jdlx-yt-ctrl-primary"
                  aria-label={status === 'error' ? 'Retry playback' : isPlaying ? 'Pause' : 'Play'}
                  onClick={togglePlayback}
                >
                  {isBusy ? (
                    <Loader2 size={15} className="jdlx-vibe-spin" aria-hidden="true" />
                  ) : status === 'error' ? (
                    <RotateCcw size={15} aria-hidden="true" />
                  ) : isPlaying ? (
                    <Pause size={15} aria-hidden="true" />
                  ) : (
                    <Play size={15} aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  className="jdlx-yt-ctrl"
                  disabled={!hasNext}
                  aria-label="Next track"
                  onClick={() => vibePlayer.playNext()}
                >
                  <SkipForward size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen borderless bottom safe-area transport HUD (strictly outside iframe) */}
      {mode === 'fullscreen' && (
        <div className="jdlx-yt-fs-bottom">
          {mutedByAutoplay && (
            <div className="jdlx-yt-side-status" role="status">
              <span>Playing muted to start immediately</span>
              <button
                type="button"
                className="jdlx-yt-action"
                onClick={() => vibePlayer.unmuteAutoplay()}
              >
                <Volume2 size={12} aria-hidden="true" /> Unmute
              </button>
            </div>
          )}
          {showPrompt && (
            <div className="jdlx-yt-side-status" role="status">
              <span>{error}</span>
              <button
                type="button"
                className="jdlx-yt-action"
                onClick={togglePlayback}
              >
                {status === 'error' ? 'Retry' : 'Play'}
              </button>
            </div>
          )}
          <div className="jdlx-yt-fs-transport">
            <button
              type="button"
              className="jdlx-yt-ctrl"
              disabled={!hasPrev}
              aria-label="Previous track"
              onClick={() => vibePlayer.playPrevious()}
            >
              <SkipBack size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="jdlx-yt-ctrl jdlx-yt-ctrl-primary"
              aria-label={status === 'error' ? 'Retry playback' : isPlaying ? 'Pause' : 'Play'}
              onClick={togglePlayback}
            >
              {isBusy ? (
                <Loader2 size={22} className="jdlx-vibe-spin" aria-hidden="true" />
              ) : status === 'error' ? (
                <RotateCcw size={20} aria-hidden="true" />
              ) : isPlaying ? (
                <Pause size={22} aria-hidden="true" />
              ) : (
                <Play size={22} aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              className="jdlx-yt-ctrl"
              disabled={!hasNext}
              aria-label="Next track"
              onClick={() => vibePlayer.playNext()}
            >
              <SkipForward size={18} aria-hidden="true" />
            </button>
          </div>
          <span className="jdlx-yt-fs-hint" aria-hidden="true">
            Swipe down to exit · Swipe sides to skip · Double-tap sides ±10s
          </span>
        </div>
      )}

      {/* Compact borderless status/error prompt bar */}
      {!isSplitLayout && mode !== 'fullscreen' && mutedByAutoplay ? (
        <div ref={statusBarRef} className="jdlx-yt-status" role="status">
          <span>Playing muted · tap to turn sound on</span>
          <button
            type="button"
            className="jdlx-yt-action"
            onClick={() => vibePlayer.unmuteAutoplay()}
          >
            Unmute
          </button>
        </div>
      ) : !isSplitLayout && mode !== 'fullscreen' && showPrompt ? (
        <div ref={statusBarRef} className="jdlx-yt-status" role="status">
          <span>{error}</span>
          <button
            type="button"
            className="jdlx-yt-action"
            onClick={togglePlayback}
          >
            {status === 'error' ? 'Retry' : 'Play'}
          </button>
        </div>
      ) : !isSplitLayout && mode !== 'fullscreen' && isBuffering && (
        <div ref={statusBarRef} className="jdlx-yt-status" role="status">
          <span>Loading YouTube video…</span>
        </div>
      )}

      {/* Borderless external corner-resize rail strictly below the YouTube iframe */}
      {showResizeFooter && (
        <div className="jdlx-yt-resize-footer">
          <div
            className="jdlx-yt-resize jdlx-yt-resize-bl"
            role="presentation"
            aria-hidden="true"
            title="Drag to resize"
            onPointerDown={(e) => handleResizeStart('left', e)}
          />
          <div
            className="jdlx-yt-resize jdlx-yt-resize-br"
            role="presentation"
            aria-hidden="true"
            title="Drag to resize"
            onPointerDown={(e) => handleResizeStart('right', e)}
          />
        </div>
      )}
      {pipContent}
    </aside>
  )
}

export default memo(VibeYouTubeHost)
