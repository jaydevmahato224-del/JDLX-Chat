import assert from 'node:assert/strict'
import test from 'node:test'
import {
  LEGACY_REFRESH_KEY,
  LEGACY_TOKEN_KEY,
  LEGACY_USER_KEY,
  SESSION_HINT_KEY,
  consumeLegacyAuthFromStorage,
  hasSessionHintInStorage,
  isAuthSkipRetryEndpoint,
  isCookieAuthEndpoint,
  mapOAuthErrorMessage,
  parseOAuthCallbackParams,
  resolveChatRequestUrl,
  sanitizeUsernameInput,
  scrubAuthFromStorage,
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
  // Capacitor native and custom domains call API_BASE_URL directly
  assert.equal(
    resolveChatRequestUrl('/chat/auth/login', { apiBaseUrl: apiBase, hostname: 'localhost', isNative: true }),
    `${apiBase}/chat/auth/login`
  )
  assert.equal(
    resolveChatRequestUrl('/chat/auth/login', { apiBaseUrl: apiBase, hostname: 'chat.jdlxmobile.in', isNative: false }),
    `${apiBase}/chat/auth/login`
  )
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
})
