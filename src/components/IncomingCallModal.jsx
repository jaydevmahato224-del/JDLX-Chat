import { useEffect, useRef, useState } from 'react'
import { Phone, PhoneOff, Mic, MicOff, X, Loader2, Video, Lock } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useChatStore, CALL_RING_TIMEOUT_MS } from '../store/useChatStore'
import { sameId } from '../utils/ids'
import AvatarImage from './AvatarImage'
import toast from 'react-hot-toast'
import { startIncomingRingtone, stopIncomingRingtone, unlockSounds } from '../utils/sounds'
import { subscribeNativeAudioRoutes } from '../utils/callAudio'
import { backdropMotionClass, modalMotionClass, useAnimatedPresence } from '../hooks/useAnimatedPresence'
import SpeakerSwitch from './SpeakerSwitch'
import { isFullScreenCallUiEnabled, subscribeFullScreenCallUi } from '../utils/callUiPreference'

export default function IncomingCallModal({ nickname }) {
  const {
    activeCall,
    activeConversation,
    chatUser,
    callIsMuted,
    callSpeakerMode,
    callHeadsetInfo,
    toggleMute,
    setSpeakerMode,
    syncNativeAudioRoutes,
    applyNativeAudioRoutesPayload,
    answerCall,
    endCall,
    resolvedChatTheme
  } = useChatStore(useShallow((state) => state))

  // Answering takes a mic permission prompt plus an SDP round-trip. On a slow
  // link that is several seconds of nothing, so people tap again — each tap
  // fired another answer request (the later ones get 404 "No ringing call")
  // and the call appeared not to connect. The ref blocks the extra taps
  // immediately; the state only drives the disabled/spinner UI.
  const answeringRef = useRef(false)
  const [answering, setAnswering] = useState(false)
  const [fullScreenUi, setFullScreenUi] = useState(() => isFullScreenCallUiEnabled())

  useEffect(() => subscribeFullScreenCallUi(setFullScreenUi), [])

  const handleAnswer = async () => {
    if (answeringRef.current) return
    answeringRef.current = true
    stopIncomingRingtone()
    setAnswering(true)
    // Answering silences the ringtone immediately. If it fails while the call
    // is still ringing (mic denied, expired offer), resume it — the modal
    // staying open but silent reads as a missed call.
    const resumeRingingIfStillIncoming = () => {
      const state = useChatStore.getState()
      const call = state.activeCall
      if (call && call.state === 'ringing' && String(call.callerId) !== String(state.chatUser?.id)) {
        startIncomingRingtone()
      }
    }
    try {
      const res = await answerCall()
      if (res && !res.success) {
        toast.error(res.error || 'Call failed')
        resumeRingingIfStillIncoming()
      }
    } catch (e) {
      toast.error(e?.message || 'Call failed')
      resumeRingingIfStillIncoming()
    } finally {
      answeringRef.current = false
      setAnswering(false)
    }
  }

  // Stop ringing on the same clock the caller uses (CALL_RING_TIMEOUT_MS), so
  // the two sides never disagree about whether the call is still live. The
  // guard lives INSIDE the effect so the hook order stays stable across renders
  // (early returns must come after all hooks — rules of hooks).
  useEffect(() => {
    const isIncoming = Boolean(
      activeCall && activeCall.state === 'ringing' && !sameId(activeCall.callerId, chatUser?.id)
    )
    if (!isIncoming) return undefined
    const t = setTimeout(() => {
      toast('Call timed out')
      endCall()
    }, CALL_RING_TIMEOUT_MS)
    return () => clearTimeout(t)
  }, [activeCall?.id, activeCall?.callId, activeCall?.roomId, activeCall?.callerId, activeCall?.state, chatUser?.id, endCall])

  // Ring the phone while the prompt is up. Stops on answer/decline, when the
  // caller hangs up (activeCall cleared) or when this modal unmounts.
  useEffect(() => {
    const isIncoming = Boolean(
      activeCall && activeCall.state === 'ringing' && !sameId(activeCall.callerId, chatUser?.id)
    )
    if (!isIncoming) {
      stopIncomingRingtone()
      return undefined
    }
    unlockSounds()
    startIncomingRingtone()
    return () => stopIncomingRingtone()
  }, [activeCall?.state, activeCall?.callerId, activeCall?.roomId, chatUser?.id])

  const isIncomingVisible = Boolean(
    activeCall && activeCall.state === 'ringing' && !sameId(activeCall.callerId, chatUser?.id)
  )

  useEffect(() => {
    if (!isIncomingVisible) return undefined
    syncNativeAudioRoutes()
    return subscribeNativeAudioRoutes(applyNativeAudioRoutesPayload)
  }, [isIncomingVisible, syncNativeAudioRoutes, applyNativeAudioRoutesPayload])

  const matchingConv = sameId(activeConversation?.id, activeCall?.roomId) ? activeConversation : null
  const currentPeerAvatar =
    activeCall?.peerAvatar ||
    matchingConv?.contact_avatar ||
    matchingConv?.other_user?.profile_image ||
    null

  const presence = useAnimatedPresence(
    isIncomingVisible
      ? {
          peerName:
            nickname ||
            activeCall.peerName ||
            matchingConv?.contact_name ||
            matchingConv?.other_user?.name ||
            matchingConv?.other_user?.username ||
            'Incoming Call',
          peerAvatar: currentPeerAvatar,
          callType: activeCall.callType || 'voice'
        }
      : null,
    250
  )

  if (!presence.mounted) return null

  const displayName = presence.data?.peerName || 'Incoming Call'
  const rawAvatar = currentPeerAvatar || presence.data?.peerAvatar || ''
  const displayCallType = activeCall?.callType || presence.data?.callType || 'voice'
  const isVideo = displayCallType === 'video'
  const callerInitial = displayName.trim() ? displayName.trim().charAt(0).toUpperCase() : ''
  const isLight = resolvedChatTheme === 'light'
  const amberText = isLight ? 'text-[#b45309]' : 'text-[#facc15]'

  const avatarFallback = callerInitial ? (
    <span className={`text-4xl font-black ${amberText}`}>{callerInitial}</span>
  ) : (
    <Phone className={`h-10 w-10 ${amberText}`} />
  )

  const renderAvatar = (sizeClass) => (
    <div className={`relative z-10 flex ${sizeClass} shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-[#facc15]/45 ${isLight ? 'bg-white shadow-[0_0_36px_rgba(217,119,6,0.15)]' : 'bg-[#121419] shadow-[0_0_36px_rgba(250,204,21,0.18)]'}`}>
      <AvatarImage
        src={rawAvatar}
        loading="eager"
        className="h-full w-full object-cover"
        fallback={avatarFallback}
      />
    </div>
  )

  if (fullScreenUi) {
    const AcceptIcon = isVideo ? Video : Phone
    return (
      <div
        className={`fixed inset-0 z-[110] flex flex-col justify-between overflow-y-auto overscroll-contain ${isLight ? 'bg-[#f6f7f9] bg-[radial-gradient(ellipse_at_top,_rgba(217,119,6,0.10),_transparent_55%),radial-gradient(circle_at_center,_rgba(217,119,6,0.06),_transparent_62%),radial-gradient(ellipse_at_bottom,_rgba(5,150,105,0.08),_transparent_55%)]' : 'bg-[#090a0c] bg-[radial-gradient(ellipse_at_top,_rgba(250,204,21,0.12),_transparent_55%),radial-gradient(circle_at_center,_rgba(250,204,21,0.07),_transparent_62%),radial-gradient(ellipse_at_bottom,_rgba(16,185,129,0.12),_transparent_55%)]'} px-6 pt-[max(1.5rem,env(safe-area-inset-top,0px))] pb-[max(2.25rem,env(safe-area-inset-bottom,0px))] ${backdropMotionClass(presence.isClosing)}`}
        role="dialog"
        aria-modal="true"
        aria-label="Incoming call"
      >
        {/* Top bar: E2EE pill & call type */}
        <div className="flex flex-col items-center gap-2 pt-2 text-center shrink-0">
          <div className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[10.5px] font-bold uppercase tracking-widest shadow-sm backdrop-blur-sm ${isLight ? 'border-amber-600/30 bg-amber-500/10 text-[#b45309]' : 'border-amber-400/25 bg-amber-400/10 text-[#facc15]'}`}>
            <Lock className="h-3 w-3" />
            <span>JDLX Chat • End-to-End Encrypted</span>
          </div>
          <div className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[13px] font-semibold shadow-sm backdrop-blur-sm ${isLight ? 'border-slate-200 bg-white/70 text-slate-600' : 'border-white/10 bg-white/5 text-zinc-300'}`}>
            {isVideo ? <Video className={`h-4 w-4 ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`} /> : <Phone className={`h-4 w-4 ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`} />}
            <span>{isVideo ? 'Incoming Video Call' : 'Incoming Voice Call'}</span>
          </div>
        </div>

        {/* Center hero: pulsing halo + circular caller avatar + name */}
        <div className={`my-auto flex flex-col items-center justify-center py-8 text-center ${modalMotionClass(presence.isClosing)}`}>
          <div className="relative flex items-center justify-center">
            <span className="absolute h-48 w-48 sm:h-56 sm:w-56 rounded-full border border-emerald-500/25 bg-emerald-500/5 animate-ping" style={{ animationDuration: '2.2s' }} />
            <span className="absolute h-40 w-40 sm:h-44 sm:w-44 rounded-full border border-amber-400/30 bg-amber-400/5 animate-pulse" />
            <span className={`absolute h-36 w-36 sm:h-40 sm:w-40 rounded-full border ${isLight ? 'border-amber-600/20' : 'border-amber-400/15'}`} />
            {renderAvatar('h-36 w-36 sm:h-40 sm:w-40')}
          </div>

          <h2 className={`mt-8 max-w-full truncate px-2 text-[28px] sm:text-4xl font-extrabold tracking-tight ${isLight ? 'text-slate-900' : 'text-white'}`}>
            {displayName}
          </h2>
          <p className={`mt-2 text-[15px] font-semibold ${isLight ? 'text-emerald-600' : 'text-emerald-300'}`}>
            {answering ? (
              'Joining call…'
            ) : (
              <>
                Ringing
                <span className="animate-pulse" style={{ animationDelay: '0ms' }}>.</span>
                <span className="animate-pulse" style={{ animationDelay: '250ms' }}>.</span>
                <span className="animate-pulse" style={{ animationDelay: '500ms' }}>.</span>
              </>
            )}
          </p>
          {callIsMuted && (
            <span className={`mt-3 inline-flex items-center gap-1 rounded-full border border-rose-500/35 bg-rose-500/15 px-3 py-0.5 text-[11px] font-semibold ${isLight ? 'text-rose-600' : 'text-rose-300'}`}>
              <MicOff className="h-3 w-3" /> Mic muted
            </span>
          )}
        </div>

        {/* Bottom WhatsApp-style action dock */}
        <div className="mx-auto flex w-full max-w-sm flex-col items-center gap-6 shrink-0">
          <div className="flex w-full flex-wrap items-center justify-center gap-3">
            <SpeakerSwitch
              mode={callSpeakerMode}
              onChange={setSpeakerMode}
              headsetInfo={callHeadsetInfo}
              variant="card"
            />
            <button
              type="button"
              onClick={toggleMute}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-4 text-xs font-semibold transition-all cursor-pointer active:scale-95 ${
                callIsMuted
                  ? `border-rose-500/40 bg-rose-500/20 ${isLight ? 'text-rose-600' : 'text-rose-300'}`
                  : isLight
                    ? 'border-slate-200 bg-white text-slate-700 shadow-sm hover:bg-slate-100'
                    : 'border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
              }`}
              aria-label={callIsMuted ? 'Unmute microphone' : 'Mute microphone'}
            >
              {callIsMuted ? <MicOff className="h-4 w-4 text-rose-400" /> : <Mic className={`h-4 w-4 ${amberText}`} />}
              <span>{callIsMuted ? 'Muted' : 'Mute'}</span>
            </button>
          </div>

          <div className="flex w-full items-center justify-around px-4">
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={endCall}
                disabled={answering}
                className="flex h-[72px] w-[72px] items-center justify-center rounded-full border border-rose-400/50 bg-rose-600 text-white shadow-[0_0_32px_rgba(239,68,68,0.45)] transition-all hover:bg-rose-500 active:scale-95 cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
                aria-label="Decline call"
              >
                <PhoneOff className="h-8 w-8" />
              </button>
              <span className="text-[13px] font-bold text-rose-500">Decline</span>
            </div>

            <div className="flex flex-col items-center gap-2">
              <div className="relative flex items-center justify-center">
                {!answering && (
                  <span className="absolute inset-0 rounded-full bg-emerald-500/35 animate-ping" style={{ animationDuration: '1.8s' }} />
                )}
                <button
                  type="button"
                  onClick={handleAnswer}
                  disabled={answering}
                  className="relative z-10 flex h-[72px] w-[72px] items-center justify-center rounded-full border border-emerald-400/60 bg-emerald-500 text-white shadow-[0_0_34px_rgba(16,185,129,0.5)] transition-all hover:bg-emerald-400 hover:scale-105 active:scale-95 cursor-pointer disabled:cursor-not-allowed disabled:opacity-70"
                  aria-label={answering ? 'Connecting call' : 'Accept call'}
                >
                  {answering ? <Loader2 className="h-8 w-8 animate-spin" /> : <AcceptIcon className="h-8 w-8" />}
                </button>
              </div>
              <span className="text-[13px] font-bold text-emerald-500">
                {answering ? 'Joining…' : 'Accept'}
              </span>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      className={`fixed inset-0 z-[110] flex items-center justify-center ${isLight ? 'bg-[#101828]/40' : 'bg-black/80'} backdrop-blur-sm p-3 sm:p-4 pt-[max(1rem,env(safe-area-inset-top,0px))] pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] ${backdropMotionClass(presence.isClosing)}`}
      role="dialog"
      aria-modal="true"
      aria-label="Incoming call"
    >
      <div
        className={`relative w-full max-w-md max-h-[94dvh] rounded-3xl sm:rounded-[32px] border shadow-2xl overflow-hidden flex flex-col ${isLight ? 'border-slate-200 bg-white shadow-slate-900/20' : 'border-white/10 bg-[#090a0c]'} ${modalMotionClass(presence.isClosing)}`}
      >
        {/* Soft ambient sheen behind the hero */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 top-0 h-56 ${isLight ? 'bg-[radial-gradient(ellipse_at_top,_rgba(217,119,6,0.12),_transparent_65%)]' : 'bg-[radial-gradient(ellipse_at_top,_rgba(250,204,21,0.10),_transparent_65%)]'}`}
        />
        {/* Top row: E2EE pill (centered) + close (decline) */}
        <div className="relative z-10 flex items-center justify-center px-5 sm:px-6 pt-4 sm:pt-5 shrink-0">
          <div className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[10px] font-bold uppercase tracking-widest ${isLight ? 'border-amber-600/30 bg-amber-500/10 text-[#b45309]' : 'border-amber-400/25 bg-amber-400/10 text-[#facc15]'}`}>
            <Lock className="h-3 w-3" />
            <span>End-to-End Encrypted</span>
          </div>
          <button
            type="button"
            onClick={endCall}
            disabled={answering}
            className={`absolute right-3.5 top-3.5 h-9 w-9 shrink-0 rounded-full border flex items-center justify-center active:scale-95 transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 ${isLight ? 'border-slate-200 bg-white/80 text-slate-700 hover:bg-slate-100' : 'border-white/10 bg-white/5 text-white hover:bg-white/10'}`}
            aria-label="Decline call"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          <div className="flex min-h-full flex-col items-center justify-center py-6 sm:py-8 px-4 sm:px-6">
          <div className="relative flex items-center justify-center">
            <span className="absolute h-36 w-36 sm:h-40 sm:w-40 rounded-full border border-emerald-500/25 bg-emerald-500/5 animate-ping" style={{ animationDuration: '2.2s' }} />
            <span className="absolute h-32 w-32 sm:h-36 sm:w-36 rounded-full border border-amber-400/25 bg-amber-400/5 animate-pulse" />
            {renderAvatar('h-28 w-28 sm:h-32 sm:w-32')}
          </div>

          <div className="mt-6 sm:mt-7 text-center">
            <p className={`text-[22px] sm:text-2xl font-extrabold tracking-tight truncate max-w-full px-2 ${isLight ? 'text-slate-900' : 'text-white'}`}>{displayName}</p>
            <div className="mt-2.5 flex justify-center">
              <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${isLight ? 'border-slate-200 bg-slate-50 text-slate-600' : 'border-white/10 bg-white/5 text-zinc-300'}`}>
                {isVideo ? <Video className={`h-3.5 w-3.5 ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`} /> : <Phone className={`h-3.5 w-3.5 ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`} />}
                {isVideo ? 'Incoming Video Call' : 'Incoming Voice Call'}
              </span>
            </div>
            <p className={`mt-2.5 text-sm font-semibold ${isLight ? 'text-emerald-600' : 'text-emerald-300'}`}>
              {answering ? (
                'Joining call…'
              ) : (
                <>
                  Ringing
                  <span className="animate-pulse" style={{ animationDelay: '0ms' }}>.</span>
                  <span className="animate-pulse" style={{ animationDelay: '250ms' }}>.</span>
                  <span className="animate-pulse" style={{ animationDelay: '500ms' }}>.</span>
                </>
              )}
            </p>
            {callIsMuted && (
              <span className={`mt-2 inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-semibold ${isLight ? 'text-rose-600' : 'text-rose-300'}`}>
                <MicOff className="h-3 w-3" /> Mic muted
              </span>
            )}
          </div>

          {/* Controls */}
          <div className="mt-6 sm:mt-7 flex w-full flex-col items-center gap-4 px-2">
            <SpeakerSwitch
              mode={callSpeakerMode}
              onChange={setSpeakerMode}
              headsetInfo={callHeadsetInfo}
              variant="card"
            />
            <div className="flex w-full justify-center gap-6 sm:gap-7">
              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={endCall}
                  disabled={answering}
                  className="h-14 w-14 shrink-0 rounded-full border border-rose-500/50 bg-rose-600 flex items-center justify-center text-white shadow-[0_0_22px_rgba(239,68,68,0.35)] transition-all hover:bg-rose-500 active:scale-95 cursor-pointer disabled:cursor-not-allowed disabled:opacity-70"
                  aria-label="Decline call"
                >
                  <PhoneOff className="h-6 w-6" />
                </button>
                <span className="text-[11px] font-medium text-rose-400">Decline</span>
              </div>
              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleMute}
                  className={`h-14 w-14 shrink-0 rounded-full border flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
                    callIsMuted
                      ? 'bg-rose-500/20 border-rose-500/40 text-rose-400'
                      : isLight
                        ? 'bg-white border-slate-200 text-slate-700 shadow-sm hover:bg-slate-100'
                        : 'bg-white/5 border-white/10 text-white hover:bg-white/10'
                  }`}
                  aria-label={callIsMuted ? 'Unmute microphone' : 'Mute microphone'}
                >
                  {callIsMuted ? (
                    <MicOff className="h-5 w-5 text-rose-400" />
                  ) : (
                    <Mic className={`h-5 w-5 ${amberText}`} />
                  )}
                </button>
                <span className={`text-[11px] font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  {callIsMuted ? 'Unmute' : 'Mute'}
                </span>
              </div>
              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleAnswer}
                  disabled={answering}
                  className="h-14 w-14 shrink-0 rounded-full border border-emerald-500/50 bg-emerald-600 flex items-center justify-center text-white shadow-[0_0_24px_rgba(16,185,129,0.35)] transition-all hover:bg-emerald-500 hover:scale-105 active:scale-95 cursor-pointer disabled:cursor-not-allowed disabled:opacity-70"
                  aria-label={answering ? 'Connecting call' : 'Accept call'}
                >
                  {answering ? <Loader2 className="h-6 w-6 animate-spin" /> : <Phone className="h-6 w-6" />}
                </button>
                <span className="text-[11px] font-medium text-emerald-400">
                  {answering ? 'Joining…' : 'Accept'}
                </span>
              </div>
            </div>
          </div>
          </div>
        </div>
      </div>
    </div>
  )
}
