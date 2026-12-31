/**
 * Account-scoped localStorage preference helpers so per-user UI settings
 * (pinned rooms, muted notifications, disappearing timers/baselines, and
 * verified E2EE fingerprints) never leak across accounts on logout/switch.
 * Migrates legacy unscoped global keys once when read for an authenticated user.
 */

export const ACCOUNT_SCOPED_PREF_BASES = Object.freeze({
  pinnedRooms: 'jdlx_chat_pinned_rooms',
  mutedRoomsV2: 'jdlx_chat_muted_rooms_v2',
  mutedRoomsV1: 'jdlx_chat_muted_rooms',
  disappearingSettings: 'jdlx_chat_disappearing_settings',
  disappearingBaselines: 'jdlx_chat_disappearing_baselines',
  verifiedContacts: 'jdlx_chat_verified_contacts',
  contactSync: 'jdlx_chat_contact_sync_v1',
  pushPaused: 'jdlx_chat_push_paused',
  notificationPreview: 'jdlx_chat_notification_preview',
  fullScreenPromptAt: 'jdlx_chat_fs_prompt_at',
  hiddenRooms: 'jdlx_chat_hidden_rooms',
  deletedRooms: 'jdlx_chat_deleted_rooms',
  buddyPrefs: 'jdlx_chat_buddy_prefs',
  defaultHome: 'jdlx_chat_default_home',
  notificationTap: 'jdlx_chat_notification_tap',
})

export function buildAccountPrefKey(baseKey, userId) {
  if (!baseKey) return ''
  const uid = userId != null && String(userId).trim() !== '' ? String(userId).trim() : ''
  return uid ? `${baseKey}_${uid}` : baseKey
}

export function readAccountPrefJson(
  storage,
  baseKey,
  userId,
  fallback,
  { legacyKeys = [], transformLegacy = null } = {}
) {
  if (!storage || !baseKey) return fallback
  const scopedKey = buildAccountPrefKey(baseKey, userId)
  try {
    if (userId != null && String(userId).trim() !== '') {
      const scopedRaw = storage.getItem(scopedKey)
      if (scopedRaw != null) {
        return JSON.parse(scopedRaw)
      }
      for (const candidateKey of [baseKey, ...legacyKeys]) {
        const legacyRaw = storage.getItem(candidateKey)
        if (legacyRaw == null) continue
        const parsed = JSON.parse(legacyRaw)
        const nextVal = typeof transformLegacy === 'function' ? transformLegacy(parsed, candidateKey) : parsed
        try {
          storage.setItem(scopedKey, JSON.stringify(nextVal))
          storage.removeItem(baseKey)
          legacyKeys.forEach((k) => storage.removeItem(k))
        } catch {
          /* ignore storage quota failure during migration */
        }
        return nextVal
      }
      return fallback
    }

    const raw = storage.getItem(baseKey)
    if (raw != null) return JSON.parse(raw)
    for (const candidateKey of legacyKeys) {
      const legacyRaw = storage.getItem(candidateKey)
      if (legacyRaw == null) continue
      const parsed = JSON.parse(legacyRaw)
      return typeof transformLegacy === 'function' ? transformLegacy(parsed, candidateKey) : parsed
    }
  } catch {
    return fallback
  }
  return fallback
}

export function writeAccountPrefJson(storage, baseKey, userId, value, { legacyKeys = [] } = {}) {
  if (!storage || !baseKey) return false
  const scopedKey = buildAccountPrefKey(baseKey, userId)
  try {
    storage.setItem(scopedKey, JSON.stringify(value))
    if (userId != null && String(userId).trim() !== '') {
      storage.removeItem(baseKey)
      legacyKeys.forEach((k) => storage.removeItem(k))
    }
    return true
  } catch {
    return false
  }
}

