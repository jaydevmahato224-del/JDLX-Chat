import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Check,
  Copy,
  Crosshair,
  ExternalLink,
  MapPin,
  Minus,
  Navigation,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react'
import {
  accuracyRadiusPx,
  clampZoom,
  formatAccuracyLabel,
  formatCoordinates,
  formatLiveCountdown,
  formatRelativeUpdated,
  latLngToWorldPx,
  tilesForView,
  worldPxToLatLng,
} from '../utils/locationHelpers'
import toast from 'react-hot-toast'
import { copyTextToClipboard } from '../utils/clipboard'
import { backdropMotionClass, useAnimatedPresence } from '../hooks/useAnimatedPresence'

const MIN_VIEWER_ZOOM = 3
const MAX_VIEWER_ZOOM = 19
const DEFAULT_VIEWER_ZOOM = 16
const TILE_SIZE = 256

const loadedTileCache = new Set()

function touchDistance(a, b) {
  return Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY)
}

function touchMidpoint(a, b, rect) {
  return {
    x: (a.clientX + b.clientX) / 2 - rect.left - rect.width / 2,
    y: (a.clientY + b.clientY) / 2 - rect.top - rect.height / 2,
  }
}

function wrapWorldDeltaX(dx, zoom) {
  const worldSize = TILE_SIZE * 2 ** zoom
  let delta = dx
  if (delta > worldSize / 2) delta -= worldSize
  if (delta < -worldSize / 2) delta += worldSize
  return delta
}

function tileLayerStyle(zoom, tileZoom) {
  const scale = 2 ** (zoom - tileZoom)
  return {
    transform: `scale(${scale})`,
    transformOrigin: 'center center',
    willChange: 'transform',
  }
}

/**
 * Full-screen interactive slippy-map viewer built on OSM tiles (no external
 * map library required). Supports smooth pinch-to-zoom anchored at finger
 * midpoint, drag-to-pan (touch + mouse), wheel zoom, double-tap zoom,
 * previous-zoom underlay to eliminate blank flashes, recenter control,
 * live status/freshness, copy coords, directions, and "Open in Maps".
 */
