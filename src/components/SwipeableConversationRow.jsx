import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { Pin, Trash2, X, Eye, EyeOff, Lock, LockOpen } from 'lucide-react'
import { triggerHaptic } from '../utils/haptics'
import { useSheetSwipeDismiss } from '../hooks/useSheetSwipeDismiss'

const ACTIONS_PANEL_WIDTH = 280
const SWIPE_OPEN_THRESHOLD = -75
const SWIPE_CLOSE_THRESHOLD = -195
const HAPTIC_THRESHOLD = -75

export const SheetGrabHandle = memo(function SheetGrabHandle({
  onDismiss,
  breakpoint = 'sm',
  className = '',
}) {
  const handleRef = useRef(null)

  useSheetSwipeDismiss({
    handleRef,
    onDismiss,
    breakpoint,
  })

  const hiddenAtClass = breakpoint === 'md' ? 'md:hidden' : 'sm:hidden'

  return (
    <div
      ref={handleRef}
      aria-hidden="true"
      className={`w-full pt-2.5 pb-2 flex items-center justify-center cursor-grab active:cursor-grabbing ${hiddenAtClass} shrink-0 touch-none select-none ${className}`}
      title="Swipe down to dismiss"
    >
      <div className="w-12 h-1.5 rounded-full bg-zinc-500/40 dark:bg-zinc-400/40" />
    </div>
  )
})

