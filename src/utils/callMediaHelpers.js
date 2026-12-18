const RETRYABLE_MEDIA_ERRORS = new Set([
  'OverconstrainedError',
  'ConstraintNotSatisfiedError',
  'NotFoundError',
  'DevicesNotFoundError',
  'TypeError',
])

const CAMERA_OR_MIC_BUSY_ERRORS = new Set([
  'NotReadableError',
  'TrackStartError',
  'AbortError',
])

// Ideal (never exact) capture size for calls: enough to recognise a face,
// small enough that a weak uplink is not saturated by unconstrained 720p/1080p
// capture before the adaptive bitrate ladder even gets a chance to react.
// Browsers/devices that cannot meet these fall back to plain `video: true`
// via the attempt list below.
export const CALL_VIDEO_CONSTRAINTS = {
  facingMode: { ideal: 'user' },
  width: { ideal: 640, max: 1280 },
  height: { ideal: 480, max: 720 },
  frameRate: { ideal: 15, max: 24 },
}

const PERMISSION_DENIED_ERRORS = new Set([
  'NotAllowedError',
  'PermissionDeniedError',
  'SecurityError',
])

export function isRetryableMediaConstraintError(err) {
  return Boolean(err && RETRYABLE_MEDIA_ERRORS.has(String(err.name || '')))
}

export function describeCallMediaError(err, wantVideo = false) {
  if (!err) {
    return wantVideo ? 'Camera or microphone access denied' : 'Microphone access denied'
  }
  if (err.code === 'MEDIA_UNAVAILABLE') {
    return wantVideo
      ? 'Camera and microphone access requires HTTPS or a supported browser.'
      : 'Microphone access requires HTTPS or a supported browser.'
  }

  const name = String(err.name || '')
  if (PERMISSION_DENIED_ERRORS.has(name)) {
    return wantVideo
      ? 'Camera or microphone permission denied. Please allow access in your browser settings.'
      : 'Microphone permission denied. Please allow access in your browser settings.'
  }
  if (CAMERA_OR_MIC_BUSY_ERRORS.has(name)) {
    return wantVideo
      ? 'Camera or microphone is already in use by another app.'
      : 'Microphone is already in use by another app.'
  }
  if (isRetryableMediaConstraintError(err)) {
    return wantVideo
      ? 'No compatible camera or microphone was found on this device.'
      : 'No compatible microphone was found on this device.'
  }
  return err.message || (wantVideo ? 'Camera or microphone access denied' : 'Microphone access denied')
}

async function tryGetUserMediaWithFallback(mediaDevices, constraintAttempts) {
  let lastError = null
  for (let i = 0; i < constraintAttempts.length; i += 1) {
    try {
      return await mediaDevices.getUserMedia(constraintAttempts[i])
    } catch (err) {
      lastError = err
      const hasMore = i < constraintAttempts.length - 1
      if (!hasMore || !isRetryableMediaConstraintError(err)) {
        throw err
      }
    }
  }
  throw lastError
}

/**
 * Acquire local audio (and optional front-camera video) for a WebRTC call.
 * Reuses a warm microphone track when available and falls back smoothly if a
 * mobile browser rejects strict facingMode or mono channel constraints.
 */
export async function acquireCallMediaStream({
  wantVideo = false,
  warmMicTrack = null,
  mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : null,
  audioConstraints = {},
  createStream = (tracks) => new MediaStream(tracks),
} = {}) {
  if (warmMicTrack && !wantVideo) {
    return createStream([warmMicTrack])
  }

  if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function') {
    if (warmMicTrack) {
      try { warmMicTrack.stop() } catch {}
    }
    const err = new Error('Media devices unavailable')
    err.code = 'MEDIA_UNAVAILABLE'
    throw err
  }

  if (warmMicTrack && wantVideo) {
    try {
      const videoStream = await tryGetUserMediaWithFallback(mediaDevices, [
        { audio: false, video: CALL_VIDEO_CONSTRAINTS },
        { audio: false, video: true },
      ])
      return createStream([warmMicTrack, ...videoStream.getVideoTracks()])
    } catch (err) {
      try { warmMicTrack.stop() } catch {}
      throw err
    }
  }

  const baseAudio = { ...audioConstraints }
  const attempts = wantVideo
    ? [
        { audio: baseAudio, video: CALL_VIDEO_CONSTRAINTS },
        { audio: baseAudio, video: true },
        { audio: true, video: true },
      ]
    : [
        { audio: baseAudio, video: false },
        { audio: true, video: false },
      ]

  return tryGetUserMediaWithFallback(mediaDevices, attempts)
}
