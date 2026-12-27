import { formatStatusRelativeTime } from './statusThemes.js'

/**
 * Classifies a status record into a visual media kind matching the backend
 * contract (music statuses store status_type === 'text' plus music_track_id).
 */
export function getStatusMediaKind(status) {
  if (status?.music_track_id) return 'music'
  if (status?.status_type === 'video') return 'video'
  if (status?.status_type === 'image') return 'image'
  return 'text'
}

/**
 * Picks the most relevant status in a bundle for micro-badge/time previews:
 * the latest unseen update if present, otherwise the most recent update.
 */
export function getFeaturedStatus(bundleOrStatuses) {
  const list = Array.isArray(bundleOrStatuses)
    ? bundleOrStatuses
    : Array.isArray(bundleOrStatuses?.statuses)
      ? bundleOrStatuses.statuses
      : []
  if (!list.length) return null
  const unseen = list.filter((s) => s && !s.viewed_by_me)
  const pool = unseen.length ? unseen : list
  let latest = pool[pool.length - 1]
  let latestTs = Date.parse(latest?.created_at || '') || 0
  for (const item of pool) {
    const ts = Date.parse(item?.created_at || '') || 0
    if (ts >= latestTs) {
      latest = item
      latestTs = ts
    }
  }
  return latest
}

/**
 * Computes SVG circular arc dash geometry for WhatsApp-style segmented
 * status rings. Each segment represents one status item (capped at 12 arcs
 * so rings remain crisp even with many updates).
 *
 * Returns { segments: [{ id, unseen, strokeDasharray, strokeDashoffset }], circumference }.
 */
export function buildStatusRingSegments(statuses = [], { radius = 26, maxSegments = 12, isMe = false } = {}) {
  const safeList = Array.isArray(statuses) ? statuses : []
  const circumference = 2 * Math.PI * radius
  const count = Math.min(safeList.length, maxSegments)
  if (count <= 0) return { segments: [], circumference }

  if (count === 1) {
    const item = safeList[0]
    return {
      circumference,
      segments: [
        {
          id: item?.id ?? 0,
          unseen: isMe ? true : !item?.viewed_by_me,
          strokeDasharray: `${circumference.toFixed(2)} ${circumference.toFixed(2)}`,
          strokeDashoffset: '0',
        },
      ],
    }
  }

  // Gap grows slightly less per arc as count rises so segments stay legible.
  const gap = count >= 8 ? 3.2 : count >= 5 ? 3.8 : 4.6
  const totalGap = gap * count
  const arcLen = Math.max(2.5, (circumference - totalGap) / count)
  const step = arcLen + gap

  // When more than maxSegments exist, collapse into evenly-spaced chunks so
  // any unseen item in a chunk highlights that arc.
  const segments = []
  for (let i = 0; i < count; i += 1) {
    const startIdx = Math.floor((i * safeList.length) / count)
    const endIdx = Math.max(startIdx + 1, Math.floor(((i + 1) * safeList.length) / count))
    const slice = safeList.slice(startIdx, endIdx)
    const unseen = isMe ? true : slice.some((s) => s && !s.viewed_by_me)
    segments.push({
      id: slice[0]?.id ?? i,
      unseen,
      strokeDasharray: `${arcLen.toFixed(2)} ${(circumference - arcLen).toFixed(2)}`,
      strokeDashoffset: `${(-(i * step)).toFixed(2)}`,
    })
  }

  return { segments, circumference }
}

/**
 * Formats a compact relative timestamp (e.g., "now", "5m", "3h") for tight
 * story-rail labels where "14m ago" can truncate on small phones.
 */
