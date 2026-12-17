import assert from 'node:assert/strict'
import test from 'node:test'
import { DAILY_MOODS, dailySelection } from '../src/utils/dailyMood.js'
import { captureMoodFlight, moodFlightFrames } from '../src/utils/moodFlight.js'
import { loadJsxModule, renderComponent } from './helpers/renderReact.mjs'

test('each catalog, optimistic and saved mood renders the exact artwork from the bubble', async () => {
  const { default: MoodArt, MoodEmoji } = await loadJsxModule('src/components/MoodArt.jsx')
  for (const item of DAILY_MOODS) {
    const bubble = renderComponent(MoodArt, { mood: item.key })
    const saved = { mood_key: item.key, emoji: item.emoji, label: item.label }
    for (const mood of [item, dailySelection(item.key), saved]) {
      assert.equal(renderComponent(MoodEmoji, { mood }), bubble)
    }
  }
  assert.equal(renderComponent(MoodEmoji, { mood: { mood_key: 'happy', emoji: '😊' } }), '😊')
  assert.equal(renderComponent(MoodEmoji, { mood: null }), '')
})

test('flight starts at the selected icon and settles at the measured header center and size', () => {
  const from = { left: 58, top: 400, width: 100, height: 60 }
  for (const left of [0, 224, 910]) {
    const frames = moodFlightFrames(from, { left, top: 20, width: 40, height: 24 })
    assert.equal(frames[0].transform, 'translate3d(0px, 0px, 0) scale(1)')
    assert.equal(frames.at(-1).transform, `translate3d(${left - 88}px, -398px, 0) scale(0.4)`)
    assert.ok(frames.every(frame => Object.keys(frame).every(k => ['offset', 'transform', 'easing'].includes(k))))
  }
})

test('reduced motion, unsupported animation and absent or hidden sources skip the flight', t => {
  const previous = globalThis.window
  t.after(() => {
    if (previous === undefined) delete globalThis.window
    else globalThis.window = previous
  })
  const mood = DAILY_MOODS[0]
  const rect = { width: 70, height: 42, top: 260, bottom: 302 }
  const source = { animate() {}, getBoundingClientRect: () => rect }
  globalThis.window = { innerHeight: 700, matchMedia: () => ({ matches: true }) }
  assert.equal(captureMoodFlight(source, mood), null)
  globalThis.window.matchMedia = () => ({ matches: false })
  assert.equal(captureMoodFlight(null, mood), null)
  assert.equal(captureMoodFlight({}, mood), null)
  assert.deepEqual(captureMoodFlight(source, mood), { rect, mood })
  rect.width = 0
  assert.equal(captureMoodFlight(source, mood), null)
})
