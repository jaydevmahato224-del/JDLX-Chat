import { memo, useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { readUpdateSafetyState } from '../utils/pwaUpdateHelper'

const SIZE_CLASSES = {
  xs: 'h-3.5 w-3.5 border-[2px]',
  sm: 'h-4 w-4 border-[2px]',
  md: 'h-7 w-7 border-[2.5px]',
  lg: 'h-10 w-10 border-[3px]',
}

function spinnerToneClass(tone, isDark) {
  if (tone === 'current') {
    return 'border-current/25 border-t-current'
  }
  if (tone === 'muted') {
    return isDark
      ? 'border-white/15 border-t-zinc-300'
      : 'border-slate-300/70 border-t-slate-600'
  }
  return isDark
    ? 'border-white/[0.12] border-t-[#facc15]'
    : 'border-slate-200 border-t-amber-500'
}

/**
 * Plain, clean circular spinner that stays crisp on both dark and light themes
 * and respects prefers-reduced-motion.
 */
export const CircularSpinner = memo(function CircularSpinner({
  size = 'md',
  tone = 'accent',
  isDark = true,
  className = '',
}) {
  const sizeClass = SIZE_CLASSES[size] || SIZE_CLASSES.md
  const toneClass = spinnerToneClass(tone, isDark)
  return (
    <span
      aria-hidden="true"
      className={`jdlx-circular-spinner inline-block shrink-0 rounded-full ${sizeClass} ${toneClass} ${className}`}
    />
  )
})

/**
 * Plain, simple circular loading screen / overlay for route transitions,
 * lazy sheets, and session hydration — keeps the UI calm and clearly alive
 * without reusing the heavy cold-start splash screen.
 */
export const PageLoader = memo(function PageLoader({
  isDark = true,
  label = 'Loading…',
  detail = '',
  overlay = false,
  zIndexClass = 'z-50',
  allowRetry = false,
  onRetry = null,
}) {
  const [delayed, setDelayed] = useState(false)

  useEffect(() => {
    if (!allowRetry) return undefined
    const timer = setTimeout(() => setDelayed(true), 8000)
    return () => clearTimeout(timer)
  }, [allowRetry])

  const handleRetry = () => {
    if (typeof onRetry === 'function') {
      onRetry()
      return
    }
    const { hasActiveCall, isSending } = readUpdateSafetyState()
    if (hasActiveCall || isSending) {
      toast('Wait for the call, message or status upload to finish before retrying.')
      return
    }
    window.location.reload()
  }

  const surfaceClass = overlay
    ? isDark
      ? 'bg-[#090a0c]/82 backdrop-blur-sm text-zinc-100'
      : 'bg-[#f6f7f9]/85 backdrop-blur-sm text-slate-900'
    : isDark
      ? 'bg-[#090a0c] text-zinc-100'
      : 'bg-[#f6f7f9] text-slate-900'

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={label || 'Loading'}
      className={`fixed inset-0 ${zIndexClass} flex flex-col items-center justify-center px-6 text-center select-none ${surfaceClass}`}
    >
      <div className="flex flex-col items-center gap-3.5 max-w-xs">
        <CircularSpinner size="lg" tone="accent" isDark={isDark} />

        {label && (
          <p className={`text-[13.5px] font-semibold tracking-tight ${
            isDark ? 'text-zinc-200' : 'text-slate-700'
          }`}>
            {delayed ? 'Connection delayed' : label}
          </p>
        )}

        {(delayed || detail) && (
          <p className={`text-xs leading-relaxed ${
            isDark ? 'text-zinc-400' : 'text-slate-500'
          }`}>
            {delayed
              ? (typeof navigator !== 'undefined' && navigator.onLine === false
                ? 'You appear to be offline. Reconnect to continue.'
                : 'This page is taking longer than usual to load.')
              : detail}
          </p>
        )}

        {delayed && (
          <button
            type="button"
            onClick={handleRetry}
            className={`mt-1 inline-flex min-h-[38px] items-center justify-center rounded-full px-5 text-xs font-bold transition active:scale-95 cursor-pointer ${
              isDark
                ? 'bg-[#facc15] text-[#171204] hover:bg-amber-300'
                : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
            }`}
          >
            Retry
          </button>
        )}
      </div>
    </div>
  )
})

export default PageLoader
