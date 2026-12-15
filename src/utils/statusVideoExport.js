import {
  BlobSource, BufferTarget, Conversion, EncodedPacketSink, Input, MP4, Mp4OutputFormat,
  Output, QTFF, Quality, WEBM, WebMOutputFormat,
} from 'mediabunny'
import { scaledEvenDimensions } from './videoTrimCompress'
import { statusCrop, statusEncodingBudget, STATUS_VIDEO_TARGET_BYTES } from './statusVideo'

function openFile(file) {
  return new Input({ source: new BlobSource(file), formats: [MP4, QTFF, WEBM] })
}

async function checkTracks(file, expectAudio) {
  const output = openFile(file)
  try {
    const video = await output.getPrimaryVideoTrack()
    const audio = expectAudio && await output.getPrimaryAudioTrack()
    if (!video || !await new EncodedPacketSink(video).getFirstPacket()) throw new Error('Missing video')
    if (expectAudio && (!audio || !await new EncodedPacketSink(audio).getFirstPacket())) {
      throw new Error('Missing audio')
    }
  } finally {
    output.dispose()
  }
}

// Work from media timestamps, independent of screen refresh, rendering
// speed and autoplay permissions. Never play the file to record it.
export async function exportStatusVideo(file, { clip, crop, onProgress, signal }) {
  const input = openFile(file)
  try {
    const video = await input.getPrimaryVideoTrack()
    if (!video) throw new Error('No video track')
    const audio = await input.getPrimaryAudioTrack()
    const duration = clip ? clip.end - clip.start : await input.computeDuration()
    const w = await video.getDisplayWidth()
    const h = await video.getDisplayHeight()
    const rect = statusCrop(w, h, crop)
    let scale = 1
    for (let attempt = 0; attempt < 2; attempt++) {
      const { bitrate, maxDimension } = statusEncodingBudget(duration, Boolean(audio), scale)
      // Some encoders overshoot their requested bitrate on high-motion
      // footage. If that happens, reduce pixels as well as bits on retry.
      const width = rect?.width ?? w
      const height = rect?.height ?? h
      const edge = Math.min(maxDimension, Math.max(width, height)) * Math.sqrt(scale)
      const size = scaledEvenDimensions(width, height, edge)
      let result
      // AAC encoding isn't available in every browser. Try copying AAC,
      // then use WebM with Opus if MP4 can't carry both tracks.
      for (const mp4 of [true, false]) {
        signal.throwIfAborted()
        const output = new Output({
          format: mp4 ? new Mp4OutputFormat() : new WebMOutputFormat(),
          target: new BufferTarget(),
        })
        const conversion = await Conversion.init({
          input, output, tracks: 'primary', tags: {}, showWarnings: false,
          trim: clip || undefined,
          copy: { boundaryPolicy: 'shrink', boundaryTolerance: 0.04 },
          video: {
            codec: mp4 ? 'avc' : 'vp9', ...size, fit: 'contain',
            crop: rect ?? undefined, quality: new Quality({ bitrate }),
          },
          audio: { codec: mp4 ? 'aac' : 'opus' },
        })
        const tracks = conversion.utilizedTracks
        if (!conversion.isValid || !tracks.includes(video) || (audio && !tracks.includes(audio))) {
          await conversion.cancel()
          continue
        }
        const cancel = () => { conversion.cancel().catch(() => {}) }
        signal.addEventListener('abort', cancel, { once: true })
        try {
          signal.throwIfAborted()
          conversion.onProgress = (p) => onProgress(Math.min(p, 0.99))
          await conversion.execute()
          const ext = mp4 ? 'mp4' : 'webm'
          const candidate = new File([output.target.buffer], 'status.' + ext, { type: 'video/' + ext })
          await checkTracks(candidate, Boolean(audio))
          result = candidate
          break
        } catch (err) {
          if (signal.aborted || !mp4) throw err
        } finally {
          signal.removeEventListener('abort', cancel)
        }
      }
      if (!result) throw new Error('Unsupported codecs')
      if (result.size <= STATUS_VIDEO_TARGET_BYTES) return result
      scale *= STATUS_VIDEO_TARGET_BYTES / result.size * 0.9
    }
    throw new Error('Select a shorter clip')
  } finally {
    input.dispose()
  }
}
