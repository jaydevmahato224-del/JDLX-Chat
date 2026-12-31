import { useEffect, useRef, useState } from 'react'
import {
  Ear,
  Headphones,
  Loader2,
  Mic,
  MicOff,
  Phone,
  SwitchCamera,
  UserPlus,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useGroupCallStore } from '../store/useGroupCallStore'
import { useChatStore } from '../store/useChatStore'
import { resolveMediaUrl } from '../config'
import {
  CALL_SPEAKER_MODES,
  subscribeNativeAudioRoutes,
  subscribeNativeCallNotificationActions,
  updateNativeCallNotification,
} from '../utils/callAudio'
import { canInviteToGroupCall } from '../utils/groupCallHelpers'
import { sameId } from '../utils/ids'
import AvatarImage from './AvatarImage'
import GroupCallPicker from './GroupCallPicker'

function initials(name) {
  return String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase() || '?'
}

function formatElapsed(totalSeconds) {
  const seconds = Math.max(0, Math.floor(Number(totalSeconds) || 0))
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

function ParticipantTile({ participant, stream, isSelf = false, besidePreview = false }) {
  const videoRef = useRef(null)

  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    if (!stream) {
      if (el.srcObject) el.srcObject = null
      return
    }
    if (el.srcObject !== stream) el.srcObject = stream
    const started = el.play?.()
    if (started && typeof started.catch === 'function') started.catch(() => {})
  }, [stream])

  const hasLiveVideo = Boolean(
    stream?.getVideoTracks?.().some((track) => track.readyState === 'live'),
  ) && participant.videoOn !== false
  const isRinging = participant.state === 'invited'

  return (
    <div className="relative h-full w-full overflow-hidden rounded-xl border border-white/10 bg-[#0f1114]">
      {/* Always mounted so remote audio keeps playing even when the tile
          shows the avatar fallback (audio-only moments). */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={isSelf}
        className={`absolute inset-0 h-full w-full object-cover ${hasLiveVideo ? '' : 'opacity-0'}`}
      />
      {!hasLiveVideo && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 p-3">
          <AvatarImage
            src={participant.avatar}
            alt={participant.name}
            className="h-20 w-20 rounded-full object-cover"
            fallback={(
              <span className="flex h-20 w-20 items-center justify-center rounded-full bg-white/8 text-2xl font-black text-amber-400">
                {initials(participant.name)}
              </span>
            )}
          />
          {isRinging && (
            <span className="animate-pulse text-[11px] font-bold uppercase tracking-wider text-amber-400">
              Calling…
            </span>
          )}
        </div>
      )}
      <div className={`absolute bottom-2 left-2 flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 backdrop-blur-sm ${besidePreview ? 'max-w-[calc(100%-7.5rem)]' : 'max-w-[85%]'}`}>
        <span className="truncate text-[11px] font-bold text-white">
          {isSelf ? 'You' : participant.name}
        </span>
        {participant.audioOn === false && (
          <MicOff className="h-3 w-3 shrink-0 text-rose-400" />
        )}
      </div>
    </div>
  )
}

function ControlButton({ label, onClick, className = '', children, disabled = false }) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        className={`flex h-12 w-12 items-center justify-center rounded-full shadow-lg transition-all active:scale-95 disabled:opacity-40 ${className}`}
      >
        {children}
      </button>
      <span className="text-[10px] font-bold leading-tight text-slate-300">{label}</span>
    </div>
  )
}

