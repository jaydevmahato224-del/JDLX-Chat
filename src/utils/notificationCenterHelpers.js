import { parseUtcDate } from './chatUiHelpers.js'

export const NOTIFICATION_FILTER_TABS = Object.freeze([
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'messages', label: 'Chats' },
  { id: 'social', label: 'Social' },
  { id: 'team', label: 'Team' },
])

const TONE_MAP_DARK = {
  gold: {
    iconWrap: 'bg-amber-400/15 text-[#facc15] border-amber-400/30',
    badge: 'bg-amber-400/15 text-[#facc15] border-amber-400/30',
    accentRing: 'ring-amber-400/20',
    dot: 'bg-[#facc15]',
    cta: 'text-[#facc15]',
  },
  emerald: {
    iconWrap: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    accentRing: 'ring-emerald-500/20',
    dot: 'bg-emerald-400',
    cta: 'text-emerald-400',
  },
  violet: {
    iconWrap: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
    badge: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
    accentRing: 'ring-violet-500/20',
    dot: 'bg-violet-400',
    cta: 'text-violet-300',
  },
  sky: {
    iconWrap: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    accentRing: 'ring-sky-500/20',
    dot: 'bg-sky-400',
    cta: 'text-sky-300',
  },
  rose: {
    iconWrap: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
    badge: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    accentRing: 'ring-rose-500/20',
    dot: 'bg-rose-400',
    cta: 'text-rose-400',
  },
  amber: {
    iconWrap: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    accentRing: 'ring-amber-500/20',
    dot: 'bg-amber-400',
    cta: 'text-amber-400',
  },
  slate: {
    iconWrap: 'bg-zinc-800 text-zinc-300 border-white/10',
    badge: 'bg-white/10 text-zinc-300 border-white/10',
    accentRing: 'ring-white/10',
    dot: 'bg-zinc-300',
    cta: 'text-zinc-300',
  },
}

const TONE_MAP_LIGHT = {
  gold: {
    iconWrap: 'bg-amber-100 text-amber-700 border-amber-300',
    badge: 'bg-amber-100 text-amber-800 border-amber-200',
    accentRing: 'ring-amber-500/20',
    dot: 'bg-amber-500',
    cta: 'text-amber-700',
  },
  emerald: {
    iconWrap: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    accentRing: 'ring-emerald-500/20',
    dot: 'bg-emerald-500',
    cta: 'text-emerald-700',
  },
  violet: {
    iconWrap: 'bg-violet-50 text-violet-700 border-violet-200',
    badge: 'bg-violet-50 text-violet-700 border-violet-200',
    accentRing: 'ring-violet-500/20',
    dot: 'bg-violet-500',
    cta: 'text-violet-700',
  },
  sky: {
    iconWrap: 'bg-sky-50 text-sky-700 border-sky-200',
    badge: 'bg-sky-50 text-sky-700 border-sky-200',
    accentRing: 'ring-sky-500/20',
    dot: 'bg-sky-500',
    cta: 'text-sky-700',
  },
  rose: {
    iconWrap: 'bg-rose-50 text-rose-700 border-rose-200',
    badge: 'bg-rose-50 text-rose-700 border-rose-200',
    accentRing: 'ring-rose-500/20',
    dot: 'bg-rose-500',
    cta: 'text-rose-700',
  },
  amber: {
    iconWrap: 'bg-amber-50 text-amber-700 border-amber-200',
    badge: 'bg-amber-50 text-amber-700 border-amber-200',
    accentRing: 'ring-amber-500/20',
    dot: 'bg-amber-500',
    cta: 'text-amber-700',
  },
  slate: {
    iconWrap: 'bg-slate-100 text-slate-700 border-slate-200',
    badge: 'bg-slate-100 text-slate-700 border-slate-200',
    accentRing: 'ring-slate-300',
    dot: 'bg-slate-500',
    cta: 'text-slate-700',
  },
}

