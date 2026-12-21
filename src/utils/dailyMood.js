export const DAILY_MOODS = [
  { key: 'fresh', emoji: '😎', label: 'Fresh', hint: 'Feeling great & energized', extra: 'Ready for the day' },
  { key: 'sleepy', emoji: '😴', label: 'Sleepy', hint: 'Need coffee ASAP' },
  { key: 'chilling', emoji: '😌', label: 'Chilling', hint: 'Taking it easy' },
  { key: 'vibing', emoji: '🎧', label: 'Vibing', hint: 'In the groove' },
  { key: 'energetic', emoji: '🔥', label: 'Energetic', hint: 'Hyped up & active' },
  { key: 'busy', emoji: '⚡', label: 'Busy', hint: 'Do not disturb' },
]

export function localDay(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-')
}

const TIMEZONE_ALIASES = {
  'asia/calcutta': 'Asia/Kolkata',
  calcutta: 'Asia/Kolkata',
  'asia/katmandu': 'Asia/Kathmandu',
  'asia/rangoon': 'Asia/Yangon',
  'asia/saigon': 'Asia/Ho_Chi_Minh',
  'europe/kiev': 'Europe/Kyiv',
  'us/eastern': 'America/New_York',
  'us/central': 'America/Chicago',
  'us/mountain': 'America/Denver',
  'us/pacific': 'America/Los_Angeles',
  gmt: 'UTC',
  'etc/utc': 'UTC',
  'etc/gmt': 'UTC',
}

export function normalizeTimezone(value) {
  if (typeof value !== 'string') return 'UTC'
  const trimmed = value.trim()
  if (!trimmed) return 'UTC'
  return TIMEZONE_ALIASES[trimmed.toLowerCase()] || trimmed
}

export function localZone() {
  try { return normalizeTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone) } catch { return 'UTC' }
}

export function isMorning(date = new Date()) {
  return date.getHours() >= 5 && date.getHours() < 12
}

export function activeMood(mood, now = Date.now()) {
  if (typeof mood?.emoji !== 'string' || !mood.emoji.trim() || typeof mood.label !== 'string') return null
  if (mood.expires_at != null && (typeof mood.expires_at !== 'string' || !(Date.parse(mood.expires_at) > now))) return null
  if (['name', 'username', 'note', 'visibility', 'mood_key'].some(key =>
    mood[key] != null && typeof mood[key] !== 'string'
  )) return null
  return mood
}

export function dailySelection(key, previous, now = new Date()) {
  const item = DAILY_MOODS.find(entry => entry.key === key)
  if (!item) return null
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return { ...activeMood(previous, now.getTime()), ...item, mood_key: key, expires_at: midnight.toISOString() }
}

// Only a date is stored locally. A skip must still work if the connection drops.
const dayKey = uid => `jdlx_mood_handled_${uid}`
export function rememberCheckin(uid, day) {
  try { localStorage.setItem(dayKey(uid), day) } catch { /* private browsing */ }
}

export function checkinHandled(uid, checkin, mood, date = new Date()) {
  const day = localDay(date)
  if (activeMood(mood, date.getTime()) || checkin?.handled_day === day) return true
  try { return localStorage.getItem(dayKey(uid)) === day } catch { return false }
}
