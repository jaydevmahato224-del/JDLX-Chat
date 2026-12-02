import { useEffect } from 'react'
import {
  AlertTriangle,
  CheckCheck,
  Clock,
  Eye,
  EyeOff,
  Ghost,
  MessageSquareMore,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useShallow } from 'zustand/react/shallow'
import { isCapacitorNative } from '../config'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { useChatStore } from '../store/useChatStore'

const GHOST_TOGGLES = [
  {
    key: 'hide_online_status',
    title: 'Hide Online Status',
    desc: 'Stop broadcasting your live green Online dot across chats and search.',
    reciprocity: "Reciprocal: You also won't see when friends are Online.",
    Icon: Eye,
  },
  {
    key: 'hide_last_seen',
    title: 'Hide Last Seen',
    desc: 'Prevent contacts from seeing the timestamp of your last active visit.',
    reciprocity: "Reciprocal: You also won't see others' Last Seen times.",
    Icon: Clock,
  },
  {
    key: 'hide_read_receipts',
    title: 'Hide Read Receipts',
    desc: 'Open messages silently without turning senders’ ticks blue (Seen). Unread badges still work for you.',
    reciprocity: "Reciprocal: You also won't see blue Seen ticks on messages you send.",
    Icon: CheckCheck,
  },
  {
    key: 'hide_typing_indicator',
    title: 'Hide Typing Indicator',
    desc: 'Hide the live “typing…” indicator while you compose replies.',
    reciprocity: "Reciprocal: You also won't see when someone else is typing.",
    Icon: MessageSquareMore,
  },
]

