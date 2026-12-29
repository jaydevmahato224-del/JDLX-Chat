import { useEffect, useRef } from 'react'
import { triggerHaptic } from '../utils/haptics.js'

const SKIP_SWIPE_SELECTOR =
  'input, textarea, select, option, [contenteditable="true"], [data-no-sheet-swipe]'

const EXIT_CLASS_RE = /animate-(?:sheet-exit-down|modal-exit|drawer-exit-right)/
const ENTER_CLASS_RE = /animate-(?:sheet-spring-up|modal-enter|drawer-spring-right)/

export function resolveBreakpointMaxWidth(breakpoint = 'sm') {
  if (breakpoint === 'all') return Infinity
  return breakpoint === 'md' ? 768 : 640
}

export function shouldDismissSheet({ dragOffset = 0, velocityY = 0, sheetHeight = 420 } = {}) {
  const safeOffset = Number.isFinite(dragOffset) ? Math.max(0, dragOffset) : 0
  const safeVelocity = Number.isFinite(velocityY) ? velocityY : 0
  const height = Number.isFinite(sheetHeight) && sheetHeight > 0 ? sheetHeight : 420
  const distanceThreshold = Math.min(110, Math.max(64, height * 0.22))
  const flickDistanceThreshold = 28
  const flickVelocityThreshold = 0.35

  return (
    safeOffset >= distanceThreshold ||
    (safeOffset >= flickDistanceThreshold && safeVelocity >= flickVelocityThreshold)
  )
}

export function shouldSkipSwipeTarget(target) {
  if (!target || typeof target.closest !== 'function') return false
  return Boolean(target.closest(SKIP_SWIPE_SELECTOR))
}

