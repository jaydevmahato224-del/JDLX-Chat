import test from 'node:test'
import assert from 'node:assert/strict'
import {
  VIEWER_DOUBLE_TAP_ZOOM,
  VIEWER_MAX_ZOOM,
  VIEWER_MIN_ZOOM,
  advanceVisualRotation,
  clampPanOffset,
  clampZoom,
  classifySwipeGesture,
  computeDismissDragVisuals,
  computeLightboxViewportBox,
  computePinchZoom,
  computeStageMediaBounds,
  computeTapZoomTarget,
} from './imageViewerHelpers.js'

test('clampZoom bounds zoom values and rejects invalid input', () => {
  assert.equal(clampZoom(0.4), VIEWER_MIN_ZOOM)
  assert.equal(clampZoom(5.2), VIEWER_MAX_ZOOM)
  assert.equal(clampZoom(2.126), 2.13)
  assert.equal(clampZoom(Number.NaN), VIEWER_MIN_ZOOM)
})

test('clampPanOffset resets at 1x and bounds large offsets when zoomed', () => {
  assert.deepEqual(clampPanOffset({ x: 150, y: -120 }, { zoom: 1 }), { x: 0, y: 0 })

  const clamped = clampPanOffset(
    { x: 999, y: -999 },
    { zoom: 2.5, mediaWidth: 500, mediaHeight: 400, viewportWidth: 400, viewportHeight: 800 }
  )
  assert.ok(clamped.x > 0 && clamped.x < 999)
  assert.ok(clamped.y < 0 && clamped.y > -999)
})

test('computePinchZoom scales proportionally and stays within bounds', () => {
  assert.equal(computePinchZoom(1, 100, 200), 2)
  assert.equal(computePinchZoom(2, 200, 50), VIEWER_MIN_ZOOM)
  assert.equal(computePinchZoom(2.5, 100, 200), VIEWER_MAX_ZOOM)
})

test('computeTapZoomTarget zooms toward tapped point and resets when already zoomed', () => {
  const rect = { left: 100, top: 100, width: 400, height: 400 }
  const zoomed = computeTapZoomTarget({
    clientX: 400,
    clientY: 200,
    rect,
    currentZoom: 1,
    viewportWidth: 600,
    viewportHeight: 800,
  })
  assert.equal(zoomed.zoom, VIEWER_DOUBLE_TAP_ZOOM)
  // Tapping right/top half shifts image left/down (negative X, positive Y)
  assert.ok(zoomed.panOffset.x < 0)
  assert.ok(zoomed.panOffset.y > 0)

  const reset = computeTapZoomTarget({
    clientX: 300,
    clientY: 300,
    rect,
    currentZoom: 2,
  })
  assert.deepEqual(reset, { zoom: VIEWER_MIN_ZOOM, panOffset: { x: 0, y: 0 } })
})

test('computeDismissDragVisuals smoothly scales and fades backdrop on drag', () => {
  assert.deepEqual(computeDismissDragVisuals(0), { scale: 1, backdropOpacity: 1 })
  const mid = computeDismissDragVisuals(130)
  assert.ok(mid.scale < 1 && mid.scale > 0.86)
  assert.ok(mid.backdropOpacity < 1 && mid.backdropOpacity > 0.42)
  const full = computeDismissDragVisuals(400)
  assert.equal(full.scale, 0.86)
  assert.equal(full.backdropOpacity, 0.42)
})

test('classifySwipeGesture distinguishes dismiss, next, prev, and reset', () => {
  assert.equal(classifySwipeGesture({ dx: 10, dy: 110, canBrowse: true }), 'dismiss')
  assert.equal(classifySwipeGesture({ dx: 5, dy: 55, velocityY: 0.8, canBrowse: true }), 'dismiss')
  assert.equal(classifySwipeGesture({ dx: -80, dy: 10, canBrowse: true }), 'next')
  assert.equal(classifySwipeGesture({ dx: 80, dy: -12, canBrowse: true }), 'prev')
  assert.equal(classifySwipeGesture({ dx: -80, dy: 10, canBrowse: false }), 'reset')
  assert.equal(classifySwipeGesture({ dx: 15, dy: 20, canBrowse: true }), 'reset')
})

