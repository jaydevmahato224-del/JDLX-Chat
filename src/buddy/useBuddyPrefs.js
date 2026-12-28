import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import {
  dismissBuddyHint, patchBuddyPrefs, readBuddyPrefs, resetBuddyHints,
  subscribeBuddyPrefs, writeBuddyPrefs,
} from './buddyPrefs'

// Keep synchronous preference writes and DOM events outside React updaters.
export function useBuddyPrefs(userId) {
  const [prefs, setPrefs] = useState(() => readBuddyPrefs(userId))
  const current = useRef(prefs)
  const sync = useCallback(next => {
    current.current = next
    setPrefs(next)
  }, [])

  useLayoutEffect(() => {
    if (typeof window === 'undefined') return
    sync(readBuddyPrefs(userId))
    return subscribeBuddyPrefs(userId, sync)
  }, [userId, sync])

  const save = useCallback(next => sync(writeBuddyPrefs(userId, next)), [userId, sync])
  const update = useCallback(patch => save(patchBuddyPrefs(current.current, patch)), [save])
  const dismiss = useCallback((id, options) => save(dismissBuddyHint(current.current, id, options)), [save])
  const reset = useCallback(() => save(resetBuddyHints(current.current)), [save])
  return { prefs, update, dismiss, reset }
}
