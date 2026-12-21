import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Check,
  ChevronRight,
  Compass,
  Copy,
  Globe,
  Link2,
  Loader2,
  Map as MapIcon,
  MapPin,
  Navigation,
  X,
} from 'lucide-react'
import {
  formatAccuracyLabel,
  formatCoordinates,
  formatLiveCountdown,
  mapsUrl,
} from '../utils/locationHelpers'
import { getMapAppDisplayMeta, openMapDirections, WEB_MAP_APPS } from '../utils/mapApps'
import toast from 'react-hot-toast'
import { copyTextToClipboard } from '../utils/clipboard'
import {
  backdropMotionClass,
  sheetModalMotionClass,
  useAnimatedPresence,
} from '../hooks/useAnimatedPresence'
import { SheetGrabHandle } from './SwipeableConversationRow'

function MapProviderBadge({ badgeKey, label, isLight }) {
  if (badgeKey === 'google') {
    return (
      <span
        aria-hidden="true"
        className={`h-10 w-10 shrink-0 rounded-2xl flex items-center justify-center border ${
          isLight
            ? 'bg-emerald-50 border-emerald-200/80 text-emerald-600'
            : 'bg-emerald-500/12 border-emerald-400/20 text-emerald-400'
        }`}
      >
        <MapPin size={19} strokeWidth={2.2} />
      </span>
    )
  }
  if (badgeKey === 'apple') {
    return (
      <span
        aria-hidden="true"
        className={`h-10 w-10 shrink-0 rounded-2xl flex items-center justify-center border ${
          isLight
            ? 'bg-sky-50 border-sky-200/80 text-sky-600'
            : 'bg-sky-500/12 border-sky-400/20 text-sky-400'
        }`}
      >
        <Compass size={19} strokeWidth={2.1} />
      </span>
    )
  }
  if (badgeKey === 'osm') {
    return (
      <span
        aria-hidden="true"
        className={`h-10 w-10 shrink-0 rounded-2xl flex items-center justify-center border ${
          isLight
            ? 'bg-amber-50 border-amber-200/80 text-amber-700'
            : 'bg-[#facc15]/12 border-[#facc15]/20 text-[#facc15]'
        }`}
      >
        <MapIcon size={18} strokeWidth={2.1} />
      </span>
    )
  }
  if (badgeKey === 'native') {
    return (
      <span
        aria-hidden="true"
        className={`h-10 w-10 shrink-0 rounded-2xl flex items-center justify-center text-[13px] font-black border ${
          isLight
            ? 'bg-blue-50 border-blue-200/80 text-blue-600'
            : 'bg-blue-500/12 border-blue-400/20 text-blue-400'
        }`}
      >
        {(label || '?').trim().charAt(0).toUpperCase() || '?'}
      </span>
    )
  }
  return (
    <span
      aria-hidden="true"
      className={`h-10 w-10 shrink-0 rounded-2xl flex items-center justify-center border ${
        isLight
          ? 'bg-slate-100 border-slate-200 text-slate-600'
          : 'bg-white/[0.06] border-white/10 text-zinc-300'
      }`}
    >
      <Globe size={18} strokeWidth={2} />
    </span>
  )
}

/**
 * "Open in Maps" chooser for a location bubble or the interactive map viewer:
 * lists detected native map apps on Android and universal web maps elsewhere,
 * with location context and quick Directions / Copy actions.
 * Rendered through a portal with smooth spring enter/exit + swipe-to-dismiss.
 */
