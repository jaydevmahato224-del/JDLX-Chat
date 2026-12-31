import { memo, useEffect, useRef, useState } from 'react'
import JdlxBuddySvg from './buddy/JdlxBuddySvg'
import { useBuddyPrefs } from '../buddy/useBuddyPrefs'
import { resolveEffectiveMotion } from '../buddy/buddyEngine'

/**
 * Compact inline JDLX Buddy guide for the multi-step account creation wizard.
 * Honors the user's saved Buddy preferences (enabled, costume, motion preset)
 * and prefers-reduced-motion while guiding each step with playful micro-hops.
 */
const SignupBuddyGuide = memo(function SignupBuddyGuide({ guide, isLight = false }) {
  const { prefs } = useBuddyPrefs(null)
  const [tapWave, setTapWave] = useState(false)
  const [prefersReduced, setPrefersReduced] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  })
  const tapTimerRef = useRef(null)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (e) => setPrefersReduced(Boolean(e.matches))
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  useEffect(() => () => {
    if (tapTimerRef.current) clearTimeout(tapTimerRef.current)
  }, [])

  if (!prefs.enabled || !guide?.message) return null

  const effectiveMotion = resolveEffectiveMotion(prefs.motionIntensity, prefersReduced)
  const motionPaused = effectiveMotion === 'off'

  const handleTap = () => {
    if (tapTimerRef.current) clearTimeout(tapTimerRef.current)
    setTapWave(true)
    tapTimerRef.current = setTimeout(() => {
      setTapWave(false)
      tapTimerRef.current = null
    }, 950)
  }

  const toneClass =
    guide.tone === 'error'
      ? isLight
        ? 'border-rose-200/90 bg-rose-50/90 text-rose-800'
        : 'border-rose-500/30 bg-rose-500/[0.1] text-rose-200'
      : guide.tone === 'warn'
        ? isLight
          ? 'border-amber-300/90 bg-amber-50/90 text-amber-900'
          : 'border-amber-400/30 bg-amber-400/[0.09] text-amber-200'
        : guide.tone === 'success'
          ? isLight
            ? 'border-emerald-200/90 bg-emerald-50/90 text-emerald-800'
            : 'border-emerald-500/25 bg-emerald-500/[0.09] text-emerald-200'
          : isLight
            ? 'border-slate-200/90 bg-white/90 text-slate-700 shadow-[0_6px_18px_-12px_rgba(15,23,42,0.2)]'
            : 'border-white/[0.1] bg-white/[0.05] text-zinc-200'

  const tailBorder =
    guide.tone === 'error'
      ? isLight ? 'border-rose-200/90 bg-rose-50' : 'border-rose-500/30 bg-[#1a1114]'
      : guide.tone === 'warn'
        ? isLight ? 'border-amber-300/90 bg-amber-50' : 'border-amber-400/30 bg-[#19160d]'
        : guide.tone === 'success'
          ? isLight ? 'border-emerald-200/90 bg-emerald-50' : 'border-emerald-500/25 bg-[#0f1916]'
          : isLight ? 'border-slate-200/90 bg-white' : 'border-white/[0.1] bg-[#14161b]'

  return (
    <div className="mb-4 flex items-center gap-2.5" data-signup-buddy="true">
      <button
        type="button"
        onClick={handleTap}
        aria-label="JDLX Buddy helper"
        className={`relative flex h-12 w-12 shrink-0 cursor-pointer items-center justify-center rounded-2xl transition-transform duration-150 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 ${
          isLight ? 'bg-amber-100/65' : 'bg-amber-400/[0.09]'
        }`}
      >
        <span
          key={`${guide.cueKey}-${tapWave ? 'tap' : 'cue'}`}
          className={`inline-flex items-center justify-center ${motionPaused ? '' : 'jdlx-buddy-cue'}`}
        >
          <JdlxBuddySvg
            state={tapWave ? 'greet' : guide.state}
            expression={tapWave ? 'wink' : guide.expression}
            costumeId={prefs.costumeId}
            motionIntensity={effectiveMotion}
            facing="right"
            size={44}
            paused={motionPaused}
            decorative
          />
        </span>
      </button>

      <div
        key={guide.cueKey}
        role="status"
        aria-live="polite"
        className={`relative min-w-0 flex-1 rounded-2xl border px-3 py-2 text-[12px] font-medium leading-snug transition-colors duration-200 ${
          motionPaused ? '' : 'jdlx-buddy-bubble'
        } ${toneClass}`}
      >
        <span
          aria-hidden="true"
          className={`absolute -left-[5px] top-1/2 h-2.5 w-2.5 -translate-y-1/2 rotate-45 border-b border-l ${tailBorder}`}
        />
        <span className="relative block break-words">{guide.message}</span>
      </div>
    </div>
  )
})

export default SignupBuddyGuide
