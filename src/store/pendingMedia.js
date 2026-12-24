import { sameId } from '../utils/ids.js'

// Files, local previews and retry data belong to the signed-in session.
// They must survive a room switch, but must never go to the history cache.
const uploads = new Map()
let lastLocalId = 0

export function nextLocalMessageId() {
  lastLocalId = Math.max(Date.now(), lastLocalId + 1)
  return -lastLocalId
}

export function registerUpload(message) {
  uploads.set(message.id, { message, busy: false, xhr: null })
}

export function getPendingUpload(tempId) {
  return uploads.get(Number(tempId))
}

export function pendingMediaForRoom(userId, roomId) {
  const messages = []
  for (const { message } of uploads.values()) {
    if (sameId(message.user_id, userId) && sameId(message.room_id, roomId)) messages.push(message)
  }
  return messages
}

export function releaseUpload(tempId) {
  const job = getPendingUpload(tempId)
  if (!job) return
  // Invalidate async preparation, token refresh and queued album commits
  // before aborting (abort can fire a synchronous event).
  uploads.delete(job.message.id)
  try { job.xhr?.abort() } catch {}
  for (const url of new Set([job.message._previewUrl, job.message.media_url])) {
    if (typeof url === 'string' && url.startsWith('blob:')) {
      setTimeout(() => { try { URL.revokeObjectURL(url) } catch {} }, 300)
    }
  }
}

export function clearPendingMedia(roomId = null) {
  for (const { message } of uploads.values()) {
    if (roomId == null || sameId(message.room_id, roomId)) releaseUpload(message.id)
  }
}
