import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AUTH_REQUEST_TIMEOUT_MS,
  LEGACY_REFRESH_KEY,
  LEGACY_TOKEN_KEY,
  LEGACY_USER_KEY,
  SERVER_BUSY_ERROR_MESSAGE,
  SESSION_HINT_KEY,
  TIMEOUT_ERROR_MESSAGE,
  authFailureMessage,
  classifyRefreshFailureStatus,
  consumeLegacyAuthFromStorage,
  createTimeoutError,
  describeSendFailure,
  executeAuthSubmission,
  hasSessionHintInStorage,
  hasStoredSessionHintInStorage,
  isAuthSkipRetryEndpoint,
  isCookieAuthEndpoint,
  mapOAuthErrorMessage,
  normalizeFetchAbortError,
  parseOAuthCallbackParams,
  resolveChatRequestUrl,
  sanitizeUsernameInput,
  scrubAuthFromStorage,
  shouldSendCookieOnlyAuthHeader,
} from './authSessionHelpers.js'

function createMockStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: (k) => { map.delete(k) },
    dump: () => Object.fromEntries(map.entries()),
  }
}

test('describeSendFailure turns raw fetch/timeout/offline errors into friendly copy without hiding real server messages', () => {
  const offline = describeSendFailure(new TypeError('Failed to fetch (jdlx-chat-production.up.railway.app)'), { isOffline: true })
  assert.match(offline.bubble, /no internet/i)
  assert.doesNotMatch(offline.bubble + offline.toast, /railway\.app|failed to fetch/i)

  const chromeFetch = describeSendFailure(new TypeError('Failed to fetch (jdlx-chat-production.up.railway.app)'))
  assert.match(chromeFetch.bubble, /slow|connection/i)
  assert.doesNotMatch(chromeFetch.bubble + chromeFetch.toast, /railway\.app|failed to fetch/i)

  const timedOut = describeSendFailure(createTimeoutError(), { isTimeout: true })
  assert.match(timedOut.bubble, /slow/i)
  assert.match(timedOut.toast, /slow/i)

  const busy = describeSendFailure(Object.assign(new Error('Send failed (HTTP 503)'), { httpStatus: 503 }))
  assert.match(busy.bubble, /busy/i)
  assert.equal(busy.toast, SERVER_BUSY_ERROR_MESSAGE)

  const forbidden = describeSendFailure(Object.assign(new Error('Send failed (HTTP 403)'), { httpStatus: 403 }))
  assert.doesNotMatch(forbidden.bubble + forbidden.toast, /HTTP 403/i)

  const realServerMsg = describeSendFailure(Object.assign(new Error('You cannot message this user.'), { httpStatus: 403 }))
  assert.equal(realServerMsg.bubble, 'You cannot message this user.')
  assert.equal(realServerMsg.toast, 'You cannot message this user.')
})

test('resolveChatRequestUrl uses same-origin /api proxy only for Vercel web cookie auth', () => {
  const apiBase = 'https://jdlx-chat-production.up.railway.app/api'

  assert.equal(isCookieAuthEndpoint('/chat/auth/refresh'), true)
  assert.equal(isCookieAuthEndpoint('/chat/auth/session'), false)

  assert.equal(
    resolveChatRequestUrl('/chat/auth/login', { apiBaseUrl: apiBase, hostname: 'jdlx-chat.vercel.app', isNative: false }),
    '/api/chat/auth/login'
  )
  assert.equal(
    resolveChatRequestUrl('/chat/auth/refresh', { apiBaseUrl: apiBase, hostname: 'jdlx-chat-preview.vercel.app', isNative: false }),
    '/api/chat/auth/refresh'
  )
  // Non-auth long-polling/data routes still go directly to Railway
  assert.equal(
    resolveChatRequestUrl('/chat/conversations', { apiBaseUrl: apiBase, hostname: 'jdlx-chat.vercel.app', isNative: false }),
    `${apiBase}/chat/conversations`
  )
  // Vercel web/preview domains AND custom production domain (chat.jdlxmobile.in)
  // use the same-origin Vercel /api rewrite so third-party cookie blocking never
  // breaks refresh tokens; Capacitor native calls Railway API directly.
  assert.equal(
    resolveChatRequestUrl('/chat/auth/login', { apiBaseUrl: apiBase, hostname: 'chat.jdlxmobile.in', isNative: false }),
    '/api/chat/auth/login'
  )
  assert.equal(
    resolveChatRequestUrl('/chat/auth/refresh', { apiBaseUrl: apiBase, hostname: 'chat.jdlxmobile.in', isNative: false }),
    '/api/chat/auth/refresh'
  )
  assert.equal(
    resolveChatRequestUrl('/chat/auth/login', { apiBaseUrl: apiBase, hostname: 'localhost', isNative: true }),
    `${apiBase}/chat/auth/login`
  )
  assert.equal(
    resolveChatRequestUrl('/chat/auth/login', { apiBaseUrl: apiBase, hostname: 'other.example.com', isNative: false }),
    `${apiBase}/chat/auth/login`
  )
})

