import { useCallback, useEffect, useRef, useState } from 'react'
import { readEncryptedVaultEntryDetailed, writeEncryptedVaultEntry } from '../utils/localVault'
import { readWallpaperPhoto, wallpaperKey } from '../utils/chatWallpaper'
import { sameId } from '../utils/ids'

const RETRY_DELAYS_MS = [500, 1500, 3500]

// Keep at most the open chat's photo in memory. Scope both the render and
// pending reads to the owner, their unlocked identity public key and the
// current room. Transient IndexedDB failures (e.g. iOS WebKit backgrounding)
// keep the current photo on screen and retry instead of caching null.
export function useWallpaperPhoto(userId, identity, roomId) {
  const key = wallpaperKey(roomId)
  const identityKey = identity?.publicKeyB64 || ''
  const [loaded, setLoaded] = useState(null)
  const loadedRef = useRef(loaded)
  loadedRef.current = loaded
  const generation = useRef(0)
  const retryTimerRef = useRef(null)
  const canRead = Boolean(userId && key && identity?.privateKey && identityKey)
  const current = canRead
    && sameId(loaded?.userId, userId)
    && loaded.key === key
    && loaded.identityKey === identityKey

  const clearRetryTimer = () => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }
  }

  useEffect(() => {
    const request = ++generation.current
    clearRetryTimer()
    if (!canRead) {
      setLoaded(null)
      return undefined
    }

    let attempt = 0
    const runRead = () => {
      if (generation.current !== request) return
      readEncryptedVaultEntryDetailed(userId, identity, key).then((result) => {
        if (generation.current !== request) return
        if (result.status === 'error') {
          setLoaded((prev) => {
            if (prev && sameId(prev.userId, userId) && prev.key === key && prev.identityKey === identityKey) {
              return { ...prev, loadError: true }
            }
            return { userId, identityKey, key, photo: null, loadError: true }
          })
          if (attempt < RETRY_DELAYS_MS.length) {
            const delay = RETRY_DELAYS_MS[attempt++]
            clearRetryTimer()
            retryTimerRef.current = setTimeout(runRead, delay)
          }
          return
        }
        clearRetryTimer()
        if (result.status === 'locked') return
        setLoaded({
          userId,
          identityKey,
          key,
          photo: result.status === 'ok' ? readWallpaperPhoto(result.data) : null,
          loadError: false,
        })
      }).catch(() => {
        if (generation.current !== request) return
        if (attempt < RETRY_DELAYS_MS.length) {
          const delay = RETRY_DELAYS_MS[attempt++]
          clearRetryTimer()
          retryTimerRef.current = setTimeout(runRead, delay)
        } else {
          setLoaded((prev) => {
            if (prev && sameId(prev.userId, userId) && prev.key === key && prev.identityKey === identityKey) {
              return { ...prev, loadError: true }
            }
            return { userId, identityKey, key, photo: null, loadError: true }
          })
        }
      })
    }

    runRead()

    const handleResume = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      const prev = loadedRef.current
      const needsRetry = prev?.loadError
        && sameId(prev.userId, userId)
        && prev.key === key
        && prev.identityKey === identityKey
      if (needsRetry) {
        attempt = 0
        runRead()
      }
    }

    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', handleResume)
    if (typeof window !== 'undefined') window.addEventListener('pageshow', handleResume)

    return () => {
      generation.current++
      clearRetryTimer()
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', handleResume)
      if (typeof window !== 'undefined') window.removeEventListener('pageshow', handleResume)
    }
    // identityKey represents the cryptographic key material; identity object
    // identity refreshes (same key) must not drop the displayed wallpaper.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRead, userId, identityKey, key])

  const savePhoto = useCallback(async (photo) => {
    if (!canRead) throw new Error('Unlock your encrypted chats before saving a photo.')
    clearRetryTimer()
    const request = ++generation.current
    const saved = await writeEncryptedVaultEntry(userId, identity, key, photo || {}).catch(() => false)
    if (!saved) throw new Error('Could not save the wallpaper. Check device storage and try again.')
    if (generation.current !== request) return false
    setLoaded({ userId, identityKey, key, photo, loadError: false })
    return true
  }, [canRead, userId, identity, identityKey, key])

  return {
    photo: current ? loaded.photo : null,
    loading: canRead && !current,
    loadError: Boolean(current && loaded.loadError),
    savePhoto,
  }
}
