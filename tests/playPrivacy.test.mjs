import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { installDomShims, loadVirtualJsxModule } from './helpers/renderReact.mjs'

test('Android cannot reuse a phonebook grant across accounts or send after a session change', async t => {
  const { win } = installDomShims(t)
  const core = createRequire(import.meta.url)('@capacitor/core')
  win.Capacitor = core.Capacitor
  t.mock.method(core.Capacitor, 'isNativePlatform', () => true)
  let reads = 0
  let duringRead
  const contacts = {
    checkPermission: async () => ({ state: 'granted', granted: true }),
    getContacts: async () => {
      reads++
      duringRead?.()
      return { contacts: [{ phone: '9876500000', name: 'Fixture' }] }
    },
  }
  t.mock.method(core, 'registerPlugin', name => name === 'Contacts' ? contacts : {})
  const { useChatStore: store, setContactSyncEnabled, supabase } = await loadVirtualJsxModule(`
    export { useChatStore } from './src/store/useChatStore'
    export { setContactSyncEnabled } from './src/utils/contactSyncConsent'
    export { supabase } from './src/utils/supabaseClient'
  `, 'phonebook-choice')
  t.after(() => supabase?.auth?.stopAutoRefresh?.())
  const accounts = id => store.setState({ chatUser: { id }, chatToken: 'fixture', contactsSyncing: false })
  accounts(1)
  const posts = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/contacts/sync')) posts.push(JSON.parse(options.body).contacts.length)
    return Response.json({ success: true, data: {} })
  })
  const { syncDeviceContacts } = store.getState()
  await syncDeviceContacts()
  await syncDeviceContacts({ requestPermission: true })
  assert.equal(reads, 0)
  setContactSyncEnabled(1, true)
  assert.equal((await syncDeviceContacts()).success, true)
  accounts(2)
  await syncDeviceContacts()
  assert.equal(reads, 1)
  setContactSyncEnabled(2, true)
  duringRead = () => accounts(3)
  assert.equal((await syncDeviceContacts()).cancelled, true)
  assert.deepEqual(posts, [1])
  await syncDeviceContacts({ manualContacts: [] })
  assert.deepEqual(posts, [1, 0])
})

test('reporting a message works with the existing moderation endpoint and handles a failed response', async t => {
  installDomShims(t)
  const { useChatStore: store, supabase } = await loadVirtualJsxModule(`
    export { useChatStore } from './src/store/useChatStore'
    export { supabase } from './src/utils/supabaseClient'
  `, 'message-report')
  t.after(() => supabase?.auth?.stopAutoRefresh?.())
  store.setState({ chatUser: { id: 1 }, chatToken: 'fixture' })
  const reports = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/reports')) reports.push(JSON.parse(options.body))
    return Response.json({ success: reports.length > 1 })
  })
  const request = { userId: 2, roomId: 3, messageId: 4, reason: 'child_safety', details: 'Review', message: 'Private' }
  assert.equal(await store.getState().reportUser(request), false)
  assert.equal(await store.getState().reportUser(request), true)
  assert.deepEqual(reports[0], { reported_user_id: 2, room_id: 3, reason: 'other', details: '[CHILD SAFETY] [Message #4] Review' })
})
