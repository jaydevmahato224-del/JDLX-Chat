import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

test('ProfileSettingsModal keeps 3-tab structure, grouped essential settings, and collapsed Advanced Settings sections', () => {
  const modal = read('src/components/ProfileSettingsModal.jsx')

  // 3 main tabs and core identity/security chrome preserved
  assert.match(modal, /id:\s*'profile'/)
  assert.match(modal, /id:\s*'settings'/)
  assert.match(modal, /id:\s*'security'/)
  assert.match(modal, /jdlx-privacy-sensitive/)
  assert.match(modal, /Protected by JDLX Security Engine/)
  assert.match(modal, /pauseBlurShield\(8000\)/)

  // Everyday JDLX features remain in Settings tab
  assert.match(modal, /Mood Connect/)
  assert.match(modal, /JDLX Reconnect/)
  assert.match(modal, /Our Memories/)
  assert.match(modal, /Secret Capsules/)

  // Both collapsible Advanced Settings accordions start collapsed and guard power controls
  assert.match(modal, /useState\(false\)\s*\n\s*const \[showAdvancedSecurity, setShowAdvancedSecurity\] = useState\(false\)/)
  assert.match(modal, /aria-expanded=\{isOpen\}/)

  // Settings -> Advanced Settings items
  assert.match(modal, /Full-Screen Incoming Call UI/)
  assert.match(modal, /Downloaded Media/)
  assert.match(modal, /App Permissions/)

  // Security -> Advanced Settings items
  assert.match(modal, /Stealth Anti-Screenshot Mask/)
  assert.match(modal, /Quit Mode/)
  assert.match(modal, /Device Identity Fingerprint/)
  assert.match(modal, /Active Devices &amp; Sessions/)

  // Essential security controls preserved
  assert.match(modal, /App Lock/)
  assert.match(modal, /Fingerprint Unlock/)
  assert.match(modal, /Ghost Mode/)
  assert.match(modal, /Recovery PIN/)
  assert.match(modal, /Log Out of JDLX Chat/)
  assert.match(modal, /Delete Account &amp; Data/)
})

test('ChatConversation wires ProfileSettingsModal with all profile, settings, and security handlers', () => {
  const conv = read('src/pages/ChatConversation.jsx')

  assert.match(conv, /import ProfileSettingsModal from '\.\.\/components\/ProfileSettingsModal'/)
  assert.match(conv, /<ProfileSettingsModal[\s\S]*onSaveProfile=\{handleSaveProfile\}/)
  assert.match(conv, /onToggleEnterToSend=\{handleToggleEnterToSend\}/)
  assert.match(conv, /onToggleChatSounds=\{handleToggleChatSounds\}/)
  assert.match(conv, /onToggleFullScreenCallUi=\{handleToggleFullScreenCallUi\}/)
  assert.match(conv, /onToggleAppLock=\{handleToggleAppLock\}/)
  assert.match(conv, /onToggleAppLockBiometric=\{handleToggleAppLockBiometric\}/)
  assert.match(conv, /onRevokeSession=\{revokeChatSession\}/)
  assert.match(conv, /onRevokeOtherSessions=\{revokeOtherChatSessions\}/)
  assert.match(conv, /onOpenRecoverySetup=\{/)
})