export function getNotificationToneClasses(tone, isLight) {
  const palette = isLight ? TONE_MAP_LIGHT : TONE_MAP_DARK
  return palette[tone] || palette.slate
}

/**
 * Classify a notification row or foreground push payload into a consistent
 * category, badge label, tone, and action CTA without altering click routing.
 */
export function classifyChatNotification(notification) {
  const n = notification && typeof notification === 'object' ? notification : {}
  if (n.is_team_update || n.open === 'team') {
    return {
      category: 'team',
      subType: 'team_update',
      badge: 'Team Update',
      cta: 'Open team chat',
      tone: 'gold',
    }
  }

  const lowerTitle = String(n.title || '').toLowerCase()
  const lowerMsg = String(n.message ?? n.body ?? '').toLowerCase()
  const lowerType = String(n.type || '').toLowerCase()

  if (
    lowerType === 'incoming_call'
    || lowerType === 'call_ended'
    || lowerTitle.includes('incoming call')
    || lowerTitle.includes('missed call')
    || lowerTitle.includes('video call')
    || lowerTitle.includes('voice call')
  ) {
    return {
      category: 'call',
      subType: lowerType || 'call',
      badge: 'Call Alert',
      cta: 'Open chat',
      tone: 'rose',
    }
  }

  if (
    lowerType === 'capsule_unlock'
    || lowerTitle.includes('secret capsule')
    || lowerMsg.includes('scheduled capsule')
  ) {
    return {
      category: 'capsule',
      subType: 'capsule_unlock',
      badge: 'Secret Capsule',
      cta: 'Reveal capsule',
      tone: 'violet',
    }
  }

  if (
    lowerType === 'reconnect_nudge'
    || lowerTitle.includes('gentle reconnect')
    || lowerTitle.startsWith('say hi to ')
  ) {
    return {
      category: 'reconnect',
      subType: 'reconnect_nudge',
      badge: 'Reconnect',
      cta: 'Say hi',
      tone: 'sky',
    }
  }

  if (lowerTitle.includes('friend request') || lowerMsg.includes('friend request')) {
    return {
      category: 'social',
      subType: 'friend_request',
      badge: 'Friend Request',
      cta: 'View friend requests',
      tone: 'emerald',
    }
  }

  if (
    lowerTitle.includes('contact on jdlx')
    || lowerMsg.includes('using jdlx chat')
    || lowerMsg.includes('now on jdlx chat')
  ) {
    return {
      category: 'social',
      subType: 'contact_joined',
      badge: 'New Contact',
      cta: 'View contact suggestions',
      tone: 'emerald',
    }
  }

  if (
    n.room_id != null
    || lowerTitle.includes('message')
    || lowerTitle.includes('reply')
    || lowerTitle.includes('group')
  ) {
    return {
      category: 'message',
      subType: 'message',
      badge: 'Message',
      cta: 'Open chat',
      tone: 'amber',
    }
  }

  return {
    category: 'system',
    subType: 'general',
    badge: 'Notification',
    cta: 'View',
    tone: 'slate',
  }
}

export function matchesNotificationFilter(notification, filterId = 'all') {
  if (!notification) return false
  if (filterId === 'all') return true
  if (filterId === 'unread') return !notification.is_read

  const { category } = classifyChatNotification(notification)
  if (filterId === 'messages') {
    return category === 'message' || category === 'capsule' || category === 'call' || category === 'reconnect'
  }
  if (filterId === 'social') {
    return category === 'social'
  }
  if (filterId === 'team') {
    return category === 'team' || category === 'system'
  }
  return true
}

export function filterChatNotifications(notifications, filterId = 'all', searchQuery = '') {
  const list = Array.isArray(notifications) ? notifications : []
  const needle = String(searchQuery || '').trim().toLowerCase()

  return list.filter((item) => {
    if (!matchesNotificationFilter(item, filterId)) return false
    if (!needle) return true
    const meta = classifyChatNotification(item)
    const haystack = `${item?.title || ''} ${item?.message || ''} ${meta.badge}`.toLowerCase()
    return haystack.includes(needle)
  })
}

