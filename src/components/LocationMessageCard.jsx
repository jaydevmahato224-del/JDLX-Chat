import { useEffect, useRef, useState } from 'react'
import { ExternalLink, MapPin, Maximize2, Minus, Plus } from 'lucide-react'
import toast from 'react-hot-toast'
import { useChatStore } from '../store/useChatStore'
import {
  listAvailableMapApps,
  needsNativeMapAppDetection,
  openMapAppEntry,
  openMapDirections,
  WEB_MAP_APPS,
} from '../utils/mapApps'
import { openSafeExternalUrl } from '../utils/platformCapabilities'
import MapAppPickerSheet from './MapAppPickerSheet'
import LocationViewerModal from './LocationViewerModal'
import {
  accuracyRadiusPx,
  formatAccuracyLabel,
  formatCoordinates,
  formatLiveCountdown,
  formatRelativeUpdated,
  mapsUrl,
  tilesForView,
} from '../utils/locationHelpers'

const VIRTUAL_W = 640
const VIRTUAL_H = 400
const LIVE_POLL_MS = 10000
const MIN_ZOOM = 12
const MAX_ZOOM = 18

const loadedPreviewTiles = new Set()

function StaticMap({ lat, lng, accuracy, live, onTap }) {
  const [zoom, setZoom] = useState(16)
  const [prevZoom, setPrevZoom] = useState(null)
  const [loadedMap, setLoadedMap] = useState({})
  const prevTimerRef = useRef(null)
  const lastZoomRef = useRef(16)

  const tiles = tilesForView(lat, lng, zoom, VIRTUAL_W, VIRTUAL_H)
  const prevTiles = prevZoom != null ? tilesForView(lat, lng, prevZoom, VIRTUAL_W, VIRTUAL_H) : []
  const radiusPx = accuracyRadiusPx(lat, lng, accuracy, zoom)

  useEffect(() => () => {
    if (prevTimerRef.current) clearTimeout(prevTimerRef.current)
  }, [])

  const stepZoom = (delta) => (event) => {
    event.stopPropagation()
    const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom + delta))
    if (next === zoom) return
    const previous = lastZoomRef.current
    lastZoomRef.current = next
    setPrevZoom(previous)
    setZoom(next)
    if (prevTimerRef.current) clearTimeout(prevTimerRef.current)
    prevTimerRef.current = setTimeout(() => {
      prevTimerRef.current = null
      setPrevZoom(null)
    }, 650)
  }

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onTap?.(event)
    }
  }

  return (
    <div
      className="relative w-full overflow-hidden rounded-xl bg-[#dfe8dd] cursor-pointer select-none group/map"
      style={{
        aspectRatio: '8 / 5',
        backgroundImage:
          'linear-gradient(rgba(71,85,105,0.12) 1px, transparent 1px), linear-gradient(90deg, rgba(71,85,105,0.12) 1px, transparent 1px)',
        backgroundSize: '26px 26px',
      }}
      role="button"
      tabIndex={0}
      aria-label="Open interactive map"
      onClick={onTap}
      onKeyDown={handleKeyDown}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {/* Previous zoom underlay so inline zoom steps never flash blank */}
      {prevTiles.length > 0 && prevZoom != null && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div
            className="relative flex-none"
            style={{
              width: VIRTUAL_W,
              height: VIRTUAL_H,
              transform: `scale(${2 ** (zoom - prevZoom)})`,
              transformOrigin: 'center center',
            }}
          >
            {prevTiles.map((tile) => (
              <img
                key={`p-${tile.z}-${tile.x}-${tile.y}`}
                src={tile.url}
                alt=""
                decoding="async"
                draggable={false}
                className="absolute"
                style={{ left: tile.left, top: tile.top, width: 256, height: 256 }}
              />
            ))}
          </div>
        </div>
      )}

      {/* Active zoom layer */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
        <div className="relative flex-none" style={{ width: VIRTUAL_W, height: VIRTUAL_H }}>
          {tiles.map((tile) => {
            const state = loadedMap[tile.url]
            const visible = loadedPreviewTiles.has(tile.url) || state === 'loaded'
            return (
              <img
                key={`${tile.z}-${tile.x}-${tile.y}`}
                src={tile.url}
                alt=""
                decoding="async"
                draggable={false}
                onLoad={() => {
                  loadedPreviewTiles.add(tile.url)
                  setLoadedMap((prev) => (prev[tile.url] === 'loaded' ? prev : { ...prev, [tile.url]: 'loaded' }))
                }}
                onError={() => {
                  setLoadedMap((prev) => (prev[tile.url] === 'error' ? prev : { ...prev, [tile.url]: 'error' }))
                }}
                className={`absolute transition-opacity duration-200 ${visible && state !== 'error' ? 'opacity-100' : 'opacity-0'}`}
                style={{ left: tile.left, top: tile.top, width: 256, height: 256 }}
              />
            )
          })}
          {radiusPx > 0 && (
            <div
              className="absolute rounded-full bg-blue-500/20 border border-blue-500/45 pointer-events-none"
              style={{
                width: radiusPx * 2,
                height: radiusPx * 2,
                left: `calc(50% - ${radiusPx}px)`,
                top: `calc(50% - ${radiusPx}px)`,
              }}
            />
          )}
          {live ? (
            <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex h-6 w-6 items-center justify-center pointer-events-none">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-blue-400 opacity-60" />
              <span className="relative inline-flex h-3.5 w-3.5 rounded-full bg-blue-600 border-2 border-white shadow" />
            </span>
          ) : (
            <MapPin
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-[82%] text-red-500 fill-red-500 drop-shadow pointer-events-none"
              size={32}
              strokeWidth={1.5}
            />
          )}
        </div>
      </div>

      {/* Expand hint badge */}
      <span className="absolute left-2 top-2 z-10 inline-flex items-center gap-1 rounded-full bg-black/55 backdrop-blur-xs px-2 py-0.5 text-[9.5px] font-bold text-white/95 pointer-events-none shadow-xs">
        <Maximize2 size={9.5} />
        <span>View map</span>
      </span>

      {/* Stacked inline zoom pill */}
      <div className="absolute right-2 top-2 z-10 flex flex-col rounded-xl bg-white/92 backdrop-blur-xs text-slate-800 shadow-md overflow-hidden border border-black/10">
        <button
          type="button"
          aria-label="Zoom in"
          disabled={zoom >= MAX_ZOOM}
          onClick={stepZoom(1)}
          className="h-8 w-8 flex items-center justify-center active:scale-95 transition hover:bg-slate-100 cursor-pointer disabled:opacity-30 disabled:pointer-events-none"
        >
          <Plus size={15} />
        </button>
        <div className="h-px mx-1.5 bg-slate-200" />
        <button
          type="button"
          aria-label="Zoom out"
          disabled={zoom <= MIN_ZOOM}
          onClick={stepZoom(-1)}
          className="h-8 w-8 flex items-center justify-center active:scale-95 transition hover:bg-slate-100 cursor-pointer disabled:opacity-30 disabled:pointer-events-none"
        >
          <Minus size={15} />
        </button>
      </div>

      <span className="absolute bottom-1 right-1 z-10 rounded bg-white/80 px-1 py-px text-[8px] leading-tight text-slate-700 pointer-events-none">
        © OpenStreetMap contributors
      </span>
    </div>
  )
}

