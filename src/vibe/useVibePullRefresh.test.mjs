import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  VIBE_PTR_BAR_COUNT,
  VIBE_PTR_MAX_PULL,
  VIBE_PTR_THRESHOLD,
  computePullDistance,
  computePullSlotHeight,
  computeWaveBarScales,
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
  assert.equal(computePullSlotHeight(-10), 0)
  assert.equal(computePullSlotHeight(500), VIBE_PTR_MAX_PULL)
})

test('wave bar scales rise symmetrically from the center outward', () => {
  const rest = computeWaveBarScales(0)
  assert.equal(rest.length, VIBE_PTR_BAR_COUNT)
  assert.ok(rest.every(v => v === 0.16))

  const mid = computeWaveBarScales(0.45)
  assert.ok(mid[3] > mid[1] && mid[1] >= mid[0], `expected center-led envelope, got ${mid}`)
  assert.equal(mid[0], mid[6])
  assert.equal(mid[1], mid[5])
  assert.equal(mid[2], mid[4])

  const full = computeWaveBarScales(1)
  assert.ok(full[3] === 1 && full[0] > rest[0])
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

test('VibePage renders the wave pull-to-refresh slot directly below LibraryNav', () => {
  const pageSrc = readFileSync(new URL('./VibePage.jsx', import.meta.url), 'utf8')
  const catSrc = readFileSync(new URL('./useVibeCatalogue.js', import.meta.url), 'utf8')
  const histSrc = readFileSync(new URL('./useVibeHistory.js', import.meta.url), 'utf8')

  const navIdx = pageSrc.indexOf('<LibraryNav')
  const ptrIdx = pageSrc.indexOf('className="vibe-ptr"')
  const resumeIdx = pageSrc.indexOf('<VibeResume')
  assert.ok(navIdx > -1 && ptrIdx > navIdx && resumeIdx > ptrIdx, 'expected .vibe-ptr between LibraryNav and VibeResume')

  assert.match(pageSrc, /className="vibe-ptr-bars"/)
  assert.doesNotMatch(pageSrc, /vibe-ptr-ring/)
  assert.match(pageSrc, /enabled:\s*!closing\s*&&\s*!expanded/)
  assert.match(catSrc, /hasVisibleTracks/)
  assert.match(catSrc, /skipAutoFetchKeyRef/)
  assert.match(histSrc, /const refresh = useCallback/)
})
