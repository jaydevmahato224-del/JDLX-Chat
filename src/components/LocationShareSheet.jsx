import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Info, Loader2, LocateFixed, MapPin, Radio, X } from 'lucide-react'
import { LIVE_LOCATION_DURATIONS_MIN } from '../utils/locationHelpers'
import { openNativeAppSettings } from '../utils/appPermissions'
import { isCapacitorNative } from '../config'
import { useChatStore } from '../store/useChatStore'
import {
  backdropMotionClass,
  sheetModalMotionClass,
  useAnimatedPresence,
} from '../hooks/useAnimatedPresence'
import { SheetGrabHandle } from './SwipeableConversationRow'

const PROGRESS_LABELS = {
  permission: 'Checking permission…',
  locating: 'Finding your GPS fix…',
  refining: 'Refining accuracy…',
  sending: 'Sending location…',
}

/**
 * WhatsApp-style share sheet: pick "current location" (one-time) or
 * "live location" with a duration, then confirm. Purely presentational —
 * the parent owns the actual send (store actions) and passes results back
 * as { success, error, cancelled }.
 */
export default function LocationShareSheet({
  open,
  onClose,
  isLight,
  onShareCurrent,
  onShareLive,
}) {
  const presence = useAnimatedPresence(open, 240)
  const existingLive = useChatStore((s) => s.liveLocation)

  const [mode, setMode] = useState('live')
  const [durationMin, setDurationMin] = useState(60)
  const [busy, setBusy] = useState(false)
  const [phase, setPhase] = useState('')
  const [error, setError] = useState('')
  const [denied, setDenied] = useState(false)
  const abortRef = useRef(null)

  // Reset transient error/progress whenever the sheet opens or closes.
  useEffect(() => {
    if (open) {
      setError('')
      setPhase('')
      return undefined
    }
    abortRef.current?.abort()
    abortRef.current = null
    setBusy(false)
    setPhase('')
    return undefined
  }, [open])

  // Escape closes (and cancels an in-flight GPS fetch safely).
  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        abortRef.current?.abort()
        abortRef.current = null
        setBusy(false)
        setPhase('')
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  useEffect(() => () => {
    abortRef.current?.abort()
    abortRef.current = null
  }, [])

  if (!presence.mounted) return null

  const handleDismiss = () => {
    if (abortRef.current) {
      abortRef.current.abort()
      abortRef.current = null
    }
    setBusy(false)
    setPhase('')
    setError('')
    onClose()
  }

  const handleSelectMode = (nextMode) => {
    if (busy || nextMode === mode) return
    setMode(nextMode)
    if (error) setError('')
  }

  const handleShare = async () => {
    if (busy) return
    const controller = new AbortController()
    abortRef.current = controller
    setBusy(true)
    setError('')
    setDenied(false)
    setPhase('permission')
    const options = {
      signal: controller.signal,
      onProgress: (nextPhase) => {
        if (!controller.signal.aborted) setPhase(nextPhase)
      },
    }
    try {
      const res = mode === 'live'
        ? await onShareLive(durationMin, options)
        : await onShareCurrent(options)
      if (controller.signal.aborted || res?.cancelled) return
      if (res?.success) {
        onClose()
      } else {
        setDenied(Boolean(res?.denied))
        setError(res?.error || 'Could not share location. Please try again.')
      }
    } catch {
      if (!controller.signal.aborted) {
        setError('Could not share location. Please try again.')
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setBusy(false)
        setPhase('')
      }
    }
  }

  const selectedDuration = LIVE_LOCATION_DURATIONS_MIN.find((d) => d.minutes === durationMin)
  const durationShort = selectedDuration?.minutes === 15
    ? '15m'
    : selectedDuration?.minutes === 60
      ? '1h'
      : selectedDuration?.minutes === 480
        ? '8h'
        : ''

  const panelClass = isLight
    ? 'bg-white text-slate-900 border-slate-200/90'
    : 'bg-[#121418] text-zinc-100 border-white/[0.08]'
  const mutedText = isLight ? 'text-slate-500' : 'text-zinc-400'
  const rowClass = (selected) => `w-full flex items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition active:scale-[0.99] cursor-pointer disabled:cursor-default ${
    selected
      ? (isLight ? 'border-amber-500/70 bg-amber-500/[0.08]' : 'border-[#facc15]/50 bg-[#facc15]/[0.08]')
      : (isLight ? 'border-slate-200/80 bg-slate-50/70 hover:bg-slate-100/80' : 'border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.06]')
  }`
  const radioDot = (selected) => `h-5 w-5 shrink-0 rounded-full border-2 flex items-center justify-center transition-colors ${
    selected
      ? 'border-[#facc15] bg-[#facc15] text-[#171204]'
      : (isLight ? 'border-slate-300' : 'border-zinc-600')
  }`

  const statusLabel = PROGRESS_LABELS[phase] || 'Sharing…'

  return createPortal(
    <div
      className={`fixed inset-0 z-[120] flex items-end sm:items-center justify-center p-0 sm:p-4 backdrop-blur-[3px] ${
        isLight ? 'bg-black/40' : 'bg-black/70'
      } ${backdropMotionClass(presence.isClosing)}`}
      role="dialog"
      aria-modal="true"
      aria-label="Share location"
      onClick={handleDismiss}
    >
      <div
        className={`relative w-full sm:max-w-[380px] rounded-t-[28px] sm:rounded-3xl border border-b-0 sm:border-b shadow-2xl px-5 pt-1 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-5 ${panelClass} ${sheetModalMotionClass(presence.isClosing, 'sm')}`}
        onClick={(event) => event.stopPropagation()}
      >
        <SheetGrabHandle onDismiss={handleDismiss} />

        <div className="flex items-start justify-between gap-3 pt-1">
          <div className="flex items-center gap-3 min-w-0">
            <span className={`h-11 w-11 shrink-0 rounded-2xl flex items-center justify-center border ${
              mode === 'live'
                ? 'bg-blue-500/15 border-blue-400/25 text-blue-500'
                : 'bg-emerald-500/15 border-emerald-400/25 text-emerald-500'
            }`}>
              <MapPin size={20} strokeWidth={2.2} />
            </span>
            <div className="min-w-0">
              <h2 className="text-[16px] font-black leading-tight tracking-tight">Share location</h2>
              <p className={`text-[12px] leading-snug mt-0.5 ${mutedText}`}>
                Only people in this chat can see it.
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close"
            onClick={handleDismiss}
            className={`h-8 w-8 shrink-0 rounded-full flex items-center justify-center transition active:scale-95 cursor-pointer ${
              isLight ? 'bg-slate-100 text-slate-600 hover:bg-slate-200' : 'bg-white/[0.08] text-zinc-300 hover:bg-white/[0.14]'
            }`}
          >
            <X size={16} />
          </button>
        </div>

        <div className="mt-4 flex flex-col gap-2.5">
          <button
            type="button"
            className={rowClass(mode === 'current')}
            onClick={() => handleSelectMode('current')}
            disabled={busy}
            aria-pressed={mode === 'current'}
          >
            <span className="h-10 w-10 shrink-0 rounded-2xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
              <LocateFixed size={19} strokeWidth={2.1} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-bold leading-snug">Current location</span>
              <span className={`block text-[11.5px] leading-snug ${mutedText}`}>
                Send a one-time pin of where you are
              </span>
            </span>
            <span className={radioDot(mode === 'current')}>
              {mode === 'current' ? <Check size={12} strokeWidth={3} /> : null}
            </span>
          </button>

          <button
            type="button"
            className={rowClass(mode === 'live')}
            onClick={() => handleSelectMode('live')}
            disabled={busy}
            aria-pressed={mode === 'live'}
          >
            <span className="h-10 w-10 shrink-0 rounded-2xl bg-blue-500/15 text-blue-500 flex items-center justify-center">
              <Radio size={19} strokeWidth={2.1} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-bold leading-snug">Live location</span>
              <span className={`block text-[11.5px] leading-snug ${mutedText}`}>
                Update in real time · stop anytime
              </span>
            </span>
            <span className={radioDot(mode === 'live')}>
              {mode === 'live' ? <Check size={12} strokeWidth={3} /> : null}
            </span>
          </button>
        </div>

        {mode === 'live' ? (
          <div className="mt-3.5">
            <p className={`text-[11px] font-bold uppercase tracking-wider mb-2 ${mutedText}`}>
              Share for
            </p>
            <div className="flex gap-2">
              {LIVE_LOCATION_DURATIONS_MIN.map((option) => {
                const selected = durationMin === option.minutes
                return (
                  <button
                    key={option.minutes}
                    type="button"
                    disabled={busy}
                    aria-pressed={selected}
                    onClick={() => {
                      setDurationMin(option.minutes)
                      if (error) setError('')
                    }}
                    className={`flex-1 min-h-10 rounded-xl border text-[12px] font-bold active:scale-95 transition cursor-pointer disabled:opacity-50 ${
                      selected
                        ? 'bg-[#facc15] border-[#facc15] text-[#171204] shadow-xs'
                        : (isLight ? 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100' : 'border-white/[0.08] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]')
                    }`}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>
            {existingLive ? (
              <p className={`mt-2.5 flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11.5px] font-medium ${
                isLight ? 'bg-blue-50 text-blue-800 border border-blue-200/70' : 'bg-blue-500/10 text-blue-200 border border-blue-400/20'
              }`}>
                <Info size={13} className="shrink-0" />
                <span>Starting this replaces your active live location.</span>
              </p>
            ) : null}
          </div>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="mt-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-500 text-[12px] font-semibold leading-snug px-3 py-2.5"
          >
            {error}
          </p>
        ) : null}

        {error && denied && isCapacitorNative() && (
          <button type="button" onClick={openNativeAppSettings} className="mt-2 w-full min-h-10 rounded-xl text-sm font-bold border border-amber-400/50">
            Open settings
          </button>
        )}
        <div className="mt-4 flex gap-2.5">
          <button
            type="button"
            onClick={handleDismiss}
            className={`flex-1 min-h-11 rounded-2xl text-[13px] font-bold active:scale-[0.98] transition cursor-pointer ${
              isLight
                ? 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                : 'bg-white/[0.06] text-zinc-200 hover:bg-white/[0.11]'
            }`}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleShare}
            className="flex-[1.35] min-h-11 rounded-2xl bg-[#facc15] text-[#171204] text-[13px] font-black flex items-center justify-center gap-2 px-3 active:scale-[0.98] hover:brightness-105 transition cursor-pointer disabled:opacity-80"
          >
            {busy ? <Loader2 size={15} className="animate-spin shrink-0" /> : null}
            <span className="truncate">
              {busy
                ? statusLabel
                : error && denied
                  ? 'Allow and share'
                  : mode === 'live'
                    ? `Share live${durationShort ? ` · ${durationShort}` : ''}`
                    : 'Send location'}
            </span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
