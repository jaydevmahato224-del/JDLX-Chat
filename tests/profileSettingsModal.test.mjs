import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { installDomShims, loadJsxModule, loadVirtualJsxModule, renderComponent } from './helpers/renderReact.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

function installMockIdb() {
  const store = new Map()
  const makeReq = (fn) => {
    const req = { result: null, onsuccess: null, onerror: null, onupgradeneeded: null }
    queueMicrotask(() => {
      try {
        fn(req)
      } catch (err) {
        if (req.onerror) req.onerror(err)
      }
    })
    return req
  }
  const prevIdb = globalThis.indexedDB
  globalThis.indexedDB = {
    open() {
      const req = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore() {},
          close() {},
          transaction() {
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore() {
                return {
                  get: (k) => makeReq((r) => {
                    r.result = store.get(k)
                    r.onsuccess?.()
                    tx.oncomplete?.()
                  }),
                  put: (v) => makeReq((r) => {
                    store.set(v.userId, v)
                    r.result = v.userId
                    r.onsuccess?.()
                    tx.oncomplete?.()
                  }),
                  delete: (k) => makeReq((r) => {
                    store.delete(k)
                    r.onsuccess?.()
                    tx.oncomplete?.()
                  }),
                }
              },
            }
            return tx
          },
        },
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      }
      queueMicrotask(() => {
        req.onupgradeneeded?.()
        req.onsuccess?.()
      })
      return req
    },
  }
  return { store, restore: () => { globalThis.indexedDB = prevIdb } }
}

function baseProfileProps(overrides = {}) {
  return {
    presence: { mounted: true, isClosing: false },
    dialogRef: { current: null },
    isLight: true,
    screenSecurity: { blurActive: false, setStealthEnabled() {}, setQuitEnabled() {} },
    profileTab: 'profile',
    setProfileTab: () => {},
    onClose: () => {},
    chatUser: { id: 42, name: 'Jaydev', username: 'jaydev', has_key_backup: false },
    avatarFileInputRef: { current: null },
    isUploadingAvatar: false,
    onAvatarSelect: () => {},
    onOpenAvatarLightbox: () => {},
    onRemoveAvatar: () => {},
    editName: 'Jaydev',
    setEditName: () => {},
    editUsername: 'jaydev',
    setEditUsername: () => {},
    usernameError: '',
    setUsernameError: () => {},
    editBio: 'Available',
    setEditBio: () => {},
    editGender: '',
    setEditGender: () => {},
    isSavingProfile: false,
    onSaveProfile: (e) => e?.preventDefault?.(),
    blockedUsers: [],
    blockedUsersLoading: false,
    unblockingUserId: null,
    onRefreshBlockedUsers: () => {},
    onUnblockUser: () => {},
    chatTheme: 'light',
    resolvedChatTheme: 'light',
    setChatTheme: () => {},
    isIOS: false,
    onOpenIosThemeAlert: () => {},
    enterToSend: true,
    onToggleEnterToSend: () => {},
    chatSounds: true,
    onToggleChatSounds: () => {},
    showDoodle: true,
    onToggleDoodle: () => {},
    activeConversation: null,
    activeWallpaperPreset: 'default',
    onOpenWallpapers: () => {},
    featureFlags: { mood_connect: true, reconnect_mvp: true, our_memories: true, secret_capsule: true },
    myMood: null,
    onOpenMoodConnect: () => {},
    reconnectSettings: { enabled: true },
    memoriesStats: { count: 0 },
    onOpenMemories: () => {},
    activeRoomId: 9,
    activeChatDisplayName: 'Ravi',
    onOpenCapsule: () => {},
    fullScreenCallUi: false,
    onToggleFullScreenCallUi: () => {},
    isNative: false,
    appPermissions: {},
    requestingPermAlias: '',
    onRequestPermission: () => {},
    onOpenNativeAppSettings: () => {},
    onOpenFullScreenSettings: () => {},
    showNotificationPreview: true,
    onToggleNotificationPreview: () => {},
    pushUiState: { status: 'subscribed', subscribed: true },
    onEnablePush: () => {},
    onOpenNotificationSettings: () => {},
    downloadDestination: 'private',
    onChangeDownloadDestination: () => {},
    isPwaInstalled: false,
    onTriggerPwaInstall: () => {},
    onNavigateAbout: () => {},
    onNavigateSupport: () => {},
    onLogout: () => {},
    onNavigateDeleteAccount: () => {},
    ghostSettings: {},
    onOpenGhostMode: () => {},
    stealthMode: false,
    onToggleStealthMode: () => {},
    quitMode: false,
    onToggleQuitMode: () => {},
    appLockEnabled: false,
    onToggleAppLock: () => {},
    onChangeAppLockPin: () => {},
    appLockBiometricAvailable: false,
    appLockBiometricEnabled: false,
    onToggleAppLockBiometric: () => {},
    identityPublicKey: 'pub-key',
    onCopyPublicKey: () => {},
    hasRecoveryPin: false,
    onOpenRecoverySetup: () => {},
    chatSessions: [],
    onRevokeSession: () => {},
    onRevokeOtherSessions: () => {},
    formatSessionTime: () => 'Just now',
    onNavigateChangePassword: () => {},
    friends: [],
    onOpenAddFriends: () => {},
    onStartDirectChat: () => {},
    ...overrides,
  }
}

