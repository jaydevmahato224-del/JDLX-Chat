import { memo, useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import JdlxBuddy from './JdlxBuddy'
import { resolveBuddyPageMode } from '../../buddy/buddyManifest'
import { useBuddyPrefs } from '../../buddy/useBuddyPrefs'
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
  if (isWorkspaceRoute(pathname) || suppressed) return null
  return <RouteCompanion key={userId ?? 'guest'} userId={userId} isLight={isLight}
    pageMode={resolveBuddyPageMode(pathname)} />
})

function RouteCompanion({ userId, isLight, pageMode }) {
  const { prefs, dismiss } = useBuddyPrefs(userId)
  const [keyboardOpen, setKeyboardOpen] = useState(
    () => typeof document !== 'undefined' && document.documentElement?.dataset?.keyboardOpen === 'true'
  )
  const [isWideViewport, setIsWideViewport] = useState(
    () => (typeof window !== 'undefined' ? window.innerWidth >= 768 : true)
  )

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

  if (!prefs.enabled) return null

  return (
    <JdlxBuddy
      prefs={prefs}
      onDismissHint={dismiss}
      onMarkHintSeen={dismiss}
      isLight={isLight}
      pageMode={pageMode}
      isVibeRoute={false}
      isWideViewport={isWideViewport}
      suppressed={keyboardOpen}
    />
  )
}

export default RouteBuddyHost
