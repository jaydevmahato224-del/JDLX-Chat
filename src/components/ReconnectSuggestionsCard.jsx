import { BellOff, Clock, MessageCircle, Sparkles, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { useChatStore } from '../store/useChatStore'

/**
 * Gentle Reconnect suggestion strip displayed in the chat sidebar when the
 * user has opted in and a friend chat has been quiet for >= configured days.
 */
export default function ReconnectSuggestionsCard({
  suggestions = [],
  onOpenChat,
  onOpenSettings,
  isLight = false,
}) {
  const snoozeReconnectRoom = useChatStore((s) => s.snoozeReconnectRoom)
  const dismissReconnectRoom = useChatStore((s) => s.dismissReconnectRoom)
  const muteReconnectRoom = useChatStore((s) => s.muteReconnectRoom)
  const trackInnovationEvent = useChatStore((s) => s.trackInnovationEvent)

  if (!Array.isArray(suggestions) || suggestions.length === 0) return null
  const top = suggestions[0]

  const handleMessage = () => {
    trackInnovationEvent('reconnect_mvp', 'reconnected')
    onOpenChat?.(top)
  }

  const handleSnooze = async (days) => {
    const ok = await snoozeReconnectRoom(top.room_id, days)
    if (ok) toast.success(`Snoozed for ${days === 7 ? '1 week' : '1 day'}`)
  }

  const handleDismiss = async () => {
    await dismissReconnectRoom(top.room_id)
  }

  const handleMute = async () => {
    const ok = await muteReconnectRoom(top.room_id, true)
    if (ok) toast.success(`Reconnect reminders muted for ${top.friend_name}`)
  }

  return (
    <div
      className={`mx-3 my-2 rounded-2xl border p-3 space-y-2.5 ${
        isLight
          ? 'bg-amber-50/75 border-amber-200 text-slate-900'
          : 'bg-amber-500/[0.07] border-amber-500/20 text-white'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          <Sparkles className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-black truncate">{top.friend_name}</span>
              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                isLight ? 'bg-amber-200/70 text-amber-900' : 'bg-amber-500/20 text-amber-300'
              }`}>
                {top.days_inactive}d quiet
              </span>
            </div>
            <p className={`text-[11px] mt-0.5 leading-snug ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
              {top.gentle_copy}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          title="Dismiss reminder"
          aria-label="Dismiss reconnect suggestion"
          className={`p-1 rounded-lg shrink-0 cursor-pointer ${
            isLight ? 'text-slate-400 hover:text-slate-700' : 'text-zinc-500 hover:text-zinc-200'
          }`}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={handleMessage}
          className="px-3 py-1 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-[11px] font-black inline-flex items-center gap-1 cursor-pointer active:scale-95 transition-transform"
        >
          <MessageCircle className="w-3 h-3" />
          <span>Message</span>
        </button>
        <button
          type="button"
          onClick={() => handleSnooze(1)}
          className={`px-2.5 py-1 rounded-xl border text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer ${
            isLight ? 'bg-white border-slate-200 text-slate-700' : 'bg-white/[0.05] border-white/10 text-zinc-300'
          }`}
        >
          <Clock className="w-3 h-3" />
          <span>1d</span>
        </button>
        <button
          type="button"
          onClick={() => handleSnooze(7)}
          className={`px-2.5 py-1 rounded-xl border text-[10.5px] font-bold cursor-pointer ${
            isLight ? 'bg-white border-slate-200 text-slate-700' : 'bg-white/[0.05] border-white/10 text-zinc-300'
          }`}
        >
          1w
        </button>
        <button
          type="button"
          onClick={handleMute}
          title="Never remind for this friend"
          className={`px-2 py-1 rounded-xl border text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer ${
            isLight ? 'bg-white border-slate-200 text-slate-500' : 'bg-white/[0.05] border-white/10 text-zinc-400'
          }`}
        >
          <BellOff className="w-3 h-3" />
        </button>
        {onOpenSettings && (
          <button
            type="button"
            onClick={onOpenSettings}
            className="ml-auto text-[10px] font-bold text-amber-500 hover:underline cursor-pointer"
          >
            Settings
          </button>
        )}
      </div>
    </div>
  )
}
