import { useCallback, useEffect, useRef, useState } from 'react'
import { readEncryptedVaultEntry, writeEncryptedVaultEntry } from '../utils/localVault'
import { readWallpaperPhoto, wallpaperKey } from '../utils/chatWallpaper'

// Keep at most the open chat's photo in memory. Scope both the render and
// pending reads to the owner, their unlocked identity and the current room.
export function useWallpaperPhoto(userId, identity, roomId) {
  const key = wallpaperKey(roomId)
  const [loaded, setLoaded] = useState(null)
  const generation = useRef(0)
  const canRead = Boolean(userId && key && identity?.privateKey)
  const current = canRead && loaded?.userId === userId && loaded.key === key && loaded.identity === identity
  useEffect(() => {
    const request = ++generation.current
    if (!canRead) {
      setLoaded(null)
      return
    }
    readEncryptedVaultEntry(userId, identity, key).then((record) => {
      if (generation.current !== request) return
      setLoaded({ userId, identity, key, photo: readWallpaperPhoto(record) })
    }).catch(() => {
      if (generation.current === request) setLoaded({ userId, identity, key, photo: null })
    })
    return () => { generation.current++ }
  }, [canRead, userId, identity, key])

  const savePhoto = useCallback(async (photo) => {
    if (!canRead) throw new Error('Unlock your encrypted chats before saving a photo.')
    const request = ++generation.current
    const saved = await writeEncryptedVaultEntry(userId, identity, key, photo || {}).catch(() => false)
    if (!saved) throw new Error('Could not save the wallpaper. Check device storage and try again.')
    if (generation.current !== request) return false
    setLoaded({ userId, identity, key, photo })
    return true
  }, [canRead, userId, identity, key])

  return { photo: current ? loaded.photo : null, loading: canRead && !current, savePhoto }
}
