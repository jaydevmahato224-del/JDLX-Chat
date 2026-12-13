/**
 * Pure geometry and gesture helpers for the fullscreen image viewer.
 * Keeping these pure lets us verify zoom bounds, pan clamping, and swipe
 * thresholds with unit tests while keeping the React component concise.
 */

export const VIEWER_MIN_ZOOM = 1
export const VIEWER_MAX_ZOOM = 3.5
export const VIEWER_DOUBLE_TAP_ZOOM = 2.25

export function clampZoom(zoom, min = VIEWER_MIN_ZOOM, max = VIEWER_MAX_ZOOM) {
  const numeric = Number(zoom)
  if (!Number.isFinite(numeric)) return min
  return Math.min(max, Math.max(min, +numeric.toFixed(2)))
}

export function clampPanOffset(
  offset,
  { zoom = 1, mediaWidth = 0, mediaHeight = 0, viewportWidth = 0, viewportHeight = 0 } = {}
) {
  const safeZoom = Number(zoom) || 1
  if (safeZoom <= 1.01) return { x: 0, y: 0 }

  const rawX = Number(offset?.x) || 0
  const rawY = Number(offset?.y) || 0
  const vw = Number(viewportWidth) || 0
  const vh = Number(viewportHeight) || 0
  const mw = Number(mediaWidth) || vw * 0.85
  const mh = Number(mediaHeight) || vh * 0.75

  // Allow panning right up to the scaled edge, plus a small margin when
  // the zoomed dimension exceeds the viewport.
  const maxX = vw > 0 ? Math.max(0, (mw * safeZoom - vw * 0.82) / 2) : Math.max(120, (mw * (safeZoom - 1)) / 2)
  const maxY = vh > 0 ? Math.max(0, (mh * safeZoom - vh * 0.78) / 2) : Math.max(120, (mh * (safeZoom - 1)) / 2)

  return {
    x: Math.max(-maxX, Math.min(maxX, rawX)),
    y: Math.max(-maxY, Math.min(maxY, rawY)),
  }
}

export function computePinchZoom(startZoom, startDist, currentDist, min = VIEWER_MIN_ZOOM, max = VIEWER_MAX_ZOOM) {
  if (!Number.isFinite(startDist) || startDist <= 0 || !Number.isFinite(currentDist) || currentDist <= 0) {
    return clampZoom(startZoom, min, max)
  }
  const ratio = currentDist / startDist
  return clampZoom((Number(startZoom) || min) * ratio, min, max)
}

export function computeTapZoomTarget({
  clientX,
  clientY,
  rect,
  currentZoom = 1,
  targetZoom = VIEWER_DOUBLE_TAP_ZOOM,
  viewportWidth = 0,
  viewportHeight = 0,
} = {}) {
  if (Number(currentZoom) > 1.05) {
    return { zoom: VIEWER_MIN_ZOOM, panOffset: { x: 0, y: 0 } }
  }

  const nextZoom = clampZoom(targetZoom)
  if (!rect || !Number.isFinite(clientX) || !Number.isFinite(clientY) || !rect.width || !rect.height) {
    return { zoom: nextZoom, panOffset: { x: 0, y: 0 } }
  }

  const centerX = rect.left + rect.width / 2
  const centerY = rect.top + rect.height / 2
  const dx = clientX - centerX
  const dy = clientY - centerY
  const scaleFactor = nextZoom / Math.max(1, Number(currentZoom) || 1)

  const desiredPan = {
    x: dx * (1 - scaleFactor),
    y: dy * (1 - scaleFactor),
  }

  return {
    zoom: nextZoom,
    panOffset: clampPanOffset(desiredPan, {
      zoom: nextZoom,
      mediaWidth: rect.width / Math.max(1, Number(currentZoom) || 1),
      mediaHeight: rect.height / Math.max(1, Number(currentZoom) || 1),
      viewportWidth,
      viewportHeight,
    }),
  }
}

export function computeDismissDragVisuals(dragY) {
  const absY = Math.abs(Number(dragY) || 0)
  const progress = Math.min(1, absY / 260)
  return {
    scale: +(1 - progress * 0.14).toFixed(3),
    backdropOpacity: +(1 - progress * 0.58).toFixed(3),
  }
}

export function classifySwipeGesture({ dx = 0, dy = 0, velocityX = 0, velocityY = 0, canBrowse = false } = {}) {
  const absX = Math.abs(dx)
  const absY = Math.abs(dy)

  // Vertical swipe-down to dismiss (generous flick detection, tolerant of slight drift)
  if ((dy > 90 || (velocityY > 0.55 && dy > 42)) && absY > absX * 1.15) {
    return 'dismiss'
  }

  // Horizontal swipe to browse gallery
  if (canBrowse && absX > absY * 1.15 && (absX > 52 || Math.abs(velocityX) > 0.45 && absX > 24)) {
    return dx < 0 ? 'next' : 'prev'
  }

  return 'reset'
}

export function advanceVisualRotation(currentVisual, targetModRotation) {
  const normalizedTarget = ((Number(targetModRotation) || 0) % 360 + 360) % 360
  if (normalizedTarget === 0 && (Number(currentVisual) || 0) === 0) return 0
  const currentMod = ((Number(currentVisual) || 0) % 360 + 360) % 360
  let delta = normalizedTarget - currentMod
  if (delta < 0) delta += 360
  // When user clicks Reset (targetMod === 0 after being rotated 90/180/270),
  // rotating forward by +90 from 270 -> 360 looks seamless, while rotating
  // back to 0 from 90/180 takes the shortest path cleanly.
  if (normalizedTarget === 0 && currentMod > 0 && currentMod < 270) {
    return (Number(currentVisual) || 0) - currentMod
  }
  return (Number(currentVisual) || 0) + delta
}
