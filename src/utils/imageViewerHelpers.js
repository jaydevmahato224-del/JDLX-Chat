/**
 * Pure geometry and gesture helpers for the fullscreen image viewer.
 * Keeping these pure lets us verify zoom bounds, pan clamping, and swipe
 * thresholds with unit tests while keeping the React component concise.
 */

export const VIEWER_MIN_ZOOM = 1
export const VIEWER_MAX_ZOOM = 3.5
export const VIEWER_DOUBLE_TAP_ZOOM = 2.25

export function clampZoom(zoom, min = VIEWER_MIN_ZOOM, max = VIEWER_MAX_ZOOM, precision = 2) {
  const numeric = Number(zoom)
  if (!Number.isFinite(numeric)) return min
  const factor = 10 ** Math.max(0, precision)
  const rounded = Math.round(numeric * factor) / factor
  return Math.min(max, Math.max(min, rounded))
}

export function getRotatedMediaSize(mediaWidth = 0, mediaHeight = 0, rotation = 0) {
  const w = Math.max(0, Number(mediaWidth) || 0)
  const h = Math.max(0, Number(mediaHeight) || 0)
  const normalized = ((Number(rotation) || 0) % 180 + 180) % 180
  return normalized === 0 ? { width: w, height: h } : { width: h, height: w }
}

export function computeWheelZoom(
  currentZoom,
  deltaY,
  deltaMode = 0,
  min = VIEWER_MIN_ZOOM,
  max = VIEWER_MAX_ZOOM
) {
  const safeZoom = Number(currentZoom) || min
  const rawDelta = Number(deltaY)
  if (!Number.isFinite(rawDelta) || rawDelta === 0) return clampZoom(safeZoom, min, max, 3)
  const unitScale = deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1
  const normalizedPx = Math.max(-240, Math.min(240, rawDelta * unitScale))
  return clampZoom(safeZoom * Math.exp(-normalizedPx * 0.0022), min, max, 3)
}

export function computeFocalZoomPan({
  focalX,
  focalY,
  centerX,
  centerY,
  currentZoom = 1,
  nextZoom = 1,
  currentPan = { x: 0, y: 0 },
  panDeltaX = 0,
  panDeltaY = 0,
  mediaWidth = 0,
  mediaHeight = 0,
  viewportWidth = 0,
  viewportHeight = 0,
  rotation = 0,
} = {}) {
  const safeNext = Number(nextZoom) || VIEWER_MIN_ZOOM
  if (safeNext <= 1.01) return { x: 0, y: 0 }

  const safeCurr = Math.max(0.01, Number(currentZoom) || 1)
  const panX = Number(currentPan?.x) || 0
  const panY = Number(currentPan?.y) || 0
  const hasFocal =
    Number.isFinite(focalX) &&
    Number.isFinite(focalY) &&
    Number.isFinite(centerX) &&
    Number.isFinite(centerY)

  const ratio = safeNext / safeCurr
  const rawPan = hasFocal
    ? {
        x: (focalX - centerX) + (Number(panDeltaX) || 0) - ((focalX - centerX) - panX) * ratio,
        y: (focalY - centerY) + (Number(panDeltaY) || 0) - ((focalY - centerY) - panY) * ratio,
      }
    : {
        x: panX + (Number(panDeltaX) || 0),
        y: panY + (Number(panDeltaY) || 0),
      }

  const rotated = getRotatedMediaSize(mediaWidth, mediaHeight, rotation)
  return clampPanOffset(rawPan, {
    zoom: safeNext,
    mediaWidth: rotated.width,
    mediaHeight: rotated.height,
    viewportWidth,
    viewportHeight,
  })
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
    return clampZoom(startZoom, min, max, 3)
  }
  const ratio = currentDist / startDist
  return clampZoom((Number(startZoom) || min) * ratio, min, max, 3)
}

export function computeTapZoomTarget({
  clientX,
  clientY,
  rect,
  currentZoom = 1,
  targetZoom = VIEWER_DOUBLE_TAP_ZOOM,
  viewportWidth = 0,
  viewportHeight = 0,
  mediaWidth = 0,
  mediaHeight = 0,
  rotation = 0,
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
  const baseW = Number(mediaWidth) > 0 ? Number(mediaWidth) : rect.width / Math.max(1, Number(currentZoom) || 1)
  const baseH = Number(mediaHeight) > 0 ? Number(mediaHeight) : rect.height / Math.max(1, Number(currentZoom) || 1)

  return {
    zoom: nextZoom,
    panOffset: computeFocalZoomPan({
      focalX: clientX,
      focalY: clientY,
      centerX,
      centerY,
      currentZoom,
      nextZoom,
      currentPan: { x: 0, y: 0 },
      mediaWidth: baseW,
      mediaHeight: baseH,
      viewportWidth,
      viewportHeight,
      rotation,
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

export function computeStageMediaBounds({
  stageWidth = 0,
  stageHeight = 0,
  rotation = 0,
  isAvatar = false,
} = {}) {
  const safeW = Math.max(0, Math.floor(Number(stageWidth) || 0))
  const safeH = Math.max(0, Math.floor(Number(stageHeight) || 0))
  if (safeW <= 0 || safeH <= 0) {
    return null
  }
  if (isAvatar) {
    const side = Math.max(1, Math.min(safeW, safeH, 480))
    return {
      width: side,
      height: side,
      maxWidth: side,
      maxHeight: side,
    }
  }
  const normalized = ((Number(rotation) || 0) % 180 + 180) % 180
  const isOdd = normalized !== 0
  return {
    maxWidth: isOdd ? safeH : safeW,
    maxHeight: isOdd ? safeW : safeH,
  }
}

export function computeLightboxViewportBox({
  innerWidth = 0,
  innerHeight = 0,
  visualViewport = null,
} = {}) {
  const layoutW = Math.max(0, Math.round(Number(innerWidth) || 0))
  const layoutH = Math.max(0, Math.round(Number(innerHeight) || 0))
  const vvW = Number(visualViewport?.width)
  const vvH = Number(visualViewport?.height)
  const offsetLeft = Number(visualViewport?.offsetLeft) || 0
  const offsetTop = Number(visualViewport?.offsetTop) || 0
  const scale = Number(visualViewport?.scale) || 1

  const hasValidVv = Number.isFinite(vvW) && vvW > 0 && Number.isFinite(vvH) && vvH > 0
  const width = hasValidVv ? Math.max(1, Math.round(vvW)) : layoutW
  const height = hasValidVv ? Math.max(1, Math.round(vvH)) : layoutH

  const useVisualBox = Boolean(
    hasValidVv && (
      scale > 1.01 ||
      Math.abs(offsetLeft) > 0.5 ||
      Math.abs(offsetTop) > 0.5 ||
      (layoutW > 0 && Math.abs(width - layoutW) > 1) ||
      (layoutH > 0 && Math.abs(height - layoutH) > 1)
    )
  )

  return {
    useVisualBox,
    left: useVisualBox ? Math.max(0, Math.round(offsetLeft)) : 0,
    top: useVisualBox ? Math.max(0, Math.round(offsetTop)) : 0,
    width,
    height,
    isCompactHeight: height > 0 && height <= 520,
  }
}
