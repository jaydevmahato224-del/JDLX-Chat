import { apiFetch } from './apiFetch'
import { BACKEND_ORIGIN, resolveMediaUrl } from '../config'
import { getChatAttachmentKind, getMediaFileName } from './chatUiHelpers'
import { normalizeUploadFilename } from './uploadHelpers'
import { readHistoryFile } from './chatHistory'

// Forward and Memories accept server URLs only. A locally archived attachment
// may have lost its original server reference since this room was opened.
export async function mediaForSharing(message, targetRoom, uid, identity, token) {
  const original = message.media_url
  if (!original || !message._fromHistory || !message._fileType) return original || null
  if (!message.archived) {
    const url = new URL(resolveMediaUrl(original))
    if (url.origin === BACKEND_ORIGIN) {
      try {
        const response = await fetch(url, {
          method: 'HEAD', cache: 'no-store', credentials: 'omit', redirect: 'error',
          referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5000),
        })
        if (response.ok) return original
      } catch { /* Use the encrypted local copy instead. */ }
    }
  }
  const file = await readHistoryFile(uid, message, identity)
  const kind = getChatAttachmentKind(message)
  const name = getMediaFileName(original).replace(/^chat_[a-f0-9]+_/i, '')
  const form = new FormData()
  form.append('file', file, normalizeUploadFilename({ name, type: file.type }, kind))
  form.append('kind', kind)
  form.append('room_id', String(targetRoom))
  form.append('expected_sender_id', String(uid))
  const response = await apiFetch('/chat/upload', {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form, timeoutMs: 600000,
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result?.success || !result.data?.url) {
    throw new Error('Could not upload the saved attachment. Please try again.')
  }
  return result.data.url
}
