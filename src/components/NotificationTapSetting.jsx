import { useCallback, useSyncExternalStore } from 'react'
import { Bell, House, MessagesSquare } from 'lucide-react'
import toast from 'react-hot-toast'
import { readNotificationTap, subscribeNotificationTap, writeNotificationTap } from '../utils/notificationNavigation'
import { useDefaultHome } from '../vibe/useDefaultHome'

export default function NotificationTapSetting({ userId, isLight }) {
  const { defaultHome } = useDefaultHome(userId)
  const subscribe = useCallback(notify => subscribeNotificationTap(userId, notify), [userId])
  const read = () => readNotificationTap(userId)
  const selected = useSyncExternalStore(subscribe, read, read)
  const home = defaultHome === 'vibe' ? 'Vibe' : 'the Chats list'

  return (
    <div role="group" aria-label="On notification tap" className={`space-y-2.5 rounded-2xl border p-3.5 ${
      isLight ? 'border-slate-200 bg-slate-50/90 text-slate-900' : 'border-white/[0.07] bg-[#17191f] text-white'
    }`}>
      <div className="flex items-center gap-2 text-xs font-bold">
        <Bell size={14} aria-hidden="true" />
        On notification tap
      </div>
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-black/[0.06] p-1">
        {[
          ['direct', 'Open chat', MessagesSquare],
          ['home', 'Default home', House],
        ].map(([value, label, Icon]) => (
          <button
            key={value}
            type="button"
            aria-pressed={selected === value}
            disabled={!userId}
            onClick={() => {
              if (!writeNotificationTap(userId, value)) toast.error('Could not save this setting on this device.')
            }}
            className={`flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-1 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
              selected === value ? 'bg-[#facc15] text-[#171204] shadow-sm' : isLight ? 'text-slate-600' : 'text-zinc-300'
            }`}
          >
            <Icon size={14} className="shrink-0" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
      <p className={`text-[11px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
        {selected === 'home'
          ? `Open ${home} without showing the conversation. Calls still work as usual.`
          : 'Go straight to the conversation. Locked chats still require unlocking.'}
      </p>
    </div>
  )
}
