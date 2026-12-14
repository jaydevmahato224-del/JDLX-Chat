import { useState } from 'react'
import { BellOff, ChevronLeft, ChevronRight, Clock, MessageCircle, Settings2, Sparkles, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { useChatStore } from '../store/useChatStore'
import AvatarImage from './AvatarImage'

export default function ReconnectSuggestionsCard({ suggestions = [], onOpenChat, onOpenSettings, isLight = false }) {
  const snooze = useChatStore((s) => s.snoozeReconnectRoom)
  const dismiss = useChatStore((s) => s.dismissReconnectRoom)
  const mute = useChatStore((s) => s.muteReconnectRoom)
  const [selectedRoom, setSelectedRoom] = useState(null)
  const [busy, setBusy] = useState(false)
  if (!suggestions.length) return null

  const index = Math.max(0, suggestions.findIndex((s) => s.room_id === selectedRoom))
  const item = suggestions[index]
  const move = (step) => setSelectedRoom(suggestions[(index + step + suggestions.length) % suggestions.length].room_id)
  const act = async (action, confirmation) => {
    if (busy) return
    setBusy(true)
    try {
      if (await action(item.room_id)) {
        if (confirmation) toast.success(confirmation)
        if (suggestions.length > 1) move(1)
      } else {
        toast.error('Could not update this reminder. Try again.')
      }
    } finally {
      setBusy(false)
    }
  }

  const secondary = isLight ? 'text-slate-600' : 'text-zinc-300'
  const accent = isLight ? 'text-amber-800' : 'text-amber-300'
  const icon = 'grid size-8 shrink-0 place-items-center rounded-full hover:bg-amber-500/15 cursor-pointer'
  const later = 'inline-flex min-h-9 items-center justify-center gap-1 px-2 rounded-xl hover:bg-amber-500/15 cursor-pointer'
  return (
    <section aria-label="JDLX Reconnect" className={`mx-3 my-2 rounded-2xl border px-3 pb-2.5 pt-1.5 jdlx-privacy-sensitive ${
      isLight ? 'bg-amber-50/80 border-amber-200 text-slate-900' : 'bg-amber-400/[0.06] border-amber-400/20 text-white'
    }`}>
      <div className={`flex items-center gap-1 ${secondary}`}>
        <h3 className={`flex min-w-0 flex-1 items-center gap-1.5 text-[11px] font-bold ${accent}`}>
          <Sparkles className="size-3.5 shrink-0" /><span className="truncate">JDLX Reconnect</span>
        </h3>
        {suggestions.length > 1 && (
          <div className="flex items-center text-[11px] font-semibold tabular-nums">
            <button type="button" className={icon} disabled={busy} aria-label="Previous friend" onClick={() => move(-1)}>
              <ChevronLeft className="size-4" />
            </button>
            <span>{index + 1}/{suggestions.length}</span>
            <button type="button" className={icon} disabled={busy} aria-label="Next friend" onClick={() => move(1)}>
              <ChevronRight className="size-4" />
            </button>
          </div>
        )}
        <button type="button" className={icon} onClick={onOpenSettings} aria-label="Reconnect settings" title="Reconnect settings">
          <Settings2 className="size-4" />
        </button>
        <button type="button" className={icon} disabled={busy} aria-label="Dismiss reconnect suggestion"
          title="Dismiss until you chat again" onClick={() => act(dismiss, 'Dismissed until you chat again')}>
          <X className="size-4" />
        </button>
      </div>
      <div aria-live="polite" aria-atomic="true" className="my-2 flex items-start gap-2.5">
        <div className={`grid size-10 shrink-0 place-items-center rounded-full bg-amber-400/20 font-bold ${accent}`}>
          <AvatarImage src={item.friend_avatar} className="size-10 rounded-full object-cover"
            fallback={<span aria-hidden="true">{Array.from(item.friend_name || '?')[0].toUpperCase()}</span>} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <h4 className="min-w-0 truncate text-sm font-bold" dir="auto">{item.friend_name}</h4>
            <span className={`shrink-0 text-[11px] ${secondary}`}>{item.days_inactive} days ago</span>
          </div>
          <p className={`mt-0.5 text-xs leading-relaxed ${secondary}`}>{item.gentle_copy}</p>
        </div>
      </div>
      <fieldset disabled={busy} className={`flex min-w-0 items-center justify-between gap-1 text-[11px] font-semibold disabled:opacity-60 ${secondary}`}>
        <button type="button" onClick={() => onOpenChat(item)}
          className="flex min-h-9 items-center justify-center gap-1.5 rounded-xl bg-[#facc15] px-3 text-xs font-bold text-zinc-950 hover:bg-yellow-300 cursor-pointer">
          <MessageCircle className="size-3.5" /> Message
        </button>
        <button type="button" className={later} aria-label="Snooze for 1 day" title="Snooze for 1 day"
          onClick={() => act((id) => snooze(id, 1), 'Snoozed for 1 day')}>
          <Clock className="size-3.5" /> 1 day
        </button>
        <button type="button" className={later} aria-label="Snooze for 1 week" title="Snooze for 1 week"
          onClick={() => act((id) => snooze(id, 7), 'Snoozed for 1 week')}>
          1 week
        </button>
        <button type="button" className={icon} aria-label="Mute Reconnect for this friend" title="Mute Reconnect for this friend"
          onClick={() => act((id) => mute(id, true), 'Muted. You can unmute in Reconnect settings.')}>
          <BellOff className="size-4" />
        </button>
      </fieldset>
    </section>
  )
}

export function ReconnectStarter({ starters, onChoose, isLight }) {
  const [index, setIndex] = useState(0)
  if (index < 0 || !starters?.length) return null
  const text = starters[index % starters.length]
  return (
    <div className={`mx-auto mb-2 flex max-w-4xl items-center gap-1 rounded-2xl border px-2 py-1 ${
      isLight ? 'bg-amber-50 border-amber-200 text-amber-950' : 'bg-amber-400/[0.07] border-amber-400/20 text-amber-100'
    }`}>
      <button type="button" onClick={() => onChoose(text)} className="min-w-0 flex-1 p-1 text-left cursor-pointer">
        <span className="flex items-center gap-1 text-[11px] font-semibold">
          <Sparkles className="size-3.5" /> Tap to edit before sending
        </span>
        <span aria-live="polite" className={`mt-0.5 block text-[13px] ${isLight ? 'text-slate-900' : 'text-white'}`}>{text}</span>
      </button>
      {starters.length > 1 && (
        <button type="button" aria-label="Next message idea" title="Next message idea" onClick={() => setIndex((i) => i + 1)}
          className="flex min-h-10 items-center gap-0.5 rounded-xl px-1.5 text-[11px] tabular-nums hover:bg-amber-500/15 cursor-pointer">
          {index % starters.length + 1}/{starters.length}<ChevronRight className="size-4" />
        </button>
      )}
      <button type="button" aria-label="Hide message ideas" onClick={() => setIndex(-1)}
        className="grid size-9 place-items-center rounded-full hover:bg-amber-500/15 cursor-pointer">
        <X className="size-4" />
      </button>
    </div>
  )
}
