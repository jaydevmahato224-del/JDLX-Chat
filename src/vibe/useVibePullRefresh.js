import { useEffect, useRef, useState } from 'react'
import { triggerHaptic } from '../utils/haptics.js'

export const VIBE_PTR_THRESHOLD = 58
export const VIBE_PTR_MAX_PULL = 92
export const VIBE_PTR_SETTLE_PX = 64
export const VIBE_PTR_RING_CIRCUMFERENCE = 69.12 // 2 * PI * 11
const MIN_SPIN_MS = 420
const DONE_HOLD_MS = 520
const STATUS_HOLD_MS = 920
const RETRACT_MS = 320

const TOUCH_BLOCK_SELECTOR = 'input, textarea, select, [contenteditable="true"]'
const MOUSE_BLOCK_SELECTOR = 'input, textarea, select, [contenteditable="true"], button, a, label, [role="button"], .vd-search-wrap, .vd-spot, .vd-rail, .vh-rail, .vh-moods'

export function computePullDistance(deltaY, maxPull = VIBE_PTR_MAX_PULL) {
  if (!Number.isFinite(deltaY) || deltaY <= 0) return 0
  return Math.min(maxPull, Math.pow(deltaY, 0.78) * 1.95)
}

export function resolvePullPhase(distance, threshold = VIBE_PTR_THRESHOLD) {
  return distance >= threshold ? 'ready' : 'pulling'
}

export function computeOrbOffsetY(distance, threshold = VIBE_PTR_THRESHOLD) {
  const ratio = Math.max(0, distance / threshold)
  return Math.min(14, -46 + ratio * 52)
}

export function computeContentShift(distance) {
  return Math.round(Math.max(0, distance) * 0.88)
}

export function isInteractivePullBlock(target, isTouch = true) {
  if (!target || typeof target.closest !== 'function') return false
  return Boolean(target.closest(isTouch ? TOUCH_BLOCK_SELECTOR : MOUSE_BLOCK_SELECTOR))
}

export function hasScrollableAncestor(target, root) {
  if (!target || !root || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return false
  }
  let node = target.nodeType === 1 ? target : target.parentElement
  while (node && node !== root) {
    if (node.scrollTop > 0 && node.scrollHeight > node.clientHeight + 1) {
      const oy = window.getComputedStyle(node).overflowY
      if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') return true
    }
    node = node.parentElement
  }
  return false
}

export function getPullStatusText(phase) {
  switch (phase) {
    case 'ready':
      return 'Release to refresh'
    case 'refreshing':
      return 'Refreshing Vibe'
    case 'done':
      return 'Vibe updated'
    case 'offline':
      return 'You are offline'
    case 'error':
      return 'Could not refresh'
    case 'pulling':
      return 'Pull to refresh'
    default:
      return ''
  }
}

