import { memo, useCallback, useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import JdlxBuddy from './JdlxBuddy'
import { resolveBuddyPageMode } from '../../buddy/buddyManifest'
import {
  BUDDY_PREFS_EVENT,
  dismissBuddyHint,
  readBuddyPrefs,
  writeBuddyPrefs,
} from '../../buddy/buddyPrefs'
import { isWorkspaceRoute } from '../../vibe/vibeNavHelpers'

/**
 * Mounts the shared, context-aware JDLX Buddy on every non-workspace route
 * (/login, /chat/login, /chat/invite, /about, /support, /terms, /privacy,
 * /delete-account, etc.). Syncs prefs live with ChatConversation settings.
 */
const RouteBuddyHost = memo(function RouteBuddyHost({
  userId = null,
  isLight = false,
  suppressed = false,
}) {
  const { pathname } = useLocation()
  const onWorkspace = isWorkspaceRoute(pathname)
  const pageMode = resolveBuddyPageMode(pathname)
  const [prefs, setPrefs] = useState(() => readBuddyPrefs(userId))
  const [keyboardOpen, setKeyboardOpen] = useState(
    () => typeof document !== 'undefined' && document.documentElement?.dataset?.keyboardOpen === 'true'
  )
  const [isWideViewport, setIsWideViewport] = useState(
    () => (typeof window !== 'undefined' ? window.innerWidth >= 768 : true)
  )

  useEffect(() => {
    setPrefs(readBuddyPrefs(userId))
  }, [userId])

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const onResize = () => setIsWideViewport(window.innerWidth >= 768)
    window.addEventListener('resize', onResize, { passive: true })
    window.addEventListener('orientationchange', onResize, { passive: true })
    window.visualViewport?.addEventListener?.('resize', onResize, { passive: true })
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
      window.visualViewport?.removeEventListener?.('resize', onResize)
    }
  }, [])

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver !== 'function') return undefined
    const root = document.documentElement
    const sync = () => setKeyboardOpen(root.dataset?.keyboardOpen === 'true')
    sync()
    const mo = new MutationObserver(sync)
    mo.observe(root, { attributes: true, attributeFilter: ['data-keyboard-open'] })
    return () => mo.disconnect()
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const onPrefsChanged = (event) => {
      if (event?.detail?.prefs) {
        setPrefs(event.detail.prefs)
      } else {
        setPrefs(readBuddyPrefs(userId))
      }
    }
    const onStorage = () => setPrefs(readBuddyPrefs(userId))
    window.addEventListener(BUDDY_PREFS_EVENT, onPrefsChanged)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(BUDDY_PREFS_EVENT, onPrefsChanged)
      window.removeEventListener('storage', onStorage)
    }
  }, [userId])

  const handleDismissHint = useCallback((hintId, options) => {
    setPrefs((prev) => writeBuddyPrefs(userId, dismissBuddyHint(prev, hintId, options)))
  }, [userId])

  const handleMarkHintSeen = useCallback((hintId) => {
    setPrefs((prev) => writeBuddyPrefs(userId, dismissBuddyHint(prev, hintId, { permanent: false })))
  }, [userId])

  if (onWorkspace || suppressed || keyboardOpen) return null

  return (
    <JdlxBuddy
      prefs={prefs}
      onDismissHint={handleDismissHint}
      onMarkHintSeen={handleMarkHintSeen}
      isLight={isLight}
      pageMode={pageMode}
      isVibeRoute={false}
      isWideViewport={isWideViewport}
      suppressed={suppressed || keyboardOpen}
    />
  )
})

export default RouteBuddyHost
