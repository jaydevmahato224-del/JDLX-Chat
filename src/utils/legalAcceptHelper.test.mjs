import assert from 'node:assert/strict'
import test from 'node:test'
import { executePolicyAccept, resolvePostAcceptTarget } from './legalAcceptHelper.js'

test('resolvePostAcceptTarget guards external redirects and routes unauthenticated users to login', () => {
  assert.equal(resolvePostAcceptTarget({ isChatAuthed: false, from: '/chat' }), '/login')
  assert.equal(resolvePostAcceptTarget({ isChatAuthed: true }), '/chat')
  assert.equal(resolvePostAcceptTarget({ isChatAuthed: true, from: '/chat?room=5' }), '/chat?room=5')
  assert.equal(resolvePostAcceptTarget({ isChatAuthed: true, from: '//evil.example' }), '/chat')
  assert.equal(resolvePostAcceptTarget({ isChatAuthed: true, from: 'https://evil.example' }), '/chat')
})

test('executePolicyAccept locks immediately against rapid double taps and keeps lock after success', async () => {
  let locked = false
  let preloadCalls = 0
  let acceptedCalls = 0
  let releasePreload
  const preloadPromise = new Promise((resolve) => { releasePreload = resolve })

  const params = {
    isLocked: () => locked,
    canAccept: () => true,
    preload: () => {
      preloadCalls += 1
      return preloadPromise
    },
    setLocked: (next) => { locked = next },
    onAccepted: () => { acceptedCalls += 1 },
  }

  const firstTap = executePolicyAccept(params)
  assert.equal(locked, true)
  const secondTap = await executePolicyAccept(params)
  const thirdTap = await executePolicyAccept(params)

  assert.equal(secondTap, false)
  assert.equal(thirdTap, false)
  assert.equal(preloadCalls, 1)
  assert.equal(acceptedCalls, 0)

  releasePreload()
  assert.equal(await firstTap, true)
  assert.equal(acceptedCalls, 1)
  assert.equal(locked, true)
})

test('executePolicyAccept unlocks and reports error when route chunk preload fails so user can retry', async () => {
  let locked = false
  let acceptedCalls = 0
  const errors = []
  let shouldFail = true

  const params = {
    isLocked: () => locked,
    canAccept: () => true,
    preload: async () => {
      if (shouldFail) throw new Error('ChunkLoadError')
    },
    setLocked: (next) => { locked = next },
    onAccepted: () => { acceptedCalls += 1 },
    onError: (err) => { errors.push(err.message) },
  }

  assert.equal(await executePolicyAccept(params), false)
  assert.equal(locked, false)
  assert.equal(acceptedCalls, 0)
  assert.deepEqual(errors, ['ChunkLoadError'])

  shouldFail = false
  assert.equal(await executePolicyAccept(params), true)
  assert.equal(locked, true)
  assert.equal(acceptedCalls, 1)
})
