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

test('explicit refresh failures do not leave zombie sessions, false logouts, or stuck reconnects', () => {
  const apiFetch = readFileSync(new URL('../src/utils/apiFetch.js', import.meta.url), 'utf8')
  const callNative = readFileSync(new URL('../src/utils/callNative.js', import.meta.url), 'utf8')
  const store = readFileSync(new URL('../src/store/useChatStore.js', import.meta.url), 'utf8')
  const javaPlugin = readFileSync(
    new URL('../android/app/src/main/java/in/jdlxmobile/chat/CallBridgePlugin.java', import.meta.url),
    'utf8'
  )
  const replyReceiver = readFileSync(
    new URL('../android/app/src/main/java/in/jdlxmobile/chat/ChatReplyReceiver.java', import.meta.url),
    'utf8'
  )

  // apiFetch must dispatch jdlx:chat-session-expired after refreshChatToken() clears memoryAccountId to null.
  assert.match(apiFetch, /if \(memoryAccountId !== null && memoryAccountId !== requestAccountId\) return response/)
  assert.doesNotMatch(apiFetch, /if \(refreshResult\?\.isExplicitAuthFailure\) \{\s*if \(requestAccountId !== memoryAccountId\)/)

  // Native bootstrap delegates reading KeyStore to refreshChatToken(null, ...) so concurrent rotation swap-retry works.
  assert.match(apiFetch, /if \(nativeRefresh\) \{[\s\S]{0,220}refreshChatToken\(null, \{ bootstrap: true \}\)/)
  assert.match(callNative, /export async function readNativeRefreshTokenOrThrow\(\)/)
  assert.match(apiFetch, /readNativeRefreshTokenOrThrow\(\)/)
  assert.match(apiFetch, /setMemoryChatToken\(data\.chat_token, data\.user\?\.id \?\? memoryAccountId\)/)

  // Store stops falling through to bootstrapChatSession after apiFetch explicitly wiped the session.
  assert.match(store, /if \(res\.status === 401 && !getMemoryChatToken\(\) && !hasStoredChatSessionHint\(\)\)/)

  // Native KeyStore decrypt failure rejects instead of resolving null (avoids destructive token-less 400).
  assert.match(javaPlugin, /if \(stored != null && !stored\.isEmpty\(\) && token == null\) \{\s*call\.reject\(/)
  assert.match(javaPlugin, /static boolean saveStoredRefreshToken\(/)

  // Android Direct Reply uses the same 30s refresh read timeout as JS so committed rotations are not dropped.
  assert.match(replyReceiver, /setConnectTimeout\(15000\);\s*connection\.setReadTimeout\(30000\);/)
})