export function countNotificationCategories(notifications) {
  const list = Array.isArray(notifications) ? notifications : []
  const counts = { all: 0, unread: 0, messages: 0, social: 0, team: 0 }

  for (const item of list) {
    if (!item) continue
    counts.all += 1
    if (!item.is_read) counts.unread += 1
    const { category } = classifyChatNotification(item)
    if (category === 'message' || category === 'capsule' || category === 'call' || category === 'reconnect') {
      counts.messages += 1
    } else if (category === 'social') {
      counts.social += 1
    } else if (category === 'team' || category === 'system') {
      counts.team += 1
    }
  }
  return counts
}

export function groupNotificationsByRecency(notifications, nowMs = Date.now()) {
  const list = Array.isArray(notifications) ? notifications : []
  if (list.length === 0) return []

  const now = new Date(nowMs)
  const todayKey = now.toDateString()
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  const yesterdayKey = yesterday.toDateString()

  const buckets = {
    today: [],
    yesterday: [],
    earlier: [],
  }

  for (const item of list) {
    const parsed = parseUtcDate(item?.created_at)
    if (!parsed) {
      buckets.earlier.push(item)
      continue
    }
    const key = parsed.toDateString()
    if (key === todayKey) buckets.today.push(item)
    else if (key === yesterdayKey) buckets.yesterday.push(item)
    else buckets.earlier.push(item)
  }

  const sections = []
  if (buckets.today.length) sections.push({ id: 'today', label: 'Today', items: buckets.today })
  if (buckets.yesterday.length) sections.push({ id: 'yesterday', label: 'Yesterday', items: buckets.yesterday })
  if (buckets.earlier.length) sections.push({ id: 'earlier', label: 'Earlier', items: buckets.earlier })
  return sections
}

export function formatMuteExpiryLabel(entry, nowMs = Date.now()) {
  if (!entry) return null
  if (entry.until === 'always') return 'Always'
  if (typeof entry.until === 'number') {
    const remainingMs = entry.until - nowMs
    if (remainingMs <= 0) return null
    const hours = Math.ceil(remainingMs / (1000 * 60 * 60))
    if (hours < 24) return `${hours}h left`
    const days = Math.ceil(hours / 24)
    return `${days}d left`
  }
  return 'Muted'
}

export function getActiveMutedRoomEntries(mutedRooms, conversations = [], nowMs = Date.now()) {
  if (!mutedRooms || typeof mutedRooms !== 'object') return []
  const convMap = new Map()
  if (Array.isArray(conversations)) {
    for (const conv of conversations) {
      if (conv && conv.id != null) convMap.set(String(conv.id), conv)
    }
  }

  const entries = []
  for (const [roomId, entry] of Object.entries(mutedRooms)) {
    const remainingLabel = formatMuteExpiryLabel(entry, nowMs)
    if (!remainingLabel) continue
    const conv = convMap.get(String(roomId)) || null
    entries.push({
      roomId,
      remainingLabel,
      label: entry?.label || remainingLabel,
      mutedAt: entry?.mutedAt || null,
      until: entry?.until ?? null,
      conversation: conv,
    })
  }
  return entries
}

