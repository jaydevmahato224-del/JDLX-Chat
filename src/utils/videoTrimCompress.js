/**
 * WhatsApp-style browser video handling for JDLX Chat.
 *
 * Two jobs, both strictly opt-in from existing flows (nothing calls this for
 * videos that already fit):
 *  - probeVideoDurationSeconds: read a picked video's length for UI checks.
 *  - transcodeVideoFile: re-record a video segment through a canvas at a
 *    capped resolution/bitrate (chat oversize compression, status trimming).
 *
 * The re-encode runs in real time via captureStream + MediaRecorder, so it
 * reports progress and is only used where the alternative is a hard reject
 * (video over the send limit, status clip over the status length limit).
 * Every failure throws; callers fall back to the pre-existing friendly
 * error path, so no previously-working flow can break because of this util.
 */

export function scaledEvenDimensions(width, height, maxDimension = 1280) {
  const w0 = Number(width) || 0
  const h0 = Number(height) || 0
  if (w0 <= 0 || h0 <= 0) return { width: 0, height: 0 }
  const longest = Math.max(w0, h0)
  const scale = maxDimension > 0 && longest > maxDimension ? maxDimension / longest : 1
  const even = (v) => Math.max(2, Math.round(v / 2) * 2)
  return { width: even(w0 * scale), height: even(h0 * scale) }
}

export function computeTranscodeBitrate({ targetMaxBytes, durationSeconds, scale = 1 } = {}) {
  const bytes = Number(targetMaxBytes) || 0
  const seconds = Number(durationSeconds) || 0
  if (bytes <= 0 || seconds <= 0) return 2_500_000
  const bitsPerSecond = ((bytes * 8) / seconds) * 0.92 * (Number(scale) || 1)
  return Math.min(10_000_000, Math.max(400_000, Math.round(bitsPerSecond)))
}

export function probeVideoDurationSeconds(file, timeoutMs = 5000) {
  return new Promise((resolve) => {
    if (!file || typeof URL === 'undefined' || typeof document === 'undefined') {
      resolve(null)
      return
    }
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    let settled = false
    const timer = setTimeout(() => finish(null), timeoutMs)
    function finish(value) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { video.pause() } catch {}
      try { video.removeAttribute('src'); video.load() } catch {}
      try { URL.revokeObjectURL(url) } catch {}
      resolve(value)
    }
    video.preload = 'metadata'
    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration)) {
        finish(video.duration)
        return
      }
      // Some WebM recordings report Infinity until a seek forces the real
      // duration to be computed; try once, then rely on the timeout above.
      try { video.currentTime = Number.MAX_SAFE_INTEGER } catch { finish(null) }
    }
    video.ondurationchange = () => {
      if (Number.isFinite(video.duration)) finish(video.duration)
    }
    video.onerror = () => finish(null)
    video.src = url
  })
}

