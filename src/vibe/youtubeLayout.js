/**
 * Pure adaptive layout, dynamic 16:9 framing, drag/resize clamping,
 * magnetic edge/corner snapping, per-surface persistence, ambient color
 * extraction, and anchor registry for the single persistent JDLX Vibe
 * YouTube player host.
 *
 * Official YouTube Embedded Player requirements honored throughout:
 * - Minimum embedded viewport: 200 x 200 CSS pixels (never shrunk below).
 * - Never stretched, cropped, obscured, offscreen, or opacity: 0.
 * - Drag & resize handles live strictly outside the YouTube iframe.
 */

import { isValidYouTubeVideoId } from './youtubePlayerAdapter.js'

export const YT_MIN_WIDTH = 200
export const YT_MIN_HEIGHT = 200
export const YT_DEFAULT_ASPECT = 16 / 9
export const YT_SNAP_THRESHOLD = 22
export const YT_SAFE_MARGIN = 10
export const YT_FLING_VELOCITY = 0.42 // px/ms threshold for iOS PiP corner flick
export const YT_STORAGE_PREFIX = 'jdlx_yt_layout_v1:'

const VALID_MODES = new Set(['dock', 'floating'])
const VALID_SURFACES = new Set(['vibe', 'list', 'room'])

export const DEFAULT_AMBIENT_DARK = Object.freeze({
  glowA: 'rgba(250, 204, 21, 0.28)',
  glowB: 'rgba(245, 158, 11, 0.14)',
  borderGlow: 'rgba(250, 204, 21, 0.28)',
})

export const DEFAULT_AMBIENT_LIGHT = Object.freeze({
  glowA: 'rgba(234, 179, 8, 0.22)',
  glowB: 'rgba(217, 119, 6, 0.12)',
  borderGlow: 'rgba(202, 138, 4, 0.26)',
})

function clampNum(val, min, max) {
  if (!Number.isFinite(val)) return min
  if (max < min) return min
  return Math.max(min, Math.min(max, val))
}

/**
 * Default player layout mode for each app surface.
 * - vibe: naturally integrated inline inside the JDLX Vibe page
 * - room: docked directly below the chat header inside individual rooms
 * - list: below the profile header, above the chat list
 */
export function defaultModeForSurface() {
  return 'dock'
}

export function normalizeSurface(surface) {
  return VALID_SURFACES.has(surface) ? surface : null
}

/**
 * Compute exact embedded iframe dimensions preserving aspect ratio without
 * stretching, cropping, or letterboxing, while guaranteeing >= 200 x 200 px.
 */
export function computeFrameDimensions(
  rawWidth,
  { aspectRatio = YT_DEFAULT_ASPECT, maxFrameHeight = 420, lockAspect = false } = {},
) {
  const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0.5 && aspectRatio < 3
    ? aspectRatio
    : YT_DEFAULT_ASPECT
  const safeMaxH = Math.max(YT_MIN_HEIGHT, Number.isFinite(maxFrameHeight) ? maxFrameHeight : 420)
  let frameWidth = Math.max(YT_MIN_WIDTH, Math.round(Number.isFinite(rawWidth) ? rawWidth : 356))
  const idealHeight = Math.round(frameWidth / safeAspect)
  const frameHeight = Math.round(clampNum(idealHeight, YT_MIN_HEIGHT, safeMaxH))
  if (lockAspect && idealHeight > safeMaxH) {
    frameWidth = Math.max(YT_MIN_WIDTH, Math.round(frameHeight * safeAspect))
  }
  return { frameWidth, frameHeight }
}

/**
 * Compute safe floating viewport boundaries accounting for safe-area insets,
 * top headers, bottom navigation dock, ad spacer, and soft keyboard height.
 */
export function computeFloatingBounds({
  viewportW = 390,
  viewportH = 844,
  topSafe = 12,
  bottomSafe = 78,
  leftSafe = 10,
  rightSafe = 10,
} = {}) {
  const vw = Math.max(YT_MIN_WIDTH + 8, Number(viewportW) || 390)
  const vh = Math.max(YT_MIN_HEIGHT + 40, Number(viewportH) || 844)
  const minX = Math.max(4, Math.round(Number(leftSafe) || 0))
  const minY = Math.max(4, Math.round(Number(topSafe) || 0))
  const maxX = Math.max(minX + YT_MIN_WIDTH, Math.round(vw - Math.max(4, Number(rightSafe) || 0)))
  const maxY = Math.max(minY + YT_MIN_HEIGHT + 34, Math.round(vh - Math.max(4, Number(bottomSafe) || 0)))
  const maxWidth = Math.max(YT_MIN_WIDTH, Math.min(520, maxX - minX))
  return { minX, minY, maxX, maxY, maxWidth, viewportW: vw, viewportH: vh }
}

