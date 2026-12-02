/**
 * Bounded sliding-window range helpers for long chat timelines (500+ messages).
 * Keeps mounted DOM node count capped without relying on fixed row heights, so
 * variable-height photo albums, audio waveforms, reply quotes, and upward scroll
 * pagination anchor cleanly with zero visual overlap.
 */

export const DEFAULT_MESSAGE_WINDOW_SIZE = 80
export const MESSAGE_WINDOW_STEP = 45
export const MAX_RENDERED_WINDOW_ITEMS = 150

export function computeInitialMessageWindow(
  totalCount,
  windowSize = DEFAULT_MESSAGE_WINDOW_SIZE
) {
  const safeTotal = Math.max(0, Number(totalCount) || 0)
  const safeSize = Math.max(1, Number(windowSize) || DEFAULT_MESSAGE_WINDOW_SIZE)
  if (safeTotal <= safeSize) {
    return { start: 0, end: safeTotal }
  }
  return {
    start: safeTotal - safeSize,
    end: safeTotal,
  }
}

export function clampMessageWindow(windowRange, totalCount) {
  const safeTotal = Math.max(0, Number(totalCount) || 0)
  if (safeTotal === 0) return { start: 0, end: 0 }
  const start = Math.max(0, Math.min(Number(windowRange?.start) || 0, safeTotal))
  const end = Math.max(start, Math.min(Number(windowRange?.end) || safeTotal, safeTotal))
  return { start, end }
}

/**
 * Expands the window upward when the user scrolls near the top of the currently
 * mounted slice, trimming excess bottom nodes beyond `maxRendered` to keep DOM light.
 */
export function shiftMessageWindowUp(
  currentWindow,
  totalCount,
  step = MESSAGE_WINDOW_STEP,
  maxRendered = MAX_RENDERED_WINDOW_ITEMS
) {
  const { start, end } = clampMessageWindow(currentWindow, totalCount)
  if (start <= 0) return { start: 0, end }
  const nextStart = Math.max(0, start - step)
  let nextEnd = end
  if (nextEnd - nextStart > maxRendered) {
    nextEnd = Math.min(totalCount, nextStart + maxRendered)
  }
  return { start: nextStart, end: nextEnd }
}

/**
 * Expands the window downward as the user scrolls back toward recent messages,
 * trimming excess old nodes above `maxRendered`.
 */
export function shiftMessageWindowDown(
  currentWindow,
  totalCount,
  step = MESSAGE_WINDOW_STEP,
  maxRendered = MAX_RENDERED_WINDOW_ITEMS
) {
  const { start, end } = clampMessageWindow(currentWindow, totalCount)
  if (end >= totalCount) return { start, end: totalCount }
  const nextEnd = Math.min(totalCount, end + step)
  let nextStart = start
  if (nextEnd - nextStart > maxRendered) {
    nextStart = Math.max(0, nextEnd - maxRendered)
  }
  return { start: nextStart, end: nextEnd }
}

/**
 * Ensures `targetIndex` (e.g. from in-chat search or quoted reply jump) sits
 * comfortably inside the rendered window.
 */
export function ensureMessageIndexInWindow(
  currentWindow,
  targetIndex,
  totalCount,
  windowSize = DEFAULT_MESSAGE_WINDOW_SIZE
) {
  const safeTotal = Math.max(0, Number(totalCount) || 0)
  if (targetIndex < 0 || targetIndex >= safeTotal) {
    return clampMessageWindow(currentWindow, safeTotal)
  }
  const clamped = clampMessageWindow(currentWindow, safeTotal)
  if (targetIndex >= clamped.start && targetIndex < clamped.end) {
    return clamped
  }
  const half = Math.floor(windowSize / 2)
  let nextStart = Math.max(0, targetIndex - half)
  let nextEnd = Math.min(safeTotal, nextStart + windowSize)
  if (nextEnd - nextStart < windowSize) {
    nextStart = Math.max(0, nextEnd - windowSize)
  }
  return { start: nextStart, end: nextEnd }
}