export function findScrollableAncestor(target, boundaryEl) {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return null
  let node = target && target.nodeType === 1 ? target : target?.parentElement
  while (node) {
    const style = window.getComputedStyle(node)
    const overflowY = style?.overflowY
    const isScrollable =
      (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
      node.scrollHeight > node.clientHeight + 1
    if (isScrollable) return node
    if (node === boundaryEl) break
    node = node.parentElement
  }
  return null
}

/**
 * Enables native-feeling vertical swipe-down-to-dismiss on bottom sheets.
 *
 * Attach `handleRef` to `<SheetGrabHandle>`; the hook finds the enclosing
 * `[role="dialog"]` sheet panel and allows dragging from the grab handle,
 * non-scrollable header/tab areas, or the top of scrolled-to-top lists
 * (`scrollTop <= 1`) on mobile viewports below `breakpoint`.
 */
export function useSheetSwipeDismiss({
  handleRef,
  onDismiss,
  breakpoint = 'sm',
  enabled = true,
}) {
  const onDismissRef = useRef(onDismiss)
  onDismissRef.current = onDismiss

  useEffect(() => {
    const handleEl = handleRef?.current
    if (!enabled || !handleEl || typeof window === 'undefined') return undefined

    const sheetEl = handleEl.closest('[role="dialog"]') || handleEl
    const backdropEl = sheetEl !== handleEl ? sheetEl.parentElement : null
    const maxWidthPx = resolveBreakpointMaxWidth(breakpoint)

    let phase = 'idle' // 'idle' | 'pending' | 'dragging' | 'ignored'
    let startX = 0
    let startY = 0
    let lastY = 0
    let lastTime = 0
    let velocityY = 0
    let dragOffset = 0
    let scrollEl = null
    let startedOnHandle = false
    let hasDragged = false
    let isClosing = false
    let sawExitClass = false
    let activePointerId = null

    let exitTimer = null
    let snapTimer = null
    let clickSuppressTimer = null

    const clearInlineMotion = () => {
      sheetEl.style.animation = ''
      sheetEl.style.transition = ''
      sheetEl.style.transform = ''
      sheetEl.style.opacity = ''
      sheetEl.style.pointerEvents = ''
      sheetEl.style.willChange = ''
      if (backdropEl) {
        backdropEl.style.animation = ''
        backdropEl.style.transition = ''
        backdropEl.style.opacity = ''
        backdropEl.style.pointerEvents = ''
      }
    }

    const suppressNextClick = (event) => {
      event.preventDefault()
      event.stopPropagation()
    }

    const armClickSuppression = () => {
      if (clickSuppressTimer) {
        clearTimeout(clickSuppressTimer)
        clickSuppressTimer = null
      }
      sheetEl.addEventListener('click', suppressNextClick, true)
      clickSuppressTimer = setTimeout(() => {
        clickSuppressTimer = null
        sheetEl.removeEventListener('click', suppressNextClick, true)
      }, 90)
    }

    const beginDragging = () => {
      phase = 'dragging'
      hasDragged = true
      if (snapTimer) {
        clearTimeout(snapTimer)
        snapTimer = null
      }
      sheetEl.style.animation = 'none'
      sheetEl.style.transition = 'none'
      sheetEl.style.willChange = 'transform'
      if (backdropEl) {
        backdropEl.style.animation = 'none'
        backdropEl.style.transition = 'none'
      }
    }

    const updateDragFrame = (clientY) => {
      const now = performance.now()
      const dt = now - lastTime
      if (dt > 4) {
        const instantVelocity = (clientY - lastY) / dt
        velocityY = velocityY * 0.4 + instantVelocity * 0.6
        lastY = clientY
        lastTime = now
      }

      dragOffset = Math.max(0, clientY - startY)
      sheetEl.style.transform = `translate3d(0, ${dragOffset}px, 0)`

      if (backdropEl) {
        const sheetHeight = sheetEl.offsetHeight || 420
        const progress = Math.min(1, dragOffset / sheetHeight)
        backdropEl.style.opacity = String(Math.max(0.18, 1 - progress * 0.78))
      }
    }

    const finishDrag = (cancelled = false) => {
      const wasDragging = phase === 'dragging'
      const finalOffset = dragOffset
      const finalVelocity = velocityY

      phase = 'idle'
      scrollEl = null
      startedOnHandle = false
      dragOffset = 0
      velocityY = 0

      if (!wasDragging) return

      if (hasDragged && finalOffset > 8) {
        armClickSuppression()
      }
      hasDragged = false

      const shouldClose =
        !cancelled &&
        shouldDismissSheet({
          dragOffset: finalOffset,
          velocityY: finalVelocity,
          sheetHeight: sheetEl.offsetHeight,
        })

      if (shouldClose) {
        isClosing = true
        sawExitClass = false
        triggerHaptic('light')
        sheetEl.style.pointerEvents = 'none'
        sheetEl.style.animation = 'none'
        sheetEl.style.transition =
          'transform 185ms cubic-bezier(0.32, 0.72, 0, 1), opacity 165ms ease-out'
        sheetEl.style.transform = 'translate3d(0, 100%, 0)'
        sheetEl.style.opacity = '0'

        if (backdropEl) {
          backdropEl.style.pointerEvents = 'none'
          backdropEl.style.animation = 'none'
          backdropEl.style.transition = 'opacity 175ms ease-out'
          backdropEl.style.opacity = '0'
        }

        if (exitTimer) clearTimeout(exitTimer)
        exitTimer = setTimeout(() => {
          exitTimer = null
          onDismissRef.current?.()
        }, 175)
        return
      }

      sheetEl.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'
      sheetEl.style.transform = 'translate3d(0, 0, 0)'
      if (backdropEl) {
        backdropEl.style.transition = 'opacity 220ms ease-out'
        backdropEl.style.opacity = '1'
      }

      if (snapTimer) clearTimeout(snapTimer)
      snapTimer = setTimeout(() => {
        snapTimer = null
        sheetEl.style.transition = ''
        sheetEl.style.transform = ''
        sheetEl.style.willChange = ''
        if (backdropEl) {
          backdropEl.style.transition = ''
          backdropEl.style.opacity = ''
        }
      }, 230)
    }

    const handleTouchStart = (event) => {
      if (isClosing || EXIT_CLASS_RE.test(sheetEl.className)) return
      if (event.touches.length !== 1) {
        if (phase === 'dragging') finishDrag(true)
        else phase = 'ignored'
        return
      }

      const target = event.target
      startedOnHandle = Boolean(handleEl.contains(target))
      const isBottomSheetViewport = window.innerWidth < maxWidthPx
      if (!startedOnHandle && !isBottomSheetViewport) {
        phase = 'idle'
        return
      }

      if (!startedOnHandle && shouldSkipSwipeTarget(target)) {
        phase = 'ignored'
        return
      }

      scrollEl = startedOnHandle ? null : findScrollableAncestor(target, sheetEl)
      if (!startedOnHandle && scrollEl && scrollEl.scrollTop > 1) {
        phase = 'ignored'
        return
      }

      const touch = event.touches[0]
      startX = touch.clientX
      startY = touch.clientY
      lastY = touch.clientY
      lastTime = performance.now()
      velocityY = 0
      dragOffset = 0
      hasDragged = false
      phase = 'pending'
    }

    const handleTouchMove = (event) => {
      if (phase === 'idle' || phase === 'ignored' || isClosing) return
      if (event.touches.length !== 1) {
        finishDrag(true)
        return
      }

      const touch = event.touches[0]
      const dx = touch.clientX - startX
      const dy = touch.clientY - startY

      if (phase === 'pending') {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return

        if (dy <= 0 || Math.abs(dx) > Math.abs(dy) * 1.15) {
          phase = 'ignored'
          return
        }

        if (!startedOnHandle && scrollEl && scrollEl.scrollTop > 1) {
          phase = 'ignored'
          return
        }

        if (scrollEl) scrollEl.scrollTop = 0
        beginDragging()
      }

      if (phase === 'dragging') {
        if (event.cancelable) event.preventDefault()
        updateDragFrame(touch.clientY)
      }
    }

    const handleTouchEnd = () => {
      if (phase === 'idle') return
      if (phase === 'dragging') {
        finishDrag(false)
      } else {
        phase = 'idle'
        scrollEl = null
        startedOnHandle = false
      }
    }

    const handleTouchCancel = () => {
      if (phase === 'dragging') {
        finishDrag(true)
      } else {
        phase = 'idle'
        scrollEl = null
        startedOnHandle = false
      }
    }

    const handlePointerDown = (event) => {
      if (event.pointerType === 'touch' || event.button !== 0 || isClosing) return
      if (EXIT_CLASS_RE.test(sheetEl.className)) return

      activePointerId = event.pointerId
      startedOnHandle = true
      scrollEl = null
      startX = event.clientX
      startY = event.clientY
      lastY = event.clientY
      lastTime = performance.now()
      velocityY = 0
      dragOffset = 0
      hasDragged = false
      phase = 'pending'
      try {
        handleEl.setPointerCapture?.(event.pointerId)
      } catch {}
    }

    const handlePointerMove = (event) => {
      if (event.pointerId !== activePointerId || phase === 'idle' || phase === 'ignored' || isClosing) {
        return
      }
      const dx = event.clientX - startX
      const dy = event.clientY - startY

      if (phase === 'pending') {
        if (Math.abs(dx) < 5 && Math.abs(dy) < 5) return
        if (dy <= 0 || Math.abs(dx) > Math.abs(dy) * 1.2) {
          phase = 'ignored'
          return
        }
        beginDragging()
      }

      if (phase === 'dragging') {
        updateDragFrame(event.clientY)
      }
    }

    const handlePointerUpOrCancel = (event) => {
      if (event.pointerId !== activePointerId) return
      activePointerId = null
      try {
        handleEl.releasePointerCapture?.(event.pointerId)
      } catch {}
      if (phase === 'dragging') {
        finishDrag(event.type === 'pointercancel')
      } else {
        phase = 'idle'
        startedOnHandle = false
      }
    }

    let classObserver = null
    if (typeof MutationObserver === 'function') {
      classObserver = new MutationObserver(() => {
        const cls = sheetEl.className || ''
        const hasExit = EXIT_CLASS_RE.test(cls)
        if (isClosing) {
          if (hasExit) {
            sawExitClass = true
            return
          }
          if (sawExitClass && ENTER_CLASS_RE.test(cls)) {
            isClosing = false
            sawExitClass = false
            clearInlineMotion()
          }
          return
        }

        if (hasExit && sheetEl.style.animation === 'none') {
          sheetEl.style.animation = ''
          if (backdropEl && backdropEl.style.animation === 'none') {
            backdropEl.style.animation = ''
          }
        }
      })
      classObserver.observe(sheetEl, { attributes: true, attributeFilter: ['class'] })
    }

    sheetEl.addEventListener('touchstart', handleTouchStart, { passive: true })
    sheetEl.addEventListener('touchmove', handleTouchMove, { passive: false })
    sheetEl.addEventListener('touchend', handleTouchEnd, { passive: true })
    sheetEl.addEventListener('touchcancel', handleTouchCancel, { passive: true })

    handleEl.addEventListener('pointerdown', handlePointerDown)
    handleEl.addEventListener('pointermove', handlePointerMove)
    handleEl.addEventListener('pointerup', handlePointerUpOrCancel)
    handleEl.addEventListener('pointercancel', handlePointerUpOrCancel)

    return () => {
      if (exitTimer) clearTimeout(exitTimer)
      if (snapTimer) clearTimeout(snapTimer)
      if (clickSuppressTimer) clearTimeout(clickSuppressTimer)
      sheetEl.removeEventListener('click', suppressNextClick, true)
      sheetEl.removeEventListener('touchstart', handleTouchStart)
      sheetEl.removeEventListener('touchmove', handleTouchMove)
      sheetEl.removeEventListener('touchend', handleTouchEnd)
      sheetEl.removeEventListener('touchcancel', handleTouchCancel)
      handleEl.removeEventListener('pointerdown', handlePointerDown)
      handleEl.removeEventListener('pointermove', handlePointerMove)
      handleEl.removeEventListener('pointerup', handlePointerUpOrCancel)
      handleEl.removeEventListener('pointercancel', handlePointerUpOrCancel)
      classObserver?.disconnect()
    }
  }, [handleRef, breakpoint, enabled])
}