export default function LocationViewerModal({
  open,
  onClose,
  isLight,
  lat,
  lng,
  accuracy = null,
  isLive = false,
  wasLive = false,
  expiresAt = null,
  updatedAt = null,
  isMyLiveSession = false,
  onStopSharing,
  onOpenMapsPicker,
  onDirections,
  disableEscape = false,
}) {
  const presence = useAnimatedPresence(open, 210)
  const mapRef = useRef(null)
  const animFrameRef = useRef(null)
  const followPinRef = useRef(true)

  const [viewport, setViewport] = useState({ w: 390, h: 680 })
  const [cam, setCam] = useState({
    centerLat: Number(lat) || 0,
    centerLng: Number(lng) || 0,
    zoom: DEFAULT_VIEWER_ZOOM,
  })
  const camRef = useRef(cam)
  camRef.current = cam

  const [prevZoom, setPrevZoom] = useState(null)
  const lastTileZoomRef = useRef(Math.round(DEFAULT_VIEWER_ZOOM))
  const clearPrevZoomTimerRef = useRef(null)

  const [retryKey, setRetryKey] = useState(0)
  const [tileStatus, setTileStatus] = useState({}) // url -> 'loaded' | 'error'
  const [copied, setCopied] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const gestureRef = useRef({
    mode: 'none', // 'none' | 'pan' | 'pinch' | 'mouse'
    startX: 0,
    startY: 0,
    startCam: null,
    lastDist: 0,
    lastMidX: 0,
    lastMidY: 0,
    lastTapAt: 0,
    lastTapX: 0,
    lastTapY: 0,
    activePointerId: null,
  })

  const cancelAnimation = useCallback(() => {
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current)
      animFrameRef.current = null
    }
  }, [])

  const applyCamera = useCallback((nextCam) => {
    camRef.current = nextCam
    setCam(nextCam)
  }, [])

  const animateCameraTo = useCallback((targetLat, targetLng, targetZoom, durationMs = 230) => {
    cancelAnimation()
    const from = camRef.current
    const clampedZoom = clampZoom(targetZoom, MIN_VIEWER_ZOOM, MAX_VIEWER_ZOOM)
    const startTime = performance.now()
    const fromWorld = latLngToWorldPx(from.centerLat, from.centerLng, clampedZoom)
    const toWorld = latLngToWorldPx(targetLat, targetLng, clampedZoom)
    const dxTotal = wrapWorldDeltaX(toWorld.x - fromWorld.x, clampedZoom)
    const dyTotal = toWorld.y - fromWorld.y
    const dzTotal = clampedZoom - from.zoom

    const step = (now) => {
      const t = Math.min(1, (now - startTime) / Math.max(1, durationMs))
      const eased = 1 - (1 - t) ** 3
      const zoomNow = from.zoom + dzTotal * eased
      const ratio = 2 ** (zoomNow - clampedZoom)
      const worldX = (fromWorld.x + dxTotal * eased) * ratio
      const worldY = (fromWorld.y + dyTotal * eased) * ratio
      const center = worldPxToLatLng(worldX, worldY, zoomNow)
      applyCamera({ centerLat: center.lat, centerLng: center.lng, zoom: zoomNow })
      if (t < 1) {
        animFrameRef.current = requestAnimationFrame(step)
      } else {
        animFrameRef.current = null
        applyCamera({ centerLat: targetLat, centerLng: targetLng, zoom: clampedZoom })
      }
    }
    animFrameRef.current = requestAnimationFrame(step)
  }, [applyCamera, cancelAnimation])

  const zoomAtPoint = useCallback((sx, sy, targetZoom, { animate = false } = {}) => {
    const current = camRef.current
    const nextZoom = clampZoom(targetZoom, MIN_VIEWER_ZOOM, MAX_VIEWER_ZOOM)
    if (Math.abs(nextZoom - current.zoom) < 0.001) return
    const curWorld = latLngToWorldPx(current.centerLat, current.centerLng, current.zoom)
    const anchorX = curWorld.x + sx
    const anchorY = curWorld.y + sy
    const ratio = 2 ** (nextZoom - current.zoom)
    const nextCamX = anchorX * ratio - sx
    const nextCamY = anchorY * ratio - sy
    const nextCenter = worldPxToLatLng(nextCamX, nextCamY, nextZoom)
    if (animate) {
      animateCameraTo(nextCenter.lat, nextCenter.lng, nextZoom, 210)
    } else {
      cancelAnimation()
      applyCamera({ centerLat: nextCenter.lat, centerLng: nextCenter.lng, zoom: nextZoom })
    }
  }, [animateCameraTo, applyCamera, cancelAnimation])

  // Reset camera & state every time the viewer opens.
  useEffect(() => {
    if (!open) {
      cancelAnimation()
      if (clearPrevZoomTimerRef.current) {
        clearTimeout(clearPrevZoomTimerRef.current)
        clearPrevZoomTimerRef.current = null
      }
      setCopied(false)
      return undefined
    }
    followPinRef.current = true
    setPrevZoom(null)
    lastTileZoomRef.current = DEFAULT_VIEWER_ZOOM
    setTileStatus({})
    applyCamera({
      centerLat: Number(lat) || 0,
      centerLng: Number(lng) || 0,
      zoom: DEFAULT_VIEWER_ZOOM,
    })
    return undefined
    // Only reset when opened, not on every live tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // Follow live pin updates only when the user hasn't panned away.
  useEffect(() => {
    if (!open || !followPinRef.current) return
    const current = camRef.current
    const nextLat = Number(lat) || 0
    const nextLng = Number(lng) || 0
    if (Math.abs(current.centerLat - nextLat) < 1e-7 && Math.abs(current.centerLng - nextLng) < 1e-7) return
    animateCameraTo(nextLat, nextLng, current.zoom, 300)
  }, [open, lat, lng, animateCameraTo])

  // Measure the interactive viewport cleanly across rotations/resizes.
  useEffect(() => {
    if (!presence.mounted) return undefined
    const el = mapRef.current
    if (!el) return undefined
    const measure = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setViewport({ w: Math.ceil(rect.width), h: Math.ceil(rect.height) })
      }
    }
    measure()
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(measure)
      observer.observe(el)
      return () => observer.disconnect()
    }
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [presence.mounted])

  // Keep live countdown & "Updated X ago" ticking while open.
  useEffect(() => {
    if (!open || !isLive) return undefined
    setNowMs(Date.now())
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [open, isLive])

  // Escape closes the viewer (suppressed while the maps chooser sits above it).
  useEffect(() => {
    if (!open || disableEscape) return undefined
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose?.()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, disableEscape, onClose])

  // Keep wheel zoom passive:false so the browser never scrolls underneath.
  useEffect(() => {
    if (!presence.mounted) return undefined
    const el = mapRef.current
    if (!el) return undefined
    const onWheel = (event) => {
      event.preventDefault()
      const rect = el.getBoundingClientRect()
      const sx = event.clientX - rect.left - rect.width / 2
      const sy = event.clientY - rect.top - rect.height / 2
      const delta = -event.deltaY * 0.0028
      const target = clampZoom(camRef.current.zoom + delta, MIN_VIEWER_ZOOM, MAX_VIEWER_ZOOM)
      zoomAtPoint(sx, sy, target, { animate: false })
      followPinRef.current = false
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [presence.mounted, zoomAtPoint])

  const tileZoom = Math.round(clampZoom(cam.zoom, MIN_VIEWER_ZOOM, MAX_VIEWER_ZOOM))

  // Keep previous integer zoom mounted underneath while the new layer fades in.
  useEffect(() => {
    if (tileZoom === lastTileZoomRef.current) return undefined
    const oldZoom = lastTileZoomRef.current
    lastTileZoomRef.current = tileZoom
    setPrevZoom(oldZoom)
    if (clearPrevZoomTimerRef.current) clearTimeout(clearPrevZoomTimerRef.current)
    clearPrevZoomTimerRef.current = setTimeout(() => {
      clearPrevZoomTimerRef.current = null
      setPrevZoom(null)
    }, 1400)
    return undefined
  }, [tileZoom])

  useEffect(() => () => {
    cancelAnimation()
    if (clearPrevZoomTimerRef.current) clearTimeout(clearPrevZoomTimerRef.current)
  }, [cancelAnimation])

  const layerScale = 2 ** (cam.zoom - tileZoom)
  const renderW = Math.ceil(viewport.w / Math.max(0.5, layerScale)) + TILE_SIZE
  const renderH = Math.ceil(viewport.h / Math.max(0.5, layerScale)) + TILE_SIZE

  const activeTiles = useMemo(
    () => tilesForView(cam.centerLat, cam.centerLng, tileZoom, renderW, renderH),
    [cam.centerLat, cam.centerLng, tileZoom, renderW, renderH],
  )

  const prevTiles = useMemo(() => {
    if (prevZoom == null || prevZoom === tileZoom) return []
    const prevScale = 2 ** (cam.zoom - prevZoom)
    const prevW = Math.ceil(viewport.w / Math.max(0.35, prevScale)) + TILE_SIZE
    const prevH = Math.ceil(viewport.h / Math.max(0.35, prevScale)) + TILE_SIZE
    return tilesForView(cam.centerLat, cam.centerLng, prevZoom, prevW, prevH)
  }, [prevZoom, tileZoom, cam.centerLat, cam.centerLng, cam.zoom, viewport.w, viewport.h])

  if (!presence.mounted) return null

  const pinLat = Number(lat) || 0
  const pinLng = Number(lng) || 0
  const camWorld = latLngToWorldPx(cam.centerLat, cam.centerLng, tileZoom)
  const pinWorld = latLngToWorldPx(pinLat, pinLng, tileZoom)
  const pinScreenX = wrapWorldDeltaX(pinWorld.x - camWorld.x, tileZoom) * layerScale
  const pinScreenY = (pinWorld.y - camWorld.y) * layerScale
  const isOffCenter = Math.hypot(pinScreenX, pinScreenY) > 22
  const radiusPx = accuracyRadiusPx(pinLat, pinLng, accuracy, tileZoom, 1200) * layerScale

  const failedActiveCount = activeTiles.reduce(
    (sum, t) => sum + (tileStatus[`${retryKey}:${t.url}`] === 'error' ? 1 : 0),
    0,
  )
  const loadedActiveCount = activeTiles.reduce(
    (sum, t) => sum + (loadedTileCache.has(t.url) || tileStatus[`${retryKey}:${t.url}`] === 'loaded' ? 1 : 0),
    0,
  )
  const allTilesOffline = activeTiles.length > 0 && failedActiveCount === activeTiles.length && loadedActiveCount === 0

  const coordsLabel = formatCoordinates(pinLat, pinLng)
  const accuracyLabel = formatAccuracyLabel(accuracy)
  const updatedLabel = isLive && updatedAt ? formatRelativeUpdated(updatedAt, nowMs) : ''
  const msLeft = isLive && expiresAt ? Math.max(0, expiresAt - nowMs) : 0

  const handleTouchStart = (event) => {
    const el = mapRef.current
    if (!el) return
    cancelAnimation()
    const rect = el.getBoundingClientRect()
    const g = gestureRef.current

    if (event.touches.length === 2) {
      const mid = touchMidpoint(event.touches[0], event.touches[1], rect)
      const dist = Math.max(12, touchDistance(event.touches[0], event.touches[1]))
      g.mode = 'pinch'
      g.lastDist = dist
      g.lastMidX = mid.x
      g.lastMidY = mid.y
      followPinRef.current = false
      return
    }
    if (event.touches.length === 1) {
      const t = event.touches[0]
      const now = performance.now()
      const sx = t.clientX - rect.left - rect.width / 2
      const sy = t.clientY - rect.top - rect.height / 2
      // Quick double-tap zooms in smoothly around the tapped point.
      if (now - g.lastTapAt < 280 && Math.hypot(sx - g.lastTapX, sy - g.lastTapY) < 34) {
        g.lastTapAt = 0
        g.mode = 'none'
        followPinRef.current = false
        const target = camRef.current.zoom >= MAX_VIEWER_ZOOM - 0.25
          ? DEFAULT_VIEWER_ZOOM
          : Math.min(MAX_VIEWER_ZOOM, Math.round(camRef.current.zoom) + 1)
        zoomAtPoint(sx, sy, target, { animate: true })
        return
      }
      g.lastTapAt = now
      g.lastTapX = sx
      g.lastTapY = sy
      g.mode = 'pan'
      g.startX = t.clientX
      g.startY = t.clientY
      g.startCam = { ...camRef.current }
    }
  }

  const handleTouchMove = (event) => {
    const el = mapRef.current
    if (!el) return
    const g = gestureRef.current
    if (event.touches.length === 2) {
      event.preventDefault()
      const rect = el.getBoundingClientRect()
      const dist = Math.max(12, touchDistance(event.touches[0], event.touches[1]))
      const mid = touchMidpoint(event.touches[0], event.touches[1], rect)
      if (g.mode !== 'pinch') {
        g.mode = 'pinch'
        g.lastDist = dist
        g.lastMidX = mid.x
        g.lastMidY = mid.y
        return
      }
      // Translate by midpoint drift AND scale around the current midpoint so
      // simultaneous two-finger pan + pinch stays locked under the fingers.
      const current = camRef.current
      const curWorld = latLngToWorldPx(current.centerLat, current.centerLng, current.zoom)
      const shiftedX = curWorld.x - (mid.x - g.lastMidX)
      const shiftedY = curWorld.y - (mid.y - g.lastMidY)
      const nextZoom = clampZoom(
        current.zoom + Math.log2(dist / Math.max(12, g.lastDist)),
        MIN_VIEWER_ZOOM,
        MAX_VIEWER_ZOOM,
      )
      const anchorX = shiftedX + mid.x
      const anchorY = shiftedY + mid.y
      const ratio = 2 ** (nextZoom - current.zoom)
      const nextCenter = worldPxToLatLng(anchorX * ratio - mid.x, anchorY * ratio - mid.y, nextZoom)
      g.lastDist = dist
      g.lastMidX = mid.x
      g.lastMidY = mid.y
      applyCamera({ centerLat: nextCenter.lat, centerLng: nextCenter.lng, zoom: nextZoom })
      followPinRef.current = false
      return
    }
    if (g.mode === 'pan' && event.touches.length === 1 && g.startCam) {
      event.preventDefault()
      const t = event.touches[0]
      const dx = t.clientX - g.startX
      const dy = t.clientY - g.startY
      if (Math.hypot(dx, dy) > 4) followPinRef.current = false
      const startWorld = latLngToWorldPx(g.startCam.centerLat, g.startCam.centerLng, g.startCam.zoom)
      const nextCenter = worldPxToLatLng(startWorld.x - dx, startWorld.y - dy, g.startCam.zoom)
      applyCamera({ centerLat: nextCenter.lat, centerLng: nextCenter.lng, zoom: g.startCam.zoom })
    }
  }

  const handleTouchEnd = (event) => {
    const g = gestureRef.current
    if (event.touches.length === 1 && g.mode === 'pinch') {
      const t = event.touches[0]
      g.mode = 'pan'
      g.startX = t.clientX
      g.startY = t.clientY
      g.startCam = { ...camRef.current }
      return
    }
    if (event.touches.length === 0) {
      g.mode = 'none'
      g.startCam = null
    }
  }

  const handlePointerDown = (event) => {
    if (event.pointerType === 'touch' || event.button !== 0) return
    cancelAnimation()
    const g = gestureRef.current
    g.mode = 'mouse'
    g.activePointerId = event.pointerId
    g.startX = event.clientX
    g.startY = event.clientY
    g.startCam = { ...camRef.current }
    try { event.currentTarget.setPointerCapture?.(event.pointerId) } catch { /* ignore */ }
  }

  const handlePointerMove = (event) => {
    const g = gestureRef.current
    if (g.mode !== 'mouse' || g.activePointerId !== event.pointerId || !g.startCam) return
    const dx = event.clientX - g.startX
    const dy = event.clientY - g.startY
    if (Math.hypot(dx, dy) > 4) followPinRef.current = false
    const startWorld = latLngToWorldPx(g.startCam.centerLat, g.startCam.centerLng, g.startCam.zoom)
    const nextCenter = worldPxToLatLng(startWorld.x - dx, startWorld.y - dy, g.startCam.zoom)
    applyCamera({ centerLat: nextCenter.lat, centerLng: nextCenter.lng, zoom: g.startCam.zoom })
  }

  const handlePointerUp = (event) => {
    const g = gestureRef.current
    if (g.mode === 'mouse' && g.activePointerId === event.pointerId) {
      g.mode = 'none'
      g.activePointerId = null
      g.startCam = null
      try { event.currentTarget.releasePointerCapture?.(event.pointerId) } catch { /* ignore */ }
    }
  }

  const handleStepZoom = (delta) => {
    const next = Math.round(camRef.current.zoom) + delta
    animateCameraTo(camRef.current.centerLat, camRef.current.centerLng, next, 220)
  }

  const handleRecenter = () => {
    followPinRef.current = true
    animateCameraTo(pinLat, pinLng, Math.max(DEFAULT_VIEWER_ZOOM, Math.round(camRef.current.zoom)), 280)
  }

  const handleCopyCoords = async () => {
    if (!coordsLabel) return
    const ok = await copyTextToClipboard(coordsLabel)
    if (!ok) {
      toast.error('Could not copy coordinates')
      return
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  const handleRetryTiles = () => {
    for (const t of activeTiles) {
      if (tileStatus[`${retryKey}:${t.url}`] === 'error') {
        loadedTileCache.delete(t.url)
      }
    }
    setTileStatus({})
    setRetryKey((k) => k + 1)
  }

  const title = isLive ? 'Live location' : wasLive ? 'Live location · ended' : 'Current location'
  const cardClass = isLight
    ? 'bg-white/95 text-slate-900 border-slate-200/90'
    : 'bg-[#121418]/95 text-zinc-100 border-white/[0.10]'
  const mutedText = isLight ? 'text-slate-500' : 'text-zinc-400'
  const floatingBtnClass = `h-11 w-11 rounded-2xl border backdrop-blur-md shadow-lg flex items-center justify-center transition active:scale-95 cursor-pointer disabled:opacity-35 disabled:pointer-events-none ${
    isLight
      ? 'bg-white/92 border-slate-200/90 text-slate-800 hover:bg-white'
      : 'bg-[#121418]/88 border-white/[0.12] text-zinc-100 hover:bg-[#1a1d24]'
  }`

  return createPortal(
    <div
      className={`fixed inset-0 z-[125] flex flex-col select-none ${
        isLight ? 'bg-[#e3e9e0]' : 'bg-[#11151a]'
      } ${backdropMotionClass(presence.isClosing)}`}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      {/* Interactive Map Canvas */}
      <div
        ref={mapRef}
        className="relative flex-1 w-full overflow-hidden touch-none cursor-grab active:cursor-grabbing"
        style={{
          backgroundImage: isLight
            ? 'linear-gradient(rgba(100,116,139,0.12) 1px, transparent 1px), linear-gradient(90deg, rgba(100,116,139,0.12) 1px, transparent 1px)'
            : 'linear-gradient(rgba(148,163,184,0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.08) 1px, transparent 1px)',
          backgroundSize: '36px 36px',
        }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect()
          const sx = event.clientX - rect.left - rect.width / 2
          const sy = event.clientY - rect.top - rect.height / 2
          followPinRef.current = false
          zoomAtPoint(sx, sy, Math.round(camRef.current.zoom) + 1, { animate: true })
        }}
      >
        {/* Previous zoom underlay (prevents blank flash during zoom changes) */}
        {prevTiles.length > 0 && prevZoom != null && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div
              className="relative flex-none"
              style={{
                width: Math.ceil(viewport.w / Math.max(0.35, 2 ** (cam.zoom - prevZoom))) + TILE_SIZE,
                height: Math.ceil(viewport.h / Math.max(0.35, 2 ** (cam.zoom - prevZoom))) + TILE_SIZE,
                ...tileLayerStyle(cam.zoom, prevZoom),
              }}
            >
              {prevTiles.map((tile) => (
                <img
                  key={`prev-${tile.z}-${tile.x}-${tile.y}`}
                  src={tile.url}
                  alt=""
                  draggable={false}
                  decoding="async"
                  className="absolute"
                  style={{ left: tile.left, top: tile.top, width: TILE_SIZE, height: TILE_SIZE }}
                />
              ))}
            </div>
          </div>
        )}

        {/* Active zoom tile layer */}
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div
            className="relative flex-none"
            style={{
              width: renderW,
              height: renderH,
              ...tileLayerStyle(cam.zoom, tileZoom),
            }}
          >
            {activeTiles.map((tile) => {
              const statusKey = `${retryKey}:${tile.url}`
              const status = tileStatus[statusKey]
              const isVisible = loadedTileCache.has(tile.url) || status === 'loaded'
              return (
                <img
                  key={`act-${retryKey}-${tile.z}-${tile.x}-${tile.y}`}
                  src={retryKey > 0 ? `${tile.url}?r=${retryKey}` : tile.url}
                  alt=""
                  draggable={false}
                  decoding="async"
                  onLoad={() => {
                    loadedTileCache.add(tile.url)
                    setTileStatus((prev) => (prev[statusKey] === 'loaded' ? prev : { ...prev, [statusKey]: 'loaded' }))
                  }}
                  onError={() => {
                    setTileStatus((prev) => (prev[statusKey] === 'error' ? prev : { ...prev, [statusKey]: 'error' }))
                  }}
                  className={`absolute transition-opacity duration-200 ${
                    status === 'error' ? 'opacity-0' : (isVisible ? 'opacity-100' : 'opacity-0')
                  }`}
                  style={{ left: tile.left, top: tile.top, width: TILE_SIZE, height: TILE_SIZE }}
                />
              )
            })}
          </div>
        </div>

        {/* Accuracy circle + Pin locked to exact screen offset */}
        <div
          className="absolute left-1/2 top-1/2 pointer-events-none z-10"
          style={{
            transform: `translate3d(${pinScreenX}px, ${pinScreenY}px, 0)`,
          }}
        >
          {radiusPx > 0 && (
            <div
              className="absolute rounded-full bg-blue-500/18 border border-blue-500/45"
              style={{
                width: radiusPx * 2,
                height: radiusPx * 2,
                left: -radiusPx,
                top: -radiusPx,
              }}
            />
          )}
          {isLive ? (
            <span className="absolute -translate-x-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-blue-400 opacity-55" />
              <span className="relative inline-flex h-4.5 w-4.5 rounded-full bg-blue-600 border-[3px] border-white shadow-lg" />
            </span>
          ) : (
            <div className="absolute -translate-x-1/2 -translate-y-[88%] flex flex-col items-center">
              <MapPin
                size={40}
                strokeWidth={1.6}
                className="text-red-500 fill-red-500 drop-shadow-[0_4px_10px_rgba(0,0,0,0.4)]"
              />
              <span className="w-2.5 h-1 rounded-full bg-black/30 blur-[1px] -mt-1" />
            </div>
          )}
        </div>

        {/* Floating Top Header */}
        <div className="absolute top-0 left-0 right-0 z-20 flex items-center justify-between gap-3 px-3.5 pt-[max(0.75rem,env(safe-area-inset-top,0px))] pointer-events-none">
          <button
            type="button"
            aria-label="Close map viewer"
            onClick={onClose}
            className={`pointer-events-auto ${floatingBtnClass}`}
          >
            <X size={20} />
          </button>

          <div className={`pointer-events-auto flex items-center gap-2 rounded-2xl border px-3.5 py-2 backdrop-blur-md shadow-lg max-w-[66vw] ${cardClass}`}>
            {isLive ? (
              <span className="relative flex h-2.5 w-2.5 shrink-0">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-blue-400 opacity-75" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-blue-500" />
              </span>
            ) : (
              <MapPin size={14} className="text-red-500 shrink-0" />
            )}
            <div className="min-w-0">
              <p className="text-[13px] font-black leading-tight truncate">{title}</p>
              {isLive && (expiresAt || updatedLabel) ? (
                <p className="text-[10.5px] font-semibold leading-tight text-blue-500 truncate">
                  {expiresAt ? `Ends in ${formatLiveCountdown(msLeft)}` : ''}
                  {expiresAt && updatedLabel ? ' · ' : ''}
                  {updatedLabel}
                </p>
              ) : null}
            </div>
          </div>

          <span className={`pointer-events-auto h-9 min-w-[42px] px-2 rounded-xl border backdrop-blur-md shadow-md flex items-center justify-center text-[11px] font-bold tabular-nums ${cardClass}`}>
            z{Math.round(cam.zoom)}
          </span>
        </div>

        {/* Floating Zoom + Recenter Controls */}
        <div className="absolute right-3.5 bottom-5 z-20 flex flex-col gap-2">
          <button
            type="button"
            aria-label="Recenter on pin"
            onClick={handleRecenter}
            className={`${floatingBtnClass} ${
              isOffCenter
                ? (isLight
                  ? 'ring-2 ring-amber-500/70 text-amber-600 bg-white'
                  : 'ring-2 ring-[#facc15]/70 text-[#facc15] bg-[#121418]/92')
                : ''
            }`}
          >
            <Crosshair size={18} />
          </button>

          <div className={`flex flex-col rounded-2xl border backdrop-blur-md shadow-lg overflow-hidden ${
            isLight
              ? 'bg-white/92 border-slate-200/90 text-slate-800'
              : 'bg-[#121418]/88 border-white/[0.12] text-zinc-100'
          }`}>
            <button
              type="button"
              aria-label="Zoom in"
              disabled={cam.zoom >= MAX_VIEWER_ZOOM - 0.05}
              onClick={() => handleStepZoom(1)}
              className={`h-11 w-11 flex items-center justify-center transition active:scale-95 cursor-pointer disabled:opacity-30 disabled:pointer-events-none ${
                isLight ? 'hover:bg-slate-100' : 'hover:bg-white/[0.08]'
              }`}
            >
              <Plus size={19} />
            </button>
            <div className={`h-px mx-2 ${isLight ? 'bg-slate-200' : 'bg-white/[0.1]'}`} />
            <button
              type="button"
              aria-label="Zoom out"
              disabled={cam.zoom <= MIN_VIEWER_ZOOM + 0.05}
              onClick={() => handleStepZoom(-1)}
              className={`h-11 w-11 flex items-center justify-center transition active:scale-95 cursor-pointer disabled:opacity-30 disabled:pointer-events-none ${
                isLight ? 'hover:bg-slate-100' : 'hover:bg-white/[0.08]'
              }`}
            >
              <Minus size={19} />
            </button>
          </div>
        </div>

        {/* Offline Tiles Notice */}
        {allTilesOffline ? (
          <div className={`absolute left-3.5 bottom-12 z-20 flex items-center gap-2 rounded-full border px-3 py-1.5 backdrop-blur-md shadow-lg text-[11.5px] font-semibold ${
            isLight
              ? 'bg-amber-50/95 border-amber-300/80 text-amber-950'
              : 'bg-[#1f1a0d]/92 border-amber-400/35 text-amber-100'
          }`}>
            <span>Map offline — pin accurate</span>
            <button
              type="button"
              onClick={handleRetryTiles}
              className="inline-flex items-center gap-1 rounded-full bg-[#facc15] text-[#171204] px-2 py-0.5 text-[10.5px] font-black cursor-pointer active:scale-95"
            >
              <RefreshCw size={11} />
              Retry
            </button>
          </div>
        ) : null}

        {/* OpenStreetMap attribution (required) */}
        <span className={`absolute left-3 bottom-2.5 z-20 rounded-md backdrop-blur-xs px-1.5 py-0.5 text-[9.5px] font-medium pointer-events-none ${
          isLight ? 'bg-white/85 text-slate-700' : 'bg-black/65 text-zinc-200'
        }`}>
          © OpenStreetMap contributors
        </span>
      </div>

      {/* Bottom Info & Action Sheet */}
      <div className={`relative z-20 border-t px-4 pt-3.5 pb-[max(1rem,env(safe-area-inset-bottom,0px))] backdrop-blur-xl shadow-[0_-12px_32px_rgba(0,0,0,0.28)] ${cardClass}`}>
        <div className="mx-auto w-full max-w-md flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[13.5px] font-bold tracking-tight tabular-nums truncate">
                {coordsLabel}
              </p>
              <p className={`text-[11.5px] leading-snug truncate ${mutedText}`}>
                {accuracyLabel ? `Accuracy ${accuracyLabel}` : 'Pin coordinates'}
                {isLive && updatedLabel ? ` · ${updatedLabel}` : ''}
                {!isLive && wasLive ? ' · Live sharing ended' : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyCoords}
              aria-label="Copy coordinates"
              className={`shrink-0 min-h-9 rounded-xl px-3 flex items-center gap-1.5 text-[12px] font-bold transition active:scale-95 cursor-pointer ${
                isLight ? 'bg-slate-100 text-slate-700 hover:bg-slate-200' : 'bg-white/[0.08] text-zinc-200 hover:bg-white/[0.14]'
              }`}
            >
              {copied ? <Check size={14} className="text-emerald-500" /> : <Copy size={14} />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>

          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={onDirections}
              className="flex-1 min-h-11 rounded-2xl bg-[#facc15] text-[#171204] text-[13.5px] font-black flex items-center justify-center gap-2 active:scale-[0.98] hover:brightness-105 transition cursor-pointer shadow-sm"
            >
              <Navigation size={15} strokeWidth={2.4} />
              <span>Directions</span>
            </button>
            <button
              type="button"
              onClick={onOpenMapsPicker}
              className={`flex-1 min-h-11 rounded-2xl text-[13.5px] font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition cursor-pointer border ${
                isLight
                  ? 'border-slate-200 bg-slate-100 text-slate-800 hover:bg-slate-200/80'
                  : 'border-white/[0.10] bg-white/[0.07] text-zinc-100 hover:bg-white/[0.12]'
              }`}
            >
              <ExternalLink size={15} />
              <span>Open in Maps</span>
            </button>
          </div>

          {isMyLiveSession && isLive ? (
            <button
              type="button"
              onClick={onStopSharing}
              className="w-full min-h-10 rounded-2xl bg-red-500/15 border border-red-500/35 text-red-500 text-[12.5px] font-bold active:scale-[0.98] hover:bg-red-500/20 transition cursor-pointer"
            >
              Stop sharing live location
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  )
}
