/**
 * Pure, zero-PII DOM surface, grid, feature-target, and search-bar intelligence
 * for JDLX Buddy.
 *
 * Strictly privacy-safe:
 * - Never reads or stores search query text, chat content, contact names,
 *   track titles, URLs, credentials, or user identifiers.
 * - Search reactions inspect ONLY element semantics (tag/type/role/label),
 *   bounding rects, and numeric `value.length`.
 * - Works uniformly across Vibe grids/list, Chat List, Chat Room, About,
 *   Support, and Login while keeping legal/quiet screens calm.
 */

export const BUDDY_HINT_TARGETS = Object.freeze({
  first_launch: Object.freeze([
    { selector: '[aria-label="Open profile and settings"]', kind: 'control', feature: 'profile_settings' },
  ]),
  empty_chat_list: Object.freeze([
    { selector: 'button[aria-label="Add friend and search users"]', kind: 'control', feature: 'add_friend' },
    { selector: 'button[aria-label="Start new chat or add friend"]', kind: 'control', feature: 'add_friend' },
  ]),
  chat_created_first: Object.freeze([
    { selector: 'textarea, [contenteditable="true"]', kind: 'control', feature: 'composer', useParent: true },
  ]),
  status_feature_intro: Object.freeze([
    { selector: '[aria-label="Status updates"]', kind: 'grid_card', feature: 'status_updates' },
    { selector: '#status-stories-list', kind: 'grid_card', feature: 'status_updates' },
  ]),
  document_feature_tip: Object.freeze([
    { selector: '#chat-attachment-tray button[title*="Document"]', kind: 'grid_card', feature: 'attachment_document' },
    { selector: '#chat-attachment-tray', kind: 'grid_card', feature: 'attachment_tray' },
  ]),
  alert_nudge_context: Object.freeze([
    { selector: '[data-buddy-feature="alert_nudge"]', kind: 'control', feature: 'alert_nudge' },
  ]),
  vibe_first_use: Object.freeze([
    { selector: '.jdlx-vibe-page .vd-track[data-current="true"]', kind: 'grid_card', feature: 'vibe_track' },
    { selector: '.jdlx-vibe-page .vd-track', kind: 'grid_card', feature: 'vibe_track' },
    { selector: '.jdlx-vibe-page .vd-spot', kind: 'grid_card', feature: 'vibe_spotlight' },
  ]),
  vibe_default_home_tip: Object.freeze([
    { selector: '.jdlx-vibe-page button[aria-label="Stream settings and more"]', kind: 'control', feature: 'vibe_settings' },
  ]),
  vibe_buffering_hint: Object.freeze([
    { selector: '.jdlx-vibe-page button[aria-label="Stream settings and more"]', kind: 'control', feature: 'vibe_settings' },
    { selector: '.jdlx-vibe-page .vd-track[data-current="true"]', kind: 'grid_card', feature: 'vibe_track' },
  ]),
  login_welcome: Object.freeze([
    { selector: 'main section, section', kind: 'grid_card', feature: 'login_card' },
  ]),
  support_tip: Object.freeze([
    { selector: 'main form, main .rounded-2xl', kind: 'grid_card', feature: 'support_card' },
  ]),
  about_welcome: Object.freeze([
    { selector: 'main section, main .rounded-2xl', kind: 'grid_card', feature: 'about_card' },
  ]),
  repeated_error: Object.freeze([
    { selector: '.jdlx-vibe-page .vd-notice button.vd-primary', kind: 'control', feature: 'retry' },
    { selector: 'button[aria-label*="Retry" i]', kind: 'control', feature: 'retry' },
  ]),
})

const VIBE_SURFACE_SPECS = Object.freeze([
  { selector: '.jdlx-vibe-page .vd-track[data-current="true"]', kind: 'grid_card', feature: 'vibe_track', priority: 4, avoidTopRightPx: 42 },
  { selector: '.jdlx-vibe-page .vd-track', kind: 'grid_card', feature: 'vibe_track', priority: 3, avoidTopRightPx: 42 },
  { selector: '.jdlx-vibe-page .vd-spot', kind: 'grid_card', feature: 'vibe_spotlight', priority: 3, avoidTopRightPx: 24 },
  { selector: '.jdlx-vibe-page .vd-library-nav', kind: 'grid_card', feature: 'vibe_library', priority: 2, avoidTopRightPx: 14 },
  { selector: '.jdlx-vibe-page .vd-library-banner', kind: 'grid_card', feature: 'vibe_library', priority: 2, avoidTopRightPx: 14 },
  { selector: '.jdlx-vibe-page .vd-room-banner', kind: 'grid_card', feature: 'vibe_listen', priority: 2, avoidTopRightPx: 96 },
])

const PAGE_SURFACE_SPECS = Object.freeze([
  { selector: 'main .rounded-2xl', kind: 'grid_card', feature: 'info_card', priority: 2, avoidTopRightPx: 16 },
  { selector: 'main section', kind: 'grid_card', feature: 'info_card', priority: 1, avoidTopRightPx: 16 },
])

const CHAT_LIST_SURFACE_SPECS = Object.freeze([
  { selector: '[aria-label="Status updates"]', kind: 'grid_card', feature: 'status_updates', priority: 2, avoidTopRightPx: 42 },
  { selector: '.jdlx-chat-threads [role="button"], .jdlx-chat-threads > div > button', kind: 'grid_card', feature: 'chat_row', priority: 1, avoidTopRightPx: 24 },
])

const SEARCH_HINT_RE = /\b(search|find|lookup)\b/i
const SEARCH_INPUT_EXCLUDED_TYPES = new Set(['password', 'email', 'tel', 'number', 'checkbox', 'radio', 'file', 'hidden', 'date', 'time', 'range', 'color'])

function clampNum(v, min, max) {
  return Math.min(max, Math.max(min, v))
}

function isRectFinite(rect) {
  return Boolean(
    rect &&
    Number.isFinite(rect.left) &&
    Number.isFinite(rect.right) &&
    Number.isFinite(rect.top) &&
    Number.isFinite(rect.bottom) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height)
  )
}

/**
 * Checks whether an element is a search bar anywhere in the app without
 * reading its typed text value.
 */
