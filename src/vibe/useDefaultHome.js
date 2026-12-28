import { useCallback, useLayoutEffect, useState } from 'react'
import {
  normalizeDefaultHome,
  readDefaultHomePref,
  subscribeDefaultHomePref,
  writeDefaultHomePref,
} from './vibeNavHelpers'

/**
 * Account-scoped Default Home page preference ('chat' | 'vibe').
 * Stays live-synced across Vibe 3-dot settings, Buffy tips, and other tabs.
 */
export function useDefaultHome(userId) {
  const [defaultHome, setDefaultHomeState] = useState(() => readDefaultHomePref(userId))

  useLayoutEffect(() => {
    if (typeof window === 'undefined') return undefined
    setDefaultHomeState(readDefaultHomePref(userId))
    return subscribeDefaultHomePref(userId, setDefaultHomeState)
  }, [userId])

  const setDefaultHome = useCallback((nextPage) => {
    const normalized = normalizeDefaultHome(nextPage)
    const saved = writeDefaultHomePref(userId, normalized)
    if (saved) setDefaultHomeState(normalized)
    return saved
  }, [userId])

  return { defaultHome, setDefaultHome }
}