export default function MapAppPickerSheet({
  open,
  onClose,
  isLight,
  apps,
  loading,
  onPick,
  lat = null,
  lng = null,
  accuracy = null,
  isLive = false,
  expiresAt = null,
  onDirections,
}) {
  const presence = useAnimatedPresence(open, 240)
  const [copiedKey, setCopiedKey] = useState('')
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    if (!open) {
      setCopiedKey('')
      return undefined
    }
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose?.()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  useEffect(() => {
    if (!open || !isLive || !expiresAt) return undefined
    setNowMs(Date.now())
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [open, isLive, expiresAt])

  if (!presence.mounted) return null

  const hasCoords = Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && lat !== null && lng !== null
  const coordsLabel = hasCoords ? formatCoordinates(lat, lng) : ''
  const accuracyLabel = hasCoords ? formatAccuracyLabel(accuracy) : ''
  const msLeft = isLive && expiresAt ? Math.max(0, expiresAt - nowMs) : 0

  const effectiveApps = Array.isArray(apps) && apps.length > 0 ? apps : WEB_MAP_APPS
  const hasNativeGoogle = effectiveApps.some(
    (entry) => entry?.type === 'android-package' && entry?.packageName === 'com.google.android.apps.maps',
  )

  const handleCopy = async (key, text) => {
    if (!text) return
    const ok = await copyTextToClipboard(text)
    if (!ok) {
      toast.error(key === 'coords' ? 'Could not copy coordinates' : 'Could not copy link')
      return
    }
    setCopiedKey(key)
    setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? '' : prev))
    }, 1800)
  }

  const handleDirections = () => {
    if (!hasCoords) return
    onClose?.()
    if (onDirections) {
      onDirections()
      return
    }
    openMapDirections({ lat, lng })
  }

  const panelClass = isLight
    ? 'bg-white text-slate-900 border-slate-200/90'
    : 'bg-[#121418] text-zinc-100 border-white/[0.08]'
  const mutedText = isLight ? 'text-slate-500' : 'text-zinc-400'
  const dividerClass = isLight ? 'bg-slate-100' : 'bg-white/[0.06]'

  const quickBtnClass = `flex-1 min-h-10 rounded-xl px-2.5 flex items-center justify-center gap-1.5 text-[12px] font-bold transition active:scale-[0.97] cursor-pointer ${
    isLight
      ? 'bg-slate-100 text-slate-800 hover:bg-slate-200/80'
      : 'bg-white/[0.06] text-zinc-200 hover:bg-white/[0.11]'
  }`

  return createPortal(
    <div
      className={`fixed inset-0 z-[130] flex items-end sm:items-center justify-center p-0 sm:p-4 backdrop-blur-[3px] ${
        isLight ? 'bg-black/40' : 'bg-black/70'
      } ${backdropMotionClass(presence.isClosing)}`}
      role="dialog"
      aria-modal="true"
      aria-label="Open in Maps"
      onClick={onClose}
    >
      <div
        className={`relative w-full sm:max-w-[380px] rounded-t-[28px] sm:rounded-3xl border border-b-0 sm:border-b shadow-2xl px-5 pt-1 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-5 ${panelClass} ${sheetModalMotionClass(presence.isClosing, 'sm')}`}
        onClick={(event) => event.stopPropagation()}
      >
        <SheetGrabHandle onDismiss={onClose} />

        {/* Header */}
        <div className="flex items-start justify-between gap-3 pt-1">
          <div className="flex items-center gap-3 min-w-0">
            <span className={`relative h-11 w-11 shrink-0 rounded-2xl flex items-center justify-center border ${
              isLive
                ? 'bg-blue-500/15 border-blue-400/25 text-blue-500'
                : (isLight ? 'bg-amber-50 border-amber-200 text-amber-600' : 'bg-[#facc15]/15 border-[#facc15]/25 text-[#facc15]')
            }`}>
              {isLive ? (
                <>
                  <span className="absolute inset-0 rounded-2xl bg-blue-400/20 animate-pulse" />
                  <Navigation size={19} className="relative" strokeWidth={2.2} />
                </>
              ) : (
                <MapPin size={20} strokeWidth={2.2} />
              )}
            </span>
            <div className="min-w-0">
              <h2 className="text-[16px] font-black leading-tight tracking-tight">Open in Maps</h2>
              <p className={`text-[12px] leading-snug truncate mt-0.5 ${mutedText}`}>
                {isLive && expiresAt
                  ? `Live · ends in ${formatLiveCountdown(msLeft)}`
                  : coordsLabel
                    ? `${coordsLabel}${accuracyLabel ? ` · ${accuracyLabel}` : ''}`
                    : 'Choose a map app'}
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className={`h-8 w-8 shrink-0 rounded-full flex items-center justify-center transition active:scale-95 cursor-pointer ${
              isLight ? 'bg-slate-100 text-slate-600 hover:bg-slate-200' : 'bg-white/[0.08] text-zinc-300 hover:bg-white/[0.14]'
            }`}
          >
            <X size={16} />
          </button>
        </div>

        {/* Quick actions when coordinates are known */}
        {hasCoords ? (
          <div className="mt-4 flex items-center gap-2">
            <button
              type="button"
              onClick={handleDirections}
              className="flex-1 min-h-10 rounded-xl px-2.5 flex items-center justify-center gap-1.5 text-[12px] font-black bg-[#facc15] text-[#171204] hover:brightness-105 transition active:scale-[0.97] cursor-pointer shadow-sm"
            >
              <Navigation size={14} strokeWidth={2.4} />
              <span>Directions</span>
            </button>
            <button
              type="button"
              onClick={() => handleCopy('coords', coordsLabel)}
              className={quickBtnClass}
              aria-label="Copy coordinates"
            >
              {copiedKey === 'coords' ? <Check size={14} className="text-emerald-500" /> : <Copy size={14} />}
              <span>{copiedKey === 'coords' ? 'Copied' : 'Coords'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleCopy('link', mapsUrl(lat, lng))}
              className={quickBtnClass}
              aria-label="Copy maps link"
            >
              {copiedKey === 'link' ? <Check size={14} className="text-emerald-500" /> : <Link2 size={14} />}
              <span>{copiedKey === 'link' ? 'Copied' : 'Link'}</span>
            </button>
          </div>
        ) : null}

        {/* Grouped app list */}
        <div className={`mt-4 rounded-2xl overflow-hidden border ${
          isLight ? 'border-slate-200/80 bg-slate-50/70' : 'border-white/[0.07] bg-white/[0.03]'
        }`}>
          {loading ? (
            <div className={`flex items-center gap-2.5 px-4 py-4 text-[13px] font-semibold ${mutedText}`}>
              <Loader2 size={16} className="animate-spin shrink-0 text-[#facc15]" />
              Finding map apps on this device…
            </div>
          ) : effectiveApps.map((entry, idx) => {
            const meta = getMapAppDisplayMeta(entry, { hasNativeGoogle })
            return (
              <div key={entry.id}>
                {idx > 0 && <div className={`h-px mx-4 ${dividerClass}`} />}
                <button
                  type="button"
                  onClick={() => onPick(entry)}
                  className={`w-full flex items-center gap-3.5 px-3.5 py-3 text-left transition active:scale-[0.99] cursor-pointer ${
                    isLight ? 'hover:bg-slate-100/90 active:bg-slate-200/60' : 'hover:bg-white/[0.06] active:bg-white/[0.09]'
                  }`}
                >
                  <MapProviderBadge badgeKey={meta.badgeKey} label={meta.title} isLight={isLight} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-bold leading-snug truncate">{meta.title}</span>
                    <span className={`block text-[11.5px] leading-snug truncate ${mutedText}`}>
                      {meta.subtitle}
                    </span>
                  </span>
                  <ChevronRight
                    size={17}
                    className={isLight ? 'text-slate-400 shrink-0' : 'text-zinc-500 shrink-0'}
                  />
                </button>
              </div>
            )
          })}
        </div>

        <button
          type="button"
          onClick={onClose}
          className={`mt-3.5 w-full min-h-11 rounded-2xl text-[13px] font-bold transition active:scale-[0.98] cursor-pointer ${
            isLight
              ? 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
              : 'bg-white/[0.06] text-zinc-200 hover:bg-white/[0.11]'
          }`}
        >
          Cancel
        </button>
      </div>
    </div>,
    document.body,
  )
}