/**
 * Clamp a floating player box so it never leaves the visible safe viewport.
 */
export function clampFloatingRect({ x, y, width, height }, bounds) {
  const safeW = Math.round(clampNum(width, YT_MIN_WIDTH, bounds.maxWidth))
  const safeH = Math.round(Math.max(YT_MIN_HEIGHT, Number(height) || YT_MIN_HEIGHT))
  const maxLeft = Math.max(bounds.minX, bounds.maxX - safeW)
  const maxTop = Math.max(bounds.minY, bounds.maxY - safeH)
  return {
    x: Math.round(clampNum(x, bounds.minX, maxLeft)),
    y: Math.round(clampNum(y, bounds.minY, maxTop)),
    width: safeW,
    height: safeH,
  }
}

// Leave room to move a mini player sideways even on narrow phones.
// A manual resize can still use the whole safe width.
export function compactFloatingWidth(bounds) {
  return Math.min(bounds.maxWidth, Math.max(YT_MIN_WIDTH, bounds.maxX - bounds.minX - 64))
}

/**
 * Magnetic edge and corner snapping on drag release.
 */
export function snapFloatingPosition({ x, y, width, height }, bounds, threshold = YT_SNAP_THRESHOLD) {
  const clamped = clampFloatingRect({ x, y, width, height }, bounds)
  const maxLeft = Math.max(bounds.minX, bounds.maxX - clamped.width)
  const maxTop = Math.max(bounds.minY, bounds.maxY - clamped.height)
  const centerX = bounds.minX + (maxLeft - bounds.minX) / 2

  let nextX = clamped.x
  let nextY = clamped.y
  let snappedEdgeX = null
  let snappedEdgeY = null

  if (Math.abs(clamped.x - bounds.minX) <= threshold) {
    nextX = bounds.minX
    snappedEdgeX = 'left'
  } else if (Math.abs(clamped.x - maxLeft) <= threshold) {
    nextX = maxLeft
    snappedEdgeX = 'right'
  } else if (Math.abs(clamped.x - centerX) <= threshold * 0.6) {
    nextX = Math.round(centerX)
    snappedEdgeX = 'center'
  }

  if (Math.abs(clamped.y - bounds.minY) <= threshold) {
    nextY = bounds.minY
    snappedEdgeY = 'top'
  } else if (Math.abs(clamped.y - maxTop) <= threshold) {
    nextY = maxTop
    snappedEdgeY = 'bottom'
  }

  return {
    x: Math.round(clampNum(nextX, bounds.minX, maxLeft)),
    y: Math.round(clampNum(nextY, bounds.minY, maxTop)),
    width: clamped.width,
    height: clamped.height,
    snappedEdgeX,
    snappedEdgeY,
  }
}

/**
 * Velocity-aware iOS PiP fling snapper.
 * When released quickly, projects the card toward the flung corner/edge
 * while staying strictly clamped inside the visible safe viewport.
 */
export function computeVelocityThrowTarget(
  { x, y, width, height, vx = 0, vy = 0 },
  bounds,
  velocityThreshold = YT_FLING_VELOCITY,
) {
  const safeW = Math.round(clampNum(width, YT_MIN_WIDTH, bounds.maxWidth))
  const safeH = Math.round(Math.max(YT_MIN_HEIGHT, Number(height) || YT_MIN_HEIGHT))
  const maxLeft = Math.max(bounds.minX, bounds.maxX - safeW)
  const maxTop = Math.max(bounds.minY, bounds.maxY - safeH)
  const speed = Math.hypot(Number(vx) || 0, Number(vy) || 0)
  if (speed < velocityThreshold) {
    return snapFloatingPosition({ x, y, width: safeW, height: safeH }, bounds)
  }
  const midX = bounds.minX + (maxLeft - bounds.minX) / 2
  const midY = bounds.minY + (maxTop - bounds.minY) / 2
  const projectedX = x + (Number(vx) || 0) * 210
  const projectedY = y + (Number(vy) || 0) * 210
  const targetX = Math.abs(vx) >= 0.25
    ? (vx > 0 ? maxLeft : bounds.minX)
    : (projectedX >= midX ? maxLeft : bounds.minX)
  const targetY = Math.abs(vy) >= 0.25
    ? (vy > 0 ? maxTop : bounds.minY)
    : (projectedY >= midY ? maxTop : bounds.minY)
  return {
    x: Math.round(clampNum(targetX, bounds.minX, maxLeft)),
    y: Math.round(clampNum(targetY, bounds.minY, maxTop)),
    width: safeW,
    height: safeH,
    snappedEdgeX: targetX === bounds.minX ? 'left' : 'right',
    snappedEdgeY: targetY === bounds.minY ? 'top' : 'bottom',
  }
}

