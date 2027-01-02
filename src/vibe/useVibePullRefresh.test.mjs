import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  VIBE_PTR_MAX_PULL,
  VIBE_PTR_THRESHOLD,
  computeContentShift,
  computeOrbOffsetY,
  computePullDistance,
  getPullStatusText,
  isInteractivePullBlock,
  resolvePullPhase,
} from './useVibePullRefresh.js'

test('pull distance applies elastic damping and clamps cleanly', () => {
  assert.equal(computePullDistance(0), 0)
  assert.equal(computePullDistance(-25), 0)
  assert.equal(computePullDistance(Number.NaN), 0)

  const mid = computePullDistance(40)
  assert.ok(mid > 25 && mid < VIBE_PTR_THRESHOLD)
  assert.equal(resolvePullPhase(mid), 'pulling')

  const past = computePullDistance(80)
  assert.ok(past >= VIBE_PTR_THRESHOLD)
  assert.equal(resolvePullPhase(past), 'ready')

  assert.equal(computePullDistance(500), VIBE_PTR_MAX_PULL)
})

test('orb offset and content shift keep breathing room above Vibe header', () => {
  assert.equal(computeContentShift(0), 0)
  assert.equal(computeContentShift(-10), 0)
  assert.equal(computeOrbOffsetY(0), -46)

  // At threshold, header padding (20px) + content shift must clear orb bottom (12 + orbY + 38).
  const shiftAtReady = computeContentShift(VIBE_PTR_THRESHOLD)
  const orbBottomAtReady = 12 + computeOrbOffsetY(VIBE_PTR_THRESHOLD) + 38
  assert.ok(20 + shiftAtReady > orbBottomAtReady, `expected gap above header at ready (${20 + shiftAtReady} > ${orbBottomAtReady})`)

  const shiftAtMax = computeContentShift(VIBE_PTR_MAX_PULL)
  const orbBottomAtMax = 12 + computeOrbOffsetY(VIBE_PTR_MAX_PULL) + 38
  assert.ok(20 + shiftAtMax > orbBottomAtMax)
})

test('interactive guard blocks inputs on touch and interactive controls on mouse', () => {
  const makeTarget = (matched) => ({
    closest: (selector) => selector.split(',').some(part => matched.includes(part.trim())) ? {} : null,
  })

  assert.equal(isInteractivePullBlock(makeTarget(['input']), true), true)
  assert.equal(isInteractivePullBlock(makeTarget(['button']), true), false)
  assert.equal(isInteractivePullBlock(makeTarget(['button']), false), true)
  assert.equal(isInteractivePullBlock(makeTarget(['.vh-rail']), false), true)
  assert.equal(isInteractivePullBlock(makeTarget(['.vd-spot']), false), true)
  assert.equal(isInteractivePullBlock(makeTarget(['.vd-content']), false), false)
})

test('pull status text covers every accessible state cleanly', () => {
  assert.equal(getPullStatusText('idle'), '')
  assert.equal(getPullStatusText('pulling'), 'Pull to refresh')
  assert.equal(getPullStatusText('ready'), 'Release to refresh')
  assert.equal(getPullStatusText('refreshing'), 'Refreshing Vibe')
  assert.equal(getPullStatusText('done'), 'Vibe updated')
  assert.equal(getPullStatusText('offline'), 'You are offline')
  assert.equal(getPullStatusText('error'), 'Could not refresh')
})

test('VibePage wires non-destructive in-place pull-to-refresh across tabs', () => {
  const pageSrc = readFileSync(new URL('./VibePage.jsx', import.meta.url), 'utf8')
  const catSrc = readFileSync(new URL('./useVibeCatalogue.js', import.meta.url), 'utf8')
  const histSrc = readFileSync(new URL('./useVibeHistory.js', import.meta.url), 'utf8')

  assert.match(pageSrc, /useVibePullRefresh\(/)
  assert.match(pageSrc, /enabled:\s*!closing\s*&&\s*!expanded/)
  assert.match(pageSrc, /catalogue\.refresh\(\)/)
  assert.match(pageSrc, /history\.refresh\(/)
  assert.match(pageSrc, /refreshToken=\{resumeRefreshToken\}/)
  assert.match(catSrc, /hasVisibleTracks/)
  assert.match(catSrc, /skipAutoFetchKeyRef/)
  assert.match(histSrc, /const refresh = useCallback/)
})
