import { useCallback, useEffect, useState } from 'react'
import { getChatPhotoCandidates } from '../config'
import {
  getCachedEncryptedMediaUrl,
  getOrDecryptMediaUrl,
  isEncryptedMediaMessage,
  isEncryptedMediaUrl,
  retainEncryptedMediaUrl,
} from '../utils/encryptedMedia'

const noop = () => {}

/**
 * Resolves a displayable URL for chat image/video messages.
 *
 * - Plaintext media: returns `fallbackUrl` synchronously with zero overhead.
 * - Optimistic / local history URLs (`_previewUrl`, `_localMediaUrl`): returns immediately.
 * - Encrypted `.enc` media with `_encMedia` key: decrypts in memory via WebCrypto,
 *   caches & ref-counts the `blob:` URL, and exposes loading/error/retry states.
 * - Encrypted `.enc` media without its key (e.g. locked PIN): returns `status: 'locked'`
 *   and never passes raw ciphertext bytes to `<img>` or `<video>`.
 */
export function useDecryptedMediaUrl(message, fallbackUrl = '', { enabled = true } = {}) {
  const [retryTick, setRetryTick] = useState(0)
  const [asyncState, setAsyncState] = useState({ key: '', url: '', status: 'idle', error: '' })

  const mediaUrl = message?.media_url || ''
  const encMeta = message?._encMedia || null
  const keyB64 = encMeta?.keyB64 || ''
  const isEncrypted = isEncryptedMediaMessage(message)
  const localUrl = message?._previewUrl || message?._localMediaUrl || ''
  const cacheKey = isEncrypted && mediaUrl && keyB64
    ? `${mediaUrl.split('#')[0].split('?')[0]}|${keyB64}|${retryTick}`
    : ''

  const cachedUrl = (isEncrypted && !localUrl && mediaUrl && keyB64 && retryTick === 0)
    ? getCachedEncryptedMediaUrl(message)
    : ''

  const needsDecrypt = Boolean(
    enabled &&
    isEncrypted &&
    !localUrl &&
    !cachedUrl &&
    mediaUrl &&
    keyB64 &&
    isEncryptedMediaUrl(mediaUrl)
  )

  useEffect(() => {
    if (!enabled || !isEncrypted || localUrl || !mediaUrl || !keyB64) return undefined
    const existing = retryTick === 0 ? getCachedEncryptedMediaUrl(message) : ''
    if (existing) {
      return retainEncryptedMediaUrl(mediaUrl, keyB64)
    }
    if (!isEncryptedMediaUrl(mediaUrl)) return undefined

    let cancelled = false
    let release = () => {}

    getOrDecryptMediaUrl(message, getChatPhotoCandidates(mediaUrl), {
      roomId: message.room_id,
      force: retryTick > 0,
    })
      .then((blobUrl) => {
        if (cancelled) return
        release = retainEncryptedMediaUrl(mediaUrl, keyB64)
        setAsyncState({
          key: cacheKey,
          url: blobUrl,
          status: blobUrl ? 'ready' : 'error',
          error: blobUrl ? '' : 'Could not decrypt media',
        })
      })
      .catch((err) => {
        if (cancelled) return
        setAsyncState({
          key: cacheKey,
          url: '',
          status: 'error',
          error: err?.message || 'Could not decrypt media',
        })
      })

    return () => {
      cancelled = true
      release()
    }
  }, [enabled, isEncrypted, localUrl, mediaUrl, keyB64, cacheKey, retryTick, message])

  const retry = useCallback(() => {
    if (!isEncrypted || !keyB64) return
    setRetryTick((n) => n + 1)
  }, [isEncrypted, keyB64])

  if (!message) {
    return {
      url: fallbackUrl || '',
      status: fallbackUrl ? 'ready' : 'error',
      encrypted: false,
      locked: false,
      error: '',
      retry: noop,
    }
  }

  if (localUrl) {
    return {
      url: localUrl,
      status: 'ready',
      encrypted: isEncrypted,
      locked: false,
      error: '',
      retry: noop,
    }
  }

  if (!isEncrypted) {
    return {
      url: fallbackUrl || '',
      status: fallbackUrl ? 'ready' : 'error',
      encrypted: false,
      locked: false,
      error: '',
      retry: noop,
    }
  }

  if (!keyB64) {
    return {
      url: '',
      status: 'locked',
      encrypted: true,
      locked: true,
      error: 'Encryption key required to view this media',
      retry: noop,
    }
  }

  if (!isEncryptedMediaUrl(mediaUrl)) {
    return {
      url: fallbackUrl || '',
      status: fallbackUrl ? 'ready' : 'error',
      encrypted: true,
      locked: false,
      error: '',
      retry: noop,
    }
  }

  if (cachedUrl) {
    return {
      url: cachedUrl,
      status: 'ready',
      encrypted: true,
      locked: false,
      error: '',
      retry,
    }
  }

  if (asyncState.key === cacheKey) {
    return {
      url: asyncState.url,
      status: asyncState.status,
      encrypted: true,
      locked: false,
      error: asyncState.error,
      retry,
    }
  }

  if (needsDecrypt) {
    return {
      url: '',
      status: 'loading',
      encrypted: true,
      locked: false,
      error: '',
      retry,
    }
  }

  return {
    url: '',
    status: 'loading',
    encrypted: true,
    locked: false,
    error: '',
    retry,
  }
}