test('shouldSendCookieOnlyAuthHeader and classifyRefreshFailureStatus separate native/transient from revoked', () => {
  assert.equal(shouldSendCookieOnlyAuthHeader({ isNative: false }), true)
  assert.equal(shouldSendCookieOnlyAuthHeader({ isNative: true }), false)

  // Genuine rejection statuses log out cleanly
  assert.equal(classifyRefreshFailureStatus(400), true)
  assert.equal(classifyRefreshFailureStatus(401), true)
  assert.equal(classifyRefreshFailureStatus(403), true)
  assert.equal(classifyRefreshFailureStatus(404), true)

  // Transient backend/rate-limit/network errors must never force logout
  assert.equal(classifyRefreshFailureStatus(429), false)
  assert.equal(classifyRefreshFailureStatus(500), false)
  assert.equal(classifyRefreshFailureStatus(502), false)
  assert.equal(classifyRefreshFailureStatus(503), false)
  assert.equal(classifyRefreshFailureStatus(504), false)
  assert.equal(classifyRefreshFailureStatus(0), false)
})

test('consumeLegacyAuthFromStorage extracts tokens once and scrubs all legacy keys', () => {
  const storage = createMockStorage({
    [LEGACY_TOKEN_KEY]: 'old-access',
    [LEGACY_REFRESH_KEY]: 'old-refresh',
    [LEGACY_USER_KEY]: '{"id":42,"email":"a@b.com"}',
    jdlx_chat_theme: 'dark',
  })

  const consumed = consumeLegacyAuthFromStorage(storage)
  assert.deepEqual(consumed, { legacyToken: 'old-access', legacyRefresh: 'old-refresh' })
  assert.deepEqual(storage.dump(), { jdlx_chat_theme: 'dark' })

  scrubAuthFromStorage(storage)
  assert.equal(storage.getItem(LEGACY_TOKEN_KEY), null)
  assert.equal(storage.getItem(LEGACY_REFRESH_KEY), null)
  assert.equal(storage.getItem(LEGACY_USER_KEY), null)
})

test('hasSessionHintInStorage detects explicit hint, legacy tokens, or /chat path', () => {
  assert.equal(hasSessionHintInStorage(createMockStorage(), '/login'), false)
  assert.equal(hasSessionHintInStorage(createMockStorage({ [SESSION_HINT_KEY]: '1' }), '/'), true)
  assert.equal(hasSessionHintInStorage(createMockStorage({ [LEGACY_REFRESH_KEY]: 'tok' }), '/'), true)
  assert.equal(hasSessionHintInStorage(createMockStorage(), '/chat'), true)
})

test('hasStoredSessionHintInStorage requires real stored evidence (no /chat pathname)', () => {
  // A never-signed-in visitor landing on /chat has no stored evidence; the
  // reconnect-pending decision must not treat the pathname alone as a session.
  assert.equal(hasStoredSessionHintInStorage(createMockStorage()), false)
  assert.equal(hasStoredSessionHintInStorage(null), false)
  assert.equal(hasStoredSessionHintInStorage(createMockStorage({ [SESSION_HINT_KEY]: '1' })), true)
  assert.equal(hasStoredSessionHintInStorage(createMockStorage({ [LEGACY_TOKEN_KEY]: 'tok' })), true)
  assert.equal(hasStoredSessionHintInStorage(createMockStorage({ [LEGACY_REFRESH_KEY]: 'tok' })), true)
  // A blocked/throwing storage is "no evidence", never a crash.
  assert.equal(hasStoredSessionHintInStorage({ getItem() { throw new Error('blocked') } }), false)
})