export function isSearchInputElement(el) {
  if (!el || typeof el !== 'object') return false
  const tag = String(el.tagName || '').toUpperCase()
  if (tag !== 'INPUT' && tag !== 'TEXTAREA') return false
  if (el.disabled || el.readOnly) return false

  const type = String(el.getAttribute?.('type') ?? el.type ?? 'text').toLowerCase()
  if (SEARCH_INPUT_EXCLUDED_TYPES.has(type)) return false
  if (type === 'search') return true

  const role = String(el.getAttribute?.('role') || '').toLowerCase()
  if (role === 'searchbox') return true

  const ariaLabel = String(el.getAttribute?.('aria-label') || '')
  const placeholder = String(el.getAttribute?.('placeholder') || '')
  if (SEARCH_HINT_RE.test(ariaLabel) || SEARCH_HINT_RE.test(placeholder)) return true

  if (el.closest?.('.vd-search, [role="search"], [data-buddy-search="true"]')) return true
  return false
}

/**
 * Maps a search input to a static non-PII category enum so Buddy picks
 * fitting reaction copy without ever reading the user's query text.
 */
export function classifySearchCategory(el) {
  if (!el || typeof el !== 'object') return 'generic'
  const label = `${el.getAttribute?.('aria-label') || ''} ${el.getAttribute?.('placeholder') || ''}`.toLowerCase()
  if (el.closest?.('.jdlx-vibe-page, .vd-search, .vd-search-wrap') || /\b(music|song|songs|track|tracks|artist|artists|moods|vibe)\b/.test(label)) {
    return 'music'
  }
  if (/\b(message|messages)\b/.test(label)) return 'messages'
  if (/\b(people|user|users|username|friend|friends|blocked)\b/.test(label)) {
    if (/\b(chat|chats)\b/.test(label)) return 'chats'
    return 'people'
  }
  if (/\b(chat|chats|group|groups|forward|share)\b/.test(label)) return 'chats'
  if (/\b(memor|note|notes)\b/.test(label)) return 'memories'
  if (/\b(setting|settings|option|options)\b/.test(label)) return 'settings'
  return 'generic'
}

/**
 * Finds the visual search bar shell around an input so Buddy perches on the
 * pill edge cleanly instead of colliding with placeholder icons or text.
 */
export function getSearchContainerElement(inputEl) {
  if (!inputEl) return null
  const knownShell = inputEl.closest?.('.vd-search, .vs-field, [role="search"]')
  if (knownShell) return knownShell
  const parent = inputEl.parentElement
  if (parent) {
    const pRect = parent.getBoundingClientRect?.()
    const iRect = inputEl.getBoundingClientRect?.()
    if (isRectFinite(pRect) && isRectFinite(iRect) && pRect.height <= Math.max(64, iRect.height + 24) && pRect.width >= iRect.width) {
      return parent
    }
  }
  return inputEl
}

/**
 * Finds the nearest vertically scrollable container for scroll-synced perching
 * and spotlight highlights. Returns `null` when scrolling with the window.
 */
export function resolveScrollContainer(el) {
  if (!el || typeof el.closest !== 'function') return null
  const known = el.closest('.jdlx-vibe-scroll, .jdlx-chat-threads, [data-buddy-scroll="true"]')
  if (known) return known
  let node = el.parentElement
  while (node && node.tagName !== 'BODY' && node.tagName !== 'HTML') {
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const style = window.getComputedStyle(node)
      const overflowY = style?.overflowY || ''
      if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight + 4) {
        return node
      }
    }
    node = node.parentElement
  }
  return null
}

/**
 * Returns true if an element is actually rendered, non-inert, non-hidden, and
 * has positive dimensions inside the visible viewport/scroll area.
 */
export function isElementVisibleForBuddy(el, { minWidth = 24, minHeight = 20 } = {}) {
  if (!el || typeof el.getBoundingClientRect !== 'function') return false
  if (el.hidden || el.inert) return false
  if (el.closest?.('[inert], [aria-hidden="true"], [data-state="closing"], [hidden]')) return false
  const rect = el.getBoundingClientRect()
  if (!isRectFinite(rect) || rect.width < minWidth || rect.height < minHeight) return false
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false
    }
  }
  return true
}

/**
 * Computes the safe clip bounds for a target element, respecting both the
 * viewport play floor and any enclosing scroll container.
 */
export function getElementClipBounds(el, viewport, roomBottom) {
  const left = viewport.left ?? 0
  const top = viewport.top ?? 0
  const right = left + viewport.w
  const bottom = Math.min(top + viewport.h, roomBottom ?? Infinity)
  const scroller = resolveScrollContainer(el)
  if (!scroller || typeof scroller.getBoundingClientRect !== 'function') {
    return { left, top, right, bottom, scroller: null }
  }
  const sr = scroller.getBoundingClientRect()
  if (!isRectFinite(sr)) return { left, top, right, bottom, scroller: null }
  return {
    left: Math.max(left, sr.left),
    top: Math.max(top, sr.top),
    right: Math.min(right, sr.right),
    bottom: Math.min(bottom, sr.bottom),
    scroller,
  }
}

/**
 * Computes a clean, collision-safe seat for Buddy on a grid card, search bar,
 * or UI control/option.
 *
 * - `kind === 'grid_card'`: seats Buddy on top of the card's upper rim,
 *   shifted away from top-right action buttons (e.g. Vibe `+` queue button).
 * - `kind === 'search'`: seats Buddy on top of the search bar (or beside it
 *   when near the top edge), clear of trailing clear/history buttons.
 * - `kind === 'control'`: seats Buddy right in front of / beside the option
 *   it is explaining so the button itself stays visible and clickable!
 */
