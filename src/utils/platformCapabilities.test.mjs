import assert from 'node:assert/strict'
import test from 'node:test'
import { IOS_THEME_LOCK_NOTICE, isIOSDevice } from './iosPlatformHelpers.js'

test('isIOSDevice matches iPhone, iPad, iPod, and touch iPadOS Safari only', () => {
  assert.equal(isIOSDevice({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 }), true)
  assert.equal(isIOSDevice({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X)', platform: 'iPad', maxTouchPoints: 5 }), true)
  assert.equal(isIOSDevice({ userAgent: 'Mozilla/5.0 (iPod touch; CPU iPhone OS 15_0 like Mac OS X)', platform: 'iPod', maxTouchPoints: 5 }), true)
  assert.equal(isIOSDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 }), true)

  // Android web / Android APK / Desktop macOS / Linux / Windows MUST stay false
  assert.equal(isIOSDevice({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0', platform: 'Linux armv81', maxTouchPoints: 5 }), false)
  assert.equal(isIOSDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36', platform: 'MacIntel', maxTouchPoints: 0 }), false)
  assert.equal(isIOSDevice({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', platform: 'Win32', maxTouchPoints: 0 }), false)
  assert.equal(isIOSDevice({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', platform: 'Linux x86_64', maxTouchPoints: 0 }), false)
  assert.equal(isIOSDevice(null), false)
})

test('IOS_THEME_LOCK_NOTICE exposes non-empty UI strings', () => {
  assert.ok(IOS_THEME_LOCK_NOTICE.eyebrow)
  assert.ok(IOS_THEME_LOCK_NOTICE.title)
  assert.ok(IOS_THEME_LOCK_NOTICE.message)
  assert.ok(IOS_THEME_LOCK_NOTICE.detail)
})
