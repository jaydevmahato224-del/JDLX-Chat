import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Expand,
  GripHorizontal,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Pin,
  Play,
  RotateCcw,
  Shrink,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react'
import { useSocial } from './socialStore'
import { useVibeCatalogueState, useVibePlayerState, vibePlayer } from './useVibePlayerStore'
import { isValidYouTubeVideoId } from './youtubePlayerAdapter'
import {
  DEFAULT_AMBIENT_DARK,
  DEFAULT_AMBIENT_LIGHT,
  YT_MIN_HEIGHT,
  YT_MIN_WIDTH,
  clampFloatingRect,
  computeDockGeometry,
  computeFloatingBounds,
  defaultModeForSurface,
  extractAmbientPalette,
  getYouTubeAnchor,
  loadLayoutPref,
  normalizeSurface,
  registerYouTubeAnchor,
  resolveFloatingGeometry,
  resolveTrackArtworkUrl,
  saveLayoutPref,
  snapFloatingPosition,
  subscribeYouTubeAnchors,
} from './youtubeLayout'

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

function readViewportMetrics() {
  if (typeof window === 'undefined') {
    return { vw: 390, vh: 844, offsetTop: 0, offsetLeft: 0 }
  }
  const vv = window.visualViewport
  return {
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
        vibePlayer.setSheetOpen(true)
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
 * - Chat list (`surface="list"`): freely movable, resizable floating player
 *   with magnetic edge/corner snapping and per-screen saved geometry.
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
  } = useVibePlayerState()
  const roomModal = useSocial(
    (s) =>
      s.room?.track?.playback_provider === 'youtube' &&
      ['room', 'change', 'enqueue', 'invite', 'switch', 'actions'].includes(s.panel?.view)
  )

  const activeSurface = normalizeSurface(surface)
  const hostRef = useRef(null)
  const mountRef = useRef(null)
  const statusBarRef = useRef(null)
  const dragStateRef = useRef(null)
  const resizeStateRef = useRef(null)
  const rafRef = useRef(0)

  const [size, setSize] = useState('compact') // compact | large (legacy/quick toggle)
  const [surfacePrefs, setSurfacePrefs] = useState(() => ({
    vibe: loadLayoutPref('vibe'),
    list: loadLayoutPref('list'),
    room: loadLayoutPref('room'),
  }))
  const [viewport, setViewport] = useState(readViewportMetrics)
  const [anchorVersion, setAnchorVersion] = useState(0)
  const [anchorBox, setAnchorBox] = useState(null)
  const [statusHeight, setStatusHeight] = useState(0)
  const [scrolledOut, setScrolledOut] = useState(false)
  const [interacting, setInteracting] = useState(null) // null | 'drag' | 'resize'
  const [ambient, setAmbient] = useState(() => (isLight ? DEFAULT_AMBIENT_LIGHT : DEFAULT_AMBIENT_DARK))

  const isYouTube = isActiveYouTubeTrack(currentTrack)
  const sheetVisible = sheetOpen && !sheetHidden
  const showPrompt = Boolean(error && (status === 'paused' || status === 'error'))
  const isBuffering = status === 'buffering' || status === 'loading'
  const isPlaying = status === 'playing'
  const isBusy = isBuffering || isRefreshingUrl
  const hasPrev = currentIndex > 0
  const hasNext = currentIndex + 1 < (queue?.length || 0)
  const hasStatusStrip = showPrompt || isBuffering

  // Sync saved preference when switching screens.
  useEffect(() => {
    if (!activeSurface) return
    const loaded = loadLayoutPref(activeSurface)
    setSurfacePrefs((prev) => ({ ...prev, [activeSurface]: loaded }))
  }, [activeSurface])

  const savedPref = activeSurface ? surfacePrefs[activeSurface] : null

  const commitSurfacePref = useCallback((targetSurface, patch) => {
    if (!targetSurface) return
    saveLayoutPref(targetSurface, patch)
    setSurfacePrefs((prev) => {
      const existing = prev[targetSurface] || {}
      const next = { ...existing, ...patch }
      if (patch.mode === null) delete next.mode
      return { ...prev, [targetSurface]: next }
    })
  }, [])

  // Subscribe to anchor slot mount/unmount notifications.
  useEffect(() => subscribeYouTubeAnchors(() => setAnchorVersion((v) => v + 1)), [])

  // Pause active YouTube playback whenever calls, privacy shield, or locks suspend media.
  useEffect(() => {
    if (suspended && isYouTube && (status === 'playing' || status === 'buffering' || status === 'loading')) {
      vibePlayer.pause()
    }
  }, [suspended, isYouTube, status])

  // Register the persistent DOM node as soon as the host mounts for a YouTube track.
  useLayoutEffect(() => {
    if (!isYouTube || suspended) return undefined
    const el = mountRef.current
    if (!el) return undefined
    vibePlayer.setYouTubeContainer(el)
    return () => {
      vibePlayer.setYouTubeContainer(null)
    }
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

  // Measure optional status/error strip height so frame geometry stays exact.
  useLayoutEffect(() => {
    if (!isYouTube || suspended || !hasStatusStrip) {
      setStatusHeight(0)
      return undefined
    }
    const el = statusBarRef.current
    if (!el) return undefined
    const measure = () => {
      const h = Math.ceil(el.getBoundingClientRect().height)
      setStatusHeight(h)
    }
    measure()
    if (typeof ResizeObserver !== 'function') return undefined
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [isYouTube, suspended, hasStatusStrip, error, status])

  // Resolve requested mode for this screen.
  const desiredBaseMode = activeSurface
    ? (savedPref?.mode || defaultModeForSurface(activeSurface))
    : 'dock'

  // Observe the active surface's layout anchor slot and VibePage scroll position.
  const activeAnchorEl = useMemo(() => {
    if (!activeSurface || activeSurface === 'list') return null
    return getYouTubeAnchor(activeSurface)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSurface, anchorVersion])

  useLayoutEffect(() => {
    if (!isYouTube || suspended || !activeSurface || activeSurface === 'list') {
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
    const measure = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0) {
        setAnchorBox(null)
        return
      }
      const box = {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      }
      setAnchorBox((prev) =>
        prev &&
        prev.left === box.left &&
        prev.top === box.top &&
        prev.width === box.width &&
        prev.height === box.height
          ? prev
          : box
      )
      if (activeSurface === 'vibe') {
        const scrollTop = scrollHost ? scrollHost.scrollTop : 0
        const hostTop = scrollHost ? scrollHost.getBoundingClientRect().top : Math.max(8, topClearancePx)
        setScrolledOut((prev) => {
          if (scrollTop <= 40) return false
          const threshold = prev ? hostTop - 16 : hostTop - 88
          return rect.top < threshold
        })
      } else {
        setScrolledOut(false)
      }
    }
    measure()

    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        measure()
      })
    }
    let ro = null
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(schedule)
      ro.observe(el)
      if (el.parentElement) ro.observe(el.parentElement)
    }
    window.addEventListener('resize', schedule, { passive: true })
    scrollHost?.addEventListener('scroll', schedule, { passive: true })
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      ro?.disconnect()
      window.removeEventListener('resize', schedule)
      scrollHost?.removeEventListener('scroll', schedule)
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

  // Compute docked geometry when docked inside an active surface anchor.
  const dockGeometry = useMemo(() => {
    if (!activeSurface || !anchorBox || desiredBaseMode !== 'dock') return null
    const headerH = activeSurface === 'vibe' ? 38 : 34
    const transportH = activeSurface === 'vibe' ? 46 : 0
    return computeDockGeometry({
      surface: activeSurface,
      slotWidth: anchorBox.width,
      viewportH: viewport.vh,
      slotTop: anchorBox.top,
      keyboardOpen,
      statusHeight,
      headerHeight: headerH,
      transportHeight: transportH,
      preferredWidth: savedPref?.width ?? null,
    })
  }, [activeSurface, anchorBox, desiredBaseMode, viewport.vh, keyboardOpen, statusHeight, savedPref?.width])

  // Determine final effective display mode:
  // room > sheet > floating > dock
  const mode = useMemo(() => {
    if (roomModal) return 'room'
    if (sheetVisible) return 'sheet'
    if (!activeSurface) return 'dock'
    if (desiredBaseMode === 'floating') return 'floating'
    if (activeSurface === 'vibe' && scrolledOut) return 'floating'
    if (activeSurface === 'room' && dockGeometry?.insufficientSpace) return 'floating'
    if (!anchorBox) return 'floating'
    return 'dock'
  }, [roomModal, sheetVisible, activeSurface, desiredBaseMode, scrolledOut, dockGeometry?.insufficientSpace, anchorBox])

  const isDockedInSlot = Boolean(
    activeSurface &&
    mode === 'dock' &&
    activeAnchorEl &&
    anchorBox &&
    dockGeometry
  )

  // Reserve exact slot height so inline VibePage content and chat room messages
  // shift cleanly beneath the single persistent player with zero overlap.
  useLayoutEffect(() => {
    if (typeof document === 'undefined') return undefined
    const vibeSlot = getYouTubeAnchor('vibe')
    const roomSlot = getYouTubeAnchor('room')

    const clearSlot = (el) => {
      if (!el) return
      el.style.height = '0px'
      el.style.marginBottom = '0px'
    }

    if (!isYouTube || suspended || !isDockedInSlot) {
      clearSlot(vibeSlot)
      clearSlot(roomSlot)
      return undefined
    }

    const activeEl = activeSurface === 'vibe' ? vibeSlot : roomSlot
    const otherEl = activeSurface === 'vibe' ? roomSlot : vibeSlot
    clearSlot(otherEl)
    if (activeEl && dockGeometry) {
      const borderPx = activeSurface === 'vibe' ? 2 : 1
      activeEl.style.height = `${dockGeometry.totalHeight + borderPx}px`
      activeEl.style.marginBottom = activeSurface === 'vibe' ? '18px' : '0px'
    }
    return () => {
      clearSlot(vibeSlot)
      clearSlot(roomSlot)
    }
  }, [isYouTube, suspended, isDockedInSlot, activeSurface, dockGeometry, anchorVersion])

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
      const h = Math.ceil(el.getBoundingClientRect().height)
      if (h > 0) rootStyle.setProperty('--jdlx-yt-host-height', `${h + 10}px`)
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

  // Compute floating geometry when active mode is 'floating'.
  const showResizeFooter = Boolean(activeSurface && mode === 'floating' && !keyboardOpen)
  const floatingChromeHeight = showResizeFooter ? 52 : 36
  const floatingGeo = useMemo(() => {
    if (mode !== 'floating') return null
    const savedWidth = size === 'large'
      ? Math.max(savedPref?.width || 0, Math.min(420, floatingBounds.maxWidth))
      : savedPref?.width
    return resolveFloatingGeometry({
      saved: savedPref ? { ...savedPref, width: savedWidth } : (size === 'large' ? { width: Math.min(420, floatingBounds.maxWidth) } : null),
      bounds: floatingBounds,
      chromeHeight: floatingChromeHeight,
      keyboardOpen,
      statusHeight,
    })
  }, [mode, savedPref, size, floatingBounds, floatingChromeHeight, keyboardOpen, statusHeight])

  // Cleanup any active drag/resize RAF and listeners on unmount.
  useEffect(() => () => {
    if (rafRef.current && typeof window !== 'undefined') {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    }
  }, [])

  // Smooth touch & mouse dragging via the external header drag handle.
  const handleDragStart = useCallback((event) => {
    if (!activeSurface || mode === 'sheet' || mode === 'room') return
    if (event.button != null && event.button !== 0) return
    if (event.target?.closest?.('button')) return

    const el = hostRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const startX = event.clientX
    const startY = event.clientY
    const originLeft = Math.round(rect.left)
    const originTop = Math.round(rect.top)
    const startWidth = Math.round(rect.width)
    const startHeight = Math.round(rect.height)
    const pointerId = event.pointerId
    const wasDocked = mode === 'dock'

    dragStateRef.current = { moved: false, dx: 0, dy: 0 }
    try { event.currentTarget?.setPointerCapture?.(pointerId) } catch { /* ignore */ }

    const applyTransform = () => {
      rafRef.current = 0
      const ds = dragStateRef.current
      if (!ds || !hostRef.current) return
      hostRef.current.style.transform = `translate3d(${ds.dx}px, ${ds.dy}px, 0)`
    }

    const onMove = (ev) => {
      if (ev.pointerId !== pointerId || !dragStateRef.current) return
      const rawDx = ev.clientX - startX
      const rawDy = ev.clientY - startY
      if (!dragStateRef.current.moved && Math.hypot(rawDx, rawDy) < 5) return
      if (!dragStateRef.current.moved) {
        dragStateRef.current.moved = true
        setInteracting('drag')
      }
      if (wasDocked) {
        // Free preview while dragging out of a docked slot.
        dragStateRef.current.dx = Math.round(rawDx)
        dragStateRef.current.dy = Math.round(rawDy)
      } else {
        const clamped = clampFloatingRect(
          { x: originLeft + rawDx, y: originTop + rawDy, width: startWidth, height: startHeight },
          floatingBounds,
        )
        dragStateRef.current.dx = clamped.x - originLeft
        dragStateRef.current.dy = clamped.y - originTop
      }
      if (!rafRef.current && typeof window !== 'undefined') {
        rafRef.current = window.requestAnimationFrame(applyTransform)
      }
    }

    const onEnd = (ev) => {
      if (ev.pointerId !== pointerId) return
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
      const ds = dragStateRef.current
      dragStateRef.current = null
      if (hostRef.current) hostRef.current.style.transform = ''
      setInteracting(null)

      if (!ds?.moved) return
      if (wasDocked && Math.hypot(ds.dx, ds.dy) < 20) return

      const targetW = wasDocked
        ? Math.min(340, floatingBounds.maxWidth)
        : startWidth
      const targetH = wasDocked
        ? Math.round(Math.max(YT_MIN_HEIGHT, targetW * 9 / 16)) + floatingChromeHeight + statusHeight
        : startHeight
      const snapped = snapFloatingPosition(
        { x: originLeft + ds.dx, y: originTop + ds.dy, width: targetW, height: targetH },
        floatingBounds,
      )
      commitSurfacePref(activeSurface, {
        mode: 'floating',
        x: snapped.x,
        y: snapped.y,
        width: snapped.width,
      })
    }

    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
  }, [activeSurface, mode, floatingBounds, floatingChromeHeight, statusHeight, commitSurfacePref])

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
      node.style.left = `${rs.left}px`
      if (frameEl) {
        frameEl.style.width = `${rs.width}px`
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

    const onEnd = (ev) => {
      if (ev.pointerId !== pointerId) return
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
      const rs = resizeStateRef.current
      resizeStateRef.current = null
      setInteracting(null)
      if (!rs) return
      const frameH = Math.max(YT_MIN_HEIGHT, Math.round(rs.width * 9 / 16))
      const totalH = frameH + floatingChromeHeight + statusHeight
      const clamped = clampFloatingRect(
        { x: rs.left, y: originTop, width: rs.width, height: totalH },
        floatingBounds,
      )
      setSize(clamped.width >= 380 ? 'large' : 'compact')
      commitSurfacePref(activeSurface, {
        mode: 'floating',
        width: clamped.width,
        x: clamped.x,
        y: clamped.y,
      })
    }

    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
  }, [activeSurface, mode, floatingBounds, floatingChromeHeight, statusHeight, commitSurfacePref])

  if (!isYouTube || suspended) return null

  const canDockOnSurface = Boolean(
    activeSurface && (activeSurface === 'vibe' || activeSurface === 'room') && activeAnchorEl
  )
  const isSplitLayout = Boolean(isDockedInSlot && dockGeometry?.layout === 'split')

  // Compute inline positioning & exact iframe dimensions (zero CSS guesswork).
  const hostStyle = {
    '--yt-glow': ambient.glowA,
    '--yt-glow-secondary': ambient.glowB,
    '--yt-border-glow': ambient.borderGlow,
  }
  const frameWrapStyle = {}

  if (mode === 'floating' && floatingGeo) {
    hostStyle.left = `${floatingGeo.left}px`
    hostStyle.top = `${floatingGeo.top}px`
    hostStyle.right = 'auto'
    hostStyle.bottom = 'auto'
    hostStyle.width = `${floatingGeo.width}px`
    frameWrapStyle.width = `${floatingGeo.frameWidth}px`
    frameWrapStyle.height = `${floatingGeo.frameHeight}px`
  } else if (isDockedInSlot && anchorBox && dockGeometry) {
    hostStyle.left = `${anchorBox.left}px`
    hostStyle.top = `${anchorBox.top}px`
    hostStyle.right = 'auto'
    hostStyle.bottom = 'auto'
    hostStyle.width = `${dockGeometry.width}px`
    hostStyle.minHeight = `${dockGeometry.totalHeight}px`
    frameWrapStyle.width = `${dockGeometry.frameWidth}px`
    frameWrapStyle.height = `${dockGeometry.frameHeight}px`
  }

  const toggleSizeQuick = () => {
    const nextSize = size === 'large' ? 'compact' : 'large'
    setSize(nextSize)
    if (activeSurface && mode === 'floating') {
      const targetW = nextSize === 'large'
        ? Math.min(420, floatingBounds.maxWidth)
        : Math.min(300, floatingBounds.maxWidth)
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

  const switchToDock = () => {
    if (!activeSurface) return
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
      style={hostStyle}
      data-theme={isLight ? 'light' : 'dark'}
      data-surface={activeSurface || 'legacy'}
      data-layout={isSplitLayout ? 'split' : 'stacked'}
      data-expanded={sheetVisible ? 'true' : 'false'}
      data-mode={mode}
      data-size={size}
      data-status={status}
      data-keyboard={keyboardOpen ? 'true' : 'false'}
      data-interacting={interacting || undefined}
      aria-label={`YouTube player: ${currentTrack.title}`}
    >
      {/* Top external handle / header bar (never sits over the YouTube iframe) */}
      {!isSplitLayout && (
        <div
          className="jdlx-yt-bar"
          data-drag-handle={activeSurface && mode !== 'sheet' && mode !== 'room' ? 'true' : undefined}
          onPointerDown={handleDragStart}
        >
          {activeSurface && mode !== 'sheet' && mode !== 'room' && (
            <GripHorizontal size={14} className="jdlx-yt-grip" aria-hidden="true" />
          )}
          <span className="jdlx-yt-badge">YT</span>
          <span className="jdlx-yt-title" title={currentTrack.title} dir="auto">
            {currentTrack.title}
          </span>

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
          {activeSurface && mode === 'dock' && (
            <button
              type="button"
              className="jdlx-yt-btn"
              aria-label="Float YouTube player"
              title="Float player"
              onClick={switchToFloat}
            >
              <PictureInPicture2 size={14} aria-hidden="true" />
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
              aria-label={sheetVisible ? 'Minimize player' : 'Open player'}
              title={sheetVisible ? 'Minimize player' : 'Expand player'}
              onClick={() => vibePlayer.setSheetOpen(!sheetOpen)}
            >
              {sheetVisible ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
            </button>
          )}
          <button
            type="button"
            className="jdlx-yt-btn"
            aria-label="Close YouTube player"
            title="Close player"
            onClick={() => vibePlayer.stopAndReset()}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Main body: split row on wide Vibe/Room slots, stacked everywhere else */}
      <div className="jdlx-yt-body">
        <div className="jdlx-yt-frame-wrap" style={frameWrapStyle}>
          <div ref={mountRef} className="jdlx-yt-mount" />
        </div>

        {isSplitLayout && (
          <div
            className="jdlx-yt-side"
            data-drag-handle="true"
            onPointerDown={handleDragStart}
          >
            <div className="jdlx-yt-side-head">
              <div className="jdlx-yt-side-meta">
                <span className="jdlx-yt-badge">YouTube · {statusLabel(status)}</span>
                <strong className="jdlx-yt-side-title" title={currentTrack.title} dir="auto">
                  {currentTrack.title}
                </strong>
                {currentTrack.artist_name && (
                  <span className="jdlx-yt-side-artist" dir="auto">
                    {currentTrack.artist_name}
                  </span>
                )}
              </div>
              <div className="jdlx-yt-side-modes">
                <button
                  type="button"
                  className="jdlx-yt-btn"
                  aria-label="Float YouTube player"
                  title="Switch to floating player"
                  onClick={switchToFloat}
                >
                  <PictureInPicture2 size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="jdlx-yt-btn"
                  aria-label="Open player"
                  title="Expand player & queue"
                  onClick={() => vibePlayer.setSheetOpen(true)}
                >
                  <Maximize2 size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="jdlx-yt-btn"
                  aria-label="Close YouTube player"
                  title="Close player"
                  onClick={() => vibePlayer.stopAndReset()}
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
                onClick={() => (status === 'error' ? vibePlayer.retryCurrent() : vibePlayer.togglePlayPause())}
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
                  onClick={() => vibePlayer.setSheetOpen(true)}
                >
                  Queue ({queue?.length || 1})
                </button>
              )}
            </div>

            {showPrompt && (
              <div className="jdlx-yt-side-status" role="status">
                <span>{error}</span>
                <button
                  type="button"
                  className="jdlx-yt-action"
                  onClick={() => (status === 'error' ? vibePlayer.retryCurrent() : vibePlayer.togglePlayPause())}
                >
                  {status === 'error' ? 'Retry' : 'Play'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Inline stacked transport strip on narrow Vibe page */}
      {activeSurface === 'vibe' && mode === 'dock' && !isSplitLayout && (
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
              onClick={() => (status === 'error' ? vibePlayer.retryCurrent() : vibePlayer.togglePlayPause())}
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
      )}

      {/* Compact status/error prompt bar for floating, narrow docked, sheet, and room modes */}
      {!isSplitLayout && showPrompt ? (
        <div ref={statusBarRef} className="jdlx-yt-status" role="status">
          <span>{error}</span>
          <button
            type="button"
            className="jdlx-yt-action"
            onClick={() => (status === 'error' ? vibePlayer.retryCurrent() : vibePlayer.togglePlayPause())}
          >
            {status === 'error' ? 'Retry' : 'Play'}
          </button>
        </div>
      ) : !isSplitLayout && isBuffering && (
        <div ref={statusBarRef} className="jdlx-yt-status" role="status">
          <span>Loading YouTube video…</span>
        </div>
      )}

      {/* Dedicated external resize footer strictly outside the YouTube iframe */}
      {showResizeFooter && (
        <div className="jdlx-yt-resize-footer">
          <div
            className="jdlx-yt-resize jdlx-yt-resize-bl"
            role="presentation"
            aria-hidden="true"
            title="Drag to resize"
            onPointerDown={(e) => handleResizeStart('left', e)}
          />
          <span className="jdlx-yt-resize-hint" aria-hidden="true">Drag corners to resize</span>
          <div
            className="jdlx-yt-resize jdlx-yt-resize-br"
            role="presentation"
            aria-hidden="true"
            title="Drag to resize"
            onPointerDown={(e) => handleResizeStart('right', e)}
          />
        </div>
      )}
    </aside>
  )
}

export default memo(VibeYouTubeHost)