export function computeSurfacePerchSeat(rect, {
  kind = 'grid_card',
  feature = 'generic',
  viewport = { left: 0, top: 0, w: 390, h: 844 },
  bounds = null,
  spriteSize = 46,
  avoidTopRightPx = 28,
  preferSide = 'auto',
} = {}) {
  if (!isRectFinite(rect)) return null
  const clipLeft = bounds?.left ?? viewport.left ?? 0
  const clipTop = bounds?.top ?? viewport.top ?? 0
  const clipRight = bounds?.right ?? (viewport.left ?? 0) + viewport.w
  const clipBottom = bounds?.bottom ?? (viewport.top ?? 0) + viewport.h

  const minX = Math.round(clipLeft + 6)
  const maxX = Math.round(Math.max(minX, clipRight - spriteSize - 6))
  const minY = Math.round(clipTop + 4)
  const maxY = Math.round(Math.max(minY, clipBottom - spriteSize - 6))

  const centerTargetX = rect.left + rect.width / 2

  if (kind === 'search') {
    const canSitAbove = rect.top - clipTop >= spriteSize + 4
    const avoidRight = feature === 'vibe_search' ? 84 : 44
    const safeLeft = Math.max(minX, rect.left + 12)
    const safeRight = Math.min(maxX, rect.right - spriteSize - avoidRight)
    if (canSitAbove && safeRight >= safeLeft - 8) {
      const x = Math.round(clampNum(rect.left + Math.min(34, Math.max(8, rect.width * 0.14)), safeLeft, Math.max(safeLeft, safeRight)))
      const y = Math.round(clampNum(rect.top - spriteSize + 6, minY, maxY))
      return { x, y, facing: 'right', anchorMode: 'top', kind, feature }
    }
    const spaceRight = clipRight - rect.right
    const spaceLeft = rect.left - clipLeft
    const goRight = preferSide === 'right' || (preferSide === 'auto' && spaceRight >= spriteSize + 10)
    if (goRight && spaceRight >= spriteSize + 4) {
      const x = Math.round(clampNum(rect.right + 6, minX, maxX))
      const y = Math.round(clampNum(rect.top + (rect.height - spriteSize) / 2, minY, maxY))
      return { x, y, facing: 'left', anchorMode: 'beside_right', kind, feature }
    }
    if (spaceLeft >= spriteSize + 4) {
      const x = Math.round(clampNum(rect.left - spriteSize - 6, minX, maxX))
      const y = Math.round(clampNum(rect.top + (rect.height - spriteSize) / 2, minY, maxY))
      return { x, y, facing: 'right', anchorMode: 'beside_left', kind, feature }
    }
    // Tight header search bar: tuck right underneath left corner, leaving input clear.
    const x = Math.round(clampNum(rect.left + 16, minX, maxX))
    const y = Math.round(clampNum(rect.bottom + 4, minY, maxY))
    return { x, y, facing: 'right', anchorMode: 'below', kind, feature }
  }

  if (kind === 'control') {
    const spaceLeft = rect.left - clipLeft
    const spaceRight = clipRight - rect.right
    const canSitAbove = rect.top - clipTop >= spriteSize + 4
    const canSitBelow = clipBottom - rect.bottom >= spriteSize + 6
    const centerY = rect.top + (rect.height - spriteSize) / 2

    if ((preferSide === 'left' || (preferSide === 'auto' && spaceLeft >= spaceRight)) && spaceLeft >= spriteSize + 12) {
      const x = Math.round(clampNum(rect.left - spriteSize - 8, minX, maxX))
      const y = Math.round(clampNum(centerY, minY, maxY))
      return { x, y, facing: 'right', anchorMode: 'beside_left', kind, feature }
    }
    if (spaceRight >= spriteSize + 12) {
      const x = Math.round(clampNum(rect.right + 8, minX, maxX))
      const y = Math.round(clampNum(centerY, minY, maxY))
      return { x, y, facing: 'left', anchorMode: 'beside_right', kind, feature }
    }
    if (canSitAbove) {
      const x = Math.round(clampNum(centerTargetX - spriteSize / 2, minX, maxX))
      const y = Math.round(clampNum(rect.top - spriteSize + 2, minY, maxY))
      return { x, y, facing: centerTargetX < (clipLeft + clipRight) / 2 ? 'right' : 'left', anchorMode: 'top', kind, feature }
    }
    if (canSitBelow) {
      const x = Math.round(clampNum(centerTargetX - spriteSize / 2, minX, maxX))
      const y = Math.round(clampNum(rect.bottom + 6, minY, maxY))
      return { x, y, facing: centerTargetX < (clipLeft + clipRight) / 2 ? 'right' : 'left', anchorMode: 'below', kind, feature }
    }
  }

  // Default: grid_card — sit neatly on top rim, avoiding top-right action button
  const padLeft = Math.min(14, Math.max(4, rect.width * 0.08))
  const safeMaxCardX = Math.max(rect.left + padLeft, rect.right - spriteSize - Math.max(8, avoidTopRightPx))
  const canSitTop = rect.top - clipTop >= spriteSize - 6 && rect.top <= clipBottom - 16
  if (!canSitTop) {
    // Graceful fallback when a guided grid/card sits flush against the top edge
    const spaceRight = clipRight - rect.right
    const spaceLeft = rect.left - clipLeft
    if (spaceLeft >= spriteSize + 10) {
      return {
        x: Math.round(clampNum(rect.left - spriteSize - 6, minX, maxX)),
        y: Math.round(clampNum(rect.top + 8, minY, maxY)),
        facing: 'right',
        anchorMode: 'beside_left',
        kind,
        feature,
      }
    }
    if (spaceRight >= spriteSize + 10) {
      return {
        x: Math.round(clampNum(rect.right + 6, minX, maxX)),
        y: Math.round(clampNum(rect.top + 8, minY, maxY)),
        facing: 'left',
        anchorMode: 'beside_right',
        kind,
        feature,
      }
    }
    const fallbackX = Math.round(clampNum(rect.left + padLeft, minX, Math.min(maxX, Math.round(safeMaxCardX))))
    const fallbackY = Math.round(clampNum(Math.max(rect.top + 6, minY), minY, maxY))
    return { x: fallbackX, y: fallbackY, facing: fallbackX + spriteSize / 2 <= (clipLeft + clipRight) / 2 ? 'right' : 'left', anchorMode: 'corner', kind, feature }
  }
  const rawX = feature === 'vibe_track' || feature === 'vibe_spotlight'
    ? rect.left + padLeft
    : rect.left + Math.min(Math.max(padLeft, rect.width * 0.16), safeMaxCardX - rect.left)
  const x = Math.round(clampNum(rawX, minX, Math.min(maxX, Math.round(safeMaxCardX))))
  const y = Math.round(clampNum(rect.top - spriteSize + 6, minY, maxY))
  const facing = x + spriteSize / 2 <= (clipLeft + clipRight) / 2 ? 'right' : 'left'
  return { x, y, facing, anchorMode: 'top', kind, feature }
}

/**
 * Resolves a smooth horizontal scan position along the search bar rim driven
 * purely by numeric `typingLength` (zero text content accessed!).
 */
