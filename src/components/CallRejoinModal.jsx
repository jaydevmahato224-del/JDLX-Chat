import { useState } from 'react'
import { Phone, PhoneOff, Video, Loader2, Lock } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useChatStore } from '../store/useChatStore'
import { sameId } from '../utils/ids'
import AvatarImage from './AvatarImage'
import toast from 'react-hot-toast'

// Shown after the app/PWA was closed or reloaded while a call was still live
// on the server. Lets the user rejoin (rebuild media + renegotiate) or end the
// call so the other side does not stay on "Connecting…".
export default function CallRejoinModal() {
  const {
    callRejoinOffer,
    activeCall,
    conversations,
    activeConversation,
    resolvedChatTheme,
    rejoinCall,
    dismissCallRejoin,
  } = useChatStore(useShallow((state) => state))

  const [pendingAction, setPendingAction] = useState(null) // null | 'rejoin' | 'end'

  if (!callRejoinOffer || activeCall) return null

  const isRejoining = pendingAction === 'rejoin'
  const isEnding = pendingAction === 'end'
  const isBusy = pendingAction !== null

  const offer = callRejoinOffer
  const matchingConv = sameId(activeConversation?.id, offer.roomId)
    ? activeConversation
    : (conversations || []).find((c) => sameId(c.id, offer.roomId))
  const displayName =
    offer.peerName ||
    matchingConv?.contact_name ||
    matchingConv?.other_user?.name ||
    matchingConv?.other_user?.username ||
    'Ongoing call'
  const rawAvatar =
    offer.peerAvatar ||
    matchingConv?.contact_avatar ||
    matchingConv?.other_user?.profile_image ||
    ''
  const isVideo = offer.callType === 'video'
  const isLight = resolvedChatTheme === 'light'
  const amberText = isLight ? 'text-[#b45309]' : 'text-[#facc15]'
  const initial = displayName.trim() ? displayName.trim().charAt(0).toUpperCase() : ''

  const handleRejoin = async () => {
    if (isBusy) return
    setPendingAction('rejoin')
    try {
      const res = await rejoinCall()
      if (res && !res.success) {
        toast.error(res.error || 'Could not rejoin the call')
      }
    } catch (e) {
      toast.error(e?.message || 'Could not rejoin the call')
    } finally {
      setPendingAction(null)
    }
  }

  const handleEnd = async () => {
    if (isBusy) return
    setPendingAction('end')
    try {
      await dismissCallRejoin({ endCall: true })
    } finally {
      setPendingAction(null)
    }
  }

  return (
    <div
      className={`fixed inset-0 z-[110] flex items-center justify-center ${isLight ? 'bg-[#101828]/40' : 'bg-black/80'} backdrop-blur-sm p-3 sm:p-4 pt-[max(1rem,env(safe-area-inset-top,0px))] pb-[max(1.25rem,env(safe-area-inset-bottom,0px))]`}
      role="dialog"
      aria-modal="true"
      aria-label="Ongoing call"
    >
      <div
        className={`relative w-full max-w-md max-h-[94dvh] rounded-3xl sm:rounded-[32px] border shadow-2xl overflow-hidden flex flex-col ${isLight ? 'border-slate-200 bg-white shadow-slate-900/20' : 'border-white/10 bg-[#090a0c]'}`}
      >
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 top-0 h-56 ${isLight ? 'bg-[radial-gradient(ellipse_at_top,_rgba(217,119,6,0.12),_transparent_65%)]' : 'bg-[radial-gradient(ellipse_at_top,_rgba(250,204,21,0.10),_transparent_65%)]'}`}
        />
        <div className="relative z-10 flex items-center justify-center px-5 sm:px-6 pt-4 sm:pt-5 shrink-0">
          <div className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[10px] font-bold uppercase tracking-widest ${isLight ? 'border-amber-600/30 bg-amber-500/10 text-[#b45309]' : 'border-amber-400/25 bg-amber-400/10 text-[#facc15]'}`}>
            <Lock className="h-3 w-3" />
            <span>End-to-End Encrypted</span>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          <div className="flex min-h-full flex-col items-center justify-center py-6 sm:py-8 px-4 sm:px-6">
            <div className="relative flex items-center justify-center">
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute h-36 w-36 sm:h-40 sm:w-40 rounded-full blur-2xl ${
                  isLight ? 'bg-amber-300/25' : 'bg-amber-400/[0.12]'
                }`}
              />
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute h-32 w-32 sm:h-36 sm:w-36 rounded-full border ${
                  isLight ? 'border-amber-500/20 bg-amber-500/[0.03]' : 'border-amber-400/20 bg-amber-400/[0.03]'
                }`}
              />
              <div className={`relative z-10 flex h-28 w-28 sm:h-32 sm:w-32 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-[#facc15]/45 ${isLight ? 'bg-white shadow-[0_0_36px_rgba(217,119,6,0.15)]' : 'bg-[#121419] shadow-[0_0_36px_rgba(250,204,21,0.18)]'}`}>
                <AvatarImage
                  src={rawAvatar}
                  loading="eager"
                  className="h-full w-full object-cover"
                  fallback={initial ? (
                    <span className={`text-4xl font-black ${amberText}`}>{initial}</span>
                  ) : (
                    <Phone className={`h-10 w-10 ${amberText}`} />
                  )}
                />
              </div>
            </div>

            <div className="mt-6 sm:mt-7 text-center">
              <p className={`text-[22px] sm:text-2xl font-extrabold tracking-tight truncate max-w-full px-2 ${isLight ? 'text-slate-900' : 'text-white'}`}>{displayName}</p>
              <div className="mt-2.5 flex justify-center">
                <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${isLight ? 'border-slate-200 bg-slate-50 text-slate-600' : 'border-white/10 bg-white/5 text-zinc-300'}`}>
                  {isVideo ? <Video className={`h-3.5 w-3.5 ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`} /> : <Phone className={`h-3.5 w-3.5 ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`} />}
                  {isVideo ? 'Ongoing video call' : 'Ongoing voice call'}
                </span>
              </div>
              <p className={`mt-2.5 text-sm font-semibold ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                {isEnding ? 'Ending call…' : isRejoining ? 'Rejoining…' : 'This call is still active. Rejoin to continue.'}
              </p>
            </div>

            <div className="mt-6 sm:mt-7 flex w-full justify-center gap-6 sm:gap-7">
              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleEnd}
                  disabled={isBusy}
                  className="h-14 w-14 shrink-0 rounded-full border border-rose-500/50 bg-rose-600 flex items-center justify-center text-white shadow-[0_0_22px_rgba(239,68,68,0.35)] transition-all hover:bg-rose-500 active:scale-95 cursor-pointer disabled:cursor-not-allowed disabled:opacity-70"
                  aria-label={isEnding ? 'Ending call' : 'End call'}
                >
                  {isEnding ? <Loader2 className="h-6 w-6 animate-spin" /> : <PhoneOff className="h-6 w-6" />}
                </button>
                <span className="text-[11px] font-medium text-rose-400">
                  {isEnding ? 'Ending…' : 'End call'}
                </span>
              </div>
              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleRejoin}
                  disabled={isBusy}
                  className="h-14 w-14 shrink-0 rounded-full border border-emerald-500/50 bg-emerald-600 flex items-center justify-center text-white shadow-[0_0_24px_rgba(16,185,129,0.35)] transition-all hover:bg-emerald-500 hover:scale-105 active:scale-95 cursor-pointer disabled:cursor-not-allowed disabled:opacity-70"
                  aria-label={isRejoining ? 'Rejoining call' : 'Rejoin call'}
                >
                  {isRejoining ? <Loader2 className="h-6 w-6 animate-spin" /> : (isVideo ? <Video className="h-6 w-6" /> : <Phone className="h-6 w-6" />)}
                </button>
                <span className="text-[11px] font-medium text-emerald-400">
                  {isRejoining ? 'Joining…' : 'Rejoin'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
