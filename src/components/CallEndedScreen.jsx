import { useEffect } from 'react'
import { Phone, Video, X, PhoneOff } from 'lucide-react'
import { useChatStore } from '../store/useChatStore'
import { backdropMotionClass, modalMotionClass, useAnimatedPresence } from '../hooks/useAnimatedPresence'
import AvatarImage from './AvatarImage'

// Copy for the moment right after a call drops. 'completed' wins whenever the
// call had actually connected, whatever the caller/callee intent was.
const OUTCOME_COPY = {
  completed: 'Call ended',
  no_answer: 'No answer',
  missed: 'Missed call',
  declined: 'Call declined',
  cancelled: 'Call cancelled',
  failed: 'Call failed'
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  const mins = Math.floor(total / 60)
  const rest = total % 60
  return `${mins}:${String(rest).padStart(2, '0')}`
}

/**
 * Post-call summary: who it was, whether it connected, and how long it lasted,
 * with a one-tap redial. Rendered by the conversation page next to CallScreen,
 * so it appears for calls that were answered elsewhere in the app too.
 */
export default function CallEndedScreen({ getCallNickname }) {
  const callEndedInfo = useChatStore((s) => s.callEndedInfo)
  const dismissCallEnded = useChatStore((s) => s.dismissCallEnded)
  const initiateCall = useChatStore((s) => s.initiateCall)
  const activeCall = useChatStore((s) => s.activeCall)
  const isLight = useChatStore((s) => s.resolvedChatTheme === 'light')

  // Auto-dismiss so the summary never blocks the conversation behind it. A new
  // incoming call cancels it immediately (the modal takes over the screen).
  useEffect(() => {
    if (!callEndedInfo) return undefined
    if (activeCall) {
      dismissCallEnded()
      return undefined
    }
    const timer = setTimeout(() => dismissCallEnded(), 7000)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callEndedInfo, activeCall])

  const presence = useAnimatedPresence(callEndedInfo, 250)

  if (!presence.mounted) return null

  const info = callEndedInfo || presence.data
  if (!info) return null
  const completed = info.outcome === 'completed'
  const isVideo = info.callType === 'video'
  const name = getCallNickname(info.roomId, info.peerId) || info.peerName
  const initial = (name || '?').trim().charAt(0).toUpperCase()
  const redial = () => {
    dismissCallEnded()
    initiateCall(info.roomId, info.callType).then((res) => {
      if (res && res.success === false) console.warn('redial failed:', res.error)
    }).catch(() => {})
  }

  return (
    <div className={`fixed inset-0 z-[95] flex items-center justify-center ${isLight ? 'bg-[#f6f7f9]' : 'bg-[#0b0b0d]'} px-6 pt-[max(1rem,env(safe-area-inset-top,0px))] pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] ${backdropMotionClass(presence.isClosing)}`}>
      <div className={`w-full max-w-sm text-center ${modalMotionClass(presence.isClosing)}`}>
        <div className={`mx-auto mb-5 flex h-24 w-24 items-center justify-center overflow-hidden rounded-full ring-2 ${isLight ? 'bg-white ring-slate-200 shadow-sm' : 'bg-[#1b1b20] ring-[#2a2a31]'}`}>
          <AvatarImage
            src={info.peerAvatar}
            loading="eager"
            className="h-full w-full object-cover"
            fallback={<span className={`text-3xl font-black ${isLight ? 'text-slate-500' : 'text-zinc-300'}`}>{initial}</span>}
          />
        </div>

        <div className={`mb-1 text-xl font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>{name}</div>
        <div className={`text-sm font-semibold ${completed ? (isLight ? 'text-emerald-600' : 'text-emerald-400') : (isLight ? 'text-amber-600' : 'text-amber-400')}`}>
          {OUTCOME_COPY[info.outcome] || 'Call ended'}
          {completed ? ` · ${formatDuration(info.durationSeconds)}` : ''}
        </div>
        <div className={`mt-1 flex items-center justify-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide ${isLight ? 'text-slate-500' : 'text-zinc-500'}`}>
          {isVideo ? <Video className="h-3 w-3" /> : <Phone className="h-3 w-3" />}
          {isVideo ? 'Video call' : 'Voice call'}
          <span className={isLight ? 'text-slate-300' : 'text-zinc-600'}>·</span>
          {info.direction === 'outgoing' ? 'Outgoing' : 'Incoming'}
        </div>

        <div className="mt-8 flex items-center justify-center gap-6">
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={redial}
              className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg shadow-emerald-500/25 transition active:scale-95"
              aria-label="Call again"
              title="Call again"
            >
              {isVideo ? <Video className="h-5 w-5" /> : <Phone className="h-5 w-5" />}
            </button>
            <span className={`text-[11px] font-semibold ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>Call again</span>
          </div>

          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={dismissCallEnded}
              className={`flex h-14 w-14 items-center justify-center rounded-full ring-1 transition active:scale-95 ${isLight ? 'bg-white text-slate-600 ring-slate-200 shadow-sm hover:bg-slate-50' : 'bg-[#1e1e24] text-zinc-300 ring-[#2c2c34]'}`}
              aria-label="Close call summary"
              title="Close"
            >
              <X className="h-5 w-5" />
            </button>
            <span className={`text-[11px] font-semibold ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>Done</span>
          </div>
        </div>

        {!completed && (
          <div className={`mt-6 flex items-center justify-center gap-1.5 text-[11px] ${isLight ? 'text-slate-400' : 'text-zinc-600'}`}>
            <PhoneOff className="h-3 w-3" />
            {info.direction === 'outgoing' ? 'The other side did not pick up.' : 'You missed this call.'}
          </div>
        )}
      </div>
    </div>
  )
}
