/**
 * Pure performance & decryption-reuse helpers for useChatStore.
 * Preserves 100% of E2EE security invariants while eliminating redundant
 * WebCrypto work on unchanged messages, permanently unrecoverable historical rows,
 * and duplicate overlapping room/inbox fetches.
 */

// Let the main thread service input between bursts of IndexedDB/WebCrypto
// work. Never expose a partial page if the room or account changed.
export async function mapChatBatches(rows, mapper, isCurrent) {
  const device = globalThis.navigator
  const width = device?.deviceMemory <= 4 || device?.hardwareConcurrency <= 4 ? 6 : 12
  const result = []
  for (let i = 0; i < rows.length; i += width) {
    if (i) await new Promise((resolve) => setTimeout(resolve, 0))
    if (!isCurrent()) return null
    const batch = await Promise.all(rows.slice(i, i + width).map(mapper))
    result.push(...batch)
  }
  return isCurrent() ? result : null
}

export function buildRoomDecryptKeySignature({
  roomId = '',
  myPublicKey = '',
  peerPublicKey = '',
  roomSecret = '',
} = {}) {
  return [
    String(roomId ?? ''),
    String(myPublicKey || ''),
    String(peerPublicKey || ''),
    String(roomSecret || ''),
  ].join('|')
}

export function isMessageLockedPlaceholder(msg) {
  if (!msg) return false
  return Boolean(msg._locked || msg.message === '🔒 [Encrypted Message]')
}

// A POST confirms one outgoing message only. Incoming rows with smaller
// IDs can still be in flight. Advance polling only from ordered pages/events.
export function newestSyncedMessageId(messages) {
  let latest = 0
  for (const row of messages) {
    if (Number.isSafeInteger(row?.id) && !row._awaitingSync && row.id > latest) latest = row.id
  }
  return latest
}

/**
 * Returns true only when the current room holds at least one locked message that
 * has NOT already failed under `currentKeySig`. When keys/secrets haven't changed,
 * keeps incremental `after_id` polling fast instead of falling back to full-page
 * ?limit=35 decrypt loops on every single broadcast.
 */
export function shouldRetryLockedMessages(existingMessages, currentKeySig) {
  if (!Array.isArray(existingMessages) || existingMessages.length === 0) return false
  return existingMessages.some((m) => (
    isMessageLockedPlaceholder(m) &&
    m?._attemptedKeySig !== currentKeySig
  ))
}

/**
 * Reuses an already-decrypted confirmed message when its ciphertext and active
 * room key signature are unchanged, updating only mutable server metadata
 * (read/delivered flags, reactions, edits, delete state).
 */
export function reuseDecryptedMessageIfValid(serverMsg, existingById, currentKeySig) {
  if (!serverMsg || serverMsg.id == null || !existingById || serverMsg.archived) return null
  const prev = existingById.get(serverMsg.id) || existingById.get(String(serverMsg.id))
  if (!prev) return null
  if (prev._locked || prev._e2eeTampered || prev._downgraded) return null
  if (prev._decryptedKeySig !== currentKeySig) return null

  const serverRaw = serverMsg.raw_message ?? serverMsg.message ?? ''
  const prevRaw = prev.raw_message ?? prev.message ?? ''
  if (serverRaw !== prevRaw) return null

  return {
    ...serverMsg,
    is_e2e_encrypted: prev.is_e2e_encrypted,
    message: prev.message,
    ...(prev.raw_message ? { raw_message: prev.raw_message } : {}),
    ...(prev._encMedia ? { _encMedia: prev._encMedia } : {}),
    _locked: false,
    _downgraded: false,
    _e2eeTampered: false,
    _unencryptedWarning: Boolean(prev._unencryptedWarning),
    _e2eeVersion: prev._e2eeVersion,
    _decryptedKeySig: currentKeySig,
  }
}

/**
 * Stamps decrypted/attempted rows with key signatures so subsequent fetches know
 * whether decryption succeeded under `currentKeySig` or already failed under it.
 */
export function stampMessageKeySignature(msg, currentKeySig) {
  if (!msg) return msg
  if (isMessageLockedPlaceholder(msg) || msg._e2eeTampered) {
    return { ...msg, _attemptedKeySig: currentKeySig }
  }
  return { ...msg, _decryptedKeySig: currentKeySig }
}

/**
 * Bounded LRU-ish Map helper for in-memory decrypted conversation previews.
 */
export function getCachedPreviewDecryption(cacheMap, cacheKey) {
  if (!cacheMap || !cacheKey || !cacheMap.has(cacheKey)) return null
  const val = cacheMap.get(cacheKey)
  cacheMap.delete(cacheKey)
  cacheMap.set(cacheKey, val)
  return val
}

export function setCachedPreviewDecryption(cacheMap, cacheKey, value, maxSize = 500) {
  if (!cacheMap || !cacheKey || !value || value.locked || value.downgraded || value.tampered) {
    return
  }
  if (cacheMap.has(cacheKey)) {
    cacheMap.delete(cacheKey)
  } else if (cacheMap.size >= maxSize) {
    const oldestKey = cacheMap.keys().next().value
    if (oldestKey !== undefined) cacheMap.delete(oldestKey)
  }
  cacheMap.set(cacheKey, value)
}
