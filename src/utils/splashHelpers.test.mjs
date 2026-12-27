import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SPLASH_EXIT_DURATION_MS,
  SPLASH_MAX_HOLD_MS,
  SPLASH_MIN_DURATION_MS,
  resolveSplashStatusText,
  shouldBypassSplashDelay,
} from './splashHelpers.js'

test('splash timing constants stay readiness-driven, fast, and bounded', () => {
  assert.ok(SPLASH_MIN_DURATION_MS >= 0 && SPLASH_MIN_DURATION_MS <= 300)
  assert.ok(SPLASH_MAX_HOLD_MS >= SPLASH_MIN_DURATION_MS && SPLASH_MAX_HOLD_MS <= 3000)
  assert.ok(SPLASH_EXIT_DURATION_MS >= 100 && SPLASH_EXIT_DURATION_MS <= 300)
})

test('shouldBypassSplashDelay immediately bypasses active calls, reduced motion, and doc routes', () => {
  assert.equal(shouldBypassSplashDelay({ isActiveCall: true, pathname: '/chat' }), true)
  assert.equal(shouldBypassSplashDelay({ prefersReducedMotion: true, pathname: '/chat' }), true)
  assert.equal(shouldBypassSplashDelay({ pathname: '/chat', search: '?action=answer' }), true)
  assert.equal(shouldBypassSplashDelay({ pathname: '/login', search: '?code=abc&state=xyz' }), true)
  assert.equal(shouldBypassSplashDelay({ pathname: '/login', search: '?google_ticket=tok' }), true)
  assert.equal(shouldBypassSplashDelay({ pathname: '/privacy' }), true)
  assert.equal(shouldBypassSplashDelay({ pathname: '/terms' }), true)
  assert.equal(shouldBypassSplashDelay({ pathname: '/support' }), true)

  assert.equal(shouldBypassSplashDelay({ pathname: '/' }), false)
  assert.equal(shouldBypassSplashDelay({ pathname: '/login' }), false)
  assert.equal(shouldBypassSplashDelay({ pathname: '/chat' }), false)
  assert.equal(shouldBypassSplashDelay({ pathname: '/chat/invite', search: '?ref=jay' }), false)
})

test('resolveSplashStatusText reflects hydration, reconnect, and platform context', () => {
  assert.equal(resolveSplashStatusText({ sessionReconnectPending: true }), 'Reconnecting securely')
  assert.equal(resolveSplashStatusText({ authHydrating: true }), 'Securing your session')
  assert.equal(resolveSplashStatusText({ isNative: true }), 'Private & Instant')
  assert.equal(resolveSplashStatusText({ isNative: false }), 'Private Messenger')
})