export function computeSearchScanX(rect, typingLength = 0, {
  feature = 'generic',
  viewport = { left: 0, w: 390 },
  bounds = null,
  spriteSize = 46,
} = {}) {
  if (!isRectFinite(rect)) return null
  const clipLeft = bounds?.left ?? viewport.left ?? 0
  const clipRight = bounds?.right ?? (viewport.left ?? 0) + viewport.w
  const avoidRight = feature === 'vibe_search' ? 88 : 46
  const safeLeft = Math.max(clipLeft + 8, rect.left + 10)
  const safeRight = Math.min(clipRight - spriteSize - 8, rect.right - spriteSize - avoidRight)
  if (safeRight <= safeLeft + 10) return Math.round(clampNum(safeLeft, clipLeft + 6, clipRight - spriteSize - 6))
  const cycle = Math.max(0, Number(typingLength) || 0) % 24
  // Smooth ping-pong sweep back and forth across the search bar as user types!
  const ratio = cycle <= 12 ? cycle / 12 : (24 - cycle) / 12
  return Math.round(safeLeft + (safeRight - safeLeft) * ratio)
}

/**
 * Collects currently visible, safe, perchable grid/card surfaces on screen.
 * Keeps `quiet` legal/deletion pages serene by returning an empty list.
 */
export function collectBuddySurfaces(doc, {
  pageMode = 'chat',
  isVibeRoute = false,
  viewport = { left: 0, top: 0, w: 390, h: 844 },
  roomBottom = Infinity,
  spriteSize = 46,
  maxItems = 24,
} = {}) {
  if (!doc || typeof doc.querySelectorAll !== 'function' || pageMode === 'quiet' || pageMode === 'login') {
    return []
  }
  const specs = isVibeRoute || pageMode === 'vibe'
    ? VIBE_SURFACE_SPECS
    : pageMode === 'about' || pageMode === 'support' || pageMode === 'info'
      ? PAGE_SURFACE_SPECS
      : CHAT_LIST_SURFACE_SPECS

  const seen = new Set()
  const results = []
  const clipFloor = Math.min((viewport.top ?? 0) + viewport.h, roomBottom ?? Infinity)

  for (const spec of specs) {
    let nodes
    try {
      nodes = doc.querySelectorAll(spec.selector)
    } catch {
      continue
    }
    for (let i = 0; i < nodes.length; i += 1) {
      const el = nodes[i]
      if (!el || seen.has(el)) continue
      if (!isElementVisibleForBuddy(el, { minWidth: spriteSize + 24, minHeight: 36 })) continue
      const rect = el.getBoundingClientRect()
      const bounds = getElementClipBounds(el, viewport, clipFloor)
      // Top rim must be clearly inside the visible unclipped area!
      if (rect.top < bounds.top + spriteSize * 0.72 || rect.top > bounds.bottom - 20) continue
      if (rect.left >= bounds.right - spriteSize * 0.5 || rect.right <= bounds.left + spriteSize * 0.5) continue
      if (spec.feature === 'chat_row' && rect.top < bounds.top + spriteSize + 6) continue

      const seat = computeSurfacePerchSeat(rect, {
        kind: spec.kind,
        feature: spec.feature,
        viewport,
        bounds,
        spriteSize,
        avoidTopRightPx: spec.avoidTopRightPx,
      })
      if (!seat) continue
      seen.add(el)
      results.push({
        el,
        rect,
        bounds,
        scroller: bounds.scroller,
        kind: spec.kind,
        feature: spec.feature,
        priority: spec.priority,
        avoidTopRightPx: spec.avoidTopRightPx,
        isCurrent: el.dataset?.current === 'true' || el.getAttribute?.('data-current') === 'true',
        seat,
      })
      if (results.length >= maxItems) return results
    }
  }
  return results
}

/**
 * Picks a visible surface for Buddy to hop onto autonomously. In Vibe, prefers
 * the currently playing track card when visible; otherwise varies cleanly
 * across visible cards without immediately repeating the current perch.
 */
export function pickAutonomousSurface(surfaces, {
  currentEl = null,
  preferCurrentTrack = false,
  rand = Math.random,
} = {}) {
  if (!Array.isArray(surfaces) || surfaces.length === 0) return null
  if (preferCurrentTrack) {
    const active = surfaces.find((s) => s.isCurrent && s.el !== currentEl)
    if (active) return active
  }
  const pool = surfaces.length > 1 ? surfaces.filter((s) => s.el !== currentEl) : surfaces
  const high = pool.filter((s) => s.priority >= 3)
  const chosenPool = high.length > 0 && rand() < 0.72 ? high : pool
  return chosenPool[Math.floor(rand() * chosenPool.length) % chosenPool.length] || null
}

/**
 * Finds the best grid/card surface directly underneath a gentle manual drop so
 * Buddy snaps cleanly onto its top rim and rides along while scrolling.
 */
export function findDropSurfacePerch({
  surfaces = [],
  dropX = 0,
  dropY = 0,
  spriteSize = 46,
} = {}) {
  if (!Array.isArray(surfaces) || surfaces.length === 0) return null
  const centerX = dropX + spriteSize / 2
  const footY = dropY + spriteSize
  let best = null
  let bestScore = Infinity

  for (let i = 0; i < surfaces.length; i += 1) {
    const s = surfaces[i]
    const r = s?.rect
    if (!r || !s.seat) continue
    const insideX = centerX >= r.left - 16 && centerX <= r.right + 16
    const nearTop = footY >= r.top - 52 && dropY <= r.top + Math.min(84, r.height * 0.65)
    if (!insideX || !nearTop) continue

    const dist = Math.abs(footY - r.top) + Math.abs(centerX - clampNum(centerX, r.left, r.right)) * 0.5
    if (dist < bestScore) {
      bestScore = dist
      const safeMaxX = Math.max(r.left + 6, r.right - spriteSize - Math.max(8, s.avoidTopRightPx || 16))
      const perchX = Math.round(clampNum(dropX, r.left + 6, safeMaxX))
      const clampedX = Math.round(clampNum(perchX, s.bounds.left + 6, Math.max(s.bounds.left + 6, s.bounds.right - spriteSize - 6)))
      best = {
        ...s,
        seat: {
          ...s.seat,
          x: clampedX,
          y: Math.round(clampNum(r.top - spriteSize + 6, s.bounds.top + 4, Math.max(s.bounds.top + 4, s.bounds.bottom - spriteSize - 6))),
        },
        offsetX: clampedX - r.left,
      }
    }
  }
  return best
}

/**
 * Resolves the best visible on-screen target element (grid card or option) for
 * a given contextual hint ID so Buddy physically visits and points to it.
 */
