import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { CHAT_UPLOAD_LIMITS_MB, validateChatUploadFile } from '../src/utils/uploadHelpers.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

function mockFile(name, type, headerBytes, size = headerBytes.length) {
  const bytes = new Uint8Array(headerBytes)
  return {
    name,
    type,
    size,
    slice(start = 0, end = bytes.length) {
      return {
        async arrayBuffer() {
          return bytes.slice(start, end).buffer
        },
      }
    },
  }
}

test('Pre-send image viewer sends Original quality by default, supports Bright/Dark themes, and uses Compress icon without HD mode', () => {
  const conv = read('src/pages/ChatConversation.jsx')
  const msgList = read('src/components/ChatMessageList.jsx')

  // HD toggle and qualityMode logic are removed; Compress icon toggle & Original default are active.
  assert.doesNotMatch(conv, /\bqualityMode\b/)
  assert.doesNotMatch(conv, />\s*HD\s*</)
  assert.match(conv, /compressEnabled:\s*false/)
  assert.match(conv, /const qualityLabel = isGif \? 'GIF' : \(compressEnabled \? 'Compressed' : 'Original'\)/)
  assert.match(conv, /<Minimize2 className="w-4 h-4 shrink-0" \/>/)

  // Galaxy / WhatsApp full-screen floating overlay layout + Bright theme (isLight) support + directional arrows
  assert.match(conv, /backgroundColor:\s*isLight \? 'rgba\(248, 250, 252, 0\.98\)' : 'rgba\(5, 5, 8, 0\.98\)'/)
  assert.match(conv, /\{hasPrev && \(/)
  assert.match(conv, /\{hasNext && \(/)
  assert.match(conv, /aria-label="Previous photo"/)
  assert.match(conv, /aria-label="Next photo"/)
  assert.match(conv, /<header[\s\S]*aria-label="Back"/)
  assert.match(conv, /<footer[\s\S]*data-image-caption-input="true"/)

  // Sends `original=1` unless user opted into compression, and suggests compression on oversized files / retries
  assert.match(conv, /if \(kind === 'image' && !optimisticMsg\._compressed\) \{\s*formData\.append\('original', '1'\)/)
  assert.match(conv, /Compress now/)
  assert.match(conv, /Compress & Send/)
  assert.match(conv, /handleCompressAndRetryUpload/)
  assert.match(conv, /videos over \$\{CHAT_UPLOAD_LIMITS_MB\.video\} MB can't be sent as-is/)
  assert.match(conv, /Compress videos to send\?/)

  // Message list upload overlay renders Compress & Retry when large original upload hits server/network trouble
  assert.match(msgList, /onCompressAndRetry/)
  assert.match(msgList, /Compress &amp; Retry/)
  assert.match(msgList, /handleCompressAndRetryUpload/)
})

test('failed upload overlay fits album cells without touching the grid or retry handlers', () => {
  const msgList = read('src/components/ChatMessageList.jsx')
  const retryButton = read('src/components/MessageRetryButton.jsx')

  // Album grid itself is unchanged (same bubble width / square cells).
  assert.match(msgList, /w-\[min\(252px,72vw\)\] sm:w-\[276px\]/)
  assert.match(msgList, /grid grid-cols-2 gap-1 rounded-xl overflow-hidden bg-black\/20/)
  assert.match(msgList, /relative aspect-square overflow-hidden group\/cell/)

  // Album cells render the compact failed overlay; the bottom-right cell of
  // each album layout reserves the strip occupied by the floating timestamp.
  assert.match(msgList, /<CellUploadOverlay pm=\{pm\} compact reserveTimestampSpace=\{pIdx === 1\}/)
  assert.match(msgList, /<CellUploadOverlay pm=\{pm\} compact reserveTimestampSpace=\{pIdx === 2\}/)
  assert.match(msgList, /<CellUploadOverlay pm=\{pm\} compact reserveTimestampSpace=\{pIdx === 3\}/)
  assert.match(msgList, /<CellUploadOverlay pm=\{album\[3\]\} compact reserveTimestampSpace/)
  assert.match(msgList, /reserveTimestampSpace=\{!hasText\}/)
  assert.match(msgList, /pb-7/)
  assert.match(msgList, /hideHintForTimestamp/)

  // Compact overlay keeps a single-line Compress & Retry label (no pill wrap)
  // and preserves every handler: compress, retry and remove.
  assert.match(msgList, /whitespace-nowrap px-1\.5 py-\[3px\] rounded-full bg-amber-400/)
  assert.match(msgList, /onCompressAndRetry\(pm\)/)
  assert.match(msgList, /onRetryAnyMessage\(pm\)/)
  assert.match(msgList, /onCancelUpload\(pm\.id\)/)
  assert.match(msgList, /title=\{pm\._failReason \|\| 'Failed to send'\}/)

  // Retry button gains an opt-in compact size only; the default 44px target
  // used by roomier (non-album) failed rows is unchanged.
  assert.match(retryButton, /compact = false/)
  assert.match(retryButton, /min-h-11/)
  assert.match(retryButton, /h-\[22px\]/)
  assert.match(msgList, /<MessageRetryButton compact=\{compact\} onRetry=\{\(\) => onRetryAnyMessage\(pm\)\}/)
})

test('validateChatUploadFile validates magic bytes before size check so executables never bypass security checks while oversized photos get compress guidance', async () => {
  const exeAsJpg = mockFile(
    'payload.jpg',
    'image/jpeg',
    [0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00],
    220 * 1024 * 1024
  )
  const exeRes = await validateChatUploadFile(exeAsJpg, { allowedKinds: ['image'] })
  assert.equal(exeRes.ok, false)
  assert.equal(exeRes.oversized, undefined)

  const oversizedJpg = mockFile(
    'huge-camera.jpg',
    'image/jpeg',
    [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10],
    210 * 1024 * 1024
  )
  const imgRes = await validateChatUploadFile(oversizedJpg, { allowedKinds: ['image'] })
  assert.equal(imgRes.ok, false)
  assert.equal(imgRes.oversized, true)
  assert.equal(imgRes.kind, 'image')
  assert.match(imgRes.error, new RegExp(`photos up to ${CHAT_UPLOAD_LIMITS_MB.image} MB can be sent`))
  assert.match(imgRes.error, /compress/i)
})
