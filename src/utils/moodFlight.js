// Record the actual glyph before the picker starts closing. Its position
// includes safe areas, sheet scrolling and the current floating animation.
export function captureMoodFlight(source, mood) {
  if (!source?.animate || !mood || typeof window === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return null
  const rect = source.getBoundingClientRect()
  if (!rect.width || !rect.height || rect.bottom <= 0 || rect.top >= window.innerHeight) return null
  return { rect, mood }
}

export function moodFlightFrames(from, to) {
  const dx = to.left + to.width / 2 - (from.left + from.width / 2)
  const dy = to.top + to.height / 2 - (from.top + from.height / 2)
  const scale = to.width / from.width
  const arc = Math.min(70, Math.hypot(dx, dy) * .14)
  const bend = (dx >= 0 ? 1 : -1) * arc
  const frame = (offset, x, y, size, easing = 'ease-in-out') => ({
    offset, transform: `translate3d(${x}px, ${y}px, 0) scale(${size})`, easing,
  })
  return [
    frame(0, 0, 0, 1, 'ease-out'),
    frame(.16, 0, -8, 1.14, 'cubic-bezier(.45,0,.75,.55)'),
    frame(.46, dx * .47 + bend, dy * .51 - arc, .6 + scale * .4, 'cubic-bezier(.25,.45,.35,1)'),
    frame(.76, dx, dy, scale * .83),
    frame(.89, dx, dy, scale * 1.14),
    frame(1, dx, dy, scale),
  ]
}