test('parseOAuthCallbackParams blocks legacy URL token/user injection and requires PKCE verifier', () => {
  // Legacy ?token=...&user=... Login CSRF attempt must be rejected without parsing user JSON
  const legacyInject = parseOAuthCallbackParams(
    '?token=attacker-jwt&user=' + encodeURIComponent('{"id":999,"name":"Attacker"}')
  )
  assert.equal(legacyInject.type, 'error')
  assert.equal(legacyInject.stripUrl, true)
  assert.equal('token' in legacyInject, false)
  assert.equal('user' in legacyInject, false)

  // Legacy token-only or refresh-only URL param also rejected
  assert.equal(parseOAuthCallbackParams('?refresh=attacker-ref').type, 'error')
  assert.equal(parseOAuthCallbackParams('?user=%7B%22id%22%3A1%7D').type, 'error')

  // Web ?code=... without local PKCE verifier (cross-tab / injected link) must fail closed
  const missingVerifier = parseOAuthCallbackParams('?code=oauth-code-123&flow=chat', { verifier: '' })
  assert.equal(missingVerifier.type, 'error')
  assert.equal(missingVerifier.stripUrl, true)

  // Valid PKCE-bound ?code=... returns code_exchange only (never a user object)
  const validCode = parseOAuthCallbackParams('?code=oauth-code-123&flow=chat', {
    verifier: 'pkce-verifier-abc',
  })
  assert.deepEqual(validCode, {
    type: 'code_exchange',
    code: 'oauth-code-123',
    verifier: 'pkce-verifier-abc',
    stripUrl: true,
  })

  // Signup ticket pre-fill still works safely
  assert.deepEqual(parseOAuthCallbackParams('?google_signup=signed.jwt.ticket&flow=chat'), {
    type: 'google_signup',
    ticket: 'signed.jwt.ticket',
    stripUrl: true,
  })

  // Error mapping handles pkce_required cleanly
  assert.deepEqual(parseOAuthCallbackParams('?error=pkce_required'), {
    type: 'error',
    message: mapOAuthErrorMessage('pkce_required'),
    stripUrl: true,
  })
})

test('a conflicting Google identity offers the existing sign-in options without opening signup', () => {
  const result = parseOAuthCallbackParams('?error=google_account_conflict')
  assert.equal(result.type, 'error')
  assert.match(result.message, /username and password/)
  assert.equal(result.stripUrl, true)
})

test('Google configuration failures offer password sign-in without exposing provider details', () => {
  for (const code of ['google_not_configured', 'invalid_client', 'redirect_uri_mismatch']) {
    const result = parseOAuthCallbackParams('?error=' + code)
    assert.equal(result.type, 'error')
    assert.match(result.message, /password/)
    assert.equal(result.stripUrl, true)
  }
})

test('Audit #13: isAuthSkipRetryEndpoint uses exact normalized pathname, never substrings', () => {
  assert.equal(isAuthSkipRetryEndpoint('/chat/auth/login'), true)
  assert.equal(isAuthSkipRetryEndpoint('/api/chat/auth/refresh?next=/chat'), true)
  assert.equal(isAuthSkipRetryEndpoint('https://api.example.com/chat/auth/login/'), true)
  assert.equal(isAuthSkipRetryEndpoint('/chat/messages?redirect=/chat/auth/login'), false)
  assert.equal(isAuthSkipRetryEndpoint('/chat/auth/login/history'), false)
  assert.equal(isAuthSkipRetryEndpoint('/chat/users/1/profile'), false)
})

test('Audit #14: sanitizeUsernameInput preserves handles ending in gmail/yahooin while stripping domains', () => {
  assert.equal(sanitizeUsernameInput('rahulgmail'), 'rahulgmail')
  assert.equal(sanitizeUsernameInput('my_yahooin'), 'my_yahooin')
  assert.equal(sanitizeUsernameInput('user.gmail.com'), 'user')
  assert.equal(sanitizeUsernameInput('alice@gmail.com'), 'alice')
  assert.equal(sanitizeUsernameInput('bob.yahoo.in'), 'bob')
  assert.equal(sanitizeUsernameInput('Dev_User_99'), 'dev_user_99')
  assert.equal(sanitizeUsernameInput(' @Dev_User_99 '), 'dev_user_99')
  assert.equal(sanitizeUsernameInput('@dev_user_99@example.com'), 'dev_user_99')
})

