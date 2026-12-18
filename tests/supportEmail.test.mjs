import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { DEFAULT_SUPPORT_EMAIL } from '../src/utils/chatWebsite.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

test('Default support email is jdlxofficial@gmail.com everywhere across web, legal pages, notifications, and security.txt', () => {
  assert.equal(DEFAULT_SUPPORT_EMAIL, 'jdlxofficial@gmail.com')

  const filesWithoutOldDefault = [
    'src/utils/chatWebsite.js',
    'src/store/useChatStore.js',
    'src/pages/SupportCenter.jsx',
    'src/pages/AccountDeletionPolicy.jsx',
    'src/pages/TermsAndConditions.jsx',
    'src/pages/PrivacyPolicy.jsx',
    'src/pages/ChildSafety.jsx',
    'src/pages/DeleteAccount.jsx',
    'src/pages/AboutApp.jsx',
    'admin-panel/src/AdminPanel.jsx',
    'public/.well-known/security.txt',
    'backend/chat_routes.py',
    'backend/notifications/notification_service.py',
  ]
  // local_admin/ is untracked (.git/info/exclude), so verify it when present locally without failing fresh CI clones.
  if (existsSync(join(root, 'local_admin/server.py'))) {
    filesWithoutOldDefault.push('local_admin/server.py')
  }

  for (const path of filesWithoutOldDefault) {
    const content = read(path)
    assert.doesNotMatch(content, /support@jdlxmobile\.in/, `${path} must not contain deprecated support@jdlxmobile.in`)
    assert.doesNotMatch(content, /admin@jdlxmobile\.in/, `${path} must not contain deprecated admin@jdlxmobile.in`)
  }

  assert.match(read('public/.well-known/security.txt'), /Contact: mailto:jdlxofficial@gmail\.com/)
  assert.match(read('backend/chat_routes.py'), /DEFAULT_SUPPORT_EMAIL = 'jdlxofficial@gmail\.com'/)
  assert.match(read('backend/database.py'), /WHERE key = 'support_email' AND lower\(trim\(value\)\) = 'support@jdlxmobile\.in'/)
})

test('Legal and About pages stay synced with live supportEmail and AdminPanel exposes direct Support Email control', () => {
  const docPage = read('src/components/LegalDocumentPage.jsx')
  const policyPage = read('src/components/LegalPolicyPage.jsx')
  const aboutPage = read('src/pages/AboutApp.jsx')
  const adminPanel = read('admin-panel/src/AdminPanel.jsx')
  const adminApi = read('admin-panel/src/adminApi.js')

  assert.match(docPage, /customPolicyContent \|\| defaultContent/)
  assert.match(docPage, /useChatStore\.setState\(\{ supportEmail: data\.support_email\.trim\(\) \}\)/)
  assert.match(policyPage, /customPolicyContent \|\| defaultContent/)
  assert.match(policyPage, /useChatStore\.setState\(\{ supportEmail: data\.support_email\.trim\(\) \}\)/)
  assert.match(aboutPage, /mailto:\$\{contactEmail\}/)

  // AdminPanel provides dedicated Support Email controls in both Support and Settings tabs
  assert.match(adminPanel, /Public Support &amp; Contact Email/)
  assert.match(adminPanel, /saveSupportEmailOnly/)
  assert.match(adminPanel, /Public Support Email/)
  assert.match(adminApi, /if \(typeof officialChatLogo === 'string'\)/)
  assert.match(adminApi, /if \(typeof supportEmail === 'string'\) payload\.support_email = supportEmail/)
})
