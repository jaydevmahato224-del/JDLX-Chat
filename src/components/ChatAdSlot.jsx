import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { spacerPxForFormat } from '../utils/adPolicy'
import { ArrowUpRight } from 'lucide-react'
import {
  allowPlayAds,
  playAdsChoice,
  setAdsOptOut,
  dismissEmptyAdFrame,
  revealAdFrame,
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
  // Clear the previous screen's placement before the browser paints a chat.
  useLayoutEffect(() => {
    setAdsContext({
      placement,
      eligible: eligibleFlag,
      dark: darkFlag,
      formats: { banner: banner === true, native: native === true },
    })
    return () => setAdsContext(null)
  }, [placement, eligibleFlag, darkFlag, banner, native])
}

function SponsoredFrame({ height, zone }) {
  const frame = useRef(null)
  const [ready, setReady] = useState(false)

  useLayoutEffect(() => {
    // Even an old worker returning the app shell can trigger iframe.onload.
    // Only reveal the isolated document after its own loader identifies it.
    const timeout = setTimeout(dismissEmptyAdFrame, 12_000)
    function onMessage(event) {
      // Without allow-same-origin, only this WindowProxy may signal us.
      if (event.origin !== 'null' || event.source !== frame.current?.contentWindow) return
      if (event.data === 'jdlx:slot:ready') setReady(true)
      if (event.data === 'jdlx:slot:panel') {
        clearTimeout(timeout)
        revealAdFrame()
      }
      if (event.data === 'jdlx:slot:empty') dismissEmptyAdFrame()
    }
    window.addEventListener('message', onMessage)
    return () => {
      clearTimeout(timeout)
      window.removeEventListener('message', onMessage)
    }
  }, [])

  return (
    <aside
      aria-label="Sponsored"
      aria-hidden={!height}
      inert={!height}
      className="shrink-0 overflow-hidden"
      style={{ height }}
    >
      <span className="block h-5 border-t border-slate-400/20 px-3 text-[10px] font-medium leading-5 opacity-75">
        Sponsored · Monetag
      </span>
      <iframe
        ref={frame}
        title="Sponsored offers by Monetag"
        src={zone ? `/sponsored.html?zone=${encodeURIComponent(zone)}#slot` : '/sponsored.html#slot'}
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        loading="eager"
        scrolling="no"
        tabIndex={height ? 0 : -1}
        className="block w-full border-0"
        height={spacerPxForFormat('inpage') - 20}
        style={{ visibility: ready ? 'visible' : 'hidden' }}
      />
    </aside>
  )
}

export function PlayAdPreference() {
  const choice = useSyncExternalStore(subscribeAds, playAdsChoice, playAdsChoice)
  return (
    <div className="mt-3 border-t border-current/15 pt-2 text-xs leading-relaxed">
      <p className="font-semibold">Optional ads on this device</p>
      <p>{choice === 'on' ? 'Start.io ads allowed' : choice === 'off' ? 'Ads off' : 'Ads off until you choose Allow ads.'}</p>
      {choice !== 'ask' && (
        <button type="button" className="min-h-10 font-semibold underline underline-offset-4"
          onClick={() => setAdsOptOut(choice === 'on')}>
          {choice === 'on' ? 'Turn off ads' : 'Review ad choice'}
        </button>
      )}
      {choice === 'off' && <p>Restart the app to end any running ad SDK session.</p>}
    </div>
  )
}

// Removing the slot also unloads the isolated web document and its script.
export default function ChatAdSlot() {
  const snapshot = useSyncExternalStore(subscribeAds, getAdsSnapshot, getAdsSnapshot)
  if (snapshot.visibleFormat === 'consent') {
    return (
      <aside aria-label="Optional ads" style={{ height: snapshot.spacerPx }}
        className="shrink-0 overflow-y-auto border-t border-current/15 p-3 text-xs leading-relaxed">
        <p className="font-semibold">Allow Start.io ads on this device?</p>
        <p>For advertising, Start.io may collect and share your IP, advertising ID, app activity,
          installed app information and approximate or precise location if permitted. It also collects diagnostics.
          Chat works either way. Change this in About.</p>
        <div className="flex gap-2 mt-2">
          <button type="button" className="flex-1 min-h-11 rounded-xl border border-current/30 font-semibold"
            onClick={() => setAdsOptOut(true)}>No thanks</button>
          <button type="button" className="flex-1 min-h-11 rounded-xl border border-current/30 font-semibold"
            onClick={allowPlayAds}>Allow ads</button>
        </div>
      </aside>
    )
  }
  if (snapshot.visibleFormat === 'inpage') {
    return <SponsoredFrame key={snapshot.inpageZone} height={snapshot.spacerPx} zone={snapshot.inpageZone || ''} />
  }
  if (!snapshot?.spacerPx) return null
  if (snapshot.sponsoredLink) {
    return (
      <aside
        aria-label="Sponsored"
        className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-400/20 px-4 text-xs"
        style={{ height: snapshot.spacerPx }}
      >
        <span className="font-medium opacity-75">Sponsored · Monetag</span>
        <a
          href={snapshot.sponsoredLink}
          target="_blank"
          rel="sponsored nofollow noopener noreferrer"
          referrerPolicy="no-referrer"
          className="inline-flex min-h-10 shrink-0 items-center gap-1 font-semibold underline underline-offset-4"
        >
          View offer <ArrowUpRight aria-hidden="true" size={14} />
        </a>
      </aside>
    )
  }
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