export function useVibePullRefresh({
  scrollRef,
  contentRef,
  enabled = true,
  offline = false,
  onRefresh,
}) {
  const [phase, setPhase] = useState('idle') // idle | pulling | ready | refreshing | done | offline | error
  const indicatorRef = useRef(null)
  const orbRef = useRef(null)
  const progressRef = useRef(null)
  const iconRef = useRef(null)

  const enabledRef = useRef(enabled)
  const offlineRef = useRef(offline)
  const onRefreshRef = useRef(onRefresh)
  const phaseRef = useRef('idle')
  const busyRef = useRef(false)
  const runIdRef = useRef(0)
  const cancelActiveRef = useRef(() => {})

  enabledRef.current = enabled
  offlineRef.current = offline
  onRefreshRef.current = onRefresh

  const updatePhase = (next) => {
    phaseRef.current = next
    setPhase(prev => (prev === next ? prev : next))
  }

  useEffect(() => {
    const scrollEl = scrollRef?.current
    if (!scrollEl) return undefined

    let activeMode = null // 'touch' | 'mouse' | null
    let startX = 0
    let startY = 0
    let engaged = false
    let rejected = false
    let distance = 0
    let hapticFired = false
    let rafId = 0
    let holdTimer = 0
    let retractTimer = 0

    const clearTimers = () => {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
      if (holdTimer) {
        clearTimeout(holdTimer)
        holdTimer = 0
      }
      if (retractTimer) {
        clearTimeout(retractTimer)
        retractTimer = 0
      }
    }

    const setDraggingClass = (dragging) => {
      indicatorRef.current?.classList.toggle('vibe-ptr-dragging', dragging)
      contentRef?.current?.classList.toggle('vibe-ptr-dragging', dragging)
      scrollEl.classList.toggle('vibe-ptr-dragging', dragging)
    }

    const clearInlineStyles = () => {
      const content = contentRef?.current
      if (content) content.style.transform = ''
      const orb = orbRef.current
      if (orb) {
        orb.style.opacity = ''
        orb.style.transform = ''
      }
      const ring = progressRef.current
      if (ring) ring.style.strokeDashoffset = `${VIBE_PTR_RING_CIRCUMFERENCE}`
      const icon = iconRef.current
      if (icon) icon.style.transform = ''
    }

    const paintFrame = (value) => {
      const ratio = Math.max(0, Math.min(1, value / VIBE_PTR_THRESHOLD))
      const ready = value >= VIBE_PTR_THRESHOLD
      const contentShift = computeContentShift(value)
      const orbY = computeOrbOffsetY(value)
      const scale = ready ? 1.06 : 0.76 + ratio * 0.24

      const content = contentRef?.current
      if (content) {
        content.style.transform = value > 0 ? `translate3d(0, ${contentShift}px, 0)` : ''
      }
      const indicator = indicatorRef.current
      if (indicator) {
        indicator.dataset.state = ready ? 'ready' : 'pulling'
      }
      const orb = orbRef.current
      if (orb) {
        orb.style.opacity = `${Math.min(1, ratio * 1.35).toFixed(3)}`
        orb.style.transform = `translate3d(0, ${orbY.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`
      }
      const ring = progressRef.current
      if (ring) {
        ring.style.strokeDashoffset = `${(VIBE_PTR_RING_CIRCUMFERENCE * (1 - ratio)).toFixed(2)}`
      }
      const icon = iconRef.current
      if (icon) {
        icon.style.transform = `rotate(${ready ? 180 : Math.round(ratio * 180)}deg)`
      }
    }

    const schedulePaint = () => {
      if (rafId) return
      rafId = requestAnimationFrame(() => {
        rafId = 0
        if (!busyRef.current) paintFrame(distance)
      })
    }

    const settleAtRefresh = () => {
      setDraggingClass(false)
      const content = contentRef?.current
      if (content) content.style.transform = `translate3d(0, ${computeContentShift(VIBE_PTR_SETTLE_PX)}px, 0)`
      const orb = orbRef.current
      if (orb) {
        orb.style.opacity = '1'
        orb.style.transform = `translate3d(0, ${computeOrbOffsetY(VIBE_PTR_SETTLE_PX).toFixed(1)}px, 0) scale(1)`
      }
      const ring = progressRef.current
      if (ring) ring.style.strokeDashoffset = '0'
      const icon = iconRef.current
      if (icon) icon.style.transform = 'rotate(0deg)'
    }

    const retract = (immediate = false) => {
      clearTimers()
      setDraggingClass(false)
      distance = 0
      hapticFired = false
      const content = contentRef?.current
      if (content) content.style.transform = ''
      const orb = orbRef.current
      if (orb) {
        orb.style.opacity = '0'
        orb.style.transform = 'translate3d(0, -46px, 0) scale(0.76)'
      }
      const ring = progressRef.current
      if (ring) ring.style.strokeDashoffset = `${VIBE_PTR_RING_CIRCUMFERENCE}`
      const icon = iconRef.current
      if (icon) icon.style.transform = 'rotate(0deg)'

      if (immediate) {
        clearInlineStyles()
        updatePhase('idle')
        return
      }
      retractTimer = setTimeout(() => {
        retractTimer = 0
        if (!engaged && !busyRef.current) {
          clearInlineStyles()
          updatePhase('idle')
        }
      }, RETRACT_MS)
    }

    const detachWindowMouse = () => {
      window.removeEventListener('pointermove', onWindowMouseMove)
      window.removeEventListener('pointerup', onWindowMouseEnd)
      window.removeEventListener('pointercancel', onWindowMouseCancel)
    }

    const resetGesture = () => {
      activeMode = null
      engaged = false
      rejected = false
      distance = 0
      hapticFired = false
      detachWindowMouse()
    }

    const runRefresh = async () => {
      const runId = ++runIdRef.current
      busyRef.current = true
      clearTimers()
      updatePhase('refreshing')
      settleAtRefresh()
      triggerHaptic('medium')
      const startedAt = Date.now()
      let outcome = 'done'
      try {
        const browserOffline = typeof navigator !== 'undefined' && navigator.onLine === false
        if (offlineRef.current || browserOffline) {
          outcome = 'offline'
        } else if (typeof onRefreshRef.current === 'function') {
          const res = await onRefreshRef.current()
          if (res?.aborted) {
            outcome = 'aborted'
          } else if (res?.offline) {
            outcome = 'offline'
          } else if (res && res.ok === false) {
            outcome = 'error'
          }
        }
      } catch {
        outcome = 'error'
      }

      if (runId !== runIdRef.current) return
      if (outcome === 'aborted') {
        busyRef.current = false
        retract(true)
        return
      }

      const elapsed = Date.now() - startedAt
      if (elapsed < MIN_SPIN_MS) {
        await new Promise(resolve => {
          holdTimer = setTimeout(() => {
            holdTimer = 0
            resolve()
          }, MIN_SPIN_MS - elapsed)
        })
      }
      if (runId !== runIdRef.current) return

      busyRef.current = false
      updatePhase(outcome)
      settleAtRefresh()
      if (outcome === 'done') triggerHaptic('light')
      holdTimer = setTimeout(() => {
        holdTimer = 0
        if (!engaged && !busyRef.current) retract(false)
      }, outcome === 'done' ? DONE_HOLD_MS : STATUS_HOLD_MS)
    }

    const beginGesture = (mode, x, y, target) => {
      if (!enabledRef.current || busyRef.current) return false
      if (scrollEl.scrollTop > 2) return false
      if (isInteractivePullBlock(target, mode === 'touch')) return false
      if (hasScrollableAncestor(target, scrollEl)) return false
      activeMode = mode
      startX = x
      startY = y
      engaged = false
      rejected = false
      distance = 0
      hapticFired = false
      return true
    }

    const moveGesture = (x, y, event) => {
      if (!activeMode || rejected || busyRef.current || !enabledRef.current) return
      const deltaY = y - startY
      const deltaX = x - startX

      if (!engaged) {
        if (scrollEl.scrollTop > 2 || deltaY < -8) {
          rejected = true
          return
        }
        const horizontalBias = activeMode === 'mouse' ? 1.4 : 1.2
        if (Math.abs(deltaX) > 10 && Math.abs(deltaX) * horizontalBias >= Math.abs(deltaY)) {
          rejected = true
          return
        }
        const activationPx = activeMode === 'mouse' ? 18 : 10
        if (deltaY <= activationPx || Math.abs(deltaY) <= Math.abs(deltaX) * horizontalBias) {
          return
        }
        engaged = true
        clearTimers()
        if (activeMode === 'mouse') {
          try { window.getSelection?.()?.removeAllRanges?.() } catch { /* ignore selection errors */ }
        }
        setDraggingClass(true)
      }

      if (scrollEl.scrollTop > 0 && deltaY <= 0) {
        engaged = false
        distance = 0
        retract(true)
        return
      }
      if (event?.cancelable) event.preventDefault()
      distance = computePullDistance(deltaY)
      const nextPhase = resolvePullPhase(distance)
      updatePhase(nextPhase)
      schedulePaint()

      if (nextPhase === 'ready' && !hapticFired) {
        hapticFired = true
        triggerHaptic('light')
      } else if (nextPhase === 'pulling') {
        hapticFired = false
      }
    }

    const endGesture = () => {
      if (!activeMode) return
      const wasEngaged = engaged
      const pulled = distance
      resetGesture()
      if (!wasEngaged) return
      if (pulled >= VIBE_PTR_THRESHOLD && enabledRef.current && !busyRef.current) {
        runRefresh()
      } else {
        retract(false)
      }
    }

    const cancelGesture = () => {
      if (!activeMode) return
      const wasEngaged = engaged
      resetGesture()
      if (wasEngaged && !busyRef.current) retract(false)
    }

    const onTouchStart = (e) => {
      if (e.touches.length !== 1) {
        cancelGesture()
        return
      }
      const touch = e.touches[0]
      beginGesture('touch', touch.clientX, touch.clientY, e.target)
    }
    const onTouchMove = (e) => {
      if (activeMode !== 'touch' || e.touches.length !== 1) return
      const touch = e.touches[0]
      moveGesture(touch.clientX, touch.clientY, e)
    }
    const onTouchEnd = () => {
      if (activeMode !== 'touch') return
      endGesture()
    }
    const onTouchCancel = () => {
      if (activeMode !== 'touch') return
      cancelGesture()
    }

    const onWindowMouseMove = (e) => {
      if (activeMode !== 'mouse') return
      if ((e.buttons & 1) === 0) {
        endGesture()
        return
      }
      moveGesture(e.clientX, e.clientY, e)
    }
    const onWindowMouseEnd = () => {
      if (activeMode !== 'mouse') return
      endGesture()
    }
    const onWindowMouseCancel = () => {
      if (activeMode !== 'mouse') return
      cancelGesture()
    }
    const onPointerDown = (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return
      if (beginGesture('mouse', e.clientX, e.clientY, e.target)) {
        window.addEventListener('pointermove', onWindowMouseMove, { passive: false })
        window.addEventListener('pointerup', onWindowMouseEnd, { passive: true })
        window.addEventListener('pointercancel', onWindowMouseCancel, { passive: true })
      }
    }

    const cancelActive = () => {
      runIdRef.current += 1
      busyRef.current = false
      resetGesture()
      clearTimers()
      setDraggingClass(false)
      clearInlineStyles()
    }
    cancelActiveRef.current = cancelActive

    scrollEl.addEventListener('touchstart', onTouchStart, { passive: true })
    scrollEl.addEventListener('touchmove', onTouchMove, { passive: false })
    scrollEl.addEventListener('touchend', onTouchEnd, { passive: true })
    scrollEl.addEventListener('touchcancel', onTouchCancel, { passive: true })
    scrollEl.addEventListener('pointerdown', onPointerDown, { passive: true })

    return () => {
      cancelActiveRef.current = () => {}
      cancelActive()
      scrollEl.removeEventListener('touchstart', onTouchStart)
      scrollEl.removeEventListener('touchmove', onTouchMove)
      scrollEl.removeEventListener('touchend', onTouchEnd)
      scrollEl.removeEventListener('touchcancel', onTouchCancel)
      scrollEl.removeEventListener('pointerdown', onPointerDown)
    }
  }, [scrollRef, contentRef])

  useEffect(() => {
    if (enabled || (phaseRef.current === 'idle' && !busyRef.current)) return
    cancelActiveRef.current()
    updatePhase('idle')
  }, [enabled])

  return {
    phase,
    active: phase !== 'idle',
    busy: phase === 'refreshing',
    statusText: getPullStatusText(phase),
    indicatorRef,
    orbRef,
    progressRef,
    iconRef,
  }
}
