import { apiFetch } from './apiFetch'
import { BACKEND_ORIGIN, getChatPhotoCandidates, resolveMediaUrl } from '../config'
import { getChatAttachmentKind, getMediaFileName } from './chatUiHelpers'
import { normalizeUploadFilename } from './uploadHelpers'
import { readHistoryFile } from './chatHistory'
import {
  ENCRYPTED_MEDIA_KINDS,
  buildEncryptedMediaEnvelope,
  encryptMediaBytes,
  getOrDecryptMediaBlob,
  isEncryptedMediaMessage,
  seedEncryptedMediaCache,
} from './encryptedMedia'

async function uploadSharingBlob(blob, { name, mime, kind, targetRoom, uid, token, encryptForTarget, caption = '' }) {
  const form = new FormData()
  let encMeta = null
  if (encryptForTarget && ENCRYPTED_MEDIA_KINDS.has(kind)) {
    const encrypted = await encryptMediaBytes(await blob.arrayBuffer(), {
      roomId: targetRoom,
      kind,
      mime: mime || blob.type,
      name,
    })
    const encBlob = new Blob([encrypted.encryptedBytes], { type: 'application/octet-stream' })
    form.append('file', encBlob, encrypted.uploadFilename)
    form.append('encrypted', '1')
    encMeta = { encrypted, caption }
  } else {
    const file = blob instanceof File
      ? blob
      : new File([blob], normalizeUploadFilename({ name, type: mime || blob.type }, kind), { type: mime || blob.type })
    form.append('file', file, normalizeUploadFilename({ name: file.name || name, type: file.type }, kind))
    if (kind === 'image') form.append('original', '1')
  }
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
  if (encMeta) {
    const { encrypted } = encMeta
    seedEncryptedMediaCache({
      url: result.data.url,
      keyB64: encrypted.keyB64,
      blob: blob.type === encrypted.mime ? blob : new Blob([blob], { type: encrypted.mime }),
    })
    return {
      url: result.data.url,
      encryptedMediaEnvelope: buildEncryptedMediaEnvelope({
        keyB64: encrypted.keyB64,
        mime: encrypted.mime,
        name: encrypted.name,
        size: encrypted.size,
        kind: encrypted.kind,
        caption: encMeta.caption,
      }),
    }
  }
  return { url: result.data.url, encryptedMediaEnvelope: null }
}

// Forward and Memories accept server URLs only. A locally archived attachment
// may have lost its original server reference since this room was opened.
// For E2EE `.enc` media forwarded across rooms, always decrypt and re-encrypt
// with a fresh key + target room AAD so ciphertext/keys never cross rooms.
export async function mediaForSharing(message, targetRoom, uid, identity, token, options = {}) {
  const {
    encryptForTarget = false,
    caption = '',
    sameRoomMemory = false,
    returnObject = false,
  } = options || {}
  const wrap = (url, encryptedMediaEnvelope = null) => (
    returnObject ? { url, encryptedMediaEnvelope } : url
  )

  const original = message?.media_url
  if (!original) return wrap(null, null)

  // Memories stay inside the originating room, so an encrypted source can
  // reference the existing ciphertext URL while storing `_encMedia` inside
  // the user's encrypted_snapshot.
  if (isEncryptedMediaMessage(message)) {
    const kind = message._encMedia?.kind || (message.message_type === 'video' ? 'video' : 'image')
    if (sameRoomMemory && !message.archived) {
      return wrap(original, null)
    }
    let blob = null
    if (message._fromHistory && message._fileType) {
      blob = await readHistoryFile(uid, message, identity)
    } else if (message._encMedia?.keyB64) {
      blob = await getOrDecryptMediaBlob(message, getChatPhotoCandidates(original), { roomId: message.room_id })
    } else {
      throw new Error('Encrypted media cannot be shared while locked.')
    }
    const name = message._encMedia?.name || getMediaFileName(original).replace(/^chat_[a-f0-9]+_/i, '')
    const mime = message._encMedia?.mime || blob.type
    const uploaded = await uploadSharingBlob(blob, {
      name,
      mime,
      kind,
      targetRoom,
      uid,
      token,
      encryptForTarget,
      caption,
    })
    return wrap(uploaded.url, uploaded.encryptedMediaEnvelope)
  }

  if (!message._fromHistory || !message._fileType) return wrap(original || null, null)
  if (!message.archived) {
    const url = new URL(resolveMediaUrl(original))
    if (url.origin === BACKEND_ORIGIN) {
      try {
        const response = await fetch(url, {
          method: 'HEAD', cache: 'no-store', credentials: 'omit', redirect: 'error',
          referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5000),
        })
        if (response.ok) return wrap(original, null)
      } catch { /* Use the encrypted local copy instead. */ }
    }
  }
  const file = await readHistoryFile(uid, message, identity)
  const kind = getChatAttachmentKind(message)
  const name = getMediaFileName(original).replace(/^chat_[a-f0-9]+_/i, '')
  const uploaded = await uploadSharingBlob(file, {
    name,
    mime: file.type,
    kind,
    targetRoom,
    uid,
    token,
    encryptForTarget,
    caption,
  })
  return wrap(uploaded.url, uploaded.encryptedMediaEnvelope)
}
