import { useMemo, useState } from 'react'
import { getAvatarCandidates } from '../config'

/**
 * Resilient user/group avatar image that:
 * 1. Sends `referrerPolicy="no-referrer"` by default so external avatar CDNs
 *    (e.g. Google profile photos) are not blocked by strict Referer policies.
 * 2. Retries `/static/uploads/` assets through `/api/media-proxy/` on failure.
 * 3. Falls back cleanly to initials or an icon instead of showing a broken image.
 */
export default function AvatarImage({
  src,
  alt = '',
  className = '',
  loading = 'lazy',
  decoding = 'async',
  referrerPolicy = 'no-referrer',
  fallback = null,
  onError,
  ...rest
}) {
  const candidates = useMemo(() => getAvatarCandidates(src), [src])
  const [attemptState, setAttemptState] = useState(() => ({ forSrc: src, index: 0 }))

  const attemptIndex = attemptState.forSrc === src ? attemptState.index : 0
  const activeUrl = candidates[attemptIndex] || ''

  if (!activeUrl) {
    return fallback ?? null
  }

  const handleError = (e) => {
    const nextIndex = attemptIndex + 1
    setAttemptState({ forSrc: src, index: nextIndex })
    if (nextIndex >= candidates.length) {
      onError?.(e)
    }
  }

  return (
    <img
      key={activeUrl}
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
