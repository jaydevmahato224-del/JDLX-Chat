import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { getChatPhotoCandidates } from '../config'

const RetryableChatImage = memo(function RetryableChatImage({
  src,
  alt = '',
  className = '',
  onFailed,
  reloadToken = 0,
  style,
  ...rest
}) {
  const candidates = useMemo(() => getChatPhotoCandidates(src), [src])
  const [attempt, setAttempt] = useState(0)
  const [retriedOnce, setRetriedOnce] = useState(false)
  const [failed, setFailed] = useState(false)
  const retryTimerRef = useRef(null)

  useEffect(() => {
    setAttempt(0)
    setRetriedOnce(false)
    setFailed(false)
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
  }, [src, reloadToken])

  useEffect(() => () => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
  }, [])

  const isLocalPreview = /^(blob|data):/i.test(String(src || ''))

  const handleError = () => {
    if (isLocalPreview) {
      setFailed(true)
      if (onFailed) onFailed()
      return
    }
    if (attempt + 1 < candidates.length) {
      setAttempt(attempt + 1)
      return
    }
    if (!retriedOnce) {
      setRetriedOnce(true)
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
      retryTimerRef.current = setTimeout(() => setAttempt(0), 1500)
      return
    }
    setFailed(true)
    if (onFailed) onFailed()
  }

  if (!src || candidates.length === 0) return null
  if (failed && onFailed) return null

  const hideOnFail = failed && !onFailed

  return (
    <img
      {...rest}
      src={candidates[Math.min(attempt, candidates.length - 1)]}
      alt={alt}
      className={className}
      style={hideOnFail ? { ...(style || {}), visibility: 'hidden' } : style}
      onError={handleError}
    />
  )
})

export default RetryableChatImage
