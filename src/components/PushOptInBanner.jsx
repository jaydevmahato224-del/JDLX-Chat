import { memo, useState } from 'react'
import { Bell, Loader2, X } from 'lucide-react'
import { triggerHaptic } from '../utils/haptics'

const PushOptInBanner = memo(function PushOptInBanner({
  isLight,
  onEnable,
  onDismiss,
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
      className={`border-b px-3 py-2.5 transition-colors ${
        isLight
          ? 'border-amber-200/70 bg-amber-50/70'
          : 'border-white/[0.07] bg-[#14161c]'
      }`}
    >
      <div className="flex items-center gap-2.5">
        <div
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${
            isLight
              ? 'border-amber-200 bg-amber-100 text-amber-700'
              : 'border-amber-400/25 bg-amber-400/10 text-[#facc15]'
          }`}
        >
          <Bell className="h-4 w-4" />
        </div>

        <div className="min-w-0 flex-1">
          <p className={`text-xs font-bold leading-tight truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
            Enable call &amp; chat alerts
          </p>
          <p className={`text-[11px] leading-snug truncate ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
            Get full-screen call alerts &amp; instant messages
          </p>
        </div>

        <button
          type="button"
          disabled={enabling}
          onClick={handleEnableClick}
          className="inline-flex items-center justify-center gap-1 rounded-xl bg-[#facc15] px-3 py-1.5 text-[11px] font-bold text-[#171204] shadow-xs transition hover:brightness-105 active:scale-95 disabled:opacity-60 cursor-pointer shrink-0"
        >
          {enabling && <Loader2 className="h-3 w-3 animate-spin" />}
          <span>{enabling ? 'Turning on…' : 'Turn on'}</span>
        </button>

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
    </div>
  )
})

export default PushOptInBanner