function pickVideoRecorderMimeType() {
  if (typeof MediaRecorder === 'undefined') return ''
  const candidates = [
    'video/mp4;codecs=avc1.640028,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ]
  return candidates.find((mine) => {
    try { return MediaRecorder.isTypeSupported(mine) } catch { return false }
  }) || ''
}

function transcodeUnsupported() {
  return (
    typeof document === 'undefined'
    || typeof MediaRecorder === 'undefined'
    || typeof HTMLCanvasElement === 'undefined'
    || !HTMLCanvasElement.prototype.captureStream
  )
}

async function transcodeOnce(file, {
  startSeconds = 0,
  endSeconds = null,
  targetMaxBytes = null,
  maxDimension = 1280,
  onProgress = null,
  bitrateScale = 1,
}) {
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.playsInline = true
  video.preload = 'auto'
  video.src = url

  let rafId = 0
  let progressTimer = 0
  let safetyTimer = 0
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Video took too long to open')), 15000)
      video.onloadedmetadata = () => { clearTimeout(timer); resolve() }
      video.onerror = () => { clearTimeout(timer); reject(new Error('This video could not be opened')) }
    })

    let duration = video.duration
    if (!Number.isFinite(duration)) {
      duration = await probeVideoDurationSeconds(file, 5000)
    }
    if (!duration || !Number.isFinite(duration) || duration <= 0) {
      throw new Error('This video length could not be determined')
    }

    const segmentStart = Math.min(Math.max(0, Number(startSeconds) || 0), Math.max(0, duration - 0.1))
    const segmentEnd = endSeconds == null
      ? duration
      : Math.min(Math.max(segmentStart + 0.1, Number(endSeconds) || duration), duration)
    const segmentLength = segmentEnd - segmentStart
    if (segmentLength < 0.2) throw new Error('Selected video part is too short')

    const { width, height } = scaledEvenDimensions(video.videoWidth, video.videoHeight, maxDimension)
    if (!width || !height) throw new Error('This video could not be prepared')

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Video compression is not supported on this device')

    const drawFrame = () => {
      try { ctx.drawImage(video, 0, 0, width, height) } catch {}
    }
    drawFrame()

    const stream = canvas.captureStream(30)
    let hasAudio = false
    try {
      const sourceStream = typeof video.captureStream === 'function' ? video.captureStream() : null
      for (const track of sourceStream?.getAudioTracks?.() || []) {
        stream.addTrack(track)
        hasAudio = true
      }
    } catch {}

    const mimeType = pickVideoRecorderMimeType()
    if (!mimeType) throw new Error('Video compression is not supported on this device')
    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: computeTranscodeBitrate({
        targetMaxBytes,
        durationSeconds: segmentLength,
        scale: bitrateScale,
      }),
      ...(hasAudio ? { audioBitsPerSecond: 128_000 } : {}),
    })

    if (segmentStart > 0) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Could not jump to the selected video part')), 8000)
        video.onseeked = () => { clearTimeout(timer); resolve() }
        video.onerror = () => { clearTimeout(timer); reject(new Error('Could not jump to the selected video part')) }
        try { video.currentTime = segmentStart } catch { clearTimeout(timer); reject(new Error('Could not jump to the selected video part')) }
      })
      drawFrame()
    }

    const chunks = []
    const stopped = new Promise((resolve) => { recorder.onstop = resolve })
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data)
    }

    const reportProgress = () => {
      if (typeof onProgress !== 'function') return
      const ratio = (video.currentTime - segmentStart) / segmentLength
      onProgress(Math.min(1, Math.max(0, ratio)))
    }

    let stopRequested = false
    const stopRecording = () => {
      if (stopRequested) return
      stopRequested = true
      try { if (recorder.state !== 'inactive') recorder.stop() } catch {}
    }

    video.ontimeupdate = () => {
      reportProgress()
      if (video.currentTime >= segmentEnd - 0.05) stopRecording()
    }
    video.onended = stopRecording

    try {
      video.muted = false
      await video.play()
    } catch {
      // Autoplay with sound can be blocked; silent playback still produces a
      // usable video (the image track is what the size/length rules govern).
      video.muted = true
      await video.play()
    }

    const drawLoop = () => {
      drawFrame()
      if (!stopRequested && recorder.state === 'recording') {
        rafId = requestAnimationFrame(drawLoop)
      }
    }
    rafId = requestAnimationFrame(drawLoop)
    recorder.start(200)
    reportProgress()
    progressTimer = setInterval(reportProgress, 200)
    safetyTimer = setTimeout(stopRecording, segmentLength * 1000 + 20000)

    await stopped
    if (typeof onProgress === 'function') onProgress(1)

    const baseMime = mimeType.split(';')[0].trim().toLowerCase()
    const blob = new Blob(chunks, { type: baseMime })
    if (!blob.size) throw new Error('Compressed video came out empty')
    const ext = baseMime.includes('mp4') ? 'mp4' : 'webm'
    const stem = String(file.name || 'video').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_') || 'video'
    return new File([blob], `${stem}.${ext}`, { type: baseMime, lastModified: Date.now() })
  } finally {
    if (rafId) cancelAnimationFrame(rafId)
    if (progressTimer) clearInterval(progressTimer)
    if (safetyTimer) clearTimeout(safetyTimer)
    try { video.pause() } catch {}
    try { video.removeAttribute('src'); video.load() } catch {}
    try { URL.revokeObjectURL(url) } catch {}
  }
}

export async function transcodeVideoFile(file, options = {}) {
  if (!file || !String(file.type || '').startsWith('video/')) {
    throw new Error('Please choose a video file')
  }
  if (transcodeUnsupported()) {
    throw new Error('Video compression is not supported on this device')
  }
  const targetMaxBytes = options.targetMaxBytes || null
  let bitrateScale = 1
  let lastResult = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    lastResult = await transcodeOnce(file, { ...options, bitrateScale })
    if (!targetMaxBytes || lastResult.size <= targetMaxBytes || attempt === 1) {
      return lastResult
    }
    // Recorder bitrates are approximate: one corrective retry at a lower
    // bitrate proportional to the overshoot, then the caller decides.
    bitrateScale *= (targetMaxBytes / lastResult.size) * 0.9
  }
  return lastResult
}