test('ProfileSettingsModal renders all 3 tabs, collapsed Advanced sections, Reconnect read-only status, and PIN state', async (t) => {
  installDomShims(t, { isDark: false })
  const { default: ProfileSettingsModal } = await loadJsxModule('src/components/ProfileSettingsModal.jsx')

  // Profile tab
  const profileHtml = renderComponent(
    ProfileSettingsModal,
    baseProfileProps({
      profileTab: 'profile',
      editGender: 'male',
      blockedUsers: [{ id: 88, name: 'Blocked Contact', username: 'blocked_one' }],
    }),
  )
  assert.match(profileHtml, /Profile &amp; Settings/)
  assert.match(profileHtml, /Jaydev/)
  assert.match(profileHtml, /Protected by JDLX Security Engine/)
  assert.match(profileHtml, /jdlx-privacy-sensitive/)
  assert.match(profileHtml, /aria-expanded="false"[^>]*aria-label="Edit gender"/)
  assert.match(profileHtml, />Male</)
  assert.doesNotMatch(profileHtml, />Female</)
  assert.match(profileHtml, /Blocked Users/)
  assert.match(profileHtml, />1 blocked</)
  assert.match(profileHtml, /aria-expanded="false"[^>]*aria-label="Manage blocked users"/)

  // Settings tab: JDLX Reconnect reflects Active/Paused read-only (no Admin Only or edit trigger) & collapsed Advanced
  const settingsActive = renderComponent(
    ProfileSettingsModal,
    baseProfileProps({ profileTab: 'settings', reconnectSettings: { enabled: true } }),
  )
  assert.match(settingsActive, /JDLX Reconnect/)
  assert.match(settingsActive, />Active</)
  assert.doesNotMatch(settingsActive, /Admin Only/)
  assert.match(settingsActive, /aria-expanded="false"/)
  assert.doesNotMatch(settingsActive, /Full-Screen Incoming Call UI/)

  const settingsPaused = renderComponent(
    ProfileSettingsModal,
    baseProfileProps({ profileTab: 'settings', reconnectSettings: { enabled: false } }),
  )
  assert.match(settingsPaused, />Paused</)

  // Security tab: unconfigured PIN -> "Set PIN", configured PIN -> "Configured" badge + "Change PIN"
  const secUnset = renderComponent(
    ProfileSettingsModal,
    baseProfileProps({ profileTab: 'security', hasRecoveryPin: false, chatUser: { id: 42, has_key_backup: false } }),
  )
  assert.match(secUnset, />Set PIN</)
  assert.doesNotMatch(secUnset, />Configured</)
  assert.match(secUnset, /aria-expanded="false"/)

  const secConfiguredViaBackup = renderComponent(
    ProfileSettingsModal,
    baseProfileProps({ profileTab: 'security', hasRecoveryPin: false, chatUser: { id: 42, has_key_backup: true } }),
  )
  assert.match(secConfiguredViaBackup, />Configured</)
  assert.match(secConfiguredViaBackup, />Change PIN</)
})