export function resolvePushUiState({
  isNative = false,
  isIOS = false,
  supported = true,
  permission = 'default',
  hasSubscription = null,
  serverConfigured = null,
  pausedByUser = false,
  hasCachedNativeToken = false,
} = {}) {
  if (isNative) {
    if (pausedByUser) {
      return {
        status: 'paused',
        shortLabel: 'Paused',
        headline: 'Device notifications paused',
        detail: 'You paused alerts on this Android device. Turn them back on to receive lock-screen messages & calls.',
        canQuickEnable: true,
        canDisable: false,
        needsBrowserUnblock: false,
        needsNativeSettings: false,
      }
    }
    if (permission === 'granted') {
      return {
        status: 'active',
        shortLabel: 'Active',
        headline: hasCachedNativeToken ? 'Android FCM push active' : 'Notifications allowed (syncing token)',
        detail: 'Lock-screen messages, incoming calls, Secret Capsules & Reconnect alerts are delivered via Firebase Cloud Messaging.',
        canQuickEnable: false,
        canDisable: true,
        needsBrowserUnblock: false,
        needsNativeSettings: false,
      }
    }
    if (permission === 'denied') {
      return {
        status: 'denied',
        shortLabel: 'Blocked',
        headline: 'Notifications blocked in Android',
        detail: 'Open Android App Settings and allow Notifications so incoming calls & messages can alert you when closed.',
        canQuickEnable: true,
        canDisable: false,
        needsBrowserUnblock: false,
        needsNativeSettings: true,
      }
    }
    return {
      status: 'prompt',
      shortLabel: 'Off',
      headline: 'Enable Android push alerts',
      detail: 'Allow notification permission to wake your device for incoming calls, messages, and friend requests.',
      canQuickEnable: true,
      canDisable: false,
      needsBrowserUnblock: false,
      needsNativeSettings: false,
    }
  }

  // Web / PWA path
  if (!supported) {
    return {
      status: 'unsupported',
      shortLabel: 'Unavailable',
      headline: isIOS ? 'Install PWA for iOS notifications' : 'Push unsupported in this browser',
      detail: isIOS
        ? 'On iPhone & iPad, tap Share → Add to Home Screen, then open JDLX Chat from your home screen to enable push alerts.'
        : 'This browser does not expose Web Push / Service Worker notifications. In-app alerts still work while Chat is open.',
      canQuickEnable: false,
      canDisable: false,
      needsBrowserUnblock: false,
      needsNativeSettings: false,
    }
  }

  if (permission === 'denied') {
    return {
      status: 'denied',
      shortLabel: 'Blocked',
      headline: 'Notifications blocked in browser',
      detail: 'Browser permission is set to Block. Allow notifications in your browser site settings to receive alerts when closed.',
      canQuickEnable: false,
      canDisable: false,
      needsBrowserUnblock: true,
      needsNativeSettings: false,
    }
  }

  if (pausedByUser) {
    return {
      status: 'paused',
      shortLabel: 'Paused',
      headline: 'Browser push alerts paused',
      detail: 'You paused push notifications on this browser. Turn them back on anytime to receive background alerts.',
      canQuickEnable: true,
      canDisable: false,
      needsBrowserUnblock: false,
      needsNativeSettings: false,
    }
  }

  if (permission === 'granted') {
    if (serverConfigured === false) {
      return {
        status: 'server_unconfigured',
        shortLabel: 'Server Off',
        headline: 'Web Push awaiting server configuration',
        detail: 'Browser permission is granted, but the server VAPID push key is unavailable right now.',
        canQuickEnable: true,
        canDisable: false,
        needsBrowserUnblock: false,
        needsNativeSettings: false,
      }
    }
    if (hasSubscription === false) {
      return {
        status: 'prompt',
        shortLabel: 'Sync Needed',
        headline: 'Complete browser push registration',
        detail: 'Permission is granted — tap Enable or Re-sync to register this browser with the push server.',
        canQuickEnable: true,
        canDisable: false,
        needsBrowserUnblock: false,
        needsNativeSettings: false,
      }
    }
    return {
      status: 'active',
      shortLabel: 'Active',
      headline: 'Web Push active on this browser',
      detail: 'Instant alerts for new messages, incoming calls, friend requests, and Secret Capsules even when Chat is closed.',
      canQuickEnable: false,
      canDisable: true,
      needsBrowserUnblock: false,
      needsNativeSettings: false,
    }
  }

  return {
    status: 'prompt',
    shortLabel: 'Off',
    headline: 'Turn on background alerts',
    detail: 'Receive instant desktop & mobile notifications for messages, calls, friend requests & Secret Capsules.',
    canQuickEnable: true,
    canDisable: false,
    needsBrowserUnblock: false,
    needsNativeSettings: false,
  }
}
