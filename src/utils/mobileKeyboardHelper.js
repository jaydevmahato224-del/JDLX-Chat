/**
 * Global mobile soft-keyboard & VisualViewport helper.
 *
 * Keeps CSS visual-viewport variables synced on `:root` (`documentElement`) across
 * ALL routes, bottom sheets, and modals (not just the chat composer), and ensures
 * any focused `<textarea>` or text `<input>` automatically scrolls cleanly into the
 * visible area above the mobile keyboard.
 */

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

export function isEditableInputElement(el) {
  if (!el || typeof el !== 'object') return false
  if (el.dataset?.chatComposer === 'true') return false
  if (el.disabled || el.readOnly) return false

  const tag = String(el.tagName || '').toUpperCase()
  if (tag === 'TEXTAREA') return true
  if (tag === 'INPUT') {
    const type = String(el.type || 'text').toLowerCase()
    return !NON_TEXT_INPUT_TYPES.has(type)
  }
  return Boolean(el.isContentEditable)
}

export function computeVisualViewportMetrics({
  innerHeight = 0,
  visualHeight = 0,
  offsetTop = 0,
  maxSeenHeight = 0,
  inputFocused = true,
} = {}) {
  const safeInner = Math.max(0, Math.round(Number(innerHeight) || 0))
  const rawVisual = Number(visualHeight)
  const vh = Math.max(0, Math.round(Number.isFinite(rawVisual) && rawVisual > 0 ? rawVisual : safeInner))
  const vTop = Math.max(0, Math.round(Number(offsetTop) || 0))
  // Resizing the window or entering split screen can shorten both viewports.
  // Only retain the taller baseline for an actual text entry session.
  const baseline = Math.max(safeInner, vh, inputFocused ? Math.round(Number(maxSeenHeight) || 0) : 0)
  const keyboardInset = inputFocused ? Math.max(0, baseline - (vTop + vh)) : 0
  const keyboardOpen = inputFocused && (baseline - vh) > 100

  return {
    vh,
    vTop,
    baseline,
    keyboardInset,
    keyboardOpen,
  }
}

export function computeScrollAdjustmentForElement({
  elTop = 0,
  elBottom = 0,
  containerTop = 0,
  containerBottom = 0,
  vvTop = 0,
  vvBottom = 0,
  paddingTop = 12,
  paddingBottom = 18,
} = {}) {
  const safeTopBound = Math.max(containerTop, vvTop) + paddingTop
  const hasVvBottom = Number.isFinite(vvBottom) && vvBottom > 0
  const safeBottomBound = (hasVvBottom ? Math.min(containerBottom, vvBottom) : containerBottom) - paddingBottom

  if (safeBottomBound <= safeTopBound) {
    return elTop < safeTopBound ? elTop - safeTopBound : 0
  }

  if (elBottom > safeBottomBound) {
    const shiftDown = elBottom - safeBottomBound
    // Never push the top edge of a tall textarea above the visible top bound.
    const maxAllowedShift = Math.max(0, elTop - safeTopBound)
    return Math.min(shiftDown, maxAllowedShift)
  }

  if (elTop < safeTopBound) {
    return elTop - safeTopBound
  }

  return 0
}

function findScrollableAncestors(el) {
  const containers = []
  let cur = el?.parentElement || null
  while (cur && cur !== document.body && cur !== document.documentElement) {
    try {
      const style = window.getComputedStyle(cur)
      const oy = style?.overflowY || ''
      if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && cur.scrollHeight > cur.clientHeight + 2) {
        containers.push(cur)
      }
    } catch {
      /* ignore detached / unreadable computed style */
    }
    cur = cur.parentElement
  }
  return containers
}

export function revealFocusedEditableElement(el) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false
  if (!el || !document.contains(el) || !isEditableInputElement(el)) return false

  const vv = window.visualViewport
  const vvTop = vv ? Math.round(vv.offsetTop || 0) : 0
  const vvBottom = vv ? Math.round((vv.offsetTop || 0) + vv.height) : window.innerHeight

  const scrollParents = findScrollableAncestors(el)
  for (const container of scrollParents) {
    const elRect = el.getBoundingClientRect()
    const cRect = container.getBoundingClientRect()
    const delta = computeScrollAdjustmentForElement({
      elTop: elRect.top,
      elBottom: elRect.bottom,
      containerTop: cRect.top,
      containerBottom: cRect.bottom,
      vvTop,
      vvBottom,
    })
    if (Math.abs(delta) > 2) {
      container.scrollTop += delta
    }
  }

  const finalRect = el.getBoundingClientRect()
  if ((finalRect.bottom > vvBottom - 12 || finalRect.top < vvTop + 8) && !scrollParents.length) {
    try {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    } catch {
      el.scrollIntoView(false)
    }
  }
  return true
}

