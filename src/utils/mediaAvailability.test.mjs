import assert from 'node:assert/strict'
import test from 'node:test'
import {
  classifyCandidateStatuses,
  createMediaError,
  describeMediaFailure,
  probeMediaUrlAvailability,
} from './mediaAvailability.js'

test('classifyCandidateStatuses only reports not_found when every candidate is 404/410', () => {
  assert.equal(classifyCandidateStatuses([404, 404]), 'not_found')
  assert.equal(classifyCandidateStatuses([410]), 'not_found')
  assert.equal(classifyCandidateStatuses([404, 500]), 'server_error')
  assert.equal(classifyCandidateStatuses([404], { hadNetworkError: true }), 'network')
  assert.equal(classifyCandidateStatuses([404], { hadTimeout: true }), 'timeout')
  assert.equal(classifyCandidateStatuses([403, 403]), 'forbidden')
  assert.equal(classifyCandidateStatuses([404, 403]), 'forbidden')
  assert.equal(classifyCandidateStatuses([], { isOnline: false }), 'offline')
  assert.equal(classifyCandidateStatuses([200], { hadInvalidPayload: true }), 'not_found')
})

test('describeMediaFailure differentiates received vs own missing media and other causes', () => {
  const receivedMissing = describeMediaFailure({
    code: 'not_found',
    isOwn: false,
    senderName: 'Ravindra',
    isOnline: true,
  })
  assert.equal(receivedMissing.kind, 'unavailable_on_device')
  assert.match(receivedMissing.title, /unavailable on this device/i)
  assert.match(receivedMissing.message, /Ravindra/i)
  assert.match(receivedMissing.message, /resend/i)
  assert.equal(receivedMissing.canRequestResend, true)
  assert.equal(receivedMissing.canRetry, true)
  assert.equal(receivedMissing.retryLabel, 'Check again')

  const ownMissing = describeMediaFailure({
    code: 'not_found',
    isOwn: true,
    senderName: 'Me',
    isOnline: true,
  })
  assert.equal(ownMissing.kind, 'unavailable_on_device')
  assert.equal(ownMissing.canRequestResend, false)
  assert.match(ownMissing.message, /no longer available/i)

  const decryptFail = describeMediaFailure({ code: 'decrypt_failed', isOwn: false, senderName: 'Ravindra' })
  assert.equal(decryptFail.kind, 'decrypt_failed')
  assert.equal(decryptFail.canRequestResend, true)

  const offline = describeMediaFailure({ code: 'network', isOnline: false })
  assert.equal(offline.kind, 'offline')
  assert.equal(offline.canRequestResend, false)

  const expired = describeMediaFailure({ code: 'forbidden', isOnline: true })
  assert.equal(expired.kind, 'forbidden')
  assert.equal(expired.canRequestResend, false)

  const locked = describeMediaFailure({ code: 'locked', isOnline: true })
  assert.equal(locked.kind, 'locked')
  assert.equal(locked.canRetry, false)

  const err = createMediaError('not_found', 'Missing', { status: 404, statuses: [404, 410] })
  assert.equal(err.code, 'not_found')
  assert.equal(err.status, 404)
  assert.deepEqual(err.statuses, [404, 410])
})

test('probeMediaUrlAvailability uses HEAD, falls back to Range GET on 405, and detects real 404/HTML', async () => {
  const missing = await probeMediaUrlAvailability(
    ['https://api.example.com/static/uploads/a.jpg', 'https://api.example.com/api/media-proxy/a.jpg'],
    {
      isOnline: true,
      fetchImpl: async () => ({ status: 404, ok: false, headers: new Headers() }),
    },
  )
  assert.equal(missing.code, 'not_found')
  assert.deepEqual(missing.statuses, [404, 404])
  assert.equal(missing.reachable, false)

  const calls = []
  const reachable = await probeMediaUrlAvailability(
    ['https://api.example.com/static/uploads/b.jpg'],
    {
      isOnline: true,
      fetchImpl: async (_url, init) => {
        calls.push(init.method)
        if (init.method === 'HEAD') return { status: 405, ok: false, headers: new Headers() }
        return {
          status: 206,
          ok: true,
          headers: new Headers({ 'content-type': 'image/jpeg' }),
          body: { cancel: async () => {} },
        }
      },
    },
  )
  assert.deepEqual(calls, ['HEAD', 'GET'])
  assert.equal(reachable.reachable, true)
  assert.equal(reachable.code, 'network')

  const htmlFallback = await probeMediaUrlAvailability(
    ['https://api.example.com/static/uploads/c.jpg'],
    {
      isOnline: true,
      fetchImpl: async () => ({
        status: 200,
        ok: true,
        headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
      }),
    },
  )
  assert.equal(htmlFallback.code, 'not_found')

  const offline = await probeMediaUrlAvailability(['https://api.example.com/a.jpg'], { isOnline: false })
  assert.equal(offline.code, 'offline')

  const blobOnly = await probeMediaUrlAvailability(['blob:https://example.com/123'], { isOnline: true })
  assert.equal(blobOnly.code, 'not_found')
})
