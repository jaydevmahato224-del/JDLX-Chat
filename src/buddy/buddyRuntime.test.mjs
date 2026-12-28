import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buddyMessageMeta, collectVisibleBubbles, oncePerFrame, watchBuddyVisibility } from './buddyRuntime.js'
import { findDropBubblePerch } from './buddyEngine.js'

const flush = () => new Promise(resolve => setImmediate(resolve))

test('Buddy can land on older messages without measuring the whole chat', () => {
  let reads = 0
  const rows = Array.from({ length: 2000 }, (_, index) => ({
    dataset: { messageId: String(index) },
    getBoundingClientRect() {
      reads++
      const top = (index - 25) * 100 + 80
      const left = index % 2 ? 12 : 240
      return { top, bottom: top + 60, left, right: left + 120, width: 120, height: 60 }
    },
  }))
  const containerRect = { left: 0, right: 390, width: 390, top: 100, bottom: 380 }
  const bubbles = collectVisibleBubbles({ querySelectorAll: () => rows }, containerRect)
  assert.deepEqual(bubbles.map(b => b.id), ['25', '26', '27'])
  assert.ok(reads < 25)
  const drop = findDropBubblePerch({ bubbles, containerRect, dropX: 280, dropY: 150 })
  assert.equal(drop.id, '26')
  assert.equal(drop.side, 'right')
})

test('Buddy and the status composer have distinct React keys for the same account', () => {
  // A shared account key leaves old Buddy overlays behind when chat siblings change.
  const page = readFileSync(new URL('../pages/ChatConversation.jsx', import.meta.url), 'utf8')
  const buddy = page.match(/<JdlxBuddy\b[^>]*>/)?.[0]
  const composer = page.match(/<DeferredChatDialog\b[^>]*load=\{loadStatusComposer\}[^>]*>/)?.[0]
  assert.match(buddy, /key=\{`buddy:\$\{chatUser\?\.id/)
  assert.match(composer, /key=\{`status-composer:\$\{chatUser\?\.id/)
})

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
