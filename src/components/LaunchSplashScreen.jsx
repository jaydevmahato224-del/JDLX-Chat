import { memo, useEffect, useState } from 'react'
import { Lock } from 'lucide-react'
import toast from 'react-hot-toast'
import { useChatStore } from '../store/useChatStore'
import { readUpdateSafetyState } from '../utils/pwaUpdateHelper'

/**
 * Branded, logo-aligned launch splash and route loading screen.
 * Designed to hand off seamlessly from Android's static @drawable/splash
 * and index.html's #pwa-splash-loader into the hydrated React app.
 */
const LaunchSplashScreen = memo(function LaunchSplashScreen({
  isDark = true,
  isExiting = false,
  statusText = 'Private Messenger',
  showFooter = true,
  allowRetry = false,
}) {
  const officialChatLogo = useChatStore((s) => s.officialChatLogo)
  const [delayed, setDelayed] = useState(false)
  useEffect(() => {
    if (!allowRetry) return
    const timer = setTimeout(() => setDelayed(true), 8000)
    return () => clearTimeout(timer)
  }, [allowRetry])
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading JDLX Chat"
      className={`fixed inset-0 z-[9999] flex flex-col items-center justify-between overflow-hidden select-none px-6 pt-[max(1.5rem,env(safe-area-inset-top,0px))] pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] ${
        isDark ? 'bg-[#090a0c] text-white' : 'bg-[#f6f7f9] text-slate-900'
      } ${isExiting ? 'splash-screen-exit' : ''}`}
    >
      {/* Ambient Radial Golden Studio Aura */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <div
          className={`jdlx-splash-aura w-[320px] h-[320px] sm:w-[380px] sm:h-[380px] rounded-full blur-3xl ${
            isDark
              ? 'bg-[radial-gradient(circle,rgba(250,204,21,0.18)_0%,rgba(245,158,11,0.06)_45%,transparent_72%)]'
              : 'bg-[radial-gradient(circle,rgba(245,158,11,0.16)_0%,rgba(250,204,21,0.05)_48%,transparent_74%)]'
          }`}
        />
      </div>

      {/* Top Spacer for True Optical Centering */}
      <div aria-hidden="true" className="h-8 shrink-0" />

      {/* Center Brand Choreography */}
      <div className="relative z-10 flex flex-col items-center">
        <div className="relative flex items-center justify-center">
          {/* Concentric Expanding Chat-Signal Ripples */}
          <div
            aria-hidden="true"
            className={`jdlx-splash-ripple-1 pointer-events-none absolute w-[96px] h-[96px] sm:w-[104px] sm:h-[104px] rounded-[28px] border ${
              isDark ? 'border-[#facc15]/40' : 'border-amber-500/35'
            }`}
          />
          <div
            aria-hidden="true"
            className={`jdlx-splash-ripple-2 pointer-events-none absolute w-[96px] h-[96px] sm:w-[104px] sm:h-[104px] rounded-[28px] border ${
              isDark ? 'border-[#facc15]/25' : 'border-amber-500/25'
            }`}
          />

          {/* Rotating Subtle Golden Halo Arc */}
          <div
            aria-hidden="true"
            className="jdlx-splash-orbit pointer-events-none absolute -inset-2 rounded-[32px] opacity-65 blur-[2px]"
            style={{
              background: isDark
                ? 'conic-gradient(from 0deg, rgba(250,204,21,0.55) 0deg, rgba(245,158,11,0.12) 95deg, transparent 170deg, transparent 360deg)'
                : 'conic-gradient(from 0deg, rgba(217,119,6,0.4) 0deg, rgba(245,158,11,0.1) 95deg, transparent 170deg, transparent 360deg)',
            }}
          />

          {/* Official JDLX Squircle Badge (Seamless match with Android splash.png) */}
          <div
            className={`jdlx-splash-emblem relative w-[88px] h-[88px] sm:w-[96px] sm:h-[96px] rounded-[26px] bg-white overflow-hidden flex items-center justify-center p-1.5 ${
              isDark
                ? 'ring-1 ring-[#facc15]/40 shadow-[0_24px_60px_-14px_rgba(250,204,21,0.32)]'
                : 'ring-1 ring-amber-400/50 shadow-[0_20px_50px_-16px_rgba(180,83,9,0.28)]'
            }`}
          >
            <img
              src={officialChatLogo || '/logo192.png'}
              alt="JDLX Chat"
              className="relative z-10 w-full h-full object-contain"
            />

            {/* Diagonal Specular Sheen */}
            <div
              aria-hidden="true"
              className="jdlx-splash-sheen pointer-events-none absolute inset-y-0 left-0 w-10 z-20"
              style={{
                background:
                  'linear-gradient(90deg, transparent 0%, rgba(250, 204, 21, 0.36) 50%, transparent 100%)',
              }}
            />
          </div>

          {/* Floating Mini Speech-Bubble Badge Echoing the Logo's 3 Typing Dots */}
          <div
            aria-hidden="true"
            className={`jdlx-splash-bubble-badge absolute -top-2.5 -right-3 z-20 flex items-center gap-1 px-2.5 py-1.5 rounded-2xl rounded-bl-[4px] border shadow-xl ${
              isDark
                ? 'bg-[#121318] border-[#facc15]/60 shadow-black/70'
                : 'bg-slate-900 border-amber-400/70 shadow-slate-900/20'
            }`}
          >
            <span className="jdlx-splash-dot w-1.5 h-1.5 rounded-full bg-[#facc15]" />
            <span className="jdlx-splash-dot w-1.5 h-1.5 rounded-full bg-[#facc15]" />
            <span className="jdlx-splash-dot w-1.5 h-1.5 rounded-full bg-[#facc15]" />
          </div>
        </div>

        {/* Brand Wordmark */}
        <div className="jdlx-splash-wordmark mt-6 flex items-baseline gap-1.5">
          <span className="text-[22px] sm:text-2xl font-black tracking-tight">
            JDLX
          </span>
          <span
            className={`text-[22px] sm:text-2xl font-black tracking-tight bg-clip-text text-transparent ${
              isDark
                ? 'bg-gradient-to-r from-[#fde047] via-[#facc15] to-[#f59e0b]'
                : 'bg-gradient-to-r from-amber-600 via-amber-500 to-yellow-600'
            }`}
          >
            Chat
          </span>
        </div>

        {/* Sleek Shimmer Progress Bar */}
        <div
          aria-hidden="true"
          className={`mt-4 w-32 h-[3px] rounded-full overflow-hidden ${
            isDark ? 'bg-white/10' : 'bg-slate-900/10'
          }`}
        >
          <div
            className="jdlx-splash-progress-beam h-full w-14 rounded-full"
            style={{
              background: isDark
                ? 'linear-gradient(90deg, transparent, #facc15, #fef08a, transparent)'
                : 'linear-gradient(90deg, transparent, #d97706, #f59e0b, transparent)',
            }}
          />
        </div>

        {/* Live Status Pill */}
        <p
          className={`mt-3 text-[11px] font-semibold uppercase tracking-[0.16em] ${
            isDark ? 'text-zinc-400' : 'text-slate-500'
          }`}
        >
          {delayed ? 'Connection delayed' : statusText}
        </p>
        {delayed && (
          <div className="mt-4 flex flex-col items-center gap-3 text-center">
            <p className={`text-sm ${isDark ? 'text-zinc-300' : 'text-slate-600'}`}>
              {navigator.onLine === false ? 'You’re offline. Reconnect to continue.' : 'Chat is taking longer than usual to load.'}
            </p>
            <button
              type="button"
              className="rounded-full bg-amber-400 px-6 py-2.5 text-sm font-semibold text-zinc-950"
              onClick={() => {
                const { hasActiveCall, isSending } = readUpdateSafetyState()
                if (hasActiveCall || isSending) {
                  toast('Wait for the call, message or status upload to finish before retrying.')
                  return
                }
                window.location.reload()
              }}
            >
              Retry
            </button>
          </div>
        )}
      </div>

      {/* Bottom Encryption Trust & Developer Attribution Footer */}
      {showFooter ? (
        <div className="relative z-10 flex flex-col items-center gap-2.5">
          <div
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-[10px] font-bold tracking-[0.14em] uppercase ${
              isDark
                ? 'bg-white/[0.03] border-white/[0.08] text-zinc-400'
                : 'bg-white/80 border-slate-200/80 text-slate-500 shadow-xs'
            }`}
          >
            <Lock className={`w-3 h-3 ${isDark ? 'text-[#facc15]' : 'text-amber-600'}`} />
            <span>End-to-End Encrypted</span>
          </div>

          <div className="flex flex-col items-center text-center">
            <span
              className={`text-[10px] font-semibold tracking-[0.18em] lowercase leading-none ${
                isDark ? 'text-zinc-500' : 'text-slate-400'
              }`}
            >
              from
            </span>
            <span
              className={`mt-1 text-xs font-extrabold tracking-[0.03em] leading-tight ${
                isDark ? 'text-zinc-200' : 'text-slate-800'
              }`}
            >
              JDLX{' '}
              <span
                className={`bg-clip-text text-transparent ${
                  isDark
                    ? 'bg-gradient-to-r from-[#fde047] via-[#facc15] to-[#f59e0b]'
                    : 'bg-gradient-to-r from-amber-600 via-amber-500 to-yellow-600'
                }`}
              >
                Official
              </span>
            </span>
          </div>
        </div>
      ) : (
        <div aria-hidden="true" className="h-8 shrink-0" />
      )}
    </div>
  )
})

export default LaunchSplashScreen