/**
 * Compute exact borderless edge-to-edge fullscreen 16:9 viewport dimensions.
 * Never crops, stretches, or drops below 200x200 CSS px. Returns topBand and
 * bottomBand heights so floating cinema HUD bars live strictly outside the iframe.
 */
export function computeFullscreenGeometry({
  viewportW = 390,
  viewportH = 844,
  topSafe = 0,
  bottomSafe = 0,
  leftSafe = 0,
  rightSafe = 0,
  aspectRatio = YT_DEFAULT_ASPECT,
  hudReserveY = 0,
} = {}) {
  const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0.5 && aspectRatio < 3
    ? aspectRatio
    : YT_DEFAULT_ASPECT
  const vw = Math.max(YT_MIN_WIDTH, Math.round(Number(viewportW) || 390))
  const vh = Math.max(YT_MIN_HEIGHT, Math.round(Number(viewportH) || 844))
  const availW = Math.max(YT_MIN_WIDTH, vw - Math.max(0, Math.round(leftSafe)) - Math.max(0, Math.round(rightSafe)))
  const availH = Math.max(
    YT_MIN_HEIGHT,
    vh - Math.max(0, Math.round(topSafe)) - Math.max(0, Math.round(bottomSafe)) - Math.max(0, Math.round(hudReserveY)),
  )

  let frameWidth = availW
  let frameHeight = Math.round(frameWidth / safeAspect)
  if (frameHeight > availH) {
    frameHeight = availH
    frameWidth = Math.round(frameHeight * safeAspect)
  }
  frameWidth = Math.max(YT_MIN_WIDTH, Math.min(availW, frameWidth))
  frameHeight = Math.max(YT_MIN_HEIGHT, Math.min(availH, frameHeight))

  const remainingY = Math.max(0, vh - frameHeight)
  const topBand = Math.floor(remainingY / 2)
  const bottomBand = remainingY - topBand
  return {
    viewportW: vw,
    viewportH: vh,
    frameWidth,
    frameHeight,
    topBand,
    bottomBand,
    hasVerticalBands: topBand >= 52 && bottomBand >= 60,
  }
}

/**
 * Pure directional gesture classifier for player rails & fullscreen cinema stage.
 */
export function classifyGestureIntent({ dx = 0, dy = 0, tapThreshold = 10, swipeThreshold = 48 } = {}) {
  const adx = Math.abs(dx)
  const ady = Math.abs(dy)
  if (Math.hypot(dx, dy) <= tapThreshold) return 'tap'
  if (ady >= swipeThreshold && ady > adx * 1.25) return dy > 0 ? 'swipe-down' : 'swipe-up'
  if (adx >= swipeThreshold && adx > ady * 1.25) return dx > 0 ? 'swipe-right' : 'swipe-left'
  return 'drag'
}

/**
 * Compute default floating position & width for the current screen/viewport.
 */
export function computeDefaultFloatingRect({
  viewportW = 390,
  viewportH = 844,
  topSafe = 12,
  bottomSafe = 78,
  leftSafe = 10,
  rightSafe = 10,
  chromeHeight = 36,
  keyboardOpen = false,
} = {}) {
  const bounds = computeFloatingBounds({ viewportW, viewportH, topSafe, bottomSafe, leftSafe, rightSafe })
  const preferredW = keyboardOpen
    ? Math.min(264, bounds.maxWidth)
    : viewportW >= 1024
      ? Math.min(392, bounds.maxWidth)
      : viewportW >= 640
        ? Math.min(368, bounds.maxWidth)
        : Math.min(396, bounds.maxWidth)
  const safeMaxFrameH = Math.max(YT_MIN_HEIGHT, bounds.maxY - bounds.minY - chromeHeight)
  const { frameWidth, frameHeight } = computeFrameDimensions(preferredW, {
    maxFrameHeight: keyboardOpen ? YT_MIN_HEIGHT : Math.min(300, safeMaxFrameH),
  })
  const totalH = frameHeight + chromeHeight
  // Anchor bottom-right when keyboard is closed; top-right when keyboard is open
  // so the message composer and active thread remain completely clear.
  const x = bounds.maxX - frameWidth
  const y = keyboardOpen ? bounds.minY : bounds.maxY - totalH
  return clampFloatingRect({ x, y, width: frameWidth, height: totalH }, bounds)
}

