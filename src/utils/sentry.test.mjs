import assert from 'node:assert/strict'
import test from 'node:test'
import {
  captureSafeException,
  flushPendingNativeCrashes,
  isSentryEnabled,
  isValidSentryDsn,
  scrubSensitiveText,
  scrubSentryEvent,
} from './sentry.js'

test('isValidSentryDsn accepts real DSNs and rejects junk', () => {
  assert.equal(isValidSentryDsn('https://abc123@o123.ingest.sentry.io/456'), true)
  assert.equal(isValidSentryDsn('  https://abc123@o123.ingest.sentry.io/456  '), true)
  assert.equal(isValidSentryDsn(''), false)
  assert.equal(isValidSentryDsn('   '), false)
  assert.equal(isValidSentryDsn(null), false)
  assert.equal(isValidSentryDsn(undefined), false)
  assert.equal(isValidSentryDsn(123), false)
  assert.equal(isValidSentryDsn('not-a-url'), false)
  assert.equal(isValidSentryDsn('https://sentry.io/456'), false)
  assert.equal(isValidSentryDsn('https://abc123@sentry.io/'), false)
})

test('scrubSensitiveText redacts secrets and keeps normal text intact', () => {
  assert.equal(scrubSensitiveText('hello world'), 'hello world')
  assert.equal(scrubSensitiveText('NullPointerException at ChatScreen'), 'NullPointerException at ChatScreen')
  assert.equal(scrubSensitiveText('Bearer abcDEF123'), 'Bearer [REDACTED]')
  assert.equal(scrubSensitiveText('password=hunter2'), 'password=[REDACTED]')
  assert.equal(
    scrubSensitiveText('failed https://example.com/chat?token=zz'),
    'failed [REDACTED_URL]',
  )
  assert.equal(
    scrubSensitiveText('token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signaturePart'),
    'token [REDACTED]',
  )
  assert.equal(scrubSensitiveText(`id ${'a'.repeat(48)} end`), 'id [REDACTED] end')
  assert.equal(scrubSensitiveText(null), null)
  assert.equal(scrubSensitiveText(123), 123)
})

test('scrubSentryEvent removes user and request bodies and redacts secrets', () => {
  const event = {
    user: { id: '42', email: 'a@b.c' },
    request: {
      data: { password: 'x' },
      cookies: 'session=1',
      query_string: 'token=abc',
      url: 'https://x.io/chat?token=zz',
      headers: { Authorization: 'Bearer q', 'X-Ok': 'fine' },
    },
    extra: { token: 'abc', note: 'see https://x.io/private', count: 3 },
    exception: { values: [{ value: 'failed password=hunter2' }] },
    message: 'oops Bearer abcDEF123',
  }

  const out = scrubSentryEvent(event)
  assert.equal(out.user, undefined)
  assert.equal(out.request.data, undefined)
  assert.equal(out.request.cookies, undefined)
  assert.equal(out.request.query_string, undefined)
  assert.equal(out.request.headers.Authorization, '[REDACTED]')
  assert.equal(out.request.headers['X-Ok'], 'fine')
  assert.equal(out.request.url, '[REDACTED_URL]')
  assert.equal(out.extra.token, '[REDACTED]')
  assert.equal(out.extra.note, 'see [REDACTED_URL]')
  assert.equal(out.extra.count, 3)
  assert.equal(out.exception.values[0].value, 'failed password=[REDACTED]')
  assert.equal(out.message, 'oops Bearer [REDACTED]')
})

test('scrub helpers and capture entry points never throw on garbage input', () => {
  assert.equal(scrubSentryEvent(null), null)
  assert.equal(scrubSentryEvent(undefined), undefined)
  assert.equal(scrubSentryEvent('text'), 'text')
  assert.equal(isSentryEnabled(), false)
  assert.equal(captureSafeException(new Error('x')), false)
  assert.equal(captureSafeException(null), false)
})

test('flushPendingNativeCrashes is a safe no-op without a configured DSN', async () => {
  assert.equal(await flushPendingNativeCrashes(), 0)
})

test('crash diagnostics discard navigation trails and nested payloads', () => {
  const event = scrubSentryEvent({
    breadcrumbs: [{ message: 'private input' }],
    extra: { details: { body: 'private input' }, status: 404 },
  })
  assert.equal(event.breadcrumbs, undefined)
  assert.deepEqual(event.extra, { status: 404 })
  assert.equal(scrubSentryEvent(Object.freeze({ user: {} })), null)
})