/**
 * WhatsApp-style location bubble body. Renders inside the normal message
 * bubble (timestamps/ticks/reply/reactions keep working around it).
 * - Tap map preview → opens full interactive Map Viewer (smooth zoom/pan).
 * - Tap Open button → opens the "Open in Maps" app chooser directly.
 * For live shares it polls the session state so the pin, countdown and
 * freshness stay current; any failure keeps the last known fix on screen.
 */
export default function LocationMessageCard({ message, payload, isUser, isLight }) {
  const isLive = message?.message_type === 'live_location'
  const roomId = message?.room_id
  const sessionId = payload?.sessionId || null

  const [fix, setFix] = useState({
    lat: payload?.lat ?? 0,
    lng: payload?.lng ?? 0,
    accuracy: payload?.accuracy ?? null,
  })
  // An old anchor whose window already passed starts expired — no polling.
  const [status, setStatus] = useState(() => {
    if (!isLive) return 'static'
    return payload?.expiresAt && Date.now() >= payload.expiresAt ? 'expired' : 'live'
  })
  const [expiresAt, setExpiresAt] = useState(payload?.expiresAt || null)
  const [updatedAt, setUpdatedAt] = useState(payload?.ts || null)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const [viewerOpen, setViewerOpen] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [mapApps, setMapApps] = useState(() => (needsNativeMapAppDetection() ? null : WEB_MAP_APPS))
  const [mapAppsLoading, setMapAppsLoading] = useState(false)

  const myLiveSession = useChatStore((s) => s.liveLocation)
  const isMyLiveSession = Boolean(isLive && sessionId && myLiveSession?.sessionId === sessionId)
  const wasMyLiveSessionRef = useRef(false)

  // Reflect a manual stop (from LiveLocationBanner) or a superseded share
  // immediately instead of showing "Live" until the next 10s poll.
  useEffect(() => {
    if (isMyLiveSession) {
      wasMyLiveSessionRef.current = true
      return
    }
    if (wasMyLiveSessionRef.current && isLive && status === 'live') {
      wasMyLiveSessionRef.current = false
      setStatus('ended')
    }
  }, [isMyLiveSession, isLive, status])

  // Poll the live session (same cadence family as the call watcher; paused
  // while the tab/app is hidden — push + anchor remain the wake-up paths).
  useEffect(() => {
    if (!isLive || !sessionId || !roomId) return undefined
    if (status === 'ended' || status === 'expired') return undefined
    let cancelled = false
    let intervalId = null
    const poll = async () => {
      if (typeof document !== 'undefined' && document.hidden) return
      const state = await useChatStore.getState().fetchLiveLocationState(roomId, sessionId)
      if (cancelled || !state) return
      if (typeof state.lat === 'number' && typeof state.lng === 'number') {
        setFix({ lat: state.lat, lng: state.lng, accuracy: state.accuracy ?? null })
      }
      if (typeof state.updated_at === 'number' && state.updated_at > 0) {
        setUpdatedAt(state.updated_at * 1000)
      }
      if (typeof state.expires_at === 'number') setExpiresAt(state.expires_at * 1000)
      if (state.state === 'live' || state.state === 'ended' || state.state === 'expired') {
        setStatus(state.state)
        // Only stop the publisher when THIS session is the one this device
        // is sharing — a peer's ended session must never kill our own share.
        const mine = useChatStore.getState().liveLocation
        if (state.state !== 'live' && mine?.sessionId === sessionId) {
          useChatStore.getState().stopLiveLocation()
        }
        if (state.state !== 'live' && intervalId) {
          clearInterval(intervalId)
          intervalId = null
        }
      } else if (state.state === 'not_found') {
        setStatus('ended')
        if (intervalId) {
          clearInterval(intervalId)
          intervalId = null
        }
      }
    }
    poll()
    intervalId = setInterval(poll, LIVE_POLL_MS)
    return () => {
      cancelled = true
      if (intervalId) clearInterval(intervalId)
    }
    // status intentionally excluded: terminal states clear the interval
    // above (and the early return covers bubbles mounted after expiry).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLive, sessionId, roomId])

  // 1s countdown tick while live (also flips to expired locally even when a
  // poll is throttled in a hidden tab).
  useEffect(() => {
    if (!isLive || status !== 'live') return undefined
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [isLive, status])

  const effectiveStatus = isLive && status === 'live' && expiresAt && nowMs >= expiresAt
    ? 'expired'
    : status
  const isLiveNow = effectiveStatus === 'live'

  const handleOpenViewer = (event) => {
    event?.stopPropagation?.()
    setViewerOpen(true)
  }

  // Opens the device's own maps chooser — detected installed apps on Android,
  // universal web maps elsewhere — without forcing the user through the viewer.
  const handleOpenPicker = (event) => {
    event?.stopPropagation?.()
    setPickerOpen(true)
    if (needsNativeMapAppDetection() && !mapApps && !mapAppsLoading) {
      setMapAppsLoading(true)
      listAvailableMapApps()
        .then((apps) => setMapApps(apps && apps.length ? apps : WEB_MAP_APPS))
        .catch(() => setMapApps(WEB_MAP_APPS))
        .finally(() => setMapAppsLoading(false))
    }
  }

  // Keep web window.open synchronous inside the tap gesture so iOS Safari
  // never treats it as a blocked popup.
  const handlePickMapApp = (entry) => {
    setPickerOpen(false)
    Promise.resolve(openMapAppEntry(entry, {
      lat: fix.lat,
      lng: fix.lng,
      label: formatCoordinates(fix.lat, fix.lng),
    }))
      .catch(() => false)
      .then((ok) => {
        if (ok) return
        openSafeExternalUrl(mapsUrl(fix.lat, fix.lng))
          .then((fallbackOk) => {
            if (!fallbackOk) toast.error('Could not open maps app')
          })
          .catch(() => toast.error('Could not open maps app'))
      })
  }

  const handleDirections = () => {
    Promise.resolve(openMapDirections({ lat: fix.lat, lng: fix.lng }))
      .catch(() => false)
      .then((ok) => {
        if (!ok) toast.error('Could not open directions')
      })
  }

  const handleStopSharing = (event) => {
    event?.stopPropagation?.()
    useChatStore.getState().stopLiveLocation()
    setStatus('ended')
  }

  // Outgoing bubbles use golden yellow in both themes, so keep dark warm ink.
  const titleClass = isUser
    ? 'text-[#1d1603]'
    : isLight
      ? 'text-slate-900'
      : 'text-zinc-100'
  const mutedClass = isUser
    ? 'text-[#201804]/72'
    : isLight
      ? 'text-slate-500'
      : 'text-zinc-400'
  const liveAccentClass = isUser
    ? 'text-[#103f7d]'
    : isLight
      ? 'text-blue-600'
      : 'text-blue-400'
  const pinColorClass = isLiveNow
    ? (isUser ? 'text-[#103f7d]' : 'text-blue-500')
    : (isUser ? 'text-[#b91c1c]' : 'text-red-500')
  const openBtnClass = isUser
    ? 'bg-black/10 text-[#171204] hover:bg-black/15'
    : isLight
      ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
      : 'bg-white/10 text-zinc-200 hover:bg-white/20'
  const stopBtnClass = isUser
    ? 'bg-red-700/12 border-red-800/30 text-red-950 hover:bg-red-700/18'
    : 'bg-red-500/15 border-red-500/40 text-red-500 hover:bg-red-500/20'

  const accuracyLabel = formatAccuracyLabel(fix.accuracy)
  const updatedLabel = isLiveNow && updatedAt ? formatRelativeUpdated(updatedAt, nowMs) : ''

  return (
    <div className="w-[min(272px,74vw)] sm:w-[300px] max-w-full">
      <StaticMap
        lat={fix.lat}
        lng={fix.lng}
        accuracy={fix.accuracy}
        live={isLiveNow}
        onTap={handleOpenViewer}
      />

      <div className="flex items-start gap-2 px-0.5 pt-2">
        <MapPin size={17} className={`mt-0.5 shrink-0 ${pinColorClass}`} />
        <div className="min-w-0 flex-1">
          <p className={`text-[12.5px] font-bold leading-tight truncate ${titleClass}`}>
            {isLiveNow ? 'Live location' : isLive ? 'Live location · ended' : 'Current location'}
          </p>
          <p className={`text-[10.5px] leading-snug truncate tabular-nums ${mutedClass}`}>
            {formatCoordinates(fix.lat, fix.lng)}
            {accuracyLabel ? ` · ${accuracyLabel}` : ''}
          </p>
          {isLiveNow && (expiresAt || updatedLabel) ? (
            <p className={`text-[10.5px] font-semibold leading-snug truncate ${liveAccentClass}`}>
              {expiresAt ? `Ends in ${formatLiveCountdown(Math.max(0, expiresAt - nowMs))}` : ''}
              {expiresAt && updatedLabel ? ' · ' : ''}
              {updatedLabel}
            </p>
          ) : null}
          {isLive && !isLiveNow ? (
            <p className={`text-[10.5px] leading-snug ${mutedClass}`}>
              Live sharing has ended
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={handleOpenPicker}
          aria-label="Open in Maps"
          title="Open in Maps"
          className={`shrink-0 h-8 rounded-full px-2.5 inline-flex items-center gap-1 text-[11px] font-bold active:scale-95 transition cursor-pointer ${openBtnClass}`}
        >
          <span>Maps</span>
          <ExternalLink size={12.5} />
        </button>
      </div>

      {isUser && isMyLiveSession && isLiveNow ? (
        <button
          type="button"
          onClick={handleStopSharing}
          className={`mt-2 w-full min-h-9 rounded-full border text-[11px] font-bold active:scale-[0.98] transition cursor-pointer ${stopBtnClass}`}
        >
          Stop sharing
        </button>
      ) : null}

      <LocationViewerModal
        open={viewerOpen}
        onClose={() => setViewerOpen(false)}
        isLight={isLight}
        lat={fix.lat}
        lng={fix.lng}
        accuracy={fix.accuracy}
        isLive={isLiveNow}
        wasLive={isLive && !isLiveNow}
        expiresAt={expiresAt}
        updatedAt={updatedAt}
        isMyLiveSession={Boolean(isUser && isMyLiveSession)}
        onStopSharing={handleStopSharing}
        onOpenMapsPicker={handleOpenPicker}
        onDirections={handleDirections}
        disableEscape={pickerOpen}
      />

      <MapAppPickerSheet
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        isLight={isLight}
        apps={mapApps || WEB_MAP_APPS}
        loading={mapAppsLoading}
        onPick={handlePickMapApp}
        lat={fix.lat}
        lng={fix.lng}
        accuracy={fix.accuracy}
        isLive={isLiveNow}
        expiresAt={expiresAt}
        onDirections={handleDirections}
      />
    </div>
  )
}

/**
 * Slim "you are sharing live location" bar above the composer (WhatsApp
 * parity): visible in the room being shared into, with a live countdown
 * and a one-tap STOP, independent of whether the anchor bubble is on
 * screen (e.g. it auto-deleted or the user scrolled away).
 */
export function LiveLocationBanner({ isLight }) {
  const liveLocation = useChatStore((s) => s.liveLocation)
  const activeRoomId = useChatStore((s) => s.activeRoomId)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const liveSessionId = liveLocation?.sessionId || null

  useEffect(() => {
    if (!liveSessionId) return undefined
    setNowMs(Date.now())
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [liveSessionId])

  if (!liveLocation || !activeRoomId || String(liveLocation.roomId) !== String(activeRoomId)) {
    return null
  }
  const msLeft = Math.max(0, liveLocation.expiresAt - nowMs)

  return (
    <div className={`mb-2 flex items-center gap-2.5 rounded-2xl border px-3 py-1.5 shadow-xs ${
      isLight ? 'bg-blue-50 border-blue-200/90 text-slate-800' : 'bg-blue-500/12 border-blue-400/25 text-zinc-100'
    }`}>
      <span className="relative flex h-2.5 w-2.5 shrink-0">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-blue-400 opacity-70" />
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-blue-500" />
      </span>
      <span className="min-w-0 flex-1 truncate text-[12px] font-bold">
        Sharing live location · ends in {formatLiveCountdown(msLeft)}
      </span>
      <button
        type="button"
        onClick={() => useChatStore.getState().stopLiveLocation()}
        className="shrink-0 min-h-[28px] rounded-full bg-red-500 hover:bg-red-600 px-3 py-1 text-[10.5px] font-black text-white active:scale-95 transition cursor-pointer"
      >
        Stop
      </button>
    </div>
  )
}
