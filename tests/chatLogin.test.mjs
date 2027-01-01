import test from 'node:test'
import assert from 'node:assert/strict'
import { installDomShims, loadVirtualJsxModule } from './helpers/renderReact.mjs'

test('login, signup and birthday updates use the authenticated chat session', async t => {
  const { win, localStorage } = installDomShims(t)
  const events = new EventTarget()
  for (const key of ['addEventListener', 'removeEventListener', 'dispatchEvent']) {
    win[key] = events[key].bind(events)
  }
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

  await t.test('a private birthday survives session renewal and sync without entering offline storage', async t => {
    const state = () => useChatStore.getState()
    const partial = { id: 42, name: 'Test' }
    const empty = { ...partial, date_of_birth: null }
    const birthday = { ...partial, date_of_birth: '2000-02-29' }
    const response = user => Response.json({ success: true, data: { user } })
    let remote = empty
    let saveResponse = partial
    let request
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      if (url.endsWith('/auth/session')) return response(remote)
      if (url.endsWith('/profile')) {
        request = JSON.parse(options.body)
        return response(saveResponse)
      }
      return Response.json({ success: true, data: {} })
    })
    state().setChatAuth('test-session', partial)
    const sync = () => state().syncChatProfile({ force: true })
    await sync()
    assert.equal(state().chatUser.date_of_birth, null)
    const edit = { date_of_birth: birthday.date_of_birth, parental_permission: true }
    for (saveResponse of [partial, empty, { ...partial, date_of_birth: '2000-01-01' }]) {
      assert.equal((await state().updateChatProfile(edit)).success, false)
      assert.equal(state().chatUser.date_of_birth, null)
    }
    saveResponse = birthday
    assert.equal((await state().updateChatProfile(edit)).success, true)
    assert.deepEqual(request, edit)
    assert.deepEqual(state().chatUser, birthday)
    // A rotation started before the birthday edit can still return the old row.
    win.dispatchEvent(new CustomEvent('jdlx:chat-token-refreshed', {
      detail: { chat_token: 'renewed', user: empty },
    }))
    assert.equal(state().chatToken, 'renewed')
    assert.equal(state().chatUser.date_of_birth, birthday.date_of_birth)
    remote = { ...partial, date_of_birth: '1999-10-23' }
    await sync()
    assert.equal(state().chatUser.date_of_birth, remote.date_of_birth)
    const cached = JSON.parse(localStorage.getItem('jdlx_chat_cached_user'))
    assert.equal(cached.id, partial.id)
    assert.equal(Object.hasOwn(cached, 'date_of_birth'), false)
    saveResponse = remote
    const incomplete = await state().updateChatProfile({ name: 'Updated', bio: 'Edited' })
    assert.equal(incomplete.success, false)
    assert.equal(state().chatUser.name, 'Test')
    saveResponse = { ...remote, name: 'Updated', bio: 'Edited', username: 'new_name' }
    assert.equal((await state().updateChatProfile({ name: 'Updated', bio: 'Edited', username: 'new_name' })).success, true)
    win.dispatchEvent(new CustomEvent('jdlx:chat-token-refreshed', {
      detail: { chat_token: 'renewed-again', user: { ...remote, username: 'old_name' } },
    }))
    assert.equal(state().chatUser.username, 'new_name')
    assert.equal(state().chatUser.bio, 'Edited')
    assert.equal(JSON.parse(localStorage.getItem('jdlx_chat_cached_user')).name, 'Updated')
    const lateSave = state().updateChatProfile(edit)
    assert.equal(state().loading, true)
    state().chatLogout(false, 'local')
    assert.equal((await lateSave).success, false)
    assert.equal(state().loading, false)
    assert.equal(state().chatUser, null)
  })
})
