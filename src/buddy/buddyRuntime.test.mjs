import test from 'node:test'
import assert from 'node:assert/strict'
import { buddyMessageMeta, oncePerFrame, watchBuddyVisibility } from './buddyRuntime.js'

const flush = () => new Promise(resolve => setImmediate(resolve))

test('Buddy keeps upload, failure and reaction signals without exposing message text', () => {
  const mine = { user_id: 1, sender_type: 'user' }
  const rows = [
    { ...mine, id: -1 },
    { ...mine, id: 2, _uploading: true },
    { user_id: 2, id: -3, _pending: true },
    { ...mine, id: -4, _uploadFailed: true, message: 'I love you' },
  ]
  const { lastMessageMeta, sendStatusMeta } = buddyMessageMeta(rows, '1')
  assert.deepEqual(lastMessageMeta, { id: -4, count: 4, isMine: true, sweetKind: 'love' })
  assert.deepEqual(sendStatusMeta, {
    pendingId: 2, pendingCount: 2, isUploading: true, lastOutFailed: true, failedId: -4,
  })
  for (const hidden of [{ _locked: true }, { deleted: true }, { message_type: 'deleted' }]) {
    const { lastMessageMeta } = buddyMessageMeta([{ ...rows.at(-1), ...hidden }], 1)
    assert.equal(lastMessageMeta.sweetKind, null)
  }
  assert.deepEqual(buddyMessageMeta(null), { lastMessageMeta: null, sendStatusMeta: null })
})

test('Android and document must both be visible, even if a stale initial state resolves later', async () => {
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  const seen = []
  let receive, complete, removed = 0
  const App = {
    async addListener(event, callback) {
      assert.equal(event, 'appStateChange')
      receive = callback
      return { async remove() { removed++ } }
    },
    getState: () => new Promise(resolve => { complete = resolve }),
  }
  const unsubscribe = watchBuddyVisibility(doc, state => seen.push(state), async () => ({ App }))
  await flush()
  receive({ isActive: false })
  complete({ isActive: true })
  await flush()
  assert.equal(seen.at(-1), false)
  doc.visibilityState = 'hidden'
  doc.dispatchEvent(new Event('visibilitychange'))
  receive({ isActive: true })
  assert.equal(seen.at(-1), false)
  doc.visibilityState = 'visible'
  doc.dispatchEvent(new Event('visibilitychange'))
  assert.equal(seen.at(-1), true)
  unsubscribe()
  receive({ isActive: false })
  assert.equal(removed, 1)
  assert.equal(seen.at(-1), true)
})

test('leaving the page during native listener setup releases the late handle', async () => {
  let finish, removed = 0
  const App = { addListener: () => new Promise(resolve => { finish = resolve }) }
  const unsubscribe = watchBuddyVisibility(new EventTarget(), () => {}, async () => ({ App }))
  await flush()
  unsubscribe()
  finish({ async remove() { removed++ } })
  await flush()
  assert.equal(removed, 1)
})

test('resize bursts share one frame and unmount cancels pending work', t => {
  let frame, calls = 0, schedules = 0
  t.after(() => {
    delete globalThis.requestAnimationFrame
    delete globalThis.cancelAnimationFrame
  })
  globalThis.requestAnimationFrame = callback => { frame = callback; return schedules++ }
  globalThis.cancelAnimationFrame = () => { frame = null }
  const measure = oncePerFrame(() => calls++)
  for (let i = 0; i < 240; i++) measure()
  assert.equal(schedules, 1)
  frame()
  assert.equal(calls, 1)
  measure()
  measure.cancel()
  assert.equal(schedules, 2)
  assert.equal(frame, null)
})
