const groupChanges = {
  created: 'Group created',
  renamed: 'Group name updated',
  avatar_updated: 'Group photo updated',
  description: 'Group description updated',
  only_admins_post_1: 'Only admins can send messages now',
  only_admins_post_0: 'Everyone can send messages now',
  members_can_add_1: 'Members can now add friends',
  members_can_add_0: 'Only admins can add members now',
  promoted: 'A member became an admin',
  demoted: 'An admin became a member',
  members_added: 'New members joined the group',
  member_removed: 'A member was removed',
  member_left: 'A member left the group',
  transfer: 'Group ownership transferred',
  pin: 'An admin pinned a message',
  unpin: 'An admin unpinned a message',
  poll: 'A new poll started',
  close_poll: 'Voting ended',
}

function timestamp(value) {
  const raw = String(value || '')
  return Date.parse(/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(\.\d+)?$/.test(raw) ? raw.replace(' ', 'T') + 'Z' : raw)
}

// Merge only for rendering. The store, history, unread counts, search, and
// delivery/read receipts continue to work with real messages exclusively.
export function withRoomNotices(items, events, personal, hasMore) {
  if (!events?.length && !personal?.length) return items
  const notices = []
  const earliest = hasMore && items.length ? timestamp(items[0].created_at) : -Infinity
  function add(id, date, label, local = false) {
    const time = timestamp(date)
    if (!Number.isFinite(time) || !label || time < earliest) return
    notices.push({ id, created_at: new Date(time).toISOString(), notice: label, local, _isNotice: true })
  }
  for (const event of events || []) {
    if (Object.hasOwn(groupChanges, event.kind)) add('group-event-' + event.id, event.created_at, groupChanges[event.kind])
  }
  for (const entry of personal || []) add(entry.id, entry.at, entry.label, entry.local)
  if (!notices.length) return items
  notices.sort((a, b) => timestamp(a.created_at) - timestamp(b.created_at))
  const out = []
  let cursor = 0
  for (const item of items) {
    const time = timestamp(item.created_at)
    while (cursor < notices.length && timestamp(notices[cursor].created_at) < time) out.push(notices[cursor++])
    out.push(item)
  }
  return out.concat(notices.slice(cursor))
}
