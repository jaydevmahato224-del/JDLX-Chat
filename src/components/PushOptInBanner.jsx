import { memo, useState } from 'react'
import { BellRing, Loader2, ShieldCheck, SlidersHorizontal, Sparkles, X } from 'lucide-react'
import { triggerHaptic } from '../utils/haptics'

const CAPABILITY_CHIPS = ['Messages', 'Calls', 'Friend Requests']

const PushOptInBanner = memo(function PushOptInBanner({
  isLight,
  onEnable,
  onDismiss,
  onOpenSettings,
}) {
  const [enabling, setEnabling] = useState(false)

  const handleEnableClick = async () => {
    if (enabling) return
    triggerHaptic('light')
    setEnabling(true)
    try {
      await onEnable?.()
    } finally {
      setEnabling(false)
    }
  }

  return (
    <div
      className={`relative overflow-hidden border-b px-3 py-3 transition-colors ${
        isLight
          ? 'border-amber-200/80 bg-gradient-to-br from-amber-50/90 via-white to-emerald-50/50'
          : 'border-white/[0.08] bg-gradient-to-br from-[#17191f] via-[#13151a] to-[#111318]'
      }`}
    >
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -right-8 -top-8 h-24 w-24 rounded-full blur-2xl ${
          isLight ? 'bg-amber-300/25' : 'bg-[#facc15]/10'
        }`}
      />

      <div className="relative flex items-start gap-2.5">
        <div
          className={`relative mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
            isLight
              ? 'border-amber-300 bg-amber-100/90 text-amber-700'
              : 'border-amber-400/30 bg-amber-400/15 text-[#facc15]'
          }`}
        >
          <BellRing className="h-4 w-4" />
          <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#13151a]" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className={`text-xs font-black tracking-tight ${isLight ? 'text-slate-900' : 'text-white'}`}>
                Turn on instant push alerts
              </p>
              <p className={`mt-0.5 text-[11px] leading-snug ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                Stay notified even when Chat is closed or in the background.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light')
                onDismiss?.()
              }}
              title="Not now"
              aria-label="Dismiss push notification prompt"
              className={`rounded-lg p-1 shrink-0 transition-colors cursor-pointer ${
                isLight
                  ? 'text-slate-400 hover:bg-slate-200/70 hover:text-slate-700'
                  : 'text-zinc-500 hover:bg-white/10 hover:text-zinc-200'
              }`}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1">
            {CAPABILITY_CHIPS.map((label) => (
              <span
                key={label}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] font-bold ${
                  isLight
                    ? 'border-slate-200 bg-white/90 text-slate-600'
                    : 'border-white/10 bg-white/[0.04] text-zinc-300'
                }`}
              >
                <Sparkles className="h-2.5 w-2.5 text-amber-500" />
                {label}
              </span>
            ))}
          </div>

          <div className="mt-2.5 flex items-center gap-2">
            <button
              type="button"
              disabled={enabling}
              onClick={handleEnableClick}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] px-3 py-1.5 text-[11px] font-black text-[#171204] shadow-sm transition-all hover:brightness-105 active:scale-95 disabled:opacity-60 cursor-pointer"
            >
              {enabling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
              <span>{enabling ? 'Enabling…' : 'Enable notifications'}</span>
            </button>

            {onOpenSettings && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  onOpenSettings()
                }}
                className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[10.5px] font-bold transition-colors cursor-pointer ${
                  isLight
                    ? 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    : 'border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]'
                }`}
              >
                <SlidersHorizontal className="h-3 w-3" />
                <span>Options</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
})

export default PushOptInBanner
