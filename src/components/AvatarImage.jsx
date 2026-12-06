import { useEffect, useMemo, useState } from 'react'
import { getAvatarCandidates } from '../config'
import { AVATAR_RECOVERY_DELAYS_MS } from '../utils/avatarHelpers'

/**
 * Resilient user/group avatar image that:
 * 1. Sends `referrerPolicy="no-referrer"` by default so external avatar CDNs
 *    (e.g. Google profile photos) are not blocked by strict Referer policies.
 * 2. Retries `/static/uploads/` assets through backend & same-origin `/api/media-proxy/` on failure.
 * 3. Falls back cleanly to initials/icon and automatically recovers when the
 *    device regains connectivity, returns to foreground, or finishes a deploy cold boot.
 */
export default function AvatarImage({
  src,
  alt = '',
  className = '',
  loading = 'eager',
  decoding = 'async',
  referrerPolicy = 'no-referrer',
  fallback = null,
  onError,
  ...rest
}) {
  const candidates = useMemo(() => getAvatarCandidates(src), [src])
  const [attemptState, setAttemptState] = useState(() => ({
    forSrc: src,
    index: 0,
    recoveryCycle: 0,
  }))

  const stateForCurrentSrc =
    attemptState.forSrc === src
      ? attemptState
      : { forSrc: src, index: 0, recoveryCycle: 0 }
  const attemptIndex = stateForCurrentSrc.index
  const recoveryCycle = stateForCurrentSrc.recoveryCycle
  const exhausted = candidates.length > 0 && attemptIndex >= candidates.length
  const activeUrl = candidates[attemptIndex] || ''

  useEffect(() => {
    if (!exhausted || typeof window === 'undefined') return undefined

    const triggerRecovery = () => {
      setAttemptState((prev) => {
        if (prev.forSrc !== src || prev.index < candidates.length) return prev
        return { forSrc: src, index: 0, recoveryCycle: prev.recoveryCycle + 1 }
      })
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerRecovery()
      }
    }

    window.addEventListener('online', triggerRecovery)
    window.addEventListener('focus', triggerRecovery)
    document.addEventListener('visibilitychange', onVisibility)

    let timerId = null
    if (
      recoveryCycle < AVATAR_RECOVERY_DELAYS_MS.length &&
      (typeof navigator === 'undefined' || navigator.onLine !== false)
    ) {
      timerId = setTimeout(triggerRecovery, AVATAR_RECOVERY_DELAYS_MS[recoveryCycle])
    }

    return () => {
      window.removeEventListener('online', triggerRecovery)
      window.removeEventListener('focus', triggerRecovery)
      document.removeEventListener('visibilitychange', onVisibility)
      if (timerId) clearTimeout(timerId)
    }
  }, [exhausted, src, candidates.length, recoveryCycle])

  if (!activeUrl) {
    return fallback ?? null
  }

  const handleError = (e) => {
    const nextIndex = attemptIndex + 1
    setAttemptState({ forSrc: src, index: nextIndex, recoveryCycle })
    if (nextIndex >= candidates.length) {
      onError?.(e)
    }
  }

  return (
    <img
      key={`${activeUrl}#${recoveryCycle}`}
      src={activeUrl}
      alt={alt}
      loading={loading}
      decoding={decoding}
      referrerPolicy={referrerPolicy}
      onError={handleError}
      className={className}
      {...rest}
    />
  )
}