test('normalizeFetchAbortError converts browser abort-without-reason into TimeoutError while preserving caller aborts', () => {
  const abortWithoutReason = Object.assign(new Error('signal is aborted without reason'), {
    name: 'AbortError',
  })
  const normalized = normalizeFetchAbortError(abortWithoutReason, { timedOut: false })
  assert.equal(normalized.name, 'TimeoutError')
  assert.equal(normalized.isTimeout, true)
  assert.equal(normalized.message, TIMEOUT_ERROR_MESSAGE)

  const callerAbort = Object.assign(new Error('Component unmounted'), { name: 'AbortError' })
  assert.equal(
    normalizeFetchAbortError(callerAbort, { timedOut: true, externalAborted: true }),
    callerAbort
  )
})

test('authentication reports connection failures while retaining timeout and server feedback', () => {
  assert.match(authFailureMessage(new TypeError('Failed to fetch')), /Check your connection/)
  assert.equal(authFailureMessage(createTimeoutError()), TIMEOUT_ERROR_MESSAGE)
  assert.equal(authFailureMessage({ status: 429, message: 'Try again later' }), 'Try again later')
  assert.equal(authFailureMessage(null, 'Please try again'), 'Please try again')
})

test('executeAuthSubmission retries once on transient 500 or timeout for idempotent login and surfaces friendly messages', async () => {
  const calls = []
  const okData = { chat_token: 'tok-1', user: { id: 'u1' }, room: { id: 'r1' } }

  // 1. Transient 500 followed by 200 succeeds cleanly with cold-boot-safe timeout
  let attempt = 0
  const data = await executeAuthSubmission(
    async (endpoint, opts) => {
      calls.push({ endpoint, timeoutMs: opts.timeoutMs })
      attempt += 1
      if (attempt === 1) {
        return {
          ok: false,
          status: 500,
          json: async () => ({ success: false, message: 'Internal server error' }),
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: okData }),
      }
    },
    '/chat/auth/login',
    { identifier: 'jaydev', password: 'secret' },
    'Login failed',
    { retryOnTransient: true, retryDelayMs: 0 }
  )
  assert.deepEqual(data, okData)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].timeoutMs, AUTH_REQUEST_TIMEOUT_MS)

  // 2. Transient timeout followed by 200 succeeds cleanly
  let timeoutAttempt = 0
  const dataAfterTimeout = await executeAuthSubmission(
    async () => {
      timeoutAttempt += 1
      if (timeoutAttempt === 1) throw createTimeoutError()
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: okData }),
      }
    },
    '/chat/auth/login',
    { identifier: 'jaydev', password: 'secret' },
    'Login failed',
    { retryOnTransient: true, retryDelayMs: 0 }
  )
  assert.deepEqual(dataAfterTimeout, okData)
  assert.equal(timeoutAttempt, 2)

  // 3. 401 Invalid credentials NEVER retries and preserves server message
  let authCalls = 0
  await assert.rejects(
    () =>
      executeAuthSubmission(
        async () => {
          authCalls += 1
          return {
            ok: false,
            status: 401,
            json: async () => ({ success: false, message: 'Invalid credentials' }),
          }
        },
        '/chat/auth/login',
        { identifier: 'jaydev', password: 'wrong' },
        'Login failed',
        { retryOnTransient: true, retryDelayMs: 0 }
      ),
    (err) => err.message === 'Invalid credentials' && err.status === 401
  )
  assert.equal(authCalls, 1)

  // 4. Non-JSON 502 HTML gateway response on non-retried register surfaces clean busy message (never retries)
  let registerCalls = 0
  await assert.rejects(
    () =>
      executeAuthSubmission(
        async () => {
          registerCalls += 1
          return {
            ok: false,
            status: 502,
            json: async () => {
              throw new SyntaxError('Unexpected token <')
            },
          }
        },
        '/chat/auth/register',
        { username: 'jaydev' },
        'Registration failed',
        { retryOnTransient: false, retryDelayMs: 0 }
      ),
    (err) => err.message === SERVER_BUSY_ERROR_MESSAGE
  )
  assert.equal(registerCalls, 1)
})