export function formatCompactStatusTime(isoString) {
  if (!isoString) return ''
  const ms = Date.parse(isoString)
  if (!Number.isFinite(ms)) return ''
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (diffSec < 60) return 'now'
  const mins = Math.floor(diffSec / 60)
  if (mins < 60) return `${mins}m`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h`
  return formatStatusRelativeTime(isoString)
}

/**
 * Sums total unique view counts across the current user's active statuses.
 */
export function getTotalMyStatusViews(myStatuses = []) {
  if (!Array.isArray(myStatuses) || !myStatuses.length) return 0
  return myStatuses.reduce((sum, st) => sum + (Number(st?.views_count) || 0), 0)
}

/**
 * Builds the concise, dynamic subtitle shown under the "Updates" header so
 * users immediately understand activity even while the rail is collapsed.
 */
export function summarizeUpdatesSubtitle({
  myStatuses = [],
  friendStatuses = [],
  unseenStatusCount = 0,
  statusUploadPhase = 'idle',
  firstUnseenName = '',
  latestFriendName = '',
  statusUploadProgress = 0,
} = {}) {
  if (statusUploadPhase === 'failed') {
    return { text: 'Upload failed · Tap to retry', tone: 'error' }
  }
  if (statusUploadPhase === 'preparing') {
    return { text: 'Preparing your update…', tone: 'active' }
  }
  if (statusUploadPhase === 'uploading') {
    const pct = Number.isFinite(statusUploadProgress) && statusUploadProgress > 0
      ? ` ${Math.round(statusUploadProgress)}%`
      : ''
    return { text: `Uploading update${pct}…`, tone: 'active' }
  }
  if (statusUploadPhase === 'posting') {
    return { text: 'Publishing update…', tone: 'active' }
  }
  if (statusUploadPhase === 'done') {
    return { text: 'Your update is live for 24h', tone: 'success' }
  }

  const friendList = Array.isArray(friendStatuses) ? friendStatuses : []
  const myList = Array.isArray(myStatuses) ? myStatuses : []

  if (unseenStatusCount > 0) {
    const friendsWithUnseen = friendList.filter((f) => (f?.unseen_count || 0) > 0)
    if (friendsWithUnseen.length === 1 && firstUnseenName) {
      return {
        text: `${firstUnseenName} · ${unseenStatusCount} new`,
        tone: 'active',
      }
    }
    return {
      text: `${unseenStatusCount} new from ${friendsWithUnseen.length} friend${friendsWithUnseen.length === 1 ? '' : 's'}`,
      tone: 'active',
    }
  }

  if (friendList.length > 0) {
    const label = friendList.length === 1 && latestFriendName
      ? `${latestFriendName} · Viewed`
      : `${friendList.length} friend${friendList.length === 1 ? '' : 's'} · All viewed`
    if (myList.length > 0) {
      return { text: `Yours + ${label}`, tone: 'muted' }
    }
    return { text: label, tone: 'muted' }
  }

  if (myList.length > 0) {
    const views = getTotalMyStatusViews(myList)
    const countLabel = myList.length === 1 ? 'Your status' : `${myList.length} updates`
    if (views > 0) {
      return { text: `${countLabel} · ${views} view${views === 1 ? '' : 's'}`, tone: 'muted' }
    }
    const latest = getFeaturedStatus(myList)
    const rel = latest?.created_at ? formatStatusRelativeTime(latest.created_at) : ''
    return { text: rel ? `${countLabel} · ${rel}` : countLabel, tone: 'muted' }
  }

  return { text: 'Moments from you and your friends', tone: 'muted' }
}

/**
 * Picks up to `limit` avatars for the collapsed header preview stack,
 * prioritizing friends with unseen updates, then recent friends, then self.
 */
export function buildCollapsedAvatarStack({
  myStatuses = [],
  friendStatuses = [],
  chatUser = null,
  getFriendName = null,
  limit = 3,
} = {}) {
  const items = []
  const friendList = Array.isArray(friendStatuses) ? friendStatuses : []

  for (const fb of friendList) {
    if (!fb) continue
    const name = (typeof getFriendName === 'function' && getFriendName(fb))
      || fb.name
      || (fb.username ? `@${fb.username}` : 'Friend')
    items.push({
      key: `friend-${fb.user_id}`,
      src: fb.avatar || '',
      fallback: (name[0] || 'F').toUpperCase(),
      unseen: (fb.unseen_count || 0) > 0,
      isMe: false,
      label: name,
    })
    if (items.length >= limit) break
  }

  if (items.length < limit && Array.isArray(myStatuses) && myStatuses.length > 0) {
    const myName = chatUser?.name || chatUser?.username || 'You'
    items.push({
      key: 'me',
      src: chatUser?.profile_image || chatUser?.avatar || '',
      fallback: (myName[0] || 'U').toUpperCase(),
      unseen: false,
      isMe: true,
      label: 'Your status',
    })
  }

  return items
}

/**
 * Computes concise micro-caption below "Your status" inside the story rail.
 */
export function getMyStatusSublabel({
  myStatuses = [],
  statusUploadPhase = 'idle',
  statusUploadFailed = false,
} = {}) {
  if (statusUploadFailed || statusUploadPhase === 'failed') return 'Tap to retry'
  if (statusUploadPhase === 'preparing') return 'Preparing…'
  if (statusUploadPhase === 'uploading') return 'Uploading…'
  if (statusUploadPhase === 'posting') return 'Posting…'
  if (statusUploadPhase === 'done') return 'Posted'
  if (Array.isArray(myStatuses) && myStatuses.length > 0) {
    const views = getTotalMyStatusViews(myStatuses)
    if (views > 0) return `${views} view${views === 1 ? '' : 's'}`
    return myStatuses.length === 1 ? '1 update' : `${myStatuses.length} updates`
  }
  return 'Add update'
}
