import test from 'node:test'
import assert from 'node:assert/strict'
import { installDomShims, loadVirtualJsxModule } from './helpers/renderReact.mjs'

test('login and signup distinguish rejected input from temporary service failures', async t => {
  installDomShims(t)
  const { useChatStore, supabase } = await loadVirtualJsxModule(`
    export { useChatStore } from './src/store/useChatStore'
    export { supabase } from './src/utils/supabaseClient'
  `, 'login-store')
  t.after(() => supabase?.auth?.stopAutoRefresh?.())
  const { checkUsernameAvailability, loginWithPassword, registerWithPassword } = useChatStore.getState()

  await t.test('a taken or invalid handle blocks signup, an unavailable lookup does not', async t => {
    const answers = [
      () => Response.json({ available: false, message: 'Taken' }),
      () => Response.json({ success: false, available: false, message: 'Invalid handle' }),
      () => Response.json({ available: false }, { status: 429 }),
      () => new Response('Temporarily unavailable', { status: 503 }),
      () => { throw new TypeError('Failed to fetch') },
      () => Response.json({ available: true }),
    ]
    t.mock.method(globalThis, 'fetch', async () => answers.shift()())
    for (const expected of [false, false, null, null, null, true]) {
      const result = await checkUsernameAvailability('sample_user')
      assert.equal(result.available, expected)
      if (expected === null) assert.match(result.message, /check it when you submit/)
    }
  })

  await t.test('an incomplete login response leaves the form ready to retry', async t => {
    t.mock.method(globalThis, 'fetch', async () => Response.json({ success: true }))
    const result = await loginWithPassword('sample_user', 'test-only')
    assert.equal(result.success, false)
    assert.match(result.error, /Invalid sign-in response/)
    assert.equal(useChatStore.getState().loading, false)
    assert.ok(!useChatStore.getState().chatToken)
  })

  await t.test('registration reports a network failure without submitting a second time', async t => {
    const request = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch') })
    const result = await registerWithPassword({ username: 'sample_user' })
    assert.equal(result.success, false)
    assert.match(result.error, /Check your connection/)
    assert.equal(request.mock.callCount(), 1)
    assert.equal(useChatStore.getState().loading, false)
  })
})
