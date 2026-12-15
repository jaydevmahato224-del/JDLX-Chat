import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')

test('session reconnect auto-retry keeps firing while pending (interval, not one-shot timeout)', () => {
  // The pending boolean stays true across failed retries, so anything keyed
  // on its change (a single setTimeout in an effect) fires exactly once and
  // the reconnect screen never recovers on its own.
  assert.match(source, /setInterval\(tick, 5000\)/)
  assert.match(source, /clearInterval\(timer\)/)
  assert.match(source, /if \(!sessionReconnectPending \|\| chatToken\) return undefined/)
  // The old one-shot pattern must not be the retry mechanism.
  assert.equal(
    /const timer = setTimeout\(\(\) => \{\s*\n?\s*if \(typeof navigator[^}]*hydrateChatSession\(\)\s*\n?\s*\}, 5000\)/.test(source),
    false
  )
})