/**
 * Resolve floating player geometry by combining saved preference (if any) with
 * current viewport bounds, aspect ratio framing, and keyboard safety.
 */
export function resolveFloatingGeometry({
  saved = null,
  bounds,
  chromeHeight = 36,
  keyboardOpen = false,
  statusHeight = 0,
  compact = false,
}) {
  const fallback = computeDefaultFloatingRect({
    viewportW: bounds.viewportW,
    viewportH: bounds.viewportH,
    topSafe: bounds.minY,
    bottomSafe: Math.max(0, bounds.viewportH - bounds.maxY),
    leftSafe: bounds.minX,
    rightSafe: Math.max(0, bounds.viewportW - bounds.maxX),
    chromeHeight: chromeHeight + statusHeight,
    keyboardOpen,
  })
  const defaultWidth = compact ? Math.min(fallback.width, compactFloatingWidth(bounds)) : fallback.width
  const rawW = !keyboardOpen && Number.isFinite(saved?.width) ? saved.width : defaultWidth
  const maxFrameH = Math.max(
    YT_MIN_HEIGHT,
    Math.min(340, bounds.maxY - bounds.minY - chromeHeight - statusHeight),
  )
  // A width saved in landscape may be wider than the entire portrait screen.
  // Resolve the available width before deriving height to avoid extra bands.
  const { frameWidth, frameHeight } = computeFrameDimensions(Math.min(rawW, bounds.maxWidth), {
    maxFrameHeight: keyboardOpen ? YT_MIN_HEIGHT : maxFrameH,
    lockAspect: !keyboardOpen,
  })
  const totalH = frameHeight + chromeHeight + statusHeight
  const candidateX = !keyboardOpen && Number.isFinite(saved?.x)
    ? saved.x
    : bounds.maxX - frameWidth
  const candidateY = !keyboardOpen && Number.isFinite(saved?.y)
    ? saved.y
    : keyboardOpen
      ? bounds.minY
      : bounds.maxY - totalH
  const clamped = clampFloatingRect(
    { x: candidateX, y: candidateY, width: frameWidth, height: totalH },
    bounds,
  )
  return {
    left: clamped.x,
    top: clamped.y,
    width: clamped.width,
    frameWidth: clamped.width,
    frameHeight,
    totalHeight: totalH,
  }
}

/**
 * Compute adaptive inline / docked geometry for a registered layout slot.
 * - On wide chat rooms (>= 600px): sleek horizontal strip with exact 356x200
 *   16:9 frame on the left and track metadata + controls on the right.
 * - On narrow chat rooms (< 600px): compact stacked bar with 16:9 frame.
 * - On wide Vibe page (>= 680px): editorial media stage with larger 16:9
 *   video frame on the left and glassmorphic metadata + transport on the right.
 * - On narrow Vibe page (< 680px): clean full-width inline 16:9 player card.
 */
