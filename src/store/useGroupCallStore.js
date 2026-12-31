// Mesh group-call store — additive alongside the 1:1 call flow in
// useChatStore (which is untouched). Every joined pair of participants
// holds its own RTCPeerConnection; this store relays per-pair SDP/ICE/media
// signals through the group-call backend endpoints and polls session state
// as the fallback (broadcast hints land in the chat store's watcher).
//
// Offerer rule: for the initial negotiation the lower user id offers
// (see groupCallHelpers.isGroupCallOfferer), so glare cannot happen.
// Renegotiation after a local track change is initiated by the side that
// changed its tracks, only while its peer connection is stable.
import { create } from 'zustand'
import { requestCapture } from '../utils/appPermissions'
import { isPermissionError } from '../utils/permissionRecovery'
import { apiFetch } from '../utils/apiFetch'
import { useChatStore } from './useChatStore'
import { resolveMediaUrl } from '../config'
import { sameId } from '../utils/ids'
import { triggerHaptic } from '../utils/haptics'
import { startNativeCallAudio, stopNativeCallAudio } from '../utils/callAudio'
import { setNativeCallLockScreenMode } from '../utils/callNative'
import { CALL_AUDIO_CONSTRAINTS, applyCallAudioBitrate, applyLowDataAudioSdp } from '../utils/callAudioProfile'
import {
  CALL_ICE_DISCONNECTED_GRACE_MS,
  CALL_ICE_RESTART_MAX_ATTEMPTS,
  GROUP_VIDEO_MAX_BITRATE,
  applyCallVideoBitrate,
  iceRestartRetryDelayMs,
  resolveEffectiveCallState,
  sanitizeRemoteSdp,
} from '../utils/callReliability'
import {
  startIncomingRingtone,
  stopAllCallSounds,
  stopIncomingRingtone,
  stopOutgoingRingback,
  unlockSounds,
} from '../utils/sounds'
import {
  canInviteToGroupCall,
  extractGroupInvites,
  groupCallMaxParticipants,
  isGroupCallOfferer,
} from '../utils/groupCallHelpers'

const peers = new Map()
let localStream = null
let pollTimer = null
let pollWake = null
let sessionSeq = 0
let outgoingRinging = false

const wakeGroupPollLoop = () => {
  if (typeof pollWake === 'function') pollWake()
}

const waitForGroupPollTick = (ms) => new Promise((resolve) => {
  const timer = setTimeout(() => { pollWake = null; resolve() }, ms)
  pollWake = () => { clearTimeout(timer); pollWake = null; resolve() }
})

const createGroupIceBatcher = (sendBatch) => {
  let queue = []
  let timer = null
  let inFlight = false
  let retries = 0
  let disposed = false

  const schedule = (delay) => {
    if (disposed || timer) return
    timer = setTimeout(() => { timer = null; flush() }, delay)
  }

  const flush = async () => {
    if (timer) { clearTimeout(timer); timer = null }
    if (disposed || inFlight || !queue.length) return
    inFlight = true
    const batch = queue.splice(0, 50)
    let ok = false
    try {
      ok = await sendBatch(batch)
    } catch {
      ok = false
    } finally {
      inFlight = false
    }
    if (disposed) return
    if (ok) {
      retries = 0
      if (queue.length) schedule(120)
      return
    }
    if (retries < 5) {
      retries += 1
      queue.unshift(...batch)
      schedule(Math.min(600 * retries, 4000))
    } else {
      retries = 0
    }
  }

  return {
    add: (candidateJson) => {
      if (disposed || !candidateJson) return
      if (queue.length >= 100) queue.shift()
      queue.push(candidateJson)
      schedule(120)
    },
    flush,
    dispose: () => {
      disposed = true
      if (timer) { clearTimeout(timer); timer = null }
      queue.length = 0
      retries = 0
    },
  }
}

function chatAuth() {
  const state = useChatStore.getState()
  return { token: state.chatToken, userId: state.chatUser?.id }
}