const SwipeableConversationRow = memo(function SwipeableConversationRow({
  children,
  conv,
  isPinned,
  isOpen,
  onOpen,
  onClose,
  onTogglePin,
  onToggleLock,
  isLocked = false,
  isPersistedLocked = false,
  onClear,
  onHide,
  onSelect,
  onLongPress,
  onContextMenu,
  isLight,
  isHidden = false,
}) {
  const [offsetX, setOffsetX] = useState(0)
  const [isAnimating, setIsAnimating] = useState(false)
  const rowRef = useRef(null)
  const touchStartRef = useRef({ x: 0, y: 0 })
  const startOffsetRef = useRef(0)
  const isSwipingRef = useRef(false)
  const isVerticalScrollRef = useRef(false)
  const hasTickHapticRef = useRef(false)
  const offsetXRef = useRef(0)
  const animTimerRef = useRef(null)
  const longPressTimerRef = useRef(null)
  const longPressFiredRef = useRef(false)
  const onLongPressRef = useRef(onLongPress)
  onLongPressRef.current = onLongPress

  const triggerRowSnapAnimation = useCallback(() => {
    clearTimeout(animTimerRef.current)
    setIsAnimating(true)
    animTimerRef.current = setTimeout(() => {
      animTimerRef.current = null
      setIsAnimating(false)
    }, 260)
  }, [])

  const finishRowSnapAnimation = useCallback(() => {
    clearTimeout(animTimerRef.current)
    animTimerRef.current = null
    setIsAnimating(false)
  }, [])

  useEffect(() => () => {
    clearTimeout(animTimerRef.current)
    clearTimeout(longPressTimerRef.current)
  }, [])

  useEffect(() => {
    if (!isOpen && offsetXRef.current !== 0) {
      triggerRowSnapAnimation()
      offsetXRef.current = 0
      setOffsetX(0)
    }
  }, [isOpen, triggerRowSnapAnimation])

  useEffect(() => {
    const el = rowRef.current
    if (!el) return

    const clearLongPress = () => {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current)
        longPressTimerRef.current = null
      }
    }

    const handleTouchStart = (e) => {
      if (e.touches.length !== 1) return
      const touch = e.touches[0]
      if (touch.clientX <= 28) return

      touchStartRef.current = { x: touch.clientX, y: touch.clientY }
      startOffsetRef.current = isOpen ? -ACTIONS_PANEL_WIDTH : 0
      isSwipingRef.current = false
      isVerticalScrollRef.current = false
      hasTickHapticRef.current = false
      longPressFiredRef.current = false
      clearLongPress()
      if (!isOpen && onLongPressRef.current) {
        longPressTimerRef.current = setTimeout(() => {
          longPressTimerRef.current = null
          if (!isSwipingRef.current && !isVerticalScrollRef.current) {
            longPressFiredRef.current = true
            triggerHaptic('heavy')
            onLongPressRef.current?.(conv)
          }
        }, 480)
      }
      finishRowSnapAnimation()
    }

    const handleTouchMove = (e) => {
      if (e.touches.length !== 1) return
      if (isVerticalScrollRef.current) return

      const touch = e.touches[0]
      const deltaX = touch.clientX - touchStartRef.current.x
      const deltaY = touch.clientY - touchStartRef.current.y
      const absX = Math.abs(deltaX)
      const absY = Math.abs(deltaY)

      if (absX > 8 || absY > 8) {
        clearLongPress()
      }

      if (!isSwipingRef.current) {
        if (absY > 7 && absY > absX) {
          isVerticalScrollRef.current = true
          return
        }
        if (absX >= 7 && absX > absY) {
          isSwipingRef.current = true
        }
      }

      if (isSwipingRef.current) {
        if (e.cancelable) e.preventDefault()

        const rawTarget = startOffsetRef.current + deltaX
        let finalOffset = rawTarget

        if (rawTarget > 0) {
          finalOffset = Math.min(20, Math.pow(rawTarget, 0.6) * 1.5)
        } else if (rawTarget < -ACTIONS_PANEL_WIDTH) {
          const over = Math.abs(rawTarget) - ACTIONS_PANEL_WIDTH
          finalOffset = -ACTIONS_PANEL_WIDTH - Math.min(30, Math.pow(over, 0.6) * 2)
        }

        offsetXRef.current = finalOffset
        setOffsetX(finalOffset)

        if (finalOffset <= HAPTIC_THRESHOLD && !hasTickHapticRef.current) {
          hasTickHapticRef.current = true
          triggerHaptic('light')
        } else if (finalOffset > HAPTIC_THRESHOLD) {
          hasTickHapticRef.current = false
        }
      }
    }

    const handleTouchEnd = () => {
      clearLongPress()
      if (longPressFiredRef.current) {
        setTimeout(() => {
          longPressFiredRef.current = false
        }, 160)
        isSwipingRef.current = false
        isVerticalScrollRef.current = false
        hasTickHapticRef.current = false
        return
      }
      if (isSwipingRef.current) {
        triggerRowSnapAnimation()
        if (startOffsetRef.current === 0) {
          if (offsetXRef.current <= SWIPE_OPEN_THRESHOLD) {
            offsetXRef.current = -ACTIONS_PANEL_WIDTH
            setOffsetX(-ACTIONS_PANEL_WIDTH)
            triggerHaptic('medium')
            onOpen?.(conv.id)
          } else {
            offsetXRef.current = 0
            setOffsetX(0)
            onClose?.()
          }
        } else {
          if (offsetXRef.current > SWIPE_CLOSE_THRESHOLD) {
            offsetXRef.current = 0
            setOffsetX(0)
            triggerHaptic('light')
            onClose?.()
          } else {
            offsetXRef.current = -ACTIONS_PANEL_WIDTH
            setOffsetX(-ACTIONS_PANEL_WIDTH)
          }
        }
      }
      isSwipingRef.current = false
      isVerticalScrollRef.current = false
      hasTickHapticRef.current = false
    }

    el.addEventListener('touchstart', handleTouchStart, { passive: true })
    el.addEventListener('touchmove', handleTouchMove, { passive: false })
    el.addEventListener('touchend', handleTouchEnd, { passive: true })

    return () => {
      el.removeEventListener('touchstart', handleTouchStart)
      el.removeEventListener('touchmove', handleTouchMove)
      el.removeEventListener('touchend', handleTouchEnd)
    }
  }, [isOpen, conv, onOpen, onClose, triggerRowSnapAnimation, finishRowSnapAnimation])

  const handleCardClick = (e) => {
    if (longPressFiredRef.current) {
      e.preventDefault()
      e.stopPropagation()
      return
    }
    if (isOpen || Math.abs(offsetX) > 10) {
      e.preventDefault()
      e.stopPropagation()
      triggerRowSnapAnimation()
      offsetXRef.current = 0
      setOffsetX(0)
      onClose?.()
      return
    }
    onSelect?.(conv)
  }

  const showSwipeActions = isOpen || Math.abs(offsetX) > 0.5 || isAnimating

  return (
    <div ref={rowRef} className="jdlx-chat-row-enter relative overflow-hidden rounded-2xl w-full select-none touch-manipulation">
      <div
        className={`absolute inset-y-px right-0 flex items-stretch w-[280px] z-0 rounded-r-2xl overflow-hidden ${
          showSwipeActions ? 'opacity-100 pointer-events-auto visible' : 'opacity-0 pointer-events-none invisible'
        }`}
      >
        <button
          type="button"
          tabIndex={isOpen ? 0 : -1}
          aria-hidden={!isOpen}
          onClick={(e) => {
            e.stopPropagation()
            triggerHaptic('medium')
            onTogglePin?.(e, conv.id)
            triggerRowSnapAnimation()
            offsetXRef.current = 0
            setOffsetX(0)
            onClose?.()
          }}
          className="flex w-[70px] cursor-pointer select-none flex-col items-center justify-center gap-1 bg-amber-400 text-[11px] font-semibold text-[#171204] transition-all hover:bg-amber-300 active:scale-95"
          title={isPinned ? 'Unpin chat' : 'Pin chat'}
        >
          <Pin className={`w-4 h-4 ${isPinned ? 'fill-current' : ''}`} />
          <span>{isPinned ? 'Unpin' : 'Pin'}</span>
        </button>

        <button
          type="button"
          tabIndex={isOpen ? 0 : -1}
          aria-hidden={!isOpen}
          onClick={(e) => {
            e.stopPropagation()
            triggerHaptic('medium')
            triggerRowSnapAnimation()
            offsetXRef.current = 0
            setOffsetX(0)
            onClose?.()
            onClear?.(conv)
          }}
          className="flex w-[70px] cursor-pointer select-none flex-col items-center justify-center gap-1 bg-rose-600 text-[11px] font-semibold text-white transition-all hover:bg-rose-700 active:scale-95"
          title="Clear chat history"
        >
          <Trash2 className="w-4 h-4" />
          <span>Clear</span>
        </button>

        <button
          type="button"
          tabIndex={isOpen ? 0 : -1}
          aria-hidden={!isOpen}
          onClick={(e) => {
            e.stopPropagation()
            triggerHaptic('medium')
            triggerRowSnapAnimation()
            offsetXRef.current = 0
            setOffsetX(0)
            onClose?.()
            onHide?.(e, conv.id)
          }}
          className="flex w-[70px] cursor-pointer select-none flex-col items-center justify-center gap-1 bg-zinc-700 text-[11px] font-semibold text-white transition-all hover:bg-zinc-600 active:scale-95"
          title={isHidden ? 'Restore to chat list' : 'Hide from chat list'}
        >
          {isHidden ? (
            <>
              <Eye className="w-4 h-4" />
              <span>Restore</span>
            </>
          ) : (
            <>
              <X className="w-4 h-4" />
              <span>Hide</span>
            </>
          )}
        </button>

        <button
          type="button"
          tabIndex={isOpen ? 0 : -1}
          aria-hidden={!isOpen}
          onClick={(e) => {
            e.stopPropagation()
            triggerHaptic('medium')
            triggerRowSnapAnimation()
            offsetXRef.current = 0
            setOffsetX(0)
            onClose?.()
            onToggleLock?.(e, conv.id)
          }}
          className="flex w-[70px] cursor-pointer select-none flex-col items-center justify-center gap-1 bg-blue-600 text-[11px] font-semibold text-white transition-all hover:bg-blue-500 active:scale-95"
          title={isLocked ? 'Open locked chat' : (isPersistedLocked ? 'Re-lock chat' : 'Lock chat')}
        >
          {isLocked ? (
            <>
              <LockOpen className="w-4 h-4" />
              <span>Unlock</span>
            </>
          ) : (
            <>
              <Lock className="w-4 h-4" />
              <span>{isPersistedLocked ? 'Re-lock' : 'Lock'}</span>
            </>
          )}
        </button>
      </div>

      <div
        onClick={handleCardClick}
        onContextMenu={(e) => {
          if (!onContextMenu) return
          onContextMenu(e)
        }}
        onTransitionEnd={(e) => {
          if (e.target === e.currentTarget && e.propertyName === 'transform') {
            finishRowSnapAnimation()
          }
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            handleCardClick(e)
          }
        }}
        role="button"
        tabIndex={0}
        aria-label={`Open chat with ${conv.contact_name || conv.name || 'contact'}`}
        style={{
          transform: offsetX !== 0 || isAnimating ? `translateX(${offsetX}px)` : undefined,
          transition: isAnimating ? 'transform 0.22s cubic-bezier(0.16, 1, 0.3, 1)' : 'none',
        }}
        className={`relative z-10 w-full rounded-2xl ${isLight ? 'bg-white' : 'bg-[#0d0f12]'}`}
      >
        {children}
      </div>
    </div>
  )
})

export default SwipeableConversationRow