export function clearAccountPrefKeys(storage, userId) {
  if (!storage) return
  const uid = userId != null && String(userId).trim() !== '' ? String(userId).trim() : ''
  Object.values(ACCOUNT_SCOPED_PREF_BASES).forEach((baseKey) => {
    try {
      storage.removeItem(baseKey)
      if (uid) storage.removeItem(`${baseKey}_${uid}`)
    } catch {
      /* ignore storage removal failure */
    }
  })
}

export function normalizeLegacyMutedRooms(rawVal, key) {
  if (key === ACCOUNT_SCOPED_PREF_BASES.mutedRoomsV1 && Array.isArray(rawVal)) {
    const migrated = {}
    rawVal.forEach((id) => {
      migrated[id] = { until: 'always', label: 'Always', durationId: 'always', mutedAt: new Date().toISOString() }
    })
    return migrated
  }
  return rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal) ? rawVal : {}
}

export function readMutedRoomsPref(storage, userId) {
  const saved = readAccountPrefJson(
    storage,
    ACCOUNT_SCOPED_PREF_BASES.mutedRoomsV2,
    userId,
    {},
    {
      legacyKeys: [ACCOUNT_SCOPED_PREF_BASES.mutedRoomsV1],
      transformLegacy: normalizeLegacyMutedRooms,
    }
  )
  return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
}

export function writeMutedRoomsPref(storage, userId, value) {
  return writeAccountPrefJson(
    storage,
    ACCOUNT_SCOPED_PREF_BASES.mutedRoomsV2,
    userId,
    value,
    { legacyKeys: [ACCOUNT_SCOPED_PREF_BASES.mutedRoomsV1] }
  )
}

export function readPushPausedPref(storage, userId) {
  return Boolean(
    readAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.pushPaused, userId, false)
  )
}

export function writePushPausedPref(storage, userId, paused) {
  return writeAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.pushPaused, userId, Boolean(paused))
}

export function readHiddenRoomsPref(storage, userId) {
  const saved = readAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.hiddenRooms, userId, [])
  return Array.isArray(saved) ? saved : []
}

export function writeHiddenRoomsPref(storage, userId, value) {
  return writeAccountPrefJson(
    storage,
    ACCOUNT_SCOPED_PREF_BASES.hiddenRooms,
    userId,
    Array.isArray(value) ? value : []
  )
}

/**
 * Deleted chats (WhatsApp-style): map of roomId -> deletion epoch ms.
 * Unlike hidden rooms these stay out of every list tab until a message
 * newer than the deletion timestamp resurrects the conversation.
 */
export function readDeletedRoomsPref(storage, userId) {
  const saved = readAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.deletedRooms, userId, {})
  return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
}

export function writeDeletedRoomsPref(storage, userId, value) {
  return writeAccountPrefJson(
    storage,
    ACCOUNT_SCOPED_PREF_BASES.deletedRooms,
    userId,
    value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  )
}

export function readNotificationPreviewPref(storage, userId) {
  return Boolean(
    readAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.notificationPreview, userId, true)
  )
}

export function writeNotificationPreviewPref(storage, userId, enabled) {
  return writeAccountPrefJson(
    storage,
    ACCOUNT_SCOPED_PREF_BASES.notificationPreview,
    userId,
    Boolean(enabled)
  )
}

export function shouldShowFullScreenPrompt(
  storage,
  userId,
  nowMs = Date.now(),
  cooldownMs = 24 * 60 * 60 * 1000
) {
  const lastAt = Number(
    readAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.fullScreenPromptAt, userId, 0)
  )
  if (!Number.isFinite(lastAt) || lastAt <= 0) return true
  return nowMs - lastAt >= cooldownMs
}

export function markFullScreenPromptShown(storage, userId, nowMs = Date.now()) {
  return writeAccountPrefJson(
    storage,
    ACCOUNT_SCOPED_PREF_BASES.fullScreenPromptAt,
    userId,
    Number(nowMs) || Date.now()
  )
}