export function findHintTarget(doc, hintId, {
  viewport = { left: 0, top: 0, w: 390, h: 844 },
  roomBottom = Infinity,
  spriteSize = 46,
} = {}) {
  if (!doc || !hintId || typeof doc.querySelectorAll !== 'function') return null
  const specs = BUDDY_HINT_TARGETS[hintId]
  if (!Array.isArray(specs)) return null
  const clipFloor = Math.min((viewport.top ?? 0) + viewport.h, roomBottom ?? Infinity)

  for (const spec of specs) {
    let nodes
    try {
      nodes = doc.querySelectorAll(spec.selector)
    } catch {
      continue
    }
    for (let i = 0; i < nodes.length; i += 1) {
      let el = nodes[i]
      if (!el) continue
      if (spec.useParent && el.parentElement) el = el.parentElement
      if (!isElementVisibleForBuddy(el, { minWidth: 24, minHeight: 20 })) continue
      const rect = el.getBoundingClientRect()
      const bounds = getElementClipBounds(el, viewport, clipFloor)
      if (rect.bottom <= bounds.top + 8 || rect.top >= bounds.bottom - 8) continue
      if (rect.right <= bounds.left + 8 || rect.left >= bounds.right - 8) continue

      const seat = computeSurfacePerchSeat(rect, {
        kind: spec.kind,
        feature: spec.feature,
        viewport,
        bounds,
        spriteSize,
        avoidTopRightPx: spec.feature === 'vibe_track' ? 42 : 16,
      })
      if (!seat) continue
      return {
        el,
        rect,
        bounds,
        scroller: bounds.scroller,
        kind: spec.kind,
        feature: spec.feature,
        seat,
        offsetX: seat.x - rect.left,
      }
    }
  }
  return null
}

/**
 * Computes clamped floating spotlight coordinates inside `.jb-overlay` so the
 * highlighted option or grid pulses cleanly without modifying the target DOM.
 */
export function computeTargetHighlightBox(rect, viewport, roomBottom) {
  if (!isRectFinite(rect)) return null
  const minX = (viewport.left ?? 0) + 2
  const minY = (viewport.top ?? 0) + 2
  const maxX = (viewport.left ?? 0) + viewport.w - 2
  const maxY = Math.min((viewport.top ?? 0) + viewport.h, roomBottom ?? Infinity) - 2
  const pad = 4
  const left = clampNum(rect.left - pad, minX, maxX)
  const top = clampNum(rect.top - pad, minY, maxY)
  const right = clampNum(rect.right + pad, left + 8, maxX)
  const bottom = clampNum(rect.bottom + pad, top + 8, maxY)
  return {
    left: Math.round(left),
    top: Math.round(top),
    width: Math.round(right - left),
    height: Math.round(bottom - top),
  }
}

/**
 * Positions the contextual hint tooltip away from BOTH Buddy and any
 * highlighted on-screen target so the user can clearly see and tap the option.
 */
export function computeTargetAwareTooltip({
  targetRect = null,
  bodyX = 40,
  bodyY = 40,
  spriteSize = 46,
  popup = { left: 0, top: 0, right: 390, bottom: 844 },
  tooltipWidth = 238,
  estimatedHeight = 132,
  marginPx = 12,
} = {}) {
  const popupW = Math.max(0, popup.right - popup.left)
  const safeWidth = Math.max(0, Math.min(tooltipWidth, popupW - marginPx * 2))
  const anchorCenterX = targetRect
    ? (targetRect.left + targetRect.right) / 2
    : bodyX + spriteSize / 2
  const idealLeft = anchorCenterX - safeWidth / 2
  const left = Math.round(clampNum(idealLeft, popup.left + marginPx, Math.max(popup.left + marginPx, popup.right - safeWidth - marginPx)))

  const refTop = targetRect ? Math.min(targetRect.top, bodyY) : bodyY
  const refBottom = targetRect ? Math.max(targetRect.bottom, bodyY + spriteSize) : bodyY + spriteSize
  const spaceBelow = popup.bottom - refBottom - 12
  const spaceAbove = refTop - popup.top - 12

  let top
  if (spaceBelow >= estimatedHeight || spaceBelow >= spaceAbove) {
    top = refBottom + 10
  } else {
    top = refTop - estimatedHeight - 10
  }
  top = Math.round(clampNum(top, popup.top + 8, Math.max(popup.top + 8, popup.bottom - estimatedHeight - 8)))
  return { left, top, width: safeWidth }
}

/**
 * Computes how many pixels from the bottom edge of Buddy's actor box must be
 * clipped so Buddy appears genuinely hidden BEHIND the profile avatar's top
 * border while emerging. Returns 0 once Buddy clears the border completely.
 */
export function computeAvatarClipBottom(bodyY, spriteSize, avatarTop, featherPx = 2) {
  if (!Number.isFinite(bodyY) || !Number.isFinite(spriteSize) || !Number.isFinite(avatarTop)) return 0
  return Math.max(0, Math.round(bodyY + spriteSize - (avatarTop + featherPx)))
}

/**
 * Finds a guaranteed zero-overlap landing spot inside/atop the Profile &
 * Settings modal after Buddy pops out from behind the profile photo:
 * - On wide cards with verified open space beside the name/buttons, lands
 *   cozily inside the right edge of the Profile Hero Card facing the photo.
 * - Otherwise lands on the golden top rim of the Profile modal (or safe header
 *   edge), keeping every input, tab, button, and close icon 100% clickable.
 */
