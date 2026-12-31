import { ACCOUNT_SCOPED_PREF_BASES, buildAccountPrefKey } from './accountPrefsStorage.js'

// Android grants access to the installation. Upload consent belongs to one
// signed-in account only, including on upgrades where access is already granted.
export function contactSyncEnabled(userId) {
  if (!userId) return false
  try {
    return localStorage.getItem(buildAccountPrefKey(ACCOUNT_SCOPED_PREF_BASES.contactSync, userId)) === '1'
  } catch {
    return false
  }
}

export function setContactSyncEnabled(userId, enabled) {
  if (!userId) return false
  try {
    const key = buildAccountPrefKey(ACCOUNT_SCOPED_PREF_BASES.contactSync, userId)
    if (enabled) localStorage.setItem(key, '1')
    else localStorage.removeItem(key)
    return true
  } catch {
    return false
  }
}
