import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'

test('Google OAuth uses replace() and chat exit never calls window.history.back()', () => {
  const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')

  const login = stripComments(readFileSync(new URL('../src/pages/ChatLogin.jsx', import.meta.url), 'utf8'))
  assert.match(login, /window\.location\.replace\(authUrl\)/)
  assert.doesNotMatch(login, /window\.location\.href\s*=\s*authUrl/)
  assert.match(login, /sessionStorage\.setItem\('jdlx_post_oauth_guard',\s*'1'\)/)
  assert.doesNotMatch(login, /window\.history\.replaceState\(\{\},/)

  const conv = stripComments(readFileSync(new URL('../src/pages/ChatConversation.jsx', import.meta.url), 'utf8'))
  assert.doesNotMatch(conv, /window\.history\.back\(\)/)
  assert.doesNotMatch(conv, /window\.history\.replaceState\(\{\},/)
  assert.match(conv, /jdlxOAuthGuard:\s*true/)
  assert.match(conv, /jdlxChatView:\s*'room'/)
  assert.match(conv, /jdlxChatView:\s*'list'/)
})
