// Realtime and dialog-open handlers fetch immediately. This slower fallback
// catches missed broadcasts and changes made on another device.
export const CHAT_BADGE_REFRESH_MS = 120_000

export function refreshChatFeatures(store, { refreshBadges, inboxVisible, moodOpen, reconnectOpen, statusOpen }, now = Date.now()) {
  const flags = store.featureFlags
  const expired = (item) => item?.expires_at && Date.parse(item.expires_at) <= now

  // Mood badges are also shown in an open conversation's header.
  if (flags.mood_connect !== false && (
    refreshBadges || moodOpen || expired(store.myMood) || store.friendMoods.some(expired)
  )) {
    store.fetchMoodState()
  }
  if (flags.reconnect_mvp !== false && (reconnectOpen || (inboxVisible && refreshBadges))) {
    store.fetchReconnectState()
  }
  if (flags.status_stories !== false && (inboxVisible || statusOpen)) {
    if (refreshBadges || statusOpen || store.myStatuses.some(expired) ||
        store.friendStatuses.some((friend) => friend.statuses?.some(expired))) {
      store.fetchStatuses()
    }
  }
}