export function computeProfilePerchSpot({
  avatarRect = null,
  cardRect = null,
  contentRight = null,
  dialogRect = null,
  viewport = { left: 0, top: 0, w: 390, h: 844 },
  spriteSize = 56,
} = {}) {
  const minX = Math.round((viewport.left ?? 0) + 8)
  const maxX = Math.round(Math.max(minX, (viewport.left ?? 0) + viewport.w - spriteSize - 8))
  const minY = Math.round((viewport.top ?? 0) + 6)
  const maxY = Math.round(Math.max(minY, (viewport.top ?? 0) + viewport.h - spriteSize - 12))

  // 1. Open right pocket inside the Profile Hero Card (desktop screenshots!)
  if (
    isRectFinite(cardRect) &&
    isRectFinite(avatarRect) &&
    cardRect.width >= 440 &&
    Number.isFinite(contentRight) &&
    contentRight + spriteSize + 20 <= cardRect.right
  ) {
    const x = Math.round(clampNum(cardRect.right - spriteSize - 18, minX, maxX))
    const y = Math.round(clampNum(cardRect.top + (cardRect.height - spriteSize) / 2, minY, maxY))
    return { x, y, facing: 'left', anchorMode: 'profile_card_right' }
  }

  // 2. Top outer rim of the Profile modal (clean golden border perch, zero UI overlap)
  if (isRectFinite(dialogRect) && dialogRect.top - (viewport.top ?? 0) >= spriteSize - 2) {
    const x = Math.round(clampNum(dialogRect.right - spriteSize - 58, minX, maxX))
    const y = Math.round(clampNum(dialogRect.top - spriteSize + 6, minY, maxY))
    return { x, y, facing: 'left', anchorMode: 'profile_modal_rim' }
  }

  // 3. Fallback: top-right inside modal header clear of the close (×) button
  if (isRectFinite(dialogRect)) {
    const x = Math.round(clampNum(dialogRect.right - spriteSize - 54, minX, maxX))
    const y = Math.round(clampNum(dialogRect.top + 8, minY, maxY))
    return { x, y, facing: 'left', anchorMode: 'profile_header_right' }
  }

  return { x: maxX, y: minY, facing: 'left', anchorMode: 'viewport_corner' }
}

/**
 * Estimates the rightmost occupied visual edge inside the Profile Hero Card's
 * metadata column without reading any private text or user identifiers.
 */
export function measureProfileMetaRight(metaEl) {
  if (!metaEl || typeof metaEl.getBoundingClientRect !== 'function') return null
  const metaRect = metaEl.getBoundingClientRect()
  if (!isRectFinite(metaRect)) return null
  const items = metaEl.querySelectorAll?.('button, h4, span, p') || []
  let maxRight = metaRect.left
  for (let i = 0; i < items.length; i += 1) {
    const el = items[i]
    if (!el || typeof el.getBoundingClientRect !== 'function') continue
    const r = el.getBoundingClientRect()
    if (!isRectFinite(r) || r.width <= 0 || r.height <= 0) continue
    // Ignore stretch-filled block containers (`<p>` / truncated `<h4>`) whose box
    // equals the entire flex-1 column width instead of its actual tight content.
    const tag = String(el.tagName || '').toUpperCase()
    if ((tag === 'P' || tag === 'H4') && r.width >= metaRect.width - 4) {
      // Measure text node width via Range when supported (zero string reading!).
      if (typeof document !== 'undefined' && typeof document.createRange === 'function' && el.firstChild) {
        try {
          const range = document.createRange()
          range.selectNodeContents(el)
          const rr = range.getBoundingClientRect()
          if (isRectFinite(rr) && rr.right > maxRight) maxRight = rr.right
          continue
        } catch { /* fall through */ }
      }
      continue
    }
    if (r.right > maxRight) maxRight = r.right
  }
  return Math.round(maxRight)
}

const PROFILE_FIELD_SET = new Set(['display_name', 'username', 'bio'])

const PROFILE_SURFACE_PRIORITY = Object.freeze({
  display_name: { priority: 6, avoidTopRightPx: 14, scrollable: true },
  username: { priority: 6, avoidTopRightPx: 14, scrollable: true },
  bio: { priority: 6, avoidTopRightPx: 14, scrollable: true },
  buddy_settings: { priority: 5, avoidTopRightPx: 18, scrollable: true },
  profile_card: { priority: 4, avoidTopRightPx: 18, scrollable: true },
  profile_tabs: { priority: 4, avoidTopRightPx: 14, scrollable: false },
  profile_footer: { priority: 4, avoidTopRightPx: 92, scrollable: false },
  modal_group: { priority: 3, avoidTopRightPx: 18, scrollable: true },
  profile_details: { priority: 2, avoidTopRightPx: 18, scrollable: true },
  profile_modal_rim: { priority: 2, avoidTopRightPx: 54, scrollable: false },
})

/**
 * Maps any Profile & Settings surface key to its cute human-like reaction pool.
 */
export function getProfileSurfaceLinePool(feature, { typing = false } = {}) {
  if (typing) {
    if (feature === 'display_name') return 'profile_typing_name'
    if (feature === 'username') return 'profile_typing_username'
    if (feature === 'bio') return 'profile_typing_bio'
  }
  if (feature === 'display_name') return 'profile_display_name'
  if (feature === 'username') return 'profile_username'
  if (feature === 'bio') return 'profile_bio'
  if (feature === 'profile_card' || feature === 'profile_card_right') return 'profile_card_sit'
  if (feature === 'profile_tabs') return 'profile_tabs_sit'
  if (feature === 'buddy_settings') return 'profile_buddy_card'
  if (feature === 'settings_card') return 'profile_settings_card'
  if (feature === 'security_card') return 'profile_security_card'
  if (feature === 'profile_details') return 'profile_details_sit'
  if (feature === 'profile_footer') return 'profile_footer_sit'
  return 'profile_rim_sit'
}

/**
 * Returns the static Profile input category (`'display_name' | 'username' | 'bio'`)
 * or `null` without EVER reading the input's typed text value.
 */
export function resolveProfileFieldFocus(el) {
  if (!el || typeof el.getAttribute !== 'function') return null
  if (el.disabled || el.readOnly) return null
  const field = String(el.getAttribute('data-buddy-field') || '')
  return PROFILE_FIELD_SET.has(field) ? field : null
}

/**
 * Computes a clamped perch position along the top rim of any Profile & Settings
 * bar, input field, tab switcher, card, footer, or golden modal top border.
 */
export function computeProfileSurfaceSeat(rect, {
  feature = 'profile_modal_rim',
  preferX = null,
  avoidTopRightPx = 16,
  viewport = { left: 0, top: 0, w: 390, h: 844 },
  spriteSize = 56,
} = {}) {
  if (!isRectFinite(rect)) return null
  const minX = Math.round((viewport.left ?? 0) + 8)
  const maxX = Math.round(Math.max(minX, (viewport.left ?? 0) + viewport.w - spriteSize - 8))
  const minY = Math.round((viewport.top ?? 0) + 6)
  const maxY = Math.round(Math.max(minY, (viewport.top ?? 0) + viewport.h - spriteSize - 10))

  const barMinX = Math.round(rect.left + 8)
  const barMaxX = Math.round(Math.max(barMinX, rect.right - spriteSize - Math.max(8, avoidTopRightPx)))
  const rawX = Number.isFinite(preferX)
    ? preferX
    : PROFILE_FIELD_SET.has(feature)
      ? rect.right - spriteSize - Math.max(14, avoidTopRightPx)
      : rect.left + Math.max(12, Math.round((rect.width - spriteSize) * 0.5))
  const x = Math.round(clampNum(clampNum(rawX, barMinX, barMaxX), minX, maxX))
  const y = Math.round(clampNum(rect.top - spriteSize + 6, minY, maxY))
  const centerX = rect.left + rect.width / 2
  const facing = x + spriteSize / 2 > centerX + 12 ? 'left' : 'right'
  return { x, y, facing, offsetX: x - rect.left }
}

