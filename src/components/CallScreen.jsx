import { useEffect, useRef, useState } from 'react'
import {
  Bluetooth,
  Ear,
  Headphones,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Phone,
  SwitchCamera,
  User,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import toast from 'react-hot-toast'
import { useChatStore } from '../store/useChatStore'
import { resolveMediaUrl } from '../config'
import { sameId } from '../utils/ids'
import AvatarImage from './AvatarImage'
import {
  CALL_SPEAKER_MODES,
  playRemoteCallAudio,
  setNativeSpeakerMode,
  subscribeNativeAudioRoutes,
  subscribeNativeCallNotificationActions,
  updateNativeCallNotification
} from '../utils/callAudio'
import { subscribeNativePipEvents, syncNativeCallPip } from '../utils/callNative'
import { playSound, startOutgoingRingback, stopOutgoingRingback } from '../utils/sounds'
import { backdropMotionClass, modalMotionClass, useAnimatedPresence } from '../hooks/useAnimatedPresence'
import SpeakerSwitch from './SpeakerSwitch'
import {
  computeCallQualityFromStats,
  extractRtcStatsMetrics,
  formatCallTimer,
} from '../utils/callQualityHelpers'

function CallSignalBars({ quality, compact = false, showLabel = false, tone = 'theme' }) {
  const bars = Math.max(0, Math.min(4, Number(quality?.bars) || 0))
  const tier = quality?.tier || 'connecting'
  // tone="dark" is forced by call sites that float over live video (always
  // dark glass); everywhere else the bars follow the app theme.
  const isLightTheme = useChatStore((s) => s.resolvedChatTheme === 'light')
  const darkTone = tone === 'dark' || !isLightTheme
  const activeColor =
    tier === 'reconnecting' || tier === 'poor'
      ? 'bg-rose-400'
      : tier === 'fair' || tier === 'connecting'
        ? 'bg-amber-400'
        : 'bg-emerald-400'
  const textColor = darkTone
    ? tier === 'reconnecting' || tier === 'poor'
      ? 'text-rose-300'
      : tier === 'fair' || tier === 'connecting'
        ? 'text-amber-300'
        : 'text-emerald-300'
    : tier === 'reconnecting' || tier === 'poor'
      ? 'text-rose-600'
      : tier === 'fair' || tier === 'connecting'
        ? 'text-amber-600'
        : 'text-emerald-600'
  const inactiveColor = darkTone ? 'bg-white/20' : 'bg-slate-300'
  const heights = compact
    ? ['h-1.5', 'h-2', 'h-2.5', 'h-3']
    : ['h-1.5', 'h-2.5', 'h-3', 'h-4']
  const titleText = quality?.rttMs != null
    ? `${quality.label} (${quality.rttMs}ms)`
    : (quality?.label || 'Signal quality')

  return (
    <span
      role="status"
      aria-label={`Call quality: ${titleText}`}
      title={titleText}
      className="inline-flex items-center gap-1.5 select-none"
    >
      <span className={`inline-flex items-end gap-[2px] ${tier === 'connecting' ? 'animate-pulse' : ''}`} aria-hidden="true">
        {heights.map((hClass, idx) => (
          <span
            key={idx}
            className={`w-[3px] rounded-full transition-colors ${hClass} ${
              idx < bars ? activeColor : inactiveColor
            }`}
          />
        ))}
      </span>
      {showLabel && (
        <span className={`text-[11px] font-semibold tracking-tight ${textColor}`}>
          {quality?.label || 'Connecting'}
          {quality?.rttMs != null && tier !== 'connecting' && tier !== 'reconnecting' ? ` · ${quality.rttMs}ms` : ''}
        </span>
      )}
    </span>
  )
}

function PeerAvatarCircle({ avatarUrl, peerName, sizeClass = 'h-32 w-32', textClass = 'text-3xl' }) {
  const isLight = useChatStore((s) => s.resolvedChatTheme === 'light')
  const trimmed = (peerName || '').trim()
  const initial = trimmed && trimmed !== 'Call' ? trimmed.charAt(0).toUpperCase() : ''
  const fallbackNode = initial ? (
    <span className={`${textClass} font-black ${isLight ? 'text-slate-700' : 'text-zinc-200'}`}>{initial}</span>
  ) : (
    <User className={`h-14 w-14 ${isLight ? 'text-slate-400' : 'text-zinc-400'}`} />
  )

  return (
    <div className={`flex ${sizeClass} items-center justify-center overflow-hidden rounded-full border-2 shadow-xl shadow-amber-500/5 ${isLight ? 'border-amber-500/40 bg-white' : 'border-amber-500/30 bg-[#0f1114]'}`}>
      <AvatarImage
        src={avatarUrl}
        loading="eager"
        className="h-full w-full object-cover"
        fallback={fallbackNode}
      />
    </div>
  )
}

export default function CallScreen({ nickname }) {
  const {
    activeCall,
    activeConversation,
    chatUser,
    callLocalStream,
    callRemoteStream,
    callPeerConnection,
    callIsMuted,
    callSpeakerMode,
    callHeadsetInfo,
    callIsCameraOff,
    callCameraFacing,
    callIsMinimized,
    callTimerSeconds,
    callConnectionState,
    toggleMute,
    setSpeakerMode,
    syncNativeAudioRoutes,
    applyNativeAudioRoutesPayload,
    toggleVideoCamera,
    switchCallCamera,
    minimizeCall,
    restoreCall,
    endCall,
    resolvedChatTheme
  } = useChatStore(useShallow((state) => state))

  const remoteVideoRef = useRef(null)
  const localVideoRef = useRef(null)
  const pipRemoteVideoRef = useRef(null)
  const pipLocalVideoRef = useRef(null)
  const pipTileRef = useRef(null)
  const voiceBarRef = useRef(null)
  const pipDragRef = useRef({ active: false, pointerId: null, startX: 0, startY: 0, origX: 0, origY: 0, moved: false })
  const voiceBarDragMovedAtRef = useRef(0)
  const voiceBarDragCleanupRef = useRef(null)
  useEffect(() => () => {
    voiceBarDragCleanupRef.current?.()
    voiceBarDragCleanupRef.current = null
  }, [callIsMinimized])
  // Tone bookkeeping: one "picked up" cue per call, and the end cue only for a
  // call that had actually been answered.
  const connectedTonePlayedRef = useRef(false)
  const previousCallRef = useRef(null)
  // Mobile browsers can reject the async play() after the "answer" gesture
  // (autoplay policy), leaving a connected call completely silent with no way
  // to start audio. Surface a tap target and retry on the next interaction.
  const [audioBlocked, setAudioBlocked] = useState(false)
  const [controlsHidden, setControlsHidden] = useState(false)
  const [videoSwapped, setVideoSwapped] = useState(false)
  const [switchingCamera, setSwitchingCamera] = useState(false)
  const [pipOffset, setPipOffset] = useState({ x: 0, y: 0 })
  // True while the Android system PiP window (floating outside the app) is
  // showing this call. Web/iOS never set it (no native PiP events), so the
  // compact PiP surface below is native-only and cannot affect web calls.
  const [nativePipActive, setNativePipActive] = useState(false)
  const [callQuality, setCallQuality] = useState(() => computeCallQualityFromStats({ connectionState: null }))

  // The call may belong to a conversation other than the one open behind it
  // (incoming calls are detected globally), so resolve its own room.
  const callConversation = useChatStore((state) =>
    state.conversations.find((c) => sameId(c.id, activeCall?.roomId))
  )

  const isVideo = activeCall?.callType === 'video'

  // Keep a dragged PiP tile (video) or minimized voice bar reachable if the
  // viewport shrinks (rotation, desktop resize, foldable posture change)
  // while minimized: nudge the offset just enough to bring it back inside
  // the visible area.
  useEffect(() => {
    if (!callIsMinimized) return undefined
    const PIP_VIEWPORT_MARGIN = 8
    const clampPipToViewport = () => {
      const el = isVideo ? pipTileRef.current : voiceBarRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      let dx = 0
      let dy = 0
      if (rect.left < PIP_VIEWPORT_MARGIN) dx = PIP_VIEWPORT_MARGIN - rect.left
      else if (rect.right > window.innerWidth - PIP_VIEWPORT_MARGIN) dx = (window.innerWidth - PIP_VIEWPORT_MARGIN) - rect.right
      if (rect.top < PIP_VIEWPORT_MARGIN) dy = PIP_VIEWPORT_MARGIN - rect.top
      else if (rect.bottom > window.innerHeight - PIP_VIEWPORT_MARGIN) dy = (window.innerHeight - PIP_VIEWPORT_MARGIN) - rect.bottom
      if (dx || dy) setPipOffset((offset) => ({ x: offset.x + dx, y: offset.y + dy }))
    }
    // The viewport may have changed while the tile was expanded.
    clampPipToViewport()
    window.addEventListener('resize', clampPipToViewport)
    window.addEventListener('orientationchange', clampPipToViewport)
    return () => {
      window.removeEventListener('resize', clampPipToViewport)
      window.removeEventListener('orientationchange', clampPipToViewport)
    }
  }, [callIsMinimized, isVideo])
  // Theme for the voice-call sheet / minimized bar / PiP placeholder chrome.
  // The fullscreen video stack intentionally stays dark: it is a video
  // surface with glass-over-video controls in both themes.
  const isLight = resolvedChatTheme === 'light'
  const amberText = isLight ? 'text-[#b45309]' : 'text-[#facc15]'

  // ── System PiP: floating call outside the app ──
  // Native params (aspect/actions/auto-enter) are kept in sync from here;
  // when the system PiP window opens we show the compact call surface
  // (instead of the in-app minimized tile shrinking twice), and restore the
  // minimized tile when the user expands back into the app. PiP window
  // actions (mute/end) land here and reuse the same store calls as the
  // on-screen buttons — no call logic changes.
  const minimizedRef = useRef(callIsMinimized)
  minimizedRef.current = callIsMinimized
  const wasMinimizedBeforePipRef = useRef(false)
  const ongoingConnectedAtRef = useRef(0)
  const callTimerSecondsRef = useRef(callTimerSeconds)
  callTimerSecondsRef.current = callTimerSeconds

  useEffect(() => {
    // System PiP (floating window outside the app) is video-only. A voice
    // call never arms it: leaving the app shows just the ongoing-call
    // notification (foreground service), which stays until disconnect. The
    // native bridge enforces the same gate, so this is belt and braces.
    syncNativeCallPip({
      active: activeCall?.state === 'active' && Boolean(isVideo),
      isVideo: Boolean(isVideo),
      muted: Boolean(callIsMuted),
    })
  }, [activeCall?.state, isVideo, callIsMuted])

  useEffect(() => {
    return () => {
      syncNativeCallPip({ active: false, isVideo: false, muted: false })
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    let unsubscribe = () => {}
    subscribeNativePipEvents({
      onModeChanged: (inPip) => {
        setNativePipActive(inPip)
        if (inPip) {
          if (minimizedRef.current) {
            wasMinimizedBeforePipRef.current = true
            restoreCall()
          }
        } else if (wasMinimizedBeforePipRef.current) {
          wasMinimizedBeforePipRef.current = false
          if (useChatStore.getState().activeCall) minimizeCall()
        }
      },
      onAction: (action) => {
        if (action === 'end') endCall()
        else if (action === 'mute') toggleMute()
      },
    }).then((fn) => {
      if (cancelled) {
        try { fn?.() } catch { /* ignore */ }
      } else {
        unsubscribe = fn || (() => {})
      }
    }).catch(() => {})
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [restoreCall, minimizeCall, endCall, toggleMute])

  // The sink element is created and unlocked from the call/answer tap, so the
  // peer's audio can start even when it arrives after that gesture (iOS blocks
  // a first play() from a non-gesture context, which made calls silent).
  const playRemoteAudio = async () => {
    if (!callRemoteStream) return
    const started = await playRemoteCallAudio(callRemoteStream)
    setAudioBlocked(!started)
    if (started) setNativeSpeakerMode(useChatStore.getState().callSpeakerMode)
  }

  // Bind remote audio stream so call voice/audio is heard
  useEffect(() => {
    if (!callRemoteStream) return undefined
    let cancelled = false
    playRemoteCallAudio(callRemoteStream).then((started) => {
      if (cancelled) return
      setAudioBlocked(!started)
      if (started) setNativeSpeakerMode(useChatStore.getState().callSpeakerMode)
    })
    return () => { cancelled = true }
  }, [callRemoteStream])

  // While playback is blocked, the next tap anywhere on the call screen unlocks it.
  useEffect(() => {
    if (!audioBlocked) return undefined
    const retry = () => playRemoteAudio()
    window.addEventListener('pointerdown', retry, { once: true })
    window.addEventListener('touchstart', retry, { once: true })
    return () => {
      window.removeEventListener('pointerdown', retry)
      window.removeEventListener('touchstart', retry)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioBlocked, callRemoteStream])

  const isCallerRinging = Boolean(activeCall && activeCall.state === 'ringing' && sameId(activeCall.callerId, chatUser?.id))
  const isReconnecting = Boolean(activeCall && activeCall.state === 'active' && callConnectionState === 'disconnected')
  const isConnecting = Boolean(
    activeCall &&
    activeCall.state === 'active' &&
    callConnectionState !== 'connected' &&
    callConnectionState !== 'disconnected'
  )
  const showCallScreen = Boolean(activeCall && (activeCall.state === 'active' || isCallerRinging))

  // Keep native headset availability (Bluetooth / wired) in sync during a call.
  useEffect(() => {
    if (!showCallScreen) return undefined
    syncNativeAudioRoutes()
    return subscribeNativeAudioRoutes(applyNativeAudioRoutesPayload)
  }, [showCallScreen, syncNativeAudioRoutes, applyNativeAudioRoutesPayload])

  // Keep the screen awake for the whole call (web/PWA path; Android uses its
  // foreground service + partial wakelock). A screen that sleeps mid-call lets
  // the OS throttle the WebView timers that drive signaling and stats.
  useEffect(() => {
    if (!showCallScreen || typeof navigator === 'undefined' || !navigator.wakeLock) return undefined
    let lock = null
    let cancelled = false
    const acquire = async () => {
      if (cancelled || lock?.released === false) return
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      try {
        lock = await navigator.wakeLock.request('screen')
      } catch {
        lock = null
      }
    }
    acquire()
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') acquire()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibility)
      try { lock?.release?.().catch?.(() => {}) } catch { /* ignore */ }
      lock = null
    }
  }, [showCallScreen])

  // Poll live WebRTC transport stats when connected so signal quality bars stay accurate.
  useEffect(() => {
    if (!showCallScreen) {
      setCallQuality(computeCallQualityFromStats({ connectionState: null }))
      return undefined
    }
    if (callConnectionState !== 'connected' || !callPeerConnection?.getStats) {
      setCallQuality(computeCallQualityFromStats({ connectionState: callConnectionState }))
      return undefined
    }

    let cancelled = false
    const sampleStats = async () => {
      try {
        const report = await callPeerConnection.getStats()
        if (cancelled) return
        const metrics = extractRtcStatsMetrics(report)
        setCallQuality(computeCallQualityFromStats({
          connectionState: callConnectionState,
          ...metrics,
        }))
        // Adaptive video bitrate from the same sample (voice-only calls are a
        // no-op inside the store action).
        useChatStore.getState().adaptCallVideoBitrate(metrics)
      } catch {
        if (!cancelled) {
          setCallQuality(computeCallQualityFromStats({ connectionState: callConnectionState }))
        }
      }
    }

    sampleStats()
    const timer = setInterval(sampleStats, 2000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [showCallScreen, callConnectionState, callPeerConnection])

  // Attach video streams to whichever slot (fullscreen or minimized PiP) currently displays
  // them, and re-bind whenever the screen toggles between PiP <-> fullscreen or swaps feeds.
  useEffect(() => {
    if (!isVideo || !showCallScreen) return
    const mainStream = videoSwapped ? callLocalStream : callRemoteStream
    const pipStream = videoSwapped ? callRemoteStream : callLocalStream

    if (callIsMinimized) {
      if (pipRemoteVideoRef.current) {
        pipRemoteVideoRef.current.srcObject = mainStream || null
        if (mainStream) pipRemoteVideoRef.current.play().catch(() => {})
      }
      if (pipLocalVideoRef.current) {
        pipLocalVideoRef.current.srcObject = pipStream || null
        if (pipStream) pipLocalVideoRef.current.play().catch(() => {})
      }
      return
    }

    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = mainStream || null
      if (mainStream) remoteVideoRef.current.play().catch(() => {})
    }
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = pipStream || null
      if (pipStream) localVideoRef.current.play().catch(() => {})
    }
  }, [
    callRemoteStream,
    callLocalStream,
    isVideo,
    callIsMinimized,
    // System PiP mounts separate video elements even if the call was
    // already fullscreen. Reattach both streams on entry and exit.
    nativePipActive,
    videoSwapped,
    callIsCameraOff,
    showCallScreen
  ])

  // Outgoing ringback while the peer's phone is ringing.
  useEffect(() => {
    if (isCallerRinging && !activeCall?._connecting) startOutgoingRingback()
    else stopOutgoingRingback()
    return () => stopOutgoingRingback()
  }, [isCallerRinging, activeCall?._connecting])

  // One "picked up" tone when the media path actually comes up, plus re-sync
  // the selected Loud/Ear/Headset route in case WebRTC initialization changed it.
  useEffect(() => {
    if (callConnectionState === 'connected') {
      setNativeSpeakerMode(useChatStore.getState().callSpeakerMode)
      if (!connectedTonePlayedRef.current) {
        connectedTonePlayedRef.current = true
        playSound('connect')
      }
    }
  }, [callConnectionState])

  // A call that was answered and then disappeared (either side hung up) gets
  // the falling end tone. Also reset transient view toggles between calls.
  useEffect(() => {
    if (activeCall) {
      previousCallRef.current = activeCall
      return
    }
    if (previousCallRef.current) {
      const endedState = previousCallRef.current.state
      previousCallRef.current = null
      connectedTonePlayedRef.current = false
      if (endedState === 'active') playSound('end')
    }
    setControlsHidden(false)
    setVideoSwapped(false)
    setAudioBlocked(false)
    wasMinimizedBeforePipRef.current = false
    setPipOffset({ x: 0, y: 0 })
  }, [activeCall])

  const matchingActiveConv = sameId(activeConversation?.id, activeCall?.roomId) ? activeConversation : null
  const currentPeerName =
    nickname ||
    activeCall?.peerName ||
    matchingActiveConv?.contact_name ||
    matchingActiveConv?.other_user?.name ||
    callConversation?.contact_name ||
    callConversation?.other_user?.name ||
    matchingActiveConv?.contact_username ||
    callConversation?.contact_username ||
    'Call'

  const currentPeerAvatar =
    activeCall?.peerAvatar ||
    matchingActiveConv?.contact_avatar ||
    matchingActiveConv?.other_user?.profile_image ||
    callConversation?.contact_avatar ||
    callConversation?.other_user?.profile_image ||
    null

  // Keep the ongoing-call notification in sync (caller name, call type,
  // phase, mute state, and chronometer start). Only re-fires on state
  // transitions — never on the per-second timer tick.
  useEffect(() => {
    if (!showCallScreen) {
      ongoingConnectedAtRef.current = 0
      return
    }
    const rawCallState = activeCall?.state || 'active'
    const callState = activeCall?._connecting || isConnecting ? 'connecting' : rawCallState
    if (callState === 'active') {
      if (!ongoingConnectedAtRef.current) {
        ongoingConnectedAtRef.current = Date.now() - ((callTimerSecondsRef.current || 0) * 1000)
      }
    } else {
      ongoingConnectedAtRef.current = 0
    }
    const resolvedPeerAvatar = currentPeerAvatar ? resolveMediaUrl(currentPeerAvatar) : ''
    updateNativeCallNotification({
      peerName: currentPeerName,
      peerAvatar: resolvedPeerAvatar,
      isVideo: Boolean(isVideo),
      isGroup: false,
      muted: Boolean(callIsMuted),
      callState,
      connectedAt: ongoingConnectedAtRef.current
    })
  }, [showCallScreen, currentPeerName, currentPeerAvatar, isVideo, callIsMuted, activeCall?.state, activeCall?._connecting, isConnecting])

  // Notification shade Mute / Hang up actions reuse the exact same store
  // actions as the on-screen buttons (Speaker switches natively in Java and
  // syncs back via subscribeNativeAudioRoutes above). Include the brief
  // callee _answering window so Hang up still clears JS state cleanly.
  const canHandleNotificationActions = Boolean(showCallScreen || activeCall?._answering)
  useEffect(() => {
    if (!canHandleNotificationActions) return undefined
    return subscribeNativeCallNotificationActions((action) => {
      if (action === 'end') endCall()
      else if (action === 'mute') toggleMute()
    })
  }, [canHandleNotificationActions, endCall, toggleMute])

  const callPresence = useAnimatedPresence(
    showCallScreen
      ? {
          isVideo: Boolean(isVideo),
          isCallerRinging,
          isConnecting,
          isReconnecting,
          isMinimized: Boolean(callIsMinimized),
          peerName: currentPeerName,
          peerAvatar: currentPeerAvatar,
          callTimerSeconds
        }
      : null,
    250
  )

  if (!callPresence.mounted) return null

  const snapshot = callPresence.data || {}
  if (!showCallScreen && snapshot.isMinimized) return null
  const viewIsVideo = showCallScreen ? isVideo : Boolean(snapshot.isVideo)
  const viewIsCallerRinging = showCallScreen ? isCallerRinging : Boolean(snapshot.isCallerRinging)
  const viewIsConnecting = showCallScreen ? isConnecting : Boolean(snapshot.isConnecting)
  const viewIsReconnecting = showCallScreen ? isReconnecting : Boolean(snapshot.isReconnecting)
  const peerName = showCallScreen ? currentPeerName : (snapshot.peerName || 'Call')
  const peerAvatar = showCallScreen ? currentPeerAvatar : (snapshot.peerAvatar || null)
  const displayTimerSeconds = showCallScreen ? callTimerSeconds : (snapshot.callTimerSeconds || 0)

  const statusLabel = viewIsCallerRinging
    ? (activeCall?._connecting ? 'Calling…' : 'Ringing…')
    : viewIsReconnecting
      ? 'Reconnecting…'
      : viewIsConnecting
        ? 'Connecting…'
        : formatCallTimer(displayTimerSeconds)

  const timerReady = !viewIsCallerRinging && !viewIsReconnecting && !viewIsConnecting
  const formattedTimer = formatCallTimer(displayTimerSeconds)

  const statusDetailText = viewIsCallerRinging
    ? (activeCall?._connecting ? 'Calling…' : 'Ringing…')
    : viewIsReconnecting
      ? 'Reconnecting…'
      : viewIsConnecting
        ? 'Connecting…'
        : `${viewIsVideo ? 'Video' : 'Voice'} call in progress`

  const statusDotColor = viewIsReconnecting || viewIsConnecting || viewIsCallerRinging
    ? 'bg-amber-400'
    : 'bg-emerald-500'

  const handleCameraSwitch = async () => {
    if (switchingCamera) return
    setSwitchingCamera(true)
    try {
      const res = await switchCallCamera()
      if (res && !res.success && !res.busy && res.error) {
        toast.error(res.error)
      }
    } finally {
      setSwitchingCamera(false)
    }
  }

  const cycleSpeakerModeForMiniBar = () => {
    const order = callHeadsetInfo?.connected
      ? [CALL_SPEAKER_MODES.LOUD, CALL_SPEAKER_MODES.EAR, CALL_SPEAKER_MODES.HEADSET]
      : [CALL_SPEAKER_MODES.LOUD, CALL_SPEAKER_MODES.EAR]
    const idx = order.indexOf(callSpeakerMode)
    const next = order[(idx + 1) % order.length]
    setSpeakerMode(next)
  }

  const speakerLabel =
    callSpeakerMode === CALL_SPEAKER_MODES.HEADSET
      ? (callHeadsetInfo?.type === 'bluetooth' ? 'BT' : 'Headset')
      : callSpeakerMode === CALL_SPEAKER_MODES.EAR
        ? 'Ear'
        : 'Loud'
  const SpeakerMiniIcon =
    callSpeakerMode === CALL_SPEAKER_MODES.HEADSET
      ? (callHeadsetInfo?.type === 'bluetooth' ? Bluetooth : Headphones)
      : callSpeakerMode === CALL_SPEAKER_MODES.EAR
        ? Ear
        : Volume2

  // Minimized floating Picture-in-Picture (PiP) mode:
  // - Video calls float a draggable live video PiP corner window with signal bars,
  //   prominent timer, and quick Speaker/Mute/Expand/End controls.
  // - Voice calls float a compact top bar with larger 44px+ Speaker/Mute targets.
  if (showCallScreen && callIsMinimized) {
    if (viewIsVideo) {
      const mainIsLocal = videoSwapped && Boolean(callLocalStream)
      const mainStream = mainIsLocal ? callLocalStream : callRemoteStream
      const pipIsRemote = videoSwapped && Boolean(callRemoteStream)
      const selfStream = pipIsRemote ? callRemoteStream : callLocalStream
      const mainMirrored = mainIsLocal && callCameraFacing === 'user'
      const selfMirrored = !pipIsRemote && callCameraFacing === 'user'

      const onPipPointerDown = (e) => {
        if (e.target.closest('button')) return
        const rect = e.currentTarget.getBoundingClientRect()
        pipDragRef.current = {
          active: true,
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origX: pipOffset.x,
          origY: pipOffset.y,
          moved: false,
          rectLeft: rect.left,
          rectTop: rect.top,
          rectRight: rect.right,
          rectBottom: rect.bottom,
        }
        try { e.currentTarget.setPointerCapture?.(e.pointerId) } catch {}
      }

      const onPipPointerMove = (e) => {
        const drag = pipDragRef.current
        if (!drag.active || drag.pointerId !== e.pointerId) return
        const dx = e.clientX - drag.startX
        const dy = e.clientY - drag.startY
        if (Math.hypot(dx, dy) > 6) drag.moved = true
        if (!drag.moved) return
        // Clamp against the tile's actual on-screen rect so it can be dragged
        // anywhere in the viewport (and back) without ever leaving a sliver
        // unreachable off-screen. The previous fixed-pixel clamp only allowed
        // +20px right / +40px down from the bottom-right anchor.
        const margin = 8
        const minDx = margin - drag.rectLeft
        const maxDx = (window.innerWidth - margin) - drag.rectRight
        const minDy = margin - drag.rectTop
        const maxDy = (window.innerHeight - margin) - drag.rectBottom
        const clampedDx = Math.min(maxDx, Math.max(minDx, dx))
        const clampedDy = Math.min(maxDy, Math.max(minDy, dy))
        setPipOffset({ x: drag.origX + clampedDx, y: drag.origY + clampedDy })
      }

      const onPipPointerUp = (e) => {
        const drag = pipDragRef.current
        if (!drag.active || drag.pointerId !== e.pointerId) return
        drag.active = false
        try { e.currentTarget.releasePointerCapture?.(e.pointerId) } catch {}
        if (e.type === 'pointerup' && !drag.moved && !e.target.closest('button')) {
          restoreCall()
        }
      }

      return (
        <div className="pointer-events-none fixed inset-0 z-[105] flex items-end justify-end p-3 sm:p-5 pb-[max(4.75rem,calc(env(safe-area-inset-bottom,0px)+4.25rem))] sm:pb-6">
          <div
            ref={pipTileRef}
            style={{ transform: `translate3d(${pipOffset.x}px, ${pipOffset.y}px, 0)`, touchAction: 'none' }}
            onPointerDown={onPipPointerDown}
            onPointerMove={onPipPointerMove}
            onPointerUp={onPipPointerUp}
            onPointerCancel={onPipPointerUp}
            role="dialog"
            aria-label={`Minimized video call with ${peerName}`}
            className="pointer-events-auto relative flex w-[166px] sm:w-[200px] aspect-[3/4] select-none cursor-grab active:cursor-grabbing"
          >
            {/* Entrance spring lives on this inner surface: its fill-mode
                animation ends on transform: scale(1), which would override
                the outer tile's inline drag transform forever if both were
                on the same element (the tile looked permanently fixed). */}
            <div
              className={`animate-popover-spring absolute inset-0 flex flex-col justify-between overflow-hidden rounded-2xl border border-amber-400/40 shadow-2xl ${isLight ? 'bg-slate-100 shadow-slate-900/20' : 'bg-[#0b0c10] shadow-black/80'}`}
            >
            {/* Live Video Feed */}
            {mainStream && !(mainIsLocal && callIsCameraOff) ? (
              <video
                ref={pipRemoteVideoRef}
                autoPlay
                playsInline
                muted
                className={`absolute inset-0 h-full w-full object-cover ${mainMirrored ? '-scale-x-100' : ''}`}
              />
            ) : (
              <div className={`absolute inset-0 flex flex-col items-center justify-center gap-2 px-2 text-center ${isLight ? 'bg-slate-100' : 'bg-[#111318]'}`}>
                <PeerAvatarCircle
                  avatarUrl={peerAvatar}
                  peerName={peerName}
                  sizeClass="h-14 w-14"
                  textClass="text-lg"
                />
                <span className={`max-w-full truncate text-[11px] font-semibold ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>{peerName}</span>
              </div>
            )}

            {/* Mini Self Preview */}
            {selfStream && !(!pipIsRemote && callIsCameraOff) && (
              <div className="absolute right-2 top-11 z-10 h-14 w-10 overflow-hidden rounded-lg border border-white/25 bg-black shadow-md pointer-events-none">
                <video
                  ref={pipLocalVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`h-full w-full object-cover ${selfMirrored ? '-scale-x-100' : ''}`}
                />
              </div>
            )}

            {/* Top PiP Chrome: Name, Timer, Signal Bars & Expand */}
            <div className="relative z-20 flex items-start justify-between gap-1.5 bg-gradient-to-b from-black/85 via-black/45 to-transparent p-2 pb-4">
              <div className="min-w-0">
                <p className="truncate text-[11.5px] font-bold text-white leading-tight">{peerName}</p>
                <div className="mt-0.5 inline-flex items-center gap-1.5 rounded-full bg-black/55 px-2 py-0.5 backdrop-blur-xs">
                  <span className={`h-1.5 w-1.5 rounded-full ${statusDotColor}`} />
                  <span className="text-[11px] font-bold tabular-nums text-white">{statusLabel}</span>
                  <CallSignalBars quality={callQuality} compact tone="dark" />
                </div>
              </div>
              <button
                type="button"
                onClick={restoreCall}
                aria-label="Expand video call"
                title="Expand call"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/55 text-white border border-white/15 backdrop-blur-xs transition active:scale-95 cursor-pointer"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Bottom PiP Controls: Larger touch targets for Speaker / Mute / End */}
            <div className="relative z-20 flex flex-col gap-1.5 bg-gradient-to-t from-black/90 via-black/55 to-transparent p-2 pt-5">
              {audioBlocked && (
                <button
                  type="button"
                  onClick={playRemoteAudio}
                  className="flex w-full items-center justify-center gap-1 rounded-xl border border-amber-400/40 bg-amber-500/25 py-1.5 text-[10.5px] font-bold text-[#facc15] active:scale-95 cursor-pointer"
                >
                  <Volume2 className="h-3 w-3" /> Tap for audio
                </button>
              )}
              <div className="flex items-center justify-between gap-1.5">
                <button
                  type="button"
                  onClick={cycleSpeakerModeForMiniBar}
                  className="flex h-11 flex-1 items-center justify-center gap-1 rounded-xl border border-amber-400/30 bg-black/60 text-[11px] font-semibold text-[#facc15] backdrop-blur-xs transition active:scale-95 cursor-pointer"
                  aria-label={`Speaker mode: ${speakerLabel}. Tap to switch`}
                  title={`Speaker: ${speakerLabel}`}
                >
                  <SpeakerMiniIcon className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={toggleMute}
                  className={`flex h-11 flex-1 items-center justify-center rounded-xl border backdrop-blur-xs transition active:scale-95 cursor-pointer ${
                    callIsMuted
                      ? 'border-rose-500/50 bg-rose-500/30 text-rose-200'
                      : 'border-white/20 bg-black/60 text-white'
                  }`}
                  aria-label={callIsMuted ? 'Unmute microphone' : 'Mute microphone'}
                >
                  {callIsMuted ? <MicOff className="h-4.5 w-4.5" /> : <Mic className="h-4.5 w-4.5" />}
                </button>
                <button
                  type="button"
                  onClick={endCall}
                  className="flex h-11 flex-1 items-center justify-center rounded-xl border border-rose-500/60 bg-rose-600 text-white transition active:scale-95 cursor-pointer"
                  aria-label="End call"
                  title="End call"
                >
                  <Phone className="h-4.5 w-4.5 rotate-[135deg]" />
                </button>
              </div>
            </div>
            </div>
          </div>
        </div>
      )
    }

    // Minimized voice bar drag (same clamp rules as the video PiP tile):
    // the bar starts parked over the app header, so it must be movable out
    // of the way for the UI underneath to stay usable. Drags start anywhere
    // except the control cluster; a plain tap (no movement) still hits the
    // normal buttons, and the click trailing a real drag is swallowed.
    const onVoiceBarPointerMove = (e) => {
      const drag = pipDragRef.current
      if (!drag.active || drag.pointerId !== e.pointerId) return
      const dx = e.clientX - drag.startX
      const dy = e.clientY - drag.startY
      if (Math.hypot(dx, dy) > 6) drag.moved = true
      if (!drag.moved) return
      const margin = 8
      const minDx = margin - drag.rectLeft
      const maxDx = (window.innerWidth - margin) - drag.rectRight
      const minDy = margin - drag.rectTop
      const maxDy = (window.innerHeight - margin) - drag.rectBottom
      const clampedDx = Math.min(maxDx, Math.max(minDx, dx))
      const clampedDy = Math.min(maxDy, Math.max(minDy, dy))
      setPipOffset({ x: drag.origX + clampedDx, y: drag.origY + clampedDy })
    }
    const onVoiceBarPointerUp = (e) => {
      const drag = pipDragRef.current
      if (drag.pointerId !== e.pointerId) return
      drag.active = false
      if (drag.moved) voiceBarDragMovedAtRef.current = Date.now()
      window.removeEventListener('pointermove', onVoiceBarPointerMove)
      window.removeEventListener('pointerup', onVoiceBarPointerUp)
      window.removeEventListener('pointercancel', onVoiceBarPointerUp)
      voiceBarDragCleanupRef.current = null
    }
    const onVoiceBarPointerDown = (e) => {
      if (e.target.closest?.('[data-call-bar-controls]')) return
      voiceBarDragCleanupRef.current?.()
      const rect = (voiceBarRef.current || e.currentTarget).getBoundingClientRect()
      pipDragRef.current = {
        active: true,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origX: pipOffset.x,
        origY: pipOffset.y,
        moved: false,
        rectLeft: rect.left,
        rectTop: rect.top,
        rectRight: rect.right,
        rectBottom: rect.bottom,
      }
      window.addEventListener('pointermove', onVoiceBarPointerMove)
      window.addEventListener('pointerup', onVoiceBarPointerUp)
      window.addEventListener('pointercancel', onVoiceBarPointerUp)
      voiceBarDragCleanupRef.current = () => {
        pipDragRef.current.active = false
        window.removeEventListener('pointermove', onVoiceBarPointerMove)
        window.removeEventListener('pointerup', onVoiceBarPointerUp)
        window.removeEventListener('pointercancel', onVoiceBarPointerUp)
      }
    }
    const onVoiceBarClickCapture = (e) => {
      if (Date.now() - voiceBarDragMovedAtRef.current < 300) {
        voiceBarDragMovedAtRef.current = 0
        e.preventDefault()
        e.stopPropagation()
      }
    }

    return (
      <div className="pointer-events-none fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top,0px))] z-[105] flex justify-center">
        {/* Drag wrapper: the entrance animation's transform lives on the
            card inside, so the drag transform here is never overridden. */}
        <div
          ref={voiceBarRef}
          style={{ transform: `translate3d(${pipOffset.x}px, ${pipOffset.y}px, 0)`, touchAction: 'none' }}
          onPointerDown={onVoiceBarPointerDown}
          onClickCapture={onVoiceBarClickCapture}
          className="pointer-events-auto w-full max-w-md cursor-grab select-none active:cursor-grabbing"
        >
        <div className={`animate-popover-spring flex w-full flex-col gap-2 rounded-2xl border px-3 py-2.5 shadow-2xl backdrop-blur-md ${isLight ? 'border-amber-500/30 bg-white/95 shadow-slate-900/15' : 'border-amber-400/30 bg-[#0c0d10]/95 shadow-black/70'}`}>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={restoreCall}
              aria-label={`Return to call with ${peerName}`}
              className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer transition active:opacity-80"
            >
              <div className={`relative h-10 w-10 shrink-0 rounded-full ${isLight ? 'bg-slate-100' : 'bg-[#15171c]'}`}>
                <PeerAvatarCircle
                  avatarUrl={peerAvatar}
                  peerName={peerName}
                  sizeClass="h-full w-full"
                  textClass="text-sm"
                />
                <span className={`absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full ring-2 ${isLight ? 'ring-white' : 'ring-[#0c0d10]'} ${statusDotColor}`} />
              </div>
              <div className="min-w-0">
                <p className={`truncate text-[13px] font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>{peerName}</p>
                <div className={`mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] font-bold tabular-nums ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  <span>{statusLabel}</span>
                  <CallSignalBars quality={callQuality} compact />
                  {callIsMuted && <span className="text-[11px] font-semibold text-rose-400">· Muted</span>}
                </div>
              </div>
            </button>

            <div className="flex shrink-0 items-center gap-1.5" data-call-bar-controls="true">
              <button
                type="button"
                onClick={cycleSpeakerModeForMiniBar}
                className={`inline-flex h-11 min-w-[44px] items-center justify-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/15 px-3 text-xs font-semibold transition active:scale-95 cursor-pointer ${amberText}`}
                aria-label={`Speaker mode: ${speakerLabel}. Tap to switch`}
                title={`Speaker: ${speakerLabel}`}
              >
                <SpeakerMiniIcon className="h-4 w-4" />
                <span className="hidden xs:inline">{speakerLabel}</span>
              </button>
              <button
                type="button"
                onClick={toggleMute}
                className={`flex h-11 w-11 items-center justify-center rounded-full border transition active:scale-95 cursor-pointer ${
                  callIsMuted
                    ? 'border-rose-500/40 bg-rose-500/20 text-rose-400'
                    : isLight
                      ? 'border-slate-200 bg-white text-slate-700 shadow-sm'
                      : 'border-white/10 bg-white/5 text-white'
                }`}
                aria-label={callIsMuted ? 'Unmute microphone' : 'Mute microphone'}
              >
                {callIsMuted ? <MicOff className="h-4.5 w-4.5" /> : <Mic className="h-4.5 w-4.5" />}
              </button>
              <button
                type="button"
                onClick={restoreCall}
                className={`flex h-11 w-11 items-center justify-center rounded-full border transition active:scale-95 cursor-pointer ${isLight ? 'border-slate-200 bg-white text-slate-600 shadow-sm' : 'border-white/10 bg-white/5 text-zinc-200'}`}
                aria-label="Expand call screen"
                title="Expand"
              >
                <Maximize2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={endCall}
                className="flex h-11 w-11 items-center justify-center rounded-full border border-rose-500/50 bg-rose-600 text-white transition active:scale-95 cursor-pointer"
                aria-label="End call"
                title="End call"
              >
                <Phone className="h-4 w-4 rotate-[135deg]" />
              </button>
            </div>
          </div>

          {audioBlocked && (
            <button
              type="button"
              data-call-bar-controls="true"
              onClick={playRemoteAudio}
              className={`flex w-full items-center justify-center gap-1.5 rounded-xl border border-amber-400/30 bg-amber-500/15 py-2 text-xs font-semibold active:scale-[0.99] cursor-pointer ${amberText}`}
            >
              <Volume2 className="h-4 w-4" /> Tap to hear the call
            </button>
          )}
        </div>
        </div>
      </div>
    )
  }

  // System PiP surface (call floating outside the app): the fullscreen
  // layouts below are designed for a phone-sized viewport — top bar, corner
  // preview anchored above the controls, speaker pill and large control rows
  // all overlap into a mess at PiP window size. Render a dedicated compact
  // surface instead. Everything here reuses the exact same stream refs
  // (the fullscreen refs: the call is not minimized while in system PiP) and
  // the exact same store handlers as the fullscreen/minimized buttons, and
  // the native PiP RemoteActions (mute/end) keep working alongside these.
  // The restore/minimize juggling on PiP enter/exit above is untouched.
  if (showCallScreen && nativePipActive) {
    const mainIsLocal = videoSwapped && Boolean(callLocalStream)
    const mainStream = mainIsLocal ? callLocalStream : callRemoteStream
    const pipIsRemote = videoSwapped && Boolean(callRemoteStream)
    const pipStream = pipIsRemote ? callRemoteStream : callLocalStream
    const mainMirrored = mainIsLocal && callCameraFacing === 'user'
    const pipMirrored = !pipIsRemote && callCameraFacing === 'user'

    if (viewIsVideo) {
      return (
        <div
          className="fixed inset-0 z-[115] overflow-hidden bg-black"
          role="dialog"
          aria-label="Video call (picture-in-picture)"
        >
          {mainStream && !(mainIsLocal && callIsCameraOff) ? (
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              muted
              className={`absolute inset-0 h-full w-full object-cover ${mainMirrored ? '-scale-x-100' : ''}`}
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0b0c0e] px-2">
              {mainIsLocal && callIsCameraOff ? (
                <>
                  <div className="flex h-14 w-14 items-center justify-center rounded-full border border-white/10 bg-white/5 text-zinc-300">
                    <VideoOff className="h-6 w-6" />
                  </div>
                  <p className="text-[11px] font-medium text-zinc-400">Your camera is off</p>
                </>
              ) : (
                <>
                  <PeerAvatarCircle
                    avatarUrl={peerAvatar}
                    peerName={peerName}
                    sizeClass="h-16 w-16"
                    textClass="text-xl"
                  />
                  <p className="max-w-full truncate text-[11px] font-semibold text-zinc-300">{peerName}</p>
                </>
              )}
            </div>
          )}

          {/* Compact self preview (display only; feed swap stays in fullscreen) */}
          {pipStream && !(!pipIsRemote && callIsCameraOff) && (
            <div className="pointer-events-none absolute right-2 top-12 z-10 h-14 w-10 overflow-hidden rounded-lg border border-white/25 bg-black shadow-md">
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className={`h-full w-full object-cover ${pipMirrored ? '-scale-x-100' : ''}`}
              />
            </div>
          )}

          {/* Top bar: name + status pill + speaker cycle */}
          <div className="absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-1.5 bg-gradient-to-b from-black/85 via-black/45 to-transparent p-2 pb-4">
            <div className="min-w-0">
              <p className="truncate text-[12px] font-bold leading-tight text-white">{peerName}</p>
              <div className="mt-0.5 inline-flex items-center gap-1.5 rounded-full bg-black/55 px-2 py-0.5">
                <span className={`h-1.5 w-1.5 rounded-full ${statusDotColor}`} />
                <span className="text-[11px] font-bold tabular-nums text-white">{statusLabel}</span>
                <CallSignalBars quality={callQuality} compact tone="dark" />
              </div>
            </div>
            <button
              type="button"
              onClick={cycleSpeakerModeForMiniBar}
              aria-label={`Speaker mode: ${speakerLabel}. Tap to switch`}
              title={`Speaker: ${speakerLabel}`}
              className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-amber-400/30 bg-black/55 text-[#facc15] transition active:scale-95"
            >
              <SpeakerMiniIcon className="h-4 w-4" />
            </button>
          </div>

          {audioBlocked && (
            <button
              type="button"
              onClick={playRemoteAudio}
              className="absolute left-1/2 top-16 z-20 flex -translate-x-1/2 cursor-pointer items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/25 px-2.5 py-1 text-[10px] font-bold text-[#facc15] active:scale-95"
            >
              <Volume2 className="h-3.5 w-3.5" /> Tap for audio
            </button>
          )}

          {/* Bottom controls: same handlers as the fullscreen row */}
          <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 via-black/55 to-transparent p-2 pt-5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleMute}
                className={`flex h-11 flex-1 cursor-pointer items-center justify-center rounded-xl border backdrop-blur-sm transition active:scale-95 ${
                  callIsMuted
                    ? 'border-rose-500/50 bg-rose-500/30 text-rose-200'
                    : 'border-white/20 bg-black/60 text-white'
                }`}
                aria-label={callIsMuted ? 'Unmute microphone' : 'Mute microphone'}
              >
                {callIsMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={toggleVideoCamera}
                disabled={!callLocalStream}
                className={`flex h-11 flex-1 cursor-pointer items-center justify-center rounded-xl border backdrop-blur-sm transition active:scale-95 disabled:opacity-45 ${
                  callIsCameraOff
                    ? 'border-rose-500/50 bg-rose-500/30 text-rose-200'
                    : 'border-white/20 bg-black/60 text-white'
                }`}
                aria-label={callIsCameraOff ? 'Turn camera on' : 'Turn camera off'}
              >
                {callIsCameraOff ? <VideoOff className="h-4 w-4" /> : <Video className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={endCall}
                className="flex h-11 flex-1 cursor-pointer items-center justify-center rounded-xl border border-rose-500/60 bg-rose-600 text-white transition active:scale-95"
                aria-label="End call"
              >
                <Phone className="h-4 w-4 rotate-[135deg]" />
              </button>
            </div>
          </div>
        </div>
      )
    }

    // Voice calls float a wide, short PiP window (16:9): one compact row —
    // avatar, name/timer, mute, end — instead of the full voice card.
    return (
      <div
        className="fixed inset-0 z-[115] flex flex-col justify-center bg-[#0b0c0e] px-3 py-2"
        role="dialog"
        aria-label="Voice call (picture-in-picture)"
      >
        <div className="flex items-center gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2.5">
              <PeerAvatarCircle
                avatarUrl={peerAvatar}
                peerName={peerName}
                sizeClass="h-10 w-10 shrink-0"
                textClass="text-sm"
              />
              <div className="min-w-0">
                <p className="truncate text-[13px] font-bold leading-tight text-white">{peerName}</p>
                <p className="text-[11px] tabular-nums text-zinc-400">
                  {timerReady ? formattedTimer : statusLabel}
                  {callIsMuted ? ' · Muted' : ''}
                </p>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={toggleMute}
            className={`flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full border transition active:scale-95 ${
              callIsMuted
                ? 'border-rose-500/50 bg-rose-500/30 text-rose-200'
                : 'border-white/20 bg-white/10 text-white'
            }`}
            aria-label={callIsMuted ? 'Unmute microphone' : 'Mute microphone'}
          >
            {callIsMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={endCall}
            className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-rose-500/60 bg-rose-600 text-white transition active:scale-95"
            aria-label="End call"
          >
            <Phone className="h-4 w-4 rotate-[135deg]" />
          </button>
        </div>
        {audioBlocked && (
          <button
            type="button"
            onClick={playRemoteAudio}
            className="mt-1.5 flex cursor-pointer items-center justify-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/20 py-1 text-[10px] font-bold text-[#facc15] active:scale-[0.99]"
          >
            <Volume2 className="h-3 w-3" /> Tap for audio
          </button>
        )}
      </div>
    )
  }

  // Video calls are edge-to-edge on phones (like a normal mobile call app):
  // the remote feed fills the screen, controls float on top and respect the
  // safe areas. Voice calls keep the compact card below.
  if (viewIsVideo) {
    const mainIsLocal = videoSwapped && Boolean(callLocalStream)
    const mainStream = mainIsLocal ? callLocalStream : callRemoteStream
    const pipIsRemote = videoSwapped && Boolean(callRemoteStream)
    const pipStream = pipIsRemote ? callRemoteStream : callLocalStream
    const mainMirrored = mainIsLocal && callCameraFacing === 'user'
    const pipMirrored = !pipIsRemote && callCameraFacing === 'user'
    const canSwapFeeds = Boolean(showCallScreen && callRemoteStream && callLocalStream)

    return (
      <div
        className={`fixed inset-0 z-[115] bg-black ${backdropMotionClass(callPresence.isClosing)}`}
        role="dialog"
        aria-modal="true"
        aria-label="Active video call"
      >
        <div
          className="absolute inset-0"
          onClick={() => {
            if (showCallScreen && !viewIsCallerRinging && !audioBlocked) {
              setControlsHidden((prev) => !prev)
            }
          }}
        >
          {showCallScreen && mainStream && !(mainIsLocal && callIsCameraOff) ? (
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              muted
              className={`h-full w-full bg-zinc-900 object-cover ${mainMirrored ? '-scale-x-100' : ''}`}
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#0b0c0e]">
              {mainIsLocal && callIsCameraOff ? (
                <>
                  <div className="flex h-24 w-24 items-center justify-center rounded-full border border-white/10 bg-white/5 text-zinc-300">
                    <VideoOff className="h-10 w-10" />
                  </div>
                  <p className="text-xs font-medium text-zinc-400">Your camera is off</p>
                </>
              ) : (
                <div className="h-32 w-32 overflow-hidden rounded-full">
                  <PeerAvatarCircle
                    avatarUrl={peerAvatar}
                    peerName={peerName}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {audioBlocked && (
          <button
            type="button"
            onClick={playRemoteAudio}
            className="absolute left-1/2 top-[max(5.75rem,calc(env(safe-area-inset-top,0px)+5rem))] z-10 flex -translate-x-1/2 items-center gap-2 rounded-full border border-amber-400/40 bg-amber-500/20 px-4 py-2 text-[13px] font-semibold text-[#facc15] backdrop-blur-sm active:scale-95"
          >
            <Volume2 className="h-4 w-4" /> Tap to hear the call
          </button>
        )}

        {/* Top bar: peer name + duration over a readable gradient */}
        <div
          className={`absolute inset-x-0 top-0 bg-gradient-to-b from-black/80 via-black/40 to-transparent px-4 pb-12 pt-[max(0.9rem,env(safe-area-inset-top,0px))] transition-opacity duration-200 ${
            controlsHidden ? 'pointer-events-none opacity-0' : 'opacity-100'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="h-10 w-10 shrink-0 overflow-hidden rounded-full border border-white/30 shadow-lg">
                <PeerAvatarCircle
                  avatarUrl={peerAvatar}
                  peerName={peerName}
                  sizeClass="h-full w-full"
                  textClass="text-sm"
                />
              </div>
              <div className="min-w-0">
              <p className="truncate text-[18px] font-bold leading-tight text-white drop-shadow-xs">{peerName}</p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/55 px-3 py-1 backdrop-blur-md">
                  <span className={`h-2 w-2 rounded-full animate-pulse ${statusDotColor}`} />
                  <span className="text-sm sm:text-base font-bold tabular-nums tracking-tight text-white">
                    {statusLabel}
                  </span>
                </span>
                <span className="inline-flex items-center rounded-full border border-white/15 bg-black/50 px-2.5 py-1 backdrop-blur-md">
                  <CallSignalBars quality={callQuality} showLabel tone="dark" />
                </span>
                {callIsMuted && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/30 border border-rose-400/30 px-2.5 py-1 text-[11px] font-semibold text-rose-200 backdrop-blur-md">
                    <MicOff className="h-3 w-3" /> Muted
                  </span>
                )}
                {callIsCameraOff && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-zinc-200 backdrop-blur-md">
                    <VideoOff className="h-3 w-3" /> Cam off
                  </span>
                )}
              </div>
              </div>
            </div>
          <div className="flex shrink-0 items-center gap-2">
              {showCallScreen && (
                <button
                  type="button"
                  onClick={minimizeCall}
                  className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white backdrop-blur-sm transition active:scale-95 cursor-pointer"
                  aria-label="Minimize call to PiP"
                  title="Minimize (Picture-in-Picture)"
                >
                  <Minimize2 className="h-4.5 w-4.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Corner PiP preview (tap to swap local/remote feed when both exist) */}
        {showCallScreen && pipStream && (
          <button
            type="button"
            onClick={() => {
              if (canSwapFeeds) setVideoSwapped((prev) => !prev)
            }}
            disabled={!canSwapFeeds}
            aria-label={canSwapFeeds ? 'Swap camera view' : 'Local camera preview'}
            className={`call-video-preview absolute right-4 aspect-[3/4] w-24 overflow-hidden rounded-2xl border border-white/25 bg-black shadow-2xl ring-1 ring-white/30 transition-all sm:w-32 ${
              canSwapFeeds ? 'cursor-pointer active:scale-95' : 'cursor-default'
            } ${
              controlsHidden
                ? 'bottom-[max(1.5rem,env(safe-area-inset-bottom,0px))]'
                : 'bottom-[calc(env(safe-area-inset-bottom,0px)_+_12.5rem)]'
            }`}
          >
            {!pipIsRemote && callIsCameraOff ? (
              <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-zinc-900 text-zinc-400">
                <VideoOff className="h-5 w-5" />
                <span className="text-[10px] font-medium">Off</span>
              </div>
            ) : (
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className={`h-full w-full object-cover ${pipMirrored ? '-scale-x-100' : ''}`}
              />
            )}
          </button>
        )}

        {/* Bottom controls over a gradient, above the gesture bar */}
        <div
          className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-4 pt-16 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] transition-opacity duration-200 ${
            controlsHidden ? 'pointer-events-none opacity-0' : 'opacity-100'
          }`}
        >
          <div className="flex flex-col items-center gap-4">
            <SpeakerSwitch
              mode={callSpeakerMode}
              onChange={setSpeakerMode}
              headsetInfo={callHeadsetInfo}
              variant="overlay"
            />
            <div className="flex items-start justify-center gap-4 sm:gap-6">
              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleMute}
                  className={`flex h-14 w-14 sm:h-16 sm:w-16 shrink-0 items-center justify-center rounded-full border backdrop-blur-sm transition active:scale-95 cursor-pointer ${
                    callIsMuted
                      ? 'border-rose-500/50 bg-rose-500/30 text-rose-200'
                      : 'border-white/25 bg-white/12 text-white'
                  }`}
                  aria-label={callIsMuted ? 'Unmute microphone' : 'Mute microphone'}
                >
                  {callIsMuted ? <MicOff className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
                </button>
                <span className="text-[11px] font-semibold text-white/80">
                  {callIsMuted ? 'Unmute' : 'Mute'}
                </span>
              </div>

              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleVideoCamera}
                  disabled={!callLocalStream}
                  className={`flex h-14 w-14 sm:h-16 sm:w-16 shrink-0 items-center justify-center rounded-full border backdrop-blur-sm transition active:scale-95 cursor-pointer disabled:opacity-45 ${
                    callIsCameraOff
                      ? 'border-rose-500/50 bg-rose-500/30 text-rose-200'
                      : 'border-white/25 bg-white/12 text-white'
                  }`}
                  aria-label={callIsCameraOff ? 'Turn camera on' : 'Turn camera off'}
                >
                  {callIsCameraOff ? <VideoOff className="h-6 w-6" /> : <Video className="h-6 w-6" />}
                </button>
                <span className="text-[11px] font-semibold text-white/80">
                  {callIsCameraOff ? 'Cam on' : 'Camera'}
                </span>
              </div>

              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCameraSwitch}
                  disabled={!callLocalStream || switchingCamera}
                  className="flex h-14 w-14 sm:h-16 sm:w-16 shrink-0 items-center justify-center rounded-full border border-white/25 bg-white/12 text-white backdrop-blur-sm transition active:scale-95 cursor-pointer disabled:opacity-45"
                  aria-label="Switch front or back camera"
                >
                  <SwitchCamera className={`h-6 w-6 ${switchingCamera ? 'animate-pulse' : ''}`} />
                </button>
                <span className="text-[11px] font-semibold text-white/80">Flip</span>
              </div>

              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={endCall}
                  className="flex h-14 w-14 sm:h-16 sm:w-16 shrink-0 items-center justify-center rounded-full border border-rose-500/60 bg-rose-600 text-white shadow-[0_0_24px_rgba(239,68,68,0.45)] transition active:scale-95 cursor-pointer"
                  aria-label="End call"
                >
                  <Phone className="h-6 w-6 rotate-[135deg]" />
                </button>
                <span className="text-[11px] font-semibold text-rose-300">End</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      className={`call-voice fixed inset-0 z-[115] flex flex-col ${isLight ? 'bg-[#f6f7f9] bg-[radial-gradient(ellipse_at_top,_rgba(217,119,6,0.10),_transparent_55%),radial-gradient(circle_at_center,_rgba(217,119,6,0.05),_transparent_62%)]' : 'bg-[#0b0c0e] bg-[radial-gradient(ellipse_at_top,_rgba(250,204,21,0.10),_transparent_55%),radial-gradient(circle_at_center,_rgba(250,204,21,0.05),_transparent_62%)]'} pt-[max(0.75rem,env(safe-area-inset-top,0px))] pb-[max(1rem,env(safe-area-inset-bottom,0px))] ${backdropMotionClass(callPresence.isClosing)}`}
      role="dialog"
      aria-modal="true"
      aria-label="Active call"
    >
      <div
        className={`flex min-h-0 flex-1 flex-col ${modalMotionClass(callPresence.isClosing)}`}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3 sm:py-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`h-10 w-10 shrink-0 rounded-2xl border flex items-center justify-center ${isLight ? 'border-slate-200 bg-slate-50' : 'border-white/10 bg-white/5'}`}>
              <Phone className={`h-5 w-5 ${amberText}`} />
            </div>
            <div className="min-w-0">
              <p className={`text-[11px] font-semibold uppercase tracking-wider truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                {viewIsCallerRinging ? 'Calling…' : 'Voice Call'}
              </p>
              <div className="flex items-center gap-2">
                <p className={`text-base sm:text-lg font-bold truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>{peerName}</p>
                <CallSignalBars quality={callQuality} compact />
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {showCallScreen && (
              <button
                type="button"
                onClick={minimizeCall}
                className={`h-11 w-11 rounded-full border flex items-center justify-center active:scale-95 transition cursor-pointer ${isLight ? 'border-slate-200 text-slate-600 hover:bg-slate-100' : 'border-white/10 text-zinc-200 hover:bg-white/10'}`}
                aria-label="Minimize call"
                title="Minimize"
              >
                <Minimize2 className="h-4.5 w-4.5" />
              </button>
            )}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          <div className="call-voice-body flex min-h-full flex-col items-center justify-center py-5 sm:py-7 px-4 sm:px-6">
          {/* Peer avatar + live connection indicator */}
          <div className="call-voice-avatar relative w-full aspect-square max-w-[190px] sm:max-w-[220px] mx-auto mb-4 sm:mb-5">
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute -inset-5 rounded-full blur-2xl ${
                isLight ? 'bg-amber-300/25' : 'bg-amber-400/[0.12]'
              }`}
            />
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute -inset-2.5 rounded-full border ${
                isLight ? 'border-amber-500/25 bg-amber-500/[0.03]' : 'border-amber-400/20 bg-amber-400/[0.03]'
              }`}
            />
            <div className={`relative z-10 h-full w-full overflow-hidden rounded-full ${
              isLight ? 'shadow-[0_20px_44px_-16px_rgba(15,23,42,0.22)]' : 'shadow-2xl shadow-black/50'
            }`}>
              <PeerAvatarCircle
                avatarUrl={peerAvatar}
                peerName={peerName}
                sizeClass="w-full h-full"
                textClass="text-5xl"
              />
            </div>

            <div className={`absolute right-1 bottom-1 flex h-8 w-8 items-center justify-center rounded-full border ${isLight ? 'border-slate-200 bg-white' : 'border-white/10 bg-[#090a0c]'}`}>
              <div className={`h-2.5 w-2.5 rounded-full animate-pulse ${statusDotColor}`} />
            </div>
          </div>

          <div className="call-voice-status text-center mb-5 sm:mb-6 flex flex-col items-center gap-2">
            <p className={`font-black tracking-tight tabular-nums ${
              timerReady
                ? `text-3xl sm:text-4xl ${isLight ? 'text-slate-900' : 'text-white'}`
                : `text-2xl sm:text-3xl ${isLight ? 'text-amber-600' : 'text-amber-300'}`
            }`}>
              {timerReady ? formattedTimer : statusLabel}
            </p>
            <div className={`inline-flex flex-wrap items-center justify-center gap-2.5 rounded-full border px-3.5 py-1.5 ${isLight ? 'border-slate-200 bg-slate-50' : 'border-white/10 bg-white/[0.04]'}`}>
              <span className={`text-xs font-medium tracking-wide ${
                viewIsReconnecting
                  ? (isLight ? 'text-amber-600' : 'text-amber-400')
                  : (isLight ? 'text-slate-600' : 'text-zinc-300')
              }`}>
                {statusDetailText}
              </span>
              <span className={`h-3 w-px ${isLight ? 'bg-slate-200' : 'bg-white/15'}`} aria-hidden="true" />
              <CallSignalBars quality={callQuality} showLabel />
            </div>
            {callIsMuted && (
              <span className={`mt-1 inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/15 px-3 py-1 text-xs font-semibold ${isLight ? 'text-rose-600' : 'text-rose-300'}`}>
                <MicOff className="h-3.5 w-3.5" /> Mic muted
              </span>
            )}
            {audioBlocked && (
              <button
                type="button"
                onClick={playRemoteAudio}
                className={`mt-2 inline-flex items-center gap-2 rounded-full border border-amber-400/40 bg-amber-500/20 px-4 py-2.5 text-[13px] font-semibold active:scale-95 ${amberText}`}
              >
                <Volume2 className="h-4 w-4" /> Tap to hear the call
              </button>
            )}
          </div>

          {/* Controls */}
          <div className="call-voice-actions flex w-full flex-col items-center gap-5 px-2 pb-2">
            <SpeakerSwitch
              mode={callSpeakerMode}
              onChange={setSpeakerMode}
              headsetInfo={callHeadsetInfo}
              variant="card"
            />
            <div className={`flex items-start justify-center gap-6 sm:gap-8 rounded-full border backdrop-blur-md px-6 py-3 ${isLight ? 'border-slate-200 bg-white/70 shadow-sm' : 'border-white/10 bg-white/[0.06]'}`}>
              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleMute}
                  className={`h-16 w-16 shrink-0 rounded-full border flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
                    callIsMuted
                      ? 'bg-rose-500/20 border-rose-500/50 text-rose-400'
                      : isLight
                        ? 'bg-white border-slate-200 text-slate-700 shadow-sm hover:bg-slate-100'
                        : 'bg-white/8 border-white/15 text-white hover:bg-white/15'
                  }`}
                  title={callIsMuted ? 'Unmute microphone' : 'Mute microphone'}
                  aria-label={callIsMuted ? 'Unmute microphone' : 'Mute microphone'}
                >
                  {callIsMuted ? (
                    <MicOff className="h-6 w-6 text-rose-400" />
                  ) : (
                    <Mic className={`h-6 w-6 ${isLight ? 'text-slate-700' : 'text-white'}`} />
                  )}
                </button>
                <span className={`text-xs font-medium ${isLight ? 'text-slate-500' : 'text-zinc-300'}`}>
                  {callIsMuted ? 'Unmute' : 'Mute'}
                </span>
              </div>
              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={endCall}
                  className="h-16 w-16 shrink-0 rounded-full border border-rose-500/50 bg-rose-600 flex items-center justify-center text-white shadow-[0_0_24px_rgba(239,68,68,0.4)] transition-all hover:bg-rose-500 active:scale-95 cursor-pointer"
                  title="End call"
                  aria-label="End call"
                >
                  <Phone className="h-6 w-6 rotate-[135deg]" />
                </button>
                <span className="text-xs font-medium text-rose-400">End</span>
              </div>
            </div>
          </div>
          </div>
        </div>
      </div>
    </div>
  )
}