export function installGlobalMobileKeyboardViewportFix() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {}
  }

  const vv = window.visualViewport
  let maxSeenHeight = Math.round(vv ? vv.height : window.innerHeight)
  let activeEditable = null
  let rafId = null
  let focusTimers = []
  let blurTimer
  let orientationTimer

  const clearFocusTimers = () => {
    focusTimers.forEach((id) => clearTimeout(id))
    focusTimers = []
  }

  const syncRootViewportVars = (shouldReveal = false) => {
    if (rafId) cancelAnimationFrame(rafId)
    rafId = requestAnimationFrame(() => {
      const innerH = Math.round(window.innerHeight || 0)
      const focused = document.activeElement
      const metrics = computeVisualViewportMetrics({
        innerHeight: innerH,
        visualHeight: vv ? vv.height : innerH,
        offsetTop: vv ? vv.offsetTop : 0,
        maxSeenHeight,
        // Composer scrolling is handled in ChatConversation, but it still opens the keyboard.
        inputFocused: isEditableInputElement(focused) || focused?.dataset?.chatComposer === 'true',
      })
      maxSeenHeight = metrics.baseline

      const rootStyle = document.documentElement.style
      rootStyle.setProperty('--app-vv-top', `${metrics.vTop}px`)
      rootStyle.setProperty('--app-vv-height', `${metrics.vh}px`)
      rootStyle.setProperty('--mobile-vv-top', `${metrics.vTop}px`)
      rootStyle.setProperty('--mobile-vv-height', `${metrics.vh}px`)
      rootStyle.setProperty('--app-keyboard-inset', `${metrics.keyboardInset}px`)
      const keyboardState = String(metrics.keyboardOpen)
      if (document.documentElement.dataset.keyboardOpen !== keyboardState) {
        document.documentElement.dataset.keyboardOpen = keyboardState
      }

      if (shouldReveal && activeEditable && document.activeElement === activeEditable) {
        revealFocusedEditableElement(activeEditable)
      }
    })
  }

  const scheduleReveal = (el) => {
    clearFocusTimers()
    revealFocusedEditableElement(el)
    focusTimers = [70, 190, 340].map((ms) =>
      setTimeout(() => {
        if (document.activeElement === el) {
          syncRootViewportVars(true)
        }
      }, ms)
    )
  }

  const onFocusIn = (e) => {
    const target = e.target
    if (!isEditableInputElement(target)) {
      activeEditable = null
      clearFocusTimers()
      return
    }
    activeEditable = target
    scheduleReveal(target)
  }

  const onFocusOut = () => {
    clearTimeout(blurTimer)
    blurTimer = setTimeout(() => {
      const current = document.activeElement
      if (!isEditableInputElement(current)) {
        activeEditable = null
        clearFocusTimers()
        syncRootViewportVars(false)
      }
    }, 30)
  }

  const onViewportResize = () => {
    syncRootViewportVars(Boolean(activeEditable && document.activeElement === activeEditable))
  }

  const onOrientationChange = () => {
    clearTimeout(orientationTimer)
    orientationTimer = setTimeout(() => {
      const nextH = Math.round(vv ? vv.height : window.innerHeight || 0)
      maxSeenHeight = nextH
      syncRootViewportVars(Boolean(activeEditable))
    }, 180)
  }

  syncRootViewportVars(false)
  if (vv) {
    vv.addEventListener('resize', onViewportResize, { passive: true })
    vv.addEventListener('scroll', onViewportResize, { passive: true })
  }
  window.addEventListener('resize', onViewportResize, { passive: true })
  window.addEventListener('orientationchange', onOrientationChange)
  document.addEventListener('focusin', onFocusIn, true)
  document.addEventListener('focusout', onFocusOut, true)

  return () => {
    if (rafId) cancelAnimationFrame(rafId)
    clearTimeout(blurTimer)
    clearTimeout(orientationTimer)
    clearFocusTimers()
    if (vv) {
      vv.removeEventListener('resize', onViewportResize)
      vv.removeEventListener('scroll', onViewportResize)
    }
    window.removeEventListener('resize', onViewportResize)
    window.removeEventListener('orientationchange', onOrientationChange)
    document.removeEventListener('focusin', onFocusIn, true)
    document.removeEventListener('focusout', onFocusOut, true)
  }
}