async function groupCallApi(roomId, path, options = {}) {
  const { token } = chatAuth()
  return apiFetch(`/chat/rooms/${roomId}/group-call${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
  })
}

async function acquireGroupMedia(callType) {
  const videoConstraints = callType === 'video'
    ? {
        facingMode: { ideal: 'user' },
        width: { ideal: 640, max: 1280 },
        height: { ideal: 480, max: 720 },
        frameRate: { ideal: 15, max: 24 },
      }
    : false
  const seq = sessionSeq
  const isCurrent = () => seq === sessionSeq && !useChatStore.getState().activeCall
  const audioOnly = async () => {
    try {
      return await requestCapture({ audio: { ...CALL_AUDIO_CONSTRAINTS }, video: false }, { isCurrent })
    } catch (err) {
      if (isPermissionError(err) || !isCurrent()) throw err
      return requestCapture({ audio: true, video: false }, { isCurrent })
    }
  }
  if (!videoConstraints) return audioOnly()
  try {
    return await requestCapture({
      audio: { ...CALL_AUDIO_CONSTRAINTS },
      video: videoConstraints,
    }, { isCurrent, audioOnly })
  } catch (err) {
    // Keep the automatic audio fallback for unavailable cameras. When
    // access was denied, only the dialog's audio-only action can do this.
    if (isPermissionError(err) || !isCurrent()) throw err
    return audioOnly()
  }
}

function startGroupNativeAudio(isVideo, session, muted) {
  try {
    const chatState = useChatStore.getState()
    const groupConv = session?.roomId
      ? (chatState.conversations || []).find((c) => sameId(c.id, session.roomId))
      : null
    const rawGroupAvatar = groupConv?.contact_avatar || groupConv?.avatar || ''
    startNativeCallAudio({
      video: Boolean(isVideo),
      speakerMode: chatState.callSpeakerMode,
      manual: false,
      peerName: session?.groupName || 'Group call',
      peerAvatar: rawGroupAvatar ? resolveMediaUrl(rawGroupAvatar) : '',
      muted: Boolean(muted),
      callState: 'active',
      isGroup: true,
      connectedAt: session?.startedAt || Date.now(),
    })
      .then((payload) => {
        try { useChatStore.getState().applyNativeAudioRoutesPayload?.(payload) } catch {}
      })
      .catch(() => {})
  } catch {}
}

function stopGroupMediaTracks() {
  try { localStream?.getTracks().forEach((t) => { try { t.stop() } catch {} }) } catch {}
  localStream = null
}

async function resolveIceServers() {
  try {
    const servers = await useChatStore.getState().fetchCallIceServers()
    if (Array.isArray(servers) && servers.length) return servers
  } catch {}
  return useChatStore.getState()._callStunServers || []
}

function normalizeParticipants(serverList, selfId, get) {
  const prev = new Map((get().participants || []).map((p) => [String(p.userId), p]))
  const state = get()
  return (Array.isArray(serverList) ? serverList : []).map((p) => {
    const userId = p.user_id ?? p.userId
    const known = prev.get(String(userId))
    const isSelf = sameId(userId, selfId)
    return {
      userId,
      name: p.name || known?.name || 'Member',
      username: p.username || known?.username || '',
      avatar: p.avatar ?? known?.avatar ?? null,
      state: p.state || known?.state || 'invited',
      audioOn: isSelf ? !state.isMuted : (known?.audioOn ?? true),
      videoOn: isSelf ? state.isVideoOn : (known?.videoOn ?? true),
    }
  })
}

export const useGroupCallStore = create((set, get) => {
  const syncRemoteStreams = () => {
    const streams = {}
    for (const [userId, entry] of peers.entries()) {
      if (entry.remoteStream.getTracks().length) streams[userId] = entry.remoteStream
    }
    set({ remoteStreams: streams })
  }

  const sendSignal = async (toUserId, kind, payload) => {
    const session = get().session
    if (!session) return
    const body = { to_user_id: toUserId, kind, payload: typeof payload === 'string' ? payload : JSON.stringify(payload) }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await groupCallApi(session.roomId, `/${session.groupCallId}/signal`, {
          method: 'POST',
          body: JSON.stringify(body),
          timeoutMs: 8000,
        })
        if (res.ok) return
      } catch {}
      if (attempt === 0) await new Promise((r) => setTimeout(r, 700))
    }
  }

  const sendMediaState = (toUserId) => {
    const state = get()
    sendSignal(toUserId, 'media', {
      audio: !state.isMuted,
      video: Boolean(localStream?.getVideoTracks().length) && state.isVideoOn,
    }).catch(() => {})
  }

  const sendIceBatch = async (toUserId, candidates) => {
    const session = get().session
    if (!session || !Array.isArray(candidates) || !candidates.length) return false
    try {
      const res = await groupCallApi(session.roomId, `/${session.groupCallId}/signal`, {
        method: 'POST',
        body: JSON.stringify({ to_user_id: toUserId, kind: 'ice', candidates }),
        timeoutMs: 10000,
      })
      return res.ok
    } catch {
      return false
    }
  }

  const clearEntryTimers = (entry) => {
    if (!entry) return
    if (entry.disconnectTimer) { clearTimeout(entry.disconnectTimer); entry.disconnectTimer = null }
    if (entry.restartTimer) { clearTimeout(entry.restartTimer); entry.restartTimer = null }
  }

  const renegotiate = async (userId, entry, { iceRestart = false } = {}) => {
    const pc = entry?.pc
    if (!pc || pc.signalingState !== 'stable' || entry.makingOffer) {
      if (entry && !iceRestart) entry.needsRenegotiation = true
      return false
    }
    entry.makingOffer = true
    try {
      // Tracks must be added BEFORE createOffer or the offer carries no
      // media at all (the peer would connect but hear/see nothing).
      addLocalTracks(entry)
      if (iceRestart && typeof pc.restartIce === 'function') pc.restartIce()
      const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined)
      const sdp = applyLowDataAudioSdp(offer.sdp)
      await pc.setLocalDescription({ type: offer.type, sdp })
      await applyCallAudioBitrate(pc).catch(() => {})
      if (localStream?.getVideoTracks?.().length) {
        await applyCallVideoBitrate(pc, GROUP_VIDEO_MAX_BITRATE).catch(() => {})
      }
      entry.offerSentAt = Date.now()
      await sendSignal(userId, 'offer', sdp)
      if (iceRestart) entry.iceBatcher?.flush?.()
      return true
    } catch {
      return false
    } finally {
      entry.makingOffer = false
    }
  }

  const flushIceQueue = (entry) => {
    const pending = entry.iceQueue.splice(0, entry.iceQueue.length)
    for (const candidate of pending) {
      entry.pc.addIceCandidate(candidate).catch(() => {})
    }
  }

  const addLocalTracks = (entry) => {
    if (!localStream || entry.tracksAdded) return
    localStream.getTracks().forEach((track) => {
      try { entry.pc.addTrack(track, localStream) } catch {}
    })
    entry.tracksAdded = true
  }

  const ensurePeer = (userId) => {
    const key = String(userId)
    let entry = peers.get(key)
    if (entry) return entry
    const iceServers = get().iceServers || []
    const pc = new RTCPeerConnection({
      iceServers: iceServers.length ? iceServers : undefined,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    })
    entry = {
      pc,
      remoteStream: new MediaStream(),
      iceQueue: [],
      appliedCandidates: new Set(),
      iceBatcher: createGroupIceBatcher((batch) => sendIceBatch(userId, batch)),
      pendingOffer: null,
      makingOffer: false,
      needsRenegotiation: false,
      tracksAdded: false,
      dead: false,
      restartAttempts: 0,
      disconnectTimer: null,
      restartTimer: null,
      offerSentAt: 0,
      answerSentAt: 0,
    }
    peers.set(key, entry)
    const attemptPeerIceRestart = () => {
      if (entry.dead || !get().session) return
      const { userId: selfId } = chatAuth()
      if (!isGroupCallOfferer(selfId, userId)) return
      if (entry.restartAttempts >= CALL_ICE_RESTART_MAX_ATTEMPTS) {
        entry.dead = true
        clearEntryTimers(entry)
        entry.iceBatcher?.dispose?.()
        syncRemoteStreams()
        return
      }
      entry.restartAttempts += 1
      entry.appliedCandidates.clear()
      renegotiate(userId, entry, { iceRestart: true }).then((ok) => {
        if (ok || entry.dead) return
        const curState = resolveEffectiveCallState(pc.connectionState, pc.iceConnectionState)
        if ((curState === 'failed' || curState === 'disconnected') && entry.restartAttempts < CALL_ICE_RESTART_MAX_ATTEMPTS) {
          if (entry.restartTimer) clearTimeout(entry.restartTimer)
          entry.restartTimer = setTimeout(() => {
            entry.restartTimer = null
            attemptPeerIceRestart()
          }, iceRestartRetryDelayMs(entry.restartAttempts))
        }
      }).catch(() => {})
    }
    pc.ontrack = (event) => {
      const stream = event.streams?.[0]
      const tracks = stream ? event.streams[0].getTracks() : [event.track]
      tracks.forEach((track) => {
        if (!entry.remoteStream.getTracks().includes(track)) entry.remoteStream.addTrack(track)
      })
      syncRemoteStreams()
    }
    pc.onicecandidate = (event) => {
      if (event.candidate) entry.iceBatcher.add(JSON.stringify(event.candidate.toJSON()))
    }
    const handlePeerState = () => {
      const effState = resolveEffectiveCallState(pc.connectionState, pc.iceConnectionState)
      if (effState === 'connected') {
        clearEntryTimers(entry)
        entry.restartAttempts = 0
        return
      }
      if (effState === 'disconnected') {
        if (!entry.disconnectTimer) {
          entry.disconnectTimer = setTimeout(() => {
            entry.disconnectTimer = null
            const curState = resolveEffectiveCallState(pc.connectionState, pc.iceConnectionState)
            if (curState === 'disconnected') attemptPeerIceRestart()
          }, CALL_ICE_DISCONNECTED_GRACE_MS)
        }
        return
      }
      if (effState === 'failed') {
        if (entry.disconnectTimer) { clearTimeout(entry.disconnectTimer); entry.disconnectTimer = null }
        const { userId: selfId } = chatAuth()
        if (isGroupCallOfferer(selfId, userId)) {
          attemptPeerIceRestart()
        }
        return
      }
      if (effState === 'closed') {
        entry.dead = true
        clearEntryTimers(entry)
        entry.iceBatcher?.dispose?.()
        syncRemoteStreams()
      }
    }
    pc.onconnectionstatechange = handlePeerState
    pc.oniceconnectionstatechange = handlePeerState
    pc.onsignalingstatechange = () => {
      if (pc.signalingState !== 'stable') return
      if (entry.pendingOffer) {
        const pending = entry.pendingOffer
        entry.pendingOffer = null
        answerOffer(userId, pending).catch(() => {})
      } else if (entry.needsRenegotiation) {
        entry.needsRenegotiation = false
        renegotiate(userId, entry).catch(() => {})
      }
    }
    return entry
  }

  const makeOffer = async (userId) => {
    const entry = ensurePeer(userId)
    if (entry.dead) return
    await renegotiate(userId, entry)
  }

  const answerOffer = async (userId, sdp) => {
    const entry = ensurePeer(userId)
    if (entry.dead) return
    if (entry.pc.signalingState !== 'stable') {
      entry.pendingOffer = sdp
      return
    }
    try {
      await entry.pc.setRemoteDescription({ type: 'offer', sdp: sanitizeRemoteSdp(sdp) })
      addLocalTracks(entry)
      flushIceQueue(entry)
      const answer = await entry.pc.createAnswer()
      const answerSdp = applyLowDataAudioSdp(answer.sdp)
      await entry.pc.setLocalDescription({ type: 'answer', sdp: answerSdp })
      await applyCallAudioBitrate(entry.pc).catch(() => {})
      if (localStream?.getVideoTracks?.().length) {
        await applyCallVideoBitrate(entry.pc, GROUP_VIDEO_MAX_BITRATE).catch(() => {})
      }
      entry.answerSentAt = Date.now()
      await sendSignal(userId, 'answer', answerSdp)
      sendMediaState(userId)
    } catch {}
  }

  const applyAnswer = async (userId, sdp) => {
    const entry = peers.get(String(userId))
    if (!entry || entry.dead) return
    try {
      if (entry.pc.signalingState === 'have-local-offer') {
        await entry.pc.setRemoteDescription({ type: 'answer', sdp: sanitizeRemoteSdp(sdp) })
        flushIceQueue(entry)
        sendMediaState(userId)
        if (entry.needsRenegotiation) {
          entry.needsRenegotiation = false
          renegotiate(userId, entry).catch(() => {})
        }
      }
    } catch {}
  }

  const handleIce = (userId, payload) => {
    let candidate
    try { candidate = JSON.parse(payload) } catch { return }
    if (!candidate || typeof candidate !== 'object' || !candidate.candidate) return
    const entry = ensurePeer(userId)
    if (entry.dead) return
    const key = typeof payload === 'string' ? payload : JSON.stringify(candidate)
    if (entry.appliedCandidates.has(key)) return
    if (entry.appliedCandidates.size >= 300) {
      const oldest = entry.appliedCandidates.values().next().value
      if (oldest !== undefined) entry.appliedCandidates.delete(oldest)
    }
    entry.appliedCandidates.add(key)
    if (entry.pc.remoteDescription) {
      entry.pc.addIceCandidate(candidate).catch(() => {})
    } else {
      if (entry.iceQueue.length >= 100) entry.iceQueue.shift()
      entry.iceQueue.push(candidate)
    }
  }

  const handleMedia = (userId, payload) => {
    let media
    try { media = JSON.parse(payload) } catch { return }
    if (!media || typeof media !== 'object') return
    set((s) => ({
      participants: s.participants.map((p) => (
        sameId(p.userId, userId)
          ? { ...p, audioOn: media.audio !== false, videoOn: media.video === true }
          : p
      )),
    }))
  }

  const handleSignal = (signal) => {
    const { userId } = chatAuth()
    if (!sameId(signal.to_user_id, userId)) return
    const fromUserId = signal.from_user_id
    // Drop stray signals from people who are not currently joined (e.g. an
    // offer relayed just before its sender left) instead of reviving a
    // peer connection for someone who is no longer in the call.
    const sender = get().participants.find((p) => sameId(p.userId, fromUserId))
    if (!sender || sender.state !== 'joined') return
    if (signal.kind === 'offer') {
      answerOffer(fromUserId, signal.payload).catch(() => {})
    } else if (signal.kind === 'answer') {
      applyAnswer(fromUserId, signal.payload).catch(() => {})
    } else if (signal.kind === 'ice') {
      handleIce(fromUserId, signal.payload)
    } else if (signal.kind === 'media') {
      handleMedia(fromUserId, signal.payload)
    }
  }

  const teardownPeer = (userId) => {
    const key = String(userId)
    const entry = peers.get(key)
    if (!entry) return
    clearEntryTimers(entry)
    entry.iceBatcher?.dispose?.()
    try {
      entry.pc.onicecandidate = null
      entry.pc.ontrack = null
      entry.pc.onconnectionstatechange = null
      entry.pc.oniceconnectionstatechange = null
      entry.pc.onsignalingstatechange = null
      entry.pc.close()
    } catch {}
    peers.delete(key)
    syncRemoteStreams()
  }

  const processParticipants = (serverList) => {
    const { userId: selfId } = chatAuth()
    const merged = normalizeParticipants(serverList, selfId, get)
    const joinedOthers = merged.filter((p) => p.state === 'joined' && !sameId(p.userId, selfId))

    // Newly joined peers: the lower id offers (existing members offer to a
    // higher-id joiner; a lower-id joiner offers to everyone above them).
    for (const peer of joinedOthers) {
      const existing = peers.get(String(peer.userId))
      if (existing && !existing.dead) continue
      if (existing?.dead) teardownPeer(peer.userId)
      if (isGroupCallOfferer(selfId, peer.userId)) {
        makeOffer(peer.userId).catch(() => {})
      }
    }
    // Lost-signal recovery: if we offered a while ago but no answer ever
    // landed (or our answer never reached the offerer), retry instead of
    // leaving the pair parked in "connecting" forever.
    const nowMs = Date.now()
    for (const peer of joinedOthers) {
      const entry = peers.get(String(peer.userId))
      if (!entry || entry.dead) continue
      if (isGroupCallOfferer(selfId, peer.userId)) {
        if (!entry.pc.remoteDescription && entry.offerSentAt && nowMs - entry.offerSentAt > 6000) {
          teardownPeer(peer.userId)
          makeOffer(peer.userId).catch(() => {})
        }
      } else if (entry.answerSentAt && entry.pc.remoteDescription
        && entry.pc.connectionState !== 'connected' && entry.pc.connectionState !== 'closed'
        && nowMs - entry.answerSentAt > 8000) {
        const sdp = entry.pc.localDescription?.sdp
        if (sdp) {
          entry.answerSentAt = nowMs
          sendSignal(peer.userId, 'answer', sdp).catch(() => {})
        }
      }
    }
    // Peers who left/declined (or vanished) lose their connection.
    for (const key of [...peers.keys()]) {
      const participant = merged.find((p) => String(p.userId) === key)
      if (!participant || (participant.state !== 'joined' && participant.state !== 'invited')) {
        teardownPeer(key)
      }
    }

    if (outgoingRinging && joinedOthers.length > 0) {
      outgoingRinging = false
      try { stopOutgoingRingback() } catch {}
    }
    set({ participants: merged })
  }

  const stopPolling = () => {
    if (pollTimer) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
    wakeGroupPollLoop()
  }

  const cleanupGroupCall = () => {
    sessionSeq += 1
    stopPolling()
    outgoingRinging = false
    try { stopOutgoingRingback() } catch {}
    try { stopIncomingRingtone() } catch {}
    for (const entry of peers.values()) {
      clearEntryTimers(entry)
      entry.iceBatcher?.dispose?.()
      try {
        entry.pc.onicecandidate = null
        entry.pc.ontrack = null
        entry.pc.onconnectionstatechange = null
        entry.pc.oniceconnectionstatechange = null
        entry.pc.onsignalingstatechange = null
        entry.pc.close()
      } catch {}
    }
    peers.clear()
    stopGroupMediaTracks()
    stopNativeCallAudio().catch(() => {})
    setNativeCallLockScreenMode(false)
    set({
      incoming: null,
      session: null,
      participants: [],
      remoteStreams: {},
      localStream: null,
      isMuted: false,
      isVideoOn: false,
      cameraFacing: 'user',
      cameraBusy: false,
      iceServers: [],
      starting: false,
    })
  }

  const pollOnce = async (seq) => {
    const session = get().session
    if (!session || seq !== sessionSeq) return
    let res
    try {
      res = await groupCallApi(session.roomId, `/${session.groupCallId}/state?since=${get().lastSignalId || 0}`, { timeoutMs: 8000 })
    } catch {
      return
    }
    if (seq !== sessionSeq || !get().session) return
    const json = await res.json().catch(() => null)
    if (seq !== sessionSeq || !get().session) return
    if (!res.ok || !json?.success || !json.data) return
    const data = json.data
    if (data.state === 'ended') {
      cleanupGroupCall()
      return
    }
    // Participants first so signal handling sees up-to-date join/leave
    // state (sender guard) and offerer decisions use fresh membership.
    if (Array.isArray(data.participants)) processParticipants(data.participants)
    const signals = Array.isArray(data.signals) ? data.signals : []
    let maxSignalId = get().lastSignalId || 0
    for (const signal of signals) {
      if (Number(signal.id) > maxSignalId) maxSignalId = Number(signal.id)
      handleSignal(signal)
    }
    if (maxSignalId !== (get().lastSignalId || 0)) set({ lastSignalId: maxSignalId })
  }

  const startPolling = () => {
    stopPolling()
    const seq = sessionSeq
    const nextPollDelay = () => {
      const others = (get().participants || []).filter((p) => p.state === 'joined' && !sameId(p.userId, chatAuth().userId))
      const inviting = (get().participants || []).some((p) => p.state === 'invited')
      if (!others.length || inviting) return 1500
      const allConnected = others.every((p) => {
        const entry = peers.get(String(p.userId))
        return entry && !entry.dead && resolveEffectiveCallState(entry.pc.connectionState, entry.pc.iceConnectionState) === 'connected'
      })
      return allConnected ? 4000 : 1500
    }
    const loop = async () => {
      if (seq !== sessionSeq || !get().session) return
      await pollOnce(seq)
      if (seq !== sessionSeq || !get().session) return
      await waitForGroupPollTick(nextPollDelay())
      if (seq !== sessionSeq || !get().session) return
      pollTimer = setTimeout(loop, 0)
    }
    pollTimer = setTimeout(loop, 250)
  }

  const beginSession = async ({ payload, stream }) => {
    const seq = sessionSeq
    localStream = stream
    const servers = await resolveIceServers()
    if (seq !== sessionSeq) {
      try { stream.getTracks().forEach((t) => { try { t.stop() } catch {} }) } catch {}
      return null
    }
    const session = {
      groupCallId: payload.group_call_id,
      roomId: payload.room_id,
      callType: payload.call_type === 'video' ? 'video' : 'voice',
      initiatorId: payload.initiator_id ?? null,
      groupName: payload.group_name || 'Group',
      startedAt: Date.now(),
    }
    set({
      session,
      incoming: null,
      localStream: stream,
      iceServers: servers,
      isMuted: stream.getAudioTracks().every((t) => !t.enabled),
      isVideoOn: stream.getVideoTracks().length > 0,
      lastSignalId: 0,
    })
    startGroupNativeAudio(session.callType === 'video', session, stream.getAudioTracks().every((t) => !t.enabled))
    processParticipants(payload.participants || [])
    startPolling()
    return session
  }

  return {
    incoming: null,
    session: null,
    participants: [],
    remoteStreams: {},
    localStream: null,
    iceServers: [],
    lastSignalId: 0,
    isMuted: false,
    isVideoOn: false,
    cameraFacing: 'user',
    cameraBusy: false,
    starting: false,

    wakePolling() {
      wakeGroupPollLoop()
    },

    resumeGroupCallTransport() {
      if (!get().session) return
      wakeGroupPollLoop()
      const { userId: selfId } = chatAuth()
      for (const [key, entry] of peers.entries()) {
        if (entry.dead) continue
        const eff = resolveEffectiveCallState(entry.pc.connectionState, entry.pc.iceConnectionState)
        if ((eff === 'failed' || eff === 'disconnected') && isGroupCallOfferer(selfId, key)) {
          renegotiate(key, entry, { iceRestart: true }).catch(() => {})
        }
      }
    },

    noteGroupInvites(rawList) {
      const invites = extractGroupInvites({ group_calls: rawList })
      const state = get()
      if (state.session || state.starting) return
      if (!invites.length) {
        if (state.incoming) {
          set({ incoming: null })
          try { stopIncomingRingtone() } catch {}
          if (!useChatStore.getState().activeCall) setNativeCallLockScreenMode(false)
        }
        return
      }
      if (state.incoming && invites.some((inv) => sameId(inv.groupCallId, state.incoming.groupCallId))) {
        return
      }
      const first = invites[0]
      set({ incoming: first })
      try { startIncomingRingtone() } catch {}
    },

    async startGroupCall({ roomId, callType = 'voice', inviteeIds = [], groupName = 'Group' } = {}) {
      const { token, userId } = chatAuth()
      if (!token || !userId) return { success: false, error: 'Not signed in' }
      if (!roomId) return { success: false, error: 'No group selected' }
      const chatState = useChatStore.getState()
      if (chatState.activeCall) return { success: false, error: 'You are already in a call' }
      if (get().session) return { success: false, error: 'You are already in a group call' }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { success: false, error: 'You are offline. Turn on mobile data or Wi-Fi to make a call.' }
      }
      const cleanInvitees = [...new Set((Array.isArray(inviteeIds) ? inviteeIds : []).map(Number).filter((n) => Number.isFinite(n) && n !== Number(userId)))]
      if (!cleanInvitees.length) return { success: false, error: 'Choose at least one person to call' }
      if (cleanInvitees.length + 1 > groupCallMaxParticipants(callType)) {
        return { success: false, error: `A ${callType} group call supports up to ${groupCallMaxParticipants(callType)} people` }
      }

      if (get().starting) return { success: false, busy: true }
      const seq = sessionSeq
      set({ starting: true })
      let stream = null
      try {
        unlockSounds()
        stream = await acquireGroupMedia(callType)
        if (seq !== sessionSeq || !chatAuth().token || useChatStore.getState().activeCall || get().session) {
          stream.getTracks().forEach((t) => { try { t.stop() } catch {} })
          return { success: false, error: 'Call cancelled' }
        }
        const res = await groupCallApi(roomId, '/start', {
          method: 'POST',
          body: JSON.stringify({ call_type: callType, participant_ids: cleanInvitees }),
          timeoutMs: 12000,
        })
        const json = await res.json().catch(() => null)
        if (seq !== sessionSeq || !chatAuth().token || useChatStore.getState().activeCall || get().session) {
          stream.getTracks().forEach((t) => { try { t.stop() } catch {} })
          return { success: false, error: 'Call cancelled' }
        }
        if (!res.ok || !json?.success) {
          stream.getTracks().forEach((t) => { try { t.stop() } catch {} })
          return { success: false, error: json?.message || json?.error || 'Could not start the group call' }
        }
        const payload = { ...json.data, group_name: json.data.group_name || groupName }
        outgoingRinging = true
        try { stopAllCallSounds() } catch {}
        if (!await beginSession({ payload, stream })) return { success: false, error: 'Call cancelled' }
        return { success: true }
      } catch (err) {
        if (stream) stream.getTracks().forEach((t) => { try { t.stop() } catch {} })
        return { success: false, error: 'Could not start the group call. Check camera/microphone permission.' }
      } finally {
        if (seq === sessionSeq) set({ starting: false })
      }
    },

    async acceptGroupInvite(invite) {
      const normalized = extractGroupInvites({ group_calls: [invite?.groupCallId ? {
        group_call_id: invite.groupCallId,
        room_id: invite.roomId,
        call_type: invite.callType,
        initiator_id: invite.initiatorId,
        initiator_name: invite.initiatorName,
        initiator_avatar: invite.initiatorAvatar,
        group_name: invite.groupName,
        participants: invite.participants,
      } : invite] })[0] || invite
      if (!normalized?.groupCallId || !normalized?.roomId) {
        return { success: false, error: 'This group call is no longer available' }
      }
      const { token } = chatAuth()
      if (!token) return { success: false, error: 'Not signed in' }
      const chatState = useChatStore.getState()
      if (chatState.activeCall) return { success: false, error: 'You are already in a call' }
      if (get().session) return { success: true }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { success: false, error: 'You are offline. Turn on mobile data or Wi-Fi to join the call.' }
      }

      if (get().starting) return { success: false, busy: true }
      const seq = sessionSeq
      set({ starting: true })
      let stream = null
      try {
        unlockSounds()
        stopIncomingRingtone()
        stream = await acquireGroupMedia(normalized.callType)
        if (seq !== sessionSeq || !chatAuth().token || useChatStore.getState().activeCall || get().session) {
          stream.getTracks().forEach((t) => { try { t.stop() } catch {} })
          return { success: false, error: 'Call cancelled' }
        }
        const res = await groupCallApi(normalized.roomId, `/${normalized.groupCallId}/answer`, {
          method: 'POST',
          body: JSON.stringify({}),
          timeoutMs: 12000,
        })
        const json = await res.json().catch(() => null)
        if (seq !== sessionSeq || !chatAuth().token || useChatStore.getState().activeCall || get().session) {
          stream.getTracks().forEach((t) => { try { t.stop() } catch {} })
          return { success: false, error: 'Call cancelled' }
        }
        if (!res.ok || !json?.success) {
          stream.getTracks().forEach((t) => { try { t.stop() } catch {} })
          const message = json?.message || json?.error || 'Could not join the group call'
          if (/ended|no longer|not invited/i.test(message)) {
            set({ incoming: null })
            if (!useChatStore.getState().activeCall) setNativeCallLockScreenMode(false)
          }
          try {
            if (get().incoming) startIncomingRingtone()
            else stopIncomingRingtone()
          } catch {}
          return { success: false, error: message }
        }
        try { stopIncomingRingtone() } catch {}
        const payload = { ...json.data, group_name: json.data.group_name || normalized.groupName }
        if (!await beginSession({ payload, stream })) return { success: false, error: 'Call cancelled' }
        try { triggerHaptic('light') } catch {}
        return { success: true }
      } catch {
        if (stream) stream.getTracks().forEach((t) => { try { t.stop() } catch {} })
        if (seq === sessionSeq && get().incoming && !useChatStore.getState().activeCall) startIncomingRingtone()
        return { success: false, error: 'Could not join the group call. Check camera/microphone permission.' }
      } finally {
        if (seq === sessionSeq) set({ starting: false })
      }
    },

    async declineGroupInvite(invite) {
      const groupCallId = invite?.groupCallId ?? invite?.group_call_id
      const roomId = invite?.roomId ?? invite?.room_id
      try { stopIncomingRingtone() } catch {}
      if (get().incoming && sameId(get().incoming.groupCallId, groupCallId)) {
        set({ incoming: null })
        if (!get().session && !useChatStore.getState().activeCall) setNativeCallLockScreenMode(false)
      }
      if (groupCallId && roomId) {
        try {
          await groupCallApi(roomId, `/${groupCallId}/decline`, { method: 'POST', body: JSON.stringify({}), timeoutMs: 6000 })
        } catch {}
      }
      return { success: true }
    },

    async inviteMore(inviteeIds = []) {
      const session = get().session
      if (!session) return { success: false, error: 'You are not in a group call' }
      const { userId } = chatAuth()
      const clean = [...new Set((Array.isArray(inviteeIds) ? inviteeIds : []).map(Number).filter((n) => Number.isFinite(n) && n !== Number(userId)))]
      if (!clean.length) return { success: false, error: 'Choose at least one person to add' }
      if (!canInviteToGroupCall(get().participants, session.callType, clean.length)) {
        return { success: false, error: `A ${session.callType} group call supports up to ${groupCallMaxParticipants(session.callType)} people` }
      }
      try {
        const res = await groupCallApi(session.roomId, `/${session.groupCallId}/invite`, {
          method: 'POST',
          body: JSON.stringify({ participant_ids: clean }),
          timeoutMs: 12000,
        })
        const json = await res.json().catch(() => null)
        if (!res.ok || !json?.success) {
          return { success: false, error: json?.message || json?.error || 'Could not add people to the call' }
        }
        processParticipants(json.data.participants || [])
        try { triggerHaptic('light') } catch {}
        return { success: true }
      } catch {
        return { success: false, error: 'Could not add people to the call' }
      }
    },

    toggleMute() {
      if (!localStream) return
      const nextMuted = !get().isMuted
      localStream.getAudioTracks().forEach((t) => { t.enabled = !nextMuted })
      set({ isMuted: nextMuted })
      for (const peerId of peers.keys()) sendMediaState(peerId)
    },

    async toggleVideo() {
      if (!localStream) return { success: false, error: 'Call is not ready yet' }
      if (get().cameraBusy) return { success: false, busy: true }
      const seq = sessionSeq
      set({ cameraBusy: true })
      try {
        if (get().isVideoOn) {
          localStream.getVideoTracks().forEach((t) => { try { t.stop() } catch {} })
          for (const [peerId, entry] of peers.entries()) {
            const sender = entry.pc.getSenders().find((s) => s.track?.kind === 'video')
            if (sender) {
              try { entry.pc.removeTrack(sender) } catch {}
            }
            entry.tracksAdded = Boolean(localStream.getAudioTracks().length)
            renegotiate(peerId, entry).catch(() => {})
          }
          localStream = new MediaStream(localStream.getAudioTracks())
        } else {
          const facing = get().cameraFacing === 'environment' ? 'environment' : 'user'
          const videoStream = await requestCapture({
            audio: false,
            video: {
              facingMode: { ideal: facing },
              width: { ideal: 640, max: 1280 },
              height: { ideal: 480, max: 720 },
              frameRate: { ideal: 15, max: 24 },
            },
          }, { isCurrent: () => seq === sessionSeq && Boolean(get().session) })
          if (seq !== sessionSeq || !localStream || !get().session) {
            videoStream.getTracks().forEach((t) => { try { t.stop() } catch {} })
            return { success: false, error: 'Call ended' }
          }
          const videoTrack = videoStream.getVideoTracks()[0]
          if (!videoTrack) return { success: false, error: 'Camera is not available on this device' }
          localStream = new MediaStream([...localStream.getAudioTracks(), videoTrack])
          for (const [peerId, entry] of peers.entries()) {
            try { entry.pc.addTrack(videoTrack, localStream); entry.tracksAdded = true } catch {}
            renegotiate(peerId, entry).catch(() => {})
          }
        }
        set({
          localStream,
          isVideoOn: localStream.getVideoTracks().length > 0,
        })
        for (const peerId of peers.keys()) sendMediaState(peerId)
        return { success: true }
      } catch {
        return { success: false, error: 'Could not change camera' }
      } finally {
        if (seq === sessionSeq) set({ cameraBusy: false })
      }
    },

    async switchCamera() {
      if (!localStream || !get().isVideoOn) return { success: false, error: 'Camera is off' }
      if (get().cameraBusy) return { success: false, busy: true }
      const seq = sessionSeq
      set({ cameraBusy: true })
      const prevFacing = get().cameraFacing === 'environment' ? 'environment' : 'user'
      const nextFacing = prevFacing === 'user' ? 'environment' : 'user'
      const oldTracks = localStream.getVideoTracks()
      const constraintsFor = (facing) => ({
        audio: false,
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 640, max: 1280 },
          height: { ideal: 480, max: 720 },
          frameRate: { ideal: 15, max: 24 },
        },
      })
      try {
        oldTracks.forEach((t) => { try { t.stop() } catch {} })
        const videoStream = await requestCapture(constraintsFor(nextFacing), { isCurrent: () => seq === sessionSeq && Boolean(get().session) })
        if (seq !== sessionSeq || !localStream || !get().session) {
          videoStream.getTracks().forEach((t) => { try { t.stop() } catch {} })
          return { success: false, error: 'Call ended' }
        }
        const newTrack = videoStream.getVideoTracks()[0]
        if (!newTrack) throw new Error('No camera track')
        // Make the new lens visible to cleanup before awaiting any peer.
        localStream = new MediaStream([...localStream.getAudioTracks(), newTrack])
        for (const entry of peers.values()) {
          if (seq !== sessionSeq) return { success: false, error: 'Call ended' }
          const sender = entry.pc.getSenders().find((s) => s.track?.kind === 'video')
          if (sender && typeof sender.replaceTrack === 'function') {
            await sender.replaceTrack(newTrack).catch(() => {})
          }
        }
        if (seq !== sessionSeq) return { success: false, error: 'Call ended' }
        set({ localStream, cameraFacing: nextFacing })
        return { success: true }
      } catch (err) {
        if (isPermissionError(err)) {
          if (seq === sessionSeq && get().session) {
            if (localStream) {
              localStream = new MediaStream(localStream.getAudioTracks())
            }
            for (const entry of peers.values()) {
              const sender = entry.pc.getSenders().find((s) => s.track?.kind === 'video')
              if (sender && typeof sender.replaceTrack === 'function') {
                sender.replaceTrack(null).catch(() => {})
              }
            }
            set({ localStream, isVideoOn: false })
          }
          return { success: false, error: 'Camera access denied' }
        }
        // Restore previous facing camera so a failed switch does not kill video.
        let restored = false
        try {
          if (seq === sessionSeq && localStream && get().session) {
            const restoreStream = await requestCapture(constraintsFor(prevFacing), { isCurrent: () => seq === sessionSeq && Boolean(get().session) })
            if (seq !== sessionSeq || !localStream || !get().session) {
              restoreStream.getTracks().forEach((t) => { try { t.stop() } catch {} })
            } else {
              const restoreTrack = restoreStream.getVideoTracks()[0]
              if (restoreTrack) {
                localStream = new MediaStream([...localStream.getAudioTracks(), restoreTrack])
                for (const entry of peers.values()) {
                  if (seq !== sessionSeq) return { success: false, error: 'Call ended' }
                  const sender = entry.pc.getSenders().find((s) => s.track?.kind === 'video')
                  if (sender && typeof sender.replaceTrack === 'function') {
                    await sender.replaceTrack(restoreTrack).catch(() => {})
                  }
                }
                if (seq !== sessionSeq) return { success: false, error: 'Call ended' }
                set({ localStream, cameraFacing: prevFacing, isVideoOn: true })
                restored = true
              }
            }
          }
        } catch {}
        if (!restored && seq === sessionSeq && get().session) {
          if (localStream) {
            localStream = new MediaStream(localStream.getAudioTracks())
          }
          for (const entry of peers.values()) {
            const sender = entry.pc.getSenders().find((s) => s.track?.kind === 'video')
            if (sender && typeof sender.replaceTrack === 'function') {
              sender.replaceTrack(null).catch(() => {})
            }
          }
          set({ localStream, isVideoOn: false })
        }
        return { success: false, error: 'Could not switch camera on this device' }
      } finally {
        if (seq === sessionSeq) set({ cameraBusy: false })
      }
    },

    forceCleanup() {
      const session = get().session
      const { token } = chatAuth()
      cleanupGroupCall()
      if (session?.roomId && session?.groupCallId && token) {
        apiFetch(`/chat/rooms/${encodeURIComponent(session.roomId)}/group-call/${encodeURIComponent(session.groupCallId)}/leave`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({}),
          timeoutMs: 4000,
        }).catch(() => {})
      }
    },

    async leaveGroupCall() {
      const session = get().session
      const { token } = chatAuth()
      cleanupGroupCall()
      if (session?.roomId && session?.groupCallId) {
        apiFetch(`/chat/rooms/${encodeURIComponent(session.roomId)}/group-call/${encodeURIComponent(session.groupCallId)}/leave`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({}),
          timeoutMs: 4000,
        }).catch(() => {})
      }
      return { success: true }
    },
  }
})
