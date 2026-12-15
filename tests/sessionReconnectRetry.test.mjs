import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')

test('session reconnect auto-retry keeps firing with capped backoff while pending', () => {
  // The pending boolean stays true across failed retries, so anything keyed
  // on its change (a single setTimeout in an effect) fires exactly once and
  // the reconnect screen never recovers on its own. Any fixed short interval
  // is also wrong: fast-failing bootstraps would burn the server's
  // chat_refresh budget (40 req / 300s per IP) and self-lock into 429s.
  // The scheduler must therefore re-arm itself with capped exponential backoff.
  assert.match(source, /Math\.min\(5000 \* 2 \*\* attempt, 30000\)/)
  assert.match(source, /setTimeout\(async \(\) => \{/)
  assert.match(source, /clearTimeout\(timer\)/)
  assert.match(source, /if \(!sessionReconnectPending \|\| chatToken\) return undefined/)
  // Attempt counter surfaces progress instead of a seemingly frozen screen.
  assert.match(source, /Still trying… \(attempt \{reconnectAttempt\}\)/)
  assert.match(source, /setReconnectAttempt\(attempt\)\s+if \(await hydrateChatSession\(\)\) return/)
  assert.match(source, /setReconnectAttempt\(0\)/)
  // Neither the dead one-shot pattern nor the fixed 5s hammer remains.
  assert.equal(source.includes('setInterval(tick, 5000)'), false)
  assert.equal(
    /const timer = setTimeout\(\(\) => \{\s*\n?\s*if \(typeof navigator[^}]*hydrateChatSession\(\)\s*\n?\s*\}, 5000\)/.test(source),
    false
  )
})