export default function GroupCallScreen({ members = [], onRefreshMembers }) {
  const {
    incoming,
    session,
    participants,
    remoteStreams,
    localStream,
    isMuted,
    isVideoOn,
    cameraBusy,
    starting,
    acceptGroupInvite,
    declineGroupInvite,
    leaveGroupCall,
    toggleMute,
    toggleVideo,
    switchCamera,
    inviteMore,
  } = useGroupCallStore()
  const selfId = useChatStore((s) => s.chatUser?.id)
  const callSpeakerMode = useChatStore((s) => s.callSpeakerMode)
  const toggleSpeaker = useChatStore((s) => s.toggleSpeaker)
  const [addOpen, setAddOpen] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (!session) setAddOpen(false)
  }, [session])

  useEffect(() => {
    if (!session) return undefined
    const startedAt = session.startedAt || Date.now()
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)))
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [session])

  const hasGroupSession = Boolean(session)
  const groupSessionName = session?.groupName || 'Group call'
  const groupSessionIsVideo = session?.callType === 'video' || Boolean(isVideoOn)
  const groupSessionStartedAt = session?.startedAt || 0
  const groupSessionRoomId = session?.roomId || null
  const groupConvAvatar = useChatStore((s) => {
    if (!groupSessionRoomId) return ''
    const conv = (s.conversations || []).find((c) => sameId(c.id, groupSessionRoomId))
    return conv?.contact_avatar || conv?.avatar || ''
  })

  useEffect(() => {
    if (!hasGroupSession) return
    updateNativeCallNotification({
      peerName: groupSessionName,
      peerAvatar: groupConvAvatar ? resolveMediaUrl(groupConvAvatar) : '',
      isVideo: groupSessionIsVideo,
      isGroup: true,
      muted: Boolean(isMuted),
      callState: 'active',
      connectedAt: groupSessionStartedAt,
    })
  }, [hasGroupSession, groupSessionName, groupConvAvatar, groupSessionIsVideo, groupSessionStartedAt, isMuted])

  useEffect(() => {
    if (!hasGroupSession) return undefined
    const unsubActions = subscribeNativeCallNotificationActions((action) => {
      if (!useGroupCallStore.getState().session) return
      if (action === 'end') leaveGroupCall().catch(() => {})
      else if (action === 'mute') toggleMute()
    })
    const unsubRoutes = subscribeNativeAudioRoutes((payload) => {
      if (!useGroupCallStore.getState().session) return
      if (!payload || typeof payload.hasHeadset !== 'boolean') return
      const connected = payload.hasHeadset
      const type = connected && typeof payload.headsetType === 'string' ? payload.headsetType : ''
      const patch = { callHeadsetInfo: { connected, type } }
      if (payload.routeManaged && Object.values(CALL_SPEAKER_MODES).includes(payload.mode)) {
        patch.callSpeakerMode = payload.mode
        patch.callIsSpeakerOn = payload.mode === CALL_SPEAKER_MODES.LOUD
      }
      useChatStore.setState(patch)
    })
    return () => {
      unsubActions()
      unsubRoutes()
    }
  }, [hasGroupSession, leaveGroupCall, toggleMute])

  if (!session && !incoming) return null

  if (!session && incoming) {
    const previewNames = (incoming.participants || [])
      .filter((p) => p.state === 'joined')
      .map((p) => p.name)
      .filter(Boolean)
    const previewText = previewNames.length
      ? `With ${previewNames.slice(0, 2).join(', ')}${previewNames.length > 2 ? ` and ${previewNames.length - 2} more` : ''}`
      : incoming.callType === 'video' ? 'Group video call' : 'Group voice call'
    return (
      <div className="fixed inset-0 z-[110] flex flex-col overflow-x-hidden overflow-y-auto overscroll-contain bg-[#0a0c0f] text-slate-100">
        {incoming.initiatorAvatar && (
          <AvatarImage
            src={incoming.initiatorAvatar}
            alt=""
            className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-25 blur-3xl"
          />
        )}
        <div className="pointer-events-none absolute inset-0 bg-[#0a0c0f]/55" />
        <div className="pointer-events-none absolute left-1/2 top-1/3 h-72 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-500/10 blur-3xl" />
        <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center-safe overflow-y-auto px-6 pt-[max(1.5rem,env(safe-area-inset-top,0px))] text-center">
          <div className="group-incoming-avatar relative flex shrink-0 items-center justify-center">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -inset-5 rounded-full bg-amber-400/[0.12] blur-2xl"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -inset-2.5 rounded-full border border-amber-400/20 bg-amber-400/[0.03]"
            />
            <AvatarImage
              src={incoming.initiatorAvatar}
              alt={incoming.initiatorName}
              className="relative h-24 w-24 rounded-full border-2 border-amber-500/60 object-cover shadow-2xl"
              fallback={(
                <span className="flex h-24 w-24 items-center justify-center rounded-full border-2 border-amber-500/60 bg-white/8 text-3xl font-black text-amber-400">
                  {initials(incoming.initiatorName)}
                </span>
              )}
            />
          </div>
          <h2 className="mt-6 w-full max-w-sm shrink-0 truncate text-2xl font-black tracking-tight text-white">
            {incoming.groupName}
          </h2>
          <p className="mt-1.5 max-w-full break-words text-sm font-medium text-slate-400">
            {incoming.initiatorName} started a group {incoming.callType} call
          </p>
          <p className="mt-1 max-w-full break-words text-xs font-medium text-slate-400">{previewText}</p>
        </div>
        <div className="relative flex shrink-0 items-start justify-center gap-12 pb-[max(1rem,env(safe-area-inset-bottom,0px))] pt-4 portrait:pb-[max(3rem,env(safe-area-inset-bottom,0px))]">
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              disabled={starting}
              onClick={() => declineGroupInvite(incoming).catch(() => {})}
              aria-label="Decline group call"
              className="flex h-16 w-16 items-center justify-center rounded-full bg-rose-500 text-white shadow-lg shadow-rose-500/30 transition-transform active:scale-95 disabled:opacity-50"
            >
              <Phone className="h-7 w-7 rotate-[135deg]" />
            </button>
            <span className="text-xs font-bold text-slate-300">Decline</span>
          </div>
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              disabled={starting}
              onClick={async () => {
                const res = await acceptGroupInvite(incoming)
                if (!res?.success) toast.error(res?.error || 'Could not join the group call')
              }}
              aria-label="Answer group call"
              className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg shadow-emerald-500/30 transition-transform active:scale-95 disabled:opacity-50"
            >
              {starting ? <Loader2 className="h-7 w-7 animate-spin" /> : <Phone className="h-7 w-7" />}
            </button>
            <span className="text-xs font-bold text-slate-300">{starting ? 'Joining…' : 'Answer'}</span>
          </div>
        </div>
      </div>
    )
  }

  const selfParticipant = participants.find((p) => sameId(p.userId, selfId)) || {
    userId: selfId,
    name: 'You',
    state: 'joined',
    audioOn: !isMuted,
    videoOn: isVideoOn,
  }
  const others = participants.filter(
    (p) => !sameId(p.userId, selfId) && (p.state === 'joined' || p.state === 'invited'),
  )
  const activeCount = participants.filter((p) => p.state === 'joined' || p.state === 'invited').length
  const canAddMore = canInviteToGroupCall(participants, session.callType, 1)
  const SpeakerIcon = callSpeakerMode === CALL_SPEAKER_MODES.HEADSET
    ? Headphones
    : callSpeakerMode === CALL_SPEAKER_MODES.EAR
      ? Ear
      : Volume2

  const handleToggleVideo = async () => {
    const res = await toggleVideo()
    if (!res?.success) toast.error(res?.error || 'Could not change camera')
  }

  const handleSwitchCamera = async () => {
    const res = await switchCamera()
    if (!res?.success) toast.error(res?.error || 'Could not switch camera')
  }

  return (
    <div className="fixed inset-0 z-[115] flex flex-col bg-[#0a0c0f] text-slate-100 animate-modal-enter">
      <header className="flex items-center justify-between gap-3 bg-gradient-to-b from-black/60 to-transparent px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top,0px))]">
        <div className="min-w-0">
          <h2 className="truncate text-base font-black tracking-tight text-white">{session.groupName}</h2>
          <p className="text-xs font-medium text-slate-400">
            {formatElapsed(elapsed)} · {activeCount} {activeCount === 1 ? 'person' : 'people'}
          </p>
        </div>
        <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-1 text-[11px] font-black text-amber-400">
          {session.callType === 'video' ? <Video className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
          Group {session.callType}
        </span>
      </header>

      <div className="relative min-h-0 flex-1">
        {others.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-4">
            <div className="h-full max-h-[560px] w-full max-w-[420px]">
              <ParticipantTile participant={selfParticipant} stream={localStream} isSelf />
            </div>
            <p className="text-xs font-medium text-slate-500">Waiting for others to join…</p>
          </div>
        ) : (
          <>
            <div
              className={
                others.length === 1
                  ? 'grid h-full grid-cols-1 gap-1.5 p-1.5'
                  : others.length === 2
                    ? 'grid h-full grid-cols-1 grid-rows-2 gap-1.5 p-1.5 landscape:grid-cols-2 landscape:grid-rows-1'
                    : others.length === 3
                      ? 'grid h-full grid-cols-2 grid-rows-2 gap-1.5 p-1.5'
                      : 'grid max-h-full grid-cols-2 content-start gap-3 overflow-y-auto overscroll-contain p-3'
              }
            >
              {others.map((participant, index) => (
                <div
                  key={String(participant.userId)}
                  className={`${others.length >= 4 ? 'aspect-[4/5] w-full' : 'h-full min-h-0'} animate-fade-in`}
                >
                  <ParticipantTile
                    participant={participant}
                    besidePreview={others.length <= 2 && index === others.length - 1}
                    stream={remoteStreams[participant.userId] || remoteStreams[String(participant.userId)]}
                  />
                </div>
              ))}
              {others.length >= 3 && (
                <div className={`relative ${others.length >= 4 ? 'aspect-[4/5] w-full' : 'h-full min-h-0'}`}>
                  <ParticipantTile participant={selfParticipant} stream={localStream} isSelf />
                  {others.length === 3 && canAddMore && (
                    <button
                      type="button"
                      aria-label="Add people"
                      onClick={() => setAddOpen(true)}
                      className="absolute right-1 top-1 flex h-12 w-12 items-center justify-center rounded-full bg-black/60 text-white hover:text-amber-400"
                    >
                      <UserPlus className="h-5 w-5" />
                    </button>
                  )}
                </div>
              )}
            </div>
            {others.length <= 2 && (
              <div className="pointer-events-none absolute bottom-3 right-3 z-10 aspect-[3/4] max-h-[45%] w-24 rounded-2xl shadow-2xl ring-2 ring-white/25 landscape:aspect-video">
                <ParticipantTile participant={selfParticipant} stream={localStream} isSelf />
              </div>
            )}
          </>
        )}
      </div>

      <div className="flex shrink-0 justify-center px-1 pb-[max(1rem,env(safe-area-inset-bottom,0px))] pt-2">
        <div className={`grid w-full max-w-[420px] items-start gap-y-3 rounded-3xl border border-white/10 bg-black/45 px-1 py-3 shadow-2xl backdrop-blur-md ${isVideoOn ? 'grid-cols-3 min-[320px]:grid-cols-6' : 'grid-cols-5'}`}>
        <ControlButton
          label={isMuted ? 'Unmute' : 'Mute'}
          onClick={() => toggleMute()}
          className={isMuted ? 'bg-rose-500 text-white' : 'bg-white/10 text-white hover:bg-white/15'}
        >
          {isMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
        </ControlButton>
        <ControlButton
          label={isVideoOn ? 'Camera off' : 'Camera on'}
          disabled={cameraBusy}
          onClick={handleToggleVideo}
          className={isVideoOn ? 'bg-white/10 text-white hover:bg-white/15' : 'bg-white/10 text-slate-400 hover:bg-white/15'}
        >
          {isVideoOn ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
        </ControlButton>
        {isVideoOn && (
          <ControlButton
            label="Flip"
            disabled={cameraBusy}
            onClick={handleSwitchCamera}
            className="bg-white/10 text-white hover:bg-white/15"
          >
            <SwitchCamera className="h-5 w-5" />
          </ControlButton>
        )}
        <ControlButton
          label="Speaker"
          onClick={() => toggleSpeaker()}
          className="bg-white/10 text-white hover:bg-white/15"
        >
          <SpeakerIcon className="h-5 w-5" />
        </ControlButton>
        <ControlButton
          label="Add"
          onClick={() => setAddOpen(true)}
          disabled={!canAddMore}
          className="bg-white/10 text-white hover:bg-white/15"
        >
          <UserPlus className="h-5 w-5" />
        </ControlButton>
        <ControlButton
          label="Leave"
          onClick={() => leaveGroupCall().catch(() => {})}
          className="bg-rose-500 text-white shadow-rose-500/25 hover:bg-rose-400"
        >
          <Phone className="h-5 w-5 rotate-[135deg]" />
        </ControlButton>
        </div>
      </div>

      {addOpen && (
        <GroupCallPicker
          members={members}
          selfId={selfId}
          initialType={session.callType}
          existingCount={activeCount}
          mode="add"
          onOpen={onRefreshMembers}
          onClose={() => setAddOpen(false)}
          onStart={async (_type, ids) => {
            const res = await inviteMore(ids)
            if (res?.success) {
              setAddOpen(false)
              toast.success('People added to the call')
            } else {
              toast.error(res?.error || 'Could not add people to the call')
            }
          }}
        />
      )}
    </div>
  )
}
