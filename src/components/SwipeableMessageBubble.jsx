import { memo, useEffect, useRef, useState } from 'react'
import { Reply } from 'lucide-react'
import { triggerHaptic } from '../utils/haptics'

const SwipeableMessageBubble = memo(function SwipeableMessageBubble({
  children,
  isUser,
  onSwipeReply,
  onDoubleTap,
  onLongPress,
  m,
}) {
  const [offsetX, setOffsetX] = useState(0)
  const [isAnimating, setIsAnimating] = useState(false)
  const [isPressed, setIsPressed] = useState(false)
  const [isHighlighted, setIsHighlighted] = useState(false)
  const touchStartRef = useRef({ x: 0, y: 0, id: null })
  const isSwipingRef = useRef(false)
  const isVerticalScrollRef = useRef(false)
  const lastTapRef = useRef(0)
  const containerRef = useRef(null)
  const offsetXRef = useRef(0)
  const hasTriggeredHapticRef = useRef(false)
  const pressTimerRef = useRef(null)
  const longPressTimerRef = useRef(null)
  const isLongPressTriggeredRef = useRef(false)
  const animTimerRef = useRef(null)

  const onSwipeReplyRef = useRef(onSwipeReply)
  onSwipeReplyRef.current = onSwipeReply
  const onDoubleTapRef = useRef(onDoubleTap)
  onDoubleTapRef.current = onDoubleTap
  const onLongPressRef = useRef(onLongPress)
  onLongPressRef.current = onLongPress
  const mRef = useRef(m)
  mRef.current = m
  const isUserRef = useRef(isUser)
  isUserRef.current = isUser

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const cleanupWindowListeners = () => {
      window.removeEventListener('touchmove', handleTouchMove)
      window.removeEventListener('touchend', handleTouchEnd)
      window.removeEventListener('touchcancel', resetSwipe)
    }

    const resetSwipe = () => {
      cleanupWindowListeners()
      if (pressTimerRef.current) clearTimeout(pressTimerRef.current)
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current)
      setIsPressed(false)
      isLongPressTriggeredRef.current = false
      setIsAnimating(true)
      offsetXRef.current = 0
      setOffsetX(0)
      isSwipingRef.current = false
      isVerticalScrollRef.current = false
      hasTriggeredHapticRef.current = false

      if (animTimerRef.current) clearTimeout(animTimerRef.current)
      animTimerRef.current = setTimeout(() => {
        setIsAnimating(false)
      }, 200)
    }

    const handleTouchStart = (e) => {
      if (e.target.closest?.('button, a, input')) return
      if (e.touches.length !== 1) return
      const touch = e.touches[0]
      const screenW = typeof window !== 'undefined' ? window.innerWidth : 400
      if (touch.clientX <= 24 || touch.clientX >= screenW - 24) return

      touchStartRef.current = { x: touch.clientX, y: touch.clientY, id: touch.identifier }
      isSwipingRef.current = false
      isVerticalScrollRef.current = false
      hasTriggeredHapticRef.current = false
      isLongPressTriggeredRef.current = false
      setIsAnimating(false)
      setIsPressed(false)
      setIsHighlighted(false)
      if (animTimerRef.current) {
        clearTimeout(animTimerRef.current)
        animTimerRef.current = null
      }

      window.addEventListener('touchmove', handleTouchMove, { passive: false })
      window.addEventListener('touchend', handleTouchEnd, { passive: true })
      window.addEventListener('touchcancel', resetSwipe, { passive: true })

      try {
        if (window.getSelection) {
          window.getSelection().removeAllRanges()
        }
      } catch {}

      if (pressTimerRef.current) clearTimeout(pressTimerRef.current)
      pressTimerRef.current = setTimeout(() => {
        setIsPressed(true)
      }, 50)

      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = setTimeout(() => {
        isLongPressTriggeredRef.current = true
        setIsPressed(false)
        setIsHighlighted(true)
        try {
          if (window.getSelection) {
            window.getSelection().removeAllRanges()
          }
        } catch {}
        triggerHaptic('heavy')
        const rect = el ? el.getBoundingClientRect() : null
        onLongPressRef.current?.(mRef.current, rect)
        setTimeout(() => {
          setIsHighlighted(false)
        }, 350)
      }, 360)
    }

    const handleTouchMove = (e) => {
      if (e.touches.length !== 1) return
      if (isVerticalScrollRef.current) return

      const touch = e.touches[0]
      const deltaX = touch.clientX - touchStartRef.current.x
      const deltaY = touch.clientY - touchStartRef.current.y
      const absX = Math.abs(deltaX)
      const absY = Math.abs(deltaY)

      if (absX > 7 || absY > 7) {
        if (pressTimerRef.current) {
          clearTimeout(pressTimerRef.current)
          pressTimerRef.current = null
        }
        if (longPressTimerRef.current) {
          clearTimeout(longPressTimerRef.current)
          longPressTimerRef.current = null
        }
        setIsPressed(false)
      }

      if (!isSwipingRef.current) {
        if (absY > 6 && absY > absX) {
          isVerticalScrollRef.current = true
          resetSwipe()
          return
        }
        const validDirection = !isUserRef.current ? deltaX > 0 : deltaX < 0
        if (absX >= 6 && absX > absY && validDirection) {
          isSwipingRef.current = true
        }
      }

      if (isSwipingRef.current) {
        if (e.cancelable) {
          e.preventDefault()
        }

        const sign = !isUserRef.current ? (deltaX > 0 ? 1 : 0) : (deltaX < 0 ? -1 : 0)
        const damped = Math.min(56, Math.pow(absX, 0.74) * 2.3)
        const finalOffset = sign * damped
        offsetXRef.current = finalOffset
        setOffsetX(finalOffset)

        if (Math.abs(finalOffset) >= 30 && !hasTriggeredHapticRef.current) {
          hasTriggeredHapticRef.current = true
          triggerHaptic('light')
        } else if (Math.abs(finalOffset) < 30) {
          hasTriggeredHapticRef.current = false
        }
      }
    }

    const handleTouchEnd = () => {
      cleanupWindowListeners()
      if (pressTimerRef.current) {
        clearTimeout(pressTimerRef.current)
        pressTimerRef.current = null
      }
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current)
        longPressTimerRef.current = null
      }
      setIsPressed(false)

      if (isLongPressTriggeredRef.current) {
        resetSwipe()
        return
      }

      const wasSwiping = isSwipingRef.current
      const currentOffset = offsetXRef.current
      const threshold = 30
      const thresholdCrossed = wasSwiping && Math.abs(currentOffset) >= threshold

      resetSwipe()

      if (thresholdCrossed) {
        triggerHaptic('medium')
        // Run synchronously inside touchend so Android WebView and iOS Safari
        // keep the user-activation token for focusing the composer & opening keyboard.
        onSwipeReplyRef.current?.(mRef.current)
      } else if (!isVerticalScrollRef.current && !wasSwiping) {
        const now = Date.now()
        if (now - lastTapRef.current < 340) {
          onDoubleTapRef.current?.(mRef.current)
          lastTapRef.current = 0
          return
        }
        lastTapRef.current = now
      }
    }

    el.addEventListener('touchstart', handleTouchStart, { passive: true })
    window.addEventListener('blur', resetSwipe)

    return () => {
      cleanupWindowListeners()
      if (pressTimerRef.current) clearTimeout(pressTimerRef.current)
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current)
      if (animTimerRef.current) clearTimeout(animTimerRef.current)
      el.removeEventListener('touchstart', handleTouchStart)
      window.removeEventListener('blur', resetSwipe)
      offsetXRef.current = 0
      setOffsetX(0)
      setIsAnimating(false)
    }
  }, [m?.id])

  const isSwipingRight = offsetX > 0
  const isThresholdMet = Math.abs(offsetX) >= 30
  const showIndicator = Math.abs(offsetX) >= 8
  // Promote bubbles to a compositing layer only during active gestures or highlights
  // so resting bubbles do not trigger subpixel WebKit layer shifts inside the scroller.
  const isTransforming = offsetX !== 0 || isAnimating || isPressed || isHighlighted

  return (
    <div
      ref={containerRef}
      onContextMenu={(e) => {
        e.preventDefault()
        const rect = containerRef.current ? containerRef.current.getBoundingClientRect() : null
        onLongPressRef.current?.(mRef.current, rect)
      }}
      className="relative min-w-0 max-w-full select-none"
      style={{
        touchAction: 'pan-y',
        overscrollBehaviorX: 'none',
        WebkitTouchCallout: 'none',
        WebkitUserSelect: 'none',
        userSelect: 'none',
      }}
    >
      {showIndicator && (
        <div
          className="absolute top-1/2 flex items-center justify-center pointer-events-none z-0"
          style={{
            ...(isSwipingRight
              ? {
                  left: '8px',
                  transform: `translateY(-50%) scale(${isThresholdMet ? 1.12 : Math.min(1, Math.max(0.5, Math.abs(offsetX) / 30))})`,
                }
              : {
                  right: '8px',
                  transform: `translateY(-50%) scale(${isThresholdMet ? 1.12 : Math.min(1, Math.max(0.5, Math.abs(offsetX) / 30))})`,
                }),
            opacity: Math.min(1, Math.max(0, (Math.abs(offsetX) - 6) / 20)),
            transition: isAnimating ? 'transform 0.18s cubic-bezier(0.175, 0.885, 0.32, 1.275), opacity 0.15s ease' : 'none',
          }}
        >
          <div
            className={`w-7 h-7 rounded-full flex items-center justify-center transition-all ${
              isThresholdMet
                ? 'bg-[#facc15] text-[#09090b] shadow-md shadow-yellow-500/40 ring-2 ring-yellow-400/40'
                : 'bg-[#facc15]/30 text-[#facc15] ring-1 ring-yellow-400/30'
            }`}
          >
            <Reply className={`w-3.5 h-3.5 stroke-[2.5] ${isSwipingRight ? '' : 'scale-x-[-1]'}`} />
          </div>
        </div>
      )}

      <div
        style={{
          transform: isTransforming
            ? `translateX(${offsetX}px) scale(${isHighlighted ? 1.03 : isPressed ? 0.96 : 1})`
            : undefined,
          transition: isAnimating || isPressed || isHighlighted
            ? 'transform 0.22s cubic-bezier(0.175, 0.885, 0.32, 1.275), box-shadow 0.2s ease, filter 0.2s ease'
            : 'none',
        }}
        className={`relative z-10 min-w-0 max-w-full rounded-2xl transition-all duration-200 ${
          isTransforming ? 'will-change-transform' : ''
        } ${
          isHighlighted ? 'ring-2 ring-yellow-400/60 shadow-lg shadow-yellow-500/20 brightness-105' : ''
        }`}
      >
        {children}
      </div>
    </div>
  )
})

export default SwipeableMessageBubble
