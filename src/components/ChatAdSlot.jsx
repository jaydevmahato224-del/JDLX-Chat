import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  fetchAdDebugState,
  getAdsConfigSnapshot,
  getAdsSnapshot,
  setAdsContext,
  subscribeAds,
} from '../utils/adManager'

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

/**
 * Debug-build only diagnostic badge (bottom-left, pointer-events none).
 * Polls the native plugin state every 2s and renders ONLY when the native
 * side reports a debuggable build — release builds never show it. Exists
 * so ad load failures can be pinpointed from a screenshot:
 * cfg ON/OFF · init stage · native/banner last outcomes · container kids.
 */
export function AdDebugBadge() {
  const [dbg, setDbg] = useState(null)

  useEffect(() => {
    let alive = true
    let timer = null
    let attempts = 0
    const poll = async () => {
      const state = await fetchAdDebugState()
      if (!alive) return
      if (state?.isDebugBuild) {
        setDbg(state)
        timer = setTimeout(poll, 2000)
        return
      }
      if (state && state.isDebugBuild === false) return // release build: never show, stop polling
      // Transient null (bridge/plugin not ready on first polls): retry a
      // few times before giving up so a late bridge cannot hide the badge.
      attempts += 1
      if (attempts <= 10) timer = setTimeout(poll, 1000)
    }
    poll()
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
    }
  }, [])

  if (!dbg?.isDebugBuild) return null
  const cfg = getAdsConfigSnapshot()
  const cfgText = cfg ? (cfg.ads_enabled ? 'ON' : 'OFF')
    : dbg.configPending ? 'loading' : dbg.configFailures ? 'retry' : 'idle'
  return (
    <div
      aria-hidden="true"
      style={{ bottom: `calc(${getAdsSnapshot().spacerPx + 8}px + env(safe-area-inset-bottom, 0px))` }}
      className="fixed left-2 bottom-2 z-[9999998] pointer-events-none rounded-lg bg-black/75 border border-emerald-400/40 px-2.5 py-1.5 font-mono text-[9px] leading-relaxed text-emerald-300 shadow-xl"
    >
      <div>ADS cfg:{cfgText} init:{dbg.init || '?'} att:{dbg.initAttempted ? 1 : 0}</div>
      <div>nat:{dbg.native} ban:{dbg.banner}</div>
      <div>kids:{dbg.containerChildren} vis:{dbg.containerVisible ? 1 : 0} batt:{dbg.bannerAttached ? 1 : 0} natt:{dbg.nativeAttached ? 1 : 0}</div>
    </div>
  )
}