test('advanceVisualRotation completes full clockwise turn without backwards snap', () => {
  let angle = 0
  angle = advanceVisualRotation(angle, 90)
  assert.equal(angle, 90)
  angle = advanceVisualRotation(angle, 180)
  assert.equal(angle, 180)
  angle = advanceVisualRotation(angle, 270)
  assert.equal(angle, 270)
  angle = advanceVisualRotation(angle, 0)
  assert.equal(angle, 360)

  // Resetting from 90deg unwinds cleanly
  assert.equal(advanceVisualRotation(90, 0), 0)
})

test('computeStageMediaBounds keeps normal, rotated, and avatar media strictly inside stage', () => {
  assert.equal(computeStageMediaBounds({ stageWidth: 0, stageHeight: 400 }), null)

  assert.deepEqual(
    computeStageMediaBounds({ stageWidth: 1200, stageHeight: 430, rotation: 0 }),
    { maxWidth: 1200, maxHeight: 430 }
  )

  // Odd rotations swap width/height budgets so rotated image fits visually inside stage
  assert.deepEqual(
    computeStageMediaBounds({ stageWidth: 1200, stageHeight: 430, rotation: 90 }),
    { maxWidth: 430, maxHeight: 1200 }
  )
  assert.deepEqual(
    computeStageMediaBounds({ stageWidth: 340, stageHeight: 480, rotation: 270 }),
    { maxWidth: 480, maxHeight: 340 }
  )
  assert.deepEqual(
    computeStageMediaBounds({ stageWidth: 340, stageHeight: 480, rotation: 180 }),
    { maxWidth: 340, maxHeight: 480 }
  )

  // Avatar always stays square and fits inside short landscape or mobile stages
  assert.deepEqual(
    computeStageMediaBounds({ stageWidth: 800, stageHeight: 190, isAvatar: true }),
    { width: 190, height: 190, maxWidth: 190, maxHeight: 190 }
  )
  assert.deepEqual(
    computeStageMediaBounds({ stageWidth: 1200, stageHeight: 700, isAvatar: true }),
    { width: 480, height: 480, maxWidth: 480, maxHeight: 480 }
  )
})

test('computeLightboxViewportBox binds to visualViewport only when zoomed, offset, or resized', () => {
  assert.deepEqual(
    computeLightboxViewportBox({
      innerWidth: 1366,
      innerHeight: 768,
      visualViewport: { width: 1366, height: 768, offsetLeft: 0, offsetTop: 0, scale: 1 },
    }),
    {
      useVisualBox: false,
      left: 0,
      top: 0,
      width: 1366,
      height: 768,
      isCompactHeight: false,
    }
  )

  // Pinch-zoomed or panned visual viewport keeps viewer inside visible region
  assert.deepEqual(
    computeLightboxViewportBox({
      innerWidth: 1366,
      innerHeight: 712,
      visualViewport: { width: 1280, height: 660, offsetLeft: 59, offsetTop: 24, scale: 1.06 },
    }),
    {
      useVisualBox: true,
      left: 59,
      top: 24,
      width: 1280,
      height: 660,
      isCompactHeight: false,
    }
  )

  // Short mobile landscape flags compact height mode
  assert.deepEqual(
    computeLightboxViewportBox({
      innerWidth: 844,
      innerHeight: 390,
      visualViewport: { width: 844, height: 390, offsetLeft: 0, offsetTop: 0, scale: 1 },
    }),
    {
      useVisualBox: false,
      left: 0,
      top: 0,
      width: 844,
      height: 390,
      isCompactHeight: true,
    }
  )
})
