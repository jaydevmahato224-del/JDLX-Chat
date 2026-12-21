import { useEffect, useState } from 'react'
import { ExternalLink, MapPin, Minus, Plus } from 'lucide-react'
import { useChatStore } from '../store/useChatStore'
import { listAvailableMapApps, openMapAppEntry } from '../utils/mapApps'
import { openSafeExternalUrl } from '../utils/platformCapabilities'
import MapAppPickerSheet from './MapAppPickerSheet'
import {
  accuracyRadiusPx,
  formatCoordinates,
  formatLiveCountdown,
  mapsUrl,
  tilesForView,
} from '../utils/locationHelpers'

const VIRTUAL_W = 640
const VIRTUAL_H = 400
const LIVE_POLL_MS = 10000
const MIN_ZOOM = 13
const MAX_ZOOM = 18

function StaticMap({ lat, lng, accuracy, live, onTap }) {
  const [zoom, setZoom] = useState(16)
  const tiles = tilesForView(lat, lng, zoom, VIRTUAL_W, VIRTUAL_H)
  const radiusPx = accuracyRadiusPx(lat, lng, accuracy, zoom)
  const stepZoom = (delta) => (event) => {
    event.stopPropagation()
    setZoom((z) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z + delta)))
  }

  return (
    <div
      className="relative w-full overflow-hidden rounded-xl bg-[#dfe8dd] cursor-pointer select-none"
      style={{ aspectRatio: '8 / 5' }}
      role="button"
      aria-label="Open in Maps"
      onClick={onTap}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="relative flex-none" style={{ width: VIRTUAL_W, height: VIRTUAL_H }}>
          {tiles.map((tile) => (
            <img
              key={`${tile.z}-${tile.x}-${tile.y}`}
              src={tile.url}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              onError={(event) => { event.currentTarget.style.display = 'none' }}
              className="absolute"
              style={{ left: tile.left, top: tile.top, width: 256, height: 256 }}
            />
          ))}
          {radiusPx > 0 && (
            <div
              className="absolute rounded-full bg-blue-500/20 border border-blue-500/40 pointer-events-none"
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
      <div className="absolute right-2 top-2 flex flex-col gap-1 z-10">
        <button
          type="button"
          aria-label="Zoom in"
          onClick={stepZoom(1)}
          className="h-7 w-7 rounded-full bg-white/95 text-slate-800 shadow flex items-center justify-center active:scale-95"
        >
          <Plus size={15} />
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          onClick={stepZoom(-1)}
          className="h-7 w-7 rounded-full bg-white/95 text-slate-800 shadow flex items-center justify-center active:scale-95"
        >
          <Minus size={15} />
        </button>
      </div>
      <span className="absolute bottom-1 right-1 z-10 rounded bg-white/75 px-1 py-px text-[8px] leading-tight text-slate-600">
        © OpenStreetMap contributors
      </span>
    </div>
  )
}

/**
 * WhatsApp-style location bubble body. Renders inside the normal message
 * bubble (timestamps/ticks/reply/reactions keep working around it). For
 * live shares it polls the session state so the pin and countdown stay
 * current; any failure simply keeps the last known fix on screen.
 */
export default function LocationMessageCard({ message, payload, isUser, isLight }) {
  const isLive = message?.message_type === 'live_location'
  const roomId = message?.room_id
  const sessionId = payload?.sessionId || null

  const [fix, setFix] = useState({ lat: payload?.lat ?? 0, lng: payload?.lng ?? 0, accuracy: payload?.accuracy ?? null })
  // An old anchor whose window already passed starts expired — no polling.
  const [status, setStatus] = useState(() => {
    if (!isLive) return 'static'
    return payload?.expiresAt && Date.now() >= payload.expiresAt ? 'expired' : 'live'
  })
  const [expiresAt, setExpiresAt] = useState(payload?.expiresAt || null)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const [pickerOpen, setPickerOpen] = useState(false)
  const [mapApps, setMapApps] = useState(null)
  const [mapAppsLoading, setMapAppsLoading] = useState(false)

  const myLiveSession = useChatStore((s) => s.liveLocation)
  const isMyLiveSession = Boolean(isLive && sessionId && myLiveSession?.sessionId === sessionId)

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
  // Tap (map or button) opens the device's own maps chooser — detected
  // installed apps on Android, web maps elsewhere — instead of forcing
  // the browser. Every failure path ends at the Google Maps web URL.
  const handleOpenPicker = (event) => {
    event?.stopPropagation?.()
    setPickerOpen(true)
    if (!mapApps && !mapAppsLoading) {
      setMapAppsLoading(true)
      listAvailableMapApps()
        .then((apps) => setMapApps(apps || []))
        .catch(() => setMapApps([]))
        .finally(() => setMapAppsLoading(false))
    }
  }
  const handlePickMapApp = async (entry) => {
    setPickerOpen(false)
    const ok = await openMapAppEntry(entry, {
      lat: fix.lat,
      lng: fix.lng,
      label: formatCoordinates(fix.lat, fix.lng),
    }).catch(() => false)
    if (!ok) {
      openSafeExternalUrl(mapsUrl(fix.lat, fix.lng)).catch(() => {})
    }
  }
  const handleStopSharing = (event) => {
    event.stopPropagation()
    useChatStore.getState().stopLiveLocation()
    setStatus('ended')
  }

  return (
    <div className="w-[min(272px,74vw)] sm:w-[300px] max-w-full">
      <StaticMap lat={fix.lat} lng={fix.lng} accuracy={fix.accuracy} live={isLiveNow} onTap={handleOpenPicker} />
      <div className="flex items-start gap-2 px-1 pt-2">
        <MapPin
          size={17}
          className={`mt-px shrink-0 ${isLiveNow ? 'text-blue-500' : 'text-red-500'}`}
        />
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-bold leading-tight truncate">
            {isLiveNow ? 'Live location' : isLive ? 'Live location · ended' : 'Current location'}
          </p>
          <p className={`text-[10.5px] leading-tight truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
            {formatCoordinates(fix.lat, fix.lng)}
            {typeof fix.accuracy === 'number' && fix.accuracy > 0 ? ` · ±${Math.round(fix.accuracy)} m` : ''}
          </p>
          {isLiveNow && expiresAt ? (
            <p className="text-[10.5px] font-semibold leading-tight text-blue-500">
              Ends in {formatLiveCountdown(Math.max(0, expiresAt - nowMs))}
            </p>
          ) : null}
          {isLive && !isLiveNow ? (
            <p className={`text-[10.5px] leading-tight ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              Live sharing has ended
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={handleOpenPicker}
          aria-label="Open in Maps"
          className={`shrink-0 h-8 w-8 rounded-full flex items-center justify-center active:scale-95 transition ${
            isLight ? 'bg-slate-100 text-slate-700 hover:bg-slate-200' : 'bg-white/10 text-zinc-200 hover:bg-white/20'
          }`}
        >
          <ExternalLink size={14} />
        </button>
      </div>
      {isUser && isMyLiveSession && isLiveNow ? (
        <button
          type="button"
          onClick={handleStopSharing}
          className="mt-2 w-full min-h-9 rounded-full bg-red-500/15 border border-red-500/40 text-red-500 text-[11px] font-bold active:scale-[0.98] transition"
        >
          Stop sharing
        </button>
      ) : null}
      <MapAppPickerSheet
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        isLight={isLight}
        apps={mapApps || []}
        loading={mapAppsLoading}
        onPick={handlePickMapApp}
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

  useEffect(() => {
    if (!liveLocation) return undefined
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [liveLocation?.sessionId])

  if (!liveLocation || !activeRoomId || String(liveLocation.roomId) !== String(activeRoomId)) {
    return null
  }
  const msLeft = Math.max(0, liveLocation.expiresAt - nowMs)

  return (
    <div className={`mb-2 flex items-center gap-2 rounded-full border px-3 py-1.5 ${
      isLight ? 'bg-blue-50 border-blue-200 text-slate-800' : 'bg-blue-500/10 border-blue-400/30 text-zinc-100'
    }`}>
      <span className="relative flex h-2.5 w-2.5 shrink-0">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-blue-400 opacity-70" />
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-blue-500" />
      </span>
      <span className="min-w-0 flex-1 truncate text-[11.5px] font-bold">
        You&apos;re sharing your live location · ends in {formatLiveCountdown(msLeft)}
      </span>
      <button
        type="button"
        onClick={() => useChatStore.getState().stopLiveLocation()}
        className="shrink-0 rounded-full bg-red-500 px-2.5 py-1 text-[10px] font-black text-white active:scale-95 transition"
      >
        STOP
      </button>
    </div>
  )
}
