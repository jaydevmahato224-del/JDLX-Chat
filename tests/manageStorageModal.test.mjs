import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { installDomShims, loadJsxModule, renderComponent } from './helpers/renderReact.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

test('ManageStorageModal renders WhatsApp-style storage overview, filters, chats list, and protection notice in light/dark and APK/PWA modes', async (t) => {
  installDomShims(t, { isDark: true })
  const { default: ManageStorageModal } = await loadJsxModule('src/components/ManageStorageModal.jsx')

  const darkApkHtml = renderComponent(ManageStorageModal, {
    open: true,
    presence: { mounted: true, isClosing: false },
    dialogRef: { current: null },
    isLight: false,
    isNative: true,
    uid: 7,
    identity: { userId: '7', privateKey: {} },
    conversations: [
      { id: 10, contact_name: 'Ravi', is_group: false },
      { id: 20, contact_name: 'Friends Group', is_group: true },
    ],
    downloadDestination: 'app',
    onChangeDownloadDestination: () => {},
    onClearChat: () => {},
    requestConfirm: () => {},
    onClose: () => {},
  })

  assert.match(darkApkHtml, /Manage Storage/)
  assert.match(darkApkHtml, /Android APK/)
  assert.match(darkApkHtml, /Used by JDLX Chat/)
  assert.match(darkApkHtml, /App &amp; Media Cache/)
  assert.match(darkApkHtml, /Review &amp; Delete Media/)
  assert.match(darkApkHtml, /Larger than 1 MB/)
  assert.match(darkApkHtml, /App-Only/)
  assert.match(darkApkHtml, /E2EE identity keys, Recovery PIN backups/)

  const lightPwaHtml = renderComponent(ManageStorageModal, {
    open: true,
    presence: { mounted: true, isClosing: false },
    dialogRef: { current: null },
    isLight: true,
    isNative: false,
    uid: 7,
    identity: { userId: '7', privateKey: {} },
    conversations: [{ id: 10, contact_name: 'Ravi', is_group: false }],
    downloadDestination: 'gallery',
    onChangeDownloadDestination: () => {},
    onClearChat: () => {},
    requestConfirm: () => {},
    onClose: () => {},
  })

  assert.match(lightPwaHtml, /Web \/ PWA/)
  assert.match(lightPwaHtml, /bg-white border-slate-200 text-slate-900/)
  assert.doesNotMatch(lightPwaHtml, /App-Only \(/)
})

test('ProfileSettingsModal exposes Storage & Data Manage Storage entry while ChatConversation wires ManageStorageModal cleanly', async (t) => {
  installDomShims(t, { isDark: false })
  const { default: ProfileSettingsModal } = await loadJsxModule('src/components/ProfileSettingsModal.jsx')

  const settingsHtml = renderComponent(ProfileSettingsModal, {
    presence: { mounted: true, isClosing: false },
    dialogRef: { current: null },
    isLight: true,
    screenSecurity: { blurActive: false },
    profileTab: 'settings',
    setProfileTab: () => {},
    onClose: () => {},
    chatUser: { id: 42, name: 'Jaydev', username: 'jaydev' },
    avatarFileInputRef: { current: null },
    editName: 'Jaydev',
    setEditName: () => {},
    editUsername: 'jaydev',
    setEditUsername: () => {},
    editBio: '',
    setEditBio: () => {},
    editGender: '',
    setEditGender: () => {},
    onSaveProfile: () => {},
    chatTheme: 'light',
    resolvedChatTheme: 'light',
    setChatTheme: () => {},
    enterToSend: true,
    onToggleEnterToSend: () => {},
    chatSounds: true,
    onToggleChatSounds: () => {},
    showDoodle: true,
    onToggleDoodle: () => {},
    onOpenWallpapers: () => {},
    featureFlags: { mood_connect: true, reconnect_mvp: true, our_memories: true, secret_capsule: true },
    reconnectSettings: { enabled: true },
    onOpenMoodConnect: () => {},
    onOpenMemories: () => {},
    onOpenCapsule: () => {},
    fullScreenCallUi: false,
    onToggleFullScreenCallUi: () => {},
    showNotificationPreview: true,
    onToggleNotificationPreview: () => {},
    pushUiState: { status: 'active', shortLabel: 'Active', headline: 'Enabled' },
    onEnablePush: () => {},
    onOpenNotificationSettings: () => {},
    downloadDestination: 'gallery',
    onChangeDownloadDestination: () => {},
    storageSummary: '12.5 MB used · 4 files',
    onOpenManageStorage: () => {},
    isPwaInstalled: true,
    onNavigateAbout: () => {},
    onNavigateSupport: () => {},
    onLogout: () => {},
    onNavigateDeleteAccount: () => {},
    ghostSettings: {},
    chatSessions: [],
    formatSessionTime: () => '',
    friends: [],
  })

  assert.match(settingsHtml, /Storage &amp; Data/)
  assert.match(settingsHtml, /Manage Storage/)
  assert.match(settingsHtml, /12\.5 MB used/)

  const conv = read('src/pages/ChatConversation.jsx')
  assert.match(conv, /import ManageStorageModal from '\.\.\/components\/ManageStorageModal'/)
  assert.match(conv, /<ManageStorageModal[\s\S]*onClearChat=\{/)
  assert.match(conv, /openClearConversationConfirm\(chat\.roomId/)
})
