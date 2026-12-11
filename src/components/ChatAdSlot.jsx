import { useEffect, useSyncExternalStore } from 'react'
import { getAdsSnapshot, setAdsContext, subscribeAds } from '../utils/adManager'

/**
 * Registers the current screen's ad context with the ad manager and clears
 * it on unmount. `eligible` is owned by the host screen: it must be false
 * whenever private content is on screen (open conversation, active call,
 * blocking sheet/modal). The manager additionally enforces the route
 * allowlist, the remote kill-switch, the mobile-viewport gate, and the
 * user's opt-out — host screens cannot override any of those.
 */
export function useChatAds({ placement, eligible, dark, banner = true, native = false }) {
  const eligibleFlag = eligible === true
  const darkFlag = dark === true
  useEffect(() => {
    setAdsContext({
      placement,
      eligible: eligibleFlag,
      dark: darkFlag,
      formats: { banner: banner === true, native: native === true },
    })
    return () => setAdsContext(null)
  }, [placement, eligibleFlag, darkFlag, banner, native])
}

/**
 * In-flow spacer that reserves exactly the on-screen ad's height (0 when no
 * ad is visible) so list content is never hidden under the native bottom
 * overlay. Renders nothing on web/PWA — the native plugin is Android-only.
 */
export default function ChatAdSlot() {
  const snapshot = useSyncExternalStore(subscribeAds, getAdsSnapshot, getAdsSnapshot)
  if (!snapshot?.spacerPx) return null
  return <div aria-hidden="true" className="shrink-0" style={{ height: snapshot.spacerPx }} />
}