/**
 * Resolves the exact visible Profile & Settings bar/card directly under a
 * manual drop (e.g. Display Name, Username, Bio, Profile Hero Card, Tabs,
 * Buddy Settings, Security card, Footer, or modal top rim).
 * Picks the most specific (highest-priority / tightest) matching bar so
 * dropping on Display Name never gets hijacked by its outer container card!
 */
export function findProfileDropSpot({
  doc,
  dropX = 0,
  dropY = 0,
  viewport = { left: 0, top: 0, w: 390, h: 844 },
  spriteSize = 56,
} = {}) {
  if (!doc || typeof doc.querySelector !== 'function') return null
  const dialog = doc.querySelector('[data-buddy-profile-dialog="true"]')
  if (!dialog) return null
  const dialogRect = dialog.getBoundingClientRect?.()
  if (!isRectFinite(dialogRect)) return null
  const activeTab = String(dialog.getAttribute?.('data-buddy-profile-tab') || 'profile')
  const scroller = dialog.querySelector?.('.overflow-y-auto') || null
  const scrollRect = scroller?.getBoundingClientRect?.() || dialogRect

  const centerX = dropX + spriteSize / 2
  const footY = dropY + spriteSize
  const candidates = []

  const nodes = dialog.querySelectorAll?.('[data-buddy-surface]') || []
  for (let i = 0; i < nodes.length; i += 1) {
    const el = nodes[i]
    if (!el || !isElementVisibleForBuddy(el, { minWidth: spriteSize + 20, minHeight: 28 })) continue
    const rawKey = String(el.getAttribute?.('data-buddy-surface') || '')
    const meta = PROFILE_SURFACE_PRIORITY[rawKey]
    if (!meta) continue
    const rect = el.getBoundingClientRect()
    if (!isRectFinite(rect)) continue
    if (meta.scrollable) {
      if (rect.top < scrollRect.top + 8 || rect.top > scrollRect.bottom - 12) continue
    }
    const insideX = centerX >= rect.left - 18 && centerX <= rect.right + 18
    // Generous vertical grab zone above the bar rim without stealing drops meant for the bar below
    const nearBar = footY >= rect.top - 52 && dropY <= rect.bottom + (PROFILE_FIELD_SET.has(rawKey) ? 4 : 4)
    if (!insideX || !nearBar) continue
    const dist = Math.abs(footY - rect.top) + (dropY <= rect.bottom + 2 ? 0 : 120)
    const feature = rawKey === 'modal_group'
      ? (activeTab === 'security' ? 'security_card' : activeTab === 'settings' ? 'settings_card' : 'profile_details')
      : rawKey
    candidates.push({ el, rect, feature, dist, priority: meta.priority, avoidTopRightPx: meta.avoidTopRightPx, scrollable: meta.scrollable })
  }

  // Also include the golden top rim of the Profile modal itself
  if (dialogRect.top - (viewport.top ?? 0) >= spriteSize - 4) {
    const insideRimX = centerX >= dialogRect.left - 12 && centerX <= dialogRect.right + 12
    const nearRim = footY >= dialogRect.top - 58 && dropY <= dialogRect.top + 28
    if (insideRimX && nearRim) {
      candidates.push({
        el: dialog,
        rect: dialogRect,
        feature: 'profile_modal_rim',
        dist: Math.abs(footY - dialogRect.top),
        priority: PROFILE_SURFACE_PRIORITY.profile_modal_rim.priority,
        avoidTopRightPx: PROFILE_SURFACE_PRIORITY.profile_modal_rim.avoidTopRightPx,
        scrollable: false,
      })
    }
  }

  if (candidates.length === 0) return null
  // Drop any outer container card if a tighter inner child surface (e.g. Display Name
  // inside Your Details) is also under the drop point, then pick the closest rim!
  const filtered = candidates.filter((cand) => !candidates.some((other) => (
    other !== cand &&
    other.priority > cand.priority &&
    other.rect.left >= cand.rect.left - 4 &&
    other.rect.right <= cand.rect.right + 4 &&
    other.rect.top >= cand.rect.top - 4 &&
    other.rect.bottom <= cand.rect.bottom + 4
  )))
  filtered.sort((a, b) => (a.dist - b.dist) || (b.priority - a.priority))
  const winner = filtered[0]
  const seat = computeProfileSurfaceSeat(winner.rect, {
    feature: winner.feature,
    preferX: dropX,
    avoidTopRightPx: winner.avoidTopRightPx,
    viewport,
    spriteSize,
  })
  if (!seat) return null
  return {
    el: winner.el,
    dialogEl: dialog,
    scroller: winner.scrollable ? scroller : null,
    feature: winner.feature,
    avoidTopRightPx: winner.avoidTopRightPx,
    scrollable: winner.scrollable,
    rect: winner.rect,
    ...seat,
  }
}

const VIBE_SHEET_SURFACE_PRIORITY = Object.freeze({
  vibe_player_art: { priority: 4, avoidTopRightPx: 8 },
  vibe_player_controls: { priority: 3, avoidTopRightPx: 8 },
  vibe_player_queue_hdr: { priority: 3, avoidTopRightPx: 14 },
  vibe_player_sheet: { priority: 1, avoidTopRightPx: 54 },
})

/**
 * Computes a comfortable perch on the top rim of VibePlayerSheet that stays
 * completely clear of the left minimize button, centered Now Playing/Queue
 * switcher, right close button, and YouTube iframe slot.
 */