export function computeDockGeometry({
  surface = 'room',
  slotWidth = 360,
  viewportH = 844,
  slotTop = 64,
  keyboardOpen = false,
  statusHeight = 0,
  headerHeight = 36,
  transportHeight = 0,
  preferredWidth = null,
} = {}) {
  const safeW = Math.max(YT_MIN_WIDTH, Math.round(Number(slotWidth) || 360))
  const availH = Math.max(0, Math.round(Number(viewportH) - Math.max(0, Number(slotTop) || 0)))

  if (surface === 'vibe') {
    const isWideVibe = safeW >= 680 && !keyboardOpen
    if (isWideVibe) {
      const targetFrameW = Number.isFinite(preferredWidth)
        ? clampNum(preferredWidth, 280, Math.min(560, Math.round(safeW * 0.56)))
        : clampNum(Math.round(safeW * 0.44), 356, 512)
      const { frameWidth, frameHeight } = computeFrameDimensions(targetFrameW, { maxFrameHeight: 315, lockAspect: true })
      return {
        layout: 'split',
        width: safeW,
        frameWidth,
        frameHeight,
        totalHeight: Math.max(frameHeight, 200),
      }
    }
    const { frameWidth, frameHeight } = computeFrameDimensions(safeW, {
      maxFrameHeight: keyboardOpen ? YT_MIN_HEIGHT : 384,
      lockAspect: !keyboardOpen,
    })
    return {
      layout: 'stacked',
      width: safeW,
      frameWidth,
      frameHeight,
      totalHeight: frameHeight + headerHeight + transportHeight + statusHeight,
    }
  }

  // Both the chat list and individual rooms dock beneath their header.
  const isWideRoom = safeW >= 580 && !keyboardOpen
  if (isWideRoom) {
    const targetFrameW = Number.isFinite(preferredWidth)
      ? clampNum(preferredWidth, 280, Math.min(440, Math.round(safeW * 0.48)))
      : 356
    const { frameWidth, frameHeight } = computeFrameDimensions(targetFrameW, {
      maxFrameHeight: 248,
      lockAspect: true,
    })
    return {
      layout: 'split',
      width: safeW,
      frameWidth,
      frameHeight,
      totalHeight: Math.max(frameHeight, 200),
      insufficientSpace: availH > 0 && availH < YT_MIN_HEIGHT + 96,
    }
  }

  // Mobile / narrow room: exact 16:9 width inside slot so there are no black side bars,
  // with a strict 200px height floor required by YouTube.
  const maxMobileFrameH = keyboardOpen ? YT_MIN_HEIGHT : 326
  const { frameWidth, frameHeight } = computeFrameDimensions(safeW, {
    maxFrameHeight: maxMobileFrameH,
    lockAspect: !keyboardOpen,
  })
  const totalHeight = frameHeight + headerHeight + statusHeight
  // If keyboard leaves too little vertical space in a narrow room (< 280px),
  // flag insufficientSpace so the host can still preserve >= 200x200 cleanly.
  return {
    layout: 'stacked',
    width: safeW,
    frameWidth,
    frameHeight,
    totalHeight,
    insufficientSpace: keyboardOpen && availH > 0 && availH < totalHeight + 84,
  }
}

/**
 * Per-screen preference persistence (fails closed/silently if storage blocked).
 */
export function loadLayoutPref(surface, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  const key = normalizeSurface(surface)
  if (!key || !storage) return null
  try {
    const raw = storage.getItem(`${YT_STORAGE_PREFIX}${key}`)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const out = {}
    if (VALID_MODES.has(parsed.mode)) out.mode = parsed.mode
    if (Number.isFinite(parsed.width) && parsed.width >= YT_MIN_WIDTH) out.width = Math.round(parsed.width)
    if (Number.isFinite(parsed.x)) out.x = Math.round(parsed.x)
    if (Number.isFinite(parsed.y)) out.y = Math.round(parsed.y)
    return Object.keys(out).length ? out : null
  } catch {
    return null
  }
}

export function saveLayoutPref(surface, pref, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  const key = normalizeSurface(surface)
  if (!key || !storage || !pref || typeof pref !== 'object') return false
  try {
    const existing = loadLayoutPref(key, storage) || {}
    const next = { ...existing }
    if (VALID_MODES.has(pref.mode)) next.mode = pref.mode
    else if (pref.mode === null) delete next.mode
    if (Number.isFinite(pref.width)) next.width = Math.round(Math.max(YT_MIN_WIDTH, pref.width))
    if (Number.isFinite(pref.x)) next.x = Math.round(pref.x)
    if (Number.isFinite(pref.y)) next.y = Math.round(pref.y)
    storage.setItem(`${YT_STORAGE_PREFIX}${key}`, JSON.stringify(next))
    return true
  } catch {
    return false
  }
}

/**
 * Resolve the safest permitted artwork URL for ambient color sampling.
 */
