import assert from 'node:assert/strict'
import test from 'node:test'
import { inspectUrlLocally, splitTextWithUrls } from './privacyShield.js'

test('splitTextWithUrls separates URLs and trailing punctuation cleanly', () => {
  const segs = splitTextWithUrls('Check https://example.com/path?a=1, and let me know!')
  assert.deepEqual(segs, [
    { type: 'text', value: 'Check ' },
    { type: 'url', value: 'https://example.com/path?a=1' },
    { type: 'text', value: ', and let me know!' },
  ])
})

test('inspectUrlLocally flags shorteners, IP URLs, and spoofed brand links without claiming safe', () => {
  const shortRes = inspectUrlLocally('https://bit.ly/3xTest')
  assert.equal(shortRes.is_shortened, true)
  assert.equal(shortRes.risk_level, 'caution')
  assert.match(shortRes.caution_notice, /100% safe/i)

  const ipRes = inspectUrlLocally('http://192.168.1.50/verify')
  assert.equal(ipRes.risk_level, 'high')

  const spoofRes = inspectUrlLocally('https://jdlx-login-verify.xyz/auth')
  assert.equal(spoofRes.risk_level, 'high')

  const normalRes = inspectUrlLocally('https://developer.mozilla.org/en-US/')
  assert.equal(normalRes.risk_level, 'unverified')
  assert.match(normalRes.caution_notice, /100% safe/i)

  assert.equal(inspectUrlLocally('https://jdlx-chat.vercel.app/chat/login').risk_level, 'unverified')
  assert.equal(inspectUrlLocally('https://another-jdlx-chat.vercel.app/chat/login').risk_level, 'high')
})
