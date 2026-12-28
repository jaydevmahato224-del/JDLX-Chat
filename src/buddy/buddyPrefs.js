/**
 * Account-scoped persistence for JDLX Buddy preferences.
 * Uses the existing accountPrefsStorage helper so logout/switch isolates users.
 */

import {
  ACCOUNT_SCOPED_PREF_BASES,
  buildAccountPrefKey,
  readAccountPrefJson,
  writeAccountPrefJson,
} from '../utils/accountPrefsStorage.js'
import {
  BUDDY_ACCESSORIES,
  BUDDY_COSTUMES,
  BUDDY_DEFAULT_PREFS,
  BUDDY_MANIFEST_VERSION,
  BUDDY_MOTION_INTENSITIES,
} from './buddyManifest.js'

const VALID_MOTION_IDS = new Set(BUDDY_MOTION_INTENSITIES.map((m) => m.id))
const VALID_COSTUME_IDS = new Set(BUDDY_COSTUMES.map((c) => c.id))
const VALID_ACCESSORY_IDS = new Set(BUDDY_ACCESSORIES.map((a) => a.id))

function cleanBoolMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out = {}
  for (const [k, v] of Object.entries(raw)) {
    if (v === true && k.length <= 64) out[k] = true
  }
  return out
}

function cleanTimestampMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out = {}
  for (const [k, v] of Object.entries(raw)) {
    const n = Number(v)
    if (Number.isFinite(n) && n > 0 && k.length <= 64) out[k] = n
  }
  return out
}

export function normalizeBuddyPrefs(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const motionIntensity = VALID_MOTION_IDS.has(src.motionIntensity)
    ? src.motionIntensity
    : BUDDY_DEFAULT_PREFS.motionIntensity
  const costumeId = VALID_COSTUME_IDS.has(src.costumeId)
    ? src.costumeId
    : BUDDY_DEFAULT_PREFS.costumeId
  const accessoryIds = Array.isArray(src.accessoryIds)
    ? [...new Set(src.accessoryIds.filter((id) => VALID_ACCESSORY_IDS.has(id)))]
    : []

  return {
    manifestVersion: BUDDY_MANIFEST_VERSION,
    enabled: src.enabled !== false,
    hintsEnabled: src.hintsEnabled !== false,
    roamingEnabled: src.roamingEnabled !== false,
    vibeIntegration: src.vibeIntegration !== false,
    motionIntensity,
    costumeId,
    accessoryIds,
    dismissedHints: cleanBoolMap(src.dismissedHints),
    seenHints: cleanTimestampMap(src.seenHints),
  }
}

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

export function readBuddyPrefs(userId, storage = defaultStorage()) {
  const raw = readAccountPrefJson(
    storage,
    ACCOUNT_SCOPED_PREF_BASES.buddyPrefs,
    userId,
    BUDDY_DEFAULT_PREFS
  )
  return normalizeBuddyPrefs(raw)
}

export const BUDDY_PREFS_EVENT = 'jdlx:buddy-prefs-changed'

// Route and workspace hosts can be mounted together. Filter both in-tab
// events and updates arriving from another tab before touching local state.
export function subscribeBuddyPrefs(userId, sync, target = window) {
  const key = buildAccountPrefKey(ACCOUNT_SCOPED_PREF_BASES.buddyPrefs, userId)
  const onStorage = event => {
    if (event.key == null || event.key === key) sync(readBuddyPrefs(userId))
  }
  const onChange = ({ detail }) => {
    if (String(detail?.userId ?? '') !== String(userId ?? '')) return
    sync(detail?.prefs ? normalizeBuddyPrefs(detail.prefs) : readBuddyPrefs(userId))
  }
  target.addEventListener(BUDDY_PREFS_EVENT, onChange)
  target.addEventListener('storage', onStorage)
  return () => {
    target.removeEventListener(BUDDY_PREFS_EVENT, onChange)
    target.removeEventListener('storage', onStorage)
  }
}

export function writeBuddyPrefs(userId, nextPrefs, storage = defaultStorage()) {
  const normalized = normalizeBuddyPrefs(nextPrefs)
  writeAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.buddyPrefs, userId, normalized)
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent(BUDDY_PREFS_EVENT, { detail: { userId: userId ?? null, prefs: normalized } }))
    } catch {
      /* ignore CustomEvent failures in restricted runtimes */
    }
  }
  return normalized
}

export function patchBuddyPrefs(currentPrefs, patch) {
  return normalizeBuddyPrefs({
    ...normalizeBuddyPrefs(currentPrefs),
    ...(patch && typeof patch === 'object' ? patch : {}),
  })
}

export function dismissBuddyHint(currentPrefs, hintId, { permanent = false, nowMs = Date.now() } = {}) {
  const base = normalizeBuddyPrefs(currentPrefs)
  if (!hintId) return base
  return normalizeBuddyPrefs({
    ...base,
    seenHints: { ...base.seenHints, [hintId]: nowMs },
    dismissedHints: permanent ? { ...base.dismissedHints, [hintId]: true } : base.dismissedHints,
  })
}

export function resetBuddyHints(currentPrefs) {
  const base = normalizeBuddyPrefs(currentPrefs)
  return normalizeBuddyPrefs({
    ...base,
    dismissedHints: {},
    seenHints: {},
  })
}