test('RecoveryPinModal renders setup vs change PIN mode cleanly and end-to-end WebCrypto PIN rotation works', async (t) => {
  installDomShims(t, { isDark: true })
  const idb = installMockIdb()
  const prevFetch = globalThis.fetch
  t.after(() => {
    idb.restore()
    globalThis.fetch = prevFetch
  })

  const { RecoveryPinModal, useChatStore, supabase } = await loadVirtualJsxModule(
    `
      import RecoveryPinModal from './src/components/RecoveryPinModal.jsx';
      import { useChatStore } from './src/store/useChatStore.js';
      import { supabase } from './src/utils/supabaseClient.js';
      export { RecoveryPinModal, useChatStore, supabase };
    `,
    'recovery-pin-modal+store',
  )
  t.after(() => {
    try { supabase?.auth?.dispose?.() } catch {}
    try { supabase?.auth?.stopAutoRefresh?.() } catch {}
  })

  let serverBackup = null
  let serverPubKey = null
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url)
    if (target.endsWith('/chat/keys/backup')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            success: true,
            data: { has_backup: Boolean(serverBackup), identity_backup: serverBackup },
          }
        },
      }
    }
    if (target.endsWith('/chat/keys') && init.method === 'POST') {
      const body = JSON.parse(init.body)
      serverPubKey = body.public_key
      serverBackup = body.identity_backup
      return {
        ok: true,
        status: 200,
        async json() {
          return { success: true, data: { has_backup: true } }
        },
      }
    }
    if (target.includes('/chat/encryption/rooms')) {
      return { ok: true, status: 200, async json() { return { success: true, data: { rooms: [] } } } }
    }
    if (target.includes('/chat/conversations')) {
      return { ok: true, status: 200, async json() { return { success: true, data: [] } } }
    }
    return { ok: true, status: 200, async json() { return { success: true, data: {} } } }
  }

  // 1) Initial setup UI renders without current PIN input
  useChatStore.setState({
    chatToken: 'tok-e2ee-1',
    chatUser: { id: 88, has_key_backup: false },
    identityKeypair: null,
    identityHasBackup: false,
    identityNeedsPassphrase: false,
    resolvedChatTheme: 'dark',
  })
  const setupHtml = renderComponent(RecoveryPinModal, { initialMode: 'setup' })
  assert.match(setupHtml, /bg-\[#0f1114\]/)
  assert.match(setupHtml, /Protect your chat backup/)
  assert.match(setupHtml, />Save PIN</)
  assert.doesNotMatch(setupHtml, /Current Recovery PIN/)

  // Weak sequential PIN is rejected cleanly before creating/uploading a key
  const weakRes = await useChatStore.getState().saveRecoveryPin('123456')
  assert.equal(weakRes.success, false)
  assert.match(weakRes.error, /at least 8 digits|stronger Recovery PIN/i)

  // 2) Initial setup via WebCrypto store method saves encrypted backup.
  // The identity created BEFORE the first PIN (via initE2EE) must be the exact
  // key that gets backed up/published — first PIN setup must never rotate it.
  await useChatStore.getState().initE2EE(88)
  const pubKeyBeforePin = useChatStore.getState().identityPublicKey
  assert.ok(pubKeyBeforePin, 'identity public key exists before first PIN setup')
  const setRes = await useChatStore.getState().saveRecoveryPin('48291736')
  assert.equal(setRes.success, true, setRes.error)
  assert.ok(serverBackup, 'server received encrypted backup')
  assert.ok(serverPubKey, 'server received public key')
  const originalPubKey = serverPubKey
  assert.equal(originalPubKey, pubKeyBeforePin, 'first PIN setup preserved the existing identity')

  // 3) Re-render RecoveryPinModal after PIN exists: must require Current Recovery PIN & show Update PIN
  const changeHtml = renderComponent(RecoveryPinModal, { initialMode: 'setup' })
  assert.match(changeHtml, /bg-\[#0f1114\]/)
  assert.match(changeHtml, /Update Recovery PIN/)
  assert.match(changeHtml, /aria-label="Current Recovery PIN"/)
  assert.match(changeHtml, /placeholder="New Recovery PIN \(min 8 digits\)"/)
  assert.match(changeHtml, />Update PIN</)

  // 4) Wrong current PIN fails cleanly without overwriting server backup
  const prevBackup = serverBackup
  const wrongCur = await useChatStore.getState().saveRecoveryPin('73916420', '99999999')
  assert.equal(wrongCur.success, false)
  assert.match(wrongCur.error, /incorrect/i)
  assert.equal(serverBackup, prevBackup)

  // 5) Correct current PIN updates backup while keeping the EXACT same E2EE public key
  const changed = await useChatStore.getState().saveRecoveryPin('73916420', '48291736')
  assert.equal(changed.success, true, changed.error)
  assert.notEqual(serverBackup, prevBackup)
  assert.equal(serverPubKey, originalPubKey)

  // 6) Simulate cleared device: old PIN rejected, new PIN unlocks and restores the identical public key
  idb.store.clear()
  useChatStore.setState({ identityKeypair: null, identityNeedsPassphrase: true, resolvedChatTheme: 'light' })
  const unlockHtml = renderComponent(RecoveryPinModal, { initialMode: 'unlock' })
  assert.match(unlockHtml, /bg-white text-slate-900/)
  assert.match(unlockHtml, /Unlock your chats/)
  assert.match(unlockHtml, />Unlock chats</)
  const oldUnlock = await useChatStore.getState().unlockWithRecoveryPin('48291736')
  assert.equal(oldUnlock.success, false)
  const newUnlock = await useChatStore.getState().unlockWithRecoveryPin('73916420')
  assert.equal(newUnlock.success, true, newUnlock.error)
  assert.equal(useChatStore.getState().identityPublicKey, originalPubKey)
  assert.equal(useChatStore.getState().identityNeedsPassphrase, false)
})

test('ChatConversation removes direct ReconnectModal user controls and renders ProfileSettingsModal handlers', () => {
  const conv = read('src/pages/ChatConversation.jsx')
  assert.match(conv, /import ProfileSettingsModal from '\.\.\/components\/ProfileSettingsModal'/)
  assert.match(conv, /<ProfileSettingsModal[\s\S]*hasRecoveryPin=\{hasRecoveryPin\}/)
  assert.match(conv, /<ProfileSettingsModal[\s\S]*blockedUsers=\{blockedUsers\}/)
  assert.match(conv, /onRefreshBlockedUsers=\{\(\) => fetchBlockedUsers\(\)\}/)
  assert.match(conv, /onUnblockUser=\{\(blocked\) =>/)
  assert.match(conv, /onOpenRecoverySetup=\{/)
  assert.doesNotMatch(conv, /ReconnectModal/)
  assert.doesNotMatch(read('src/components/ReconnectSuggestionsCard.jsx'), /BellOff/)
})

test('useChatStore fetchBlockedUsers, blockUser, and unblockUser keep blockedUsers and conversation flags in sync with rollback', async (t) => {
  installDomShims(t, { isDark: true })
  const prevFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = prevFetch
  })

  const { useChatStore, supabase } = await loadVirtualJsxModule(
    `
      import { useChatStore } from './src/store/useChatStore.js';
      import { supabase } from './src/utils/supabaseClient.js';
      export { useChatStore, supabase };
    `,
    'blocked-users-store',
  )
  t.after(() => {
    try { supabase?.auth?.dispose?.() } catch {}
    try { supabase?.auth?.stopAutoRefresh?.() } catch {}
  })

  let serverBlocked = [
    { id: 101, name: 'Ravi', username: 'ravi', profile_image: null },
    { id: 999, name: 'JDLX Chat Team', username: 'jdlx_team', is_team_system: true },
  ]
  let failNextUnblock = false

  globalThis.fetch = async (url, init = {}) => {
    const target = String(url)
    const method = (init.method || 'GET').toUpperCase()
    if (target.endsWith('/chat/blocks') && method === 'GET') {
      return {
        ok: true,
        status: 200,
        async json() {
          return { success: true, data: serverBlocked }
        },
      }
    }
    if (target.endsWith('/chat/users/102/block') && method === 'POST') {
      serverBlocked = [
        { id: 102, name: 'Mantu', username: 'mantu', profile_image: null },
        ...serverBlocked,
      ]
      return { ok: true, status: 200, async json() { return { success: true } } }
    }
    if (target.endsWith('/chat/users/101/block') && method === 'DELETE') {
      if (failNextUnblock) {
        return {
          ok: false,
          status: 500,
          async json() { return { success: false, error: 'Server error' } },
        }
      }
      serverBlocked = serverBlocked.filter((u) => u.id !== 101)
      return { ok: true, status: 200, async json() { return { success: true } } }
    }
    return { ok: true, status: 200, async json() { return { success: true, data: {} } } }
  }

  useChatStore.setState({
    chatToken: 'tok-block-1',
    chatUser: { id: 1, name: 'Jaydev' },
    blockedUsers: [],
    conversations: [
      { id: 10, type: 'direct', other_user: { id: 101, name: 'Ravi' }, blocked_by_me: true },
      { id: 11, type: 'direct', other_user: { id: 102, name: 'Mantu' }, blocked_by_me: false },
    ],
    activeConversation: { id: 10, type: 'direct', other_user: { id: 101, name: 'Ravi' }, blocked_by_me: true },
  })

  await t.test('showing presence waits for the server and a failed save keeps it private', async () => {
    const fetchBefore = globalThis.fetch
    const { fetchConversations } = useChatStore.getState()
    useChatStore.setState({ fetchConversations: async () => {} })
    let visibilityChanges = 0
    const privateSettings = { hide_online_status: true, hide_read_receipts: true }
    useChatStore.setState({
      ghostSettings: privateSettings,
      _presenceVisibilityHandler: () => { visibilityChanges++ },
    })
    const request = Promise.withResolvers()
    globalThis.fetch = () => request.promise
    const save = useChatStore.getState().updateGhostSettings({ hide_online_status: false, hide_read_receipts: false })
    assert.deepEqual(useChatStore.getState().ghostSettings, privateSettings)
    request.resolve(Response.json({ success: false }, { status: 503 }))
    assert.equal((await save).success, false)
    assert.equal(visibilityChanges, 0)
    assert.deepEqual(useChatStore.getState().ghostSettings, privateSettings)
    const visible = { hide_online_status: false, hide_read_receipts: false }
    globalThis.fetch = async () => Response.json({ success: true, data: { settings: visible } })
    const saved = await useChatStore.getState().updateGhostSettings(visible)
    assert.ok(saved.success)
    assert.equal(visibilityChanges, 1)
    assert.deepEqual(useChatStore.getState().ghostSettings, visible)
    useChatStore.setState({ _presenceVisibilityHandler: null, fetchConversations })
    globalThis.fetch = fetchBefore
  })

  // 1) Fetch blocked users filters out official team_system account
  const list = await useChatStore.getState().fetchBlockedUsers()
  assert.equal(list.length, 1)
  assert.equal(list[0].id, 101)
  assert.equal(useChatStore.getState().blockedUsers.length, 1)

  // 2) Failed unblock rolls back both blockedUsers and blocked_by_me
  failNextUnblock = true
  const failOk = await useChatStore.getState().unblockUser(101)
  assert.equal(failOk, false)
  assert.equal(useChatStore.getState().blockedUsers.length, 1)
  assert.equal(useChatStore.getState().activeConversation.blocked_by_me, true)

  // 3) Successful unblock updates blockedUsers + conversation + activeConversation
  failNextUnblock = false
  const pending = Promise.withResolvers()
  const normalFetch = globalThis.fetch
  globalThis.fetch = () => pending.promise
  const late = useChatStore.getState().unblockUser(101)
  useChatStore.setState({
    activeConversation: { id: 12, other_user: { id: 204 } },
    conversations: [...useChatStore.getState().conversations, { id: 12, unread: 1 }],
  })
  pending.resolve(Response.json({ success: false }))
  assert.equal(await late, false)
  assert.equal(useChatStore.getState().activeConversation.id, 12)
  assert.equal(useChatStore.getState().conversations.at(-1).unread, 1)
  assert.equal(useChatStore.getState().blockedUsers[0].id, 101)
  useChatStore.setState({ activeConversation: useChatStore.getState().conversations[0] })
  const oldList = Promise.withResolvers()
  globalThis.fetch = () => oldList.promise
  const stale = useChatStore.getState().fetchBlockedUsers()
  globalThis.fetch = normalFetch
  const okUnblock = await useChatStore.getState().unblockUser(101)
  oldList.resolve(Response.json({ success: true, data: [{ id: 101 }] }))
  await stale
  assert.equal(okUnblock, true)
  assert.equal(useChatStore.getState().blockedUsers.length, 0)
  assert.equal(useChatStore.getState().activeConversation.blocked_by_me, false)
  assert.equal(useChatStore.getState().conversations.find((c) => c.id === 10).blocked_by_me, false)

  // 4) Block refreshes blockedUsers without breaking direct block flow
  const okBlock = await useChatStore.getState().blockUser(102)
  assert.equal(okBlock, true)
  assert.ok(useChatStore.getState().blockedUsers.some((u) => u.id === 102))
  assert.equal(useChatStore.getState().conversations.find((c) => c.id === 11).blocked_by_me, true)
})

test('profile drafts patch edited fields only, preserving late server updates and explicit clears', async () => {
  const { profileEditorValues, profileChanges, editProfileField, profileHandleError } =
    await loadJsxModule('src/utils/profileEdits.js')
  const before = profileEditorValues({ name: 'Sam', username: 'sam_01' })
  const remote = profileEditorValues({ name: 'Sam', username: 'sam_01', bio: 'Synced', gender: 'other' })
  let draft = editProfileField({}, before, 'name', '  New name  ')
  assert.deepEqual(profileChanges(draft, remote), { name: 'New name' })
  draft = editProfileField(draft, remote, 'bio', '')
  draft = editProfileField(draft, remote, 'name', 'Sam')
  assert.deepEqual(profileChanges(draft, remote), { bio: '' })
  for (const handle of ['', '_a_', '1234', 'jdlx_team', 'invalid.address', 'abc@gmail.com']) {
    assert.ok(profileHandleError(handle, 'sam_01'))
  }
  assert.equal(profileHandleError('', ''), null)
  assert.equal(profileHandleError('legacy', 'legacy'), null)
  assert.equal(profileHandleError('sam_02', 'sam_01'), null)
})

test('profile renders blocked list errors, accessible fields and unsaved actions', async t => {
  installDomShims(t)
  const { default: Modal } = await loadJsxModule('src/components/ProfileSettingsModal.jsx')
  const html = renderComponent(Modal, baseProfileProps({ blockedUsersError: true, hasProfileChanges: true }))
  assert.match(html, /Could not refresh contacts/)
  assert.doesNotMatch(html, /No blocked users right now|0 blocked/)
  assert.match(html, /Unsaved profile changes/)
  assert.match(html, /form="my-profile-details"/)
  assert.match(html, /for="profile-username"/)
  assert.match(html, /aria-label="Choose profile photo"/)
  const security = renderComponent(Modal, baseProfileProps({ profileTab: 'security' }))
  assert.match(security, /aria-pressed="true"/)
})