export default function GhostModeModal({
  open = false,
  onClose,
  onOpenAppOnlyNotice,
  isLight = false,
}) {
  const {
    ghostSettings,
    ghostLoading,
    fetchGhostSettings,
    updateGhostSettings,
    trackInnovationEvent,
  } = useChatStore(useShallow((s) => ({
    ghostSettings: s.ghostSettings,
    ghostLoading: s.ghostLoading,
    fetchGhostSettings: s.fetchGhostSettings,
    updateGhostSettings: s.updateGhostSettings,
    trackInnovationEvent: s.trackInnovationEvent,
  })))

  const dialogRef = useDialogA11y(open, onClose)

  useEffect(() => {
    if (!open) return
    fetchGhostSettings()
    trackInnovationEvent('ghost_mode', 'ghost_opened')
  }, [open, fetchGhostSettings, trackInnovationEvent])

  if (!open) return null

  const activeCount = GHOST_TOGGLES.filter((t) => Boolean(ghostSettings?.[t.key])).length

  const handleToggle = async (key) => {
    const nextVal = !Boolean(ghostSettings?.[key])
    const res = await updateGhostSettings({ [key]: nextVal })
    if (!res?.success) {
      toast.error(res?.error || 'Could not update Ghost Mode setting')
    }
  }

  const handleSetAll = async (enableAll) => {
    const res = await updateGhostSettings({
      hide_online_status: enableAll,
      hide_last_seen: enableAll,
      hide_read_receipts: enableAll,
      hide_typing_indicator: enableAll,
    })
    if (res?.success) {
      toast.success(enableAll ? 'Full Ghost Mode enabled across devices' : 'All visibility signals restored')
    } else {
      toast.error(res?.error || 'Could not update Ghost Mode')
    }
  }

  return (
    <div className="fixed inset-0 z-[150] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-md">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Ghost Mode Privacy Controls"
        tabIndex={-1}
        className={`w-full max-w-lg rounded-t-[24px] sm:rounded-3xl border border-b-0 sm:border-b shadow-2xl overflow-hidden flex flex-col max-h-[90dvh] sm:max-h-[88dvh] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
          isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-[#121216] border-white/10 text-white'
        }`}
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0">
          <div className="w-11 h-1 rounded-full bg-zinc-500/35" />
        </div>
        {/* Header */}
        <div className={`px-4 sm:px-5 py-3.5 sm:py-4 border-b flex items-center justify-between gap-3 shrink-0 ${
          isLight ? 'border-slate-100 bg-slate-50/80' : 'border-white/10 bg-[#18181f]'
        }`}>
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 shadow-sm ${
              activeCount > 0
                ? 'bg-gradient-to-br from-indigo-500 to-purple-600 text-white'
                : isLight ? 'bg-slate-200 text-slate-700' : 'bg-white/10 text-zinc-200'
            }`}>
              <Ghost className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-black tracking-tight">Ghost Mode</h2>
                <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                  activeCount > 0
                    ? 'bg-indigo-500/20 text-indigo-400 border border-indigo-500/30'
                    : isLight ? 'bg-slate-200 text-slate-600' : 'bg-white/10 text-zinc-400'
                }`}>
                  {activeCount > 0 ? `${activeCount}/4 Hidden` : 'All Visible'}
                </span>
              </div>
              <p className={`text-[11px] flex items-center gap-1 mt-0.5 truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                <RefreshCw className={`w-3 h-3 shrink-0 ${ghostLoading ? 'animate-spin' : ''}`} />
                <span>Synced across all logged-in devices</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`p-2 rounded-xl cursor-pointer transition-colors ${
              isLight ? 'hover:bg-slate-200 text-slate-500' : 'hover:bg-white/10 text-zinc-400'
            }`}
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4">
          {/* Quick Master Preset Bar */}
          <div className={`rounded-2xl border p-3 flex flex-wrap items-center justify-between gap-2 ${
            isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181820] border-white/10'
          }`}>
            <span className={`text-xs font-bold ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
              Quick Switch (Global)
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={ghostLoading || activeCount === 0}
                onClick={() => handleSetAll(false)}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-black cursor-pointer disabled:opacity-40 ${
                  isLight ? 'bg-white border border-slate-200 text-slate-700' : 'bg-white/10 text-zinc-200'
                }`}
              >
                Show All
              </button>
              <button
                type="button"
                disabled={ghostLoading || activeCount === GHOST_TOGGLES.length}
                onClick={() => handleSetAll(true)}
                className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-[11px] font-black cursor-pointer disabled:opacity-40 shadow-xs"
              >
                Hide All (Ghost)
              </button>
            </div>
          </div>

          {/* 4 Separate Visibility Controls */}
          <div className="space-y-2.5">
            {GHOST_TOGGLES.map(({ key, title, desc, reciprocity, Icon }) => {
              const checked = Boolean(ghostSettings?.[key])
              return (
                <div
                  key={key}
                  className={`rounded-2xl border p-3.5 flex items-start justify-between gap-3 transition-colors ${
                    checked
                      ? isLight ? 'bg-indigo-50/70 border-indigo-200' : 'bg-indigo-500/10 border-indigo-500/30'
                      : isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181820] border-white/10'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                      checked
                        ? 'bg-indigo-500/20 text-indigo-400'
                        : isLight ? 'bg-white text-slate-600 border border-slate-200' : 'bg-white/5 text-zinc-400'
                    }`}>
                      {checked ? <EyeOff className="w-4 h-4" /> : <Icon className="w-4 h-4" />}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <p className="text-xs font-black leading-tight">{title}</p>
                      <p className={`text-[11px] leading-snug ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                        {desc}
                      </p>
                      <p className={`text-[10px] font-medium ${checked ? 'text-indigo-400' : isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                        {reciprocity}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={checked}
                    aria-label={title}
                    disabled={ghostLoading}
                    onClick={() => handleToggle(key)}
                    className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 mt-0.5 ${
                      checked ? 'bg-indigo-500' : isLight ? 'bg-slate-300' : 'bg-zinc-700'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                        checked ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              )
            })}
          </div>

          {/* Mandatory Limits Disclosure */}
          <div className={`rounded-2xl border p-3.5 space-y-2 ${
            isLight ? 'bg-amber-50/80 border-amber-200 text-amber-950' : 'bg-amber-500/10 border-amber-500/25 text-amber-100'
          }`}>
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-xs font-black">What Ghost Mode Cannot Prevent</p>
                <p className={`text-[11px] leading-relaxed ${isLight ? 'text-amber-900/90' : 'text-zinc-300'}`}>
                  Ghost Mode controls presence, last seen, read receipts, and typing signals inside JDLX Chat.
                  It cannot block recipients from taking screenshots, seeing OS notification previews on their
                  lock screen, or network/server connection metadata.
                </p>
              </div>
            </div>
            {!isCapacitorNative() && onOpenAppOnlyNotice && (
              <button
                type="button"
                onClick={() => onOpenAppOnlyNotice('Hardware Screen Shield', 'Use the JDLX Chat Android app for OS-level FLAG_SECURE screenshot blocking and private lock-screen notification handling.')}
                className="inline-flex items-center gap-1.5 text-[11px] font-black text-amber-500 hover:underline cursor-pointer pl-6"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>Need OS-level Screenshot Protection? Use Android App</span>
              </button>
            )}
            {isCapacitorNative() && (
              <div className="flex items-center gap-1.5 pl-6 text-[10px] font-bold text-emerald-400">
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Android hardware FLAG_SECURE shield &amp; lock-screen controls available</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
