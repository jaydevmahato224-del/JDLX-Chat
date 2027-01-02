import { create } from 'zustand'
import { createMoodActions } from './moodActions'
import {
  clearPendingMedia, getPendingUpload, nextLocalMessageId, pendingMediaForRoom, registerUpload, releaseUpload,
} from './pendingMedia'
import { buildReactionTargetLabel, findAddedReactionEmoji } from '../utils/chatListPreview'
import { toast } from 'react-hot-toast'
import {
  apiFetch,
  bootstrapChatSession,
  chatRestoreBlocked,
  clearMemoryChatToken,
  DEFAULT_API_TIMEOUT_MS,
  endChatSession,
  getChatSessionEpoch,
  getMemoryChatToken,
  hasChatSessionHint,
  hasStoredChatSessionHint,
  notifyCrossTabLogout,
  prepareChatSignIn,
  refreshChatAccessToken,
  scrubLegacyAuthStorage,
  setChatSessionHint,
  setMemoryChatToken,
} from '../utils/apiFetch'
import {
  clearNativeRefreshToken,
  setNativeCallLockScreenMode,
} from '../utils/callNative'
import {
  AUTH_REQUEST_TIMEOUT_MS,
  authFailureMessage,
  describeSendFailure,
  executeAuthSubmission,
  extractAuthErrorMessage,
} from '../utils/authSessionHelpers'
import { sameId } from '../utils/ids'
import { clearDobSetupPromptSnooze } from '../utils/birthdayWish'
import { isOwnChatMessage, sameChatSender } from '../utils/messageSender'
import { supabase, setSupabaseRealtimeAuth } from '../utils/supabaseClient'
import { BACKEND_ORIGIN, getChatPhotoCandidates, resolveMediaUrl, SUPABASE_PRIVATE_CHANNELS, isCapacitorNative } from '../config'
import { getClientPlatform, isIOSDevice } from '../utils/platformCapabilities'
import { DEFAULT_SUPPORT_EMAIL } from '../utils/chatWebsite'
import { inspectUrlLocally } from '../utils/privacyShield'
import {
  archiveMessages, downloadHistoryFile, readHistoryMessage, readHistoryPage, removeHistory,
} from '../utils/chatHistory'
import { normalizeUploadFilename } from '../utils/uploadHelpers'
import { mediaForSharing } from '../utils/historyUpload'
import { chatTimeoutMs, createRosterSync, noteChatTimeout, waitForChatReconnect } from '../utils/chatSync'
import {
  isTeamSystemIdentity,
  parseClearWatermarkHeader,
  pruneMessagesByClearWatermark,
  recentCachedMessages,
  sanitizeCachedConversation,
  sanitizeCachedFriend,
  sanitizeCachedMessage,
  sanitizeCachedUser,
} from '../utils/cacheSanitizers'
import { contactSyncEnabled } from '../utils/contactSyncConsent'
import { clearAccountPrefKeys, writePushPausedPref } from '../utils/accountPrefsStorage'
import { getLiveNotificationTarget, readMutedRoomsFromStorage } from '../utils/liveNotificationContext'
import { clearUserLocalVault, scrubLegacyLocalVaultStorage } from '../utils/localVault'
import { clearSwNotificationMeta } from '../utils/swNotificationMeta'
import {
  clearAppLockPin as clearPersistedAppLockPin,
  hasAppLockPin as loadHasAppLockPin,
  isAppLockEnabled as loadAppLockEnabled,
  isAppUnlocked as loadAppUnlocked,
  setAppLockEnabled as persistAppLockEnabled,
  setAppLockPin as persistAppLockPin,
  setBiometricUnlockEnabled as persistBiometricUnlock,
  unlockAppLock as unlockPersistedAppLock,
} from '../utils/appLock'
import { subscribeToChatPush, unsubscribeFromChatPush } from '../utils/push'
import { disableChatNativePush, enableChatNativePush } from '../utils/nativePush'
import {
  checkNativeContactsPermission,
  requestNativeContactsPermission,
  readNativeDeviceContacts
} from '../utils/contacts'
import {
  CALL_AUDIO_CONSTRAINTS,
  applyCallAudioBitrate,
  applyLowDataAudioSdp
} from '../utils/callAudioProfile'
import { captureOnce, requestCapture } from '../utils/appPermissions'
import { isPermissionError, retryDeniedAccess } from '../utils/permissionRecovery'
import { acquireCallMediaStream, describeCallMediaError } from '../utils/callMediaHelpers'
import {
  CALL_SPEAKER_MODES,
  normalizeSpeakerMode,
  startNativeCallAudio,
  setNativeSpeakerMode,
  getNativeCallAudioRoutes,
  stopNativeCallAudio,
  unlockRemoteAudio,
  playRemoteCallAudio,
  stopRemoteCallAudio
} from '../utils/callAudio'
import {
  CALL_ICE_DISCONNECTED_GRACE_MS,
  CALL_ICE_RESTART_MAX_ATTEMPTS,
  CALL_POLL_MAX_BACKOFF_MS,
  VIDEO_BITRATE_LADDER,
  applyCallVideoBitrate,
  callStatePollDelayMs,
  decideIceRestart,
  iceRestartRetryDelayMs,
  resolveEffectiveCallState,
  sanitizeRemoteSdp,
  stepVideoBitrateState,
} from '../utils/callReliability'
import { getCurrentLocation, LOCATION_ERROR_MESSAGES } from '../utils/geolocation'
import { buildLiveLocationPayload, buildLocationPayload } from '../utils/locationHelpers'
import { isChatLocked, isChatUnlockedInSession, relockAllChats } from '../utils/chatLock'
import { encryptDirectPollPayload } from '../utils/directPoll'
import {
  buildEncryptedMediaEnvelope,
  clearEncryptedMediaCache,
  isEncryptedMediaUrl,
  parseEncryptedMediaEnvelope,
} from '../utils/encryptedMedia'
import { playSound, stopAllCallSounds, unlockSounds } from '../utils/sounds'
import {
  createBackedUpIdentityKeypair,
  getOrCreateIdentityKeypair,
  readIdentity,
  clearIdentity,
  restoreIdentityFromJwkString,
  hardenIdentityNonExtractable,
  deriveRoomKeyV2,
  isEncryptedMessage,
  isLegacyV1Room,
  resolveRoomEncryptionState,
  encryptMessageForRoom,
  decryptMessageForRoom,
  encryptIdentityBackup,
  decryptIdentityBackup,
  identityBackupVerifierForBlob,
  isEncryptedIdentityBackup,
  validateRecoveryPinStrength,
  encryptPersonalMemory,
  decryptPersonalMemory
} from '../utils/chatCrypto'
import { resolveRealtimeChannelConfig } from '../utils/realtimePolicy'
import { resolveEndedCallOutcome } from '../utils/callTimelineHelpers'
import {
  buildRoomDecryptKeySignature,
  buildRoomMemoryCacheKey,
  clearRoomMemorySnapshotsForUser,
  getCachedPreviewDecryption,
  getRoomMemorySnapshot,
  invalidateRoomMemorySnapshot,
  isMessageLockedPlaceholder,
  mapChatBatches,
  newestSyncedMessageId,
  reuseDecryptedMessageIfValid,
  setCachedPreviewDecryption,
  setRoomMemorySnapshot,
  shouldRetryLockedMessages,
  snapshotRoomMessagesForMemory,
  stampMessageKeySignature,
} from '../utils/storePerformanceHelpers'
import {
  isGroupConversation,
  resolveConversationPeerId,
  isAuthorizedRoomBroadcastSender,
  mergeIncomingReactionBroadcast,
  resolveGroupReadBroadcastHorizon,
  resolveTypingDisplayName,
  validateCreateGroupInput,
} from '../utils/groupChatHelpers'

const CHAT_THEME_KEY = 'jdlx_chat_theme'
const TERMS_ACCEPTED_KEY = 'jdlx_chat_terms_accepted'

async function performStoreAuth(
  set,
  get,
  endpoint,
  payload,
  fallbackError,
  options = {}
) {
  set({ loading: true, error: null })
  try {
    const data = await executeAuthSubmission(
      apiFetch,
      endpoint,
      payload,
      fallbackError,
      options
    )
    await prepareChatSignIn(data)
    const { chat_token, user, room } = data
    get().setChatAuth(chat_token, user, room)
    set({ loading: false })
    return { success: true, user }
  } catch (err) {
    const error = authFailureMessage(err, fallbackError)
    set({ loading: false, error })
    return { success: false, error, status: err?.status }
  }
}

// Call signaling can fail in ways that have no useful message of their own.
// A backend that is unreachable (or answers the CORS preflight with a 404
// because the /call/* routes are not deployed there) makes fetch reject with a
// bare `TypeError: Failed to fetch`, which must never reach the user as-is.
const describeCallError = (err, fallback = 'Call failed') => {
  if (!err) return fallback
  if (err.name === 'AbortError') return 'Call cancelled'
  if (err instanceof TypeError || /failed to fetch|networkerror/i.test(err.message || '')) {
    return 'Cannot reach the call server. Voice calling may not be enabled on this backend yet.'
  }
  return err.message || fallback
}

// Flask answers an unknown route with 404 "Resource not found" (and 405 for a
// wrong method); a real call-signaling error has its own message.
const isMissingCallRoute = (res, json) =>
  res.status === 405
  || (res.status === 404 && /resource not found/i.test(json?.error || json?.message || ''))

const CALL_ROUTES_MISSING_ERROR = 'Voice calling is not available on this server yet.'

// A muted conversation must stay silent even for a message that arrives while
// another chat is open: that chime is produced here, not by the chat screen.
// Mute entries live in account-scoped localStorage ({ until: 'always' | timestamp }).
const isRoomSoundMuted = (roomId, userId = undefined) => {
  if (!roomId || typeof window === 'undefined') return false
  try {
    const entry = readMutedRoomsFromStorage(userId)?.[String(roomId)]
    if (!entry) return false
    if (entry.until === 'always') return true
    if (typeof entry.until === 'number') return Date.now() < entry.until
    return true
  } catch {
    return false
  }
}

// ICE candidates are exchanged through the backend as strings. Send the whole
// candidate init (sdpMid/sdpMLineIndex matter for video calls with several
// m-lines) instead of only `candidate.candidate`, and fall back to the old
// plain-string format when reading rows written by an older client.
const serializeIceCandidate = (candidate) => {
  if (!candidate || !candidate.candidate) return ''
  try {
    const json = typeof candidate.toJSON === 'function'
      ? candidate.toJSON()
      : {
          candidate: candidate.candidate,
          sdpMid: candidate.sdpMid ?? null,
          sdpMLineIndex: candidate.sdpMLineIndex ?? null,
          usernameFragment: candidate.usernameFragment ?? null
        }
    return JSON.stringify(json)
  } catch {
    return candidate.candidate
  }
}

// A phone emits an ICE candidate every few hundred milliseconds. Posting each
// one separately cost several remote-DB round-trips per candidate, so two
// phones took tens of seconds to exchange candidates while the UI already said
// "active" — the call connected too late to hear anything. Buffer them and
// flush one request per burst.
const createIceBatcher = (roomId, getToken, getCallId) => {
  let batch = []
  let timer = null
  let retries = 0
  let inFlight = false
  let disposed = false

  const schedule = (delay) => {
    if (disposed || timer) return
    timer = setTimeout(() => { timer = null; flush() }, delay)
  }

  const flush = async () => {
    if (timer) { clearTimeout(timer); timer = null }
    if (disposed || inFlight || !batch.length) return
    const token = getToken()
    if (!token) return
    inFlight = true
    const candidates = batch.splice(0)
    let retryable = true
    try {
      const res = await apiFetch(`/chat/rooms/${roomId}/call/ice-candidate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ candidates, call_id: getCallId() }),
        timeoutMs: 10000,
      })
      if (res.ok) {
        retries = 0
        retryable = false
      } else if (res.status === 403 || res.status === 404 || res.status === 410) {
        // The call is over (or we no longer belong to it): these candidates
        // can never be used, so do not keep retrying them.
        retries = 0
        retryable = false
      }
    } catch (e) {
      // Network failure / timeout: retryable below.
      if (!disposed) console.warn('send ice candidates error:', e)
    } finally {
      inFlight = false
    }

    if (disposed) return

    if (retryable) {
      // A weak link (2G/congested tower) can stall each POST for seconds, and
      // the old 3 strikes dropped the batch — a dropped batch is a silent call
      // that never recovers. Six bounded strikes with a capped backoff keeps
      // trying through a slow patch while still giving up on a dead call.
      if (retries < 6) {
        retries += 1
        // Put them back at the FRONT: ICE candidate order matters.
        batch.unshift(...candidates)
        schedule(Math.min(600 * retries, 4000))
        return
      }
      retries = 0
      // Never silent: a lost batch is exactly why a call stays silent.
      console.warn('dropping ice candidates after repeated failures:', candidates.length)
    }

    // Anything gathered while the request was in flight goes out next.
    if (batch.length) schedule(120)
  }

  return {
    add: (payload) => {
      if (disposed || !payload) return
      batch.push(payload)
      schedule(120)
    },
    flush,
    dispose: () => {
      disposed = true
      if (timer) { clearTimeout(timer); timer = null }
      batch.length = 0
      retries = 0
    },
  }
}

// Remote signalling reaches the client twice: the Supabase broadcast (fast,
// fired by the backend) and the /call/state poll (fallback). Both go through
// the helpers below so the peer connection never applies the same answer or
// candidate twice. Candidates that arrive before the remote answer are parked:
// addIceCandidate() before setRemoteDescription() throws, and the candidate
// would otherwise be lost for good.
const appliedCallCandidates = new Set()
const pendingCallCandidates = []
let callAnswerApplied = false
let callLastAppliedAnswerSdp = null
// ICE-restart bookkeeping. A transient 'failed' (network handover, tunnel,
// background CPU throttle) used to end the call on the spot; now the caller
// re-offers with iceRestart a bounded number of times and only then gives up.
// The callee never offers — it re-answers the restart offer (see
// applyCallRestartOffer). All of this resets in cleanupCallResources().
let callRestartAttempts = 0
let callRestartInFlight = false
let callRestartAnswerInFlight = false
let callRestartTimer = null
let callDisconnectedSince = 0
let callDisconnectedTimer = null
let callRejoinRetryTimer = null
// The offer SDP the callee last answered (raw, as stored by the backend), so a
// changed offer_sdp on a later poll is recognised as a restart offer.
let callAppliedOfferSdp = null
// The restart answer last POSTed successfully, so a duplicate restart offer
// (broadcast + poll) never re-answers, while a failed POST can be retried by
// re-sending the answer that is already the local description.
let callRestartPostedAnswerSdp = null
// Live ICE batcher of the current call (created inside initiate/answer), so a
// restart can flush candidates gathered by the restarted peer connection.
let activeCallIceBatcher = null
// Adaptive video bitrate state (see callReliability.stepVideoBitrateState).
let callVideoBitrateLevel = 0
let callVideoFairStreak = 0
let callVideoGoodStreak = 0

const clearCallRestartTimers = () => {
  if (callRestartTimer) { clearTimeout(callRestartTimer); callRestartTimer = null }
  if (callDisconnectedTimer) { clearTimeout(callDisconnectedTimer); callDisconnectedTimer = null }
  if (callRejoinRetryTimer) { clearTimeout(callRejoinRetryTimer); callRejoinRetryTimer = null }
}

const resetCallRestartState = () => {
  clearCallRestartTimers()
  callRestartAttempts = 0
  callRestartInFlight = false
  callRestartAnswerInFlight = false
  callDisconnectedSince = 0
  callAppliedOfferSdp = null
  callRestartPostedAnswerSdp = null
  callLastAppliedAnswerSdp = null
  activeCallIceBatcher = null
  callVideoBitrateLevel = 0
  callVideoFairStreak = 0
  callVideoGoodStreak = 0
}
// Every start attempt gets a generation. cleanupCallResources() bumps it, so an
// initiateCall still awaiting the mic prompt / ICE fetch can tell the user
// cancelled and must not resurrect the call when those promises resolve.
let callStartGeneration = 0
let outgoingRingTimer = null
let pendingCallCapture = null

// A captured stream can be live while ICE configuration is still in flight.
// Hang-up must release it even before it is attached to the connection.
async function waitForCallIce(stream, icePromise, isCurrent) {
  if (!isCurrent()) {
    stream.getTracks().forEach((track) => track.stop())
    return null
  }
  pendingCallCapture = stream
  try {
    return await icePromise
  } finally {
    if (pendingCallCapture === stream) pendingCallCapture = null
  }
}
let callOutputRevision = 0
let manualCallOutput = false

// Ringing already exposes the route buttons. Carry an explicit choice into
// answer/start, and ignore responses from an earlier choice or ended call.
// ── Live-location publisher ─────────────────────────────────────────────────
// One interval per device (never per component): while the user is sharing,
// publish a fresh GPS fix every LIVE_LOCATION_UPDATE_MS. The tick re-checks
// session + account + token every time, so logout/account-switch/manual stop
// all terminate it quietly with no further API calls on a dead session.
const LIVE_LOCATION_UPDATE_MS = 20000
const LIVE_LOCATION_MAX_CONSECUTIVE_FAILURES = 5
let liveLocationTimer = null
let liveLocationTickInFlight = false
let liveLocationConsecutiveFailures = 0

function clearLiveLocationTimer() {
  if (liveLocationTimer) {
    clearInterval(liveLocationTimer)
    liveLocationTimer = null
  }
}

async function tickLiveLocation(get, set) {
  const session = get().liveLocation
  if (!session || liveLocationTickInFlight) return
  if (!get().chatToken || !sameId(get().chatUser?.id, session.userId)) {
    clearLiveLocationTimer()
    set({ liveLocation: null })
    return
  }
  if (Date.now() >= session.expiresAt) {
    clearLiveLocationTimer()
    set({ liveLocation: null })
    apiFetch(`/chat/rooms/${session.roomId}/live-location/stop`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${get().chatToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ session_id: session.sessionId }),
      timeoutMs: 10000,
    }).catch(() => {})
    return
  }
  liveLocationTickInFlight = true
  try {
    const position = await getCurrentLocation({ timeoutMs: 9000, refineWindowMs: 4000, targetAccuracyM: 30, requestPermission: false })
    const current = get().liveLocation
    if (!current || current.sessionId !== session.sessionId) return
    const res = await apiFetch(`/chat/rooms/${session.roomId}/live-location/update`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${get().chatToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        session_id: session.sessionId,
        lat: position.lat,
        lng: position.lng,
        accuracy: position.accuracy,
      }),
      timeoutMs: 10000,
    })
    // 409 = ended/expired server-side: stop publishing instead of retrying.
    if (get().liveLocation?.sessionId !== session.sessionId) return
    if (res.status === 409) {
      clearLiveLocationTimer()
      set({ liveLocation: null })
      return
    }
    if (!res.ok) throw new Error('Live location update failed')
    liveLocationConsecutiveFailures = 0
  } catch (err) {
    if (get().liveLocation?.sessionId !== session.sessionId) return
    if (err?.code === 'denied') {
      clearLiveLocationTimer()
      set({ liveLocation: null })
      apiFetch(`/chat/rooms/${session.roomId}/live-location/stop`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${get().chatToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ session_id: session.sessionId }),
        timeoutMs: 10000,
      }).catch(() => {})
      try { toast.error('Live location stopped: location permission is off') } catch { /* ignore */ }
      return
    }
    // GPS/network hiccup: sharing continues and the next tick retries — but
    // permission revoked indoors for minutes on end must not spin forever.
    liveLocationConsecutiveFailures += 1
    if (liveLocationConsecutiveFailures >= LIVE_LOCATION_MAX_CONSECUTIVE_FAILURES) {
      clearLiveLocationTimer()
      set({ liveLocation: null })
      try { toast.error('Live location stopped: could not get your position') } catch { /* ignore */ }
    }
  } finally {
    liveLocationTickInFlight = false
  }
}

function startLiveLocationTimer(get, set) {
  liveLocationConsecutiveFailures = 0
  clearLiveLocationTimer()
  liveLocationTimer = setInterval(() => {
    tickLiveLocation(get, set).catch(() => {})
  }, LIVE_LOCATION_UPDATE_MS)
}

function startCallOutput(get, video) {
  const revision = ++callOutputRevision
  const state = get()
  const activeCall = state.activeCall
  const roomConv = activeCall?.roomId
    ? state.conversations.find((c) => sameId(c.id, activeCall.roomId))
    : null
  const peerName = activeCall?.peerName
    || roomConv?.contact_name
    || roomConv?.other_user?.name
    || ''
  const peerId = sameId(activeCall?.callerId, state.chatUser?.id)
    ? activeCall?.calleeId
    : activeCall?.callerId
  const friendMatch = peerId != null
    ? (state.friends || []).find((f) => sameId(f.friend_id, peerId) || sameId(f.id, peerId))
    : null
  const rawPeerAvatar = activeCall?.peerAvatar
    || roomConv?.contact_avatar
    || roomConv?.other_user?.profile_image
    || friendMatch?.profile_image
    || friendMatch?.avatar
    || ''
  startNativeCallAudio({
    video,
    speakerMode: state.callSpeakerMode,
    manual: manualCallOutput,
    peerName,
    peerAvatar: rawPeerAvatar ? resolveMediaUrl(rawPeerAvatar) : '',
    muted: Boolean(state.callIsMuted),
    callState: activeCall?._answering || activeCall?._connecting ? 'connecting' : (activeCall?.state || 'active'),
    isGroup: false,
  })
    .then((payload) => {
      if (revision === callOutputRevision) get().applyNativeAudioRoutesPayload(payload)
    })
}
// endCall() fires its hangup request in the background. A new offer must not
// race it, or the previous row is still 'active' and the server answers 409.
let pendingEndCallRequest = null
let switchingCallCamera = false

async function postCallEnd(roomId, token, callId) {
  const send = () => apiFetch(`/chat/rooms/${roomId}/call/end`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ call_id: callId }),
    timeoutMs: 25000
  })
  try {
    const res = await send()
    if (res.status < 500) return res
  } catch {
    // Retry once for a transient network error.
  }
  await new Promise((resolve) => setTimeout(resolve, 500))
  return send()
}

const parseIceCandidate = (raw) => {
  if (!raw) return null
  if (typeof raw === 'object') return raw.candidate ? raw : null
  const text = String(raw).trim()
  if (!text) return null
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed === 'object' && parsed.candidate) return parsed
    } catch {
      /* legacy plain candidate string */
    }
  }
  return { candidate: text }
}

// Server call timestamps may be epoch seconds, epoch milliseconds or ISO.
const callEpochMs = (value) => {
  if (value === null || value === undefined || value === '') return null
  const num = Number(value)
  if (Number.isFinite(num) && num > 0) return num < 1e12 ? num * 1000 : num
  const parsed = new Date(value).getTime()
  return Number.isFinite(parsed) ? parsed : null
}

// iOS Home Screen web apps do not persist the getUserMedia permission. Once a
// call ends the microphone track is stopped, and the next call's
// getUserMedia() shows the "Allow microphone?" dialog all over again — even
// when the app was never closed. Keeping the granted mic track alive between
// calls (disabled, so nothing is captured or transmitted) lets the next call
// reuse it and ask for permission only once per app launch. It is released
// after a short idle window (so the phone is not left capturing for long), when
// the app goes to the background, on logout, or as soon as the browser ends it.
// One ring window for both sides: the caller gives up and the callee's modal
// stops ringing at the same moment, so a call can never look missed on one
// side while it still rings on the other. The backend retires abandoned rows
// later (90s), which is only a safety net for clients that vanished.
export const CALL_RING_TIMEOUT_MS = 60000

// Grace period for a redial: the parked mic keeps the OS permission warm, but
// a live capture keeps the microphone indicator on and drains battery, so hold
// it for seconds (enough to redial), not minutes.
const CALL_MIC_IDLE_KEEP_MS = 10 * 1000
let idleCallMicStream = null
let idleCallMicTimer = null

const releaseIdleCallMic = () => {
  if (idleCallMicTimer) { clearTimeout(idleCallMicTimer); idleCallMicTimer = null }
  if (idleCallMicStream) {
    idleCallMicStream.getTracks().forEach((t) => { try { t.stop() } catch {} })
    idleCallMicStream = null
  }
}

// Hand the parked microphone track to a new call.
const takeIdleCallMicTrack = () => {
  if (idleCallMicTimer) { clearTimeout(idleCallMicTimer); idleCallMicTimer = null }
  const stream = idleCallMicStream
  idleCallMicStream = null
  const track = stream?.getAudioTracks().find((t) => t.readyState === 'live')
  if (!track) {
    if (stream) stream.getTracks().forEach((t) => { try { t.stop() } catch {} })
    return null
  }
  stream.getTracks().forEach((t) => { if (t !== track) { try { t.stop() } catch {} } })
  track.enabled = true
  return track
}

// Park the microphone after a call instead of stopping it, so the next call in
// this app launch does not trigger the iOS permission prompt again.
const parkCallMic = (stream) => {
  if (!isIOSDevice()) return false
  const track = stream?.getAudioTracks().find((t) => t.readyState === 'live')
  if (!track) return false
  if (idleCallMicStream?.getAudioTracks().includes(track)) return true
  stream.getTracks().forEach((t) => { if (t !== track) { try { t.stop() } catch {} } })
  releaseIdleCallMic()
  // Keep the track enabled while parked: nothing is transmitted (it is not in
  // any peer connection) and WebKit resumes a live track more reliably than a
  // track that was disabled for minutes and switched back on.
  track.enabled = true
  idleCallMicStream = new MediaStream([track])
  idleCallMicTimer = setTimeout(() => { releaseIdleCallMic() }, CALL_MIC_IDLE_KEEP_MS)
  return true
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') releaseIdleCallMic()
  })
}

// Single place both call paths get their local media from, so a warm mic track
// and fallback getUserMedia constraints stay in sync across desktop and mobile PWA.
// Retry the whole acquisition, so a parked mic is released on camera
// denial before the user spends time in the dialog or system settings.
const acquireCallMedia = (wantVideo, isCurrent) =>
  retryDeniedAccess(() => acquireCallMediaStream({
    wantVideo,
    warmMicTrack: takeIdleCallMicTrack(),
    mediaDevices: typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia
      ? { getUserMedia: (constraints) => captureOnce(constraints, isCurrent) }
      : null,
    audioConstraints: CALL_AUDIO_CONSTRAINTS,
  }), wantVideo ? 'video' : 'microphone', { isCurrent })

let realtimeAuthReady = false
let realtimeAuthExpiresAt = 0
let realtimeAuthPromise = null
let realtimeAuthTimer = null
let realtimeAuthGeneration = 0
let realtimeAuthTopics = new Set()

// A private channel only joins when the backend's Realtime JWT is signed with
// the project's current key and the RLS policies are applied. When that setup
// is wrong every join fails, and retrying forever would both hammer Realtime
// and leave the chat without live updates. After two consecutive failures we
// stop asking for private tokens and use the public channels again instead of
// hot-looping reconnects.
let realtimePrivateFailures = 0
let realtimePrivateDisabled = false

// Invalidate any token request still in flight. Without the generation check
// an account switch could apply the previous account's Realtime JWT to the new
// session, leaving private room channels unauthorized.
function resetSupabaseRealtimeAuth() {
  realtimeAuthGeneration += 1
  realtimeAuthReady = false
  realtimeAuthExpiresAt = 0
  realtimeAuthPromise = null
  realtimeAuthTopics = new Set()
  if (realtimeAuthTimer) clearTimeout(realtimeAuthTimer)
  realtimeAuthTimer = null
  setSupabaseRealtimeAuth(null)
}

function resetRealtimePrivateFallback() {
  realtimePrivateFailures = 0
  realtimePrivateDisabled = false
}

// Returns true only when this failure disables private WebSocket channels
// cleanly so callers rely on authenticated API polling (never public channels).
function notePrivateChannelFailure(isPrivateChannel) {
  if (!isPrivateChannel || realtimePrivateDisabled) return false
  realtimePrivateFailures += 1
  if (realtimePrivateFailures < 2) return false
  realtimePrivateDisabled = true
  resetSupabaseRealtimeAuth()
  console.warn(
    '[SUPABASE REALTIME] Private channel auth rejected twice — disabling Supabase WebSocket ' +
    'and continuing with authenticated HTTP polling (public channel fallback is disabled).'
  )
  return true
}

// Fetch the private-channel JWT. Returns false when the backend has no
// SUPABASE_JWT_SECRET configured, so callers fall back to public channels.
async function ensureSupabaseRealtimeAuth(get, requiredTopic = null) {
  if (!SUPABASE_PRIVATE_CHANNELS || !supabase || realtimePrivateDisabled) return false
  const topicAllowed = !requiredTopic || realtimeAuthTopics.has(requiredTopic)
  if (realtimeAuthReady && Date.now() < realtimeAuthExpiresAt - 60000 && topicAllowed) {
    return true
  }
  if (realtimeAuthPromise) {
    const ready = await realtimeAuthPromise.catch(() => false)
    if (!ready) return false
    if (!requiredTopic || realtimeAuthTopics.has(requiredTopic)) return true
    // The cached token was issued before this room existed. Fall through and
    // fetch a token that includes the new room instead of waiting an hour.
  }

  const generation = realtimeAuthGeneration
  realtimeAuthPromise = (async () => {
    const token = get().chatToken
    if (!token) return false
    try {
      const res = await apiFetch('/chat/realtime-token', {
        headers: { Authorization: `Bearer ${token}` }
      })
      const json = await res.json()
      if (generation !== realtimeAuthGeneration) return false
      if (!res.ok || !json.success || !json.data?.token) return false
      if (!setSupabaseRealtimeAuth(json.data.token)) return false
      realtimeAuthReady = true
      realtimeAuthTopics = new Set(Array.isArray(json.data.topics) ? json.data.topics : [])
      const expiresIn = Number(json.data.expires_in) || 3600
      realtimeAuthExpiresAt = Date.now() + expiresIn * 1000
      // Refresh shortly before expiry so reconnects keep working.
      if (realtimeAuthTimer) clearTimeout(realtimeAuthTimer)
      realtimeAuthTimer = setTimeout(() => {
        if (generation !== realtimeAuthGeneration) return
        realtimeAuthReady = false
        ensureSupabaseRealtimeAuth(get).catch(() => {})
      }, Math.max(60000, expiresIn * 1000 - 120000))
      return true
    } catch {
      return false
    } finally {
      if (generation === realtimeAuthGeneration) realtimeAuthPromise = null
    }
  })()

  return realtimeAuthPromise
}

// Legacy auth keys are scrubbed at boot via bootstrapChatSession().
scrubLegacyAuthStorage()

// Resolve the other participant of a 1:1 conversation. Groups and broadcast
// payloads are excluded; handlers verify identities against this/member_ids.
const getConversationPeerId = resolveConversationPeerId

export const sortChatMessages = (a, b) => {
  if (!a || !b) return 0
  const isAOpt = typeof a.id === 'number' && a.id < 0
  const isBOpt = typeof b.id === 'number' && b.id < 0
  if (isAOpt && !isBOpt) return 1
  if (!isAOpt && isBOpt) return -1
  if (isAOpt && isBOpt) {
    const timeA = a.created_at ? new Date(a.created_at).getTime() : 0
    const timeB = b.created_at ? new Date(b.created_at).getTime() : 0
    if (timeA && timeB && timeA !== timeB) return timeA - timeB
    return Math.abs(a.id) - Math.abs(b.id)
  }
  const timeA = a.created_at ? new Date(a.created_at).getTime() : 0
  const timeB = b.created_at ? new Date(b.created_at).getTime() : 0
  if (timeA && timeB && Math.abs(timeA - timeB) > 1000) {
    return timeA - timeB
  }
  return a.id - b.id
}

// ── Optimistic message reconciliation ────────────────────────────────────────
// History pages do not always echo a client identifier, so an optimistic bubble and
// its server row are paired on content plus a "server id floor" captured when
// the bubble was created. The important part is pairing 1:1: the previous
// text-only checks let one server row confirm every pending bubble with that
// text (two identical messages → one silently disappeared) and let a fresh
// send be mistaken for an older message with identical text.
const isOptimisticMessage = (m) => Boolean(m) && typeof m.id === 'number' && m.id < 0

const maxConfirmedMessageId = (messages) => (messages || []).reduce(
  (max, m) => (m && typeof m.id === 'number' && m.id > max ? m.id : max),
  0
)

// The server can renew the signature on an uploaded file between POST and GET.
const sameUploadedFile = (left, right) => left === right || (
  typeof left === 'string' && left.startsWith('/static/uploads/') &&
  typeof right === 'string' && left.split('?')[0] === right.split('?')[0]
)

const sameSendContext = (a, b) => (a.message_type || 'text') === (b.message_type || 'text')
  && String(a.reply_to_id ?? '') === String(b.reply_to_id ?? '')

const optimisticMatchesServer = (opt, server) => {
  if (!isOptimisticMessage(opt) || !server) return false
  if (typeof server.id !== 'number' || server.id <= 0) return false
  if (!sameChatSender(server, opt)) return false
  if (opt._clientId && server.client_message_id) return opt._clientId === server.client_message_id
  if (!sameSendContext(opt, server)) return false
  const floor = Number(opt._baseMaxId)
  // Without a baseline a server row cannot be told apart from an older message
  // with identical text, so never drop the pending bubble in that case.
  if (!Number.isFinite(floor) || server.id <= floor) return false
  if (opt.media_url && server.media_url) return sameUploadedFile(opt.media_url, server.media_url)
  if (opt.media_url || server.media_url) return false
  return (server.message || '') === (opt.message || '')
}

// Remove only the optimistic bubbles that have their OWN server row. Each
// confirmed row can confirm at most one bubble, so duplicate texts keep the
// still-unconfirmed bubble (and its retry affordance) alive.
const unreconciledOptimistic = (confirmed, optimistic, removeOptimisticMessage) => {
  const pool = (confirmed || []).filter((m) => m && typeof m.id === 'number' && m.id > 0)
  const claimed = new Set()
  const remaining = []
  for (const opt of optimistic || []) {
    const match = pool.find((server) => !claimed.has(server.id) && optimisticMatchesServer(opt, server))
    if (match) {
      claimed.add(match.id)
      const job = getPendingUpload(opt.id)
      if (job) job.confirmed = true
      removeOptimisticMessage(opt.id)
    } else remaining.push(opt)
  }
  return remaining
}

// Used by the failure path: only treat a send as confirmed when a matching
// self-message arrived AFTER the bubble was created, and when that server row
// is not already claimable by an earlier identical pending send.
const hasFreshConfirmation = (messages, optimistic, text, mediaUrl, myId) => {
  if (!optimistic) return false
  if (optimistic._clientId && messages.some((m) => m?.id > 0 && isOwnChatMessage(m, myId)
    && m.client_message_id === optimistic._clientId)) return true
  const floor = Number(optimistic._baseMaxId)
  if (!Number.isFinite(floor)) return false
  const sameContent = (m) => sameSendContext(optimistic, m) && (
    mediaUrl ? sameUploadedFile(mediaUrl, m.media_url) : !m.media_url && (m.message || '') === (text || '')
  )
  const confirmations = (messages || []).filter((m) => (
    m && typeof m.id === 'number' && m.id > 0 && m.id > floor
    && !(optimistic._clientId && m.client_message_id)
    && isOwnChatMessage(m, myId) && sameContent(m)
  ))
  if (!confirmations.length) return false
  const olderPending = (messages || []).filter((m) => (
    isOptimisticMessage(m) && m.id !== optimistic.id && sameContent(m)
    && Number(m._sentAt || 0) < Number(optimistic._sentAt || 0)
  ))
  return confirmations.length > olderPending.length
}

// Room+content keys of sends currently in flight, so a double-fired submit
// cannot post the same text twice with two different idempotency keys.
const inFlightSendKeys = new Map()
const inFlightTempSendIds = new Set()

// Clear peer typing indicator + its expiry timeout consistently everywhere
// (disconnects, room switches, incoming messages, explicit stop broadcasts).
const resetPeerTypingState = (get, set) => {
  clearTimeout(get()._typingTimer)
  if (get().peerTyping || get()._typingTimer || get().peerTypingUser) {
    set({ peerTyping: false, peerTypingUser: null, _typingTimer: null })
  }
}

// Keep at most one write and one trailing state per room. In particular, a
// slow POST must finish before DELETE or it could bring the dots back.
const typingWrites = new Map()
async function syncTypingState(get, roomId, typing, started = false) {
  const userId = get().chatUser?.id
  if (!userId || !get().chatToken) return
  const epoch = getChatSessionEpoch()
  const key = `${epoch}:${userId}:${roomId}`
  const pending = typingWrites.get(key)
  if (pending) {
    pending.next = { typing, started }
    return
  }
  const write = { next: { typing, started } }
  typingWrites.set(key, write)
  try {
    while (write.next && epoch === getChatSessionEpoch() && sameId(get().chatUser?.id, userId) && get().chatToken) {
      const next = write.next
      write.next = null
      await apiFetch(`/chat/rooms/${encodeURIComponent(roomId)}/typing`, {
        method: next.typing ? 'POST' : 'DELETE',
        headers: { Authorization: `Bearer ${get().chatToken}`, 'Content-Type': 'application/json' },
        body: next.typing ? JSON.stringify({ started: next.started }) : undefined,
        timeoutMs: 5000,
      }).catch(() => {}) // Server TTL still expires after a disconnect.
    }
  } finally {
    typingWrites.delete(key)
  }
}

// Bounded in-memory (RAM-only) cache of already-decrypted room timelines and
// confirmed archive versions. Never written to localStorage/IndexedDB so
// disk stays 100% encrypted at rest while switching rooms renders in 0ms
// without re-downloading or re-decrypting unchanged rows.
const ROOM_RAM_MAX_ROOMS = 12
const ROOM_RAM_MAX_MESSAGES = 50
const ROOM_RAM_RECONCILE_MS = 60_000
const ARCHIVED_CONFIRMED_MAX = 2000
const decryptedRoomMemoryCache = new Map()
const roomLastFullSyncAt = new Map()
const archivedConfirmedVersions = new Map()

function markArchivedConfirmed(uid, roomId, msgId, version) {
  if (!uid || !roomId || !msgId || !version) return
  const key = `${uid}:${roomId}:${msgId}`
  if (archivedConfirmedVersions.has(key)) archivedConfirmedVersions.delete(key)
  else if (archivedConfirmedVersions.size >= ARCHIVED_CONFIRMED_MAX) {
    const oldest = archivedConfirmedVersions.keys().next().value
    if (oldest !== undefined) archivedConfirmedVersions.delete(oldest)
  }
  archivedConfirmedVersions.set(key, version)
}

function clearArchivedConfirmedForPrefix(prefix) {
  for (const k of [...archivedConfirmedVersions.keys()]) {
    if (k.startsWith(prefix)) archivedConfirmedVersions.delete(k)
  }
}

function clearRoomSyncState(uid, roomId) {
  invalidateRoomMemorySnapshot(decryptedRoomMemoryCache, uid, roomId)
  const roomKey = buildRoomMemoryCacheKey(uid, roomId)
  if (roomKey) roomLastFullSyncAt.delete(roomKey)
  if (uid != null && roomId != null) {
    clearArchivedConfirmedForPrefix(`${uid}:${roomId}:`)
  }
}

function clearUserSyncState(uid) {
  clearRoomMemorySnapshotsForUser(decryptedRoomMemoryCache, uid)
  if (uid == null) {
    roomLastFullSyncAt.clear()
    archivedConfirmedVersions.clear()
    return
  }
  const prefix = `${String(uid).trim()}:`
  for (const k of [...roomLastFullSyncAt.keys()]) {
    if (k.startsWith(prefix)) roomLastFullSyncAt.delete(k)
  }
  clearArchivedConfirmedForPrefix(prefix)
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('jdlx:history-files-removed', (event) => {
    const detail = event?.detail
    if (!detail?.uid || !Array.isArray(detail.entries)) return
    for (const entry of detail.entries) {
      archivedConfirmedVersions.delete(`${detail.uid}:${entry.roomId}:${entry.id}`)
    }
  })
}

// Cleanly exit a group conversation when the server revokes membership or retires it.
const closeRemovedGroupSession = (get, set, roomId) => {
  if (!roomId) return
  clearPendingMedia(roomId)
  const uid = get().chatUser?.id
  if (uid) {
    clearRoomSyncState(uid, roomId)
    setCachedMessages(uid, roomId, [])
    void removeHistory(uid, roomId)
  }
  if (sameId(get().activeRoomId, roomId)) {
    get().stopTyping(roomId)
    get().stopRealtime()
    if (uid) setCachedActiveRoomId(uid, null)
    set((state) => ({
      activeRoomId: null,
      activeConversation: null,
      activeRoom: null,
      messages: [],
      messagesLoading: false,
      loadingOlderMessages: false,
      messagesError: null,
      peerTyping: false,
      peerTypingUser: null,
      peerOnline: false,
      conversations: state.conversations.filter((c) => !sameId(c.id, roomId)),
    }))
  } else {
    set((state) => ({
      conversations: state.conversations.filter((c) => !sameId(c.id, roomId)),
    }))
  }
}

// The callee learns about a ringing call by polling /calls/incoming. A Supabase
// broadcast from the backend wakes that poll immediately, so the phone rings as
// soon as the offer row exists — the interval below is only the safety net for
// a dropped realtime socket. Polling every second (the old cadence) put one
// Turso query per open client per second behind that net, which is what made
// the DB stall under load.
const CALL_WATCH_IDLE_MS = 5000
const CALL_WATCH_HIDDEN_MS = 20000
let callWatcherWake = null
const wakeCallWatcher = () => {
  if (typeof callWatcherWake === 'function') callWatcherWake()
}
const waitForCallWatcherTick = (ms) => new Promise((resolve) => {
  const timer = setTimeout(() => { callWatcherWake = null; resolve() }, ms)
  callWatcherWake = () => { clearTimeout(timer); callWatcherWake = null; resolve() }
})

// Same wake-up trick for the in-call state poller. Hidden WebViews throttle
// timers hard, so after the user returns from background the next poll used to
// wait out the remainder of a throttled sleep (answer/candidates/end all
// arrive late). resumeCallTransport() wakes the sleep for an immediate poll.
let callPollWake = null
const wakeCallPoll = () => {
  if (typeof callPollWake === 'function') callPollWake()
}
const waitForCallPollTick = (ms) => new Promise((resolve) => {
  const timer = setTimeout(() => { callPollWake = null; resolve() }, ms)
  callPollWake = () => { clearTimeout(timer); callPollWake = null; resolve() }
})

// ICE config rarely changes, and fetching it on every call put a network
// round-trip in front of the mic prompt. Cached per session (and warmed when a
// conversation is opened) so the call button can start negotiating at once.
const CALL_ICE_CACHE_MS = 10 * 60 * 1000
let cachedCallIceServers = null
let cachedCallIceServersAt = 0
let callIceServersPromise = null

// -----------------------------------------------------------------------------
// INSTANT HYDRATION CACHE (Stale-While-Revalidate)
// Ensures conversations, friends, and active chat load in 0ms on startup / refresh
// -----------------------------------------------------------------------------
// Cache ONLY strict allowlisted metadata + verified ciphertext at rest.
// Secrets and keys (e2e_secret, room_key, contact_public_key, sender/recipient keys)
// and plaintext messages are never persisted to localStorage.
const CACHED_USER_KEY = 'jdlx_chat_cached_user'

const getCachedUser = () => {
  try {
    const raw = localStorage.getItem(CACHED_USER_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    const sanitized = sanitizeCachedUser(parsed)
    if (!sanitized) {
      localStorage.removeItem(CACHED_USER_KEY)
      return null
    }
    const serialized = JSON.stringify(sanitized)
    if (serialized !== raw) localStorage.setItem(CACHED_USER_KEY, serialized)
    return sanitized
  } catch {
    return null
  }
}

const setCachedUser = (user) => {
  const sanitized = sanitizeCachedUser(user)
  if (!sanitized) return
  try {
    localStorage.setItem(CACHED_USER_KEY, JSON.stringify(sanitized))
  } catch {
    /* ignore */
  }
}

const clearCachedUser = () => {
  try {
    localStorage.removeItem(CACHED_USER_KEY)
  } catch {
    /* ignore */
  }
}

const getCachedConversations = (userId) => {
  if (!userId) return []
  try {
    const key = `jdlx_chat_cache_convs_${userId}`
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const sanitized = parsed.map(sanitizeCachedConversation).filter(Boolean)
    const serialized = JSON.stringify(sanitized)
    // Scrub previews and legacy secret fields (e2e_secret/room_key/public keys) on first read.
    if (serialized !== raw) localStorage.setItem(key, serialized)
    return sanitized.map((c) => ({ ...c, _fromCache: true }))
  } catch {
    return []
  }
}

const setCachedConversations = (userId, convs) => {
  if (!userId) return
  try {
    const toCache = (convs || [])
      .map(sanitizeCachedConversation)
      .filter(Boolean)
      .slice(0, 50)
    localStorage.setItem(`jdlx_chat_cache_convs_${userId}`, JSON.stringify(toCache))
  } catch {
    /* ignore */
  }
}

const getCachedFriends = (userId) => {
  if (!userId) return []
  try {
    const key = `jdlx_chat_cache_friends_${userId}`
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const sanitized = parsed.map(sanitizeCachedFriend).filter(Boolean)
    const serialized = JSON.stringify(sanitized)
    if (serialized !== raw) localStorage.setItem(key, serialized)
    return sanitized
  } catch {
    return []
  }
}

const setCachedFriends = (userId, friends) => {
  if (!userId) return
  try {
    const toCache = (friends || []).map(sanitizeCachedFriend).filter(Boolean)
    localStorage.setItem(`jdlx_chat_cache_friends_${userId}`, JSON.stringify(toCache))
  } catch {
    /* ignore */
  }
}

const getCachedActiveRoomId = (userId) => {
  if (!userId) return null
  try {
    const raw = localStorage.getItem(`jdlx_chat_cache_active_room_${userId}`)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

const setCachedActiveRoomId = (userId, roomId) => {
  if (!userId) return
  try {
    if (roomId) localStorage.setItem(`jdlx_chat_cache_active_room_${userId}`, JSON.stringify(roomId))
    else localStorage.removeItem(`jdlx_chat_cache_active_room_${userId}`)
  } catch {
    /* ignore */
  }
}

const getCachedMessages = (userId, roomId) => {
  if (!userId || !roomId) return []
  try {
    const key = `jdlx_chat_cache_msgs_${userId}_${roomId}`
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const sanitized = parsed.map(sanitizeCachedMessage).filter(Boolean)
    const serialized = JSON.stringify(sanitized)
    // Scrub plaintext cached by older builds on the first read.
    if (serialized !== raw) localStorage.setItem(key, serialized)
    return sanitized.map((m) => ({ ...m, _fromCache: true }))
  } catch {
    return []
  }
}

const setCachedMessages = (userId, roomId, msgs) => {
  if (!userId || !roomId) return
  try {
    const toCache = recentCachedMessages(msgs || [])
    if (toCache.length === 0) {
      localStorage.removeItem(`jdlx_chat_cache_msgs_${userId}_${roomId}`)
    } else {
      localStorage.setItem(`jdlx_chat_cache_msgs_${userId}_${roomId}`, JSON.stringify(toCache))
    }
  } catch {
    /* ignore */
  }
}

// One-time migration for caches written by older builds: strip every cached
// plaintext message/preview, not just the room the user happens to open first.
const scrubLegacyChatCaches = () => {
  try {
    const keys = []
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)
      if (key && (key.startsWith('jdlx_chat_cache_msgs_') || key.startsWith('jdlx_chat_cache_convs_'))) {
        keys.push(key)
      }
    }
    keys.forEach((key) => {
      const raw = localStorage.getItem(key)
      if (!raw) return
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed) || parsed.length === 0) {
        if (key.startsWith('jdlx_chat_cache_msgs_')) localStorage.removeItem(key)
        return
      }
      const sanitized = key.startsWith('jdlx_chat_cache_msgs_')
        ? parsed.map(sanitizeCachedMessage).filter(Boolean)
        : parsed.map(sanitizeCachedConversation).filter(Boolean)
      if (sanitized.length === 0 && key.startsWith('jdlx_chat_cache_msgs_')) {
        localStorage.removeItem(key)
      } else {
        const serialized = JSON.stringify(sanitized)
        if (serialized !== raw) localStorage.setItem(key, serialized)
      }
    })
  } catch {
    /* ignore */
  }
}

scrubLegacyChatCaches()

// Remove this account's offline chat caches and local key-recovery markers.
// E2EE identity deletion is handled by clearIdentity() in chatCrypto.
const viewOnceConsumeInFlight = new Map()
const MAX_LOCAL_VO_CONSUMED_IDS = 500
const readLocalVoConsumedSet = (uid) => {
  if (!uid) return new Set()
  try {
    const raw = localStorage.getItem(`jdlx_vo_consumed_${uid}`)
    const arr = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(arr) ? arr.map(String) : [])
  } catch {
    return new Set()
  }
}
const addLocalVoConsumedId = (uid, messageId) => {
  if (!uid || !messageId) return
  try {
    const key = `jdlx_vo_consumed_${uid}`
    const raw = localStorage.getItem(key)
    const arr = raw ? JSON.parse(raw) : []
    const idStr = String(messageId)
    const next = Array.isArray(arr) ? arr.map(String).filter((x) => x !== idStr) : []
    next.push(idStr)
    if (next.length > MAX_LOCAL_VO_CONSUMED_IDS) {
      next.splice(0, next.length - MAX_LOCAL_VO_CONSUMED_IDS)
    }
    localStorage.setItem(key, JSON.stringify(next))
  } catch { /* ignore storage errors */ }
}
const viewOnceConsumedMemory = new Set()

const patchMessageViewOnceConsumed = (set, roomId, messageId) => {
  set((s) => {
    let consumedType = null
    const messages = s.messages.map((m) => {
      if (!sameId(m.id, messageId) || !sameId(m.room_id, roomId)) return m
      consumedType = m.message_type
      return { ...m, media_url: null, view_once_consumed_at: m.view_once_consumed_at || Date.now() }
    })
    if (!consumedType) return { messages }
    const label = consumedType === 'video' ? 'Video (viewed once)' : 'Photo (viewed once)'
    const conversations = (s.conversations || []).map((c) => (
      sameId(c.id, roomId) && sameId(c.last_message_id, messageId)
        ? { ...c, last_message: label }
        : c
    ))
    return { messages, conversations }
  })
}

const markVoConsumedEverywhere = (set, uid, roomId, messageId) => {
  if (!messageId) return
  const memKey = `${uid || ''}:${messageId}`
  viewOnceConsumedMemory.add(memKey)
  addLocalVoConsumedId(uid, messageId)
  patchMessageViewOnceConsumed(set, roomId, messageId)
}

const isVoConsumedLocally = (uid, messageId) => {
  if (!messageId) return false
  if (viewOnceConsumedMemory.has(`${uid || ''}:${messageId}`)) return true
  return readLocalVoConsumedSet(uid).has(String(messageId))
}

const clearUserChatCaches = (userId) => {
  if (!userId) return
  const uid = String(userId)
  clearUserSyncState(uid)
  for (const k of [...viewOnceConsumedMemory]) {
    if (k.startsWith(`${uid}:`)) viewOnceConsumedMemory.delete(k)
  }
  const exactKeys = new Set([
    `jdlx_chat_cache_convs_${uid}`,
    `jdlx_chat_cache_friends_${uid}`,
    `jdlx_chat_cache_active_room_${uid}`,
    `jdlx_chat_pubkey_synced_${uid}`,
    `jdlx_chat_recovery_pin_set_${uid}`,
    `jdlx_chat_recovery_snoozed_${uid}`,
    `jdlx_vo_consumed_${uid}`,
    'jdlx_chat_contact_custom_data',
    'jdlx_chat_drafts',
    'jdlx_chat_disappearing_settings',
    'jdlx_chat_starred_messages'
  ])
  const messagePrefix = `jdlx_chat_cache_msgs_${uid}_`
  const deliveredPrefix = `jdlx_chat_delivered_${uid}_`
  try {
    const keys = []
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)
      if (key && (exactKeys.has(key) || key.startsWith(messagePrefix) || key.startsWith(deliveredPrefix))) {
        keys.push(key)
      }
    }
    keys.forEach((key) => localStorage.removeItem(key))
    clearAccountPrefKeys(localStorage, userId)
  } catch {
    /* ignore storage errors */
  }
  clearUserLocalVault(uid).catch(() => {})
  void removeHistory(uid)
}

function reconcileRoomClearWatermark(uid, roomId, incomingWatermark, get, set) {
  if (!roomId) return 0
  const roomKey = String(roomId)
  const prevWatermark = Number(get().clearedUptoByRoom?.[roomKey] || 0)
  const effective = Math.max(prevWatermark, Number(incomingWatermark) || 0)
  if (effective <= 0) return 0

  if (effective > prevWatermark) {
    if (uid) {
      void removeHistory(uid, roomId, { through: effective })
      clearArchivedConfirmedForPrefix(`${uid}:${roomId}:`)
      // Prune (or drop) any in-memory room snapshot so cleared rows never resurrect on switch-back.
      const ramKey = buildRoomMemoryCacheKey(uid, roomId)
      const ramEntry = ramKey ? decryptedRoomMemoryCache.get(ramKey) : null
      if (ramEntry) {
        const remaining = pruneMessagesByClearWatermark(ramEntry.messages, effective)
        if (remaining.length === 0) {
          decryptedRoomMemoryCache.delete(ramKey)
        } else {
          decryptedRoomMemoryCache.set(ramKey, { ...ramEntry, messages: remaining, clearedUpto: effective })
        }
      }
    }
    set((state) => ({
      clearedUptoByRoom: { ...(state.clearedUptoByRoom || {}), [roomKey]: effective },
    }))
  }

  if (uid) {
    const cached = getCachedMessages(uid, roomId)
    if (cached.length > 0) {
      const prunedCache = pruneMessagesByClearWatermark(cached, effective)
      if (prunedCache.length !== cached.length) {
        setCachedMessages(uid, roomId, prunedCache)
      }
    }
  }

  if (sameId(get().activeRoomId, roomId)) {
    const live = get().messages || []
    const prunedLive = pruneMessagesByClearWatermark(live, effective)
    if (prunedLive.length !== live.length) {
      olderMessagesRequestVersion++
      set((state) => ({
        messages: prunedLive,
        loadingOlderMessages: false,
        messagesHasMore: prunedLive.length >= 35,
        ...(prunedLive.length === 0
          ? {
              conversations: (state.conversations || []).map((c) =>
                sameId(c.id, roomId)
                  ? { ...c, last_message: '', last_message_user_id: null, last_message_type: 'text', last_message_is_read: false }
                  : c
              ),
              activeConversation:
                state.activeConversation && sameId(state.activeConversation.id, roomId)
                  ? { ...state.activeConversation, last_message: '', last_message_user_id: null, last_message_type: 'text', last_message_is_read: false }
                  : state.activeConversation,
            }
          : {}),
      }))
      if (uid) setCachedMessages(uid, roomId, prunedLive)
    }
  }

  return effective
}

function getStoredDeliveredId(uid, roomId) {
  if (!uid || !roomId) return 0
  try {
    return Number(localStorage.getItem(`jdlx_chat_delivered_${uid}_${roomId}`)) || 0
  } catch {
    return 0
  }
}

function setStoredDeliveredId(uid, roomId, deliveredId) {
  if (!uid || !roomId || !deliveredId) return
  try {
    const current = getStoredDeliveredId(uid, roomId)
    if (deliveredId > current) {
      localStorage.setItem(`jdlx_chat_delivered_${uid}_${roomId}`, String(deliveredId))
    }
  } catch {
    /* storage blocked */
  }
}

const isDesktopViewport = () => (
  typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia('(min-width: 768px)').matches
)

const INITIAL_CONVERSATIONS = []
const INITIAL_FRIENDS = []
const INITIAL_ACTIVE_CONV = null
const INITIAL_ACTIVE_ROOM_ID = null
const INITIAL_MESSAGES = []
const INITIAL_DELIVERED_ID = 0

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Safe helper to dispatch one-off Supabase user broadcast pings without leaking channels
function sendSupabaseUserAlert(targetUserId, event, payload) {
  if (!supabase || !targetUserId) return
  // Never emit room IDs, message IDs, or receipt timing onto unauthenticated
  // public `chat_user_<id>` topics when private channels are enabled.
  const policy = resolveRealtimeChannelConfig({
    privateChannelsEnabled: SUPABASE_PRIVATE_CHANNELS,
    privateReady: realtimeAuthReady,
  })
  if (!policy.allowPublicUserBroadcast) return
  if (!supabase || !targetUserId) return
  try {
    const channelName = `chat_user_${targetUserId}`
    const existing = (typeof supabase.getChannels === 'function' ? supabase.getChannels() : [])
      .find((c) => c.topic === `realtime:${channelName}`)

    if (existing) {
      if (existing.state === 'joined') {
        existing.send({ type: 'broadcast', event, payload }).catch(() => {})
      } else {
        existing.subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            existing.send({ type: 'broadcast', event, payload }).catch(() => {})
          }
        })
      }
      return
    }

    const chan = supabase.channel(channelName)
    let cleanedUp = false
    const cleanup = () => {
      if (cleanedUp) return
      cleanedUp = true
      clearTimeout(timer)
      try {
        chan.unsubscribe().finally(() => {
          supabase.removeChannel(chan)
        })
      } catch {
        try { supabase.removeChannel(chan) } catch { /* ignore */ }
      }
    }
    const timer = setTimeout(cleanup, 4000)

    chan.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        chan.send({ type: 'broadcast', event, payload })
          .catch(() => {})
          .finally(() => {
            setTimeout(cleanup, 300)
          })
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        cleanup()
      }
    })
  } catch (err) {
    console.warn('[SUPABASE] sendSupabaseUserAlert error:', err)
  }
}

// One conversation refresh at a time. Startup and realtime can ask for the
// same inbox simultaneously; without this they duplicate the network call and
// the crypto work for every preview.
let conversationsInFlight = null
let featureFlagsInFlight = null
let conversationsRefreshQueued = false
let conversationsQueuedPromise = null
let conversationsDebounceTimer = null
let conversationsStateEpoch = 0
let blockedListVersion = 0
let friendsListVersion = 0
let contactSuggestionsVersion = 0
const blockEdits = new Set()
let syncProfileInFlight = null
let lastProfileSyncAt = 0

// A rotation may finish after a profile save. Accept a newly discovered DOB
// but let /auth/session reconcile edits to an already known birthday.
function userFromTokenRefresh(current, refreshed) {
  if (!refreshed) return current
  if (!sameId(current?.id, refreshed.id)) return refreshed
  const merged = { ...current, ...refreshed }
  if (current.date_of_birth) merged.date_of_birth = current.date_of_birth
  for (const field of ['name', 'username', 'profile_image', 'gender', 'bio']) {
    if (Object.hasOwn(current, field)) merged[field] = current[field]
  }
  return merged
}
const CHAT_PROFILE_SYNC_COOLDOWN_MS = 25000
const roomMessagesInFlightByRoom = new Map()
const roomMessagesQueuedByRoom = new Map()
let olderMessagesRequestVersion = 0
let reconnectRequestVersion = 0

// Ignore snapshots taken before a snooze, dismissal, mute or confirmed send.
function removeReconnectSuggestion(set, roomId) {
  reconnectRequestVersion++
  set((state) => ({
    reconnectSuggestions: state.reconnectSuggestions.filter((s) => !sameId(s.room_id, roomId)),
    reconnectOpenedRoomId: sameId(state.reconnectOpenedRoomId, roomId) ? null : state.reconnectOpenedRoomId,
  }))
}

function confirmReconnectSend(get, set, roomId, fromReconnect) {
  const state = get()
  if (!state.reconnectSuggestions.some((s) => sameId(s.room_id, roomId))) return
  removeReconnectSuggestion(set, roomId)
  if (fromReconnect && state.featureFlags.reconnect_mvp !== false && state.reconnectSettings.enabled) {
    state.trackInnovationEvent('reconnect_mvp', 'reconnected')
  }
}
const roomCallsInFlightByRoom = new Map()
const roomCallsQueuedByRoom = new Map()
const previewDecryptCache = new Map()
// One trailing inbox/unread refresh per burst of sends. Every send used to
// fire two extra API calls on the same small server thread pool.
let postSendRefreshTimer = null

// A locked room must not fetch, hydrate, subscribe, or send receipts until
// the user unlocks it for this session via ChatLockGate.
function isRoomLockedForSession(get, roomId) {
  const uid = get().chatUser?.id
  if (!uid || roomId == null) return false
  return isChatLocked(uid, roomId) && !isChatUnlockedInSession(roomId)
}

function scheduleConversationsRefresh(get, delayMs = 150) {
  if (conversationsDebounceTimer) return
  conversationsDebounceTimer = setTimeout(() => {
    conversationsDebounceTimer = null
    if (get().chatToken) {
      get().fetchConversations().catch(() => {})
    }
  }, delayMs)
}

const CHAT_THEMES = new Set(['system', 'light', 'dark'])

const getStoredChatTheme = () => {
  if (isIOSDevice()) return 'dark'
  try {
    const stored = localStorage.getItem(CHAT_THEME_KEY)
    return CHAT_THEMES.has(stored) ? stored : 'system'
  } catch {
    return 'system'
  }
}

const getSystemPrefersDark = () => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  } catch {
    return true
  }
}

const resolveChatTheme = (preference, systemPrefersDark) => {
  if (isIOSDevice()) return 'dark'
  if (preference === 'light' || preference === 'dark') return preference
  return systemPrefersDark ? 'dark' : 'light'
}

const INITIAL_CHAT_THEME = getStoredChatTheme()
const INITIAL_SYSTEM_DARK = getSystemPrefersDark()

const getStoredTermsAccepted = () => {
  try {
    const raw = localStorage.getItem(TERMS_ACCEPTED_KEY)
    if (!raw) return { accepted: false, at: null }
    const parsed = JSON.parse(raw)
    return { accepted: Boolean(parsed?.accepted), at: parsed?.at || null }
  } catch {
    return { accepted: false, at: null }
  }
}

const INITIAL_TERMS = getStoredTermsAccepted()

// Coalesce rapid sends and album saves into small, idempotent requests.
// Only one request per room is pending on the network. If both attempts
// fail, the original server payload remains eligible on the next fetch.
const saveReceipts = new Map()
async function queueSaveReceipts(get, uid, room, saved, valid) {
  const key = JSON.stringify([uid, room])
  let queue = saveReceipts.get(key)
  if (!queue) {
    queue = new Map()
    saveReceipts.set(key, queue)
    queue.done = (async () => {
      await wait(350)
      while (queue.size) {
        const batch = Array.from(queue.values()).slice(0, 100)
        for (const { receipt } of batch) queue.delete(receipt.id)
        for (let attempt = 0; attempt < 2; attempt++) {
          const receipts = batch.filter((item) => item.valid(item.receipt.id)).map((item) => item.receipt)
          if (!receipts.length) break
          const response = await apiFetch(`/chat/rooms/${room}/saved`, {
            method: 'POST', headers: { Authorization: `Bearer ${get().chatToken}` },
            body: JSON.stringify({ saved: receipts }),
          }).catch(() => null)
          if (response && response.status < 500 && response.status !== 429) break
          if (attempt === 0) await wait(1500)
        }
      }
      saveReceipts.delete(key)
    })()
  }
  for (const { receipt } of saved) queue.set(receipt.id, { receipt, valid })
  return queue.done
}

// Save independently of rendering, polling and read receipts.
function archiveRoomPage(get, set, uid, room, messages, identity) {
  if (!uid || !room || !messages.length || !sameId(get().chatUser?.id, uid)) return
  const active = () => sameId(get().chatUser?.id, uid) && Boolean(get().chatToken) &&
    get().identityKeypair?.publicKeyB64 === identity?.publicKeyB64
  const through = Number(get().clearedUptoByRoom?.[String(room)]) || 0
  const pruned = pruneMessagesByClearWatermark(messages, through)
  for (const m of pruned) {
    if (m.deleted || m.message_type === 'deleted') {
      archivedConfirmedVersions.delete(`${uid}:${room}:${m.id}`)
      void removeHistory(uid, room, { id: m.id })
    }
  }
  // Skip rows already verified as saved in this session with the exact same archive_version.
  const page = pruned.filter((m) => (
    !m?.archive_version || archivedConfirmedVersions.get(`${uid}:${room}:${m.id}`) !== m.archive_version
  ))
  if (!page.length) return
  void archiveMessages({
    uid, room, identity, messages: page, active,
    download: (m) => downloadHistoryFile(m, getChatPhotoCandidates(m.media_url), BACKEND_ORIGIN),
    confirm: (saved, valid) => {
      if (!active()) return
      for (const { receipt } of saved) {
        markArchivedConfirmed(uid, room, receipt.id, receipt.version)
      }
      const media = new Map(saved.filter(({ stored }) => stored.media_url)
        .map(({ stored }) => [stored.id, stored]))
      if (media.size && sameId(room, get().activeRoomId)) {
        set((state) => ({
          messages: state.messages.map((m) => {
            const copy = media.get(m.id)
            return copy && !m.deleted && m.archive_version === copy.archive_version
              ? { ...m, _fileType: copy._fileType, _fromHistory: true } : m
          }),
        }))
      }
      return queueSaveReceipts(get, uid, room, saved, valid)
    },
  })
}

// Decrypt one stored message: v2 = true E2EE (ECDH identity key, server never
// sees the key), v1 = legacy server-known room secret. Anything else is plain.
async function decryptStoredMessage(m, roomId, activeConv, identity) {
  if (m?.archived && !m.deleted) {
    const uid = useChatStore.getState().chatUser?.id
    const saved = await readHistoryMessage(uid, roomId, m.id, identity)
    if (!saved) return { ...m, _archiveUnavailable: true, _locked: true }
    // The server owns mutable metadata, including visibility, edits and ticks.
    return { ...saved, ...m, message: saved.message, media_url: saved.media_url, _locked: false }
  }
  const raw = (m?.raw_message && isEncryptedMessage(m.raw_message))
    ? m.raw_message
    : (m?.message || '')
  if (!raw || typeof raw !== 'string') return { ...m, is_e2e_encrypted: false, message: raw }

  const state = useChatStore.getState()
  const currentMyId = state.chatUser?.id
  if (m?.view_once && m.id && currentMyId && !sameId(m.user_id, currentMyId) && isVoConsumedLocally(currentMyId, m.id)) {
    if (!m.view_once_consumed_at) {
      setTimeout(() => {
        useChatStore.getState().consumeViewOnceMessage(roomId, m.id).catch(() => {})
      }, 0)
    }
    m = { ...m, media_url: null, view_once_consumed_at: m.view_once_consumed_at || Date.now() }
  }
  const myPubKey = state.identityPublicKey
  const convs = state.conversations || []
  const foundConv = convs.find((c) => sameId(c.id, roomId))
  const conv = (activeConv && sameId(activeConv.id, roomId)) ? activeConv : (foundConv || activeConv)

  // 1. Resolve peer public key candidates (ordered from most reliable to fallback)
  const candidateKeys = []

  // If message was sent by peer, sender_public_key is the peer key
  if (m?.sender_public_key && (!currentMyId || !sameId(m.user_id, currentMyId))) {
    candidateKeys.push(m.sender_public_key)
  }
  // If message was sent by me, recipient_public_key is the peer key
  if (m?.recipient_public_key && currentMyId && sameId(m.user_id, currentMyId)) {
    candidateKeys.push(m.recipient_public_key)
  }
  // The conversation contact's public key (the other user in this 1-on-1 chat)
  const convPeerKey = conv?.contact_public_key || conv?.other_user?.public_key || null
  if (convPeerKey) {
    candidateKeys.push(convPeerKey)
  }
  if (foundConv?.contact_public_key) {
    candidateKeys.push(foundConv.contact_public_key)
  }
  // m.contact_public_key (ONLY IF it does not match my own public key!)
  if (m?.contact_public_key && (!myPubKey || m.contact_public_key !== myPubKey)) {
    candidateKeys.push(m.contact_public_key)
  }

  // Filter out any duplicates and invalid / own keys
  const peerKeys = [...new Set(candidateKeys)].filter(
    (k) => k && typeof k === 'string' && k.trim().length > 0 && (!myPubKey || k.trim() !== myPubKey.trim())
  )

  // 2. Resolve room secret
  const roomSecret = (
    m?.e2e_secret ||
    conv?.e2e_secret ||
    conv?.room_key ||
    null
  )

  const resolvedIdentity = identity || state.identityKeypair
  const isSystemOrNonText = Boolean(
    m?.deleted ||
    m?.message_type === 'deleted' ||
    m?.message_type === 'call' ||
    m?.sender_type === 'system' ||
    (m?.media_url && (!raw || raw === 'Sent an attachment'))
  )

  const dec = await decryptMessageForRoom(raw, {
    roomId,
    conv,
    identity: resolvedIdentity,
    peerKeys,
    roomSecret,
    isSystemOrNonText,
  })

  // Setting up a Recovery PIN can rotate ECDH keys while the server still
  // holds the original ciphertext. Only reuse an exact, previously verified
  // local copy for this account and message.
  if (dec.locked && identity && !state.identityNeedsPassphrase && m.archive_version && !m.deleted) {
    const saved = await readHistoryMessage(currentMyId, roomId, m.id, identity)
    const sameMediaBase = (a, b) => String(a || '').split('?')[0] === String(b || '').split('?')[0]
    if (saved?.archive_version === m.archive_version && saved.raw_message === raw && sameMediaBase(saved.media_url, m.media_url)) {
      return { ...saved, ...m, message: saved.message, _locked: false }
    }
  }

  const env = (!dec.locked && !dec.downgraded && !dec.tampered)
    ? parseEncryptedMediaEnvelope(dec.text)
    : null
  if (env) {
    return {
      ...m,
      is_e2e_encrypted: dec.isEncrypted,
      message: env.caption,
      ...(dec.isEncrypted ? { raw_message: raw } : {}),
      _encMedia: {
        v: env.v,
        keyB64: env.keyB64,
        mime: env.mime,
        name: env.name,
        size: env.size,
        kind: env.kind,
      },
      _locked: false,
      _downgraded: false,
      _e2eeTampered: false,
      _unencryptedWarning: dec.unencryptedWarning,
      _e2eeVersion: dec.e2eeVersion,
    }
  }

  return {
    ...m,
    is_e2e_encrypted: dec.isEncrypted,
    message: dec.text,
    ...(dec.isEncrypted ? { raw_message: raw } : {}),
    _locked: dec.locked,
    _downgraded: dec.downgraded,
    _e2eeTampered: dec.tampered,
    _unencryptedWarning: dec.unencryptedWarning,
    _e2eeVersion: dec.e2eeVersion,
  }
}

// A new key may unlock a few old rows. Only allocate promises for those
// candidates and never overwrite messages edited or received while waiting.
async function retryLockedRows(get, roomId, activeConv, identity, signature, isCurrent) {
  const locked = get().messages.filter((m) => isMessageLockedPlaceholder(m) &&
    m._attemptedKeySig !== signature && (m.raw_message || isEncryptedMessage(m.message)))
  if (!locked.length) return get().messages
  const entries = await mapChatBatches(locked, async (m) => [
    m, stampMessageKeySignature(await decryptStoredMessage(m, roomId, activeConv, identity), signature),
  ], isCurrent)
  if (!entries) return null
  const updates = new Map(entries)
  return get().messages.map((m) => updates.get(m) || m)
}

// Read (or create) the local identity key without waiting for the key-publish
// request. Rendering the inbox only needs the local key; publishing can finish
// in the background.
async function ensureLocalIdentity(get, set) {
  const existing = get().identityKeypair
  if (existing) return existing
  // A PIN-encrypted backup was already found; do not re-download it on every
  // poll. unlockWithRecoveryPin clears this flag after a successful restore.
  if (get().identityNeedsPassphrase) return null
  const uid = get().chatUser?.id
  if (!uid) return null
  try {
    let identity = await readIdentity(uid)
    if (!identity?.privateKey) {
      // Cross-device recovery: check if the server holds a backup.
      let backup = null
      const token = get().chatToken
      if (token) {
        try {
          const res = await apiFetch('/chat/keys/backup', {
            headers: { Authorization: `Bearer ${token}` }
          })
          const json = await res.json()
          if (res.ok && json.success) backup = json.data?.identity_backup || null
        } catch {
          /* ignore */
        }
      }

      if (isEncryptedIdentityBackup(backup)) {
        // Do not silently replace a recoverable identity with a new keypair;
        // wait for the user to enter their recovery PIN (or start fresh).
        set({ identityNeedsPassphrase: true, identityHasBackup: true })
        return null
      }
      if (backup) {
        // Legacy plaintext backup from an older build: import non-extractable
        // cleanly, then prompt PIN setup to migrate it safely.
        identity = await restoreIdentityFromJwkString(uid, backup, { extractable: false })
      }
      if (!identity?.privateKey) {
        // Offline sessions must never mint a fresh keypair before checking the
        // server for an existing Recovery PIN backup.
        if (!get().chatToken) return null
        // Born extractable on purpose: the first Recovery PIN setup must be
        // able to back up THIS key (saveRecoveryPin then hardens the local
        // copy to non-extractable). A non-extractable newborn could only be
        // backed up by rotating it — silently orphaning its messages.
        identity = await getOrCreateIdentityKeypair(uid, null, { extractable: true })
      }
    }
    if (!identity) return null
    if (!sameId(get().chatUser?.id, uid)) return null
    let pinSetFlag = Boolean(get().identityHasBackup || get().chatUser?.has_key_backup)
    try {
      if (localStorage.getItem(`jdlx_chat_recovery_pin_set_${uid}`) === 'true') {
        pinSetFlag = true
      } else if (pinSetFlag) {
        localStorage.setItem(`jdlx_chat_recovery_pin_set_${uid}`, 'true')
      }
    } catch {
      /* ignore */
    }
    set({
      identityKeypair: identity,
      identityPublicKey: identity.publicKeyB64,
      identityUserId: String(uid),
      identityNeedsPassphrase: false,
      identityHasBackup: Boolean(pinSetFlag),
    })
    return identity
  } catch {
    return null
  }
}

export const useChatStore = create((set, get) => ({
  chatToken: null,
  chatUser: null,
  offlineSession: false,
  // Hydrated from utils/appLock persistence at creation so a cold load
  // with the lock on renders locked on the very first frame (no unlocked
  // flash). appLockPin is a boolean marker only — the PIN itself is never
  // kept in state (only its salted hash is persisted by the util).
  appLockEnabled: loadAppLockEnabled(),
  appLockPin: loadHasAppLockPin(),
  appLockUnlocked: loadAppUnlocked(),
  authHydrating: hasChatSessionHint(),
  sessionReconnectPending: false,
  chatTheme: INITIAL_CHAT_THEME,
  termsAccepted: INITIAL_TERMS.accepted,
  termsAcceptedAt: INITIAL_TERMS.at,
  systemPrefersDark: INITIAL_SYSTEM_DARK,
  resolvedChatTheme: resolveChatTheme(INITIAL_CHAT_THEME, INITIAL_SYSTEM_DARK),
  officialChatLogo: '/logo192.png',
  officialChatName: 'JDLX Chat',
  supportEmail: DEFAULT_SUPPORT_EMAIL,
  registrationEnabled: true,
  maintenanceEnabled: false,
  maintenanceMessage: '',
  activeRoom: null,
  activeRoomId: INITIAL_ACTIVE_ROOM_ID,
  activeConversation: INITIAL_ACTIVE_CONV,
  notificationHomeOnly: false,
  conversations: INITIAL_CONVERSATIONS,
  teamUpdatesSummary: null,
  teamUpdatesOpen: false,
  friends: INITIAL_FRIENDS,
  blockedUsers: [],
  blockedUsersLoading: false,
  blockedUsersError: false,
  incomingRequests: [],
  outgoingRequests: [],
  pendingRequestsCount: 0,
  friendsLoadState: 'idle',
  inviteInfo: null,
  contactSuggestions: [],
  unregisteredContacts: [],
  contactsPermission: isCapacitorNative() ? 'prompt' : 'unsupported',
  contactsSyncing: false,
  contactsSyncedAt: 0,
  contactsSyncedCount: 0,
  messages: INITIAL_MESSAGES,
  messagesLoading: Boolean(INITIAL_ACTIVE_ROOM_ID && (!INITIAL_MESSAGES || INITIAL_MESSAGES.length === 0)),
  messagesHasMore: false,
  loadingOlderMessages: false,
  // Session-only chat list status overlays (never persisted to disk/localStorage
  // and never populated for locked rooms).
  lastReactionByRoom: {},
  pendingSendByRoom: {},
  // True E2EE material: private key stays in IndexedDB, only the public key is
  // published to the backend.
  identityKeypair: null,
  identityPublicKey: '',
  identityUserId: null,
  identityPublished: false,
  // True when this device found a PIN-encrypted backup but has no local key.
  // Chat stays readable in locked mode until the user unlocks with the PIN.
  identityNeedsPassphrase: false,
  identityHasBackup: false,
  // Bumped by the Security tab to reopen the recovery-PIN dialog manually.
  recoveryPromptNonce: 0,
  // Realtime (long-poll) state for the open room
  peerTyping: false,
  peerTypingUser: null,
  peerOnline: false,
  // True once Supabase presence has reported the room peer; while connected,
  // presence is authoritative over the slower server heartbeat window.
  _peerPresenceKnown: false,
  peerLastReadId: 0,
  peerLastDeliveredId: INITIAL_DELIVERED_ID || 0,
  realtimeAbort: null,
  realtimeRoomId: null,
  eventsCursor: 0,
  // Long-poll for friend requests/accepts (independent of any room).
  socialRealtimeAbort: null,
  socialRealtimeRevision: '',
  // Supabase WebSocket Realtime Channels
  supabaseRoomChannel: null,
  supabaseUserChannel: null,
  _typingTimer: null,
  _selfTypingStopTimer: null,
  _selfTypingRoomId: null,
  _lastTypingSentAt: 0,
  notifications: [],
  broadcastHistory: [],
  unreadCount: 0,
  clearedUptoByRoom: {},
  loading: false,
  sending: false,
  conversationsLoading: false,
  conversationsLoaded: false,
  conversationsError: null,
  messagesError: null,
  _presenceVisibilityHandler: null,
  error: null,
  // ── Innovation Order 1 & 2 state (Feature Flags, Mood Connect, Reconnect, Capsules, Memories) ──
  featureFlagStatus: 'idle',
  featureFlags: {
    reconnect_mvp: true,
    mood_connect: true,
    privacy_shield: true,
    secret_capsule: true,
    our_memories: true,
    ghost_mode: true,
    status_stories: true,
  },
  myStatuses: [],
  friendStatuses: [],
  statusesLoading: false,
  ghostSettings: {
    hide_online_status: false,
    hide_last_seen: false,
    hide_read_receipts: false,
    hide_typing_indicator: false,
    updated_at: null,
  },
  ghostLoading: false,
  capsulesByRoom: {},
  capsulesLoading: false,
  memories: [],
  savedMemoryMessageIds: [],
  memoriesStats: { total_count: 0, approx_bytes: 0, by_label: {} },
  memoriesLoading: false,
  myMood: null,
  moodCheckin: null,
  moodSaving: false,
  moodCatalog: [
    { key: 'happy', label: 'Happy', emoji: '😊', hint: 'Up for chatting' },
    { key: 'okay', label: 'Doing Okay', emoji: '🙂', hint: 'Chill & around' },
    { key: 'need_to_talk', label: 'Want to Talk', emoji: '💬', hint: 'Would love company' },
    { key: 'low', label: 'Feeling Low', emoji: '🌧️', hint: 'Taking things slow' },
    { key: 'stressed', label: 'Stressed', emoji: '😮‍💨', hint: 'Busy or overwhelmed' },
    { key: 'need_space', label: 'Need Space', emoji: '🌙', hint: 'Quiet time right now' },
    { key: 'busy', label: 'Busy', emoji: '⚡', hint: 'Replies may be delayed' },
    { key: 'celebrating', label: 'Celebrating', emoji: '🎉', hint: 'Good news today' },
  ],
  moodQuickReplies: [
    { key: 'sending_hug', label: 'Sending a warm hug', emoji: '🫂' },
    { key: 'here_for_you', label: 'Here whenever you want to talk', emoji: '💛' },
    { key: 'ping_when_free', label: "Ping me when you're free", emoji: '👋' },
    { key: 'take_your_time', label: 'Take your time, no rush', emoji: '🌿' },
    { key: 'lets_chat', label: 'Want to hop on a quick chat?', emoji: '💬' },
    { key: 'happy_for_you', label: 'So happy for you!', emoji: '🎉' },
  ],
  friendMoods: [],
  moodResponses: [],
  reconnectSettings: {
    enabled: true,
    milestones: [7],
    quiet_start: '22:00',
    quiet_end: '08:00',
    lock_screen_privacy: true,
    timezone: 'Asia/Kolkata',
    reminder_language: 'mixed',
  },
  reconnectSuggestions: [],
  reconnectOpenedRoomId: null,
  reconnectMutedRooms: [],
  reconnectInQuietHours: false,
  // ── Voice / Video call state ──
  activeCall: null,            // { roomId, callType, callerId, calleeId, state, ... }
  callRejoinOffer: null,       // live call found on the server after an app/PWA reopen
  callLocalStream: null,       // MediaStream (mic)
  callRemoteStream: null,      // MediaStream (peer audio)
  callPeerConnection: null,    // RTCPeerConnection
  callIsMuted: false,
  callSpeakerMode: CALL_SPEAKER_MODES.LOUD,
  callIsSpeakerOn: true,
  callHeadsetInfo: { connected: false, type: '' },
  callIsCameraOff: false,
  callCameraFacing: 'user',
  callIsMinimized: false,
  callTimerSeconds: 0,
  // Live RTCPeerConnection state ('connecting' until ICE + DTLS finish), so the
  // call screen can say "Connecting…" instead of pretending the call is up.
  callConnectionState: null,
  callTimerRef: null,
  // Summary shown right after a call drops (who, how long, what happened).
  callEndedInfo: null,
  // Call history sheet (GET /chat/calls/history).
  callHistory: [],
  callHistoryLoading: false,
  callHistoryError: null,
  callHistoryOpen: false,
  // Per-room call events rendered chronologically in the active chat timeline.
  roomCalls: [],
  roomCallsRoomId: null,
  callAbortController: null,   // in-call poller (pollCallState)
  callWatchAbortController: null, // passive incoming-call watcher (startCallWatcher)
  callDeepLinkHandled: null,   // dedupes answer/decline deep links from native UI
  // Active live-location share by this device: { sessionId, roomId, userId, expiresAt(ms) }.
  liveLocation: null,
  // Current 1:1 poll for the active/last-fetched direct room: { roomId, poll }.
  directPoll: null,

  fetchChatBranding: async () => {
    try {
      // Public branding route; the login page has no session yet, so the
      // admin-only /chat/admin/settings is not an option here.
      const res = await apiFetch('/chat/branding')
      const json = await res.json()
      if (res.ok && json.data) {
        set({
          officialChatLogo: json.data.official_chat_logo || '/logo192.png',
          officialChatName: json.data.official_chat_name || 'JDLX Chat',
          // Runtime gates ride along with branding. Absent fields (older
          // backend during rollout) keep the historical defaults.
          supportEmail: json.data.support_email || DEFAULT_SUPPORT_EMAIL,
          registrationEnabled: json.data.registration_enabled !== false,
          maintenanceEnabled: json.data.maintenance_enabled === true,
          maintenanceMessage: typeof json.data.maintenance_message === 'string' ? json.data.maintenance_message : ''
        })
        return json.data
      }
    } catch (e) {
      console.warn('Failed to load chat branding:', e)
    }
  },

  setChatTheme: (theme) => {
    if (isIOSDevice()) {
      set({ chatTheme: 'dark', resolvedChatTheme: 'dark' })
      return { blocked: true, reason: 'ios_dark_locked' }
    }
    const validTheme = CHAT_THEMES.has(theme) ? theme : 'system'
    try {
      localStorage.setItem(CHAT_THEME_KEY, validTheme)
    } catch (e) {
      console.warn('Storage blocked for chat theme:', e)
    }
    set({
      chatTheme: validTheme,
      resolvedChatTheme: resolveChatTheme(validTheme, get().systemPrefersDark)
    })
    return { blocked: false }
  },

  setSystemPrefersDark: (isDark) => {
    const systemPrefersDark = Boolean(isDark)
    set((state) => ({
      systemPrefersDark,
      resolvedChatTheme: resolveChatTheme(state.chatTheme, systemPrefersDark)
    }))
  },

  // Quick action: System -> the other visual mode -> the remaining visual mode
  // -> System. The full three-way choice lives in Profile & Appearance.
  toggleChatTheme: () => {
    if (isIOSDevice()) {
      set({ chatTheme: 'dark', resolvedChatTheme: 'dark' })
      return { blocked: true, reason: 'ios_dark_locked' }
    }
    const current = get().chatTheme
    if (current === 'system') {
      get().setChatTheme(get().resolvedChatTheme === 'dark' ? 'light' : 'dark')
    } else if (current === 'light') {
      get().setChatTheme('dark')
    } else {
      get().setChatTheme('system')
    }
    return { blocked: false }
  },

  acceptTerms: () => {
    const now = new Date().toISOString()
    try {
      localStorage.setItem(TERMS_ACCEPTED_KEY, JSON.stringify({ accepted: true, at: now }))
    } catch {
      /* storage blocked */
    }
    set({ termsAccepted: true, termsAcceptedAt: now })
  },

  hydrateChatSession: async () => {
    const epoch = getChatSessionEpoch()
    const stale = () => epoch !== getChatSessionEpoch() || chatRestoreBlocked()
    const enterOfflineSessionIfCached = () => {
      if (stale() || !hasStoredChatSessionHint()) return false
      const cachedUser = getCachedUser()
      if (!cachedUser?.id) return false
      const uid = cachedUser.id
      const cachedConvs = getCachedConversations(uid)
      const cachedFriends = getCachedFriends(uid)
      const cachedRoomId = getCachedActiveRoomId(uid)
      let cachedActiveConv = null
      let cachedMsgs = []
      if (cachedConvs.length > 0 && isDesktopViewport() && !get().notificationHomeOnly) {
        if (cachedRoomId) {
          cachedActiveConv = cachedConvs.find((c) => sameId(c.id, cachedRoomId)) || null
        }
        if (!cachedActiveConv) cachedActiveConv = cachedConvs[0]
        if (cachedActiveConv && isChatLocked(uid, cachedActiveConv.id) && !isChatUnlockedInSession(cachedActiveConv.id)) {
          cachedActiveConv = null
        }
        if (cachedActiveConv) {
          cachedMsgs = getCachedMessages(uid, cachedActiveConv.id)
        }
      }
      const nextActiveConv = get().activeConversation || cachedActiveConv
      const nextActiveRoomId = get().activeRoomId || nextActiveConv?.id || null
      const nextConvs = get().conversations.length > 0 ? get().conversations : cachedConvs
      const nextFriends = get().friends.length > 0 ? get().friends : cachedFriends
      const nextMessages = get().messages.length > 0 ? get().messages : cachedMsgs
      set({
        chatToken: null,
        chatUser: get().chatUser?.id && sameId(get().chatUser.id, uid) ? get().chatUser : cachedUser,
        offlineSession: true,
        authHydrating: false,
        sessionReconnectPending: true,
        conversations: nextConvs,
        conversationsLoaded: nextConvs.length > 0 || get().conversationsLoaded,
        friends: nextFriends,
        activeConversation: nextActiveConv,
        activeRoomId: nextActiveRoomId,
        messages: nextMessages,
        messagesLoading: false,
        messagesHasMore: nextMessages.length > 0 || get().messagesHasMore,
      })
      ensureLocalIdentity(get, set).catch(() => {})
      return true
    }

    if (chatRestoreBlocked()) {
      clearCachedUser()
      set({ authHydrating: false, offlineSession: false, sessionReconnectPending: false })
      return false
    }
    if (get().chatToken && get().chatUser) {
      if (get().authHydrating || get().sessionReconnectPending || get().offlineSession) {
        set({ authHydrating: false, offlineSession: false, sessionReconnectPending: false })
      }
      return true
    }
    // The PWA entry route is worth a cookie check, but is not evidence of
    // prior sign-in. Native storage can independently signal a pending retry.
    const hadSessionMarker = hasStoredChatSessionHint()
    // Fast 0ms WhatsApp-style offline launch: if the device reports offline
    // and holds a cached display profile + session marker, enter saved chats
    // immediately instead of hanging on a network request.
    if (
      hadSessionMarker &&
      !getMemoryChatToken() &&
      typeof navigator !== 'undefined' &&
      navigator.onLine === false &&
      enterOfflineSessionIfCached()
    ) {
      return false
    }
    // A previous attempt in this document may already hold a valid access
    // token (refresh succeeded but the /session user lookup failed
    // transiently). Reuse it before rotating again: re-validating the token
    // we have is a single call, spends none of the server's refresh budget,
    // and succeeds the moment the session endpoint recovers. An explicit
    // rejection falls through to the bootstrap refresh below, which keeps
    // owning the explicit-vs-transient logout decision.
    const memoryToken = getMemoryChatToken()
    if (memoryToken) {
      try {
        const res = await apiFetch('/chat/auth/session', {
          headers: { Authorization: `Bearer ${memoryToken}` },
          timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
        })
        const json = await res.json().catch(() => null)
        if (stale()) return false
        if (res.ok && json?.success && json.data?.user) {
          // apiFetch may have rotated the token during its own 401 retry;
          // sign in with the freshest memory token, not the captured one.
          const fresh = getMemoryChatToken()
          if (!fresh) return false
          get().setChatAuth(fresh, json.data.user)
          return true
        }
        if (res.status === 401 || res.status === 403 || (res.status === 404 && json?.success === false)) {
          // If apiFetch's own 401 refresh explicitly rejected and wiped the
          // session, do not fall through into bootstrapChatSession() (which
          // would see no hint/token and re-arm sessionReconnectPending=true).
          if (res.status === 401 && !getMemoryChatToken() && !hasStoredChatSessionHint()) {
            clearCachedUser()
            set({ chatToken: null, chatUser: null, offlineSession: false, authHydrating: false, sessionReconnectPending: false })
            return false
          }
          // Explicitly rejected: fall through to bootstrap refresh below.
        } else {
          if (!enterOfflineSessionIfCached()) {
            set({ authHydrating: false, sessionReconnectPending: Boolean(hadSessionMarker) })
          }
          return false
        }
      } catch {
        if (stale()) return false
        if (!enterOfflineSessionIfCached()) {
          set({ authHydrating: false, sessionReconnectPending: Boolean(hadSessionMarker) })
        }
        return false
      }
    }
    try {
      const result = await bootstrapChatSession()
      if (stale()) return false
      if (result?.token) {
        let resolvedUser = result.user || null
        let userLookupExplicitFailure = false
        if (!resolvedUser) {
          try {
            const res = await apiFetch('/chat/auth/session', {
              headers: { Authorization: `Bearer ${result.token}` },
              timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
            })
            const json = await res.json().catch(() => null)
            if (
              res.status === 401 ||
              res.status === 403 ||
              (res.status === 404 && json?.success === false)
            ) {
              userLookupExplicitFailure = true
            } else if (res.ok && json?.success && json.data?.user) {
              resolvedUser = json.data.user
            }
          } catch {
            /* keep null */
          }
        }
        if (stale()) return false
        if (resolvedUser && getMemoryChatToken()) {
          get().setChatAuth(getMemoryChatToken(), resolvedUser)
          return true
        }
        if (userLookupExplicitFailure) {
          clearMemoryChatToken()
          setChatSessionHint(false)
          clearCachedUser()
          clearNativeRefreshToken().catch(() => {})
          set({ chatToken: null, chatUser: null, offlineSession: false, authHydrating: false, sessionReconnectPending: false })
          return false
        }
        // Refresh succeeded (token is in memory) but /chat/auth/session had a transient failure:
        // preserve the session instead of throwing the user back to /login.
        if (!enterOfflineSessionIfCached()) {
          set({ authHydrating: false, sessionReconnectPending: true })
        }
        return false
      }
      if (result?.isExplicitAuthFailure) {
        clearMemoryChatToken()
        setChatSessionHint(false)
        clearCachedUser()
        clearNativeRefreshToken().catch(() => {})
        set({ chatToken: null, chatUser: null, offlineSession: false, authHydrating: false, sessionReconnectPending: false })
      } else if (!enterOfflineSessionIfCached()) {
        set({
          authHydrating: false,
          sessionReconnectPending: Boolean(hadSessionMarker || result?.retryNative),
        })
      }
    } catch {
      if (stale()) return false
      if (!enterOfflineSessionIfCached()) {
        set({
          authHydrating: false,
          sessionReconnectPending: Boolean(hadSessionMarker),
        })
      }
    }
    return false
  },

  // Keep own profile (including newly updated profile_image across devices/PWAs)
  // synchronized cleanly on app resume, reconnect, and periodic sync cycles.
  syncChatProfile: async ({ force = false } = {}) => {
    const token = get().chatToken
    const currentUser = get().chatUser
    if (!token || !currentUser?.id) return null
    if (!force && Date.now() - lastProfileSyncAt < CHAT_PROFILE_SYNC_COOLDOWN_MS) {
      return currentUser
    }
    if (syncProfileInFlight) return syncProfileInFlight

    const targetUid = currentUser.id
    syncProfileInFlight = (async () => {
      try {
        const res = await apiFetch('/chat/auth/session', {
          headers: { Authorization: `Bearer ${token}` },
          timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
        })
        const json = await res.json().catch(() => null)
        if (!res.ok || !json?.success || !json.data?.user) return null
        const freshUser = json.data.user
        const latestUser = get().chatUser
        if (!latestUser || !sameId(latestUser.id, targetUid) || !sameId(freshUser.id, targetUid)) {
          return null
        }
        // A profile save may have completed while this snapshot was in flight.
        if (latestUser !== currentUser) return latestUser
        lastProfileSyncAt = Date.now()
        const profileFields = ['profile_image', 'name', 'username', 'bio', 'gender', 'email', 'phone', 'role', 'has_key_backup']
        // Undefined is a partial profile. Null is a confirmed missing birthday.
        const dobChanged = freshUser.date_of_birth !== undefined &&
          latestUser.date_of_birth !== freshUser.date_of_birth
        const changed = dobChanged || profileFields.some(
          (field) => (latestUser[field] ?? null) !== (freshUser[field] ?? null)
        )
        const hasBackup = Boolean(freshUser.has_key_backup)
        if (hasBackup) {
          try {
            localStorage.setItem(`jdlx_chat_recovery_pin_set_${targetUid}`, 'true')
          } catch {
            /* ignore */
          }
        }
        if (changed || (hasBackup && !get().identityHasBackup)) {
          const mergedUser = { ...latestUser, ...freshUser }
          setCachedUser(mergedUser)
          set({
            chatUser: mergedUser,
            ...(hasBackup ? { identityHasBackup: true } : {}),
          })
          return mergedUser
        }
        return latestUser
      } catch {
        return null
      } finally {
        syncProfileInFlight = null
      }
    })()

    return syncProfileInFlight
  },

  setChatAuth: (token, user, room = null) => {
    setMemoryChatToken(token, user?.id)
    scrubLegacyAuthStorage()
    setChatSessionHint(Boolean(token && user))
    if (token && user?.id) setCachedUser(user)

    const previousUserId = get().chatUser?.id
    const userChanged = Boolean(user?.id && previousUserId && !sameId(user.id, previousUserId))
    if (userChanged) {
      syncProfileInFlight = null
      lastProfileSyncAt = 0
    }

    const uid = user?.id || null
    const cachedConvs = uid ? getCachedConversations(uid) : []
    const cachedFriends = uid ? getCachedFriends(uid) : []
    const cachedRoomId = uid ? getCachedActiveRoomId(uid) : null
    let cachedActiveConv = null
    let cachedMsgs = []
    if (cachedConvs.length > 0 && isDesktopViewport() && (userChanged || !get().notificationHomeOnly)) {
      if (cachedRoomId) {
        cachedActiveConv = cachedConvs.find((c) => sameId(c.id, cachedRoomId)) || null
      }
      if (!cachedActiveConv) cachedActiveConv = cachedConvs[0]
      if (cachedActiveConv && isChatLocked(uid, cachedActiveConv.id) && !isChatUnlockedInSession(cachedActiveConv.id)) {
        cachedActiveConv = null
      }
      if (cachedActiveConv) {
        cachedMsgs = getCachedMessages(uid, cachedActiveConv.id)
      }
    }

    if (userChanged || !uid) clearPendingMedia()
    if (userChanged) {
      import('../utils/shareTarget')
        .then((m) => m.clearPendingDeviceShare?.())
        .catch(() => {})
      roomMessagesInFlightByRoom.clear()
      roomMessagesQueuedByRoom.clear()
      roomCallsInFlightByRoom.clear()
      roomCallsQueuedByRoom.clear()
      olderMessagesRequestVersion++
      // Drop the previous account's realtime subscriptions before applying the
      // new account's cache; otherwise old room events can still land here.
      // Also tear down any live call state so a CallScreen/mic stream from the
      // previous account never survives an account switch.
      get().stopRealtime()
      get().stopSocialRealtime()
      get().stopCallWatcher()
      get().cleanupCallResources()
      import('./useGroupCallStore')
        .then((m) => m.useGroupCallStore.getState().forceCleanup?.())
        .catch(() => {})
      get().stopLiveLocation()
      relockAllChats()
      releaseIdleCallMic()
      previewDecryptCache.clear()
      clearEncryptedMediaCache()
      clearUserSyncState(null)
      clearSwNotificationMeta().catch(() => {})
      resetSupabaseRealtimeAuth()
      resetRealtimePrivateFallback()
    }

    // On an account switch, never fall back to the previous account's state. If
    // the new user has no cache yet, start empty and let the fetches fill it.
    const nextActiveConversation = userChanged
      ? cachedActiveConv
      : (cachedActiveConv || get().activeConversation)
    const nextActiveRoomId = userChanged
      ? (cachedActiveConv?.id || null)
      : (cachedActiveConv?.id || get().activeRoomId)
    const nextConversations = userChanged
      ? cachedConvs
      : (cachedConvs.length > 0 ? cachedConvs : get().conversations)
    const nextFriends = userChanged
      ? cachedFriends
      : (cachedFriends.length > 0 ? cachedFriends : get().friends)
    const nextMessages = userChanged || cachedMsgs.length || !sameId(nextActiveRoomId, get().activeRoomId)
      ? [...cachedMsgs, ...pendingMediaForRoom(uid, nextActiveRoomId)]
      : get().messages

    const hasBackupFromServer = Boolean(user?.has_key_backup)
    let hasStoredPinSet = false
    try {
      hasStoredPinSet = Boolean(uid && localStorage.getItem(`jdlx_chat_recovery_pin_set_${uid}`) === 'true')
      if (uid && hasBackupFromServer && !hasStoredPinSet) {
        localStorage.setItem(`jdlx_chat_recovery_pin_set_${uid}`, 'true')
        hasStoredPinSet = true
      }
    } catch {
      hasStoredPinSet = false
    }
    const nextIdentityHasBackup = hasBackupFromServer || hasStoredPinSet || (!userChanged && Boolean(get().identityHasBackup))

    set({
      chatToken: token || null,
      chatUser: user || null,
      ...(userChanged ? { blockedUsers: [], blockedUsersLoading: false, blockedUsersError: false } : {}),
      loading: false,
      offlineSession: false,
      authHydrating: false,
      sessionReconnectPending: false,
      identityHasBackup: nextIdentityHasBackup,
      activeRoom: userChanged ? (room || null) : (room || get().activeRoom),
      activeConversation: nextActiveConversation,
      notificationHomeOnly: !userChanged && get().notificationHomeOnly,
      activeRoomId: nextActiveRoomId,
      conversations: nextConversations,
      teamUpdatesSummary: userChanged ? null : get().teamUpdatesSummary,
      teamUpdatesOpen: !userChanged && get().teamUpdatesOpen,
      conversationsLoaded: userChanged
        ? cachedConvs.length > 0
        : (cachedConvs.length > 0 || get().conversationsLoaded),
      friends: nextFriends,
      messages: nextMessages,
      sending: userChanged ? false : get().sending,
      pendingSendByRoom: userChanged ? {} : get().pendingSendByRoom,
      lastReactionByRoom: userChanged ? {} : get().lastReactionByRoom,
      messagesError: userChanged ? null : get().messagesError,
      conversationsError: userChanged ? null : get().conversationsError,
      conversationsLoading: userChanged ? false : get().conversationsLoading,
      _openingDirectChatId: userChanged ? null : get()._openingDirectChatId,
      messagesLoading: userChanged ? false : get().messagesLoading,
      // A ciphertext cache is a partial snapshot. Probe the server for the
      // previous page when the user asks, including after a desktop restore.
      messagesHasMore: cachedMsgs.length > 0 || (!userChanged && get().messagesHasMore),
      loadingOlderMessages: userChanged ? false : get().loadingOlderMessages,
      ...(userChanged ? { myMood: null, moodCheckin: null, moodSaving: false, friendMoods: [], moodResponses: [] } : {}),
      notifications: userChanged ? [] : get().notifications,
      unreadCount: userChanged ? 0 : get().unreadCount,
      incomingRequests: userChanged ? [] : get().incomingRequests,
      outgoingRequests: userChanged ? [] : get().outgoingRequests,
      pendingRequestsCount: userChanged ? 0 : get().pendingRequestsCount,
      friendsLoadState: userChanged ? 'idle' : get().friendsLoadState,
      inviteInfo: userChanged ? null : get().inviteInfo,
      contactSuggestions: userChanged ? [] : get().contactSuggestions,
      unregisteredContacts: userChanged ? [] : get().unregisteredContacts,
      contactsSyncedAt: userChanged ? 0 : get().contactsSyncedAt,
      contactsSyncedCount: userChanged ? 0 : get().contactsSyncedCount,
      contactsSyncing: false,
      peerTyping: userChanged ? false : get().peerTyping,
      peerTypingUser: userChanged ? null : get().peerTypingUser,
      peerOnline: userChanged ? false : get().peerOnline,
      _peerPresenceKnown: userChanged ? false : get()._peerPresenceKnown,
      peerLastReadId: userChanged ? 0 : get().peerLastReadId,
      peerLastDeliveredId: userChanged ? 0 : get().peerLastDeliveredId,
      eventsCursor: userChanged ? 0 : get().eventsCursor,
      error: null,
      ...(userChanged
        ? {
            myStatuses: [],
            friendStatuses: [],
            statusesLoading: false,
            callHistory: [],
            callHistoryFetchedAt: 0,
            callHistoryLoading: false,
            callHistoryError: null,
            callHistoryOpen: false,
            callEndedInfo: null,
            roomCalls: [],
            roomCallsRoomId: null,
            ghostSettings: { ...useChatStore.getInitialState().ghostSettings },
            reconnectSettings: useChatStore.getInitialState().reconnectSettings,
            reconnectSuggestions: [],
            reconnectOpenedRoomId: null,
            reconnectMutedRooms: [],
            reconnectInQuietHours: false,
            ghostLoading: false,
            clearedUptoByRoom: {},
            identityKeypair: null,
            identityPublicKey: '',
            identityUserId: null,
            identityPublished: false,
            identityNeedsPassphrase: false,
            identityHasBackup: nextIdentityHasBackup
          }
        : {})
    })

    // Set up/publish this device's E2EE key for the signed-in user
    if (user?.id && token) get().initE2EE(user.id)
    if (SUPABASE_PRIVATE_CHANNELS && user?.id && token) {
      get().initRealtimeAuth().catch(() => {})
    }
  },

  // App Lock (PIN / biometric) — persistence lives in utils/appLock (salted
  // PIN hash + enabled/biometric flags in localStorage, device-level so it
  // survives logout and restarts). This slice mirrors that persistence for
  // reactivity; the unlocked flag is in-memory only and resets on reload.
  hydrateAppLock: () => {
    set({
      appLockEnabled: loadAppLockEnabled(),
      appLockPin: loadHasAppLockPin(),
      appLockUnlocked: loadAppUnlocked(),
    })
  },
  setAppLockEnabled: (enabled) => {
    persistAppLockEnabled(enabled)
    set({ appLockEnabled: Boolean(enabled) })
  },
  setAppLockPin: async (pin) => {
    if (!pin) {
      clearPersistedAppLockPin()
      set({ appLockPin: false })
      return true
    }
    const ok = await persistAppLockPin(pin)
    if (ok) set({ appLockPin: true })
    return ok
  },
  enableAppLockWithPin: async (pin) => {
    const ok = await persistAppLockPin(pin)
    if (!ok) return false
    persistAppLockEnabled(true)
    unlockPersistedAppLock()
    set({ appLockEnabled: true, appLockPin: true, appLockUnlocked: true })
    return true
  },
  disableAppLock: () => {
    clearPersistedAppLockPin()
    persistAppLockEnabled(false)
    persistBiometricUnlock(false)
    unlockPersistedAppLock()
    set({ appLockEnabled: false, appLockPin: false, appLockUnlocked: true })
  },
  setAppLockUnlocked: (unlocked) => {
    set({ appLockUnlocked: unlocked })
  },

  chatLogout: (isManual = false, scope = isManual ? 'device' : 'local') => {
    const uid = get().chatUser?.id
    clearPendingMedia()
    get().stopRealtime()
    get().stopSocialRealtime()
    // Tear down any live call: without this, the per-second call timer, the
    // RTCPeerConnection, the polling loop, the incoming-call watcher and the
    // microphone stream all survive logout (mic stays captured on a dead
    // session and the CallScreen can outlive an account switch).
    get().stopCallWatcher()
    get().cleanupCallResources()
    import('./useGroupCallStore')
      .then((m) => m.useGroupCallStore.getState().forceCleanup?.())
      .catch(() => {})
    // End any live-location share: a signed-out device must not keep
    // publishing GPS fixes under a dead session.
    get().stopLiveLocation()
    // Per-chat locks re-engage for the next account on this device.
    relockAllChats()
    // Drop the mic track kept warm for the next call: a signed-out device must
    // not leave the microphone open.
    releaseIdleCallMic()
    resetSupabaseRealtimeAuth()
    resetRealtimePrivateFallback()
    if (conversationsDebounceTimer) {
      clearTimeout(conversationsDebounceTimer)
      conversationsDebounceTimer = null
    }
    conversationsRefreshQueued = false
    conversationsQueuedPromise = null
    syncProfileInFlight = null
    lastProfileSyncAt = 0
    olderMessagesRequestVersion++
    roomMessagesInFlightByRoom.clear()
    roomMessagesQueuedByRoom.clear()
    roomCallsInFlightByRoom.clear()
    roomCallsQueuedByRoom.clear()
    previewDecryptCache.clear()
    clearEncryptedMediaCache()
    clearUserSyncState(null)
    // Drop this APK device's FCM token before the session is cleared, so a
    // signed-out phone cannot keep receiving the previous account's messages.
    const token = getMemoryChatToken() || get().chatToken
    disableChatNativePush(token).catch(() => {})
    if (isManual && uid) {
      // A user-initiated logout removes offline chat data and the local E2EE
      // private key. Automatic session expiry keeps the key so re-login can
      // still decrypt this device's existing history.
      clearUserChatCaches(uid)
      clearIdentity(uid).catch(() => {})
    }
    clearSwNotificationMeta().catch(() => {})
    import('../utils/shareTarget')
      .then((m) => m.clearPendingDeviceShare?.())
      .catch(() => {})
    endChatSession(token, scope).catch(() => {})
    if (isManual || scope !== 'local') notifyCrossTabLogout()
    clearCachedUser()
    scrubLegacyLocalVaultStorage()
    set({
      chatToken: null,
      chatUser: null,
      loading: false,
      offlineSession: false,
      authHydrating: false,
      sessionReconnectPending: false,
      activeRoom: null,
      activeConversation: null,
      activeRoomId: null,
      notificationHomeOnly: false,
      conversations: [],
      teamUpdatesSummary: null,
      teamUpdatesOpen: false,
      friends: [],
      blockedUsers: [],
      blockedUsersLoading: false,
      blockedUsersError: false,
      // Never leave a post-call summary or the history sheet on the login
      // screen of the next account.
      callEndedInfo: null,
      callHistoryOpen: false,
      callHistory: [],
      callHistoryFetchedAt: 0,
      callHistoryLoading: false,
      callHistoryError: null,
      roomCalls: [],
      roomCallsRoomId: null,
      incomingRequests: [],
      outgoingRequests: [],
      pendingRequestsCount: 0,
      friendsLoadState: 'idle',
      inviteInfo: null,
      contactSuggestions: [],
      unregisteredContacts: [],
      contactsSyncing: false,
      contactsSyncedAt: 0,
      contactsSyncedCount: 0,
      messages: [],
      lastReactionByRoom: {},
      pendingSendByRoom: {},
      sending: false,
      _openingDirectChatId: null,
      messagesLoading: false,
      messagesError: null,
      messagesHasMore: false,
      loadingOlderMessages: false,
      identityKeypair: null,
      identityPublicKey: '',
      identityUserId: null,
      identityPublished: false,
      identityNeedsPassphrase: false,
      conversationsLoading: false,
      conversationsLoaded: false,
      conversationsError: null,
      peerTyping: false,
      peerTypingUser: null,
      _typingTimer: null,
      _selfTypingStopTimer: null,
      _selfTypingRoomId: null,
      _lastTypingSentAt: 0,
      peerOnline: false,
      _peerPresenceKnown: false,
      peerLastReadId: 0,
      peerLastDeliveredId: 0,
      eventsCursor: 0,
      clearedUptoByRoom: {},
      socialRealtimeRevision: '',
      notifications: [],
      unreadCount: 0,
      myMood: null,
      moodCheckin: null,
      moodSaving: false,
      friendMoods: [],
      moodResponses: [],
      reconnectSettings: useChatStore.getInitialState().reconnectSettings,
      reconnectSuggestions: [],
      reconnectOpenedRoomId: null,
      reconnectMutedRooms: [],
      reconnectInQuietHours: false,
      capsulesByRoom: {},
      capsulesLoading: false,
      memories: [],
      savedMemoryMessageIds: [],
      memoriesStats: { total_count: 0, approx_bytes: 0, by_label: {} },
      memoriesLoading: false,
      ghostSettings: {
        hide_online_status: false,
        hide_last_seen: false,
        hide_read_receipts: false,
        hide_typing_indicator: false,
        updated_at: null,
      },
      ghostLoading: false,
      myStatuses: [],
      friendStatuses: [],
      statusesLoading: false,
      error: null
    })
  },

  // Refresh in-memory access token using HttpOnly refresh cookie rotation
  refreshChatSession: async () => {
    try {
      const epoch = getChatSessionEpoch()
      const result = await refreshChatAccessToken()
      if (epoch === getChatSessionEpoch() && result?.token && result.token === getMemoryChatToken()) {
        const currentUser = get().chatUser
        const nextUser = userFromTokenRefresh(currentUser, result.user)
        if (nextUser && (!currentUser?.id || !sameId(currentUser.id, nextUser.id))) {
          get().setChatAuth(result.token, nextUser)
        } else {
          setMemoryChatToken(result.token)
          set(nextUser ? { chatToken: result.token, chatUser: nextUser } : { chatToken: result.token })
        }
        return { success: true, token: result.token }
      }
      return { success: false, error: 'Token refresh failed' }
    } catch (err) {
      return { success: false, error: err.message }
    }
  },

  // Publish this device's ECDH public key. Only public key material is sent
  // here; the optional recovery backup is encrypted with the user's PIN.
  // Warm the E2EE room-key cache in the background when a conversation with a
  // published peer key is opened, so the first send is instant instead of
  // waiting on the ECDH + HKDF derivation. Mirrors the identity bootstrap used
  // by the send path; never blocks the caller (fire-and-forget at call site).
  preDeriveRoomKey: async (roomId, peerKey) => {
    if (!roomId || !peerKey) return
    let identity = get().identityKeypair
    if (!identity) {
      if (get().identityNeedsPassphrase) return
      const uid = get().chatUser?.id
      identity = uid ? await ensureLocalIdentity(get, set) : null
      if (identity) {
        set({
          identityKeypair: identity,
          identityPublicKey: identity.publicKeyB64,
          identityUserId: String(uid),
          identityNeedsPassphrase: false
        })
      }
    }
    if (!identity?.privateKey) return
    const key = await deriveRoomKeyV2(identity.privateKey, peerKey, String(roomId))
    if (key && sameId(get().activeRoomId, roomId)) {
      set({ derivedRoomKey: key })
    }
  },

  initE2EE: async (userId) => {
    const token = get().chatToken
    const uid = userId || get().chatUser?.id
    if (!token || !uid) return false
    if (get().identityUserId === String(uid) && get().identityKeypair && get().identityPublished) return true
    if (get().identityNeedsPassphrase) return false

    try {
      // ensureLocalIdentity handles the encrypted-backup case without
      // generating a throwaway key that would overwrite the recoverable one.
      const identity = await ensureLocalIdentity(get, set)
      if (!identity) return false

      set({
        identityKeypair: identity,
        identityPublicKey: identity.publicKeyB64,
        identityUserId: String(uid),
        identityNeedsPassphrase: false
      })

      // Only the public key is published here. The PIN-encrypted recovery
      // backup is uploaded separately by saveRecoveryPin().
      let alreadySynced = false
      try {
        alreadySynced = localStorage.getItem(`jdlx_chat_pubkey_synced_${uid}`) === identity.publicKeyB64
      } catch {
        /* ignore */
      }
      if (alreadySynced) {
        set({ identityPublished: true })
        return true
      }

      const res = await apiFetch('/chat/keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ public_key: identity.publicKeyB64 })
      })
      if (res.ok) {
        set({ identityPublished: true })
        try {
          localStorage.setItem(`jdlx_chat_pubkey_synced_${uid}`, identity.publicKeyB64)
        } catch {
          /* ignore */
        }
      }
      return res.ok
    } catch (e) {
      console.warn('E2EE key setup error:', e)
      return false
    }
  },

  refreshEncryptionKeys: async (roomId = null) => {
    const token = get().chatToken
    if (!token) return { success: false, status: 'unauthenticated' }

    try {
      if (!get().identityNeedsPassphrase) {
        await get().initE2EE(get().chatUser?.id)
      }
      await get().fetchConversations()
    } catch {
      /* errors are tracked in store state below */
    }

    const state = get()
    if (state.conversationsError) {
      return { success: false, status: 'error', error: state.conversationsError }
    }

    const targetId = roomId ?? state.activeRoomId
    const conv =
      state.conversations.find((c) => sameId(c.id, targetId)) ||
      (sameId(state.activeConversation?.id, targetId) ? state.activeConversation : null)

    if (!conv) {
      return { success: false, status: 'no_conversation' }
    }

    const policy = resolveRoomEncryptionState(conv, state.identityKeypair, {
      identityNeedsPassphrase: Boolean(state.identityNeedsPassphrase),
    })
    const contactName = conv.contact_name || conv.contact_username || 'This contact'

    if (policy.canSend) {
      if (policy.peerKey) {
        await get().preDeriveRoomKey(conv.id, policy.peerKey).catch(() => {})
      }
      if (sameId(state.activeRoomId, conv.id) && (state.messages.some((m) => m._locked || m._e2eeTampered) || state.messages.length === 0)) {
        await get().fetchRoomMessages(conv.id).catch(() => {})
      }
      return { success: true, status: 'ready', policy, contactName }
    }

    return {
      success: false,
      status: policy.reason || 'blocked',
      policy,
      contactName,
    }
  },

  // Fetch/refresh the private-channel JWT (no-op unless the feature flag and
  // backend secret are configured). Safe to call more than once.
  initRealtimeAuth: async () => ensureSupabaseRealtimeAuth(get),

  // Encrypt this device's identity key with a recovery PIN and store only the
  // ciphertext on the server. Cross-device restore stays available, but the
  // backend cannot decrypt the backup.
  saveRecoveryPin: async (passphrase, currentPassphrase = '', options = {}) => {
    const token = get().chatToken
    const uid = get().chatUser?.id
    const pin = typeof passphrase === 'string' ? passphrase.trim() : ''
    if (!token || !uid) return { success: false, error: 'Not signed in' }
    const strengthErr = validateRecoveryPinStrength(pin)
    if (strengthErr) return { success: false, error: strengthErr }

    try {
      const identity = await ensureLocalIdentity(get, set)
      if (!identity) return { success: false, error: 'Unlock your chats before setting a recovery PIN' }

      let backupJwk = null
      let jwkPrivate = null
      let jwkPublic = null
      let encryptedBackup = null
      let targetPublicKeyB64 = identity.publicKeyB64
      let nextIdentity = identity

      if (identity.privateKey?.extractable) {
        const cryptoObj = typeof window !== 'undefined' ? (window.crypto || null) : null
        if (!cryptoObj?.subtle) return { success: false, error: 'Encryption is not supported in this browser' }
        jwkPrivate = await cryptoObj.subtle.exportKey('jwk', identity.privateKey)
        jwkPublic = await cryptoObj.subtle.exportKey('jwk', identity.publicKey)
        backupJwk = JSON.stringify({
          jwkPrivate,
          jwkPublic,
          publicKeyB64: identity.publicKeyB64
        })
        encryptedBackup = await encryptIdentityBackup(backupJwk, pin)
      } else {
        // Local key is already non-extractable from creation: check whether an
        // encrypted server backup already exists (PIN change) vs initial setup.
        const bkRes = await apiFetch('/chat/keys/backup', {
          headers: { Authorization: `Bearer ${token}` }
        })
        const bkJson = await bkRes.json().catch(() => ({}))
        if (!bkRes.ok || !bkJson?.success) {
          return { success: false, error: bkJson?.message || 'Could not load recovery backup status.' }
        }
        const blob = bkJson?.data?.identity_backup
        if (isEncryptedIdentityBackup(blob)) {
          const curPin = typeof currentPassphrase === 'string' ? currentPassphrase.trim() : ''
          if (!curPin) {
            set({ identityHasBackup: true })
            return { success: false, error: 'Enter your current Recovery PIN to update it.' }
          }
          backupJwk = await decryptIdentityBackup(blob, curPin)
          if (!backupJwk) {
            return { success: false, error: 'Current recovery PIN is incorrect.' }
          }
          encryptedBackup = await encryptIdentityBackup(backupJwk, pin)
        } else {
          // No PIN-encrypted backup yet, and the local identity cannot be
          // exported (born non-extractable by an older build). Two safe paths
          // before any key rotation is even considered:
          let preservedLegacy = false
          if (blob && typeof blob === 'string') {
            // Legacy plaintext server backup for THIS identity: seal that
            // exact key under the PIN instead of replacing it.
            try {
              const legacyJwk = JSON.parse(blob)
              if (legacyJwk?.jwkPrivate && legacyJwk?.publicKeyB64 === identity.publicKeyB64) {
                backupJwk = blob
                jwkPrivate = legacyJwk.jwkPrivate
                jwkPublic = legacyJwk.jwkPublic || null
                encryptedBackup = await encryptIdentityBackup(backupJwk, pin)
                preservedLegacy = Boolean(encryptedBackup)
              }
            } catch {
              /* not a parseable legacy backup — fall through */
            }
          }
          if (!preservedLegacy) {
            // Rotating here would discard the current private key and make
            // every message encrypted to it unreadable. Refuse until the UI
            // has shown the warning and the user explicitly continues.
            if (options?.allowIdentityRotation !== true) {
              return {
                success: false,
                rotationWarning: true,
                error: 'Setting a Recovery PIN on this device will create a new encryption key. Messages encrypted with your current key may no longer open here.'
              }
            }
            // Initial backup on a device whose identity was born non-extractable:
            // mint a backed-up pair and seal it under PIN, but only persist the
            // hardened copy locally AFTER POST /chat/keys succeeds.
            const minted = await createBackedUpIdentityKeypair(uid, pin, { persist: false })
            if (!minted?.identity || !minted?.encryptedBackup) {
              return { success: false, error: 'Could not create encrypted recovery backup' }
            }
            nextIdentity = minted.identity
            jwkPrivate = minted.jwkPrivate
            jwkPublic = minted.jwkPublic
            targetPublicKeyB64 = minted.publicKeyB64 || minted.identity.publicKeyB64
            encryptedBackup = minted.encryptedBackup
          }
        }
      }

      if (!encryptedBackup) return { success: false, error: 'Could not encrypt the recovery backup' }

      // Proof verifier for server-side lockout clearing on future unlocks:
      // the server only ever sees this HMAC, never the PIN or derived key.
      let backupVerifier = ''
      try {
        backupVerifier = (await identityBackupVerifierForBlob(encryptedBackup, pin)) || ''
      } catch {
        backupVerifier = ''
      }

      const res = await apiFetch('/chat/keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          public_key: targetPublicKeyB64,
          identity_backup: encryptedBackup,
          ...(backupVerifier ? { identity_backup_verifier: backupVerifier } : {})
        })
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        return { success: false, error: json.message || 'Could not save the recovery backup' }
      }
      if (jwkPrivate && jwkPublic) {
        const hardened = await hardenIdentityNonExtractable(uid, jwkPrivate, jwkPublic, targetPublicKeyB64)
        if (hardened) nextIdentity = hardened
      }
      try {
        localStorage.setItem(`jdlx_chat_recovery_pin_set_${uid}`, 'true')
        localStorage.setItem(`jdlx_chat_pubkey_synced_${uid}`, targetPublicKeyB64)
        localStorage.removeItem(`jdlx_chat_recovery_snoozed_${uid}`)
      } catch {
        /* ignore */
      }
      set({
        identityKeypair: nextIdentity,
        identityPublicKey: targetPublicKeyB64,
        identityPublished: true,
        identityNeedsPassphrase: false,
        identityHasBackup: true
      })
      return { success: true }
    } catch (err) {
      return { success: false, error: err.message || 'Could not save the recovery backup' }
    }
  },

  // Reopen the recovery-PIN dialog from Settings, even after "Later".
  openRecoverySetup: () => {
    const uid = get().chatUser?.id
    try {
      if (uid) localStorage.removeItem(`jdlx_chat_recovery_snoozed_${uid}`)
    } catch {
      /* ignore */
    }
    set((state) => ({ recoveryPromptNonce: (state.recoveryPromptNonce || 0) + 1 }))
  },

  // Restore this device's identity from the PIN-encrypted server backup.
  unlockWithRecoveryPin: async (passphrase) => {
    const token = get().chatToken
    const uid = get().chatUser?.id
    if (!token || !uid) return { success: false, error: 'Not signed in' }

    try {
      const res = await apiFetch('/chat/keys/backup', {
        headers: { Authorization: `Bearer ${token}` }
      })
      const json = await res.json().catch(() => ({}))
      if (res.status === 429) {
        const retryAfterHeader = Number(res.headers.get('Retry-After') || 0)
        return {
          success: false,
          error: json?.message || 'Too many Recovery PIN attempts. Please wait before trying again.',
          retryAfterSeconds: retryAfterHeader || 60,
        }
      }
      if (!res.ok || !json.success) {
        return { success: false, error: json.message || 'Could not load the recovery backup' }
      }
      const blob = json.data?.identity_backup
      if (!isEncryptedIdentityBackup(blob)) {
        return { success: false, error: 'This account has no PIN-protected backup' }
      }
      const jwkString = await decryptIdentityBackup(blob, passphrase)
      if (!jwkString) {
        let retryAfterSeconds = 0
        let lockedUntil = 0
        let errMessage = 'Incorrect recovery PIN'
        try {
          const attRes = await apiFetch('/chat/keys/backup/attempt', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ status: 'failed' }),
          })
          const attJson = await attRes.json().catch(() => ({}))
          retryAfterSeconds = Number(attJson?.data?.retry_after || 0)
          lockedUntil = Number(attJson?.data?.locked_until || 0) * 1000
          if (attJson?.message && attRes.status === 429) {
            errMessage = attJson.message
          }
        } catch {
          /* ignore network tracking error */
        }
        return { success: false, error: errMessage, retryAfterSeconds, lockedUntil }
      }
      const identity = await restoreIdentityFromJwkString(uid, jwkString)
      if (!identity) return { success: false, error: 'Could not restore the encryption key' }

      // Report success WITH proof (HMAC verifier of the derived key): the
      // server only clears the brute-force lockout on a matching verifier,
      // so a bare "succeeded" claim can no longer reset it. Fire-and-forget
      // as before — unlock success never waits on this.
      ;(async () => {
        try {
          const verifier = await identityBackupVerifierForBlob(blob, passphrase).catch(() => null)
          await apiFetch('/chat/keys/backup/attempt', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(verifier ? { status: 'succeeded', verifier } : { status: 'succeeded' }),
          })
        } catch {
          /* ignore */
        }
      })()

      set({
        identityKeypair: identity,
        identityPublicKey: identity.publicKeyB64,
        identityUserId: String(uid),
        identityPublished: false,
        identityNeedsPassphrase: false,
        identityHasBackup: true
      })
      try {
        localStorage.setItem(`jdlx_chat_recovery_pin_set_${uid}`, 'true')
      } catch {
        /* ignore */
      }
      get().initE2EE(uid).catch(() => {})
      // Refresh previews/messages now that this device can decrypt them.
      get().fetchConversations().catch(() => {})
      const roomId = get().activeRoomId
      if (roomId) get().fetchRoomMessages(roomId).catch(() => {})
      return { success: true }
    } catch (err) {
      return { success: false, error: err.message || 'Could not unlock the backup' }
    }
  },

  // Explicit opt-out for a device that cannot recover the old key: generate a
  // fresh identity and publish it. Past messages encrypted to the old key stay
  // unreadable, so the UI must confirm before calling this.
  startFreshIdentity: async () => {
    const uid = get().chatUser?.id
    if (!uid) return { success: false, error: 'Not signed in' }
    try {
      // Actually discard the old local identity and caches before generating a
      // new keypair; otherwise getOrCreateIdentityKeypair returns the old key.
      clearUserChatCaches(uid)
      clearEncryptedMediaCache()
      clearUserSyncState(uid)
      await clearIdentity(uid)
      const identity = await getOrCreateIdentityKeypair(uid, null, { extractable: true })
      if (!identity) return { success: false, error: 'Could not create a new encryption key' }
      set({
        identityKeypair: identity,
        identityPublicKey: identity.publicKeyB64,
        identityUserId: String(uid),
        identityPublished: false,
        identityNeedsPassphrase: false,
        identityHasBackup: false
      })
      try {
        localStorage.removeItem(`jdlx_chat_recovery_pin_set_${uid}`)
      } catch {
        /* ignore */
      }
      get().initE2EE(uid).catch(() => {})
      get().fetchConversations().catch(() => {})
      const roomId = get().activeRoomId
      if (roomId) get().fetchRoomMessages(roomId).catch(() => {})
      return { success: true }
    } catch (err) {
      return { success: false, error: err.message || 'Could not create a new encryption key' }
    }
  },

  // Phone / username login with the standalone chat identity system
  loginWithMobile: async (phone, fullName, username, email = '') =>
    performStoreAuth(
      set,
      get,
      '/chat/auth/login-mobile',
      {
        phone,
        email,
        full_name: fullName,
        username,
      },
      'Login failed'
    ),

  // Check username availability & validate rules (no email domains)
  checkUsernameAvailability: async (username) => {
    if (!username || !username.trim()) {
      return { success: false, available: false, message: 'Username is required' }
    }
    try {
      const res = await apiFetch(`/chat/auth/check-username?username=${encodeURIComponent(username.trim())}`, {
        timeoutMs: 8000,
      })
      if (res.ok) {
        const json = await res.json()
        if (typeof json?.available === 'boolean') return json
      }
    } catch {
      // Live lookup is optional. Registration still validates uniqueness.
    }
    return { success: false, available: null, message: 'Could not verify this handle. We’ll check it when you submit.' }
  },

  // Login with Username or 10-digit Mobile Number + Password
  loginWithPassword: async (identifier, password) =>
    performStoreAuth(
      set,
      get,
      '/chat/auth/login',
      {
        identifier: (identifier || '').trim(),
        password,
      },
      'Login failed',
      { retryOnTransient: true }
    ),

  // Register with Full Name, Username, Phone, Gender, Date of Birth, Password
  registerWithPassword: async ({
    fullName, username, phone, gender = '', password, email = '',
    dateOfBirth = '', parentalPermission = undefined,
  }) =>
    performStoreAuth(
      set,
      get,
      '/chat/auth/register',
      {
        full_name: (fullName || '').trim(),
        username: (username || '').trim(),
        phone: (phone || '').trim(),
        gender: (gender || '').trim(),
        date_of_birth: (dateOfBirth || '').trim(),
        ...(parentalPermission !== undefined ? { parental_permission: Boolean(parentalPermission) } : {}),
        password,
        email: (email || '').trim(),
      },
      'Registration failed'
    ),

  // Finish a Google sign-up: Google only verifies the email, so the chat
  // account (username, password, mobile, gender, date of birth) is created here.
  completeGoogleSignup: async ({
    ticket, fullName, username, phone, gender, password,
    dateOfBirth = '', parentalPermission = undefined,
  }) =>
    performStoreAuth(
      set,
      get,
      '/chat/auth/google/complete',
      {
        ticket,
        full_name: (fullName || '').trim(),
        username: (username || '').trim(),
        phone: (phone || '').trim(),
        gender,
        date_of_birth: (dateOfBirth || '').trim(),
        ...(parentalPermission !== undefined ? { parental_permission: Boolean(parentalPermission) } : {}),
        password,
      },
      'Could not complete Google sign-up'
    ),

  // Update Profile details (name, username, bio, gender, date_of_birth, profile_image)
  updateChatProfile: async ({ name, username, bio, gender, date_of_birth, parental_permission, profile_image }) => {
    const token = get().chatToken
    const userId = get().chatUser?.id
    const epoch = getChatSessionEpoch()
    const fields = { name, username, bio, gender, date_of_birth, profile_image }
    set({ loading: true })
    if (!token) {
      set({ loading: false })
      return { success: false, error: 'Not authenticated' }
    }
    try {
      const res = await apiFetch('/chat/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...fields, parental_permission }),
        timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        throw new Error(extractAuthErrorMessage(res, json, 'Profile update failed'))
      }
      const saved = json.data?.user || json.data
      const currentUser = get().chatUser
      if (epoch !== getChatSessionEpoch() || !sameId(currentUser?.id, userId) || !sameId(saved?.id, userId)) {
        return { success: false, error: 'Session changed' }
      }
      if (date_of_birth !== undefined) {
        const sentDob = String(date_of_birth || '').trim()
        const savedDob = String(saved.date_of_birth || '').trim()
        if (!sentDob || savedDob !== sentDob) {
          return { success: false, error: 'Could not confirm your birthday was saved. Please try again.' }
        }
      }
      if (Object.keys(fields).some((field) => fields[field] !== undefined && saved[field] === undefined)
        || (name !== undefined && saved.name !== name.trim())
        || (bio !== undefined && (saved.bio ?? '') !== bio.trim())
        || (gender !== undefined && saved.gender !== gender)
        || (username !== undefined && !saved.username)
        || (profile_image !== undefined && Boolean(profile_image) !== Boolean(saved.profile_image))) {
        return { success: false, error: 'Could not confirm your profile changes. Please try again.' }
      }
      // Concurrent edits each return a full snapshot. Apply only this edit.
      const updatedUser = { ...currentUser }
      for (const field of Object.keys(fields)) {
        if (fields[field] !== undefined) updatedUser[field] = saved[field]
      }

      lastProfileSyncAt = Date.now()
      if (date_of_birth) clearDobSetupPromptSnooze(userId)
      // Update only chatUser instead of calling setChatAuth(), which re-applies stale
      // localStorage conversation/friend caches and re-runs auth bootstrap hooks.
      setCachedUser(updatedUser)
      set({ chatUser: updatedUser, error: null })
      return { success: true, user: updatedUser }
    } catch (err) {
      return { success: false, error: err.message }
    } finally {
      if (epoch === getChatSessionEpoch() && sameId(get().chatUser?.id, userId)) set({ loading: false })
    }
  },

  // Change the authenticated user's own password. Requires current password.
  // On success min_token_iat is bumped server-side so all other sessions die.
  changeChatPassword: async ({ currentPassword, newPassword }) => {
    const token = get().chatToken
    if (!token) return { success: false, error: 'Not authenticated' }
    if (!currentPassword) return { success: false, error: 'Current password is required' }
    if (!newPassword) return { success: false, error: 'New password is required' }

    set({ loading: true })
    try {
      const res = await apiFetch('/chat/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
        timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        throw new Error(extractAuthErrorMessage(res, json, 'Password change failed'))
      }
      // min_token_iat bumped on server: every access and refresh token issued
      // before this moment is dead. Run the same local teardown an expired
      // session gets — realtime channels, call watcher/peer connection, the
      // warm mic track and this device's FCM token — instead of only nulling
      // the token, which left the old session live in memory. The E2EE
      // identity key and offline caches are deliberately kept (as with
      // automatic expiry) so the next sign-in can still decrypt history.
      get().chatLogout(false)
      // Sign out everywhere includes other open tabs on this browser.
      notifyCrossTabLogout()
      set({ loading: false })
      return { success: true, message: json.data?.message || 'Password changed successfully' }
    } catch (err) {
      set({ loading: false })
      return { success: false, error: authFailureMessage(err, 'Password change failed') }
    }
  },

  // Upload Profile Avatar
  uploadProfileAvatar: async (file) => {
    const epoch = getChatSessionEpoch()
    const token = get().chatToken
    const userId = get().chatUser?.id
    if (!token) return { success: false, error: 'Not authenticated' }

    try {
      const formData = new FormData()
      formData.append('file', file, normalizeUploadFilename(file, 'avatar'))
      formData.append('kind', 'avatar')
      const res = await apiFetch('/chat/upload', {
        method: 'POST',
        body: formData,
        timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        throw new Error(extractAuthErrorMessage(res, json, 'Avatar upload failed'))
      }
      const mediaUrl = json.data?.url
      if (!mediaUrl) throw new Error('No media URL returned')
      if (epoch !== getChatSessionEpoch() || !sameId(get().chatUser?.id, userId)) {
        return { success: false, error: 'Session changed' }
      }

      return await get().updateChatProfile({ profile_image: mediaUrl })
    } catch (err) {
      return { success: false, error: err.message }
    }
  },

  // 1. WhatsApp-like Conversations Threads List
  fetchConversations: async () => {
    if (conversationsInFlight) {
      // A message may have arrived while the current inbox request was in
      // flight; make sure one final refresh runs and callers can await it.
      conversationsRefreshQueued = true
      if (!conversationsQueuedPromise) {
        conversationsQueuedPromise = conversationsInFlight.catch(() => {}).then(() => {
          conversationsQueuedPromise = null
          return get().fetchConversations()
        })
      }
      return conversationsQueuedPromise
    }
    const token = get().chatToken
    if (!token) return

    conversationsInFlight = (async () => {
      const requestEpoch = conversationsStateEpoch
      set({ conversationsLoading: true, conversationsError: null })
      // Read the local E2EE key and fetch the inbox at the same time. The old
      // code waited for the key-publish POST first, so a cold open showed the
      // empty "No chats yet" screen for the whole round trip.
      const identityPromise = ensureLocalIdentity(get, set)

      try {
        const res = await apiFetch('/chat/conversations?include_team_updates=1', {
          timeoutMs: chatTimeoutMs('read'),
          headers: { Authorization: `Bearer ${token}` }
        })
        const json = await res.json()
        if (get().chatToken !== token) return
        if (!res.ok || !json?.success || !Array.isArray(json.data)) {
          const reason = [json?.message, json?.error].find((value) => typeof value === 'string' && value.trim())
          set({
            conversationsLoaded: true,
            conversationsLoading: false,
            conversationsError: reason || 'Could not load your chats',
          })
          return
        }

        const inbox = json.data.filter((c) => c && typeof c === 'object')
        const teamUpdatesSummary = inbox.find((c) => c.room_type === 'team_updates') || null
        const convs = inbox.filter((c) => !isTeamSystemIdentity(c))
        const identity = await identityPromise
        // Publishing the public key is not needed to render the inbox.
        if (identity) get().initE2EE().catch(() => {})

        // Decrypt previews strictly with in-memory LRU cache so unchanged inbox rows
        // skip redundant WebCrypto calls on bursts and polls.
        const myPubB64 = identity?.publicKeyB64 || get().identityPublicKey || ''
        const decryptedConvs = await mapChatBatches(
          convs, async (c) => {
            const rawPreview = c.last_message
            if (!rawPreview && c.last_message_id && c.last_message_type !== 'deleted' && identity) {
              const local = await readHistoryMessage(get().chatUser?.id, c.id, c.last_message_id, identity)
              if (local) return { ...c, last_message: local.message }
            }
            const isSystemPreview = Boolean(
              !rawPreview ||
              rawPreview === 'Chat started' ||
              rawPreview === 'Conversation opened' ||
              rawPreview === 'Sent an attachment' ||
              c.last_message_user_id == null
            )
            const previewCacheKey = [
              c.id,
              c.room_type || '',
              c.is_group ? 1 : 0,
              rawPreview || '',
              c.contact_public_key || c.other_user?.public_key || '',
              c.e2e_secret || '',
              c.room_key || '',
              myPubB64,
              c.last_message_user_id ?? '',
            ].join('|')
            let dec = getCachedPreviewDecryption(previewDecryptCache, previewCacheKey)
            if (!dec) {
              dec = await decryptMessageForRoom(rawPreview, {
                roomId: c.id,
                conv: c,
                identity,
                isSystemOrNonText: isSystemPreview,
              })
              setCachedPreviewDecryption(previewDecryptCache, previewCacheKey, dec)
            }
            let preview = dec.text
            if (dec.downgraded) {
              preview = '⚠️ Downgraded message blocked'
            } else if (dec.locked) {
              preview = '🔒 Encrypted Message'
            } else {
              const mediaEnv = parseEncryptedMediaEnvelope(dec.text)
              if (mediaEnv) {
                preview = mediaEnv.caption || (mediaEnv.kind === 'video' ? 'Video' : 'Photo')
              }
            }
            return {
              ...c,
              last_message: preview,
              last_message_unencrypted: Boolean(dec.unencryptedWarning),
              last_message_downgraded: Boolean(dec.downgraded),
            }
          }, () => get().chatToken === token
        )
        if (!decryptedConvs || get().chatToken !== token) return
        if (requestEpoch !== conversationsStateEpoch) {
          // A local mutation (such as creating a group) occurred while this
          // inbox snapshot was in flight; re-fetch instead of wiping it out.
          conversationsRefreshQueued = true
          set({ conversationsLoading: false })
          return
        }

        // Strip stale last_message previews only when room messages have fully loaded and are confirmed empty
        const messagesConfirmedEmpty = !get().messagesLoading && !get().messagesError && get().messages.length === 0
        const activeRoomId = get().activeRoomId
        const cleanedConvs = messagesConfirmedEmpty && activeRoomId
          ? decryptedConvs.map((c) =>
              sameId(c.id, activeRoomId) && c.last_message
                ? { ...c, last_message: '', last_message_user_id: null, last_message_type: 'text', last_message_is_read: false }
                : c
            )
          : decryptedConvs

        set({ conversations: cleanedConvs, teamUpdatesSummary, conversationsLoaded: true, conversationsLoading: false, conversationsError: null })

        // Auto-unlock: only re-fetch active room when locked rows haven't already failed with current keys
        if (activeRoomId) {
          const freshActiveConv = cleanedConvs.find((c) => sameId(c.id, activeRoomId)) || get().activeConversation
          const activeSig = buildRoomDecryptKeySignature({
            roomId: activeRoomId,
            myPublicKey: myPubB64,
            peerPublicKey: freshActiveConv?.contact_public_key || freshActiveConv?.other_user?.public_key || '',
            roomSecret: freshActiveConv?.e2e_secret || freshActiveConv?.room_key || '',
          })
          if (shouldRetryLockedMessages(get().messages, activeSig)) {
            get().fetchRoomMessages(activeRoomId).catch(() => {})
          }
        }

        const uid = get().chatUser?.id
        if (uid) {
          setCachedConversations(uid, decryptedConvs)
          let activeClearedAdvance = false
          decryptedConvs.forEach((conv) => {
            const roomCleared = Number(conv?.cleared_upto_id) || 0
            if (roomCleared > 0) {
              const prevKnown = Number(get().clearedUptoByRoom?.[String(conv.id)] || 0)
              reconcileRoomClearWatermark(uid, conv.id, roomCleared, get, set)
              if (roomCleared > prevKnown && sameId(conv.id, activeRoomId)) {
                activeClearedAdvance = true
              }
            }
          })
          if (activeClearedAdvance && activeRoomId) {
            get().fetchRoomCalls(activeRoomId).catch(() => {})
          }
        }

        // Auto-select the first conversation on desktop ONLY. On a phone the
        // list is the visible screen, and auto-selecting used to fetch the
        // room (which marks everything read) before the user opened it.
        const isDesktop = typeof window !== 'undefined'
          && typeof window.matchMedia === 'function'
          && window.matchMedia('(min-width: 768px)').matches
        const currentActive = get().activeConversation
        if (!currentActive && !get().teamUpdatesOpen && !get().notificationHomeOnly && decryptedConvs.length > 0 && isDesktop) {
          get().selectConversation(decryptedConvs[0])
        } else if (currentActive) {
          // Update active conversation reference
          const updated = decryptedConvs.find((c) => sameId(c.id, currentActive.id))
          if (updated) {
            // Never restore a stale last_message preview from the server when
            // the room has no messages — otherwise the "chat leak" glitch
            // reappears on every conversations poll (old preview text with an
            // empty pane).
            const messagesEmpty = get().messages.length === 0
            const next = updated.last_message && messagesEmpty
              ? {
                  ...updated,
                  last_message: '',
                  last_message_user_id: null,
                  last_message_type: 'text',
                  last_message_is_read: false
                }
              : updated
            set({ activeConversation: next })
            if (next.contact_public_key) {
              get().preDeriveRoomKey(next.id, next.contact_public_key).catch(() => {})
            }
          } else if (isGroupConversation(currentActive)) {
            closeRemovedGroupSession(get, set, currentActive.id)
          }
        }
      } catch (e) {
        if (get().chatToken === token) {
          set({
            conversationsLoaded: true,
            conversationsLoading: false,
            conversationsError: 'Could not load your chats. Check your connection.',
          })
        }
        console.warn('Fetch conversations error:', e)
      }
    })()

    try {
      return await conversationsInFlight
    } finally {
      conversationsInFlight = null
      if (conversationsRefreshQueued && !conversationsQueuedPromise) {
        conversationsRefreshQueued = false
        get().fetchConversations()
      } else {
        conversationsRefreshQueued = false
      }
    }
  },

  // ── Group chat ──────────────────────────────────────────────────────────
  // The chat backend already owns group rooms (members, roles, read state).
  // These actions keep the inbox/live conversation in sync after each call.
  createGroup: async ({ name, memberIds = [] } = {}) => {
    const token = get().chatToken
    if (!token) return { success: false, error: 'Not authenticated' }
    const check = validateCreateGroupInput({
      name,
      memberIds,
      myId: get().chatUser?.id,
    })
    if (!check.valid) {
      return { success: false, error: check.error }
    }

    try {
      const res = await apiFetch('/chat/groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: check.name, member_ids: check.memberIds })
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        return { success: false, error: json?.message || json?.error || 'Could not create the group' }
      }
      const conversation = json.data?.conversation || null
      if (conversation) {
        conversationsStateEpoch += 1
        set((state) => ({
          conversations: [
            conversation,
            ...state.conversations.filter((c) => !sameId(c.id, conversation.id))
          ]
        }))
        await get().selectConversation(conversation)
        get().fetchConversations().catch(() => {})
      }
      return { success: true, group: json.data?.group || null, conversation }
    } catch (e) {
      console.warn('Create group error:', e)
      return { success: false, error: 'Could not create the group. Check your connection.' }
    }
  },

  fetchGroupDetails: async (roomId) => {
    const token = get().chatToken
    if (!token || !roomId) return { success: false, error: 'Not authenticated' }
    try {
      const res = await apiFetch(`/chat/groups/${roomId}`, {
        headers: { Authorization: `Bearer ${token}` }
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        return { success: false, status: res.status, error: json?.message || json?.error || 'Could not load group details' }
      }
      return { success: true, group: json.data || null }
    } catch (e) {
      console.warn('Fetch group details error:', e)
      return { success: false, error: 'Could not load group details' }
    }
  },

  renameGroup: async (roomId, name) => {
    const token = get().chatToken
    const title = String(name || '').trim()
    if (!token || !roomId) return { success: false, error: 'Not authenticated' }
    if (title.length < 2) return { success: false, error: 'Group name must be at least 2 characters' }
    try {
      const res = await apiFetch(`/chat/groups/${roomId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: title })
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        return { success: false, error: json?.message || json?.error || 'Could not rename the group' }
      }
      set((state) => ({
        conversations: state.conversations.map((c) =>
          sameId(c.id, roomId) ? { ...c, contact_name: title } : c
        ),
        activeConversation: state.activeConversation && sameId(state.activeConversation.id, roomId)
          ? { ...state.activeConversation, contact_name: title }
          : state.activeConversation
      }))
      return { success: true, group: json.data || null }
    } catch (e) {
      console.warn('Rename group error:', e)
      return { success: false, error: 'Could not rename the group' }
    }
  },

  addGroupMembers: async (roomId, memberIds = []) => {
    const token = get().chatToken
    const ids = (memberIds || [])
      .map((id) => Number(id))
      .filter((id) => Number.isFinite(id) && id > 0)
    if (!token || !roomId) return { success: false, error: 'Not authenticated' }
    if (!ids.length) return { success: false, error: 'Select at least one friend to add' }
    try {
      const res = await apiFetch(`/chat/groups/${roomId}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ member_ids: ids })
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        return { success: false, error: json?.message || json?.error || 'Could not add members' }
      }
      const group = json.data || null
      if (group) get().applyGroupCount(roomId, group.member_count, group)
      return { success: true, group }
    } catch (e) {
      console.warn('Add group members error:', e)
      return { success: false, error: 'Could not add members' }
    }
  },

  removeGroupMember: async (roomId, memberId) => {
    const token = get().chatToken
    if (!token || !roomId || !memberId) return { success: false, error: 'Not authenticated' }
    try {
      const res = await apiFetch(`/chat/groups/${roomId}/members/${memberId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        return { success: false, error: json?.message || json?.error || 'Could not remove the member' }
      }
      const group = json.data || null
      if (group) get().applyGroupCount(roomId, group.member_count, group)
      return { success: true, group }
    } catch (e) {
      console.warn('Remove group member error:', e)
      return { success: false, error: 'Could not remove the member' }
    }
  },

  updateGroupSettings: async (roomId, settings = {}) => {
    const token = get().chatToken
    if (!token || !roomId) return { success: false, error: 'Not authenticated' }
    const payload = {}
    if (settings && Object.prototype.hasOwnProperty.call(settings, 'description')) {
      payload.description = String(settings.description || '').trim().slice(0, 512)
    }
    if (settings && Object.prototype.hasOwnProperty.call(settings, 'only_admins_post')) {
      payload.only_admins_post = Boolean(settings.only_admins_post)
    }
    if (settings && Object.prototype.hasOwnProperty.call(settings, 'members_can_add')) {
      payload.members_can_add = Boolean(settings.members_can_add)
    }
    if (!Object.keys(payload).length) return { success: false, error: 'No group settings to update' }
    try {
      const res = await apiFetch(`/chat/groups/${roomId}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload)
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        return { success: false, error: json?.message || json?.error || 'Could not update group settings' }
      }
      const group = json.data || null
      set((state) => {
        const patchConv = (c) => {
          if (!sameId(c.id, roomId)) return c
          const next = { ...c }
          if (group?.description !== undefined) next.description = group.description
          if (group?.only_admins_post !== undefined) next.only_admins_post = Boolean(group.only_admins_post)
          if (group?.members_can_add !== undefined) next.members_can_add = Boolean(group.members_can_add)
          if (group?.title) next.contact_name = group.title
          if (group && Object.prototype.hasOwnProperty.call(group, 'avatar')) {
            next.contact_avatar = group.avatar || null
          }
          if (group?.my_role) next.my_role = group.my_role
          if (group?.creator_id !== undefined) next.creator_id = group.creator_id
          if (group?.is_creator !== undefined) next.is_creator = Boolean(group.is_creator)
          return next
        }
        return {
          conversations: state.conversations.map(patchConv),
          activeConversation: state.activeConversation && sameId(state.activeConversation.id, roomId)
            ? patchConv(state.activeConversation)
            : state.activeConversation
        }
      })
      return { success: true, group }
    } catch (e) {
      console.warn('Update group settings error:', e)
      return { success: false, error: 'Could not update group settings' }
    }
  },

  applyGroupAvatar: (roomId, avatar) => {
    set((state) => ({
      conversations: state.conversations.map((c) =>
        sameId(c.id, roomId) ? { ...c, contact_avatar: avatar || null } : c
      ),
      activeConversation: state.activeConversation && sameId(state.activeConversation.id, roomId)
        ? { ...state.activeConversation, contact_avatar: avatar || null }
        : state.activeConversation
    }))
  },

  uploadGroupAvatar: async (roomId, file) => {
    const token = get().chatToken
    if (!token || !roomId || !file) return { success: false, error: 'Not authenticated' }
    try {
      const formData = new FormData()
      formData.append('file', file, normalizeUploadFilename(file, 'avatar'))
      formData.append('kind', 'avatar')
      const uploadRes = await apiFetch('/chat/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData
      })
      const uploadJson = await uploadRes.json().catch(() => null)
      if (!uploadRes.ok || !uploadJson?.success || !uploadJson?.data?.url) {
        return { success: false, error: uploadJson?.message || uploadJson?.error || 'Could not upload the group picture' }
      }
      const avatar = uploadJson.data.url
      const res = await apiFetch(`/chat/groups/${roomId}/avatar`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ avatar })
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        return { success: false, error: json?.message || json?.error || 'Could not save the group picture' }
      }
      get().applyGroupAvatar(roomId, avatar)
      get().fetchConversations().catch(() => {})
      return { success: true, group: json.data || null, avatar }
    } catch (e) {
      console.warn('Upload group avatar error:', e)
      return { success: false, error: 'Could not upload the group picture' }
    }
  },

  setGroupMemberRole: async (roomId, memberId, role) => {
    const token = get().chatToken
    if (!token || !roomId || !memberId) return { success: false, error: 'Not authenticated' }
    if (!['admin', 'member'].includes(role)) return { success: false, error: 'Invalid role' }
    try {
      const res = await apiFetch(`/chat/groups/${roomId}/members/${memberId}/role`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ role })
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        return { success: false, error: json?.message || json?.error || 'Could not update the member role' }
      }
      return { success: true, group: json.data || null }
    } catch (e) {
      console.warn('Set group member role error:', e)
      return { success: false, error: 'Could not update the member role' }
    }
  },

  applyGroupCount: (roomId, memberCount, groupDetails = null) => {
    const count = Number(memberCount)
    if (!Number.isFinite(count)) return
    const bio = `${count} member${count === 1 ? '' : 's'}`
    const memberIds = Array.isArray(groupDetails?.members)
      ? groupDetails.members.map((m) => m.id).filter((id) => id != null)
      : null
    const patchConv = (c) => {
      if (!sameId(c.id, roomId)) return c
      const next = { ...c, member_count: count, contact_bio: bio }
      if (memberIds) next.member_ids = memberIds
      if (groupDetails?.title) next.contact_name = groupDetails.title
      if (groupDetails && Object.prototype.hasOwnProperty.call(groupDetails, 'avatar')) {
        next.contact_avatar = groupDetails.avatar || null
      }
      if (groupDetails?.my_role) next.my_role = groupDetails.my_role
      if (groupDetails?.creator_id !== undefined) next.creator_id = groupDetails.creator_id
      if (groupDetails?.is_creator !== undefined) next.is_creator = Boolean(groupDetails.is_creator)
      if (groupDetails?.description !== undefined) next.description = groupDetails.description
      if (groupDetails?.only_admins_post !== undefined) next.only_admins_post = Boolean(groupDetails.only_admins_post)
      if (groupDetails?.members_can_add !== undefined) next.members_can_add = Boolean(groupDetails.members_can_add)
      return next
    }
    set((state) => ({
      conversations: state.conversations.map(patchConv),
      activeConversation: state.activeConversation && sameId(state.activeConversation.id, roomId)
        ? patchConv(state.activeConversation)
        : state.activeConversation
    }))
  },

  leaveGroup: async (roomId) => {
    const token = get().chatToken
    const uid = get().chatUser?.id
    if (!token || !roomId) return { success: false, error: 'Not authenticated' }
    try {
      const res = await apiFetch(`/chat/groups/${roomId}/members/me`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        return { success: false, error: json?.message || json?.error || 'Could not leave the group' }
      }
      if (!sameId(uid, get().chatUser?.id)) return { success: false, error: 'Account changed' }
      clearPendingMedia(roomId)
      if (get().chatUser?.id) {
        clearRoomSyncState(get().chatUser.id, roomId)
        setCachedMessages(get().chatUser.id, roomId, [])
        void removeHistory(get().chatUser.id, roomId)
      }
      if (sameId(get().activeRoomId, roomId)) {
        get().stopTyping(roomId)
        get().stopRealtime()
        set({
          activeRoomId: null,
          activeConversation: null,
          activeRoom: null,
          messages: [],
          messagesLoading: false,
          peerTyping: false,
          peerTypingUser: null,
          peerOnline: false
        })
      }
      set((state) => {
        const nextReactions = { ...(state.lastReactionByRoom || {}) }
        const nextPending = { ...(state.pendingSendByRoom || {}) }
        delete nextReactions[String(roomId)]
        delete nextPending[String(roomId)]
        return {
          conversations: state.conversations.filter((c) => !sameId(c.id, roomId)),
          lastReactionByRoom: nextReactions,
          pendingSendByRoom: nextPending,
        }
      })
      return { success: true }
    } catch (e) {
      console.warn('Leave group error:', e)
      return { success: false, error: 'Could not leave the group' }
    }
  },

  // 2. Select a Conversation Thread
  selectConversation: async (conv, { fromReconnect = false, notificationHome = false } = {}) => {
    if (!conv && !notificationHome) return
    olderMessagesRequestVersion++
    const prevRoomId = get().activeRoomId
    if (prevRoomId && !sameId(prevRoomId, conv?.id)) {
      get().stopTyping(prevRoomId)
    }
    get().stopRealtime()
    const uid = get().chatUser?.id
    // Snapshot the leaving room's already-decrypted confirmed timeline in RAM
    // only (never disk, never locked rooms) so switching back paints in 0ms
    // and avoids re-downloading / re-decrypting unchanged messages.
    if (uid && prevRoomId && !sameId(prevRoomId, conv?.id) &&
        !isChatLocked(uid, prevRoomId) && !isRoomLockedForSession(get, prevRoomId)) {
      const prevConv = (get().activeConversation && sameId(get().activeConversation.id, prevRoomId))
        ? get().activeConversation
        : (get().conversations || []).find((c) => sameId(c.id, prevRoomId))
      const prevKeySig = buildRoomDecryptKeySignature({
        roomId: prevRoomId,
        myPublicKey: get().identityPublicKey || get().identityKeypair?.publicKeyB64 || '',
        peerPublicKey: prevConv?.contact_public_key || prevConv?.other_user?.public_key || '',
        roomSecret: prevConv?.e2e_secret || prevConv?.room_key || '',
      })
      const prevCleared = Math.max(
        Number(prevConv?.cleared_upto_id) || 0,
        Number(get().clearedUptoByRoom?.[String(prevRoomId)]) || 0
      )
      const snap = snapshotRoomMessagesForMemory({
        roomId: prevRoomId,
        messages: get().messages,
        hasMore: get().messagesHasMore,
        keySig: prevKeySig,
        clearedUpto: prevCleared,
        syncedAt: roomLastFullSyncAt.get(buildRoomMemoryCacheKey(uid, prevRoomId)) || 0,
        maxMessages: ROOM_RAM_MAX_MESSAGES,
      })
      if (snap) {
        setRoomMemorySnapshot(decryptedRoomMemoryCache, uid, prevRoomId, snap, ROOM_RAM_MAX_ROOMS)
      }
    }
    // A private notification tap leaves the inbox unselected, including on
    // desktop where the next refresh would otherwise open the newest room.
    if (notificationHome) {
      set({
        notificationHomeOnly: true, teamUpdatesOpen: false, activeRoomId: null, activeConversation: null,
        reconnectOpenedRoomId: null, messages: [], messagesLoading: false, loadingOlderMessages: false,
        messagesError: null, messagesHasMore: false,
        roomCalls: [], roomCallsRoomId: null, peerTyping: false, peerTypingUser: null,
        peerOnline: false, derivedRoomKey: null,
      })
      return
    }
    if (conv.room_type === 'team_updates') {
      setCachedActiveRoomId(uid, null)
      set({ teamUpdatesOpen: true, notificationHomeOnly: false, activeRoomId: null, activeConversation: null, reconnectOpenedRoomId: null, messages: [],
        messagesError: null, messagesLoading: false, messagesHasMore: false, loadingOlderMessages: false, peerTypingUser: null,
        roomCalls: [], roomCallsRoomId: null, peerTyping: false, peerOnline: false, derivedRoomKey: null })
      return
    }
    const isRoomLocked = Boolean(uid && isChatLocked(uid, conv.id) && !isChatUnlockedInSession(conv.id))
    const savedDelivered = getStoredDeliveredId(uid, conv.id)
    const targetKeySig = buildRoomDecryptKeySignature({
      roomId: conv.id,
      myPublicKey: get().identityPublicKey || get().identityKeypair?.publicKeyB64 || '',
      peerPublicKey: conv.contact_public_key || conv.other_user?.public_key || '',
      roomSecret: conv.e2e_secret || conv.room_key || '',
    })
    const targetCleared = Math.max(
      Number(conv.cleared_upto_id) || 0,
      Number(get().clearedUptoByRoom?.[String(conv.id)]) || 0
    )
    const ramSnap = (uid && !isRoomLocked && !isChatLocked(uid, conv.id))
      ? getRoomMemorySnapshot(decryptedRoomMemoryCache, uid, conv.id, {
          keySig: targetKeySig,
          clearedUpto: targetCleared,
        })
      : null
    const rawCachedMsgs = ramSnap
      ? ramSnap.messages
      : ((uid && !isRoomLocked) ? getCachedMessages(uid, conv.id) : [])
    // Smart Chat Load: slice to the most recent 35 cached messages for instantaneous 0ms initial paint
    const recentCached = rawCachedMsgs.length > 35 ? rawCachedMsgs.slice(-35) : rawCachedMsgs
    const cachedMsgs = recentCached.map((m) => {
      if (savedDelivered > 0 && m && m.id > 0 && m.id <= savedDelivered) {
        return { ...m, is_delivered: 1 }
      }
      return m
    })
    const ramCacheStale = Boolean(ramSnap && (Date.now() - (ramSnap.syncedAt || 0) >= ROOM_RAM_RECONCILE_MS))
    const pending = isRoomLocked ? [] : pendingMediaForRoom(uid, conv.id)
    if (uid && !isRoomLocked) setCachedActiveRoomId(uid, conv.id)
    // Warm the ICE config while the user is reading, so a call tap does not
    // wait on it (fire-and-forget; failures fall back to STUN).
    if (!isRoomLocked) get().fetchCallIceServers().catch(() => {})
    set((state) => ({
      teamUpdatesOpen: false,
      notificationHomeOnly: false,
      activeConversation: isRoomLocked ? { ...conv } : { ...conv, unread_count: 0 },
      activeRoomId: conv.id,
      reconnectOpenedRoomId: fromReconnect ? conv.id : null,
      messages: [...cachedMsgs, ...pending],
      messagesError: null,
      messagesLoading: !isRoomLocked && !cachedMsgs.length && !pending.length,
      messagesHasMore: !isRoomLocked && (ramSnap ? ramSnap.hasMore : cachedMsgs.length > 0),
      loadingOlderMessages: false,
      roomCalls: (!isRoomLocked && sameId(state.roomCallsRoomId, conv.id)) ? state.roomCalls : [],
      roomCallsRoomId: isRoomLocked ? null : conv.id,
      peerTyping: false,
      peerTypingUser: null,
      peerOnline: (isRoomLocked || get().ghostSettings?.hide_online_status || isGroupConversation(conv))
        ? false
        : Boolean(conv.contact_online || conv.other_user?.is_online),
      _peerPresenceKnown: false,
      peerLastReadId: 0,
      peerLastDeliveredId: savedDelivered,
      // Clear any previous room's pre-derived key
      derivedRoomKey: null,
      conversations: isRoomLocked
        ? state.conversations
        : state.conversations.map((c) => (
            sameId(c.id, conv.id) ? { ...c, unread_count: 0 } : c
          ))
    }))
    // Defer loading messages, marking read, and opening room realtime until
    // the user unlocks this chat via ChatLockGate (no DOM/receipt leak).
    if (isRoomLocked) return
    // Non-blocking fetch so UI view switches instantaneously in 0ms:
    // Fresh RAM snapshots send only a tiny ?after_id incremental request;
    // stale ones silently reconcile edits/deletes while keeping 0ms decrypted paint.
    get().fetchRoomMessages(conv.id, { callsRequested: true, reconcileFullPage: ramCacheStale }).catch(() => {})
    get().fetchRoomCalls(conv.id).catch(() => {})
    get().startRealtime()
    get().fetchUnreadCount().catch(() => {})

    // PRE-DERIVE E2EE ROOM KEY in background so sends are instant
    // Only for direct chats with peer key available
    const peerKey = conv.contact_public_key
    if (peerKey) {
      get().preDeriveRoomKey(conv.id, peerKey).catch(() => {})
    }
  },

  // 3. Fetch Messages for a Specific Room
  // First open / room switch: latest page only. Later polls ask for
  // `after_id=<newest we hold>` so a 4s poll no longer re-downloads the whole
  // conversation every time.
  // Rebuild readable text from the ciphertext-only localStorage cache. Cached
  // messages are stored locked, so this restores previews/content after a
  // reload without ever writing decrypted text back to disk.
  hydrateCachedMessages: async () => {
    const uid = get().chatUser?.id
    const roomId = get().activeRoomId
    if (!uid || !roomId) return
    if (isRoomLockedForSession(get, roomId)) return

    const activeConv = get().activeConversation
      || (get().conversations || []).find((c) => sameId(c.id, roomId))

    const snapshot = get().messages
    if (!Array.isArray(snapshot)) return

    const identity = await ensureLocalIdentity(get, set)
    if (!identity) return
    if (!sameId(get().chatUser?.id, uid) || !sameId(get().activeRoomId, roomId)) return

    const currentKeySig = buildRoomDecryptKeySignature({
      roomId,
      myPublicKey: identity?.publicKeyB64 || get().identityPublicKey || '',
      peerPublicKey: activeConv?.contact_public_key || activeConv?.other_user?.public_key || '',
      roomSecret: activeConv?.e2e_secret || activeConv?.room_key || '',
    })

    // Never add an offline row back to a list already reconciled by the server.
    const livePage = snapshot.some((m) => m.id > 0 && !m._fromCache && !m._offlinePage)
    const history = livePage ? [] : await readHistoryPage(uid, roomId, identity)
    const watermark = Math.max(Number(activeConv?.cleared_upto_id) || 0, Number(get().clearedUptoByRoom?.[roomId]) || 0)
    const byId = new Map(pruneMessagesByClearWatermark(history, watermark).map((m) => [m.id, { ...m, _offlinePage: true }]))
    for (const m of snapshot) {
      if (!m._fromCache || !byId.has(m.id)) byId.set(m.id, m)
    }
    const combined = pruneMessagesByClearWatermark([...byId.values()], watermark).sort(sortChatMessages)
    const stillHydrating = () => get().messages === snapshot &&
      sameId(get().chatUser?.id, uid) && sameId(get().activeRoomId, roomId) &&
      !isRoomLockedForSession(get, roomId)
    const decrypted = await mapChatBatches(
      combined, async (m) => {
        if (m && m.raw_message && isMessageLockedPlaceholder(m) && m._attemptedKeySig !== currentKeySig) {
          return stampMessageKeySignature(await decryptStoredMessage(m, roomId, activeConv, identity), currentKeySig)
        }
        return m
      }, stillHydrating
    )

    // A server fetch may have replaced the list while keys were loading.
    if (!decrypted || !stillHydrating()) return
    if (decrypted.length) set({ messages: decrypted, messagesLoading: false, ...(!livePage && { messagesHasMore: true }) })
  },

  fetchRoomMessages: async (roomId, { joinExisting = false, callsRequested = false, reconcileFullPage = false } = {}) => {
    const token = get().chatToken
    const targetRoomId = roomId || get().activeRoomId
    if (!token || !targetRoomId) return
    if (isRoomLockedForSession(get, targetRoomId)) return

    const roomKey = String(targetRoomId)
    const inFlight = roomMessagesInFlightByRoom.get(roomKey)
    if (inFlight) {
      // Selection and pane mount request the same snapshot. Actual realtime
      // changes during that request still need the trailing refresh.
      if (!joinExisting) roomMessagesQueuedByRoom.set(roomKey, true)
      return inFlight
    }

    const accountId = get().chatUser?.id
    const currentRequest = () => sameId(get().chatUser?.id, accountId) &&
      sameId(get().activeRoomId, targetRoomId) && roomMessagesInFlightByRoom.get(roomKey) === fetchTask &&
      !isRoomLockedForSession(get, targetRoomId)
    const fetchTask = (async () => {
      const existing = sameId(get().activeRoomId, targetRoomId) ? get().messages : []
      const preConv = (
        (get().activeConversation && sameId(get().activeConversation.id, targetRoomId) ? get().activeConversation : null)
        || get().conversations.find((c) => sameId(c.id, targetRoomId))
      )
      const preKeySig = buildRoomDecryptKeySignature({
        roomId: targetRoomId,
        myPublicKey: get().identityPublicKey || get().identityKeypair?.publicKeyB64 || '',
        peerPublicKey: preConv?.contact_public_key || preConv?.other_user?.public_key || '',
        roomSecret: preConv?.e2e_secret || preConv?.room_key || '',
      })
      const hasRetryableLocked = shouldRetryLockedMessages(existing, preKeySig)
      // A local page may have gaps (a failed attachment download, for
      // example). Reconcile the entire latest page before incremental polling.
      const localPage = existing.some((m) => m._fromCache || m._offlinePage)
      const newestId = (!reconcileFullPage && !localPage && !hasRetryableLocked) ? newestSyncedMessageId(existing) : null
      // Smart Chat Load: 35 messages on initial load (fast & lightweight), 50 on incremental polling
      const SMART_LIMIT = newestId ? 50 : 35
      const query = newestId ? `?after_id=${newestId}&limit=${SMART_LIMIT}` : `?limit=${SMART_LIMIT}`

      if (existing.length === 0) {
        set({ messagesLoading: true, messagesError: null })
      } else if (get().messagesError) {
        set({ messagesError: null })
      }

      // Load the key alongside the request; do not block the messages on the
      // key-publish POST.
      const identityPromise = ensureLocalIdentity(get, set)

      try {
        const res = await apiFetch(`/chat/rooms/${targetRoomId}/messages${query}`, {
          priority: 'high',
          timeoutMs: chatTimeoutMs('read'),
          headers: { Authorization: `Bearer ${token}` }
        })
        if (currentRequest() && !newestId && !callsRequested) {
          get().fetchRoomCalls(targetRoomId).catch(() => {})
        }
        const json = await res.json().catch(() => null)
        if (!currentRequest()) return
        if (res.ok && json?.success) {
          const rawMsgs = json.data || []
          const identity = await identityPromise
          if (!currentRequest()) return
          if (identity) get().initE2EE().catch(() => {})
          const activeConv = get().activeConversation || get().conversations.find((c) => sameId(c.id, targetRoomId))
          const prevKnownCleared = Number(get().clearedUptoByRoom?.[roomKey] || 0)
          const serverClearedUpto = reconcileRoomClearWatermark(
            accountId,
            targetRoomId,
            Math.max(parseClearWatermarkHeader(res.headers), Number(activeConv?.cleared_upto_id) || 0),
            get,
            set
          )
          if (newestId && serverClearedUpto > prevKnownCleared) {
            get().fetchRoomCalls(targetRoomId).catch(() => {})
          }
          const currentKeySig = buildRoomDecryptKeySignature({
            roomId: targetRoomId,
            myPublicKey: identity?.publicKeyB64 || get().identityPublicKey || '',
            peerPublicKey: activeConv?.contact_public_key || activeConv?.other_user?.public_key || '',
            roomSecret: activeConv?.e2e_secret || activeConv?.room_key || '',
          })
          const existingById = new Map()
          if (rawMsgs.length) {
            for (const prevMsg of get().messages) {
              if (prevMsg?.id != null) existingById.set(prevMsg.id, prevMsg)
            }
          }

          // Progressive micro-batched WebCrypto decryption (reuses already decrypted unchanged rows)
          const decryptedMsgs = await mapChatBatches(rawMsgs, async (m) => {
            const reused = reuseDecryptedMessageIfValid(m, existingById, currentKeySig)
            if (reused) return reused
            return stampMessageKeySignature(
              await decryptStoredMessage(m, targetRoomId, activeConv, identity),
              currentKeySig
            )
          }, currentRequest)
          if (!decryptedMsgs || !currentRequest()) return

          // Keep the same array for an empty incremental response. Receipts
          // and preview reconciliation below still run. A new key, local
          // send, clear or concurrent update needs the regular merge.
          const unchanged = newestId && !decryptedMsgs.length && existing === get().messages &&
            currentKeySig === preKeySig && serverClearedUpto === prevKnownCleared &&
            !existing.some(isOptimisticMessage)
          let merged
          if (unchanged) {
            merged = existing
            if (get().messagesLoading || get().messagesError) set({ messagesLoading: false, messagesError: null })
          } else if (!newestId) {
            const knownIds = new Set(existing.map((m) => m.id))
            const fresh = pruneMessagesByClearWatermark(get().messages, serverClearedUpto)
            const optimistic = fresh.filter((m) => typeof m.id === 'number' && m.id < 0)
            const arrivedDuringFetch = fresh.filter(
              (m) => typeof m.id === 'number' && m.id > 0 && !knownIds.has(m.id) && !m._offlinePage && !m._fromCache
            )
            const byId = new Map()
            for (const m of [...decryptedMsgs, ...arrivedDuringFetch]) byId.set(m.id, m)
            const confirmed = pruneMessagesByClearWatermark([...byId.values()], serverClearedUpto)
            merged = [
              ...confirmed,
              ...unreconciledOptimistic(confirmed, optimistic, get().removeOptimisticMessage)
            ]
            merged.sort(sortChatMessages)
            set({ messages: merged, messagesHasMore: rawMsgs.length >= SMART_LIMIT, messagesLoading: false, messagesError: null })
          } else {
            // Re-decrypt only previously locked messages that have not failed under currentKeySig
            const unlocked = await retryLockedRows(get, targetRoomId, activeConv, identity, currentKeySig, currentRequest)
            if (!unlocked || !currentRequest()) return
            const redecryptedExisting = pruneMessagesByClearWatermark(unlocked, serverClearedUpto)
            const serverIds = new Set(decryptedMsgs.map((m) => m.id))
            const existingConfirmed = redecryptedExisting.filter(
              (m) => m && typeof m.id === 'number' && m.id > 0
            )
            const remainingOptimistic = unreconciledOptimistic(
              [...existingConfirmed, ...decryptedMsgs],
              redecryptedExisting.filter(isOptimisticMessage),
              get().removeOptimisticMessage
            )
            const remainingOptimisticIds = new Set(remainingOptimistic.map((m) => m.id))
            const cleanedExisting = redecryptedExisting.filter((m) => (
              isOptimisticMessage(m) ? remainingOptimisticIds.has(m.id) : !serverIds.has(m.id)
            ))
            merged = pruneMessagesByClearWatermark([...cleanedExisting, ...decryptedMsgs], serverClearedUpto)
            merged.sort(sortChatMessages)
            set({ messages: merged, messagesLoading: false, messagesError: null })
          }

          // A successfully decrypted v2 message cryptographically proves the
          // peer key that produced it (sender key on incoming rows, recipient
          // key on own rows). If this room was restored from the key-less
          // cache and the inbox fetch has not landed yet, adopt that proven
          // key so sending unlocks immediately instead of waiting on the
          // conversations fetch. A key already present is never overwritten,
          // and legacy/group rooms are untouched.
          if (identity && !get().identityNeedsPassphrase && !isLegacyV1Room(activeConv) && !isGroupConversation(activeConv)) {
            const currentConv = get().activeConversation || activeConv
            const existingPeerKey = currentConv?.contact_public_key || currentConv?.other_user?.public_key || ''
            if (!existingPeerKey) {
              const myPubKey = String(identity.publicKeyB64 || get().identityPublicKey || '').trim()
              const candidateKeyOf = (m) => {
                if (!m || m._locked || m._downgraded || m._e2eeVersion !== 'v2') return ''
                const candidate = (accountId && sameId(m.user_id, accountId))
                  ? m.recipient_public_key
                  : m.sender_public_key
                const key = typeof candidate === 'string' ? candidate.trim() : ''
                return key && key !== myPubKey ? key : ''
              }
              const proven = merged.find((m) => candidateKeyOf(m))
              const provenKey = proven ? candidateKeyOf(proven) : ''
              if (provenKey) {
                set((state) => ({
                  conversations: state.conversations.map((c) => (
                    sameId(c.id, targetRoomId) ? { ...c, contact_public_key: provenKey } : c
                  )),
                  activeConversation: state.activeConversation && sameId(state.activeConversation.id, targetRoomId)
                    ? { ...state.activeConversation, contact_public_key: provenKey }
                    : state.activeConversation,
                }))
              }
            }
          }

          // Reconcile conversation preview snippet with verified confirmed messages
          set((state) => {
            if (merged.length === 0) {
              return {
                conversations: state.conversations.map((c) =>
                  sameId(c.id, targetRoomId)
                    ? { ...c, last_message: '', last_message_user_id: null, last_message_type: 'text', last_message_is_read: false }
                    : c
                ),
                activeConversation: state.activeConversation && sameId(state.activeConversation.id, targetRoomId)
                  ? { ...state.activeConversation, last_message: '', last_message_user_id: null, last_message_type: 'text', last_message_is_read: false }
                  : state.activeConversation
              }
            }
            const latestMsg = merged[merged.length - 1]
            if (latestMsg) {
              const previewText = latestMsg.deleted ? 'This message was deleted' : latestMsg.message
              return {
                conversations: state.conversations.map((c) =>
                  sameId(c.id, targetRoomId)
                    ? {
                        ...c,
                        last_message: previewText,
                        last_message_at: latestMsg.created_at || c.last_message_at,
                        last_message_type: latestMsg.deleted ? 'deleted' : (latestMsg.message_type || 'text'),
                        last_message_user_id: latestMsg.user_id,
                        last_message_sender_type: latestMsg.sender_type,
                        last_message_is_read: !get().ghostSettings?.hide_read_receipts && Boolean(latestMsg.is_read),
                        last_msg_is_delivered: Boolean(latestMsg.is_delivered || latestMsg.is_read || c.last_msg_is_delivered)
                      }
                    : c
                ),
                activeConversation: state.activeConversation && sameId(state.activeConversation.id, targetRoomId)
                  ? {
                      ...state.activeConversation,
                      last_message: previewText,
                      last_message_at: latestMsg.created_at || state.activeConversation.last_message_at,
                      last_message_type: latestMsg.deleted ? 'deleted' : (latestMsg.message_type || 'text'),
                      last_message_user_id: latestMsg.user_id,
                      last_message_sender_type: latestMsg.sender_type,
                      last_message_is_read: !get().ghostSettings?.hide_read_receipts && Boolean(latestMsg.is_read),
                      last_msg_is_delivered: Boolean(latestMsg.is_delivered || latestMsg.is_read || state.activeConversation.last_msg_is_delivered)
                    }
                  : state.activeConversation
              }
            }
            return {}
          })

          const uid = get().chatUser?.id
          if (uid && !newestId) {
            const syncKey = buildRoomMemoryCacheKey(uid, targetRoomId)
            if (syncKey) roomLastFullSyncAt.set(syncKey, Date.now())
          }
          if (uid && !unchanged) {
            setCachedMessages(uid, targetRoomId, merged)
          }
          archiveRoomPage(get, set, accountId, targetRoomId, decryptedMsgs, identity)
          // If incremental fetch brought in a new peer message (e.g. poll fallback), clear active typing dots
          if (decryptedMsgs.length && get().peerTyping && sameId(get().activeRoomId, targetRoomId) &&
              existing.some((m) => typeof m?.id === 'number' && m.id > 0)) {
            const prevConfirmedSet = new Set(existing.map((m) => m?.id))
            const typingUser = get().peerTypingUser
            const arrivedPeerMsg = decryptedMsgs.some((m) => (
              m && typeof m.id === 'number' && m.id > 0 &&
              !prevConfirmedSet.has(m.id) &&
              !isOwnChatMessage(m, uid) &&
              (!typingUser?.id || sameId(m.user_id, typingUser.id))
            ))
            if (arrivedPeerMsg) {
              resetPeerTypingState(get, set)
            }
          }
          const savedDelivered = uid ? getStoredDeliveredId(uid, targetRoomId) : 0
          if (savedDelivered > (get().peerLastDeliveredId || 0)) {
            set({ peerLastDeliveredId: savedDelivered })
          }
          const isPageVisible = typeof document === 'undefined' || document.visibilityState === 'visible'
          const roomStillLocked = Boolean(uid && isChatLocked(uid, targetRoomId) && !isChatUnlockedInSession(targetRoomId))
          const peerMsgs = merged.filter((m) => m && m.id > 0 && !isOwnChatMessage(m, uid))
          const peerId = getConversationPeerId(activeConv, uid)
          if (peerMsgs.length > 0 && !roomStillLocked) {
            const maxPeerMsgId = Math.max(...peerMsgs.map((m) => m.id))
            const roomChannel = get().supabaseRoomChannel
            if (maxPeerMsgId > 0) {
              if (roomChannel) {
                roomChannel.send({
                  type: 'broadcast',
                  event: 'delivery_receipt',
                  payload: { user_id: uid, last_delivered_id: maxPeerMsgId, room_id: targetRoomId }
                }).catch(() => {})
              }
              if (peerId) {
                sendSupabaseUserAlert(peerId, 'delivery_receipt', {
                  room_id: targetRoomId,
                  user_id: uid,
                  last_delivered_id: maxPeerMsgId
                })
              }

              if (isPageVisible && !get().ghostSettings?.hide_read_receipts) {
                if (roomChannel) {
                  roomChannel.send({
                    type: 'broadcast',
                    event: 'read_receipt',
                    payload: { user_id: uid, last_read_id: maxPeerMsgId, room_id: targetRoomId }
                  }).catch(() => {})
                }
                if (peerId) {
                  sendSupabaseUserAlert(peerId, 'read_receipt', {
                    room_id: targetRoomId,
                    user_id: uid,
                    last_read_id: maxPeerMsgId
                  })
                }
              }
            }
            if (isPageVisible && token && maxPeerMsgId > 0) {
              apiFetch(`/chat/rooms/${targetRoomId}/read`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({ max_id: maxPeerMsgId })
              }).catch(() => {})
            }
          }
        } else {
          if (!currentRequest()) return
          if ((res.status === 403 || res.status === 404) && isGroupConversation(preConv || get().activeConversation)) {
            closeRemovedGroupSession(get, set, targetRoomId)
            get().fetchConversations().catch(() => {})
            return
          }
          const hasCached = get().messages.length > 0
          set({
            messagesLoading: false,
            messagesError: hasCached ? null : (json?.error || json?.message || 'Could not load messages. Check your connection.')
          })
        }
      } catch (e) {
        if (!currentRequest()) return
        if (e?.isTimeout) noteChatTimeout()
        const hasCached = get().messages.length > 0
        set({
          messagesLoading: false,
          messagesError: hasCached ? null : 'Could not load messages. Check your connection.',
        })
        console.warn('Fetch room messages error:', e)
      }
    })()

    roomMessagesInFlightByRoom.set(roomKey, fetchTask)
    try {
      return await fetchTask
    } finally {
      if (roomMessagesInFlightByRoom.get(roomKey) === fetchTask) {
        roomMessagesInFlightByRoom.delete(roomKey)
        if (roomMessagesQueuedByRoom.get(roomKey)) {
          roomMessagesQueuedByRoom.delete(roomKey)
          if (sameId(get().activeRoomId, targetRoomId) && get().chatToken) {
            get().fetchRoomMessages(targetRoomId).catch(() => {})
          }
        }
      }
    }
  },

  // 3b. Load one older page (smart scroll-up pagination).
  loadOlderMessages: async () => {
    const token = get().chatToken
    const targetRoomId = get().activeRoomId
    const targetUserId = get().chatUser?.id
    const current = get().messages
    if (!token || !targetRoomId || !current.length) return
    if (isRoomLockedForSession(get, targetRoomId)) return
    // Ignore repeated taps while a page is already being fetched.
    if (get().loadingOlderMessages) return

    const realMsgs = current.filter((m) => m && typeof m.id === 'number' && m.id > 0)
    if (!realMsgs.length) return
    const oldestId = Math.min(...realMsgs.map((m) => m.id))
    const requestVersion = ++olderMessagesRequestVersion
    const isCurrentRequest = () => requestVersion === olderMessagesRequestVersion &&
      sameId(get().activeRoomId, targetRoomId) && sameId(get().chatUser?.id, targetUserId) &&
      !isRoomLockedForSession(get, targetRoomId)
    set({ loadingOlderMessages: true })
    const SMART_OLDER_LIMIT = 35
    const localOlder = async () => {
      const history = await readHistoryPage(targetUserId, targetRoomId, get().identityKeypair, oldestId, SMART_OLDER_LIMIT)
      if (!isCurrentRequest() || !get().messages.some((m) => sameId(m.id, oldestId))) return false
      const rows = pruneMessagesByClearWatermark(history, get().clearedUptoByRoom?.[targetRoomId])
      if (!rows.length) return false
      const byId = new Map([...rows, ...get().messages].map((m) => [m.id, m]))
      set({ messages: [...byId.values()].sort(sortChatMessages), messagesHasMore: rows.length === SMART_OLDER_LIMIT })
      return rows
    }
    try {
      const res = await apiFetch(
        `/chat/rooms/${targetRoomId}/messages?before_id=${oldestId}&limit=${SMART_OLDER_LIMIT}`,
        { headers: { Authorization: `Bearer ${token}` }, timeoutMs: chatTimeoutMs('read') }
      )
      const json = await res.json()
      if (!isCurrentRequest()) return
      if (!res.ok || !json.success) return res.status >= 500 ? await localOlder() : false
      reconcileRoomClearWatermark(targetUserId, targetRoomId, parseClearWatermarkHeader(res.headers), get, set)
      const rawMsgs = json.data || []
      const activeConv = get().activeConversation || get().conversations.find((c) => sameId(c.id, targetRoomId))
      const identity = get().identityKeypair || await ensureLocalIdentity(get, set)
      
      const olderKeySig = buildRoomDecryptKeySignature({
        roomId: targetRoomId,
        myPublicKey: identity?.publicKeyB64 || get().identityPublicKey || '',
        peerPublicKey: activeConv?.contact_public_key || activeConv?.other_user?.public_key || '',
        roomSecret: activeConv?.e2e_secret || activeConv?.room_key || '',
      })

      // Progressive micro-batched decryption
      const decrypted = await mapChatBatches(rawMsgs, async (m) => stampMessageKeySignature(
        await decryptStoredMessage(m, targetRoomId, activeConv, identity), olderKeySig
      ), isCurrentRequest)

      // The room or account may have changed while the page was in flight.
      // Never merge another room's history into the current conversation.
      if (!decrypted || !isCurrentRequest()) return
      // Clearing history during the request invalidates its pagination cursor.
      if (!get().messages.some((message) => sameId(message.id, oldestId))) return

      // Merge against the freshest list, not the snapshot taken before the
      // request, so messages received during the fetch are preserved.
      const mergedById = new Map()
      for (const msg of [...decrypted, ...get().messages]) {
        if (!msg) continue
        mergedById.set(msg.id, msg)
      }
      const merged = Array.from(mergedById.values()).sort(sortChatMessages)
      set({ messages: merged, messagesHasMore: rawMsgs.length >= SMART_OLDER_LIMIT })
      archiveRoomPage(get, set, targetUserId, targetRoomId, decrypted, identity)
      return decrypted
    } catch {
      if (!isCurrentRequest()) return
      return await localOlder()
    } finally {
      if (requestVersion === olderMessagesRequestVersion) set({ loadingOlderMessages: false })
    }
  },

  // 3c. Realtime: Supabase WebSocket (<50ms instant delivery) + long-poll safety net
  startRealtime: () => {
    const token = get().chatToken
    const roomId = get().activeRoomId
    if (!token || !roomId) return
    if (isRoomLockedForSession(get, roomId)) return
    if (get().realtimeAbort && sameId(get().realtimeRoomId, roomId)) return

    get().stopRealtime()
    const controller = new AbortController()
    const groupReadWatermarks = new Map()
    let roomWsSubscribed = false
    set({
      realtimeAbort: controller,
      realtimeRoomId: roomId,
      peerTyping: false,
      peerTypingUser: null,
      peerOnline: false,
      _peerPresenceKnown: false,
      peerLastReadId: 0,
      peerLastDeliveredId: getStoredDeliveredId(get().chatUser?.id, roomId),
      eventsCursor: 0
    })

    let typingRevision = 0
    const showPeerTyping = (peerId, hintName, lifetime) => {
      const activeConv = get().activeConversation
      const name = resolveTypingDisplayName({
        isGroup: isGroupConversation(activeConv), peerId, hintName,
        activeConv, messages: get().messages, friends: get().friends,
      })
      clearTimeout(get()._typingTimer)
      const timer = setTimeout(() => {
        if (!controller.signal.aborted && get()._typingTimer === timer) resetPeerTypingState(get, set)
      }, lifetime)
      set({
        peerTyping: true,
        peerTypingUser: { id: peerId, name },
        _typingTimer: timer,
      })
    }

    // 1. Supabase WebSocket channel for instant (<50ms) message, typing, and read receipt delivery
    const myId = get().chatUser?.id
    if (supabase) {
      const setupRoomChannel = async () => {
        // Wait for the private-channel JWT before joining. Creating the channel
        // first used to lock it into public mode until a later reconnect.
        const privateReady = SUPABASE_PRIVATE_CHANNELS
          ? await ensureSupabaseRealtimeAuth(get, `chat_room_${roomId}`)
          : false
        if (controller.signal.aborted || !sameId(get().realtimeRoomId, roomId)) return
        const channelPolicy = resolveRealtimeChannelConfig({
          privateChannelsEnabled: SUPABASE_PRIVATE_CHANNELS,
          privateReady,
        })
        if (!channelPolicy.shouldSubscribe) return
        try {
        const channelName = `chat_room_${roomId}`
        // Clean up any stale or lingering channel with same name
        const existing = (typeof supabase.getChannels === 'function' ? supabase.getChannels() : [])
          .find((c) => c.topic === `realtime:${channelName}`)
        if (existing) {
          try {
            existing.unsubscribe()
            supabase.removeChannel(existing)
          } catch { /* ignore */ }
        }

        const channelConfig = { presence: { key: `user_${myId || 'anon'}` } }
        if (channelPolicy.isPrivate) channelConfig.private = true
        const channel = supabase.channel(channelName, { config: channelConfig })
        channel
          .on('broadcast', { event: 'new_message' }, async ({ payload }) => {
            // Supabase broadcasts are unauthenticated hints, never content.
            // Anyone who knows a room id can publish here, so ignore the
            // payload and fetch the authoritative message through the API.
            if (controller.signal.aborted || !payload || !payload.id) return
            if (isRoomLockedForSession(get, roomId)) return
            const preFetchMyId = get().chatUser?.id
            const payloadIdNum = Number(payload.id)
            const isFromSelf = isOwnChatMessage(payload, preFetchMyId)
            const alreadyConfirmed = Number.isFinite(payloadIdNum) && payloadIdNum > 0
              && get().messages.some((m) => m && sameId(m.id, payloadIdNum))
            // Skip redundant self-echo refetches when sendRoomMessage already placed the confirmed row in state.
            if (isFromSelf && alreadyConfirmed) return
            const preFetchKnownIds = new Set(get().messages.map((m) => m?.id).filter((id) => id != null))
            if (!isFromSelf) {
              const typingUser = get().peerTypingUser
              const isGroupConv = Boolean(get().activeConversation?.is_group || get().activeConversation?.room_type === 'group')
              if (!isGroupConv || !typingUser?.id || payload.user_id == null || sameId(payload.user_id, typingUser.id)) {
                resetPeerTypingState(get, set)
              }
            }
            await get().fetchRoomMessages(roomId).catch(() => {})
            // Room-switch guard: fetchRoomMessages is async; if the user
            // switched rooms while it ran, get().messages belongs to the other
            // room and receipts computed below would carry foreign ids.
            if (controller.signal.aborted || !sameId(get().realtimeRoomId, roomId)) return

            const currentMyId = get().chatUser?.id
            const peerMsgs = get().messages.filter(
              (m) => m && m.id > 0 && !isOwnChatMessage(m, currentMyId)
            )
            // Clear lingering typing state when an authoritative message from the typing peer arrives
            const currentTypingUser = get().peerTypingUser
            const isGroupAfterFetch = Boolean(get().activeConversation?.is_group || get().activeConversation?.room_type === 'group')
            if (get().peerTyping && peerMsgs.some((m) => (
              !preFetchKnownIds.has(m.id) &&
              (!isGroupAfterFetch || !currentTypingUser?.id || sameId(m.user_id, currentTypingUser.id))
            ))) {
              resetPeerTypingState(get, set)
            }
            const maxPeerMsgId = peerMsgs.length
              ? Math.max(...peerMsgs.map((m) => Number(m.id) || 0))
              : 0

            // Broadcast delivery receipt as soon as peer message arrives on recipient device
            if (currentMyId && maxPeerMsgId > 0) {
              channel.send({
                type: 'broadcast',
                event: 'delivery_receipt',
                payload: { user_id: currentMyId, last_delivered_id: maxPeerMsgId, room_id: roomId }
              }).catch(() => {})

              const peerId = getConversationPeerId(get().activeConversation, currentMyId)
              if (peerId) {
                sendSupabaseUserAlert(peerId, 'delivery_receipt', {
                  room_id: roomId,
                  user_id: currentMyId,
                  last_delivered_id: maxPeerMsgId
                })
              }
            }

            // Read receipts are derived from fetched messages, never from a spoofable broadcast id
            const pageVisible = typeof document === 'undefined' || document.visibilityState === 'visible'
            if (currentMyId && maxPeerMsgId > 0 && pageVisible && !get().ghostSettings?.hide_read_receipts) {
              channel.send({
                type: 'broadcast',
                event: 'read_receipt',
                payload: { user_id: currentMyId, last_read_id: maxPeerMsgId, room_id: roomId }
              }).catch(() => {})

              const peerId = getConversationPeerId(get().activeConversation, currentMyId)
              if (peerId) {
                sendSupabaseUserAlert(peerId, 'read_receipt', {
                  room_id: roomId,
                  user_id: currentMyId,
                  last_read_id: maxPeerMsgId
                })
              }
              const liveToken = get().chatToken
              if (liveToken && !isRoomLockedForSession(get, roomId)) {
                apiFetch(`/chat/rooms/${roomId}/read`, {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${liveToken}`
                  },
                  body: JSON.stringify({ max_id: maxPeerMsgId })
                }).catch(() => {})
              }
            }
            scheduleConversationsRefresh(get, 150)
            get().fetchUnreadCount().catch(() => {})
          })
          .on('broadcast', { event: 'delivery_receipt' }, ({ payload }) => {
            if (isRoomLockedForSession(get, roomId)) return
            const currentMyId = get().chatUser?.id
            const lastDeliveredId = Number(payload?.last_delivered_id)
            if (!payload || !Number.isFinite(lastDeliveredId) || lastDeliveredId <= 0) return
            if (currentMyId && sameId(payload.user_id, currentMyId)) return
            if (payload.room_id != null && !sameId(payload.room_id, roomId)) return
            if (payload.user_id != null && !isAuthorizedRoomBroadcastSender(get().activeConversation, currentMyId, payload.user_id)) return

            if (currentMyId && roomId) {
              setStoredDeliveredId(currentMyId, roomId, lastDeliveredId)
            }

            set((state) => ({
              peerLastDeliveredId: Math.max(state.peerLastDeliveredId || 0, lastDeliveredId),
              messages: state.messages.map((m) =>
                m.id > 0 && m.id <= lastDeliveredId ? { ...m, is_delivered: 1 } : m
              )
            }))
          })
          .on('broadcast', { event: 'typing' }, ({ payload }) => {
            if (isRoomLockedForSession(get, roomId)) return
            if (controller.signal.aborted || !sameId(get().activeRoomId, roomId) ||
                get().ghostSettings?.hide_typing_indicator) return
            const currentMyId = get().chatUser?.id
            if (!payload || payload.user_id == null) return
            if (currentMyId && sameId(payload.user_id, currentMyId)) return
            if (payload.room_id != null && !sameId(payload.room_id, roomId)) return

            const activeConv = get().activeConversation
            const isGroupConv = isGroupConversation(activeConv)
            if (!isAuthorizedRoomBroadcastSender(activeConv, currentMyId, payload.user_id)) return

            if (typeof payload.is_typing !== 'boolean') return
            typingRevision++
            const isTyping = payload.is_typing
            if (!isTyping) {
              const typingUser = get().peerTypingUser
              if (!isGroupConv || !typingUser?.id || sameId(typingUser.id, payload.user_id)) {
                resetPeerTypingState(get, set)
              }
              return
            }

            showPeerTyping(payload.user_id, payload.user_name, 4000)
          })
          .on('broadcast', { event: 'read_receipt' }, ({ payload }) => {
            if (isRoomLockedForSession(get, roomId)) return
            if (get().ghostSettings?.hide_read_receipts) return
            const currentMyId = get().chatUser?.id
            const lastReadId = Number(payload?.last_read_id)
            if (!payload || !Number.isFinite(lastReadId) || lastReadId <= 0) return
            if (currentMyId && sameId(payload.user_id, currentMyId)) return

            const knownIds = get().messages
              .map((m) => Number(m.id))
              .filter((id) => Number.isFinite(id) && id > 0)
            const maxKnownId = knownIds.length ? Math.max(...knownIds) : 0
            if (!maxKnownId || lastReadId > maxKnownId) return

            const activeConv = get().activeConversation
            if (!isAuthorizedRoomBroadcastSender(activeConv, currentMyId, payload.user_id)) return

            if (currentMyId && roomId) {
              setStoredDeliveredId(currentMyId, roomId, lastReadId)
            }

            const { deliveredHorizon, readHorizon } = resolveGroupReadBroadcastHorizon(
              activeConv,
              currentMyId,
              groupReadWatermarks,
              payload.user_id,
              lastReadId,
            )

            set((state) => ({
              peerLastReadId: readHorizon > 0 ? Math.max(state.peerLastReadId || 0, readHorizon) : (state.peerLastReadId || 0),
              peerLastDeliveredId: Math.max(state.peerLastDeliveredId || 0, deliveredHorizon),
              messages: state.messages.map((m) => {
                const nextRead = m.is_read || (readHorizon > 0 && m.id > 0 && m.id <= readHorizon ? 1 : 0)
                const nextDelivered = m.is_delivered || (m.id > 0 && m.id <= deliveredHorizon ? 1 : 0)
                return (nextRead !== m.is_read || nextDelivered !== m.is_delivered)
                  ? { ...m, is_read: nextRead, is_delivered: nextDelivered }
                  : m
              })
            }))
            if (isGroupConversation(activeConv)) {
              scheduleConversationsRefresh(get, 250)
            }
          })
          .on('broadcast', { event: 'reaction' }, ({ payload }) => {
            if (isRoomLockedForSession(get, roomId)) return
            const target = get().messages.find(
              (m) => sameId(m.id, payload?.message_id)
            )
            if (!target || !payload?.reactions) return
            const currentMyId = get().chatUser?.id
            const activeConv = get().activeConversation
            if (!isAuthorizedRoomBroadcastSender(activeConv, currentMyId, payload.user_id)) return
            const nextReactions = mergeIncomingReactionBroadcast(
              target.reactions,
              payload.reactions,
              sameId(payload.user_id, currentMyId)
            )
            const addedEmoji = findAddedReactionEmoji(target.reactions, nextReactions)
            const roomKey = String(roomId)
            set((state) => {
              const nextMap = addedEmoji
                ? {
                    ...(state.lastReactionByRoom || {}),
                    [roomKey]: {
                      emoji: addedEmoji,
                      isMine: sameId(payload.user_id, currentMyId),
                      messageId: target.id,
                      targetLabel: buildReactionTargetLabel(target),
                      at: Date.now(),
                    },
                  }
                : state.lastReactionByRoom
              return {
                messages: state.messages.map((m) =>
                  sameId(m.id, target.id) ? { ...m, reactions: nextReactions } : m
                ),
                lastReactionByRoom: nextMap,
              }
            })
          })
          .on('broadcast', { event: 'message_deleted' }, ({ payload }) => {
            if (isRoomLockedForSession(get, roomId)) return
            const target = get().messages.find(
              (m) => sameId(m.id, payload?.message_id)
            )
            if (!target) return
            const currentMyId = get().chatUser?.id
            const activeConv = get().activeConversation
            if (!isAuthorizedRoomBroadcastSender(activeConv, currentMyId, payload.user_id)) return
            set((state) => ({
              messages: state.messages.map((m) =>
                sameId(m.id, target.id)
                  ? { ...m, message: '', media_url: null, message_type: 'deleted', deleted: 1, view_once: 0 }
                  : m
              )
            }))
            // Broadcasts are hints. Only an authenticated deletion response or
            // tombstone from the server can erase the durable local copy.
            if (currentMyId) setCachedMessages(currentMyId, roomId, get().messages)
            scheduleConversationsRefresh(get, 200)
          })
          .on('broadcast', { event: 'group_updated' }, () => {
            scheduleConversationsRefresh(get, 100)
            window.dispatchEvent(new CustomEvent('jdlx:group-update', { detail: { roomId } }))
          })
          .on('broadcast', { event: 'group_tools_updated' }, () => {
            window.dispatchEvent(new CustomEvent('jdlx:group-update', { detail: { roomId } }))
          })
          .on('broadcast', { event: 'direct_poll_updated' }, () => {
            get().fetchDirectPoll(roomId).catch(() => {})
          })
          .on('broadcast', { event: 'ludo_updated' }, (ev) => {
            window.dispatchEvent(new CustomEvent('jdlx:ludo-updated', { detail: { roomId, ...(ev?.payload || {}) } }))
          })
          .on('broadcast', { event: 'ludo_reaction' }, (ev) => {
            window.dispatchEvent(new CustomEvent('jdlx:ludo-reaction', { detail: { roomId, reaction: ev?.payload || null } }))
          })
          .on('broadcast', { event: 'view_once_consumed' }, (ev) => {
            if (isRoomLockedForSession(get, roomId)) return
            const mid = ev?.payload?.message_id
            const evRoomId = ev?.payload?.room_id || roomId
            if (!mid || !sameId(evRoomId, roomId)) return
            if (ev?.payload?.user_id != null && !isAuthorizedRoomBroadcastSender(get().activeConversation, get().chatUser?.id, ev.payload.user_id)) return
            markVoConsumedEverywhere(set, get().chatUser?.id, evRoomId, mid)
          })
          .on('presence', { event: 'sync' }, () => {
            if (isRoomLockedForSession(get, roomId)) return
            if (get().ghostSettings?.hide_online_status || isGroupConversation(get().activeConversation)) {
              set({ _peerPresenceKnown: false, peerOnline: false })
              return
            }
            const presenceState = channel.presenceState()
            const activeConv = get().activeConversation
            const currentMyId = get().chatUser?.id
            const convUserId = activeConv?.user_id || activeConv?.user_one_id
            const otherId = activeConv?.other_user?.id || (
              sameId(convUserId, currentMyId)
                ? activeConv?.user_two_id
                : convUserId
            )
            if (!otherId) return
            const peerPresences = presenceState?.[`user_${otherId}`]
            const isPeerInRoom = Array.isArray(peerPresences)
              ? peerPresences.length > 0
              : Boolean(peerPresences)
            set({
              _peerPresenceKnown: isPeerInRoom,
              peerOnline: isPeerInRoom || Boolean(activeConv?.contact_online || activeConv?.other_user?.is_online)
            })
          })
          .on('presence', { event: 'leave' }, ({ key }) => {
            if (isRoomLockedForSession(get, roomId)) return
            const activeConv = get().activeConversation
            if (isGroupConversation(activeConv)) return
            const currentMyId = get().chatUser?.id
            const otherId = getConversationPeerId(activeConv, currentMyId)
            if (otherId && key === `user_${otherId}`) {
              const hidden = Boolean(get().ghostSettings?.hide_online_status)
              set({
                _peerPresenceKnown: false,
                peerOnline: hidden ? false : Boolean(activeConv?.contact_online || activeConv?.other_user?.is_online)
              })
            }
          })
          .subscribe((status) => {
            if (controller.signal.aborted) return
            roomWsSubscribed = (status === 'SUBSCRIBED')
            if (status === 'SUBSCRIBED' && myId && !isRoomLockedForSession(get, roomId)) {
              realtimePrivateFailures = 0
              const hideOnline = Boolean(get().ghostSettings?.hide_online_status)
              if (!hideOnline && (typeof document === 'undefined' || document.visibilityState === 'visible')) {
                channel.track({ user_id: myId, online_at: Date.now() }).catch(() => {})
              }
              // Immediately announce delivery receipt for any existing peer messages
              const peerMsgs = get().messages.filter(
                (m) => m && m.id > 0 && !isOwnChatMessage(m, myId)
              )
              const maxPeerMsgId = peerMsgs.length
                ? Math.max(...peerMsgs.map((m) => Number(m.id) || 0))
                : 0
              if (maxPeerMsgId > 0) {
                channel.send({
                  type: 'broadcast',
                  event: 'delivery_receipt',
                  payload: { user_id: myId, last_delivered_id: maxPeerMsgId, room_id: roomId }
                }).catch(() => {})

                const isPageVisible = typeof document === 'undefined' || document.visibilityState === 'visible'
                if (isPageVisible && !get().ghostSettings?.hide_read_receipts) {
                  channel.send({
                    type: 'broadcast',
                    event: 'read_receipt',
                    payload: { user_id: myId, last_read_id: maxPeerMsgId, room_id: roomId }
                  }).catch(() => {})
                }
              }
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
              // A 'CLOSED' status is also reported for our own teardown (room
              // switch, logout, or the fallback restart below). Reconnecting on
              // it resurrected sessions that had already been stopped and kept
              // aborting the long-poll, so messages stopped appearing.
              notePrivateChannelFailure(privateReady)
              console.warn(`[SUPABASE REALTIME] Room channel status: ${status}, auto-reconnecting...`)
              setTimeout(() => {
                if (!controller.signal.aborted && sameId(get().activeRoomId, roomId)) {
                  // startRealtime is guarded by realtimeAbort; clear the old
                  // session first so token/RLS reconnects actually happen.
                  get().stopRealtime()
                  get().startRealtime()
                }
              }, 1200)
            }
          })

        // Presence must mirror real availability. Without untracking, a hidden
        // tab kept broadcasting "online" for as long as the socket stayed open.
        const previousVisibilityHandler = get()._presenceVisibilityHandler
        if (previousVisibilityHandler && typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', previousVisibilityHandler)
        }
        const handlePresenceVisibility = () => {
          if (!myId) return
          try {
            if (document.visibilityState === 'hidden' || get().ghostSettings?.hide_online_status) {
              channel.untrack().catch(() => {})
            } else {
              channel.track({ user_id: myId, online_at: Date.now() }).catch(() => {})
            }
          } catch { /* ignore */ }
        }
        if (typeof document !== 'undefined') {
          document.addEventListener('visibilitychange', handlePresenceVisibility)
        }
        set({ supabaseRoomChannel: channel, _presenceVisibilityHandler: handlePresenceVisibility })
        } catch (err) {
          console.warn('[SUPABASE REALTIME] Room channel init error:', err)
        }
      }
      setupRoomChannel().catch((err) => {
        console.warn('[SUPABASE REALTIME] Room channel setup error:', err)
      })
    }

    const run = async () => {
      // Without a cursor, /events downloads the oldest 100 rows in parallel
      // with the latest page. Give that page a head start. The WebSocket is
      // already connecting, and even a stalled page cannot block polling.
      const opening = roomMessagesInFlightByRoom.get(String(roomId))
      if (opening && !newestSyncedMessageId(get().messages)) {
        await Promise.race([opening.catch(() => {}), wait(2500)])
      }
      while (!controller.signal.aborted && sameId(get().activeRoomId, roomId) && !isRoomLockedForSession(get, roomId)) {
        try {
          const msgs = get().messages
          const afterId = newestSyncedMessageId(msgs)
          // A socket start or stop received during this request is newer
          // than the poll snapshot. Keep processing its messages and presence.
          const typingAtRequest = typingRevision
          const res = await apiFetch(
            `/chat/rooms/${roomId}/events?after_message_id=${afterId}` +
            `&timeout=3&online=${get().peerOnline ? 1 : 0}`,
            { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal, timeoutMs: chatTimeoutMs('poll') }
          )
          if (controller.signal.aborted) return

          const json = await res.json().catch(() => null)
          if (controller.signal.aborted || !sameId(get().activeRoomId, roomId) || isRoomLockedForSession(get, roomId)) return
          if (!res.ok || !json?.success) {
            if ((res.status === 403 || res.status === 404) && sameId(get().activeRoomId, roomId) && isGroupConversation(get().activeConversation)) {
              closeRemovedGroupSession(get, set, roomId)
              get().fetchConversations().catch(() => {})
              return
            }
            await wait(1500)
            continue
          }

          const data = json.data || {}
          // This loop runs every ~3.3s for the whole session. Writing the same
          // values back into the store still notified every subscriber (full
          // chat screen + message list re-render). Only emit a patch when a
          // value actually changed; returning the current state is a no-op in
          // zustand and skips notifying listeners entirely.
          // After a presence leave, the server's 90-second last_seen window
          // can still report "online"; do not resurrect a false presence.
          const isGroupConv = isGroupConversation(get().activeConversation)
          const nextPeerOnline = (isGroupConv || get().ghostSettings?.hide_online_status)
            ? false
            : Boolean(
                (get()._peerPresenceKnown && get().peerOnline) ||
                data.peer_online ||
                get().activeConversation?.contact_online ||
                get().activeConversation?.other_user?.is_online
              )
          const nextPeerLastSeen = (isGroupConv || get().ghostSettings?.hide_last_seen) ? null : (data.peer_last_seen ?? undefined)
          if (get().ghostSettings?.hide_typing_indicator) {
            resetPeerTypingState(get, set)
          } else if (typingRevision === typingAtRequest && typeof data.peer_typing === 'boolean') {
            const peerId = data.peer_typing_user_id
            if (data.peer_typing && !sameId(peerId, myId)) {
              showPeerTyping(peerId, data.peer_typing_user_name, 6000)
            } else {
              resetPeerTypingState(get, set)
            }
          }
          set((state) => {
            const convChanged = (
              !isGroupConv
              && nextPeerLastSeen !== undefined
              && state.activeConversation
              && sameId(state.activeConversation.id, roomId)
              && state.activeConversation.contact_last_seen !== nextPeerLastSeen
            )
            if (state.peerOnline === nextPeerOnline && !convChanged) return state
            const patch = { peerOnline: nextPeerOnline }
            if (convChanged) {
              patch.activeConversation = {
                ...state.activeConversation,
                contact_last_seen: nextPeerLastSeen,
                other_user: state.activeConversation.other_user
                  ? { ...state.activeConversation.other_user, last_seen_at: nextPeerLastSeen }
                  : state.activeConversation.other_user,
              }
            }
            return patch
          })

          const eventClearedUpto = Number(data.cleared_upto_id) || 0
          if (eventClearedUpto > 0 && sameId(get().activeRoomId, roomId)) {
            const prevPollCleared = Number(get().clearedUptoByRoom?.[String(roomId)] || 0)
            reconcileRoomClearWatermark(get().chatUser?.id, roomId, eventClearedUpto, get, set)
            if (eventClearedUpto > prevPollCleared) {
              get().fetchRoomCalls(roomId).catch(() => {})
              scheduleConversationsRefresh(get, 150)
              get().fetchUnreadCount().catch(() => {})
            }
          }

          const incoming = Array.isArray(data.messages) ? data.messages : []
          if (incoming.length) {
            // Room-switch guard: everything below awaits (identity load +
            // WebCrypto decrypt passes over up to ~50 messages) and then writes
            // BOTH the live messages list and this room's cache. If the user
            // switched rooms while those awaits ran, get().messages is the
            // OTHER room's list — merging here would pollute it and corrupt
            // this room's cache, so abort this cycle instead.
            const currentRoom = () => !controller.signal.aborted && sameId(get().activeRoomId, roomId) &&
              sameId(get().chatUser?.id, myId) && !isRoomLockedForSession(get, roomId)
            if (!currentRoom()) return
            const identity = get().identityKeypair || await ensureLocalIdentity(get, set)
            if (!currentRoom()) return
            let activeConv = (get().activeConversation && sameId(get().activeConversation.id, roomId))
              ? get().activeConversation
              : (get().conversations.find((c) => sameId(c.id, roomId)) || get().activeConversation)
            const myPubKey = get().identityPublicKey
            // Only sync contact_public_key if activeConv is missing it AND key is not my own public key
            if (activeConv && !activeConv.contact_public_key && incoming[0]?.contact_public_key && incoming[0].contact_public_key !== myPubKey) {
              activeConv = { ...activeConv, contact_public_key: incoming[0].contact_public_key }
              set({ activeConversation: activeConv })
            }
            const longPollKeySig = buildRoomDecryptKeySignature({
              roomId,
              myPublicKey: identity?.publicKeyB64 || get().identityPublicKey || '',
              peerPublicKey: activeConv?.contact_public_key || activeConv?.other_user?.public_key || '',
              roomSecret: activeConv?.e2e_secret || activeConv?.room_key || '',
            })
            const liveById = new Map()
            for (const em of get().messages || []) {
              if (em?.id != null) liveById.set(em.id, em)
            }
            const decrypted = await mapChatBatches(incoming, async (m) => {
              const reused = reuseDecryptedMessageIfValid(m, liveById, longPollKeySig)
              if (reused) return reused
              return stampMessageKeySignature(
                await decryptStoredMessage(m, roomId, activeConv, identity), longPollKeySig
              )
            }, currentRoom)
            if (!decrypted || !currentRoom()) return
            const redecryptedExisting = await retryLockedRows(get, roomId, activeConv, identity, longPollKeySig, currentRoom)
            if (!redecryptedExisting || !currentRoom()) return
            // Replace-by-id so edits, deletions and reaction updates apply.
            // A room event can confirm an attachment before the POST returns.
            const byId = new Map()
            const pending = []
            for (const m of redecryptedExisting) {
              if (isOptimisticMessage(m) && getPendingUpload(m.id)) pending.push(m)
              else byId.set(m.id, m)
            }
            if (pending.length) {
              for (const m of unreconciledOptimistic(decrypted, pending, get().removeOptimisticMessage)) byId.set(m.id, m)
            }
            decrypted.forEach((m) => byId.set(m.id, m))
            const merged = pruneMessagesByClearWatermark(
              [...byId.values()].sort(sortChatMessages),
              get().clearedUptoByRoom?.[String(roomId)]
            )
            const myIdForPoll = get().chatUser?.id
            const typingPeerId = get().peerTypingUser?.id
            const clearPeerTyping = decrypted.some((m) => (
              m && !isOwnChatMessage(m, myIdForPoll)
              && (!typingPeerId || sameId(m.user_id, typingPeerId))
            ))
            set({ messages: merged })
            if (clearPeerTyping && typingRevision === typingAtRequest) resetPeerTypingState(get, set)
            const uid = get().chatUser?.id
            if (uid) {
              setCachedMessages(uid, roomId, merged)
              archiveRoomPage(get, set, uid, roomId, decrypted, identity)
            }
            scheduleConversationsRefresh(get, 150)
          }
          // Brief pause before next cycle releases connection pool and worker slots;
          // relax cadence cleanly while Supabase WebSocket is actively delivering events.
          await wait(roomWsSubscribed && !get().peerTyping ? 4000 : 350)
        } catch (err) {
          if (controller.signal.aborted) return
          if (err?.isTimeout) noteChatTimeout()
          await wait(2000)
        }
      }
    }
    run()
  },

  stopRealtime: () => {
    get().stopTyping()
    clearTimeout(get()._typingTimer)
    clearTimeout(get()._selfTypingStopTimer)
    const presenceVisibilityHandler = get()._presenceVisibilityHandler
    if (presenceVisibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', presenceVisibilityHandler)
    }
    const sbChannel = get().supabaseRoomChannel
    if (sbChannel && supabase) {
      try {
        sbChannel.unsubscribe()
        supabase.removeChannel(sbChannel)
      } catch {
        /* ignore */
      }
    }
    const controller = get().realtimeAbort
    if (controller) {
      try {
        controller.abort()
      } catch {
        /* ignore */
      }
    }
    set({
      realtimeAbort: null,
      realtimeRoomId: null,
      peerTyping: false,
      peerTypingUser: null,
      _typingTimer: null,
      _selfTypingStopTimer: null,
      _selfTypingRoomId: null,
      _lastTypingSentAt: 0,
      _peerPresenceKnown: false,
      supabaseRoomChannel: null,
      _presenceVisibilityHandler: null
    })
  },

  stopTyping: (roomId) => {
    const target = get()._selfTypingRoomId
    // A reply from a banner or a late blur can belong to a different room.
    if (!target || (roomId != null && !sameId(target, roomId))) return
    clearTimeout(get()._selfTypingStopTimer)
    set({ _selfTypingStopTimer: null, _selfTypingRoomId: null, _lastTypingSentAt: 0 })

    if (!get().chatToken) return
    syncTypingState(get, target, false)
    const roomChannel = get().supabaseRoomChannel
    if (roomChannel && sameId(get().realtimeRoomId, target)) {
      roomChannel.send({
        type: 'broadcast',
        event: 'typing',
        payload: {
          user_id: get().chatUser?.id,
          room_id: target,
          is_typing: false
        }
      }).catch(() => {})
    }
  },

  sendTyping: (roomId) => {
    const target = roomId || get().activeRoomId
    if (!get().chatToken || !target || !sameId(target, get().activeRoomId) ||
        get().ghostSettings?.hide_typing_indicator || isRoomLockedForSession(get, target) ||
        (get().appLockEnabled && !get().appLockUnlocked) ||
        (typeof document !== 'undefined' && document.hidden)) return
    const started = !sameId(get()._selfTypingRoomId, target)
    if (started && get()._selfTypingRoomId) get().stopTyping()

    // Keep extending the idle stop timer even while the outbound socket
    // heartbeat is throttled so continuous typing stays smooth on the peer's UI.
    clearTimeout(get()._selfTypingStopTimer)
    const autoStopTimer = setTimeout(() => {
      if (get()._selfTypingStopTimer === autoStopTimer) {
        get().stopTyping(target)
      }
    }, 2600)
    set({ _selfTypingStopTimer: autoStopTimer, _selfTypingRoomId: target })

    const now = Date.now()
    if (!started && now - get()._lastTypingSentAt < 1500) return

    // Instant Supabase WebSocket broadcast (<10ms); advance throttle for both
    // WS and REST /typing fallback so keystrokes never flood POST /typing.
    set({ _lastTypingSentAt: now })
    const roomChannel = get().supabaseRoomChannel
    if (roomChannel && sameId(get().realtimeRoomId, target)) {
      const me = get().chatUser
      roomChannel.send({
        type: 'broadcast',
        event: 'typing',
        payload: {
          user_id: me?.id,
          room_id: target,
          user_name: (me?.name || me?.username || '').slice(0, 32),
          is_typing: true
        }
      }).catch(() => {})
    }

    // A peer may rely on HTTP even when our own socket is connected.
    syncTypingState(get, target, true, started)
  },

  // 3d. Safety controls: block/unblock + report
  fetchBlockedUsers: async () => {
    const accountId = get().chatUser?.id
    if (!get().chatToken || !accountId) return []
    const epoch = getChatSessionEpoch()
    const version = ++blockedListVersion
    const current = () => version === blockedListVersion && epoch === getChatSessionEpoch()
      && sameId(get().chatUser?.id, accountId)
    set({ blockedUsersLoading: true, blockedUsersError: false })
    try {
      const res = await apiFetch('/chat/blocks')
      const json = await res.json().catch(() => null)
      if (!current()) return []
      if (res.ok && json?.success && Array.isArray(json.data)) {
        const list = json.data.filter((entry) => entry && !isTeamSystemIdentity(entry))
        set({ blockedUsers: list, blockedUsersLoading: false })
        return list
      }
    } catch {
      if (!current()) return []
    }
    set({ blockedUsersLoading: false, blockedUsersError: true })
    return get().blockedUsers
  },

  blockUser: (userId) => get().setUserBlocked(userId, true),
  unblockUser: (userId) => get().setUserBlocked(userId, false),

  setUserBlocked: async (userId, blocked) => {
    const accountId = get().chatUser?.id
    if (!get().chatToken || !accountId || !userId || userId === 'jdlx-team') return false
    const epoch = getChatSessionEpoch()
    const editKey = `${epoch}:${accountId}:${userId}`
    if (blockEdits.has(editKey)) return false
    const matches = (conv) => sameId(conv?.other_user?.id, userId)
    const { activeConversation, conversations, blockedUsers, friends } = get()
    const friend = friends.find((f) => sameId(f.friend_id ?? f.id, userId))
    const target = (matches(activeConversation) && activeConversation.other_user)
      || conversations.find(matches)?.other_user || friend
    if ((friend && isTeamSystemIdentity(friend)) || (target && isTeamSystemIdentity(target))) return false
    const index = blockedUsers.findIndex((u) => sameId(u?.id, userId))
    const entry = blockedUsers[index] || {
      id: userId,
      name: target?.name || target?.username || 'Blocked user',
      username: target?.username || '',
      profile_image: target?.profile_image || null,
      created_at: new Date().toISOString(),
    }
    // Only touch this contact, even during rollback. Other chats may have
    // received messages or become active while the request was pending.
    const apply = (value, rollback = false) => {
      blockedListVersion++
      set((state) => {
        const list = state.blockedUsers.filter((u) => !sameId(u?.id, userId))
        if (value) list.splice(Math.max(0, index), 0, entry)
        const patch = (conv) => {
          if (!matches(conv)) return conv
          const previous = activeConversation?.id === conv.id
            ? activeConversation : conversations.find((c) => c.id === conv.id)
          return { ...conv, blocked_by_me: rollback ? previous?.blocked_by_me ?? value : value }
        }
        return {
          blockedUsers: list,
          blockedUsersLoading: false,
          activeConversation: patch(state.activeConversation),
          conversations: state.conversations.map(patch),
        }
      })
    }
    blockEdits.add(editKey)
    apply(blocked)
    let ok = false
    try {
      const res = await apiFetch(`/chat/users/${userId}/block`, { method: blocked ? 'POST' : 'DELETE' })
      const json = await res.json().catch(() => null)
      ok = res.ok && json?.success === true
    } catch {
      // Restore this contact below.
    } finally {
      blockEdits.delete(editKey)
    }
    if (epoch !== getChatSessionEpoch() || !sameId(get().chatUser?.id, accountId)) return false
    if (!ok) apply(index >= 0, true)
    else {
      apply(blocked)
      if (blocked) get().fetchBlockedUsers().catch(() => {})
    }
    return ok
  },

  reportUser: async ({ userId, roomId = null, messageId = null, reason = 'other', details = '' }) => {
    const token = get().chatToken
    if (!token || !userId || userId === 'jdlx-team' || roomId === 'jdlx-team') return false
    try {
      const res = await apiFetch('/chat/reports', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          reported_user_id: userId,
          room_id: roomId,
          // Older servers accept "other" and display the safety tag to moderators.
          reason: reason === 'child_safety' ? 'other' : reason,
          details: [
            reason === 'child_safety' && '[CHILD SAFETY]',
            messageId && '[Message #' + messageId + ']',
            details.trim(),
          ].filter(Boolean).join(' ')
        })
      })
      return res.ok && (await res.json())?.success === true
    } catch (e) {
      console.warn('Report user error:', e)
      return false
    }
  },

  // 3e. Message actions: edit, delete (me/everyone), reactions
  editMessage: async (messageId, text) => {
    const token = get().chatToken
    const targetRoomId = get().activeRoomId
    const editor = get().chatUser?.id
    const trimmed = (text || '').trim()
    if (!token || !messageId || isOptimisticMessage({ id: messageId }) || !targetRoomId || !trimmed) return false
    const existingMsg = get().messages.find((m) => sameId(m.id, messageId))
    if (!existingMsg || (existingMsg.room_id != null && !sameId(existingMsg.room_id, targetRoomId))) return false

    try {
      const activeConv = (
        (sameId(get().activeRoomId, targetRoomId) ? get().activeConversation : null) ||
        get().conversations.find((c) => sameId(c.id, targetRoomId)) ||
        null
      )
      const identityNeedsPin = Boolean(get().identityNeedsPassphrase)
      const identity = get().identityKeypair || (identityNeedsPin ? null : await ensureLocalIdentity(get, set))
      if (existingMsg && isEncryptedMediaUrl(existingMsg.media_url) && !existingMsg._encMedia?.keyB64) {
        toast.error('Unlock your encryption key before editing this caption')
        return false
      }
      const plaintextForPayload = existingMsg?._encMedia?.keyB64
        ? buildEncryptedMediaEnvelope({ ...existingMsg._encMedia, caption: trimmed })
        : trimmed
      // Re-encrypt strictly according to room policy (direct chats MUST use v2; no silent v1/plaintext fallback).
      const payload = await encryptMessageForRoom(plaintextForPayload, targetRoomId, activeConv, identity, {
        identityNeedsPassphrase: identityNeedsPin,
      })

      if (!sameId(get().chatUser?.id, editor)) return false
      const res = await apiFetch(`/chat/messages/${messageId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ message: payload })
      })
      const json = await res.json()
      if (!res.ok || !json.success) return false

      if (!sameId(get().chatUser?.id, editor)) return true
      const edited = {
        ...json.data?.[0],
        message: trimmed,
        raw_message: payload,
        ...(existingMsg?._encMedia ? { _encMedia: existingMsg._encMedia } : {}),
      }
      archiveRoomPage(get, set, editor, targetRoomId, [edited], identity)
      if (!sameId(get().activeRoomId, targetRoomId)) {
        invalidateRoomMemorySnapshot(decryptedRoomMemoryCache, editor, targetRoomId)
        return true
      }
      const updatedMessages = get().messages.map((m) => sameId(m.id, messageId)
        ? { ...m, ...edited }
        : m)
      set({ messages: updatedMessages })
      const uid = get().chatUser?.id
      const roomId = get().activeRoomId
      if (uid && roomId) setCachedMessages(uid, roomId, updatedMessages)
      get().fetchConversations()
      return true
    } catch (e) {
      console.warn('Edit message error:', e)
      return false
    }
  },

  deleteMessage: async (messageId, scope = 'me', sourceRoom = get().activeRoomId) => {
    if (!messageId) return false
    const token = get().chatToken

    // Optimistic / failed local messages have negative client IDs and were never
    // saved on the server; remove them cleanly without a failing DELETE request.
    if (isOptimisticMessage({ id: messageId })) {
      get().removeOptimisticMessage(messageId)
      const uid = get().chatUser?.id
      const roomId = get().activeRoomId
      if (uid && roomId) setCachedMessages(uid, roomId, get().messages)
      return true
    }

    if (!token) return false

    const deletingUser = get().chatUser?.id
    // Apply the delete right away so the bubble reacts to the tap instead of
    // waiting a network round-trip. If the server rejects it, put the message
    // back exactly as it was.
    const before = (() => {
      const target = get().messages.find((m) => sameId(m.id, messageId))
      return target ? { ...target } : null
    })()
    const applyMessages = (updated) => {
      set({ messages: updated })
      const uid = get().chatUser?.id
      const roomId = get().activeRoomId
      if (uid && roomId) setCachedMessages(uid, roomId, updated)
    }
    applyMessages(
      scope === 'me'
        ? get().messages.filter((m) => !sameId(m.id, messageId))
        : get().messages.map((m) => sameId(m.id, messageId)
          ? { ...m, message: '', media_url: null, message_type: 'deleted', deleted: 1, view_once: 0 }
          : m)
    )
    const revert = () => {
      if (!before) return
      const uid = get().chatUser?.id
      if (!sameId(uid, deletingUser)) return
      const targetRoom = before.room_id || get().activeRoomId
      const stillActive = sameId(get().activeRoomId, targetRoom)
      if (stillActive) {
        const current = get().messages.some((m) => sameId(m.id, messageId))
          ? get().messages.map((m) => (sameId(m.id, messageId) ? before : m))
          : [...get().messages, before].sort(sortChatMessages)
        set({ messages: current })
        if (uid) setCachedMessages(uid, targetRoom, current)
        return
      }
      // User switched rooms while the request was in flight: revert inside the
      // deleted message's own room cache instead of clobbering the now-active
      // room's live list. Skip when the room has no cache to rebuild from.
      if (uid) {
        const cached = getCachedMessages(uid, targetRoom)
        if (cached.length > 0) {
          const current = cached.some((m) => sameId(m.id, messageId))
            ? cached.map((m) => (sameId(m.id, messageId) ? before : m))
            : [...cached, before].sort(sortChatMessages)
          setCachedMessages(uid, targetRoom, current)
        }
      }
    }

    try {
      const res = await apiFetch(`/chat/messages/${messageId}?scope=${scope}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      })
      if (!res.ok) {
        revert()
        return false
      }

      get().fetchConversations()

      const deletedRoom = before?.room_id || sourceRoom
      if (deletingUser && deletedRoom) {
        archivedConfirmedVersions.delete(`${deletingUser}:${deletedRoom}:${messageId}`)
        void removeHistory(deletingUser, deletedRoom, { id: messageId })
        if (!sameId(deletedRoom, get().activeRoomId)) {
          invalidateRoomMemorySnapshot(decryptedRoomMemoryCache, deletingUser, deletedRoom)
          const cached = getCachedMessages(deletingUser, deletedRoom)
          setCachedMessages(deletingUser, deletedRoom, cached.filter((m) => !sameId(m.id, messageId)))
        }
      }
      // Instant Supabase WebSocket broadcast for deletions. The receiver
      // validates the payload against my id / the conversation peer id, so
      // user_id must ride along or the tombstone is silently dropped.
      if (scope === 'everyone' && sameId(deletedRoom, get().activeRoomId)) {
        const roomChannel = get().supabaseRoomChannel
        if (roomChannel) {
          roomChannel.send({
            type: 'broadcast',
            event: 'message_deleted',
            payload: { message_id: messageId, user_id: get().chatUser?.id }
          }).catch(() => {})
        }
      }

      return true
    } catch (e) {
      revert()
      console.warn('Delete message error:', e)
      return false
    }
  },

  toggleReaction: async (messageId, emoji) => {
    const token = get().chatToken
    const myId = get().chatUser?.id
    if (!token || !messageId || isOptimisticMessage({ id: messageId }) || !emoji) return false

    // 1. OPTIMISTIC UPDATE: calculate and apply reaction locally with 0ms delay!
    const prevMessages = get().messages
    const reactionRoomId = get().activeRoomId
    const targetMsg = prevMessages.find((m) => sameId(m.id, messageId))
    if (!targetMsg) return false

    const existingReactions = Array.isArray(targetMsg.reactions) ? [...targetMsg.reactions] : []
    const existingIdx = existingReactions.findIndex((r) => r.emoji === emoji)
    let optimisticReactions = []

    if (existingIdx >= 0) {
      const current = existingReactions[existingIdx]
      if (current.mine) {
        // Toggle OFF (user unreacts)
        const newCount = (current.count || 1) - 1
        if (newCount > 0) {
          optimisticReactions = existingReactions.map((r, i) =>
            i === existingIdx ? { ...r, count: newCount, mine: false } : r
          )
        } else {
          optimisticReactions = existingReactions.filter((_, i) => i !== existingIdx)
        }
      } else {
        // Toggle ON (mine was false)
        optimisticReactions = existingReactions.map((r, i) =>
          i === existingIdx ? { ...r, count: (r.count || 0) + 1, mine: true } : r
        )
      }
    } else {
      // Add brand new reaction
      optimisticReactions = [...existingReactions, { emoji, count: 1, mine: true }]
    }

    // Apply INSTANTLY to local state (also update session-only chat list reaction preview)
    const reactionRoomKey = reactionRoomId != null ? String(reactionRoomId) : ''
    const prevLastReaction = reactionRoomKey ? (get().lastReactionByRoom?.[reactionRoomKey] || null) : null
    const toggledOn = optimisticReactions.some((r) => r.emoji === emoji && r.mine)
    const reactionLocked = isRoomLockedForSession(get, reactionRoomId)
    let nextLastReactionMap = get().lastReactionByRoom || {}
    if (reactionRoomKey && !reactionLocked) {
      if (toggledOn) {
        nextLastReactionMap = {
          ...nextLastReactionMap,
          [reactionRoomKey]: {
            emoji,
            isMine: true,
            messageId,
            targetLabel: buildReactionTargetLabel(targetMsg),
            at: Date.now(),
          },
        }
      } else if (
        prevLastReaction &&
        prevLastReaction.isMine &&
        prevLastReaction.emoji === emoji &&
        sameId(prevLastReaction.messageId, messageId)
      ) {
        nextLastReactionMap = { ...nextLastReactionMap }
        delete nextLastReactionMap[reactionRoomKey]
      }
    }
    set({
      messages: prevMessages.map((m) =>
        sameId(m.id, messageId) ? { ...m, reactions: optimisticReactions } : m
      ),
      lastReactionByRoom: nextLastReactionMap,
    })

    const revertLastReaction = () => {
      if (!reactionRoomKey) return
      set((state) => {
        const cur = { ...(state.lastReactionByRoom || {}) }
        if (prevLastReaction) cur[reactionRoomKey] = prevLastReaction
        else delete cur[reactionRoomKey]
        return { lastReactionByRoom: cur }
      })
    }

    // Instant Supabase WebSocket broadcast (include user_id so peer updates in real-time)
    const roomChannel = get().supabaseRoomChannel
    if (roomChannel) {
      roomChannel.send({
        type: 'broadcast',
        event: 'reaction',
        payload: { message_id: messageId, reactions: optimisticReactions, user_id: myId }
      }).catch(() => {})
    }

    // 2. Background HTTP sync with backend
    try {
      const res = await apiFetch(`/chat/messages/${messageId}/reaction`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ emoji })
      })
      const json = await res.json()
      if (!sameId(get().chatUser?.id, myId)) return false
      if (!res.ok || !json.success) {
        // Revert only this message's reactions so concurrent messages/edits survive.
        if (sameId(get().activeRoomId, reactionRoomId)) {
          const origReactions = prevMessages.find((m) => sameId(m.id, messageId))?.reactions || []
          set({
            messages: get().messages.map((m) =>
              sameId(m.id, messageId) ? { ...m, reactions: origReactions } : m
            )
          })
          revertLastReaction()
        }
        return false
      }
      if (!sameId(get().activeRoomId, reactionRoomId)) return true
      const serverReactions = json.data?.reactions || optimisticReactions
      set({
        messages: get().messages.map((m) =>
          sameId(m.id, messageId) ? { ...m, reactions: serverReactions } : m
        )
      })
      return true
    } catch (e) {
      // Revert only this message's reactions (same room guard as above)
      if (sameId(get().chatUser?.id, myId) && sameId(get().activeRoomId, reactionRoomId)) {
        const origReactions = prevMessages.find((m) => sameId(m.id, messageId))?.reactions || []
        set({
          messages: get().messages.map((m) =>
            sameId(m.id, messageId) ? { ...m, reactions: origReactions } : m
          )
        })
        revertLastReaction()
      }
      console.warn('Reaction error:', e)
      return false
    }
  },

  addOptimisticMediaMessage: (optimisticMsg) => {
    const state = get()
    if (!isOptimisticMessage(optimisticMsg) || !optimisticMsg.room_id ||
        !isOwnChatMessage(optimisticMsg, state.chatUser?.id) || getPendingUpload(optimisticMsg.id)) return
    const visible = sameId(state.activeRoomId, optimisticMsg.room_id) && !isRoomLockedForSession(get, optimisticMsg.room_id)
    const message = {
      _clientId: `c_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      _sentAt: Date.now(),
      _baseMaxId: visible ? maxConfirmedMessageId(state.messages) : 0,
      ...optimisticMsg,
    }
    registerUpload(message)
    const roomKey = message.room_id != null ? String(message.room_id) : ''
    const trackPending = Boolean(roomKey && !isRoomLockedForSession(get, message.room_id))
    const entry = trackPending ? {
      id: message.id,
      kind: message._failed ? 'failed' : 'sending',
      messageType: message.message_type || 'text',
      text: message.message || '',
      isUploading: Boolean(message._uploading),
      at: Date.now(),
    } : null
    if (visible) {
      set((state) => ({
        messages: [...state.messages, message],
        ...(entry ? {
          pendingSendByRoom: {
            ...(state.pendingSendByRoom || {}),
            [roomKey]: { ...(state.pendingSendByRoom?.[roomKey] || {}), [String(message.id)]: entry },
          },
        } : {}),
      }))
    } else if (entry) {
      set((state) => ({
        pendingSendByRoom: {
          ...(state.pendingSendByRoom || {}),
          [roomKey]: { ...(state.pendingSendByRoom?.[roomKey] || {}), [String(message.id)]: entry },
        },
      }))
    }
  },

  updateMessageUploadState: (tempId, updates) => {
    const job = getPendingUpload(tempId)
    let roomIdForStatus = job?.message?.room_id ?? null
    if (job) {
      if (!sameId(job.message.user_id, get().chatUser?.id)) return
      job.message = { ...job.message, ...updates }
    }
    set((state) => {
      const targetMsg = job?.message || state.messages.find((m) => sameId(m.id, tempId))
      if (roomIdForStatus == null) roomIdForStatus = targetMsg?.room_id ?? null
      const nextMessages = (job && (!sameId(state.activeRoomId, job.message.room_id) || isRoomLockedForSession(get, job.message.room_id)))
        ? state.messages
        : state.messages.map((m) => sameId(m.id, tempId) ? { ...m, ...updates } : m)
      let nextPending = state.pendingSendByRoom || {}
      if (roomIdForStatus != null && !isRoomLockedForSession(get, roomIdForStatus)) {
        const roomKey = String(roomIdForStatus)
        const roomBucket = { ...(nextPending[roomKey] || {}) }
        const merged = { ...(roomBucket[String(tempId)] || {}), ...(targetMsg || {}), ...updates }
        if (merged._failed || merged._pending || merged._uploading) {
          roomBucket[String(tempId)] = {
            id: tempId,
            kind: merged._failed ? 'failed' : 'sending',
            messageType: merged.message_type || merged.messageType || 'text',
            text: merged.message || merged.text || '',
            isUploading: Boolean(merged._uploading || merged.isUploading),
            at: Date.now(),
          }
        } else {
          delete roomBucket[String(tempId)]
        }
        nextPending = { ...nextPending }
        if (Object.keys(roomBucket).length) nextPending[roomKey] = roomBucket
        else delete nextPending[roomKey]
      }
      return { messages: nextMessages, pendingSendByRoom: nextPending }
    })
  },

  removeOptimisticMessage: (tempId) => {
    const job = getPendingUpload(tempId)
    const knownRoomId = job?.message?.room_id ?? null
    releaseUpload(tempId)
    set((state) => {
      const foundRoomId = knownRoomId ?? state.messages.find((m) => sameId(m.id, tempId))?.room_id ?? null
      let nextPending = state.pendingSendByRoom || {}
      if (foundRoomId != null && nextPending[String(foundRoomId)]) {
        const roomKey = String(foundRoomId)
        const roomBucket = { ...nextPending[roomKey] }
        delete roomBucket[String(tempId)]
        nextPending = { ...nextPending }
        if (Object.keys(roomBucket).length) nextPending[roomKey] = roomBucket
        else delete nextPending[roomKey]
      }
      return {
        messages: state.messages.filter((m) => !sameId(m.id, tempId)),
        pendingSendByRoom: nextPending,
      }
    })
  },

  // 4. Send Message in Current or Specific Room
  sendRoomMessage: async (
    roomId, text, mediaUrl = null, messageType = 'text', replyToId = null,
    existingTempId = null, existingClientMessageId = null, allowTransientRetry = !existingTempId,
    // The user can switch rooms before encryption or a retry finishes.
    fromReconnect = sameId(get().reconnectOpenedRoomId, roomId || get().activeRoomId),
    senderId = get().chatUser?.id,
    sendOptions = {}
  ) => {
    const token = get().chatToken
    const targetRoomId = roomId || get().activeRoomId
    let upload = existingTempId && getPendingUpload(existingTempId)
    if (upload && (!sameId(upload.message.room_id, targetRoomId) || !sameId(upload.message.user_id, senderId))) {
      return { success: false, error: 'Attachment belongs to a different conversation.' }
    }
    const uploadRemoved = () => upload && getPendingUpload(upload.message.id) !== upload
    const mediaPatch = sendOptions?.encryptedMediaEnvelope
      ? { _encryptedMediaEnvelope: sendOptions.encryptedMediaEnvelope }
      : {}
    const markFailed = (id, reason) => {
      if (id) get().updateMessageUploadState(id, {
        ...mediaPatch, _waitingForKeys: false, _pending: false, _uploading: false, _failed: true, _failReason: reason,
      })
    }
    if (!token || !targetRoomId) {
      markFailed(existingTempId, 'No active session')
      return { success: false, error: 'No active chat room' }
    }

    const stillSender = () => sameId(get().chatUser?.id, senderId)
    const accountChanged = { success: false, error: 'Account changed. Check your account before sending again.' }
    if (!stillSender()) return accountChanged
    const preCheckConv = (
      (sameId(get().activeRoomId, targetRoomId) ? get().activeConversation : null) ||
      get().conversations.find((c) => sameId(c.id, targetRoomId)) ||
      null
    )
    const preCheckNeedsPin = Boolean(get().identityNeedsPassphrase)
    const preCheckIdentity = get().identityKeypair || (preCheckNeedsPin ? null : await ensureLocalIdentity(get, set))
    if (!stillSender()) return accountChanged
    if (preCheckIdentity) get().initE2EE().catch(() => {})
    const preCheckPolicy = resolveRoomEncryptionState(preCheckConv, preCheckIdentity, {
      identityNeedsPassphrase: preCheckNeedsPin,
    })
    if (!preCheckPolicy.canSend) {
      markFailed(existingTempId, preCheckPolicy.warning)
      return { success: false, error: preCheckPolicy.warning, code: preCheckPolicy.reason }
    }

    // One send per room+content at a time. A double-fired submit (Enter plus
    // form submit, or a double tap) used to create a second bubble with its own
    // idempotency key, and the backend could only store it as a second message.
    const sendKey = JSON.stringify([
      String(senderId), String(targetRoomId), messageType, mediaUrl || '', text || '',
      String(replyToId ?? ''), Boolean(sendOptions?.viewOnce),
    ])
    let ownsSendKey = false
    let ownsTempId = false
    if (existingTempId) {
      if (inFlightTempSendIds.has(existingTempId)) return { success: true, deduped: true }
      inFlightTempSendIds.add(existingTempId)
      ownsTempId = true
    } else {
      const now = Date.now()
      for (const [key, at] of inFlightSendKeys) {
        if (now - at > 90000) inFlightSendKeys.delete(key)
      }
      if (inFlightSendKeys.has(sendKey)) return { success: true, deduped: true }
      inFlightSendKeys.set(sendKey, now)
      ownsSendKey = true

      // A failed bubble whose text the user submits again is a retry, not a new
      // message: reuse its idempotency key so the backend can dedupe a send that
      // actually committed before the timeout.
      const failedDuplicate = get().messages.find((m) => (
        isOptimisticMessage(m) && m._failed
        && sameId(m.room_id, targetRoomId)
        && isOwnChatMessage(m, senderId)
        && sameSendContext(m, { message_type: messageType, reply_to_id: replyToId })
        && (sendOptions?.viewOnce == null || Boolean(m.view_once) === Boolean(sendOptions.viewOnce))
        && (m.media_url || '') === (mediaUrl || '')
        && (m.message || '') === (text || '')
      ))
      if (failedDuplicate) {
        inFlightSendKeys.delete(sendKey)
        ownsSendKey = false
        const effectiveOptions = {
          ...sendOptions,
          viewOnce: sendOptions?.viewOnce ?? Boolean(failedDuplicate.view_once),
        }
        return get().sendRoomMessage(
          roomId, text, mediaUrl, messageType, replyToId,
          failedDuplicate.id, failedDuplicate._clientId, false, fromReconnect, senderId, effectiveOptions
        )
      }
    }

    // Show the bubble immediately. The network + encryption still finish in
    // the background; on failure the optimistic bubble stays with a retry indicator.
    const tempId = existingTempId || nextLocalMessageId()
    // Stable idempotency key: retries (including after a 35s timeout) reuse the
    // same key, so the backend returns the already-saved message instead of
    // creating duplicate bubbles.
    const existingBubble = existingTempId
      ? upload?.message || get().messages.find((m) => sameId(m.id, existingTempId))
      : null
    const viewOnce = sendOptions?.viewOnce ?? Boolean(existingBubble?.view_once)
    // The retry path passes the id it already used. Without that, a retry whose
    // bubble had been reconciled away generated a fresh key, so a send that had
    // actually committed was stored a second time (two rows 18s apart in
    // production) and the user saw the same text twice.
    const clientMessageId = existingClientMessageId
      || existingBubble?._clientId
      || `c_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
    if (!existingTempId) {
      get().stopTyping(targetRoomId)
      // Keep pending text and replies in the same session-only room registry
      // as attachments, so leaving the room cannot lose a retry.
      get().addOptimisticMediaMessage({
        id: tempId,
        _clientId: clientMessageId,
        room_id: targetRoomId,
        user_id: senderId,
        sender_type: 'user',
        sender_name: get().chatUser?.name || 'You',
        username: get().chatUser?.username,
        message: text,
        media_url: mediaUrl,
        message_type: messageType,
        reply_to_id: replyToId || null,
        view_once: sendOptions?.viewOnce ? 1 : 0,
        view_once_consumed_at: null,
        created_at: new Date().toISOString(),
        is_read: 0,
        _pending: true,
        _failed: false,
        ...mediaPatch,
      })
      upload = getPendingUpload(tempId)
    } else {
      get().updateMessageUploadState(tempId, {
        _pending: true,
        _uploading: false,
        _uploadFailed: false,
        _uploadProgress: 100,
        _failed: false,
        _failReason: null,
        media_url: mediaUrl ?? existingBubble?.media_url,
        ...mediaPatch,
      })
    }

    const sendTimeoutMs = chatTimeoutMs('send')
    const controller = new AbortController()
    let timeoutId

    try {
      const activeConv = (
        (sameId(get().activeRoomId, targetRoomId) ? get().activeConversation : null) ||
        get().conversations.find((c) => sameId(c.id, targetRoomId)) ||
        preCheckConv
      )
      const identityNeedsPin = Boolean(get().identityNeedsPassphrase)
      const identity = get().identityKeypair || preCheckIdentity || (identityNeedsPin ? null : await ensureLocalIdentity(get, set))
      if (identity) get().initE2EE().catch(() => {})
      const peerKey = activeConv?.contact_public_key || activeConv?.other_user?.public_key || null

      // Mark sending while the network request is in flight so the UI reflects reality.
      set({ sending: true })

      // Strict E2EE policy: direct rooms MUST use ECDH v2; v1 only allowed on explicit group/legacy rooms.
      const textToEncrypt = sendOptions?.encryptedMediaEnvelope
        || existingBubble?._encryptedMediaEnvelope
        || text
      let payloadMessage = textToEncrypt
      if (textToEncrypt && typeof textToEncrypt === 'string') {
        payloadMessage = await encryptMessageForRoom(textToEncrypt, targetRoomId, activeConv, identity, {
          identityNeedsPassphrase: identityNeedsPin,
        })
      }

      if (!stillSender()) return accountChanged
      if (upload?.confirmed) return { success: true }
      if (uploadRemoved()) return { success: false, cancelled: true }
      // Encryption on a slower CPU must not consume the network deadline.
      timeoutId = setTimeout(() => controller.abort(), sendTimeoutMs)
      const res = await apiFetch(`/chat/rooms/${targetRoomId}/messages`, {
        method: 'POST',
        priority: 'high',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          expected_sender_id: senderId,
          message: payloadMessage,
          media_url: mediaUrl,
          message_type: messageType,
          reply_to_id: replyToId || null,
          client_message_id: clientMessageId,
          view_once: viewOnce ? 1 : 0
        })
      })
      // A non-JSON error body (Railway 502 HTML, proxy page) must not mask the
      // HTTP status: keep the status in the thrown error so the failed bubble
      // can show what actually happened.
      const json = await res.json().catch(() => null)
      clearTimeout(timeoutId)
      // A dropped connection can leave a 200 header with a truncated body.
      // Retry with the same idempotency key just like a lost response.
      if (res.ok && !json) throw new Error('Incomplete message response')
      if (res.ok && json?.success) {
        const rawMsgs = json.data || []
        const decryptedMsgs = await Promise.all(
          rawMsgs.map((m) => decryptStoredMessage(
            m, targetRoomId, activeConv, identity
          ))
        )
        if (!sameId(get().chatUser?.id, senderId)) return { success: true }
        confirmReconnectSend(get, set, targetRoomId, fromReconnect)
        archiveRoomPage(get, set, senderId, targetRoomId, decryptedMsgs, identity)
        // The API now returns only the newly created message: replace the
        // optimistic bubble with the server copy.
        // Room-switch guard: while the request was in flight the user may have
        // switched conversations, so the live messages array can belong to a
        // DIFFERENT room. Never merge this room's message into that list, and
        // never write the other room's list into this room's cache — build the
        // target room's list from its own live view (still active) or its own
        // cache, and only publish to the live view while still on screen.
        const uid = get().chatUser?.id
        releaseUpload(tempId)
        const stillActive = sameId(get().activeRoomId, targetRoomId) && !isRoomLockedForSession(get, targetRoomId)
        const current = (stillActive
          ? get().messages
          : (uid ? getCachedMessages(uid, targetRoomId) : [])
        ).filter((m) => !sameId(m.id, tempId))
        const seen = new Set(current.map((m) => m.id))
        const sent = decryptedMsgs.filter((m) => !seen.has(m.id)).map((m) => ({ ...m, _awaitingSync: true }))
        // The server may have committed the send before a subsequent clear,
        // even when the clear response arrives first on this device.
        const merged = pruneMessagesByClearWatermark(
          [...current, ...sent], get().clearedUptoByRoom?.[String(targetRoomId)]
        )
        merged.sort(sortChatMessages)
        set((state) => {
          const roomKey = String(targetRoomId)
          const nextPending = { ...(state.pendingSendByRoom || {}) }
          if (nextPending[roomKey]) {
            const roomBucket = { ...nextPending[roomKey] }
            delete roomBucket[String(tempId)]
            if (Object.keys(roomBucket).length) nextPending[roomKey] = roomBucket
            else delete nextPending[roomKey]
          }
          const nextReactions = { ...(state.lastReactionByRoom || {}) }
          delete nextReactions[roomKey]
          return {
            sending: false,
            messages: stillActive ? merged : state.messages,
            pendingSendByRoom: nextPending,
            lastReactionByRoom: nextReactions,
          }
        })
        if (uid) {
          setCachedMessages(uid, targetRoomId, merged)
        }
        // Sent-message cue: the bubble is already on screen, this just confirms
        // the server accepted it.
        playSound('send')
        clearTimeout(postSendRefreshTimer)
        postSendRefreshTimer = setTimeout(() => {
          postSendRefreshTimer = null
          get().fetchConversations().catch(() => {})
          get().fetchUnreadCount().catch(() => {})
        }, 1000)

        // 1. Instant WebSocket broadcast to active room (<30ms delivery)
        const rawCreated = rawMsgs[0]
        const roomChannel = get().supabaseRoomChannel
        // Only fan out on the live room channel while this room is still the
        // one on screen — the channel object tracks the ACTIVE room, so after
        // a switch it would broadcast this message into the wrong room.
        if (roomChannel && rawCreated && stillActive) {
          const broadcastMsg = {
            ...rawCreated,
            sender_public_key: identity?.publicKeyB64 || get().identityPublicKey,
            recipient_public_key: peerKey || activeConv?.contact_public_key || null
          }
          roomChannel.send({
            type: 'broadcast',
            event: 'new_message',
            payload: broadcastMsg
          }).catch((e) => console.warn('[SUPABASE] Broadcast message error:', e))
        }

        // 2. Instant notification ping to recipient's personal user channel (direct rooms only; groups fan out server-side)
        const currentMyId = get().chatUser?.id
        const otherUserId = getConversationPeerId(activeConv, currentMyId)
        if (otherUserId) {
          sendSupabaseUserAlert(otherUserId, 'incoming_chat', {
            room_id: targetRoomId,
            sender_id: currentMyId,
            message_id: rawCreated?.id
          })
        }

        return { success: true }
      } else {
        // Some proxies/servers return objects in `message`/`error`; passing one
        // to Error() rendered the useless "[object Object]". Only string text is
        // shown, with the server's diagnostic detail kept for the console.
        const serverMessage = [json?.message, json?.error].find(
          (value) => typeof value === 'string' && value.trim()
        )
        const sendError = new Error(
          serverMessage || `Send failed (HTTP ${res.status})`
        )
        sendError.httpStatus = res.status
        sendError.serverDetail = typeof json?.detail === 'string' ? json.detail : null
        throw sendError
      }
    } catch (err) {
      clearTimeout(timeoutId)
      if (!stillSender()) return accountChanged
      const isTimeout = controller.signal.aborted || err?.name === 'AbortError' || err?.isTimeout
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false
      if (isTimeout) noteChatTimeout()
      const failReason = isTimeout
        ? `Timed out after ${Math.round(sendTimeoutMs / 1000)}s`
        : (err?.httpStatus ? `HTTP ${err.httpStatus}: ${err.message}` : (err?.message || 'Network error'))
      const userError = describeSendFailure(err, { isTimeout, isOffline })
      console.warn('[chat] message send failed', {
        roomId: targetRoomId,
        reason: failReason,
        detail: err?.serverDetail || undefined
      })

      // Check if message was ALREADY confirmed via realtime broadcast or inbox sync while HTTP was in flight!
      const currentMsgs = sameId(get().activeRoomId, targetRoomId) ? get().messages : []
      const pendingBubble = currentMsgs.find((m) => sameId(m.id, tempId)) || upload?.message
      const alreadyConfirmed = upload?.confirmed || hasFreshConfirmation(
        currentMsgs, pendingBubble, text, mediaUrl, get().chatUser?.id
      )
      if (alreadyConfirmed) {
        confirmReconnectSend(get, set, targetRoomId, fromReconnect)
        get().removeOptimisticMessage(tempId)
        return { success: true }
      }
      if (uploadRemoved()) return { success: false, cancelled: true }

      // One automatic retry for a timeout, transport failure, or transient gateway/server
      // error, reusing the same idempotency key so a committed message is never duplicated.
      const isTransientRetryable = !err?.nonRetryable && (!err?.httpStatus || [408, 429, 500, 502, 503, 504].includes(err.httpStatus))
      if (allowTransientRetry && isTransientRetryable) {
        console.warn('[chat] retrying message send once after transient failure', failReason)
        if (err?.httpStatus) await wait(300)
        await waitForChatReconnect()
        if (!stillSender()) return accountChanged
        if (upload?.confirmed) return { success: true }
        if (uploadRemoved()) return { success: false, cancelled: true }
        if (ownsTempId) {
          inFlightTempSendIds.delete(existingTempId)
          ownsTempId = false
        }
        const effectiveOptions = {
          ...sendOptions,
          viewOnce: sendOptions?.viewOnce ?? Boolean(existingBubble?.view_once),
        }
        return await get().sendRoomMessage(
          targetRoomId, text, mediaUrl, messageType, replyToId, tempId, clientMessageId, false, fromReconnect, senderId, effectiveOptions
        )
      }

      markFailed(tempId, userError.bubble)
      // Audible failure cue: the bubble shows a retry icon, but a send that
      // fails while the user looks elsewhere needs a sound too.
      playSound('error')
      return { success: false, tempId, error: userError.toast }
    } finally {
      clearTimeout(timeoutId)
      if (ownsSendKey) inFlightSendKeys.delete(sendKey)
      if (ownsTempId) inFlightTempSendIds.delete(existingTempId)
      if (stillSender()) set({ sending: false })
    }
  },

  // 5. Open Direct 1-to-1 Chat with any User
  openDirectChat: async (targetUserId, { isCurrent = () => true } = {}) => {
    const token = get().chatToken
    const accountId = get().chatUser?.id
    if (!token || !targetUserId || targetUserId === 'jdlx-team') return { success: false }

    // Instant local shortcut: if direct conversation already exists in memory, switch to it immediately!
    const existing = get().conversations.find((c) => !isGroupConversation(c) &&
      sameId(getConversationPeerId(c, accountId) ?? c.other_user_id ?? c.contact_id ?? c.user_two_id, targetUserId)
    )
    if (existing) {
      get().selectConversation(existing)
      return { success: true, conversation: existing }
    }

    if (sameId(get()._openingDirectChatId, targetUserId)) return { success: false, inFlight: true }
    set({ _openingDirectChatId: targetUserId })

    try {
      const res = await apiFetch(`/chat/direct-chat/${targetUserId}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      })
      const json = await res.json()
      if (!sameId(get().chatUser?.id, accountId) || !isCurrent()) return { success: false, cancelled: true }
      if (res.ok && json.success && json.data?.conversation) {
        const conv = json.data.conversation
        set((state) => {
          const exists = state.conversations.some((c) => sameId(c.id, conv.id))
          const newConvs = exists
            ? state.conversations.map((c) => (sameId(c.id, conv.id) ? conv : c))
            : [conv, ...state.conversations]
          return { conversations: newConvs }
        })
        await get().selectConversation(conv)
        if (!sameId(get().chatUser?.id, accountId)) return { success: false }
        get().fetchConversations()
        return { success: true, conversation: conv }
      }
      return { success: false, error: json.message || 'Could not open chat' }
    } catch (err) {
      return { success: false, error: err.message }
    } finally {
      if (sameId(get().chatUser?.id, accountId) && sameId(get()._openingDirectChatId, targetUserId)) {
        set({ _openingDirectChatId: null })
      }
    }
  },

  // 6. Friends & Connection Management
  fetchFriendsAndRequests: async ({ syncPrivacy = false } = {}) => {
    const token = get().chatToken
    if (!token) return
    const accountId = get().chatUser?.id
    const epoch = getChatSessionEpoch()
    const version = ++friendsListVersion
    const current = () => version === friendsListVersion && epoch === getChatSessionEpoch()
      && sameId(get().chatUser?.id, accountId) && !!get().chatToken
    if (get().friendsLoadState !== 'ready') set({ friendsLoadState: 'loading' })
    let privacySnapshotMatches = false

    try {
      const res = await apiFetch('/chat/friends', {
        headers: { Authorization: `Bearer ${token}` }
      })
      const json = await res.json()
      if (current() && res.ok && json.success && [json.data?.friends, json.data?.incoming_requests, json.data?.outgoing_requests].every(Array.isArray)) {
        const visible = (entry) => !isTeamSystemIdentity(entry)
        const friendsList = json.data.friends.filter(visible)
        const incomingRequests = json.data.incoming_requests.filter(visible)
        const ownSettings = json.data.my_ghost_settings
        privacySnapshotMatches = ownSettings && Object.keys(get().ghostSettings).every(
          (field) => ownSettings[field] === get().ghostSettings[field]
        )
        set({
          friends: friendsList,
          incomingRequests,
          outgoingRequests: json.data.outgoing_requests.filter(visible),
          pendingRequestsCount: incomingRequests.length,
          friendsLoadState: 'ready',
        })
        const uid = get().chatUser?.id
        if (uid) {
          setCachedFriends(uid, friendsList)
        }
      } else if (current()) {
        set({ friendsLoadState: 'error' })
      }
    } catch {
      if (current()) set({ friendsLoadState: 'error' })
    }
    // Keep cross-device privacy enforcement on the inbox cadence. Older
    // servers omit the snapshot and continue using the dedicated endpoint.
    if (syncPrivacy && !privacySnapshotMatches && sameId(get().chatUser?.id, accountId) && !get().ghostLoading) {
      await get().fetchGhostSettings()
    }
  },

  // Realtime friends/requests. Holds one long-poll open and updates the lists
  // the moment the server-side revision changes, instead of waiting for the
  // 30-second fallback refresh in ChatConversation.
  startSocialRealtime: () => {
    const token = get().chatToken
    if (!token) return
    if (get().socialRealtimeAbort) return

    const controller = new AbortController()
    let userWsSubscribed = false
    set({ socialRealtimeAbort: controller })

    // Supabase Realtime User Channel for instant background alerts (<50ms)
    const myId = get().chatUser?.id
    if (supabase && myId && !get().supabaseUserChannel) {
      const setupUserChannel = async () => {
        // Join only after the Realtime JWT is installed; private channels
        // cannot be upgraded after they have been created as public.
        const privateReady = SUPABASE_PRIVATE_CHANNELS
          ? await ensureSupabaseRealtimeAuth(get, `chat_user_${myId}`)
          : false
        if (controller.signal.aborted || get().supabaseUserChannel) return
        const channelPolicy = resolveRealtimeChannelConfig({
          privateChannelsEnabled: SUPABASE_PRIVATE_CHANNELS,
          privateReady,
        })
        if (!channelPolicy.shouldSubscribe) return
        try {
        const channelName = `chat_user_${myId}`
        const existing = (typeof supabase.getChannels === 'function' ? supabase.getChannels() : [])
          .find((c) => c.topic === `realtime:${channelName}`)
        if (existing) {
          try {
            existing.unsubscribe()
            supabase.removeChannel(existing)
          } catch { /* ignore */ }
        }

        const userChannel = supabase.channel(
          channelName,
          channelPolicy.isPrivate ? { config: { private: true } } : undefined
        )
        userChannel
          .on('broadcast', { event: 'music_changed' }, () => {
            if (channelPolicy.isPrivate && sameId(get().chatUser?.id, myId)) {
              window.dispatchEvent(new Event('jdlx:music-changed'))
            }
          })
          .on('broadcast', { event: 'incoming_call' }, (ev) => {
            // Backend hint only: the watcher re-reads /calls/incoming, so the
            // payload can never inject a fake call.
            wakeCallWatcher()
            const targetRoomId = ev?.payload?.room_id
            if (targetRoomId && sameId(get().activeRoomId, targetRoomId)) {
              get().fetchRoomCalls(targetRoomId).catch(() => {})
            }
          })
          .on('broadcast', { event: 'call_ended' }, (ev) => {
            wakeCallWatcher()
            const rejoin = get().callRejoinOffer
            if (rejoin && ev?.payload?.call_id && sameId(rejoin.callId, ev.payload.call_id)) {
              set({ callRejoinOffer: null })
            }
            const targetRoomId = ev?.payload?.room_id || get().activeRoomId
            if (targetRoomId && sameId(get().activeRoomId, targetRoomId)) {
              get().fetchRoomCalls(targetRoomId).catch(() => {})
            }
          })
          .on('broadcast', { event: 'screenshot_protection_changed' }, (ev) => {
            const payload = ev?.payload || {}
            if (!payload.room_id) return
            const prevConv = (get().conversations || []).find((c) => sameId(c.id, payload.room_id))
            const nextChat = payload.chat_enabled !== undefined
              ? Boolean(payload.chat_enabled)
              : (payload.enabled !== undefined ? Boolean(payload.enabled) : Boolean(prevConv?.screenshot_protection))
            const nextProfile = payload.profile_enabled !== undefined
              ? Boolean(payload.profile_enabled)
              : Boolean(prevConv?.profile_screenshot_protection)
            set((s) => ({
              conversations: (s.conversations || []).map((c) => (
                sameId(c.id, payload.room_id) ? { ...c, screenshot_protection: nextChat, profile_screenshot_protection: nextProfile } : c
              )),
              activeConversation: sameId(s.activeConversation?.id, payload.room_id)
                ? { ...s.activeConversation, screenshot_protection: nextChat, profile_screenshot_protection: nextProfile }
                : s.activeConversation,
            }))
            if (sameId(get().activeRoomId, payload.room_id) && prevConv) {
              if (Boolean(prevConv.screenshot_protection) !== nextChat) {
                toast(
                  nextChat ? 'Screenshot protection is ON in this chat' : 'Screenshot protection is OFF in this chat',
                  { icon: '🛡️' }
                )
              }
              if (Boolean(prevConv.profile_screenshot_protection) !== nextProfile) {
                toast(
                  nextProfile ? 'Profile screenshot protection is ON' : 'Profile screenshot protection is OFF',
                  { icon: '🛡️' }
                )
              }
            }
          })
          .on('broadcast', { event: 'screenshot_taken' }, (ev) => {
            const payload = ev?.payload || {}
            const who = payload.by_name || 'The other person'
            toast(
              payload.kind === 'profile'
                ? `${who} tried to take a screenshot of your profile`
                : `${who} tried to take a screenshot in your protected chat`,
              { icon: '🛡️' }
            )
          })
          .on('broadcast', { event: 'call_answered' }, (ev) => {
            const payload = ev?.payload || {}
            if (payload.room_id && sameId(get().activeRoomId, payload.room_id)) {
              get().fetchRoomCalls(payload.room_id).catch(() => {})
            }
            const call = get().activeCall
            const myId = get().chatUser?.id
            // Only the caller applies the peer's answer; the callee already set
            // that SDP as its own local description.
            if (!call || !myId || String(call.callerId) !== String(myId)) return
            if (payload.room_id && String(payload.room_id) !== String(call.roomId)) return
            if (payload.call_id && !sameId(call.callId, payload.call_id)) return
            set((s) => ({
              activeCall: s.activeCall ? { ...s.activeCall, state: 'active' } : s.activeCall
            }))
            get().startCallTimer()
            get().applyCallAnswer(payload.answer_sdp)
          })
          .on('broadcast', { event: 'call_offer' }, (ev) => {
            // Caller ICE-restart offer: only the callee acts on it (re-answer),
            // and only for the call it is actually in. The /call/state poll
            // remains the fallback when this broadcast is missed.
            const payload = ev?.payload || {}
            if (!payload.restart || !payload.offer_sdp) return
            const call = get().activeCall
            if (!call) return
            if (payload.room_id && String(payload.room_id) !== String(call.roomId)) return
            if (payload.call_id && !sameId(call.callId, payload.call_id)) return
            get().applyCallRestartOffer(payload.offer_sdp)
          })
          .on('broadcast', { event: 'call_rejoin' }, (ev) => {
            // The other participant reopened the app mid-call and needs a
            // fresh negotiation. Only the original caller can re-offer; a
            // rejoining callee waits for that restart offer to answer it.
            const payload = ev?.payload || {}
            const call = get().activeCall
            const myId = get().chatUser?.id
            if (!call || !myId || call.state !== 'active') return
            if (payload.room_id && String(payload.room_id) !== String(call.roomId)) return
            if (payload.call_id && !sameId(call.callId, payload.call_id)) return
            if (String(call.callerId) !== String(myId)) return
            if (payload.from_user_id && sameId(payload.from_user_id, myId)) return
            callRestartAttempts = 0
            callRestartInFlight = false
            get().attemptCallIceRestart('rejoin', true)
          })
          .on('broadcast', { event: 'call_ice' }, (ev) => {
            const payload = ev?.payload || {}
            const call = get().activeCall
            if (!call || !payload.candidates) return
            if (payload.room_id && String(payload.room_id) !== String(call.roomId)) return
            // A candidate that belongs to an older call in the same room must
            // not be added to the new peer connection.
            if (payload.call_id && !sameId(call.callId, payload.call_id)) return
            get().applyCallIceCandidates(payload.candidates)
          })
          .on('broadcast', { event: 'group_call_signal' }, (ev) => {
            const payload = ev?.payload || {}
            import('./useGroupCallStore')
              .then((m) => {
                const gs = m.useGroupCallStore.getState()
                if (gs.session && (!payload.group_call_id || sameId(gs.session.groupCallId, payload.group_call_id))) {
                  gs.wakePolling?.()
                }
              })
              .catch(() => {})
          })
          .on('broadcast', { event: 'incoming_chat' }, (ev) => {
            scheduleConversationsRefresh(get, 150)
            get().fetchUnreadCount()
            const senderId = ev.payload?.sender_id
            const msgId = Number(ev.payload?.message_id) || 0
            const roomId = ev.payload?.room_id
            if (senderId && msgId > 0) {
              sendSupabaseUserAlert(senderId, 'delivery_receipt', {
                room_id: roomId,
                user_id: myId,
                last_delivered_id: msgId
              })
              const liveToken = get().chatToken
              if (roomId && liveToken) {
                apiFetch(`/chat/rooms/${roomId}/delivered`, {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${liveToken}`
                  },
                  body: JSON.stringify({ max_id: msgId })
                }).catch(() => {})
              }
            }
            // A cached selection can still be mounted behind Vibe or the inbox.
            const isVisible = typeof document !== 'undefined' && document.visibilityState === 'visible'
            const visibleRoomId = isVisible ? getLiveNotificationTarget().activeChatRoomId : get().activeRoomId
            if (roomId && sameId(visibleRoomId, roomId)) {
              get().fetchRoomMessages(roomId)
            } else if (roomId && !isRoomSoundMuted(roomId, myId)) {
              // Message for a room that is not on screen: the open-room chime
              // cannot fire, so cue it here — softer when the app is backgrounded.
              playSound(isVisible ? 'receive' : 'notification')
              if (!isCapacitorNative() && isVisible && typeof window !== 'undefined') {
                get().fetchConversations().then(() => {
                  if (!sameId(get().chatUser?.id, myId) || sameId(getLiveNotificationTarget().activeChatRoomId, roomId)) return
                  const conv = get().conversations.find((c) => sameId(c.id, roomId))
                  if (!conv) return
                  const senderName = conv.is_group
                    ? (conv.last_message_sender_name || conv.contact_name || 'Someone')
                    : (conv.contact_name || 'Friend')
                  window.dispatchEvent(new CustomEvent('jdlx:foreground-push', {
                    cancelable: true,
                    detail: {
                      type: 'chat_message',
                      room_id: String(roomId),
                      message_id: msgId > 0 ? String(msgId) : null,
                      sender_id: senderId != null ? String(senderId) : null,
                      sender_name: senderName,
                      room_title: conv.is_group ? (conv.contact_name || 'Group') : '',
                      is_group: Boolean(conv.is_group),
                      title: conv.is_group ? (conv.contact_name || 'Group') : senderName,
                      body: conv.last_message || 'Sent you a chat',
                      message_type: conv.last_message_type || 'text',
                      has_media: Boolean(conv.last_message_type && conv.last_message_type !== 'text'),
                      url: `/chat?room=${roomId}`,
                    },
                  }))
                }).catch(() => {})
              }
            }
          })
          .on('broadcast', { event: 'delivery_receipt' }, ({ payload }) => {
            const lastDeliveredId = Number(payload?.last_delivered_id)
            const roomId = payload?.room_id
            if (!payload || !Number.isFinite(lastDeliveredId) || lastDeliveredId <= 0) return
            const uid = get().chatUser?.id
            if (uid && sameId(payload.user_id, uid)) return
            const targetConv = (get().conversations || []).find((c) => sameId(c.id, roomId))
            if (payload.user_id != null && targetConv && !isAuthorizedRoomBroadcastSender(targetConv, uid, payload.user_id)) return
            if (sameId(get().activeRoomId, roomId)) {
              const maxKnown = get().messages.reduce((acc, m) => (m && m.id > 0 && m.id > acc ? m.id : acc), 0)
              if (maxKnown > 0 && lastDeliveredId > maxKnown) return
            }
            if (uid && roomId) {
              setStoredDeliveredId(uid, roomId, lastDeliveredId)
            }
            set((state) => {
              const patch = {}
              if (sameId(state.activeRoomId, roomId)) {
                patch.peerLastDeliveredId = Math.max(state.peerLastDeliveredId || 0, lastDeliveredId)
                patch.messages = state.messages.map((m) =>
                  m.id > 0 && m.id <= lastDeliveredId ? { ...m, is_delivered: 1 } : m
                )
              }
              patch.conversations = state.conversations.map((c) =>
                sameId(c.id, roomId) ? { ...c, last_msg_is_delivered: 1 } : c
              )
              return patch
            })
          })
          .on('broadcast', { event: 'read_receipt' }, ({ payload }) => {
            if (get().ghostSettings?.hide_read_receipts) return
            const lastReadId = Number(payload?.last_read_id)
            const roomId = payload?.room_id
            if (!payload || !Number.isFinite(lastReadId) || lastReadId <= 0) return
            if (isRoomLockedForSession(get, roomId)) return
            const uid = get().chatUser?.id
            if (uid && sameId(payload.user_id, uid)) return
            const targetConv = (get().conversations || []).find((c) => sameId(c.id, roomId))
            if (payload.user_id != null && targetConv && !isAuthorizedRoomBroadcastSender(targetConv, uid, payload.user_id)) return
            if (isGroupConversation(targetConv)) {
              scheduleConversationsRefresh(get, 250)
              return
            }
            if (sameId(get().activeRoomId, roomId)) {
              const maxKnown = get().messages.reduce((acc, m) => (m && m.id > 0 && m.id > acc ? m.id : acc), 0)
              if (maxKnown > 0 && lastReadId > maxKnown) return
            }
            if (uid && roomId) {
              setStoredDeliveredId(uid, roomId, lastReadId)
            }
            set((state) => {
              const patch = {}
              if (sameId(state.activeRoomId, roomId)) {
                patch.peerLastReadId = Math.max(state.peerLastReadId || 0, lastReadId)
                patch.peerLastDeliveredId = Math.max(state.peerLastDeliveredId || 0, lastReadId)
                patch.messages = state.messages.map((m) =>
                  m.id > 0 && m.id <= lastReadId ? { ...m, is_read: 1, is_delivered: 1 } : m
                )
              }
              patch.conversations = state.conversations.map((c) =>
                sameId(c.id, roomId) ? { ...c, last_msg_is_read: 1, last_message_is_read: true } : c
              )
              return patch
            })
          })
          .on('broadcast', { event: 'group_updated' }, () => {
            scheduleConversationsRefresh(get, 100)
            get().fetchNotifications()
            get().fetchUnreadCount()
          })
          .on('broadcast', { event: 'friend_event' }, (msg) => {
            // New friend request / accepted request / contact joined JDLX Chat.
            const action = msg?.payload?.action
            playSound('notification')
            get().fetchFriendsAndRequests()
            scheduleConversationsRefresh(get, 150)
            get().fetchStatuses()
            if (action === 'admin_broadcast' || action === 'admin_alert') {
              get().fetchNotifications()
              get().fetchUnreadCount()
            }
            if (action === 'contact_joined') {
              get().fetchNotifications()
              get().fetchUnreadCount()
              get().fetchContactSuggestions()
            } else if (get().contactSuggestions.length > 0 || get().unregisteredContacts.length > 0) {
              get().fetchContactSuggestions()
            }
          })
          .on('broadcast', { event: 'mood_event' }, () => {
            if (!controller.signal.aborted) get().fetchMoodState()
          })
          .on('broadcast', { event: 'status_event' }, () => {
            get().fetchStatuses()
          })
          .subscribe((status) => {
            userWsSubscribed = (status === 'SUBSCRIBED')
            if (status === 'SUBSCRIBED') {
              realtimePrivateFailures = 0
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
              // Same as the room channel: 'CLOSED' is our own teardown, not a
              // transport failure, so it must not schedule a reconnect.
              notePrivateChannelFailure(privateReady)
              console.warn(`[SUPABASE REALTIME] User channel status: ${status}, auto-reconnecting...`)
              setTimeout(() => {
                if (!controller.signal.aborted && get().chatToken) {
                  get().stopSocialRealtime()
                  get().startSocialRealtime()
                }
              }, 1500)
            }
          })
        set({ supabaseUserChannel: userChannel })
        } catch (e) {
          console.warn('[SUPABASE REALTIME] User channel error:', e)
        }
      }
      setupUserChannel().catch((e) => {
        console.warn('[SUPABASE REALTIME] User channel setup error:', e)
      })
    }

    const rosterSync = createRosterSync()
    const run = async () => {
      while (!controller.signal.aborted) {
        try {
          const requested = rosterSync.requestToken(get())
          const friendsVersion = friendsListVersion
          const res = await apiFetch(
            `/chat/social/events?since=${encodeURIComponent(get().socialRealtimeRevision || '')}&timeout=3&roster=${requested}`,
            { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal, timeoutMs: chatTimeoutMs('poll') }
          )
          if (controller.signal.aborted) return

          const json = await res.json().catch(() => null)
          if (controller.signal.aborted || (myId && !sameId(get().chatUser?.id, myId))) return
          if (!res.ok || !json?.success) {
            await wait(1500)
            continue
          }

          const data = json.data || {}
          const previousRevision = get().socialRealtimeRevision
          // A request may have been answered during the long poll. Never
          // restore its stale rows over a newer refresh or local decision.
          const patch = friendsVersion === friendsListVersion && rosterSync.apply(data, get(), requested)
          if (patch?.friends) {
            set({ ...patch, friendsLoadState: 'ready' })
          } else if (patch) set(patch)

          // New incoming message or friendship/notification status changed: sync inbox, notifications & active chat in real-time
          if (previousRevision && data.revision && data.revision !== previousRevision) {
            scheduleConversationsRefresh(get, 150)
            get().fetchUnreadCount()
            get().fetchNotifications()
            get().fetchMoodState()
            if (get().contactSuggestions.length > 0 || get().unregisteredContacts.length > 0) {
              get().fetchContactSuggestions()
            }
            if (get().activeRoomId) {
              get().fetchRoomMessages(get().activeRoomId)
            }
          }
          await wait(userWsSubscribed ? 6000 : 500)
        } catch (err) {
          if (controller.signal.aborted) return
          if (err?.isTimeout) noteChatTimeout()
          await wait(2000)
        }
      }
    }
    run()
  },

  stopSocialRealtime: () => {
    const userChannel = get().supabaseUserChannel
    if (userChannel && supabase) {
      try {
        userChannel.unsubscribe()
        supabase.removeChannel(userChannel)
      } catch {
        /* ignore */
      }
    }
    const controller = get().socialRealtimeAbort
    if (controller) {
      try {
        controller.abort()
      } catch {
        /* ignore */
      }
    }
    set({ socialRealtimeAbort: null, supabaseUserChannel: null })
  },

  sendFriendRequest: async (targetUserId, username = null) => {
    const token = get().chatToken
    const accountId = get().chatUser?.id
    const epoch = getChatSessionEpoch()
    if (!token) return { success: false, error: 'Not authenticated' }
    if (
      targetUserId === 'jdlx-team' ||
      String(username || '').trim().toLowerCase().replace(/^@/, '') === 'jdlx_team'
    ) {
      return { success: false, error: 'Cannot send a friend request to JDLX Chat Team' }
    }

    try {
      const res = await apiFetch('/chat/friends/request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          target_user_id: targetUserId,
          username: username
        })
      })
      const json = await res.json()
      if (epoch !== getChatSessionEpoch() || !sameId(get().chatUser?.id, accountId)) return { success: false }
      if (res.ok && json.success) {
        const friendStatus = json.data?.status === 'friends' ? 'friends' : 'pending_sent'
        if (targetUserId) {
          sendSupabaseUserAlert(targetUserId, 'friend_event', {
            from_user_id: accountId,
            action: friendStatus === 'friends' ? 'accept' : 'request'
          })
        }
        contactSuggestionsVersion++
        set((state) => {
          const incomingRequests = state.incomingRequests.filter((r) => !sameId(r.user_id, targetUserId))
          const outgoingRequests = state.outgoingRequests.filter((r) => !sameId(r.user_id, targetUserId))
          if (targetUserId && friendStatus === 'pending_sent' && json.data?.request_id) {
            outgoingRequests.unshift({ request_id: json.data.request_id, user_id: targetUserId, username })
          }
          return {
            incomingRequests, outgoingRequests, pendingRequestsCount: incomingRequests.length,
            contactSuggestions: state.contactSuggestions.map((u) => sameId(u.id, targetUserId)
              ? { ...u, friend_status: friendStatus, friend_request_id: json.data?.request_id ?? null } : u),
          }
        })
        get().fetchFriendsAndRequests()
        if (friendStatus === 'friends') get().fetchConversations()
        if (get().contactSuggestions.length > 0) {
          get().fetchContactSuggestions()
        }
        return { success: true, message: json.message, friendStatus }
      }
      return { success: false, error: json.message || 'Failed to send request' }
    } catch (err) {
      return { success: false, error: err.message }
    }
  },

  respondFriendRequest: async (requestId, action) => {
    const token = get().chatToken
    const accountId = get().chatUser?.id
    const epoch = getChatSessionEpoch()
    if (!token) return { success: false }

    try {
      const res = await apiFetch('/chat/friends/respond', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ request_id: requestId, action })
      })
      const json = await res.json()
      if (epoch !== getChatSessionEpoch() || !sameId(get().chatUser?.id, accountId)) return { success: false }
      if (res.status === 404 || res.status === 409) {
        get().fetchFriendsAndRequests()
        get().fetchConversations()
        if (get().contactSuggestions.length > 0) get().fetchContactSuggestions()
        return { success: false, changed: true, error: json.message }
      }
      if (res.ok && json.success) {
        const targetFriendId = json.data?.friend_id
        if (targetFriendId) {
          sendSupabaseUserAlert(targetFriendId, 'friend_event', {
            from_user_id: get().chatUser?.id,
            action
          })
        }
        contactSuggestionsVersion++
        set((state) => {
          const incomingRequests = state.incomingRequests.filter((r) => !sameId(r.request_id, requestId))
          return {
            incomingRequests, pendingRequestsCount: incomingRequests.length,
            contactSuggestions: state.contactSuggestions.map((u) => {
              if (!sameId(u.friend_request_id, requestId) && !sameId(u.id, targetFriendId)) return u
              return { ...u, friend_status: action === 'accept' ? 'friends' : 'none', friend_request_id: null }
            })
          }
        })
        get().fetchFriendsAndRequests()
        const inboxRefresh = get().fetchConversations()
        if (get().contactSuggestions.length > 0) {
          get().fetchContactSuggestions()
        }
        return { success: true, data: json.data, inboxRefresh }
      }
      return { success: false, error: json.message }
    } catch (err) {
      return { success: false, error: err.message }
    }
  },

  removeFriend: async (friendId) => {
    const userId = get().chatUser?.id
    const token = get().chatToken
    if (!token) return { success: false, error: 'Not authenticated' }
    try {
      const res = await apiFetch(`/chat/friends/${encodeURIComponent(friendId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        return { success: false, error: json?.message || 'Could not remove friend' }
      }
      if (!sameId(get().chatUser?.id, userId)) return { success: false, error: 'Session changed' }
      const removedId = json.data?.friend_id ?? friendId
      contactSuggestionsVersion++
      set((state) => ({
        contactSuggestions: state.contactSuggestions.map((u) => sameId(u.id, removedId)
          ? { ...u, friend_status: 'none', friend_request_id: null } : u),
        friends: state.friends.filter((friend) => !sameId(friend.friend_id ?? friend.id, removedId)),
        friendMoods: state.friendMoods.filter((friend) => !sameId(friend.user_id ?? friend.friend_id ?? friend.id, removedId)),
        friendStatuses: state.friendStatuses.filter((friend) => !sameId(friend.user_id ?? friend.friend_id ?? friend.id, removedId)),
      }))
      setCachedFriends(userId, get().friends)
      get().fetchFriendsAndRequests()
      get().fetchConversations()
      return { success: true }
    } catch (err) {
      return { success: false, error: err.message || 'Could not remove friend' }
    }
  },

  // 7. Invite details
  fetchInviteInfo: async () => {
    const token = get().chatToken
    const accountId = get().chatUser?.id
    const epoch = getChatSessionEpoch()
    if (!token) return null

    try {
      const res = await apiFetch('/chat/invite-info', {
        headers: { Authorization: `Bearer ${token}` }
      })
      const json = await res.json()
      if (epoch !== getChatSessionEpoch() || !sameId(get().chatUser?.id, accountId)) return null
      if (res.ok && json.success) {
        set({ inviteInfo: json.data })
        return json.data
      }
      return null
    } catch {
      return null
    }
  },

  // 7b. Phonebook contact discovery & suggestions
  refreshContactsPermission: async () => {
    const res = await checkNativeContactsPermission()
    set({ contactsPermission: res.state })
    return res
  },

  fetchContactSuggestions: async () => {
    const token = get().chatToken
    const uid = get().chatUser?.id
    const epoch = getChatSessionEpoch()
    const syncedAt = get().contactsSyncedAt
    const current = () => epoch === getChatSessionEpoch() && sameId(get().chatUser?.id, uid) && !!get().chatToken
    if (!token) return null
    const version = ++contactSuggestionsVersion

    try {
      const res = await apiFetch('/chat/contacts/suggestions', {
        headers: { Authorization: `Bearer ${token}` }
      })
      const json = await res.json()
      if (current() && version === contactSuggestionsVersion && get().contactsSyncedAt === syncedAt &&
          !get().contactsSyncing && res.ok && json.success && Array.isArray(json.data?.registered) && Array.isArray(json.data?.unregistered)) {
        set({
          contactSuggestions: (json.data.registered || []).filter((entry) => !isTeamSystemIdentity(entry)),
          unregisteredContacts: json.data.unregistered || [],
          contactsSyncedCount: json.data.synced_count || 0
        })
        return json.data
      }
      return null
    } catch {
      return null
    }
  },

  syncDeviceContacts: async ({ requestPermission = false, manualContacts = null } = {}) => {
    const token = get().chatToken
    const uid = get().chatUser?.id
    const epoch = getChatSessionEpoch()
    const current = () => epoch === getChatSessionEpoch() && sameId(get().chatUser?.id, uid) && !!get().chatToken
    if (!token) return { success: false, error: 'Not authenticated' }

    if (!Array.isArray(manualContacts) && isCapacitorNative() && !contactSyncEnabled(uid)) {
      return { success: false, cancelled: true }
    }
    if (get().contactsSyncing) return { success: false, error: 'Contact sync already in progress.' }
    const cancelled = { success: false, cancelled: true }
    set({ contactsSyncing: true })
    try {
      let contactsList = Array.isArray(manualContacts) ? manualContacts : null

      if (!contactsList) {
        if (!isCapacitorNative()) {
          set({ contactsSyncing: false })
          const saved = await get().fetchContactSuggestions()
          return {
            success: Boolean(saved),
            native: false,
            ...(saved || { registered: [], unregistered: [], synced_count: 0 })
          }
        }

        let perm = await checkNativeContactsPermission()
        if (!current() || !contactSyncEnabled(uid)) return cancelled
        if (!perm.granted && requestPermission) {
          perm = await requestNativeContactsPermission()
        }
        if (!current() || !contactSyncEnabled(uid)) return cancelled
        set({ contactsPermission: perm.state })

        if (!perm.granted) {
          set({ contactsSyncing: false })
          await get().fetchContactSuggestions()
          return { success: false, needsPermission: true, permission: perm.state }
        }

        const nativeRead = await readNativeDeviceContacts()
        if (!current() || !contactSyncEnabled(uid)) return cancelled
        if (!nativeRead.granted) {
          // Access can be revoked between the permission check and read.
          // Do not replace synced contacts with an empty phonebook.
          set({ contactsSyncing: false, contactsPermission: nativeRead.permission })
          return { success: false, needsPermission: true, permission: nativeRead.permission }
        }
        contactsList = nativeRead.contacts || []
      }

      const res = await apiFetch('/chat/contacts/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ contacts: contactsList })
      })
      const json = await res.json()
      if (!current()) return cancelled
      if (!res.ok || !json.success) {
        set({ contactsSyncing: false })
        return { success: false, error: json.message || 'Could not sync contacts' }
      }

      const data = json.data || {}
      set({
        contactSuggestions: (data.registered || []).filter((entry) => !isTeamSystemIdentity(entry)),
        unregisteredContacts: data.unregistered || [],
        contactsSyncedCount: data.synced_count ?? contactsList.length,
        contactsSyncedAt: Date.now(),
        contactsSyncing: false
      })

      if (data.notifications_created > 0) {
        get().fetchNotifications()
        get().fetchUnreadCount()
      }
      return { success: true, ...data }
    } catch (err) {
      return { success: false, error: err?.message || 'Could not sync contacts' }
    } finally {
      if (current() && get().contactsSyncing) set({ contactsSyncing: false })
    }
  },

  // Global User Search
  searchUsers: async (query, signal) => {
    const token = get().chatToken
    const accountId = get().chatUser?.id
    const epoch = getChatSessionEpoch()
    if (!token || !query?.trim()) return null

    try {
      const res = await apiFetch(`/chat/users/search?q=${encodeURIComponent(query.trim())}`, {
        signal,
        timeoutMs: DEFAULT_API_TIMEOUT_MS,
        headers: { Authorization: `Bearer ${token}` }
      })
      const json = await res.json()
      if (signal?.aborted || epoch !== getChatSessionEpoch() || !sameId(get().chatUser?.id, accountId)) return null
      if (res.ok && json.success && Array.isArray(json.data)) {
        return json.data.filter((entry) => entry?.id && !sameId(entry.id, accountId) && !isTeamSystemIdentity(entry))
      }
      // Only a successful empty search can offer the phone invitation flow.
      return null
    } catch {
      return null
    }
  },

  // Backward-compatible fallback message fetching
  fetchMessages: async () => {
    const currentRoomId = get().activeRoomId
    if (currentRoomId) {
      await get().fetchRoomMessages(currentRoomId)
    } else {
      const token = get().chatToken
      if (!token) return
      try {
        const res = await apiFetch('/chat/messages', {
          headers: { Authorization: `Bearer ${token}` }
        })
        const json = await res.json()
        if (res.ok && json.success) {
          set({ messages: json.data || [] })
        }
      } catch (e) {
        console.warn('Fetch fallback messages error:', e)
      }
    }
  },

  sendMessage: async (text, mediaUrl = null, messageType = 'text') => {
    const currentRoomId = get().activeRoomId
    if (currentRoomId) {
      return get().sendRoomMessage(currentRoomId, text, mediaUrl, messageType)
    }

    const token = get().chatToken
    if (!token) return { success: false, error: 'Not authenticated' }

    set({ sending: true })
    try {
      const res = await apiFetch('/chat/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          message: text,
          media_url: mediaUrl,
          message_type: messageType
        })
      })

      const json = await res.json()
      if (res.ok && json.success) {
        set({ messages: json.data || [], sending: false })
        get().fetchConversations()
        get().fetchUnreadCount()
        return { success: true }
      } else {
        throw new Error(json.message || 'Failed to send message')
      }
    } catch (err) {
      set({ sending: false })
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false
      return { success: false, error: describeSendFailure(err, { isOffline }).toast }
    }
  },

  // Web Push (VAPID) on browsers, FCM on the packaged Android app. The WebView
  // has no Push API, so routing the APK through VAPID used to fail with
  // "Push notifications are not configured on the server yet."
  enablePushNotifications: async ({ silent = false } = {}) => {
    const uid = get().chatUser?.id
    if (!get().chatToken) return { success: false, error: 'Not authenticated' }
    if (!silent) {
      writePushPausedPref(typeof localStorage !== 'undefined' ? localStorage : null, uid, false)
    }
    if (isCapacitorNative()) return enableChatNativePush({ userId: uid, requestPermission: !silent })
    return subscribeToChatPush({ requestPermission: !silent })
  },

  disablePushNotifications: async () => {
    const uid = get().chatUser?.id
    if (!get().chatToken) return { success: false, error: 'Not authenticated' }
    if (isCapacitorNative()) {
      const disabled = await disableChatNativePush()
      if (disabled) {
        writePushPausedPref(typeof localStorage !== 'undefined' ? localStorage : null, uid, true)
      }
      return disabled
        ? { success: true }
        : { success: false, error: 'Could not disable device notifications.' }
    }
    const res = await unsubscribeFromChatPush()
    if (res?.success) {
      writePushPausedPref(typeof localStorage !== 'undefined' ? localStorage : null, uid, true)
    }
    return res
  },

  // Notifications
  fetchNotifications: async () => {
    const token = get().chatToken
    if (!token) return

    try {
      const res = await apiFetch('/chat/notifications', {
        headers: { Authorization: `Bearer ${token}` }
      })
      const json = await res.json()
      if (res.ok && json.success) {
        set({ notifications: Array.isArray(json.data) ? json.data : [] })
      }
    } catch (e) {
      console.warn('Fetch chat notifications error:', e)
    }
  },

  fetchUnreadCount: async () => {
    const token = get().chatToken
    if (!token) return

    try {
      const res = await apiFetch('/chat/unread-count', {
        headers: { Authorization: `Bearer ${token}` }
      })
      const json = await res.json()
      if (res.ok && json.success) {
        set({ unreadCount: json.data.total_unread || 0 })
      }
    } catch {
      /* ignore */
    }
  },

  markNotificationRead: async (notifId) => {
    const token = get().chatToken
    if (!token || !notifId) return { success: false, error: 'Not authenticated' }

    const prevNotifications = get().notifications
    const prevUnreadCount = get().unreadCount
    const prevTeamUpdatesSummary = get().teamUpdatesSummary
    const target = get().notifications.find((n) => sameId(n.id, notifId))
    const wasUnread = Boolean(target && !target.is_read)

    // Optimistically mark as read
    set((state) => ({
      notifications: state.notifications.map((n) =>
        sameId(n.id, notifId) ? { ...n, is_read: 1 } : n
      ),
      unreadCount: wasUnread ? Math.max(0, state.unreadCount - 1) : state.unreadCount,
      teamUpdatesSummary: (target?.is_team_update && wasUnread && state.teamUpdatesSummary)
        ? { ...state.teamUpdatesSummary, unread_count: Math.max(0, (state.teamUpdatesSummary.unread_count || 0) - 1) }
        : state.teamUpdatesSummary
    }))

    try {
      const res = await apiFetch(`/chat/notifications/${notifId}/read`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      get().fetchUnreadCount()
      if (target?.is_team_update) {
        get().fetchConversations()
      }
      return { success: true }
    } catch (e) {
      // Roll back the optimistic update so the row does not stay falsely read.
      set({
        notifications: prevNotifications,
        unreadCount: prevUnreadCount,
        teamUpdatesSummary: prevTeamUpdatesSummary
      })
      console.warn('markNotificationRead error:', e)
      return { success: false, error: 'Could not mark notification as read' }
    }
  },

  markAllNotificationsRead: async () => {
    const token = get().chatToken
    if (!token) return { success: false, error: 'Not authenticated' }

    const prevNotifications = get().notifications
    const prevUnreadCount = get().unreadCount
    const prevTeamUpdatesSummary = get().teamUpdatesSummary
    const hadTeamUpdates = Boolean(get().teamUpdatesSummary?.unread_count > 0 || get().notifications.some((n) => n.is_team_update && !n.is_read))

    // Optimistically mark all as read
    set((state) => ({
      notifications: state.notifications.map((n) => ({ ...n, is_read: 1 })),
      unreadCount: 0,
      teamUpdatesSummary: state.teamUpdatesSummary
        ? { ...state.teamUpdatesSummary, unread_count: 0 }
        : state.teamUpdatesSummary
    }))

    try {
      const res = await apiFetch('/chat/notifications/read-all', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      get().fetchUnreadCount()
      if (hadTeamUpdates) {
        get().fetchConversations()
      }
      return { success: true }
    } catch (e) {
      // Restore the previous unread state instead of silently losing it.
      set({
        notifications: prevNotifications,
        unreadCount: prevUnreadCount,
        teamUpdatesSummary: prevTeamUpdatesSummary
      })
      console.warn('markAllNotificationsRead error:', e)
      return { success: false, error: 'Could not mark all notifications as read' }
    }
  },

  deleteNotification: async (notifId) => {
    const token = get().chatToken
    if (!token || !notifId) return

    const prevNotifications = get().notifications
    const prevUnreadCount = get().unreadCount
    const target = prevNotifications.find((n) => sameId(n.id, notifId))
    if (target?.is_team_update) return
    const wasUnread = target && !target.is_read

    // Optimistically remove
    set((state) => ({
      notifications: state.notifications.filter((n) => !sameId(n.id, notifId)),
      unreadCount: wasUnread ? Math.max(0, state.unreadCount - 1) : state.unreadCount
    }))

    try {
      const res = await apiFetch(`/chat/notifications/${notifId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      })
      if (!res.ok) {
        set({ notifications: prevNotifications, unreadCount: prevUnreadCount })
        return
      }
      get().fetchUnreadCount()
    } catch (e) {
      set({ notifications: prevNotifications, unreadCount: prevUnreadCount })
      console.warn('deleteNotification error:', e)
    }
  },

  // ── JDLX Team Admin: Broadcast Notices (WhatsApp-style broadcast) ──
  // Admin (role == 'admin' / 'team_admin') sends a notice to all users or
  // selected users. Each target user receives a notification in their drawer.
  sendBroadcastNotice: async ({ title, message, mode, userIds }) => {
    const token = get().chatToken
    if (!token) return { success: false, error: 'Not authenticated' }
    if (!message) return { success: false, error: 'Message is required' }
    if (mode !== 'all' && mode !== 'selected') return { success: false, error: 'Invalid mode' }
    if (mode === 'selected' && (!userIds || userIds.length === 0)) {
      return { success: false, error: 'Select at least one user' }
    }

    try {
      const res = await apiFetch('/chat/admin/broadcast', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, message, mode, user_ids: userIds || [] }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        return { success: false, error: json?.message || json?.error || 'Broadcast failed' }
      }
      // Refresh broadcast history + notifications so UI stays current.
      get().fetchBroadcastHistory()
      get().fetchNotifications()
      get().fetchUnreadCount()
      return { success: true, data: json.data }
    } catch (err) {
      return { success: false, error: err.message || 'Broadcast failed' }
    }
  },

  fetchBroadcastHistory: async () => {
    const token = get().chatToken
    if (!token) return

    try {
      const res = await apiFetch('/chat/admin/broadcast-history', {
        headers: { Authorization: `Bearer ${token}` }
      })
      const json = await res.json()
      if (res.ok && json?.success) {
        set({ broadcastHistory: json.data?.broadcasts || [] })
      }
    } catch (e) {
      // Non-admin users or no history: silently ignore.
      console.warn('Fetch broadcast history error:', e)
    }
  },

  // ── Voice / Video call actions ──
  // Public STUN servers only (no TURN configured); works on the same network /
  // most NATs. Relayed candidates require a TURN server in production.
  _callStunServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],

  // STUN only connects peers that can reach each other directly. The backend
  // adds a TURN relay when configured, which is what makes calls work on
  // mobile carrier NAT (the APK especially). Fetched per call so rotated
  // credentials are honoured; falls back to public STUN on any failure.
  fetchCallIceServers: async () => {
    const token = get().chatToken
    if (!token) return get()._callStunServers
    if (cachedCallIceServers && Date.now() - cachedCallIceServersAt < CALL_ICE_CACHE_MS) {
      return cachedCallIceServers
    }
    if (callIceServersPromise) return callIceServersPromise
    callIceServersPromise = (async () => {
      try {
        const res = await apiFetch('/chat/ice-servers', {
          headers: { Authorization: `Bearer ${token}` },
          timeoutMs: 4000
        })
        const json = await res.json().catch(() => null)
        const servers = json?.data?.ice_servers
        if (res.ok && Array.isArray(servers) && servers.length) {
          cachedCallIceServers = servers
          cachedCallIceServersAt = Date.now()
          return servers
        }
      } catch (e) {
        console.warn('fetch ICE servers error:', e)
      } finally {
        callIceServersPromise = null
      }
      return get()._callStunServers
    })()
    return callIceServersPromise
  },

  startCallTimer: () => {
    const state = get()
    if (state.callTimerRef) return
    const started = Date.now() - 1000 * (state.callTimerSeconds || 0)
    const ref = setInterval(() => {
      // WebView timers can be throttled while the screen is off.
      set((s) => ({ callTimerSeconds: Math.max(s.callTimerSeconds || 0, Math.floor((Date.now() - started) / 1000)) }))
    }, 1000)
    set({ callTimerRef: ref })
  },

  stopCallTimer: () => {
    const { callTimerRef } = get()
    if (callTimerRef) clearInterval(callTimerRef)
    set({ callTimerRef: null, callTimerSeconds: 0 })
  },

  cleanupCallResources: () => {
    const state = get()
    // Invalidate any initiateCall still in flight (mic prompt, ICE fetch,
    // offer POST) so a cancel cannot be undone by a late resolution.
    callStartGeneration += 1
    clearTimeout(outgoingRingTimer)
    outgoingRingTimer = null
    pendingCallCapture?.getTracks().forEach((track) => { try { track.stop() } catch {} })
    pendingCallCapture = null
    callOutputRevision++
    manualCallOutput = false
    // The call is over: let the keyguard take the app back over.
    setNativeCallLockScreenMode(false)
    stopNativeCallAudio()
    stopRemoteCallAudio()
    stopAllCallSounds()
    get().stopCallTimer()
    appliedCallCandidates.clear()
    pendingCallCandidates.length = 0
    callAnswerApplied = false
    activeCallIceBatcher?.dispose?.()
    resetCallRestartState()
    wakeCallPoll()
    if (state.callAbortController) {
      try { state.callAbortController.abort() } catch {}
      set({ callAbortController: null })
    }
    if (state.callPeerConnection) {
      try {
        state.callPeerConnection.onicecandidate = null
        state.callPeerConnection.ontrack = null
        state.callPeerConnection.onconnectionstatechange = null
        state.callPeerConnection.oniceconnectionstatechange = null
        state.callPeerConnection.close()
      } catch {}
      set({ callPeerConnection: null })
    }
    if (state.callLocalStream) {
      // Park the mic track for the next call (iOS Home Screen web apps prompt
      // again for every fresh getUserMedia); camera tracks are always dropped.
      if (!parkCallMic(state.callLocalStream)) {
        state.callLocalStream.getTracks().forEach((t) => { try { t.stop() } catch {} })
      }
      set({ callLocalStream: null })
    }
    if (state.callRemoteStream) {
      state.callRemoteStream.getTracks().forEach((t) => t.stop())
      set({ callRemoteStream: null })
    }
    switchingCallCamera = false
    set({
      activeCall: null,
      callRejoinOffer: null,
      callIsMuted: false,
      callSpeakerMode: CALL_SPEAKER_MODES.LOUD,
      callIsSpeakerOn: true,
      callHeadsetInfo: { connected: false, type: '' },
      callIsCameraOff: false,
      callCameraFacing: 'user',
      callIsMinimized: false,
      callConnectionState: null,
      callDeepLinkHandled: null
    })
  },

  // Builds the post-call summary BEFORE the call is torn down (the timer and
  // activeCall are gone afterwards). `outcome` is what the end screen says:
  // completed | no_answer | missed | declined | cancelled | failed.
  finishCallWithSummary: (outcome) => {
    const { activeCall, callTimerSeconds, chatUser, conversations } = get()
    if (!activeCall) return
    const outgoing = String(activeCall.callerId) === String(chatUser?.id)
    const conv = (conversations || []).find((c) => String(c.id) === String(activeCall.roomId))
    const wasActive = activeCall.state === 'active'
    set({
      callEndedInfo: {
        roomId: activeCall.roomId,
        peerId: outgoing ? activeCall.calleeId : activeCall.callerId,
        callType: activeCall.callType || 'voice',
        peerName: activeCall.peerName || conv?.contact_name || 'Unknown',
        peerAvatar: activeCall.peerAvatar || conv?.contact_avatar || null,
        direction: outgoing ? 'outgoing' : 'incoming',
        outcome: wasActive ? 'completed' : outcome,
        durationSeconds: wasActive ? (callTimerSeconds || 0) : 0,
        at: Date.now()
      }
    })
  },

  dismissCallEnded: () => set({ callEndedInfo: null }),

  openCallHistory: () => {
    set({ callHistoryOpen: true })
    return get().fetchCallHistory()
  },

  closeCallHistory: () => set({ callHistoryOpen: false }),

  fetchCallHistory: async ({ force = false } = {}) => {
    const { chatToken } = get()
    if (!chatToken) return []
    const now = Date.now()
    const accountId = get().chatUser?.id
    const cachedAt = get().callHistoryFetchedAt || 0
    if (!force && cachedAt && now - cachedAt < 30000) return get().callHistory
    set({ callHistoryLoading: true, callHistoryError: null })
    try {
      const res = await apiFetch('/chat/calls/history?limit=50', {
        headers: { Authorization: `Bearer ${chatToken}` }
      })
      const json = await res.json()
      if (!sameId(accountId, get().chatUser?.id)) return []
      if (!res.ok || !json?.success) throw new Error(json?.message || 'Could not load call history')
      const calls = Array.isArray(json.data?.calls) ? json.data.calls : []
      set({ callHistory: calls, callHistoryFetchedAt: Date.now(), callHistoryLoading: false })
      return calls
    } catch (e) {
      if (!sameId(accountId, get().chatUser?.id)) return []
      console.warn('call history error:', e)
      set({ callHistoryLoading: false, callHistoryError: 'Could not load call history. Check your connection.' })
      return []
    }
  },

  // Per-chat screenshot protection (direct rooms): flips the room flag on
  // the server and mirrors it into local conversation state. The peer gets
  // the change over the realtime user channel and enforces it locally.
  setRoomScreenshotProtection: async (roomId, enabled, field = 'chat') => {
    const token = get().chatToken
    if (!token || !roomId) return { success: false, error: 'Not signed in' }
    const isProfile = field === 'profile'
    const res = await apiFetch(`/chat/rooms/${roomId}/screenshot-protection`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(isProfile ? { profile_enabled: Boolean(enabled) } : { enabled: Boolean(enabled) }),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || !json.success) {
      return { success: false, error: json.error || 'Could not update screenshot protection' }
    }
    const chatFlag = Boolean(json.data?.screenshot_protection)
    const profileFlag = Boolean(json.data?.profile_screenshot_protection)
    set((s) => ({
      conversations: (s.conversations || []).map((c) => (
        sameId(c.id, roomId) ? { ...c, screenshot_protection: chatFlag, profile_screenshot_protection: profileFlag } : c
      )),
      activeConversation: sameId(s.activeConversation?.id, roomId)
        ? { ...s.activeConversation, screenshot_protection: chatFlag, profile_screenshot_protection: profileFlag }
        : s.activeConversation,
    }))
    return { success: true }
  },

  // Fire-and-forget: tell the other participant a screenshot attempt was
  // detected in this protected chat/profile (Android 14+ capture callback).
  reportScreenshotAttempt: async (roomId, kind = 'chat') => {
    const token = get().chatToken
    if (!token || !roomId) return
    try {
      await apiFetch(`/chat/rooms/${roomId}/screenshot-alert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ kind: kind === 'profile' ? 'profile' : 'chat' }),
      })
    } catch {}
  },

  fetchRoomCalls: async (roomId, { joinExisting = false } = {}) => {
    const token = get().chatToken
    const targetRoomId = roomId || get().activeRoomId
    if (!token || !targetRoomId) return []
    if (isRoomLockedForSession(get, targetRoomId)) return []

    const roomKey = String(targetRoomId)
    const inFlight = roomCallsInFlightByRoom.get(roomKey)
    if (inFlight) {
      if (!joinExisting) roomCallsQueuedByRoom.set(roomKey, true)
      return inFlight
    }

    const fetchTask = (async () => {
      try {
        const res = await apiFetch(`/chat/rooms/${targetRoomId}/calls?limit=100`, {
          headers: { Authorization: `Bearer ${token}` }
        })
        const json = await res.json().catch(() => null)
        if (!res.ok || !json?.success) return []
        const calls = Array.isArray(json.data?.calls) ? json.data.calls : []
        if (roomCallsInFlightByRoom.get(roomKey) !== fetchTask || !sameId(get().activeRoomId, targetRoomId)) return []
        set({ roomCalls: calls, roomCallsRoomId: targetRoomId })
        return calls
      } catch (e) {
        console.warn('fetch room calls error:', e)
        return []
      }
    })()

    roomCallsInFlightByRoom.set(roomKey, fetchTask)
    try {
      return await fetchTask
    } finally {
      if (roomCallsInFlightByRoom.get(roomKey) === fetchTask) {
        roomCallsInFlightByRoom.delete(roomKey)
        if (roomCallsQueuedByRoom.get(roomKey)) {
          roomCallsQueuedByRoom.delete(roomKey)
          if (sameId(get().activeRoomId, targetRoomId) && get().chatToken) {
            get().fetchRoomCalls(targetRoomId).catch(() => {})
          }
        }
      }
    }
  },

  handleCallPeerConnectionState: (state) => {
    set({ callConnectionState: state })
    const active = get().activeCall
    if (state === 'connected') {
      // Media is flowing again (initial connect or a successful restart):
      // forget the outage so a later blip gets a fresh restart budget.
      clearCallRestartTimers()
      callRestartAttempts = 0
      callRestartInFlight = false
      callDisconnectedSince = 0
      if (active) {
        if (active.state !== 'active' || active._answering) {
          set((s) => (
            s.activeCall
              ? { activeCall: { ...s.activeCall, state: 'active', _answering: false } }
              : {}
          ))
        }
        if (callRejoinRetryTimer) { clearTimeout(callRejoinRetryTimer); callRejoinRetryTimer = null }
        get().startCallTimer()
      }
      return
    }
    if (state === 'disconnected') {
      // Browsers report 'disconnected' for transient trouble that often heals
      // by itself (a tower handover, a brief stall). Restarting instantly
      // would renegotiate on every hiccup, so wait out a grace window and
      // only restart if the connection is still down when it expires.
      if (!callDisconnectedSince) callDisconnectedSince = Date.now()
      if (!callDisconnectedTimer) {
        callDisconnectedTimer = setTimeout(() => {
          callDisconnectedTimer = null
          if (get().callConnectionState === 'disconnected') {
            get().attemptCallIceRestart('disconnected')
          }
        }, CALL_ICE_DISCONNECTED_GRACE_MS)
      }
      return
    }
    if (state === 'failed') {
      callDisconnectedSince = 0
      if (callDisconnectedTimer) { clearTimeout(callDisconnectedTimer); callDisconnectedTimer = null }
      // 'failed' used to hang up immediately, so one network blip killed an
      // otherwise healthy call. The caller now re-offers (ICE restart) a
      // bounded number of times; attemptCallIceRestart ends the call only
      // when that budget is exhausted. The callee waits for the restart
      // offer (its own consent checks fail into the same path on the caller).
      if (get().activeCall) {
        get().attemptCallIceRestart('failed')
      } else {
        get().cleanupCallResources()
      }
      return
    }
    if (state === 'closed' && (get().activeCall || get().callPeerConnection)) {
      get().cleanupCallResources()
    }
  },

  // Caller-side ICE restart: re-offer with a fresh ICE ufrag and let the
  // callee re-answer (applyCallRestartOffer). Runs only from a stable
  // signaling state; while ringing (have-local-offer) it waits and re-checks
  // instead of burning an attempt. Returns true when a restart offer posted.
  attemptCallIceRestart: async (reason = 'failed', force = false) => {
    const pc = get().callPeerConnection
    const activeCall = get().activeCall
    const myId = get().chatUser?.id
    const token = get().chatToken
    if (!pc || !activeCall || !myId || !token || !activeCall.callId) return false
    const isCaller = String(activeCall.callerId) === String(myId)
    // Retry path: an earlier restart offer was created locally but its POST
    // failed. Re-post that same offer instead of waiting forever for a stable
    // signaling state (which cannot return without the peer's answer).
    if (
      isCaller
      && callRestartAttempts > 0
      && pc.signalingState === 'have-local-offer'
      && pc.localDescription?.type === 'offer'
    ) {
      callRestartInFlight = true
      callRestartAttempts += 1
      try {
        const offerSdp = applyLowDataAudioSdp(pc.localDescription.sdp)
        const res = await apiFetch(`/chat/rooms/${activeCall.roomId}/call/offer`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${get().chatToken || token}`
          },
          body: JSON.stringify({
            call_type: activeCall.callType || 'voice',
            offer_sdp: offerSdp,
            call_id: activeCall.callId,
            restart: true,
          }),
          timeoutMs: 12000,
        })
        const json = await res.json().catch(() => null)
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || json?.message || 'Call restart offer failed')
        }
        if (get().callPeerConnection !== pc || !get().activeCall) return false
        callAppliedOfferSdp = offerSdp
        activeCallIceBatcher?.flush()
        return true
      } catch (e) {
        console.warn('call ICE restart offer retry failed:', e)
        callRestartInFlight = false
        if (callRestartAttempts < CALL_ICE_RESTART_MAX_ATTEMPTS && get().activeCall) {
          if (callRestartTimer) clearTimeout(callRestartTimer)
          callRestartTimer = setTimeout(() => {
            callRestartTimer = null
            get().attemptCallIceRestart(reason, force)
          }, iceRestartRetryDelayMs(callRestartAttempts))
        } else if (get().activeCall) {
          get().endCall({ reason: 'failed' })
        }
        return false
      } finally {
        callRestartInFlight = false
      }
    }
    // force=true is used when a peer rejoined mid-call: the connection may
    // still look healthy/connecting, but a fresh offer is required for the
    // rebuilt peer connection to connect.
    const effectiveState = force
      ? 'failed'
      : resolveEffectiveCallState(pc.connectionState, pc.iceConnectionState)
    const decision = decideIceRestart({
      connectionState: effectiveState,
      signalingState: pc.signalingState,
      attempts: callRestartAttempts,
      inFlight: callRestartInFlight,
      isCaller,
    })
    if (decision.action === 'none') return false
    if (decision.action === 'wait') {
      if (callRestartTimer) clearTimeout(callRestartTimer)
      callRestartTimer = setTimeout(() => {
        callRestartTimer = null
        get().attemptCallIceRestart(reason, force)
      }, decision.delayMs)
      return false
    }
    if (decision.action === 'giveup') {
      if (get().activeCall) get().endCall({ reason: 'failed' })
      else get().cleanupCallResources()
      return false
    }

    callRestartInFlight = true
    callRestartAttempts += 1
    const prevAnswerApplied = callAnswerApplied
    const prevAppliedCandidates = new Set(appliedCallCandidates)
    let localOfferReady = false
    try {
      if (typeof pc.restartIce === 'function') pc.restartIce()
      const offer = await pc.createOffer({ iceRestart: true })
      const offerSdp = applyLowDataAudioSdp(offer.sdp)
      await pc.setLocalDescription({ type: offer.type, sdp: offerSdp })
      localOfferReady = true
      // Only reset answer/candidate tracking AFTER the new local offer is
      // active; if createOffer/setLocalDescription threw, stale answers must
      // never be re-applied to the existing stable connection.
      callAnswerApplied = false
      appliedCallCandidates.clear()
      await applyCallAudioBitrate(pc)
      if (activeCall.callType === 'video') {
        await applyCallVideoBitrate(pc, VIDEO_BITRATE_LADDER[callVideoBitrateLevel])
      }
      if (get().callPeerConnection !== pc || !get().activeCall) return false
      const res = await apiFetch(`/chat/rooms/${activeCall.roomId}/call/offer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${get().chatToken || token}`
        },
        body: JSON.stringify({
          call_type: activeCall.callType || 'voice',
          offer_sdp: offerSdp,
          call_id: activeCall.callId,
          restart: true,
        }),
        timeoutMs: 12000,
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || json?.message || 'Call restart offer failed')
      }
      if (get().callPeerConnection !== pc || !get().activeCall) return false
      callAppliedOfferSdp = offerSdp
      activeCallIceBatcher?.flush()
      return true
    } catch (e) {
      console.warn('call ICE restart offer failed:', e)
      if (!localOfferReady && get().callPeerConnection === pc) {
        callAnswerApplied = prevAnswerApplied
        appliedCallCandidates.clear()
        prevAppliedCandidates.forEach((k) => appliedCallCandidates.add(k))
      }
      // Transient signaling failure (weak link): retry after a backoff while
      // budget remains and the connection is still down, instead of waiting
      // for a state event that may never fire again.
      callRestartInFlight = false
      const curState = get().callPeerConnection === pc
        ? resolveEffectiveCallState(pc.connectionState, pc.iceConnectionState)
        : 'closed'
      const stillDown = curState === 'failed' || curState === 'disconnected'
      // A forced rejoin offer starts from a fresh connection that may still
      // report 'new'/'connecting', so keep its normal retry budget too.
      const needsRetry = force || stillDown
      if (needsRetry && callRestartAttempts < CALL_ICE_RESTART_MAX_ATTEMPTS && get().activeCall) {
        if (callRestartTimer) clearTimeout(callRestartTimer)
        callRestartTimer = setTimeout(() => {
          callRestartTimer = null
          get().attemptCallIceRestart(reason, force)
        }, iceRestartRetryDelayMs(callRestartAttempts))
      } else if (needsRetry && (curState === 'failed' || force) && get().activeCall) {
        get().endCall({ reason: 'failed' })
      }
      return false
    } finally {
      callRestartInFlight = false
    }
  },

  // Callee-side ICE restart: answer the caller's restart offer. Reached from
  // the 'call_offer' broadcast and from the /call/state poll (offer changed),
  // both guarded so the same offer is answered exactly once per POST success.
  applyCallRestartOffer: async (offerSdp) => {
    const pc = get().callPeerConnection
    const call = get().activeCall
    const myId = get().chatUser?.id
    const token = get().chatToken
    if (!pc || !call || !offerSdp || !myId || !token || callRestartAnswerInFlight) return false
    // Only the callee answers offers; the caller created this one.
    if (String(call.callerId) === String(myId)) return false
    if (call.state !== 'active') return false

    const sameSdp = (a, b) => String(a || '').trim() === String(b || '').trim()
    const remoteAlreadyThisOffer = (callAppliedOfferSdp && sameSdp(callAppliedOfferSdp, offerSdp))
      || (pc.remoteDescription && sameSdp(pc.remoteDescription.sdp, get().sanitizeRemoteSdp(offerSdp)))
    const hasLocalAnswer = pc.localDescription?.type === 'answer'
    if (remoteAlreadyThisOffer && callRestartPostedAnswerSdp) return false

    callRestartAnswerInFlight = true
    try {
      let answerSdp
      if (remoteAlreadyThisOffer && hasLocalAnswer) {
        // A previous POST of this answer failed transiently (weak link):
        // the local description is already correct, just post it again.
        answerSdp = pc.localDescription.sdp
      } else {
        if (pc.signalingState !== 'stable') return false
        callRestartPostedAnswerSdp = null
        await pc.setRemoteDescription({ type: 'offer', sdp: get().sanitizeRemoteSdp(offerSdp) })
        if (get().callPeerConnection !== pc) return false
        callAppliedOfferSdp = offerSdp
        appliedCallCandidates.clear()
        const answer = await pc.createAnswer()
        answerSdp = applyLowDataAudioSdp(answer.sdp)
        await pc.setLocalDescription({ type: answer.type, sdp: answerSdp })
        await applyCallAudioBitrate(pc)
        if (call.callType === 'video') {
          await applyCallVideoBitrate(pc, VIDEO_BITRATE_LADDER[callVideoBitrateLevel])
        }
        if (get().callPeerConnection !== pc) return false
        for (const init of pendingCallCandidates.splice(0)) {
          try { await pc.addIceCandidate(init) } catch { /* stale candidate */ }
        }
      }
      const res = await apiFetch(`/chat/rooms/${call.roomId}/call/answer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ answer_sdp: answerSdp, call_id: call.callId, restart: true }),
        timeoutMs: 15000,
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || json?.message || 'Call restart answer failed')
      }
      if (get().callPeerConnection !== pc) return false
      callRestartPostedAnswerSdp = answerSdp
      return true
    } catch (e) {
      console.warn('apply call restart offer failed:', e)
      return false
    } finally {
      callRestartAnswerInFlight = false
    }
  },

  // Adaptive video bitrate: called with each stats sample while connected.
  // Voice is untouched (fixed low-data profile); only the video sender's
  // ceiling moves, and only when the ladder step actually changes.
  adaptCallVideoBitrate: async (metrics) => {
    const pc = get().callPeerConnection
    if (!pc || get().activeCall?.callType !== 'video') return
    const stepped = stepVideoBitrateState({
      level: callVideoBitrateLevel,
      fairStreak: callVideoFairStreak,
      goodStreak: callVideoGoodStreak,
    }, metrics || {})
    callVideoBitrateLevel = stepped.level
    callVideoFairStreak = stepped.fairStreak
    callVideoGoodStreak = stepped.goodStreak
    if (!stepped.changed) return
    await applyCallVideoBitrate(pc, VIDEO_BITRATE_LADDER[stepped.level])
  },

  // Foreground/background catch-up: wake the throttled pollers for an
  // immediate state poll, replay remote audio the OS may have paused, and
  // restart ICE when the connection died (or stayed down) while hidden.
  resumeCallTransport: () => {
    const state = get()
    if (!state.activeCall) return
    wakeCallPoll()
    wakeCallWatcher()
    if (state.callRemoteStream) {
      playRemoteCallAudio(state.callRemoteStream).catch(() => {})
    }
    const pc = state.callPeerConnection
    if (!pc) return
    if (pc.connectionState === 'failed') {
      state.attemptCallIceRestart('failed')
    } else if (pc.connectionState === 'disconnected') {
      const downFor = callDisconnectedSince ? Date.now() - callDisconnectedSince : 0
      if (!callDisconnectedSince || downFor >= CALL_ICE_DISCONNECTED_GRACE_MS) {
        state.attemptCallIceRestart('disconnected')
      }
    }
  },

  endCall: async (options = {}) => {
    const { activeCall, chatToken } = get()
    if (!activeCall) return
    const outgoing = String(activeCall.callerId) === String(get().chatUser?.id)
    const reason = typeof options?.reason === 'string' ? options.reason : null
    const fallbackOutcome = reason === 'timeout' ? (outgoing ? 'no_answer' : 'missed')
      : reason === 'failed'
      ? 'failed'
      : (outgoing ? 'cancelled' : 'declined')
    get().finishCallWithSummary(fallbackOutcome)
    const roomId = activeCall.roomId
    const callId = activeCall.callId || null
    // Tear the call down IMMEDIATELY: /call/end has taken 57-64s on a stalled
    // DB, and awaiting it kept the screen, mic and remote audio live for that
    // whole wait after the user had already hung up. cleanupCallResources()
    // also silences the ringtone/ringback and aborts the state poller.
    get().cleanupCallResources()
    set({ callHistoryFetchedAt: 0 })
    if (!chatToken || !roomId) return
    // The in-flight offer will hang up using its server-assigned ID.
    if (outgoing && activeCall._connecting && !callId) return
    // The peer still needs the row ended, so the request goes out
    // fire-and-forget with its own deadline; nothing in the UI waits for it.
    pendingEndCallRequest = postCallEnd(roomId, chatToken, callId)
      .then(() => {
        set({ callHistoryFetchedAt: 0 })
        if (sameId(get().activeRoomId, roomId)) {
          get().fetchRoomCalls(roomId).catch(() => {})
        }
      })
      .catch((e) => console.warn('end call signal error:', e))
  },

  toggleMute: () => {
    const { callIsMuted, callLocalStream } = get()
    const next = !callIsMuted
    if (callLocalStream) {
      callLocalStream.getAudioTracks().forEach((t) => { t.enabled = !next })
    }
    set({ callIsMuted: next })
  },

  setSpeakerMode: (mode) => {
    let nextMode = normalizeSpeakerMode(mode)
    if (nextMode === CALL_SPEAKER_MODES.HEADSET && !get().callHeadsetInfo?.connected) {
      nextMode = CALL_SPEAKER_MODES.EAR
    }
    const revision = ++callOutputRevision
    manualCallOutput = true
    set({ callSpeakerMode: nextMode, callIsSpeakerOn: nextMode === CALL_SPEAKER_MODES.LOUD })
    setNativeSpeakerMode(nextMode, { manual: true }).then((payload) => {
      if (revision === callOutputRevision) get().applyNativeAudioRoutesPayload(payload)
    })
  },

  toggleSpeaker: () => {
    const nextMode =
      get().callSpeakerMode === CALL_SPEAKER_MODES.LOUD
        ? CALL_SPEAKER_MODES.EAR
        : CALL_SPEAKER_MODES.LOUD
    get().setSpeakerMode(nextMode)
  },

  applyNativeAudioRoutesPayload: (payload) => {
    const state = get()
    if (!state.activeCall || typeof payload?.hasHeadset !== 'boolean') return
    const connected = payload.hasHeadset
    const type = connected && typeof payload.headsetType === 'string' ? payload.headsetType : ''
    const prev = state.callHeadsetInfo
    const patch = {}
    if (!prev || prev.connected !== connected || prev.type !== type) {
      patch.callHeadsetInfo = { connected, type }
    }
    let next = state.callSpeakerMode
    if (payload.routeManaged && Object.values(CALL_SPEAKER_MODES).includes(payload.mode)) {
      next = payload.mode
    } else if (!manualCallOutput && type === 'bluetooth') {
      // Preview automatic selection while ringing. Older APKs do not manage
      // the route and still need the explicit switch when a device connects.
      next = CALL_SPEAKER_MODES.HEADSET
    }
    if (!connected && next === CALL_SPEAKER_MODES.HEADSET) {
      next = state.activeCall.callType === 'video' ? CALL_SPEAKER_MODES.LOUD : CALL_SPEAKER_MODES.EAR
    }
    if (state.callSpeakerMode === CALL_SPEAKER_MODES.HEADSET && !connected) manualCallOutput = false
    if (next !== state.callSpeakerMode) {
      patch.callSpeakerMode = next
      patch.callIsSpeakerOn = next === CALL_SPEAKER_MODES.LOUD
      if (payload.routeManaged === undefined) setNativeSpeakerMode(next)
    }
    if (Object.keys(patch).length) set(patch)
  },

  syncNativeAudioRoutes: async () => {
    const revision = callOutputRevision
    const payload = await getNativeCallAudioRoutes()
    if (revision === callOutputRevision) get().applyNativeAudioRoutesPayload(payload)
    return payload
  },

  toggleVideoCamera: () => {
    const { activeCall, callLocalStream, callIsCameraOff } = get()
    if (activeCall?.callType !== 'video') return
    const nextOff = !callIsCameraOff
    callLocalStream?.getVideoTracks().forEach((t) => { t.enabled = !nextOff })
    set({ callIsCameraOff: nextOff })
  },

  switchCallCamera: async () => {
    if (switchingCallCamera) return { success: false, busy: true }
    const { activeCall, callLocalStream, callCameraFacing } = get()
    if (activeCall?.callType !== 'video' || !callLocalStream) {
      return { success: false, error: 'Video stream unavailable' }
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return { success: false, error: 'Camera switching is not supported' }
    }
    switchingCallCamera = true
    const prevFacing = callCameraFacing === 'environment' ? 'environment' : 'user'
    const nextFacing = prevFacing === 'user' ? 'environment' : 'user'
    const oldVideoTracks = callLocalStream.getVideoTracks()
    const generation = callStartGeneration
    const isCurrent = () => generation === callStartGeneration && Boolean(get().activeCall)
    const captureCamera = (constraints) => requestCapture(constraints, { isCurrent })

    const attachVideoTrack = async (newTrack, facing) => {
      if (!isCurrent()) {
        newTrack.stop()
        return
      }
      newTrack.enabled = !get().callIsCameraOff
      const pc = get().callPeerConnection
      if (pc) {
        const sender =
          pc.getSenders().find((s) => s.track?.kind === 'video' || oldVideoTracks.includes(s.track)) ||
          (typeof pc.getTransceivers === 'function'
            ? pc.getTransceivers().find((t) => t.receiver?.track?.kind === 'video')?.sender
            : null)
        if (sender && typeof sender.replaceTrack === 'function') {
          try {
            await sender.replaceTrack(newTrack)
          } catch (error) {
            newTrack.stop()
            throw error
          }
        }
      }
      const currentStream = get().callLocalStream
      if (!currentStream || !isCurrent()) {
        try { newTrack.stop() } catch {}
        return
      }
      newTrack.enabled = !get().callIsCameraOff
      const updatedStream = new MediaStream([...currentStream.getAudioTracks(), newTrack])
      set({ callLocalStream: updatedStream, callCameraFacing: facing })
    }

    try {
      // Release the active lens first: many Android devices cannot hold front
      // and back cameras open simultaneously.
      oldVideoTracks.forEach((t) => { try { t.stop() } catch {} })

      let newStream = null
      try {
        newStream = await captureCamera({
          audio: false,
          video: {
            facingMode: { exact: nextFacing },
            width: { ideal: 640, max: 1280 },
            height: { ideal: 480, max: 720 },
            frameRate: { ideal: 15, max: 24 },
          }
        })
      } catch (err) {
        if (isPermissionError(err) || !isCurrent()) throw err
        try {
          newStream = await captureCamera({
            audio: false,
            video: {
              facingMode: { ideal: nextFacing },
              width: { ideal: 640, max: 1280 },
              height: { ideal: 480, max: 720 },
              frameRate: { ideal: 15, max: 24 },
            }
          })
        } catch (err) {
          if (isPermissionError(err)) throw err
          newStream = null
        }
      }

      if (!isCurrent()) {
        if (newStream) newStream.getTracks().forEach((t) => { try { t.stop() } catch {} })
        return { success: false, error: 'Call ended' }
      }

      const clearDeadVideoTrack = () => {
        if (!isCurrent()) return
        const pc = get().callPeerConnection
        if (pc) {
          const sender =
            pc.getSenders().find((s) => s.track?.kind === 'video' || oldVideoTracks.includes(s.track)) ||
            (typeof pc.getTransceivers === 'function'
              ? pc.getTransceivers().find((t) => t.receiver?.track?.kind === 'video')?.sender
              : null)
          if (sender && typeof sender.replaceTrack === 'function') {
            sender.replaceTrack(null).catch(() => {})
          }
        }
        const currentStream = get().callLocalStream
        set({
          ...(currentStream ? { callLocalStream: new MediaStream(currentStream.getAudioTracks()) } : {}),
          callIsCameraOff: true,
        })
      }

      const newTrack = newStream?.getVideoTracks?.()[0] || null
      if (!newTrack) {
        // Restore previous camera if this device only has a single lens.
        let restored = false
        try {
          const fallbackStream = await captureCamera({
            audio: false,
            video: { facingMode: prevFacing }
          })
          const fallbackTrack = fallbackStream.getVideoTracks()[0]
          if (fallbackTrack) {
            await attachVideoTrack(fallbackTrack, prevFacing)
            restored = true
          }
        } catch {}
        if (!restored) clearDeadVideoTrack()
        return { success: false, error: 'Could not switch camera on this device' }
      }

      await attachVideoTrack(newTrack, nextFacing)
      return { success: true, facing: nextFacing }
    } catch (e) {
      console.warn('switch call camera error:', e)
      if (isCurrent()) {
        const pc = get().callPeerConnection
        if (pc) {
          const sender =
            pc.getSenders().find((s) => s.track?.kind === 'video' || oldVideoTracks.includes(s.track)) ||
            (typeof pc.getTransceivers === 'function'
              ? pc.getTransceivers().find((t) => t.receiver?.track?.kind === 'video')?.sender
              : null)
          if (sender && typeof sender.replaceTrack === 'function') {
            sender.replaceTrack(null).catch(() => {})
          }
        }
        const currentStream = get().callLocalStream
        set({
          ...(currentStream ? { callLocalStream: new MediaStream(currentStream.getAudioTracks()) } : {}),
          callIsCameraOff: true,
        })
      }
      return { success: false, error: 'Could not switch camera' }
    } finally {
      if (generation === callStartGeneration) switchingCallCamera = false
    }
  },

  minimizeCall: () => {
    if (get().activeCall) set({ callIsMinimized: true })
  },

  restoreCall: () => set({ callIsMinimized: false }),

  // Chrome >= M100 emits `a=extmap-allow-mixed`, which Firefox's SDP parser
  // cannot read — it rejects the WHOLE remote description with
  // "Failed to parse SessionDescription ... Invalid SDP line". The line is
  // optional to interpret, so strip it before applying a remote description.
  // Firefox's parser also rejects SPACE-separated values inside `a=ssrc`
  // lines, so `a=ssrc:<id> msid:<stream> <track>` (Chrome's style) fails with
  // the same "Invalid SDP line" error. Track association is already covered
  // by the media-level `a=msid` line, so drop those redundant lines.
  // (Cross-browser calls: e.g. a Chrome caller -> Firefox callee.)
  sanitizeRemoteSdp: (sdp) => sanitizeRemoteSdp(sdp),

  // Apply the caller's remote answer exactly once (broadcast and poll both call
  // this). Candidates parked while the answer was missing are released here.
  applyCallAnswer: async (answerSdp) => {
    const pc = get().callPeerConnection
    if (!pc || !answerSdp || callAnswerApplied) return false
    const trimmedAnswer = String(answerSdp).trim()
    // After an ICE restart offer, the server may still return the previous
    // answer_sdp until the callee posts the restart answer. Never re-apply it.
    if (callLastAppliedAnswerSdp && trimmedAnswer === callLastAppliedAnswerSdp) return false
    if (pc.signalingState && pc.signalingState !== 'have-local-offer') return false
    callAnswerApplied = true
    try {
      await pc.setRemoteDescription({ type: 'answer', sdp: get().sanitizeRemoteSdp(answerSdp) })
      callLastAppliedAnswerSdp = trimmedAnswer
    } catch (e) {
      if (get().callPeerConnection === pc) callAnswerApplied = false
      console.warn('set remote answer error:', e)
      return false
    }
    if (get().callPeerConnection !== pc) return false
    for (const init of pendingCallCandidates.splice(0)) {
      try { await pc.addIceCandidate(init) } catch { /* stale candidate */ }
    }
    return true
  },

  // Apply ICE candidates from either path, skipping duplicates by value. Before
  // the remote answer is set they are parked instead of dropped.
  applyCallIceCandidates: async (list) => {
    if (!Array.isArray(list) || !list.length) return 0
    const pc = get().callPeerConnection
    if (!pc) return 0
    let applied = 0
    for (const raw of list) {
      if (get().callPeerConnection !== pc) break
      const init = parseIceCandidate(raw)
      if (!init) continue
      if (!pc.remoteDescription) {
        const key = JSON.stringify(init)
        if (!pendingCallCandidates.some((c) => JSON.stringify(c) === key)) {
          if (pendingCallCandidates.length >= 100) pendingCallCandidates.shift()
          pendingCallCandidates.push(init)
        }
        continue
      }
      const key = typeof raw === 'string' ? raw : JSON.stringify(init)
      if (appliedCallCandidates.has(key)) continue
      if (appliedCallCandidates.size >= 400) {
        const oldest = appliedCallCandidates.values().next().value
        if (oldest !== undefined) appliedCallCandidates.delete(oldest)
      }
      appliedCallCandidates.add(key)
      try {
        await pc.addIceCandidate(init)
        applied += 1
      } catch (e) {
        // Own or stale candidates are rejected harmlessly.
      }
    }
    return applied
  },

  // Create an RTCPeerConnection with ICE + track handling wired to the store.
  createCallPeerConnection: (onTrack, onIceCandidate, onStateChange, iceServers) => {
    const pc = new RTCPeerConnection({
      iceServers: Array.isArray(iceServers) && iceServers.length ? iceServers : get()._callStunServers,
      // One ICE/DTLS transport for audio+video (the default on modern
      // browsers, stated explicitly): fewer ports/sockets to keep alive on
      // weak mobile NATs, which also keeps background calls leaner.
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    })
    pc.onicecandidate = (ev) => {
      if (ev.candidate) onIceCandidate(ev.candidate)
    }
    pc.ontrack = (ev) => {
      // Create a fresh MediaStream snapshot whenever a remote track arrives so
      // React effects re-run cleanly for video tracks delivered after audio.
      const remoteTrack = ev.track
      if (!remoteTrack) return
      const prev = get().callRemoteStream
      const nextTracks = prev ? prev.getTracks().filter((t) => t.id !== remoteTrack.id) : []
      nextTracks.push(remoteTrack)
      const rs = new MediaStream(nextTracks)
      set({ callRemoteStream: rs })
      if (typeof onTrack === 'function') onTrack(remoteTrack, rs)
    }
    const emitState = () => onStateChange(resolveEffectiveCallState(pc.connectionState, pc.iceConnectionState))
    pc.onconnectionstatechange = emitState
    pc.oniceconnectionstatechange = emitState
    return pc
  },

  // Initiate an outgoing voice/video call from the active room.
  initiateCall: async (roomId, callType = 'voice') => {
    const { chatToken, chatUser, activeRoomId } = get()
    if (!chatToken || !chatUser) return { success: false, error: 'Not signed in' }
    if (!roomId) roomId = activeRoomId
    if (!roomId) return { success: false, error: 'No room' }
    // One call at a time. Without this guard a second initiateCall replaced the
    // peer connection and local stream without cleaning the first one up,
    // leaving two live calls (and the old row active on the server). Tapping
    // call again in the same room is a no-op instead of a restart.
    const existingCall = get().activeCall
    if (existingCall) {
      if (sameId(existingCall.roomId, roomId)) return { success: true }
      return { success: false, error: 'You are already in a call' }
    }
    // Offline fast-fail: with no connectivity the offer POST can only fail,
    // so skip the optimistic ringing screen and media entirely and say so
    // plainly. navigator.onLine === false is a reliable "definitely offline"
    // signal (airplane mode / mobile data off); when it is true we proceed
    // exactly as before and the existing request-error path handles the rest.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { success: false, error: 'You are offline. Turn on mobile data or Wi-Fi to make a call.' }
    }
    const beforePreflight = callStartGeneration
    // Busy preflight (advisory): if either side is already in a live call,
    // fail right here with the server's message instead of showing the
    // ringing screen, playing ringback and prompting for the mic — the
    // sequence the offer POST would otherwise reject with 409 a few seconds
    // later. The offer itself re-checks authoritatively (a call can start
    // during this round-trip), and any preflight failure (older backend
    // without the route, slow network) falls through to the flow below.
    try {
      const busyRes = await apiFetch(`/chat/rooms/${roomId}/call/busy`, {
        headers: { Authorization: `Bearer ${chatToken}` },
        timeoutMs: 2500,
      })
      if (busyRes.ok) {
        const busyJson = await busyRes.json().catch(() => null)
        const busyData = busyJson?.data
        if (busyData?.busy) {
          return {
            success: false,
            error: busyData.reason === 'callee_busy'
              ? 'User is on another call. Please try again.'
              : (busyData.message || 'User is on another call'),
          }
        }
      }
    } catch {}
    // An incoming call, another tap or logout can win during the busy check.
    const group = (await import('./useGroupCallStore')).useGroupCallStore.getState()
    const current = get()
    if (current.activeCall) {
      return sameId(current.activeCall.roomId, roomId) && sameId(current.activeCall.callerId, chatUser.id)
        ? { success: true }
        : { success: false, error: 'You are already in a call' }
    }
    if (group.session || group.starting || group.incoming) return { success: false, error: 'A group call is in progress' }
    if (beforePreflight !== callStartGeneration || !current.chatToken || !sameId(current.chatUser?.id, chatUser.id)) {
      return { success: false, error: 'Call cancelled' }
    }
    unlockSounds()
    stopAllCallSounds()
    const startGeneration = ++callStartGeneration

    const roomConversation = get().conversations.find((c) => sameId(c.id, roomId))
    const peerName = roomConversation?.contact_name || roomConversation?.other_user?.name || null
    const peerAvatar = roomConversation?.contact_avatar || roomConversation?.other_user?.profile_image || null

    // Show the call screen on the tap itself. The mic prompt, the ICE fetch and
    // the offer round-trips used to run first, so the button looked dead for
    // 2-3 seconds before anything appeared. cleanupCallResources() clears this
    // state on every failure path.
    set({
      activeCall: {
        roomId,
        callType,
        callerId: chatUser.id,
        calleeId: null,
        state: 'ringing',
        startedAt: Date.now(),
        peerName,
        peerAvatar,
        _connecting: true
      }
    })

    // Unlock the remote-audio sink inside this tap; the peer's track arrives
    // later, when a first play() would be rejected by the iOS autoplay policy.
    unlockRemoteAudio()

    // getUserMedia must run inside the tap's user activation on iOS, so start
    // the ICE fetch and then ask for the mic without awaiting the network call
    // first (the await used to consume the gesture before the prompt).
    const iceServersPromise = get().fetchCallIceServers()

    let localStream
    try {
      localStream = await acquireCallMedia(callType === 'video', () => startGeneration === callStartGeneration)
    } catch (e) {
      iceServersPromise.catch(() => {})
      if (startGeneration !== callStartGeneration) return { success: false, error: 'Call cancelled' }
      const errorMsg = describeCallMediaError(e, callType === 'video')
      console.warn('Call media access failed:', e)
      // The ringing screen is shown optimistically before the permission
      // prompt, so a denied prompt used to leave "Calling…" on screen forever —
      // and the call watcher skips polling while a call exists, so incoming
      // calls stopped ringing too. Tear the optimistic call down.
      if (startGeneration === callStartGeneration) get().cleanupCallResources()
      return { success: false, error: errorMsg }
    }
    const iceServers = await waitForCallIce(localStream, iceServersPromise, () => startGeneration === callStartGeneration)
    // The user may have tapped end while the permission prompt / ICE fetch was
    // still pending. Continuing used to set the call up again and POST an
    // offer, ringing the peer after the caller had already cancelled.
    if (startGeneration !== callStartGeneration) {
      localStream.getTracks().forEach((t) => { try { t.stop() } catch {} })
      return { success: false, error: 'Call cancelled' }
    }
    // Mute, camera and minimize controls work during the permission prompt.
    const { callIsMuted, callIsCameraOff } = get()
    if (callIsMuted) localStream.getAudioTracks().forEach((track) => { track.enabled = false })
    if (callIsCameraOff) localStream.getVideoTracks().forEach((track) => { track.enabled = false })
    set({ callLocalStream: localStream, callCameraFacing: 'user' })
    startCallOutput(get, callType === 'video')

    // ICE gathering starts as soon as setLocalDescription() runs, which is
    // BEFORE the offer row exists on the backend. Those early candidates used
    // to be POSTed into a 404 ("No active call") and were lost, so the callee
    // never learned how to reach the caller and the call never connected.
    // Buffer them and flush once the offer has been stored.
    const pendingIceCandidates = []
    let offeredCallId
    let callReady = false
    const iceBatcher = createIceBatcher(roomId, () => get().chatToken || chatToken, () => offeredCallId)
    activeCallIceBatcher = iceBatcher
    const postIceCandidate = (candidatePayload) => {
      if (!candidatePayload) return
      if (!callReady) {
        pendingIceCandidates.push(candidatePayload)
        return
      }
      iceBatcher.add(candidatePayload)
    }

    // Creating a connection, attaching tracks, and negotiating can all fail.
    let offerSdp
    try {
      const pc = get().createCallPeerConnection(
        null,
        (candidate) => postIceCandidate(serializeIceCandidate(candidate)),
        (state) => get().handleCallPeerConnectionState(state),
        iceServers
      )
      set({ callPeerConnection: pc })
      localStream.getTracks().forEach((t) => pc.addTrack(t, localStream))
      const offer = await pc.createOffer()
      // Low-data voice profile: mono Opus with a hard bitrate ceiling.
      offerSdp = applyLowDataAudioSdp(offer.sdp)
      await pc.setLocalDescription({ type: offer.type, sdp: offerSdp })
      await applyCallAudioBitrate(pc)
      if (callType === 'video') {
        await applyCallVideoBitrate(pc, VIDEO_BITRATE_LADDER[callVideoBitrateLevel])
      }
    } catch (e) {
      if (startGeneration === callStartGeneration) get().cleanupCallResources()
      return { success: false, error: describeCallError(e, 'Could not start the call') }
    }

    // Let a just-tapped hangup land first: its row is still 'active' until the
    // request completes, and the server would reject this offer with 409.
    if (pendingEndCallRequest) {
      const ended = pendingEndCallRequest
      pendingEndCallRequest = null
      try {
        await Promise.race([ended, new Promise((r) => setTimeout(r, 3000))])
      } catch {}
    }

    if (startGeneration !== callStartGeneration) {
      return { success: false, error: 'Call cancelled' }
    }

    // Keep the offer response available after a local hangup. It carries the
    // ID needed to cancel just this call, even if another has since started.
    let settleOffer
    const offerSettled = new Promise((resolve) => { settleOffer = resolve })
    pendingEndCallRequest = offerSettled
    try {
      const res = await apiFetch(`/chat/rooms/${roomId}/call/offer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${get().chatToken || chatToken}`
        },
        body: JSON.stringify({ call_type: callType, offer_sdp: offerSdp }),
        timeoutMs: 12000,
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        if (startGeneration === callStartGeneration) get().cleanupCallResources()
        const offerBusy = res.status === 409 && /another call/i.test(json?.error || '')
        return {
          success: false,
          error: isMissingCallRoute(res, json)
            ? CALL_ROUTES_MISSING_ERROR
            : offerBusy
              ? 'User is on another call. Please try again.'
              : (json.error || 'Call offer failed')
        }
      }
      if (startGeneration !== callStartGeneration) {
        if (json.data?.call_id) {
          await postCallEnd(roomId, chatToken, json.data.call_id)
        }
        return { success: false, error: 'Call cancelled' }
      }
      // The call row now exists: release the candidates gathered while the
      // offer request was in flight.
      offeredCallId = json.data?.call_id
      callAppliedOfferSdp = offerSdp
      callReady = true
      pendingIceCandidates.splice(0).forEach(iceBatcher.add)
      iceBatcher.flush()

      set({
        activeCall: {
          roomId,
          callId: json.data?.call_id || null,
          callType,
          callerId: chatUser.id,
          calleeId: null,
          state: 'ringing',
          startedAt: Date.now(),
          peerName,
          peerAvatar,
          _connecting: false
        }
      })
      // The timer starts when the call is actually answered (pollCallState), so
      // the displayed duration excludes the ringing period.
      if (sameId(get().activeRoomId, roomId)) {
        get().fetchRoomCalls(roomId).catch(() => {})
      }
      // The poll can back off for a long time on a lost network. Give ringing
      // its own deadline, scoped to this offer, independent of HTTP success.
      outgoingRingTimer = setTimeout(() => {
        if (startGeneration === callStartGeneration && get().activeCall?.state === 'ringing') {
          toast('No answer')
          get().endCall({ reason: 'timeout' })
        }
      }, CALL_RING_TIMEOUT_MS)
      get().pollCallState(roomId, true)
      return { success: true }
    } catch (e) {
      if (startGeneration === callStartGeneration) get().cleanupCallResources()
      return { success: false, error: describeCallError(e, 'Call failed') }
    } finally {
      settleOffer()
      if (pendingEndCallRequest === offerSettled) pendingEndCallRequest = null
    }
  },

  // Answer an incoming call (callee side).
  answerCall: async () => {
    const { chatToken, chatUser, activeCall, activeRoomId } = get()
    if (!chatToken || !chatUser) return { success: false, error: 'Not signed in' }
    // The ringing call knows its own room; activeRoomId may be null or a
    // different conversation now that incoming calls are detected globally.
    const roomId = activeCall?.roomId || activeRoomId
    if (!roomId) return { success: false, error: 'No room' }
    if (!activeCall?.callId || activeCall.state !== 'ringing' || activeCall._answering || sameId(activeCall.callerId, chatUser.id)) {
      return { success: false, error: 'Call is no longer waiting for an answer' }
    }
    const generation = callStartGeneration
    const stillCurrent = () => generation === callStartGeneration && sameId(get().activeCall?.callId, activeCall.callId)
    const isVideo = activeCall.callType === 'video'
    // Guard against startCallWatcher marking the call as missed while we are
    // waiting on media permissions or the /call/answer POST.
    set({ activeCall: { ...activeCall, _answering: true } })
    // Unlock playback from the answer tap so the remote audio is audible.
    unlockRemoteAudio()
    // Same gesture unlocks the ringtone/connect tones.
    unlockSounds()
    // Answering silences the incoming ringtone immediately.
    stopAllCallSounds()
    // Ask for the mic straight from the answer tap (iOS user activation), then
    // reuse the warm track from a previous call when there is one.
    const iceServersPromise = get().fetchCallIceServers()

    let localStream
    try {
      localStream = await acquireCallMedia(isVideo, stillCurrent)
    } catch (e) {
      iceServersPromise.catch(() => {})
      if (!stillCurrent()) return { success: false, error: 'Call ended' }
      if (stillCurrent() && get().activeCall?._answering) {
        set((s) => (
          s.activeCall
            ? { activeCall: { ...s.activeCall, _answering: false } }
            : {}
        ))
      }
      return { success: false, error: describeCallMediaError(e, isVideo) }
    }
    const iceServers = await waitForCallIce(localStream, iceServersPromise, stillCurrent)
    // Respect a mute chosen while the call was still ringing: the mute button
    // is available in the incoming-call modal, and resetting it here turned
    // the microphone on the moment the user answered.
    if (!stillCurrent()) {
      localStream.getTracks().forEach((track) => track.stop())
      return { success: false, error: 'Call ended' }
    }
    const stayMuted = get().callIsMuted
    set({
      callLocalStream: localStream,
      callIsMuted: stayMuted,
      callIsCameraOff: false,
      callCameraFacing: 'user',
      callIsMinimized: false
    })
    if (stayMuted) {
      localStream.getAudioTracks().forEach((t) => { t.enabled = false })
    }
    startCallOutput(get, isVideo)

    try {
      const answerIceBatcher = createIceBatcher(roomId, () => get().chatToken || chatToken, () => activeCall.callId)
      activeCallIceBatcher = answerIceBatcher
      const pc = get().createCallPeerConnection(
        null,
        (candidate) => {
          const payload = serializeIceCandidate(candidate)
          if (!payload) return
          answerIceBatcher.add(payload)
        },
        (state) => {
          get().handleCallPeerConnectionState(state)
        },
        iceServers
      )
      set({ callPeerConnection: pc })
      localStream.getTracks().forEach((t) => pc.addTrack(t, localStream))

      // Prefer the offer captured by the call watcher; if it is missing (the
      // state update may have raced the accept click), fetch it from the
      // backend so the answer is never silently skipped.
      let offerSdp = activeCall?.offerSdp
      if (!offerSdp) {
        try {
          const res = await apiFetch(`/chat/rooms/${roomId}/call/state${activeCall.callId ? `?call_id=${encodeURIComponent(activeCall.callId)}` : ''}`, {
            headers: { Authorization: `Bearer ${get().chatToken || chatToken}` },
            timeoutMs: 8000,
          })
          const json = await res.json()
          offerSdp = json?.data?.offer_sdp || null
        } catch (e) {
          console.warn('fetch call offer fallback error:', e)
        }
      }
      if (!stillCurrent()) return { success: false, error: 'Call ended' }
      if (!offerSdp) {
        get().cleanupCallResources()
        return { success: false, error: 'Call offer not available' }
      }

      await pc.setRemoteDescription({ type: 'offer', sdp: get().sanitizeRemoteSdp(offerSdp) })
      if (!stillCurrent()) return { success: false, error: 'Call ended' }
      callAppliedOfferSdp = offerSdp
      for (const init of pendingCallCandidates.splice(0)) {
        try { await pc.addIceCandidate(init) } catch { /* stale candidate */ }
      }
      const answer = await pc.createAnswer()
      const answerSdp = applyLowDataAudioSdp(answer.sdp)
      await pc.setLocalDescription({ type: answer.type, sdp: answerSdp })
      await applyCallAudioBitrate(pc)
      if (isVideo) {
        await applyCallVideoBitrate(pc, VIDEO_BITRATE_LADDER[callVideoBitrateLevel])
      }
      if (!stillCurrent()) return { success: false, error: 'Call ended' }
      const res = await apiFetch(`/chat/rooms/${roomId}/call/answer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${get().chatToken || chatToken}`
        },
        body: JSON.stringify({ answer_sdp: answerSdp, call_id: activeCall.callId }),
        timeoutMs: 12000,
      })
      const json = await res.json()
      if (!stillCurrent()) return { success: false, error: 'Call ended' }
      if (!res.ok || !json.success) {
        get().cleanupCallResources()
        if (sameId(get().activeRoomId, roomId)) {
          get().fetchRoomCalls(roomId).catch(() => {})
        }
        return {
          success: false,
          error: isMissingCallRoute(res, json)
            ? CALL_ROUTES_MISSING_ERROR
            : (json.error || 'Call answer failed')
        }
      }

      const currentCall = get().activeCall
      set({
        activeCall: {
          ...currentCall,
          roomId,
          callId: json.data?.call_id || currentCall.callId || null,
          state: 'active',
          calleeId: chatUser.id,
          _answering: false
        },
        callHistoryFetchedAt: 0
      })
      get().startCallTimer()
      // Answered from the native lock-screen UI: keep the call screen above
      // the keyguard until cleanupCallResources() runs at hang-up.
      setNativeCallLockScreenMode(true)
      if (sameId(get().activeRoomId, roomId)) {
        get().fetchRoomCalls(roomId).catch(() => {})
      }
      get().pollCallState(roomId, false)
      return { success: true }
    } catch (e) {
      console.warn('answer call error:', e)
      if (stillCurrent()) get().cleanupCallResources()
      return { success: false, error: describeCallError(e, 'Call answer failed') }
    }
  },

  // Rejoin a live call after the app/PWA was closed or reloaded mid-call.
  // The server row is still 'active' (the peer's poll keeps the heartbeat),
  // but this device has no RTCPeerConnection, so rebuild media and force a
  // fresh ICE negotiation on the same row. The original caller re-offers; a
  // rejoining callee asks the caller to re-offer via /call/rejoin.
  rejoinCall: async () => {
    const { chatToken, chatUser, callRejoinOffer, activeCall } = get()
    if (!chatToken || !chatUser) return { success: false, error: 'Not signed in' }
    if (activeCall) return { success: false, error: 'You are already in a call' }
    const offer = callRejoinOffer
    if (!offer?.roomId || !offer.callId) return { success: false, error: 'No call to rejoin' }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { success: false, error: 'You are offline. Turn on mobile data or Wi-Fi to rejoin the call.' }
    }
    const roomId = offer.roomId
    const myId = chatUser.id
    const isCaller = sameId(offer.callerId, myId)
    const isVideo = offer.callType === 'video'
    const startGeneration = ++callStartGeneration

    set({
      activeCall: {
        roomId,
        callId: offer.callId,
        callType: offer.callType || 'voice',
        callerId: offer.callerId,
        calleeId: offer.calleeId || null,
        state: 'active',
        startedAt: offer.startedAt || Date.now(),
        peerName: offer.peerName || null,
        peerAvatar: offer.peerAvatar || null,
        _connecting: false,
        _rejoining: true
      },
      callRejoinOffer: null,
      callIsMinimized: false,
      callTimerSeconds: offer.answeredAt
        ? Math.max(0, Math.floor((Date.now() - offer.answeredAt) / 1000))
        : 0
    })
    unlockRemoteAudio()
    unlockSounds()
    stopAllCallSounds()

    const restoreOffer = () => {
      if (get().activeCall && sameId(get().activeCall.callId, offer.callId)) {
        get().cleanupCallResources()
        set({ callRejoinOffer: offer })
      }
    }

    const iceServersPromise = get().fetchCallIceServers()
    let localStream
    try {
      localStream = await acquireCallMedia(isVideo, () => startGeneration === callStartGeneration)
    } catch (e) {
      iceServersPromise.catch(() => {})
      restoreOffer()
      return { success: false, error: describeCallMediaError(e, isVideo) }
    }
    const iceServers = await waitForCallIce(localStream, iceServersPromise, () => startGeneration === callStartGeneration)
    if (startGeneration !== callStartGeneration) {
      localStream.getTracks().forEach((t) => { try { t.stop() } catch {} })
      return { success: false, error: 'Call cancelled' }
    }
    // Mute, camera and minimize controls work during the permission prompt.
    const { callIsMuted, callIsCameraOff } = get()
    if (callIsMuted) localStream.getAudioTracks().forEach((track) => { track.enabled = false })
    if (callIsCameraOff) localStream.getVideoTracks().forEach((track) => { track.enabled = false })
    set({ callLocalStream: localStream, callCameraFacing: 'user' })
    startCallOutput(get, isVideo)

    try {
      const iceBatcher = createIceBatcher(roomId, () => get().chatToken || chatToken, () => offer.callId)
      activeCallIceBatcher = iceBatcher
      const pc = get().createCallPeerConnection(
        null,
        (candidate) => {
          const payload = serializeIceCandidate(candidate)
          if (payload) iceBatcher.add(payload)
        },
        (state) => get().handleCallPeerConnectionState(state),
        iceServers
      )
      set({ callPeerConnection: pc })
      localStream.getTracks().forEach((t) => pc.addTrack(t, localStream))

      // Fresh negotiation bookkeeping. A rejoining caller ignores the old
      // answer; a rejoining callee ignores the stored old offer and waits for
      // the caller's fresh restart offer.
      callAnswerApplied = false
      callLastAppliedAnswerSdp = isCaller ? (offer.answerSdp || null) : null
      callAppliedOfferSdp = isCaller ? null : (offer.offerSdp || null)
      callRestartPostedAnswerSdp = null
      callRestartAnswerInFlight = false
      appliedCallCandidates.clear()
      pendingCallCandidates.length = 0

      get().pollCallState(roomId, isCaller)

      if (isCaller) {
        callRestartAttempts = 0
        callRestartInFlight = false
        callDisconnectedSince = 0
        clearCallRestartTimers()
        await get().attemptCallIceRestart('rejoin', true)
      } else {
        const res = await apiFetch(`/chat/rooms/${roomId}/call/rejoin`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${get().chatToken || chatToken}`
          },
          body: JSON.stringify({ call_id: offer.callId }),
          timeoutMs: 12000,
        })
        const json = await res.json().catch(() => null)
        if (res.status === 404) {
          restoreOffer()
          return { success: false, error: 'This call has already ended.' }
        }
        // A transient signaling failure still keeps the call screen; the peer
        // may also be retrying its own ICE restart.
        if (!res.ok || !json?.success) {
          console.warn('rejoin call signal failed:', json?.error || res.status)
        }
        // The broadcast has no state poll fallback like call_offer does, so
        // re-send the wake-up a couple of times if the call is still not up.
        const scheduleRejoinRetry = (attempt) => {
          if (attempt >= 2) return
          if (callRejoinRetryTimer) clearTimeout(callRejoinRetryTimer)
          callRejoinRetryTimer = setTimeout(async () => {
            callRejoinRetryTimer = null
            const state = get()
            if (!state.activeCall || !sameId(state.activeCall.callId, offer.callId)) return
            if (state.callConnectionState === 'connected') return
            try {
              const retryRes = await apiFetch(`/chat/rooms/${roomId}/call/rejoin`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${get().chatToken || chatToken}`
                },
                body: JSON.stringify({ call_id: offer.callId }),
                timeoutMs: 12000,
              })
              if (retryRes.status === 404) return
            } catch { /* next retry covers a weak link */ }
            scheduleRejoinRetry(attempt + 1)
          }, 4000)
        }
        scheduleRejoinRetry(0)
      }
      return { success: true }
    } catch (e) {
      console.warn('rejoin call error:', e)
      restoreOffer()
      return { success: false, error: describeCallError(e, 'Could not rejoin the call') }
    }
  },

  // Respond to the rejoin prompt. Default ends the server call so the peer
  // does not stay stuck on "Connecting…".
  dismissCallRejoin: async ({ endCall: shouldEnd = true } = {}) => {
    const offer = get().callRejoinOffer
    set({ callRejoinOffer: null })
    if (!offer || !shouldEnd) return { success: true }
    const token = get().chatToken
    if (!token || !offer.roomId || !offer.callId) return { success: true }
    try {
      await postCallEnd(offer.roomId, token, offer.callId)
    } catch (e) {
      console.warn('end call from rejoin prompt error:', e)
    }
    set({ callHistoryFetchedAt: 0 })
    if (sameId(get().activeRoomId, offer.roomId)) {
      get().fetchRoomCalls(offer.roomId).catch(() => {})
    }
    return { success: true }
  },

  // Long-poll the call state so the callee learns of the offer and both peers
  // stay in sync (answer / end / ICE candidates). The remote answer and ICE
  // candidates are applied exactly ONCE each — the backend returns the full
  // history on every poll, and re-applying them spams RTCPeerConnection with
  // duplicate setRemoteDescription/addIceCandidate calls.
  pollCallState: async (roomId, isCaller) => {
    const { chatToken } = get()
    if (!chatToken) return
    const callId = get().activeCall?.callId
    get().stopPollCallState()
    const abort = new AbortController()
    set({ callAbortController: abort })
    const ringingSince = Date.now()

    let didRefreshActiveCall = false
    let pollFailures = 0
    while (!abort.signal.aborted) {
      const liveToken = get().chatToken
      if (!liveToken) break
      try {
        const res = await apiFetch(`/chat/rooms/${roomId}/call/state${callId ? `?call_id=${encodeURIComponent(callId)}` : ''}`, {
          headers: { Authorization: `Bearer ${liveToken}` },
          signal: abort.signal,
          timeoutMs: 10000,
        })
        const json = await res.json().catch(() => null)
        if (abort.signal.aborted) break
        if (!res.ok || !json?.success) {
          // Transient failures must not kill the poller: stopping ends
          // heartbeats, the row goes stale mid-call, and busy-callers
          // then ring into a live call. Back off smoothly without hammering.
          pollFailures += 1
          await waitForCallPollTick(Math.min(2000 * 2 ** Math.min(pollFailures - 1, 3), CALL_POLL_MAX_BACKOFF_MS))
          continue
        }
        pollFailures = 0
        const call = json.data || {}
        const state = call.state || 'idle'

        // Only surface a fresh incoming call; after answering, the callee's
        // own activeCall (state 'active') must never be reset back to ringing.
        if (state === 'ringing' && !isCaller && !get().activeCall) {
          set({
            activeCall: {
              roomId,
              callId: call.call_id,
              callType: call.call_type || 'voice',
              callerId: call.caller_id,
              calleeId: call.callee_id || null,
              state: 'ringing',
              offerSdp: call.offer_sdp || null,
              startedAt: callEpochMs(call.started_at) || Date.now()
            }
          })
        } else if (state === 'ringing' && isCaller) {
          // No-answer guard: never ring forever, otherwise the stale 'ringing'
          // row keeps blocking new offers ("A call is already in progress").
          if (get().activeCall?.state === 'ringing' && Date.now() - ringingSince > CALL_RING_TIMEOUT_MS) {
            toast('No answer')
            await get().endCall({ reason: 'timeout' })
            break
          }
        } else if (state === 'active') {
          // The poll can outlive a call that was already cleared (cleanup
          // raced this response). Spreading a null activeCall would build a
          // roomless call: a "Call" screen whose end button posts to
          // /rooms/undefined. Nothing to update — stop the loop.
          if (!get().activeCall) break
          set((s) => ({
            activeCall: { ...s.activeCall, state: 'active', calleeId: call.callee_id || s.activeCall?.calleeId }
          }))
          // Start the duration at answer time, not at offer time.
          get().startCallTimer()
          if (!didRefreshActiveCall) {
            didRefreshActiveCall = true
            if (sameId(get().activeRoomId, roomId)) {
              get().fetchRoomCalls(roomId).catch(() => {})
            }
          }
          // Only the CALLER applies the remote answer: the callee already set
          // this SDP as its LOCAL description when it answered. The backend
          // broadcasts the answer too, so this is only the fallback path.
          if (call.answer_sdp && isCaller) {
            await get().applyCallAnswer(call.answer_sdp)
            if (abort.signal.aborted) break
          }
          // Callee fallback for an ICE-restart offer (the broadcast is the fast
          // path): a changed offer_sdp on an active call means the caller is
          // renegotiating after a network drop. Re-answering is guarded inside
          // applyCallRestartOffer, so a normal poll never triggers it.
          if (!isCaller && call.offer_sdp && get().callPeerConnection
            && String(call.offer_sdp) !== String(callAppliedOfferSdp || '')) {
            await get().applyCallRestartOffer(call.offer_sdp)
            if (abort.signal.aborted) break
          }
          // Candidates arrive by broadcast AND in this poll; the helper dedupes.
          await get().applyCallIceCandidates(call.candidates)
        } else if (state === 'ended' || state === 'idle') {
          // The row is closed: show the summary (completed / no answer / missed /
          // declined / cancelled) before the call screen disappears.
          const current = get().activeCall
          const resolvedOutcome = resolveEndedCallOutcome({
            serverCall: call,
            currentCall: current,
            myUserId: get().chatUser?.id
          })
          get().finishCallWithSummary(resolvedOutcome)
          get().cleanupCallResources()
          set({ callHistoryFetchedAt: 0 })
          if (sameId(get().activeRoomId, roomId)) {
            get().fetchRoomCalls(roomId).catch(() => {})
          }
          break
        }

        await waitForCallPollTick(callStatePollDelayMs({
          serverState: state,
          connectionState: get().callConnectionState,
        }))
      } catch (e) {
        if (abort.signal.aborted) break
        pollFailures += 1
        console.warn('poll call state error:', e)
        await waitForCallPollTick(Math.min(2000 * 2 ** Math.min(pollFailures - 1, 3), CALL_POLL_MAX_BACKOFF_MS))
      }
    }
  },

  stopPollCallState: () => {
    const { callAbortController } = get()
    if (callAbortController) {
      try { callAbortController.abort() } catch {}
      set({ callAbortController: null })
    }
  },

  // ── Location sharing ────────────────────────────────────────────────────
  // One-time location rides the normal encrypted message pipeline. Live
  // sharing anchors one 'live_location' message, then the publisher timer
  // (module scope above) relays fresh fixes to the session endpoints.
  shareCurrentLocation: async (roomId, options = {}) => {
    const targetRoomId = roomId || get().activeRoomId
    if (!targetRoomId) return { success: false, error: 'Open a chat first' }
    const { signal, onProgress } = options || {}
    let position
    try {
      position = await getCurrentLocation({ signal, onProgress })
    } catch (e) {
      if (e?.code === 'cancelled' || signal?.aborted) {
        return { success: false, cancelled: true, error: '' }
      }
      return { success: false, denied: e?.code === 'denied', error: e?.message || LOCATION_ERROR_MESSAGES.unavailable }
    }
    if (signal?.aborted) return { success: false, cancelled: true, error: '' }
    const payload = buildLocationPayload(position)
    if (!payload) return { success: false, error: LOCATION_ERROR_MESSAGES.unavailable }
    onProgress?.('sending')
    return get().sendRoomMessage(targetRoomId, payload, null, 'location')
  },

  startLiveLocation: async (roomId, durationMin, options = {}) => {
    const targetRoomId = roomId || get().activeRoomId
    const userId = get().chatUser?.id
    const token = get().chatToken
    if (!targetRoomId || !userId || !token) return { success: false, error: 'Open a chat first' }
    const { signal, onProgress } = options || {}
    const previousSession = get().liveLocation

    // Acquire a fresh fix before touching any running share so a denied
    // permission, timeout, or cancel never kills the existing live session.
    let position
    try {
      position = await getCurrentLocation({ signal, onProgress })
    } catch (e) {
      if (e?.code === 'cancelled' || signal?.aborted) {
        return { success: false, cancelled: true, error: '' }
      }
      return { success: false, denied: e?.code === 'denied', error: e?.message || LOCATION_ERROR_MESSAGES.unavailable }
    }
    if (signal?.aborted) return { success: false, cancelled: true, error: '' }
    onProgress?.('sending')
    const sessionId = `ll_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
    let startJson = null
    try {
      const res = await apiFetch(`/chat/rooms/${targetRoomId}/live-location/start`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: sessionId,
          lat: position.lat,
          lng: position.lng,
          accuracy: position.accuracy,
          duration_min: durationMin,
        }),
        timeoutMs: 15000,
      })
      startJson = await res.json().catch(() => null)
      if (!res.ok || !startJson?.success) {
        return { success: false, error: startJson?.error || 'Could not start live location' }
      }
    } catch {
      return { success: false, error: 'Could not start live location. Check your connection and try again.' }
    }
    const stopOnServer = (sid = sessionId, rid = targetRoomId) => {
      apiFetch(`/chat/rooms/${rid}/live-location/stop`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sid }),
        timeoutMs: 10000,
      }).catch(() => {})
    }
    if (signal?.aborted) {
      stopOnServer()
      return { success: false, cancelled: true, error: '' }
    }
    const serverExpiresAt = Number(startJson?.data?.expires_at)
    const expiresAt = Number.isFinite(serverExpiresAt) && serverExpiresAt > 0
      ? serverExpiresAt * 1000
      : Date.now() + Number(durationMin) * 60000
    const payload = buildLiveLocationPayload({
      sessionId,
      lat: position.lat,
      lng: position.lng,
      accuracy: position.accuracy,
      durationMin,
      expiresAt,
    })
    if (!payload) {
      stopOnServer()
      return { success: false, error: LOCATION_ERROR_MESSAGES.unavailable }
    }
    const sendRes = await get().sendRoomMessage(targetRoomId, payload, null, 'live_location')
    if (!sendRes?.success) {
      // No anchor bubble reached the room: end the session so no orphan
      // coordinates linger server-side with nobody watching them.
      stopOnServer()
      return { success: false, error: sendRes?.error || 'Could not send live location' }
    }
    if (!sameId(get().chatUser?.id, userId)) {
      stopOnServer()
      return { success: false, error: 'Account changed. Check your account before sharing again.' }
    }
    // Same-room superseding is atomic in /live-location/start; stop a
    // previous session in a different room so only one share stays active.
    if (previousSession && previousSession.sessionId !== sessionId && !sameId(previousSession.roomId, targetRoomId) && sameId(previousSession.userId, userId)) {
      stopOnServer(previousSession.sessionId, previousSession.roomId)
    }
    set({ liveLocation: { sessionId, roomId: targetRoomId, userId, expiresAt } })
    startLiveLocationTimer(get, set)
    return { success: true, sessionId }
  },

  stopLiveLocation: () => {
    const session = get().liveLocation
    clearLiveLocationTimer()
    if (session) set({ liveLocation: null })
    if (!session) return
    const token = get().chatToken
    if (token && sameId(get().chatUser?.id, session.userId)) {
      apiFetch(`/chat/rooms/${session.roomId}/live-location/stop`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: session.sessionId }),
        timeoutMs: 10000,
      }).catch(() => {})
    }
  },

  // Participant-gated read for the live bubble's poll. Null on any failure —
  // the bubble keeps showing its last known fix instead of erroring.
  fetchLiveLocationState: async (roomId, sessionId) => {
    const token = get().chatToken
    if (!token || !roomId || !sessionId) return null
    try {
      const res = await apiFetch(
        `/chat/rooms/${roomId}/live-location/state?session_id=${encodeURIComponent(sessionId)}`,
        { headers: { Authorization: `Bearer ${token}` }, timeoutMs: 10000 },
      )
      const json = await res.json().catch(() => null)
      return res.ok && json?.success ? json.data : null
    } catch {
      return null
    }
  },

  // ── Direct-chat (1:1) polls ───────────────────────────────────────────────
  // Parallel to group polls (which ride groupDetails): direct rooms use
  // their own endpoints/table. Payload stays encrypted with the room's
  // normal message encryption; the server only sees counts.
  fetchDirectPoll: async (roomId) => {
    const token = get().chatToken
    const targetRoomId = roomId || get().activeRoomId
    if (!token || !targetRoomId) return null
    try {
      const res = await apiFetch(`/chat/rooms/${targetRoomId}/poll/state`, {
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 15000,
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) return null
      const poll = json.data?.poll || null
      set({ directPoll: { roomId: targetRoomId, poll } })
      return poll
    } catch {
      return null
    }
  },

  createDirectPoll: async (roomId, question, options, hours) => {
    const targetRoomId = roomId || get().activeRoomId
    const token = get().chatToken
    if (!targetRoomId || !token) return { success: false, error: 'Open a chat first' }
    try {
      const conv = (sameId(get().activeRoomId, targetRoomId) ? get().activeConversation : null)
        || (get().conversations || []).find((c) => sameId(c.id, targetRoomId))
        || null
      const identityNeedsPassphrase = Boolean(get().identityNeedsPassphrase)
      const identity = get().identityKeypair
        || (identityNeedsPassphrase ? null : await ensureLocalIdentity(get, set))
      const { payload, size } = await encryptDirectPollPayload({
        roomId: targetRoomId, conv, identity, identityNeedsPassphrase, question, options,
      })
      const res = await apiFetch(`/chat/rooms/${targetRoomId}/poll/start`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload, size, hours }),
        timeoutMs: 20000,
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) return { success: false, error: json?.error || 'Could not start this poll' }
      await get().fetchDirectPoll(targetRoomId)
      return { success: true }
    } catch (e) {
      return { success: false, error: e?.message || 'Could not start this poll' }
    }
  },

  voteDirectPoll: async (choice) => {
    const current = get().directPoll
    const token = get().chatToken
    if (!current?.poll || !token) return { success: false, error: 'No active poll' }
    try {
      const res = await apiFetch(`/chat/rooms/${current.roomId}/poll/vote`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ poll_id: current.poll.id, choice }),
        timeoutMs: 15000,
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) return { success: false, error: json?.error || 'Could not record your vote' }
      await get().fetchDirectPoll(current.roomId)
      return { success: true }
    } catch {
      return { success: false, error: 'Could not record your vote' }
    }
  },

  closeDirectPoll: async () => {
    const current = get().directPoll
    const token = get().chatToken
    if (!current?.poll || !token) return { success: false, error: 'No active poll' }
    try {
      const res = await apiFetch(`/chat/rooms/${current.roomId}/poll/close`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ poll_id: current.poll.id }),
        timeoutMs: 15000,
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) return { success: false, error: json?.error || 'Could not end this poll' }
      await get().fetchDirectPoll(current.roomId)
      return { success: true }
    } catch {
      return { success: false, error: 'Could not end this poll' }
    }
  },

  isViewOnceConsumed: (messageId) => isVoConsumedLocally(get().chatUser?.id, messageId),

  markViewOnceConsumedLocally: (roomId, messageId) => {
    markVoConsumedEverywhere(set, get().chatUser?.id, roomId, messageId)
  },

  // Receiver viewed a view-once photo/video: lock it locally IMMEDIATELY
  // (preventing double-open on rapid taps, stale polls, or reloads) and burn
  // it server-side with bounded retry + keepalive so transient blips never
  // leave the file viewable a second time.
  consumeViewOnceMessage: async (roomId, messageId) => {
    const uid = get().chatUser?.id
    const token = get().chatToken
    if (!roomId || !messageId) return { success: false }
    // Optimistically lock BEFORE any network await so a second tap or reload
    // can never reopen this message even if the server POST is slow or fails.
    markVoConsumedEverywhere(set, uid, roomId, messageId)
    if (!token) return { success: false }
    const dedupeKey = `${roomId}:${messageId}`
    if (viewOnceConsumeInFlight.has(dedupeKey)) {
      return viewOnceConsumeInFlight.get(dedupeKey)
    }
    const task = (async () => {
      const delays = [0, 1000, 2500]
      let lastError = null
      for (let attempt = 0; attempt < delays.length; attempt += 1) {
        if (delays[attempt]) await new Promise((r) => setTimeout(r, delays[attempt]))
        const liveToken = get().chatToken
        if (!liveToken) break
        try {
          const res = await apiFetch(`/chat/rooms/${roomId}/messages/${messageId}/view-once-consume`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${liveToken}` },
            keepalive: true,
            timeoutMs: 15000,
          })
          const json = await res.json().catch(() => null)
          if (res.ok && json?.success) {
            markVoConsumedEverywhere(set, uid, roomId, messageId)
            return { success: true }
          }
          // Non-retryable client errors (already deleted, not recipient, etc.)
          if (res.status >= 400 && res.status < 500 && res.status !== 429) {
            return { success: false, error: json?.error }
          }
          lastError = json?.error || null
        } catch {
          lastError = 'Network error'
        }
      }
      return { success: false, error: lastError }
    })()
    viewOnceConsumeInFlight.set(dedupeKey, task)
    try {
      return await task
    } finally {
      if (viewOnceConsumeInFlight.get(dedupeKey) === task) {
        viewOnceConsumeInFlight.delete(dedupeKey)
      }
    }
  },

  // Native full-screen call screen / notification action lands here through
  // jdlxchat://call/<id>?action=answer|decline. The app may have been killed,
  // so fetch the ringing offer fresh instead of relying on in-memory state.
  handleCallDeepLink: async (callId, action = 'ring', callKind = null) => {
    const token = get().chatToken
    if (!token) {
      setNativeCallLockScreenMode(false)
      return { success: false, error: 'Not signed in' }
    }

    if (!callId || !['ring', 'open', 'answer', 'decline'].includes(action)) {
      if (!get().activeCall) setNativeCallLockScreenMode(false)
      return { success: false, error: 'Invalid call action.' }
    }
    const generation = callStartGeneration
    const owner = get().chatUser?.id
    const actionKey = `${callKind || 'unknown'}:${callId}:${action}`
    if (get().callDeepLinkHandled === actionKey) return { success: true }
    const conflicts = () => {
      const active = get().activeCall
      return active && (active.state !== 'ringing' || active._answering || !sameId(active.callId, callId) || sameId(active.callerId, owner))
    }
    if (conflicts()) return { success: true }
    const stale = () => generation !== callStartGeneration || !get().chatToken ||
      !sameId(get().chatUser?.id, owner) || get().callDeepLinkHandled !== actionKey || conflicts()
    set({ callDeepLinkHandled: actionKey })

    try {
      const res = await apiFetch('/chat/calls/incoming', {
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 10000,
      })
      const json = await res.json()
      if (stale()) return { success: true }
      const { useGroupCallStore } = await import('./useGroupCallStore')
      if (stale()) return { success: true }
      const groupStore = useGroupCallStore.getState()
      if (groupStore.starting || groupStore.session) {
        set({ callDeepLinkHandled: null })
        return { success: true }
      }
      const call = res.ok && json?.success ? json.data : null
      const groupInvite = (Array.isArray(call?.group_calls) ? call.group_calls : [])
        .find((g) => !callId || String(g.group_call_id) === String(callId))
      if (groupInvite && !get().activeCall && callKind !== 'direct' && (callKind === 'group' || !sameId(call.call_id, callId))) {
        try {
          set({ callDeepLinkHandled: null })
          if (action === 'decline') {
            await groupStore.declineGroupInvite(groupInvite)
            setNativeCallLockScreenMode(false)
            return { success: true }
          }
          if (action === 'ring' || action === 'open') {
            groupStore.noteGroupInvites([groupInvite])
            return { success: true }
          }
          const result = await groupStore.acceptGroupInvite(groupInvite)
          if (!result?.success && !get().activeCall) setNativeCallLockScreenMode(false)
          return result
        } catch {
          if (!get().activeCall) setNativeCallLockScreenMode(false)
          return { success: false, error: 'Group call could not be handled' }
        }
      }
      if (callKind === 'group' || !res.ok || !json.success || call?.state !== 'ringing') {
        set({ callDeepLinkHandled: null })
        setNativeCallLockScreenMode(false)
        return { success: false, error: 'This call is no longer ringing.' }
      }
      if (!sameId(call.call_id, callId) || sameId(call.caller_id, owner) || !call.room_id) {
        set({ callDeepLinkHandled: null })
        setNativeCallLockScreenMode(false)
        return { success: false, error: 'This call is no longer available.' }
      }

      if (groupStore.incoming) groupStore.noteGroupInvites([])
      set({
        activeCall: {
          roomId: call.room_id,
          callId: call.call_id,
          callType: call.call_type || 'voice',
          callerId: call.caller_id,
          calleeId: call.callee_id || get().chatUser?.id || null,
          state: 'ringing',
          offerSdp: call.offer_sdp || null,
          startedAt: callEpochMs(call.started_at) || Date.now(),
          peerName: call.caller_name || call.caller_username || 'Incoming call',
          peerAvatar: call.caller_avatar || null
        }
      })

      if (action === 'decline') {
        await get().endCall()
        return { success: true }
      }
      if (action === 'ring' || action === 'open') {
        return { success: true }
      }

      const result = await get().answerCall()
      if (!result?.success) {
        // Lock-screen cold start can fail the deep-link answer without a
        // user gesture (media permission prompt over the keyguard). When
        // the call is STILL ringing, keep the ringing state, the dedupe
        // key and lock-screen mode so the in-app ringing modal stays up
        // for a manual Accept tap (a real gesture, permission succeeds).
        // Only a call that is genuinely gone resets the deep-link state.
        const stillRinging = get().activeCall?.state === 'ringing'
          && sameId(get().activeCall?.callId, call.call_id)
        if (!stillRinging) {
          set({ callDeepLinkHandled: null })
          setNativeCallLockScreenMode(false)
        }
      }
      return result
    } catch (e) {
      if (stale()) return { success: true }
      console.warn('call deep link error:', e)
      set({ callDeepLinkHandled: null })
      setNativeCallLockScreenMode(false)
      return { success: false, error: 'Could not open the call.' }
    }
  },

  // Passive watcher for the OPEN room: lets the callee learn about an incoming
  // call without being the one who started polling (the caller's poller only
  // exists after initiateCall runs). Cheap GET poll — the endpoint has no rate
  // limit — and it pauses itself automatically while a call is in progress,
  // resuming (and watching for the NEXT call) once that call ends.
  startCallWatcher: async () => {
    const prev = get().callWatchAbortController
    if (prev) {
      try { prev.abort() } catch {}
    }
    // Keep watching after a remount during a call. The loop pauses until idle.
    const abort = new AbortController()
    set({ callWatchAbortController: abort })

    // Consecutive failed polls, used to back off instead of hammering a sick
    // backend. Reset on the first good response.
    let watchFailures = 0

    while (!abort.signal.aborted) {
      const currentCall = get().activeCall
      // Skip polling only while an outgoing ring or an active call is running
      // (their own poller is in charge). A ringing INCOMING call keeps polling
      // so a caller hang-up dismisses the modal instead of ringing for 45s.
      const isIncomingRing = currentCall
        && currentCall.state === 'ringing'
        && !currentCall._answering
        && !sameId(currentCall.callerId, get().chatUser?.id)
      if (currentCall && !isIncomingRing) {
        await waitForCallWatcherTick(1000)
        continue
      }
      if (!get().chatToken) break
      // Do not hammer the backend while the tab/app is in the background.
      if (typeof document !== 'undefined' && document.hidden) {
        await waitForCallWatcherTick(CALL_WATCH_HIDDEN_MS)
        continue
      }
      try {
        // Global lookup: a ringing call from ANY chat must surface, not just
        // one whose conversation happens to be open.
        const res = await apiFetch('/chat/calls/incoming', {
          headers: { Authorization: `Bearer ${get().chatToken}` },
          signal: abort.signal,
          // A stalled poll (production saw 62s) used to hang the watcher for
          // good: no poll, no ring, no recovery until reload. Give it a
          // deadline so the loop can retry; the caller's abort still stops it.
          timeoutMs: 10000
        })
        // Auth is the ONLY fatal answer: a dead/expired token cannot be fixed
        // by polling again. Everything else (500, 502, 429, a proxy error page
        // that is not even JSON) is transient — breaking on it used to kill
        // incoming calls for the rest of the session after one bad response.
        if (res.status === 403 || (res.status === 401 && !get().chatToken)) break
        const json = await res.json().catch(() => null)
        if (abort.signal.aborted || currentCall !== get().activeCall) continue
        if (!res.ok || !json || !json.success) {
          watchFailures += 1
          const backoff = Math.min(CALL_WATCH_IDLE_MS * 2 ** watchFailures, 30000)
          console.warn('call watcher transient failure:', res.status, 'retrying in', backoff)
          await waitForCallWatcherTick(backoff)
          continue
        }
        watchFailures = 0
        const call = json.data || {}
        // Always sync group invites (including empty arrays) so cancelled or
        // expired invites clear the ringing overlay and stop the ringtone.
        const { useGroupCallStore } = await import('./useGroupCallStore')
        if (abort.signal.aborted || currentCall !== get().activeCall) continue
        const group = useGroupCallStore.getState()
        if (group.starting || group.session) {
          await waitForCallWatcherTick(CALL_WATCH_IDLE_MS)
          continue
        }
        // Never stack a second ringing surface over a direct call.
        group.noteGroupInvites(call.state === 'ringing' || currentCall ? [] : call.group_calls || [])

        if (
          call.state === 'ringing'
          && !sameId(call.caller_id, get().chatUser?.id)
          && !get().activeCall
        ) {
          set({
            callRejoinOffer: null,
            activeCall: {
              roomId: call.room_id,
              callId: call.call_id,
              callType: call.call_type || 'voice',
              callerId: call.caller_id,
              calleeId: call.callee_id || get().chatUser?.id || null,
              state: 'ringing',
              offerSdp: call.offer_sdp || null,
              startedAt: callEpochMs(call.started_at) || Date.now(),
              peerName: call.caller_name || call.caller_username || 'Incoming call',
              peerAvatar: call.caller_avatar || null
            }
          })
          if (sameId(get().activeRoomId, call.room_id)) {
            get().fetchRoomCalls(call.room_id).catch(() => {})
          }
        } else if (
          get().activeCall?.state === 'ringing'
          && !get().activeCall?._answering
          && !sameId(get().activeCall?.callerId, get().chatUser?.id)
          && call.state !== 'ringing'
        ) {
          // The caller hung up (or the offer expired) before we answered.
          const endedRoomId = get().activeCall?.roomId
          get().finishCallWithSummary('missed')
          get().cleanupCallResources()
          set({ callHistoryFetchedAt: 0 })
          if (endedRoomId && sameId(get().activeRoomId, endedRoomId)) {
            get().fetchRoomCalls(endedRoomId).catch(() => {})
          }
        } else if (call.state === 'active' && call.call_id && !get().activeCall) {
          // App/PWA reopened during a live call: the in-memory call is gone,
          // but the server row is still active because the peer keeps it
          // alive. Surface a rejoin prompt instead of staying silent.
          const myId = get().chatUser?.id
          const isParticipant = sameId(call.caller_id, myId) || sameId(call.callee_id, myId)
          const existingOffer = get().callRejoinOffer
          if (isParticipant && (!existingOffer || !sameId(existingOffer.callId, call.call_id))) {
            const startedMs = callEpochMs(call.started_at)
            const answeredMs = callEpochMs(call.answered_at)
            set({
              callRejoinOffer: {
                callId: call.call_id,
                roomId: call.room_id,
                callType: call.call_type || 'voice',
                callerId: call.caller_id,
                calleeId: call.callee_id || null,
                startedAt: startedMs || Date.now(),
                answeredAt: answeredMs,
                offerSdp: call.offer_sdp || null,
                answerSdp: call.answer_sdp || null,
                peerName: call.caller_name || call.caller_username || null,
                peerAvatar: call.caller_avatar || null
              }
            })
          }
        } else if (get().callRejoinOffer && call.state !== 'active') {
          set({ callRejoinOffer: null })
        }
        await waitForCallWatcherTick(CALL_WATCH_IDLE_MS)
      } catch (e) {
        // Only OUR abort stops the watcher. A timeout abort also surfaces as
        // AbortError, and breaking on it would end incoming calls for the rest
        // of the session after one slow poll.
        if (abort.signal.aborted) break
        console.warn('call watcher error:', e)
        await new Promise((r) => setTimeout(r, 3000))
      }
    }
    if (get().callWatchAbortController === abort) set({ callWatchAbortController: null })
  },

  stopCallWatcher: () => {
    const { callWatchAbortController } = get()
    if (callWatchAbortController) {
      try { callWatchAbortController.abort() } catch {}
      set({ callWatchAbortController: null })
    }
  },

  wakeIncomingCallWatcher: () => {
    wakeCallWatcher()
  },

  // Clears ONLY the conversation the user is actually looking at. There is no
  // legacy /chat/clear fallback any more: that endpoint could resolve a DM
  // room from user_id and delete the history for both participants.
  clearChatHistory: async (targetRoomId, { clearMemories = false, deleteFromList = false } = {}) => {
    const token = get().chatToken
    // Resolve the room once: explicit id from the caller, or the conversation
    // currently open (the profile-drawer "Clear Messages" button calls this
    // without an id). Room scope mirrors the backend endpoint:
    // POST /chat/rooms/<room_id>/clear.
    const uid = get().chatUser?.id
    const roomId = targetRoomId || get().activeRoomId
    if (!token || !roomId || roomId === 'jdlx-team') return false
    try {
      const res = await apiFetch(`/chat/rooms/${roomId}/clear`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ clear_memories: Boolean(clearMemories), delete_from_list: Boolean(deleteFromList) }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !sameId(get().chatUser?.id, uid)) return false

      const serverClearedUpto = Number(json?.data?.cleared_upto_id) || 0
      const key = String(roomId)
      clearPendingMedia(roomId)
      roomMessagesInFlightByRoom.delete(key)
      roomMessagesQueuedByRoom.delete(key)
      roomCallsInFlightByRoom.delete(key)
      roomCallsQueuedByRoom.delete(key)

      if (sameId(get().activeRoomId, roomId)) {
        olderMessagesRequestVersion++
        set({ messages: [], messagesHasMore: false, messagesLoading: false, loadingOlderMessages: false, messagesError: null, roomCalls: [], peerLastReadId: 0, peerLastDeliveredId: 0 })
      }
      if (uid && roomId) {
        clearRoomSyncState(uid, roomId)
        setCachedMessages(uid, roomId, [])
        void removeHistory(uid, roomId, { through: serverClearedUpto || Infinity })
        try {
          localStorage.removeItem(`jdlx_chat_delivered_${uid}_${roomId}`)
        } catch {
          /* ignore storage failure */
        }
      }
      set((state) => {
        const nextReactions = { ...(state.lastReactionByRoom || {}) }
        const nextPending = { ...(state.pendingSendByRoom || {}) }
        delete nextReactions[key]
        delete nextPending[key]
        return {
          lastReactionByRoom: nextReactions,
          pendingSendByRoom: nextPending,
          clearedUptoByRoom: serverClearedUpto > 0
          ? { ...(state.clearedUptoByRoom || {}), [key]: Math.max(Number(state.clearedUptoByRoom?.[key] || 0), serverClearedUpto) }
          : state.clearedUptoByRoom,
        conversations: (Array.isArray(state.conversations) ? state.conversations : []).map((c) =>
          sameId(c.id, roomId)
            ? {
                ...c,
                last_message: '',
                last_message_user_id: null,
                last_message_type: 'text',
                last_message_is_read: false,
                unread_count: 0,
                cleared_upto_id: Math.max(Number(c.cleared_upto_id || 0), serverClearedUpto),
              }
            : c
        ),
        activeConversation: state.activeConversation && sameId(state.activeConversation.id, roomId)
          ? {
              ...state.activeConversation,
              last_message: '',
              last_message_user_id: null,
              last_message_type: 'text',
              last_message_is_read: false,
              unread_count: 0,
              cleared_upto_id: Math.max(Number(state.activeConversation.cleared_upto_id || 0), serverClearedUpto),
            }
          : state.activeConversation,
        notifications: (Array.isArray(state.notifications) ? state.notifications : []).filter(
          (n) => !(sameId(n?.room_id, roomId) && !n?.is_team_update)
        ),
        callHistory: (Array.isArray(state.callHistory) ? state.callHistory : []).filter(
          (entry) => !sameId(entry?.room_id, roomId)
        ),
        callHistoryFetchedAt: 0,
        ...(clearMemories
          ? {
              memories: (Array.isArray(state.memories) ? state.memories : []).filter(
                (mem) => !sameId(mem?.room_id, roomId)
              ),
            }
          : {}),
        }
      })
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('jdlx:chat-room-cleared', {
          detail: { roomId, uid, clearMemories: Boolean(clearMemories) },
        }))
      }
      get().fetchConversations()
      get().fetchNotifications()
      get().fetchUnreadCount()
      if (get().callHistoryOpen) {
        get().fetchCallHistory({ force: true })
      }
      if (clearMemories) {
        get().fetchMemories()
      }
      return true
    } catch (e) {
      console.warn('Clear chat error:', e)
      return false
    }
  },

  // ── Innovation Order 1 Actions (Feature Flags, Analytics, Mood, Reconnect, Privacy Shield) ──
  fetchFeatureFlags: () => {
    if (featureFlagsInFlight) return featureFlagsInFlight
    featureFlagsInFlight = (async () => {
      try {
        const res = await apiFetch('/chat/features', { timeoutMs: 10000, cache: 'no-store' })
        const json = await res.json().catch(() => null)
        if (res.ok && json?.success && json.data?.flags) {
          set({ featureFlags: { ...get().featureFlags, ...json.data.flags }, featureFlagStatus: 'ready' })
          return json.data.flags
        }
      } catch {
        /* keep the last known flags on a connection failure */
      }
      set({ featureFlagStatus: 'error' })
      return get().featureFlags
    })().finally(() => { featureFlagsInFlight = null })
    set({ featureFlagStatus: 'loading' })
    return featureFlagsInFlight
  },

  trackInnovationEvent: async (featureKey, eventName) => {
    if (!get().chatToken) return
    try {
      await apiFetch('/chat/analytics/event', {
        method: 'POST',
        headers: { 'X-JDLX-Platform': getClientPlatform() },
        body: JSON.stringify({
          feature_key: featureKey,
          event_name: eventName,
          platform: getClientPlatform(),
        }),
        timeoutMs: 8000,
      })
    } catch {
      /* best-effort aggregate telemetry */
    }
  },

  ...createMoodActions(set, get, apiFetch, getClientPlatform),

  sendMoodQuickReply: async (targetUserId, responseKey) => {
    const token = get().chatToken
    if (!token) return { success: false, error: 'Not authenticated' }
    try {
      const res = await apiFetch(`/chat/mood/${targetUserId}/quick-reply`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        body: JSON.stringify({ response_key: responseKey, platform: getClientPlatform() }),
      })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.success) return { success: true }
      return { success: false, error: json?.message || json?.error || 'Could not send quick reply' }
    } catch (e) {
      return { success: false, error: e?.message || 'Network error' }
    }
  },

  fetchReconnectState: async ({ includeAll = false } = {}) => {
    const token = get().chatToken
    if (!token) return
    const version = ++reconnectRequestVersion
    try {
      const res = await apiFetch('/chat/reconnect/suggestions' + (includeAll ? '?include_all=1' : ''), {
        headers: { Authorization: `Bearer ${token}` },
      })
      const json = await res.json().catch(() => null)
      if (get().chatToken !== token || version !== reconnectRequestVersion) return
      if (res.status === 403) {
        set({ reconnectSuggestions: [], reconnectOpenedRoomId: null, reconnectMutedRooms: [] })
        return
      }
      if (res.ok && json?.success && json.data) {
        const { suggestions, recent_suggestions: recent, rooms, settings } = json.data
        const cards = settings?.enabled === false ? [] : [...(recent || []), ...(suggestions || [])]
        const opened = get().reconnectOpenedRoomId
        set({
          reconnectSuggestions: cards,
          reconnectOpenedRoomId: cards.some((s) => sameId(s.room_id, opened)) ? opened : null,
          reconnectSettings: settings || get().reconnectSettings,
          ...(Array.isArray(rooms) ? { reconnectMutedRooms: rooms.filter((r) => r.muted) } : {}),
          reconnectInQuietHours: Boolean(json.data.in_quiet_hours),
        })
      }
    } catch (e) {
      console.warn('Reconnect fetch error:', e)
    }
  },

  updateReconnectSettings: async (payload) => {
    const token = get().chatToken
    if (!token) return { success: false, error: 'Not authenticated' }
    try {
      const res = await apiFetch('/chat/reconnect/settings', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        body: JSON.stringify({ ...payload, platform: getClientPlatform() }),
      })
      const json = await res.json().catch(() => null)
      if (token !== get().chatToken) return { success: false, error: 'Session changed' }
      if (res.ok && json?.success) {
        reconnectRequestVersion++
        set({
          reconnectSettings: json.data?.settings || get().reconnectSettings,
          ...(!payload.enabled ? { reconnectSuggestions: [], reconnectOpenedRoomId: null } : {}),
        })
        get().fetchReconnectState()
        return { success: true }
      }
      return { success: false, error: json?.message || json?.error || 'Could not save settings' }
    } catch (e) {
      return { success: false, error: e?.message || 'Network error' }
    }
  },

  snoozeReconnectRoom: async (roomId, days = 1) => {
    const token = get().chatToken
    if (!token || !roomId) return false
    try {
      const res = await apiFetch(`/chat/reconnect/rooms/${roomId}/snooze`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        body: JSON.stringify({ days, platform: getClientPlatform() }),
      })
      if (res.ok && token === get().chatToken) {
        removeReconnectSuggestion(set, roomId)
        return true
      }
    } catch {
      /* ignore */
    }
    return false
  },

  dismissReconnectRoom: async (roomId) => {
    const token = get().chatToken
    if (!token || !roomId) return false
    try {
      const res = await apiFetch(`/chat/reconnect/rooms/${roomId}/dismiss`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        body: JSON.stringify({ platform: getClientPlatform() }),
      })
      if (res.ok && token === get().chatToken) {
        removeReconnectSuggestion(set, roomId)
        return true
      }
    } catch {
      /* ignore */
    }
    return false
  },

  muteReconnectRoom: async (roomId, muted = true) => {
    const token = get().chatToken
    if (!token || !roomId) return false
    try {
      const res = await apiFetch(`/chat/reconnect/rooms/${roomId}/mute`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        body: JSON.stringify({ muted, platform: getClientPlatform() }),
      })
      if (res.ok && token === get().chatToken) {
        if (muted) {
          removeReconnectSuggestion(set, roomId)
        } else {
          set((state) => ({
            reconnectMutedRooms: state.reconnectMutedRooms.filter((s) => !sameId(s.room_id, roomId)),
          }))
          get().fetchReconnectState({ includeAll: true })
        }
        return true
      }
    } catch {
      /* ignore */
    }
    return false
  },

  checkUrlSafety: async (url, { externalLookupConsented = false } = {}) => {
    const local = inspectUrlLocally(url)
    const token = get().chatToken
    if (!token) return local
    try {
      const res = await apiFetch('/chat/safety/check-url', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        body: JSON.stringify({
          url,
          external_lookup_consented: externalLookupConsented,
          platform: getClientPlatform(),
        }),
        timeoutMs: 8000,
      })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.success && json.data) {
        return json.data
      }
    } catch {
      /* fallback gracefully to local rules */
    }
    return local
  },

  reportSuspiciousUrl: async (url, roomId = null, reason = 'suspicious_link') => {
    const token = get().chatToken
    if (!token) return false
    try {
      const res = await apiFetch('/chat/safety/report-link', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        body: JSON.stringify({
          url,
          room_id: roomId || null,
          reason,
          platform: getClientPlatform(),
        }),
      })
      return res.ok
    } catch {
      return false
    }
  },

  // ── Innovation Order 2 Actions (#1 Secret Message Capsule, #5 Our Memories) ──
  fetchRoomCapsules: async (roomId) => {
    const token = get().chatToken
    const accountId = get().chatUser?.id
    if (!token || !roomId) return []
    const prevList = get().capsulesByRoom?.[roomId]?.capsules || []
    set({ capsulesLoading: true })
    try {
      const res = await apiFetch(`/chat/rooms/${roomId}/capsules`, {
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 12000,
      })
      const json = await res.json().catch(() => null)
      if (!sameId(get().chatUser?.id, accountId)) return []
      if (res.ok && json?.success && json.data) {
        const rawList = Array.isArray(json.data.capsules) ? json.data.capsules : []
        const activeConv = (
          (sameId(get().activeRoomId, roomId) ? get().activeConversation : null) ||
          get().conversations.find((c) => sameId(c.id, roomId)) ||
          get().activeConversation
        )
        const identityNeedsPin = Boolean(get().identityNeedsPassphrase)
        const identity = get().identityKeypair || (identityNeedsPin ? null : await ensureLocalIdentity(get, set))
        const decryptedList = await Promise.all(
          rawList.map(async (c) => {
            if (!c.encrypted_payload) return { ...c, decrypted_text: null, _locked: false }
            const dec = await decryptStoredMessage(
              { message: c.encrypted_payload, raw_message: c.encrypted_payload, user_id: c.sender_id },
              roomId,
              activeConv,
              identity
            )
            return {
              ...c,
              decrypted_text: dec?.message || '',
              _locked: Boolean(dec?._locked),
            }
          })
        )
        if (!sameId(get().chatUser?.id, accountId)) return []
        const hadPending = prevList.some((c) => c.status === 'scheduled')
        const newlyUnlocked = decryptedList.some(
          (c) => c.status === 'unlocked' && c.unlocked_message_id && !get().messages.some((m) => sameId(m.id, c.unlocked_message_id))
        )
        set((state) => ({
          capsulesLoading: false,
          capsulesByRoom: {
            ...state.capsulesByRoom,
            [String(roomId)]: {
              capsules: decryptedList,
              scheduledCount: Number(json.data.scheduled_count || 0),
              fetchedAt: Date.now(),
            },
          },
        }))
        if ((hadPending || newlyUnlocked) && sameId(get().activeRoomId, roomId) && newlyUnlocked) {
          get().fetchRoomMessages(roomId).catch(() => {})
        }
        return decryptedList
      }
    } catch (e) {
      console.warn('Fetch room capsules error:', e)
    }
    set({ capsulesLoading: false })
    return prevList
  },

  scheduleCapsule: async (roomId, payload) => {
    const token = get().chatToken
    if (!token || !roomId) return { success: false, error: 'Not authenticated' }
    try {
      const plainText = String(payload?.text || '').trim()
      if (!plainText) return { success: false, error: 'Please write a message for your capsule.' }

      const activeConv = (
        (sameId(get().activeRoomId, roomId) ? get().activeConversation : null) ||
        get().conversations.find((c) => sameId(c.id, roomId)) ||
        null
      )
      const identityNeedsPin = Boolean(get().identityNeedsPassphrase)
      const identity = get().identityKeypair || (identityNeedsPin ? null : await ensureLocalIdentity(get, set))
      if (identity) get().initE2EE().catch(() => {})
      const encryptedPayload = await encryptMessageForRoom(plainText, roomId, activeConv, identity, {
        identityNeedsPassphrase: identityNeedsPin,
      })

      const res = await apiFetch(`/chat/rooms/${roomId}/capsules`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        body: JSON.stringify({
          title: payload?.title || '',
          preset_type: payload?.preset_type || 'custom',
          encrypted_payload: encryptedPayload,
          unlock_at_utc: payload?.unlock_at_utc || undefined,
          local_datetime: payload?.local_datetime || undefined,
          timezone: payload?.timezone || undefined,
          platform: getClientPlatform(),
        }),
        timeoutMs: 12000,
      })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.success && json.data?.capsule) {
        await get().fetchRoomCapsules(roomId)
        return { success: true, capsule: json.data.capsule }
      }
      return { success: false, error: json?.message || 'Could not schedule capsule' }
    } catch (e) {
      return { success: false, error: e?.message || 'Could not encrypt or schedule capsule' }
    }
  },

  updateCapsule: async (capsuleId, roomId, payload) => {
    const token = get().chatToken
    if (!token || !capsuleId) return { success: false, error: 'Not authenticated' }
    try {
      const body = {
        platform: getClientPlatform(),
      }
      if (payload?.title !== undefined) body.title = payload.title
      if (payload?.preset_type !== undefined) body.preset_type = payload.preset_type
      if (payload?.unlock_at_utc) body.unlock_at_utc = payload.unlock_at_utc
      if (payload?.local_datetime) body.local_datetime = payload.local_datetime
      if (payload?.timezone) body.timezone = payload.timezone

      if (typeof payload?.text === 'string') {
        const plainText = payload.text.trim()
        if (!plainText) return { success: false, error: 'Capsule message cannot be empty' }
        const activeConv = (
          (sameId(get().activeRoomId, roomId) ? get().activeConversation : null) ||
          get().conversations.find((c) => sameId(c.id, roomId)) ||
          null
        )
        const identityNeedsPin = Boolean(get().identityNeedsPassphrase)
        const identity = get().identityKeypair || (identityNeedsPin ? null : await ensureLocalIdentity(get, set))
        body.encrypted_payload = await encryptMessageForRoom(plainText, roomId, activeConv, identity, {
          identityNeedsPassphrase: identityNeedsPin,
        })
      }

      const res = await apiFetch(`/chat/capsules/${capsuleId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        body: JSON.stringify(body),
        timeoutMs: 12000,
      })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.success) {
        if (roomId) await get().fetchRoomCapsules(roomId)
        return { success: true, capsule: json.data?.capsule }
      }
      return { success: false, error: json?.message || 'Could not update capsule' }
    } catch (e) {
      return { success: false, error: e?.message || 'Could not update capsule' }
    }
  },

  cancelCapsule: async (capsuleId, roomId) => {
    const token = get().chatToken
    if (!token || !capsuleId) return false
    try {
      const res = await apiFetch(`/chat/capsules/${capsuleId}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        timeoutMs: 10000,
      })
      if (res.ok) {
        if (roomId) await get().fetchRoomCapsules(roomId)
        return true
      }
    } catch {
      /* ignore */
    }
    return false
  },

  fetchMemories: async (filters = {}) => {
    const token = get().chatToken
    const accountId = get().chatUser?.id
    if (!token) return []
    set({ memoriesLoading: true })
    try {
      const qs = new URLSearchParams()
      if (filters.roomId) qs.set('room_id', String(filters.roomId))
      if (filters.label && filters.label !== 'all') qs.set('label', filters.label)
      if (filters.fromDate) qs.set('from_date', filters.fromDate)
      if (filters.toDate) qs.set('to_date', filters.toDate)
      qs.set('limit', String(filters.limit || 250))

      const res = await apiFetch(`/chat/memories?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 12000,
      })
      const json = await res.json().catch(() => null)
      const uid = get().chatUser?.id
      if (!sameId(uid, accountId)) return []
      if (res.ok && json?.success && json.data) {
        let identity = get().identityKeypair
        if (!identity && uid) {
          identity = await readIdentity(uid).catch(() => null)
        }
        const rawList = Array.isArray(json.data.memories) ? json.data.memories : []
        const decrypted = await Promise.all(
          rawList.map(async (item) => {
            const dec = await decryptPersonalMemory(item.encrypted_snapshot, uid, identity)
            return {
              ...item,
              text: dec.text || '',
              note: dec.note || item.note || '',
              room_title: dec.room_title || '',
              ...(dec._encMedia ? { _encMedia: dec._encMedia } : {}),
              locked: Boolean(dec.locked),
            }
          })
        )
        if (!sameId(get().chatUser?.id, accountId)) return []
        set({
          memoriesLoading: false,
          memories: decrypted,
          savedMemoryMessageIds: Array.isArray(json.data.saved_message_ids) ? json.data.saved_message_ids : [],
          memoriesStats: json.data.stats || { total_count: decrypted.length, approx_bytes: 0, by_label: {} },
        })
        return decrypted
      }
    } catch (e) {
      console.warn('Fetch memories error:', e)
    }
    set({ memoriesLoading: false })
    return get().memories
  },

  saveMemory: async ({ message, roomId, roomTitle = '', label = 'moment', note = '' }) => {
    const token = get().chatToken
    const uid = get().chatUser?.id
    if (!token || !uid || !roomId || !message) {
      return { success: false, error: 'Missing message or session' }
    }
    try {
      let identity = get().identityKeypair
      if (!identity) {
        if (get().identityNeedsPassphrase) {
          return { success: false, error: 'Please unlock your E2EE Recovery PIN first to encrypt saved memories.' }
        }
        identity = await ensureLocalIdentity(get, set)
        if (!identity) {
          return { success: false, error: 'Please unlock your E2EE Recovery PIN first to encrypt saved memories.' }
        }
        if (identity) {
          set({
            identityKeypair: identity,
            identityPublicKey: identity.publicKeyB64,
            identityUserId: String(uid),
            identityNeedsPassphrase: false,
          })
          get().initE2EE().catch(() => {})
        }
      }
      const plainText = String(message.message || (message.media_url ? `[${message.message_type || 'media'}]` : '')).trim()
      const encryptedSnapshot = await encryptPersonalMemory(
        {
          text: plainText,
          note: String(note || '').trim(),
          room_title: String(roomTitle || '').trim(),
          sender_name: String(message.sender_name || message.username || '').trim(),
          message_type: message.message_type || 'text',
          ...(message._encMedia ? { _encMedia: message._encMedia } : {}),
        },
        uid,
        identity
      )
      const createdIso = message.created_at ? new Date(message.created_at) : new Date()
      const eventDate = Number.isNaN(createdIso.getTime())
        ? new Date().toISOString().slice(0, 10)
        : createdIso.toISOString().slice(0, 10)

      const mediaUrl = await mediaForSharing(message, roomId, uid, identity, token, { sameRoomMemory: true })
      if (!sameId(get().chatUser?.id, uid)) return { success: false, error: 'Session changed' }
      const res = await apiFetch('/chat/memories', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        body: JSON.stringify({
          room_id: Number(roomId),
          source_message_id: Number(message.id) > 0 ? Number(message.id) : null,
          sender_name: message.sender_name || message.username || '',
          label,
          note: '',
          encrypted_snapshot: encryptedSnapshot,
          media_url: mediaUrl,
          message_type: message.message_type || 'text',
          event_date: eventDate,
          original_created_at: message.created_at || null,
          platform: getClientPlatform(),
        }),
        timeoutMs: 12000,
      })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.success) {
        await get().fetchMemories()
        return { success: true, alreadySaved: Boolean(json.data?.already_saved), memory: json.data?.memory }
      }
      return { success: false, error: json?.message || 'Could not save to Memories' }
    } catch (e) {
      return { success: false, error: e?.message || 'Could not save to Memories' }
    }
  },

  updateMemory: async (memoryId, { label, note, eventDate }) => {
    const token = get().chatToken
    const uid = get().chatUser?.id
    if (!token || !uid || !memoryId) return { success: false, error: 'Not authenticated' }
    try {
      const existing = get().memories.find((m) => sameId(m.id, memoryId))
      const body = { platform: getClientPlatform() }
      if (label) body.label = label
      if (eventDate) body.event_date = eventDate
      if (note !== undefined && existing && !existing.locked) {
        let identity = get().identityKeypair || (await readIdentity(uid).catch(() => null))
        if (identity?.privateKey) {
          body.note = ''
          body.encrypted_snapshot = await encryptPersonalMemory(
            {
              text: existing.text || '',
              note: String(note || '').trim(),
              room_title: existing.room_title || '',
              sender_name: existing.sender_name || '',
              message_type: existing.message_type || 'text',
              ...(existing._encMedia ? { _encMedia: existing._encMedia } : {}),
            },
            uid,
            identity
          )
        }
      }
      const res = await apiFetch(`/chat/memories/${memoryId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        body: JSON.stringify(body),
        timeoutMs: 10000,
      })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.success) {
        await get().fetchMemories()
        return { success: true }
      }
      return { success: false, error: json?.message || 'Could not update memory' }
    } catch (e) {
      return { success: false, error: e?.message || 'Could not update memory' }
    }
  },

  deleteMemory: async (memoryId) => {
    const token = get().chatToken
    if (!token || !memoryId) return false
    try {
      const res = await apiFetch(`/chat/memories/${memoryId}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        timeoutMs: 10000,
      })
      if (res.ok) {
        await get().fetchMemories()
        return true
      }
    } catch {
      /* ignore */
    }
    return false
  },

  unsaveMemoryByMessage: async (messageId) => {
    const token = get().chatToken
    if (!token || !messageId) return false
    try {
      const res = await apiFetch(`/chat/memories/by-message/${messageId}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        timeoutMs: 10000,
      })
      if (res.ok) {
        await get().fetchMemories()
        return true
      }
    } catch {
      /* ignore */
    }
    return false
  },

  cleanupMemoriesStorage: async (options = {}) => {
    const token = get().chatToken
    if (!token) return { success: false, error: 'Not authenticated' }
    try {
      const res = await apiFetch('/chat/memories/cleanup', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        body: JSON.stringify({
          ...options,
          platform: getClientPlatform(),
        }),
        timeoutMs: 12000,
      })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.success && json.data) {
        if (!options?.dry_run) {
          await get().fetchMemories()
        }
        return { success: true, ...json.data }
      }
      return { success: false, error: json?.message || 'Cleanup failed' }
    } catch (e) {
      return { success: false, error: e?.message || 'Cleanup failed' }
    }
  },

  // ── Innovation #7: Ghost Mode Actions (Global Presence, Last Seen, Read Receipts, Typing) ──
  fetchGhostSettings: async () => {
    const token = get().chatToken
    const previous = get().ghostSettings
    if (!token || get().ghostLoading) return get().ghostSettings
    try {
      const res = await apiFetch('/chat/ghost-mode', {
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 10000,
      })
      const json = await res.json().catch(() => null)
      if (previous !== get().ghostSettings || get().ghostLoading) return get().ghostSettings
      if (res.ok && json?.success && json.data?.settings) {
        const next = json.data.settings
        const patch = { ghostSettings: next }
        if (next.hide_online_status) {
          patch.peerOnline = false
          patch._peerPresenceKnown = false
          const ch = get().supabaseRoomChannel
          if (ch) ch.untrack().catch(() => {})
        }
        if (next.hide_typing_indicator) {
          get().stopTyping()
          clearTimeout(get()._typingTimer)
          patch._typingTimer = null
          patch.peerTyping = false
          patch.peerTypingUser = null
        }
        if (next.hide_read_receipts) {
          patch.peerLastReadId = 0
        }
        set(patch)
        return next
      }
    } catch {
      /* keep current */
    }
    return get().ghostSettings
  },

  updateGhostSettings: async (partial) => {
    const token = get().chatToken
    if (!token) return { success: false, error: 'Not authenticated' }
    if (get().ghostLoading) return { success: false, error: 'Privacy settings are being saved' }
    const prev = get().ghostSettings || {}
    // Hide immediately. Keep previously private signals hidden until the
    // server confirms a request to reveal them, including on tab resume.
    const optimistic = { ...prev, ...partial }
    for (const key of ['hide_online_status', 'hide_last_seen', 'hide_typing_indicator', 'hide_read_receipts']) {
      if (prev[key]) optimistic[key] = true
    }
    const immediatePatch = { ghostSettings: optimistic, ghostLoading: true }
    if (optimistic.hide_online_status) {
      immediatePatch.peerOnline = false
      immediatePatch._peerPresenceKnown = false
    }
    if (optimistic.hide_typing_indicator) {
      clearTimeout(get()._typingTimer)
      immediatePatch._typingTimer = null
      immediatePatch.peerTyping = false
      immediatePatch.peerTypingUser = null
    }
    if (optimistic.hide_read_receipts) {
      immediatePatch.peerLastReadId = 0
    }
    set(immediatePatch)

    if (optimistic.hide_online_status && !prev.hide_online_status) {
      get().supabaseRoomChannel?.untrack().catch(() => {})
    }
    const finish = (settings) => {
      set({ ghostSettings: settings, ghostLoading: false })
      if (Boolean(optimistic.hide_online_status) !== Boolean(settings.hide_online_status)) {
        get()._presenceVisibilityHandler?.()
      }
    }
    if (optimistic.hide_typing_indicator && get().activeRoomId) {
      get().stopTyping(get().activeRoomId)
    }

    try {
      const res = await apiFetch('/chat/ghost-mode', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        body: JSON.stringify({
          ...partial,
          platform: getClientPlatform(),
        }),
        timeoutMs: 10000,
      })
      const json = await res.json().catch(() => null)
      if (get().ghostSettings !== optimistic) return { success: false, error: 'Session changed' }
      if (res.ok && json?.success && json.data?.settings) {
        finish(json.data.settings)
        get().fetchConversations().catch(() => {})
        if (get().activeRoomId) get().fetchRoomMessages(get().activeRoomId).catch(() => {})
        return { success: true, settings: json.data.settings }
      }
      finish(prev)
      return { success: false, error: json?.message || 'Could not update Ghost Mode' }
    } catch (e) {
      if (get().ghostSettings !== optimistic) return { success: false, error: 'Session changed' }
      finish(prev)
      return { success: false, error: e?.message || 'Could not update Ghost Mode' }
    }
  },

  // ── Chat Status / Stories (24h WhatsApp & Instagram style friend updates) ──
  fetchStatuses: async () => {
    const token = get().chatToken
    const owner = get().chatUser?.id
    if (!token) return { my_statuses: [], friend_statuses: [] }
    if (get().featureFlags?.status_stories === false) {
      set({ myStatuses: [], friendStatuses: [] })
      return { my_statuses: [], friend_statuses: [] }
    }
    set({ statusesLoading: true })
    try {
      const res = await apiFetch('/chat/statuses', {
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 12000,
      })
      const json = await res.json().catch(() => null)
      if (!sameId(owner, get().chatUser?.id)) return { my_statuses: [], friend_statuses: [] }
      if (res.ok && json?.success && json.data) {
        const myStatuses = Array.isArray(json.data.my_statuses) ? json.data.my_statuses : []
        const friendStatuses = Array.isArray(json.data.friend_statuses) ? json.data.friend_statuses : []
        set({ myStatuses, friendStatuses, statusesLoading: false })
        return json.data
      }
    } catch (e) {
      console.warn('Status fetch error:', e)
    }
    set({ statusesLoading: false })
    return { my_statuses: get().myStatuses, friend_statuses: get().friendStatuses }
  },

  createStatus: async (payload, signal) => {
    const token = get().chatToken
    if (!token) return { success: false, error: 'Not authenticated' }
    try {
      const res = await apiFetch('/chat/statuses', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        body: JSON.stringify({ ...payload, platform: getClientPlatform() }),
        timeoutMs: 30000,
        signal,
      })
      const json = await res.json().catch(() => null)
      if (signal?.aborted) return { success: false, error: 'Session changed' }
      if (res.ok && json?.success && json.data?.status) {
        const created = json.data.status
        set((state) => ({
          myStatuses: [...(state.myStatuses || []), created],
        }))
        get().fetchStatuses().catch(() => {})
        return { success: true, status: created }
      }
      return { success: false, error: json?.message || json?.error || 'Could not post status' }
    } catch (e) {
      return { success: false, error: e?.message || 'Could not post status' }
    }
  },

  markStatusViewed: async (statusId) => {
    const token = get().chatToken
    if (!token || !statusId) return false
    set((state) => ({
      friendStatuses: (state.friendStatuses || []).map((friend) => {
        if (!Array.isArray(friend.statuses)) return friend
        let changed = false
        const nextStatuses = friend.statuses.map((st) => {
          if (sameId(st.id, statusId) && !st.viewed_by_me) {
            changed = true
            return { ...st, viewed_by_me: true }
          }
          return st
        })
        if (!changed) return friend
        return {
          ...friend,
          statuses: nextStatuses,
          unseen_count: nextStatuses.filter((st) => !st.viewed_by_me).length,
        }
      }),
    }))
    try {
      const res = await apiFetch(`/chat/statuses/${statusId}/view`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        body: JSON.stringify({ platform: getClientPlatform() }),
        timeoutMs: 10000,
      })
      return res.ok
    } catch {
      return false
    }
  },

  deleteStatus: async (statusId) => {
    const token = get().chatToken
    if (!token || !statusId) return false
    try {
      const res = await apiFetch(`/chat/statuses/${statusId}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-JDLX-Platform': getClientPlatform(),
        },
        timeoutMs: 10000,
      })
      if (res.ok) {
        set((state) => ({
          myStatuses: (state.myStatuses || []).filter((st) => !sameId(st.id, statusId)),
        }))
        return true
      }
    } catch {
      /* ignore */
    }
    return false
  }
}))

// Transport-level session sync: apiFetch auto-refreshes an expired access token
// (rotating the refresh token) and signals a hard logout when refresh fails, so
// the in-memory session never goes stale and the UI never freezes silently.
if (typeof window !== 'undefined') {
  window.addEventListener('jdlx:chat-token-refreshed', (event) => {
    const data = event.detail || {}
    if (!data.chat_token) return
    const current = useChatStore.getState()
    if (current.chatUser?.id && data.user?.id && !sameId(current.chatUser.id, data.user.id)) {
      // A different signed-in browser tab changed the shared cookie. Clear
      // the old account's messages, keys and subscriptions as on normal login.
      current.setChatAuth(data.chat_token, data.user)
      return
    }
    setMemoryChatToken(data.chat_token, data.user?.id)
    useChatStore.setState((state) => {
      const nextUser = userFromTokenRefresh(state.chatUser, data.user)
      if (nextUser?.id) setCachedUser(nextUser)
      return {
        chatToken: data.chat_token,
        chatUser: nextUser,
        offlineSession: false,
        authHydrating: false,
        sessionReconnectPending: false,
      }
    })
  })

  window.addEventListener('jdlx:chat-session-expired', () => {
    useChatStore.getState().chatLogout()
  })

  // Call transport catch-up when the app returns to the foreground (or the
  // network comes back): hidden WebViews throttle timers, so polls and ICE
  // state can be minutes stale. resumeCallTransport wakes the pollers,
  // replays remote audio the OS paused, and restarts ICE if the connection
  // died while backgrounded. No-op when no call is active.
  const resumeCallOnForeground = () => {
    try { useChatStore.getState().resumeCallTransport?.() } catch { /* ignore */ }
    import('./useGroupCallStore')
      .then((m) => {
        try { m.useGroupCallStore.getState().resumeGroupCallTransport?.() } catch { /* ignore */ }
      })
      .catch(() => {})
    // Hidden WebViews throttle the live-location interval the same way;
    // publish a fresh fix immediately on return to the foreground.
    try { tickLiveLocation(useChatStore.getState, useChatStore.setState).catch(() => {}) } catch { /* ignore */ }
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') resumeCallOnForeground()
    })
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('pageshow', resumeCallOnForeground)
    window.addEventListener('online', resumeCallOnForeground)
  }
}
