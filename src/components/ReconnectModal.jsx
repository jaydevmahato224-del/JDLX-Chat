import { useEffect, useState } from 'react'
import { Bell, Lock, Loader2, Moon, Smartphone, Sparkles, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { useShallow } from 'zustand/react/shallow'
import { isCapacitorNative } from '../config'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { useChatStore } from '../store/useChatStore'
import { SheetGrabHandle } from './SwipeableConversationRow'

const MILESTONE_CHOICES = [
  { days: 7, label: '7 days (MVP)' },
  { days: 15, label: '15 days' },
  { days: 30, label: '30 days' },
]

/**
 * JDLX Reconnect configuration modal (opt-in, milestones, quiet hours,
 * lock-screen privacy, and Webapp -> APK guard for native lock-screen actions).
 */
export default function ReconnectModal({
  open = false,
  onClose,
  onOpenAppOnlyNotice,
  isLight = false,
}) {
  const {
    reconnectSettings,
    fetchReconnectState,
    updateReconnectSettings,
  } = useChatStore(useShallow((s) => ({
    reconnectSettings: s.reconnectSettings,
    fetchReconnectState: s.fetchReconnectState,
    updateReconnectSettings: s.updateReconnectSettings,
  })))

  const dialogRef = useDialogA11y(open, onClose)
  const [enabled, setEnabled] = useState(true)
  const [milestones, setMilestones] = useState([7])
  const [quietStart, setQuietStart] = useState('22:00')
  const [quietEnd, setQuietEnd] = useState('08:00')
  const [lockScreenPrivacy, setLockScreenPrivacy] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    fetchReconnectState()
  }, [open, fetchReconnectState])

  useEffect(() => {
    if (!open || !reconnectSettings) return
    setEnabled(Boolean(reconnectSettings.enabled))
    setMilestones(
      Array.isArray(reconnectSettings.milestones) && reconnectSettings.milestones.length
        ? reconnectSettings.milestones
        : [7]
    )
    setQuietStart(reconnectSettings.quiet_start || '22:00')
    setQuietEnd(reconnectSettings.quiet_end || '08:00')
    setLockScreenPrivacy(reconnectSettings.lock_screen_privacy !== false)
  }, [open, reconnectSettings])

  if (!open) return null

  const toggleMilestone = (days) => {
    setMilestones((prev) => {
      const exists = prev.includes(days)
      if (exists && prev.length === 1) return prev
      return exists ? prev.filter((d) => d !== days) : [...prev, days].sort((a, b) => a - b)
    })
  }

  const handleSave = async () => {
    setSaving(true)
    let tz = 'Asia/Kolkata'
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata'
    } catch {
      tz = 'Asia/Kolkata'
    }
    const res = await updateReconnectSettings({
      enabled,
      milestones,
      quiet_start: quietStart,
      quiet_end: quietEnd,
      lock_screen_privacy: lockScreenPrivacy,
      timezone: tz,
    })
    setSaving(false)
    if (res.success) {
      toast.success(enabled ? 'JDLX Reconnect enabled' : 'JDLX Reconnect paused')
      onClose?.()
    } else {
      toast.error(res.error || 'Could not save Reconnect settings')
    }
  }

  return (
    <div
      className="fixed inset-0 z-[10030] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="reconnect-modal-title"
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-md rounded-t-[24px] sm:rounded-3xl border border-b-0 sm:border-b shadow-2xl max-h-[90dvh] flex flex-col overflow-hidden ${
          isLight
            ? 'bg-white border-slate-200 text-slate-900'
            : 'bg-[#111216] border-white/10 text-white'
        }`}
      >
        <SheetGrabHandle onDismiss={onClose} />

        <div className={`px-4 sm:px-5 py-3.5 sm:py-4 border-b flex items-start justify-between gap-3 shrink-0 ${
          isLight ? 'border-slate-200' : 'border-white/[0.08]'
        }`}>
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-500 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 id="reconnect-modal-title" className="text-base font-black">
                JDLX Reconnect
              </h3>
              <p className={`text-[11px] leading-snug ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                Gentle reminders for friends you haven&apos;t chatted with in a while. Metadata-only — never reads messages.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Reconnect settings"
            className={`ui-icon-btn h-8 w-8 shrink-0 ${
              isLight ? 'text-slate-500' : 'text-zinc-400'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">

        {/* Global opt-in toggle */}
        <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
          isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181a20] border-white/[0.08]'
        }`}>
          <div className="min-w-0">
            <div className="text-xs font-black">Gentle Reconnect Nudges</div>
            <div className={`text-[10.5px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              Max 1 reminder per chat every 7 days • blocked/muted excluded
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Enable JDLX Reconnect"
            onClick={() => setEnabled((v) => !v)}
            className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors ${
              enabled ? 'bg-amber-400' : 'bg-zinc-700'
            }`}
          >
            <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-black transition-transform ${
              enabled ? 'translate-x-5' : 'translate-x-0'
            }`} />
          </button>
        </div>

        {/* Cadence milestones */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-black uppercase tracking-wider opacity-75 flex items-center gap-1.5">
            <Bell className="w-3.5 h-3.5 text-amber-500" />
            <span>Reminder Milestones</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {MILESTONE_CHOICES.map((opt) => {
              const active = milestones.includes(opt.days)
              return (
                <button
                  key={opt.days}
                  type="button"
                  onClick={() => toggleMilestone(opt.days)}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                    active
                      ? 'border-amber-500 bg-amber-500/15 text-amber-500'
                      : isLight
                        ? 'border-slate-200 bg-slate-50 text-slate-600'
                        : 'border-white/10 bg-white/[0.03] text-zinc-400'
                  }`}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Quiet hours */}
        <div className={`p-3.5 rounded-2xl border space-y-2 ${
          isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181a20] border-white/[0.08]'
        }`}>
          <div className="text-xs font-black flex items-center gap-1.5">
            <Moon className="w-3.5 h-3.5 text-amber-500" />
            <span>Quiet Hours (No alerts)</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[11px] space-y-1">
              <span className="opacity-70 block">Start</span>
              <input
                type="time"
                value={quietStart}
                onChange={(e) => setQuietStart(e.target.value)}
                className={`w-full rounded-xl border px-2.5 py-1.5 text-xs ${
                  isLight ? 'bg-white border-slate-200' : 'bg-[#111216] border-white/10'
                }`}
              />
            </label>
            <label className="text-[11px] space-y-1">
              <span className="opacity-70 block">End</span>
              <input
                type="time"
                value={quietEnd}
                onChange={(e) => setQuietEnd(e.target.value)}
                className={`w-full rounded-xl border px-2.5 py-1.5 text-xs ${
                  isLight ? 'bg-white border-slate-200' : 'bg-[#111216] border-white/10'
                }`}
              />
            </label>
          </div>
        </div>

        {/* Lock screen privacy + APK-only quick actions gate */}
        <div className={`p-3.5 rounded-2xl border space-y-2.5 ${
          isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181a20] border-white/[0.08]'
        }`}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-black flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-emerald-500" />
                <span>Lock-Screen Privacy</span>
              </div>
              <div className={`text-[10.5px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                Hide friend names on lock-screen alerts
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={lockScreenPrivacy}
              aria-label="Lock screen privacy"
              onClick={() => setLockScreenPrivacy((v) => !v)}
              className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors ${
                lockScreenPrivacy ? 'bg-emerald-500' : 'bg-zinc-700'
              }`}
            >
              <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${
                lockScreenPrivacy ? 'translate-x-5' : 'translate-x-0'
              }`} />
            </button>
          </div>

          {!isCapacitorNative() && (
            <button
              type="button"
              onClick={() => onOpenAppOnlyNotice?.('Native Lock-Screen Notification Actions')}
              className={`w-full py-2 px-3 rounded-xl border text-[11px] font-bold flex items-center justify-between gap-2 text-left transition cursor-pointer ${
                isLight
                  ? 'bg-amber-50 border-amber-200 text-amber-900 hover:bg-amber-100'
                  : 'bg-amber-500/10 border-amber-500/25 text-amber-300 hover:bg-amber-500/15'
              }`}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <Smartphone className="w-3.5 h-3.5 shrink-0" />
                <span className="min-w-0 leading-snug">
                  Lock-screen Message / Later / Dismiss actions
                </span>
              </span>
              <span className="shrink-0 whitespace-nowrap rounded-full border border-amber-500/25 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide">
                App Only
              </span>
            </button>
          )}
        </div>

        </div>

        <div className={`px-4 sm:px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom,0px))] sm:pb-4 border-t shrink-0 ${
          isLight ? 'border-slate-200 bg-white' : 'border-white/[0.08] bg-[#111216]'
        }`}>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black flex items-center justify-center gap-1.5 shadow-md cursor-pointer active:scale-95 transition-transform"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            <span>Save Preferences</span>
          </button>
        </div>
      </div>
    </div>
  )
}
