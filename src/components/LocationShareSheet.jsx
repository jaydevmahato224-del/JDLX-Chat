import { useState } from 'react'
import { Loader2, LocateFixed, MapPin, Radio, X } from 'lucide-react'
import { LIVE_LOCATION_DURATIONS_MIN } from '../utils/locationHelpers'

/**
 * WhatsApp-style share sheet: pick "current location" (one-time) or
 * "live location" with a duration, then confirm. Purely presentational —
 * the parent owns the actual send (store actions) and passes results back
 * as { success, error }.
 */
export default function LocationShareSheet({
  open,
  onClose,
  isLight,
  onShareCurrent,
  onShareLive,
}) {
  const [mode, setMode] = useState('live')
  const [durationMin, setDurationMin] = useState(60)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (!open) return null

  const handleShare = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const res = mode === 'live'
        ? await onShareLive(durationMin)
        : await onShareCurrent()
      if (res?.success) {
        onClose()
      } else {
        setError(res?.error || 'Could not share location. Please try again.')
      }
    } catch {
      setError('Could not share location. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const panelClass = isLight
    ? 'bg-white text-slate-900 border-slate-200'
    : 'bg-[#14161a] text-zinc-100 border-white/10'
  const rowClass = (selected) => `w-full flex items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition active:scale-[0.99] ${
    selected
      ? (isLight ? 'border-amber-500/60 bg-amber-500/10' : 'border-[#facc15]/50 bg-[#facc15]/10')
      : (isLight ? 'border-slate-200 bg-slate-50' : 'border-white/10 bg-white/[0.04]')
  }`
  const radioDot = (selected) => `h-4.5 w-4.5 shrink-0 rounded-full border-2 flex items-center justify-center ${
    selected
      ? 'border-[#facc15] bg-[#facc15]'
      : (isLight ? 'border-slate-300' : 'border-zinc-600')
  }`

  return (
    <div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Share location">
      <button
        type="button"
        aria-label="Close"
        className={`absolute inset-0 ${isLight ? 'bg-black/40' : 'bg-black/70'}`}
        onClick={() => { if (!busy) onClose() }}
      />
      <div className={`relative w-full sm:max-w-sm sm:mb-0 rounded-t-3xl sm:rounded-3xl border shadow-2xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] ${panelClass}`}>
        <button
          type="button"
          aria-label="Close"
          disabled={busy}
          onClick={onClose}
          className={`absolute right-4 top-4 h-8 w-8 rounded-full flex items-center justify-center active:scale-95 disabled:opacity-50 ${isLight ? 'bg-slate-100 text-slate-700' : 'bg-white/10 text-zinc-200'}`}
        >
          <X size={16} />
        </button>

        <div className="flex items-center gap-3">
          <span className="h-11 w-11 shrink-0 rounded-full bg-gradient-to-br from-red-500 to-rose-500 text-white flex items-center justify-center shadow">
            <MapPin size={20} />
          </span>
          <div className="min-w-0">
            <h2 className="text-[16px] font-black leading-tight">Share location</h2>
            <p className={`text-[12px] leading-tight ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              Only people in this chat can see it.
            </p>
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-2.5">
          <button type="button" className={rowClass(mode === 'current')} onClick={() => setMode('current')} disabled={busy}>
            <span className="h-9 w-9 shrink-0 rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
              <LocateFixed size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-bold">Current location</span>
              <span className={`block text-[11px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                Share where you are, once
              </span>
            </span>
            <span className={radioDot(mode === 'current')} />
          </button>

          <button type="button" className={rowClass(mode === 'live')} onClick={() => setMode('live')} disabled={busy}>
            <span className="h-9 w-9 shrink-0 rounded-full bg-blue-500/15 text-blue-500 flex items-center justify-center">
              <Radio size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-bold">Live location</span>
              <span className={`block text-[11px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                People can follow you in real time
              </span>
            </span>
            <span className={radioDot(mode === 'live')} />
          </button>
        </div>

        {mode === 'live' ? (
          <div className="mt-3">
            <p className={`text-[11px] font-bold mb-2 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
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
                    onClick={() => setDurationMin(option.minutes)}
                    className={`flex-1 min-h-9 rounded-full border text-[12px] font-bold active:scale-95 transition disabled:opacity-50 ${
                      selected
                        ? 'bg-[#facc15] border-[#facc15] text-black'
                        : (isLight ? 'border-slate-200 bg-slate-50 text-slate-700' : 'border-white/10 bg-white/[0.04] text-zinc-200')
                    }`}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}

        {error ? (
          <p className="mt-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-500 text-[12px] font-semibold px-3 py-2">
            {error}
          </p>
        ) : null}

        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className={`flex-1 min-h-11 rounded-full border text-[13px] font-bold active:scale-95 transition disabled:opacity-50 ${isLight ? 'border-slate-200 text-slate-700' : 'border-white/10 text-zinc-200'}`}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleShare}
            className="flex-1 min-h-11 rounded-full bg-[#facc15] text-black text-[13px] font-black flex items-center justify-center gap-2 active:scale-95 transition disabled:opacity-60"
          >
            {busy ? <Loader2 size={16} className="animate-spin" /> : null}
            {busy ? 'Sharing…' : mode === 'live' ? 'Share live' : 'Send location'}
          </button>
        </div>
      </div>
    </div>
  )
}