export function computeVibeSheetSeat(sheetRect, {
  feature = 'vibe_player_sheet',
  preferX = null,
  viewport = { left: 0, top: 0, w: 390, h: 844 },
  spriteSize = 56,
} = {}) {
  if (!isRectFinite(sheetRect)) return null
  const vpLeft = viewport.left ?? 0
  const vpTop = viewport.top ?? 0
  const vpW = Math.max(240, viewport.w || 390)
  const vpH = Math.max(320, viewport.h || 844)
  const minX = vpLeft + 6
  const maxX = Math.max(minX, vpLeft + vpW - spriteSize - 6)
  const minY = vpTop + 4
  const maxY = Math.max(minY, vpTop + vpH - spriteSize - 6)

  const meta = VIBE_SHEET_SURFACE_PRIORITY[feature] || VIBE_SHEET_SURFACE_PRIORITY.vibe_player_sheet
  const hasTopRoom = sheetRect.top - vpTop >= spriteSize - 6

  if (feature === 'vibe_player_art') {
    const artMinX = sheetRect.left + 6
    const artMaxX = Math.max(artMinX, sheetRect.right - spriteSize - 6)
    const rawX = Number.isFinite(preferX)
      ? preferX
      : sheetRect.right - spriteSize - 4
    const x = Math.round(clampNum(clampNum(rawX, artMinX, artMaxX), minX, maxX))
    const y = Math.round(clampNum(sheetRect.top - spriteSize + 8, minY, maxY))
    const facing = x + spriteSize / 2 >= sheetRect.left + sheetRect.width / 2 ? 'left' : 'right'
    return { x, y, facing, offsetX: x - sheetRect.left, anchorMode: feature }
  }

  if (feature === 'vibe_player_controls' || feature === 'vibe_player_queue_hdr') {
    const barMinX = sheetRect.left + 8
    const barMaxX = Math.max(barMinX, sheetRect.right - spriteSize - meta.avoidTopRightPx)
    const rawX = Number.isFinite(preferX)
      ? preferX
      : sheetRect.right - spriteSize - meta.avoidTopRightPx
    const x = Math.round(clampNum(clampNum(rawX, barMinX, barMaxX), minX, maxX))
    const y = Math.round(clampNum(sheetRect.top - spriteSize + 6, minY, maxY))
    const facing = x + spriteSize / 2 >= sheetRect.left + sheetRect.width / 2 ? 'left' : 'right'
    return { x, y, facing, offsetX: x - sheetRect.left, anchorMode: feature }
  }

  // Default: perch gracefully on the top-right rim edge of the card (clear of close button & tabs)
  const rimMinX = sheetRect.left + 14
  const rimMaxX = Math.max(rimMinX, sheetRect.right - spriteSize - 14)
  const defaultRimX = sheetRect.right - spriteSize - 18
  const rawX = Number.isFinite(preferX) ? preferX : defaultRimX
  const x = Math.round(clampNum(clampNum(rawX, rimMinX, rimMaxX), minX, maxX))
  const y = hasTopRoom
    ? Math.round(clampNum(sheetRect.top - spriteSize + 8, minY, maxY))
    : Math.round(clampNum(sheetRect.top + 8, minY, maxY))
  const facing = x + spriteSize / 2 >= sheetRect.left + sheetRect.width / 2 ? 'left' : 'right'
  return { x, y, facing, offsetX: x - sheetRect.left, anchorMode: 'vibe_player_sheet' }
}

/**
 * Resolves the exact visible VibePlayerSheet perch under a manual drop
 * (card rim, hero artwork, controls bar, or queue header).
 */
export function findVibeSheetDropSpot({
  doc,
  dropX = 0,
  dropY = 0,
  viewport = { left: 0, top: 0, w: 390, h: 844 },
  spriteSize = 56,
} = {}) {
  if (!doc || typeof doc.querySelector !== 'function') return null
  const sheet = doc.querySelector('[data-buddy-player-sheet="true"]')
  if (!sheet) return null
  const sheetRect = sheet.getBoundingClientRect?.()
  if (!isRectFinite(sheetRect)) return null

  const centerX = dropX + spriteSize / 2
  const footY = dropY + spriteSize
  const candidates = []

  const inner = sheet.querySelectorAll?.('[data-buddy-surface]') || []
  for (let i = 0; i < inner.length; i += 1) {
    const el = inner[i]
    const rawKey = String(el?.getAttribute?.('data-buddy-surface') || '')
    const meta = VIBE_SHEET_SURFACE_PRIORITY[rawKey]
    if (!meta || rawKey === 'vibe_player_sheet') continue
    if (!isElementVisibleForBuddy(el, { minWidth: spriteSize + 10, minHeight: 24 })) continue
    const rect = el.getBoundingClientRect()
    if (!isRectFinite(rect)) continue
    const insideX = centerX >= rect.left - 18 && centerX <= rect.right + 18
    const nearRim = footY >= rect.top - 52 && dropY <= rect.top + Math.min(44, rect.height * 0.45)
    if (!insideX || !nearRim) continue
    candidates.push({
      el,
      rect,
      feature: rawKey,
      dist: Math.abs(footY - rect.top),
      priority: meta.priority,
    })
  }

  // Always allow dropping onto the rounded top rim of the sheet itself
  const insideSheetX = centerX >= sheetRect.left - 14 && centerX <= sheetRect.right + 14
  const nearSheetRim = footY >= sheetRect.top - 64 && dropY <= sheetRect.top + 38
  if (insideSheetX && nearSheetRim) {
    candidates.push({
      el: sheet,
      rect: sheetRect,
      feature: 'vibe_player_sheet',
      dist: Math.abs(footY - sheetRect.top),
      priority: VIBE_SHEET_SURFACE_PRIORITY.vibe_player_sheet.priority,
    })
  }

  if (candidates.length === 0) return null
  candidates.sort((a, b) => (a.dist - b.dist) || (b.priority - a.priority))
  const winner = candidates[0]
  const seat = computeVibeSheetSeat(winner.rect, {
    feature: winner.feature,
    preferX: dropX,
    viewport,
    spriteSize,
  })
  if (!seat) return null
  return {
    el: winner.el,
    sheetEl: sheet,
    feature: winner.feature,
    rect: winner.rect,
    ...seat,
  }
}

/**
 * Returns a zero-PII natural Hinglish reaction pool key for VibePlayerSheet perches.
 */
export function getVibeSheetLinePool(feature, isPlaying = false) {
  if (feature === 'vibe_player_queue_hdr') return 'vibe_sheet_queue'
  if (feature === 'vibe_player_art') return isPlaying ? 'vibe_sheet_art' : 'vibe_sheet_paused'
  return isPlaying ? 'vibe_sheet_playing' : 'vibe_sheet_paused'
}