export function resolveTrackArtworkUrl(track) {
  if (!track) return ''
  const cover = typeof track.cover_url === 'string' ? track.cover_url.trim() : ''
  if (cover && /^https:\/\//i.test(cover)) return cover
  if (isValidYouTubeVideoId(track.youtube_video_id)) {
    return `https://i.ytimg.com/vi/${track.youtube_video_id}/hqdefault.jpg`
  }
  return ''
}

const ambientCache = new Map()

/**
 * Build a classy CSS ambient lighting palette from an RGB triplet.
 * Clamps extreme brightness/darkness so JDLX dark & light themes stay crisp.
 */
export function rgbToAmbientPalette(r, g, b, isLight = false) {
  const sr = clampNum(Math.round(r), 24, 245)
  const sg = clampNum(Math.round(g), 24, 245)
  const sb = clampNum(Math.round(b), 24, 245)
  // Avoid muddy grey/black halos by falling back to JDLX amber when too dim/flat.
  const maxC = Math.max(sr, sg, sb)
  const minC = Math.min(sr, sg, sb)
  if (maxC < 52 || maxC - minC < 14) {
    return isLight ? DEFAULT_AMBIENT_LIGHT : DEFAULT_AMBIENT_DARK
  }
  if (isLight) {
    return {
      glowA: `rgba(${sr}, ${sg}, ${sb}, 0.24)`,
      glowB: `rgba(${sr}, ${sg}, ${sb}, 0.10)`,
      borderGlow: `rgba(${sr}, ${sg}, ${sb}, 0.30)`,
    }
  }
  return {
    glowA: `rgba(${sr}, ${sg}, ${sb}, 0.34)`,
    glowB: `rgba(${sr}, ${sg}, ${sb}, 0.16)`,
    borderGlow: `rgba(${sr}, ${sg}, ${sb}, 0.36)`,
  }
}

/**
 * Extract dominant ambient color from permitted track artwork/thumbnail.
 * Fails gracefully to JDLX yellow/amber palette on CORS taint, error, or SSR.
 */
export function extractAmbientPalette(url, isLight = false) {
  const fallback = isLight ? DEFAULT_AMBIENT_LIGHT : DEFAULT_AMBIENT_DARK
  if (!url || typeof document === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(fallback)
  }
  const cached = ambientCache.get(url)
  if (cached) {
    return Promise.resolve(rgbToAmbientPalette(cached[0], cached[1], cached[2], isLight))
  }
  return new Promise((resolve) => {
    let settled = false
    const done = (palette) => {
      if (settled) return
      settled = true
      resolve(palette)
    }
    const timer = setTimeout(() => done(fallback), 2500)
    try {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.referrerPolicy = 'no-referrer'
      img.onload = () => {
        clearTimeout(timer)
        try {
          const canvas = document.createElement('canvas')
          canvas.width = 16
          canvas.height = 16
          const ctx = canvas.getContext('2d', { willReadFrequently: true })
          if (!ctx) return done(fallback)
          ctx.drawImage(img, 0, 0, 16, 16)
          const data = ctx.getImageData(0, 0, 16, 16).data
          let wSum = 0
          let rSum = 0
          let gSum = 0
          let bSum = 0
          for (let i = 0; i < data.length; i += 4) {
            const a = data[i + 3]
            if (a < 180) continue
            const r = data[i]
            const g = data[i + 1]
            const b = data[i + 2]
            const sat = Math.max(r, g, b) - Math.min(r, g, b)
            const weight = 1 + (sat / 255) * 3
            rSum += r * weight
            gSum += g * weight
            bSum += b * weight
            wSum += weight
          }
          if (!wSum) return done(fallback)
          const avg = [Math.round(rSum / wSum), Math.round(gSum / wSum), Math.round(bSum / wSum)]
          if (ambientCache.size > 60) {
            const firstKey = ambientCache.keys().next().value
            if (firstKey) ambientCache.delete(firstKey)
          }
          ambientCache.set(url, avg)
          done(rgbToAmbientPalette(avg[0], avg[1], avg[2], isLight))
        } catch {
          done(fallback)
        }
      }
      img.onerror = () => {
        clearTimeout(timer)
        done(fallback)
      }
      img.src = url
    } catch {
      clearTimeout(timer)
      done(fallback)
    }
  })
}

// ── Lightweight reactive slot registry (zero prop-drilling, zero polling) ──
const anchorNodes = new Map()
const anchorListeners = new Set()

// The expanded sheet hosts controls only. It is never a saved docking surface.
function anchorKey(surface) {
  return surface === 'sheet-tools' ? surface : normalizeSurface(surface)
}

function notifyAnchors() {
  for (const fn of anchorListeners) {
    try { fn() } catch { /* isolate listener */ }
  }
}

export function registerYouTubeAnchor(surface, element) {
  const key = anchorKey(surface)
  if (!key) return () => {}
  if (element) {
    anchorNodes.set(key, element)
    notifyAnchors()
  }
  return () => {
    if (anchorNodes.get(key) === element) {
      anchorNodes.delete(key)
      notifyAnchors()
    }
  }
}

export function getYouTubeAnchor(surface) {
  const key = anchorKey(surface)
  return key ? (anchorNodes.get(key) || null) : null
}

export function subscribeYouTubeAnchors(listener) {
  anchorListeners.add(listener)
  return () => anchorListeners.delete(listener)
}
