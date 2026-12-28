import { memo, useState } from 'react'
import { Loader2, PhoneCall, ShieldAlert, X } from 'lucide-react'
import { backdropMotionClass, sheetModalMotionClass } from '../hooks/useAnimatedPresence'
import { SheetGrabHandle } from './SwipeableConversationRow'
import { triggerHaptic } from '../utils/haptics'

export const FullScreenAlertNudgeBanner = memo(function FullScreenAlertNudgeBanner({
  isLight,
  mode, // 'native_fullscreen' | 'native_fullscreen_revoked' | 'fullscreen_off' | 'push_paused' | 'push_denied'
  onAction,
  onDismiss,
}) {
  const [busy, setBusy] = useState(false)
  if (!mode) return null

  const copy =
    mode === 'native_fullscreen'
      ? {
          title: 'Allow full-screen call alerts',
          subtitle: 'Receive calls over your lock screen',
          cta: 'Allow',
          isDanger: false,
        }
      : mode === 'native_fullscreen_revoked'
        ? {
            title: 'Android full-screen access is off',
            subtitle: 'Calls use notifications until access is restored',
            cta: 'Settings',
            isDanger: false,
          }
      : mode === 'push_denied'
        ? {
            title: 'Call & chat alerts are blocked',
            subtitle: 'Allow notifications in browser settings',
            cta: 'Fix',
            isDanger: true,
          }
        : mode === 'push_paused'
          ? {
              title: 'Notifications are paused',
              subtitle: 'Resume for incoming call & chat alerts',
              cta: 'Resume',
              isDanger: false,
            }
          : {
              title: 'Full-screen call alerts are off',
              subtitle: 'Turn on for full-screen ring alerts',
              cta: 'Turn on',
              isDanger: false,
            }

  const handleAction = async () => {
    if (busy || !onAction) return
    triggerHaptic('light')
    setBusy(true)
    try {
      await onAction()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      data-buddy-feature="alert_nudge"
      className={`border-b px-3 py-2.5 transition-colors ${
        copy.isDanger
          ? isLight
            ? 'border-rose-200/80 bg-rose-50/75'
            : 'border-rose-500/20 bg-rose-500/[0.08]'
          : isLight
            ? 'border-amber-200/70 bg-amber-50/70'
            : 'border-white/[0.07] bg-[#14161c]'
      }`}
    >
      <div className="flex items-center gap-2.5">
        <div
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${
            copy.isDanger
              ? isLight
                ? 'border-rose-200 bg-rose-100 text-rose-600'
                : 'border-rose-500/30 bg-rose-500/15 text-rose-400'
              : isLight
                ? 'border-amber-200 bg-amber-100 text-amber-700'
                : 'border-amber-400/25 bg-amber-400/10 text-[#facc15]'
          }`}
        >
          {copy.isDanger ? <ShieldAlert className="h-4 w-4" /> : <PhoneCall className="h-4 w-4" />}
        </div>

        <div className="min-w-0 flex-1">
          <p className={`text-xs font-bold leading-tight truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
            {copy.title}
          </p>
          <p className={`text-[11px] leading-snug truncate ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
            {copy.subtitle}
          </p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={handleAction}
          className={`inline-flex items-center justify-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-bold shadow-xs transition hover:brightness-105 active:scale-95 disabled:opacity-60 cursor-pointer shrink-0 ${
            copy.isDanger
              ? 'bg-rose-500 text-white'
              : 'bg-[#facc15] text-[#171204]'
          }`}
        >
          {busy && <Loader2 className="h-3 w-3 animate-spin" />}
          <span>{copy.cta}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            triggerHaptic('light')
            onDismiss?.()
          }}
          title="Dismiss for now"
          aria-label="Dismiss alert setup prompt"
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

export const FullScreenAlertStartupModal = memo(function FullScreenAlertStartupModal({
  presence,
  dialogRef,
  isLight,
  onAllow,
  onLater,
}) {
  if (!presence?.mounted) return null

  return (
    <div
      onClick={onLater}
      className={`fixed inset-0 z-[95] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-sm ${backdropMotionClass(presence.isClosing)}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Allow full-screen call alerts"
        tabIndex={-1}
        className={`w-full max-w-sm rounded-t-[26px] sm:rounded-3xl border border-b-0 sm:border-b shadow-2xl overflow-hidden pb-[max(1rem,env(safe-area-inset-bottom,0px))] sm:pb-5 ${sheetModalMotionClass(presence.isClosing, 'sm')} ${
          isLight
            ? 'bg-white border-slate-200 text-slate-900'
            : 'bg-[#0f1114] border-white/[0.08] text-white'
        }`}
      >
        <SheetGrabHandle onDismiss={onLater} />

        <div className="px-6 pt-3 pb-2 text-center space-y-3">
          <div
            className={`mx-auto w-12 h-12 rounded-2xl border flex items-center justify-center ${
              isLight
                ? 'bg-amber-50 border-amber-200 text-amber-600'
                : 'bg-[#facc15]/10 border-[#facc15]/25 text-[#facc15]'
            }`}
          >
            <PhoneCall className="w-6 h-6" />
          </div>

          <div className="space-y-1.5">
            <h3 className="text-base font-bold tracking-tight">
              Allow Full-Screen Call Alerts
            </h3>
            <p className={`text-xs leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
              Enable full-screen permission so incoming voice and video calls can wake your phone and ring over the lock screen.
            </p>
          </div>

          <div className="pt-2 space-y-2">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('medium')
                onAllow?.()
              }}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#171204] text-xs font-black shadow-sm hover:brightness-105 active:scale-98 transition cursor-pointer"
            >
              Allow Full-Screen Alerts
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light')
                onLater?.()
              }}
              className={`w-full py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                isLight
                  ? 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                  : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'
              }`}
            >
              Not Now
            </button>
          </div>
        </div>
      </div>
    </div>
  )
})
