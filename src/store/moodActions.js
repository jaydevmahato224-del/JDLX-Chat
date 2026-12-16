import { activeMood, checkinHandled, dailySelection, localDay, localZone, rememberCheckin } from '../utils/dailyMood.js'

const validOptions = list => Array.isArray(list) && list.every(item =>
  typeof item?.key === 'string' && typeof item.label === 'string' && typeof item.emoji === 'string'
  && (item.hint == null || typeof item.hint === 'string')
)

// Keep the two reads independent. A slow friend list must not delay check-in
// or let a stale request overwrite a more recent selection.
export function createMoodActions(set, get, apiFetch, getClientPlatform) {
  let readVersion = 0
  let writeVersion = 0
  const current = uid => uid && get().chatUser?.id === uid && get().chatToken

  async function syncCheckin(uid, skip) {
    if (!current(uid)) return
    try {
      await apiFetch('/chat/mood/check-in', {
        method: 'PUT', body: JSON.stringify({ timezone: localZone(), skip }), timeoutMs: 8000,
      })
    } catch { /* A reminder or skip sync must never block chat. */ }
  }

  async function fetchMoodState() {
    const { chatUser, chatToken, featureFlags } = get()
    const uid = chatUser?.id
    if (!current(uid) || featureFlags.mood_connect === false) return
    const version = ++readVersion
    const write = writeVersion
    const startedAt = Date.now()
    const read = async path => {
      try {
        const res = await apiFetch(path, { headers: { Authorization: `Bearer ${chatToken}` } })
        const json = await res.json()
        if (res.ok && json?.success && current(uid) && version === readVersion) return json.data
      } catch { /* Keep the last good snapshot on transient errors. */ }
    }
    await Promise.all([
      read('/chat/mood').then(data => {
        if (!data || write !== writeVersion || get().moodSaving || !Object.hasOwn(data, 'mood')) return
        const patch = { myMood: activeMood(data.mood) }
        if (validOptions(data.catalog)) patch.moodCatalog = data.catalog
        if (validOptions(data.quick_replies)) patch.moodQuickReplies = data.quick_replies
        if (data.checkin && typeof data.checkin === 'object' && !Array.isArray(data.checkin) && (!data.mood || patch.myMood)) {
          patch.moodCheckin = { ...data.checkin, uid, startedAt }
          // Retry a local skip if connectivity was lost before the server recorded it.
          const missed = !patch.myMood && data.checkin.handled_day !== localDay()
            && checkinHandled(uid, get().moodCheckin, null)
          if (missed) patch.moodCheckin.handled_day = localDay()
          if (missed || data.checkin.timezone !== localZone()) syncCheckin(uid, missed)
        }
        set(patch)
      }),
      read('/chat/friends/moods').then(data => {
        if (!data) return
        const patch = {}
        if (Array.isArray(data.friend_moods)) {
          patch.friendMoods = data.friend_moods.filter(m =>
            ['number', 'string'].includes(typeof m?.user_id) && m.visibility !== 'hidden' && activeMood(m)
          )
        }
        if (Array.isArray(data.recent_responses)) {
          patch.moodResponses = data.recent_responses.filter(row => row && [
            row.sender_name, row.sender_username, row.response_emoji, row.response_label,
          ].every(value => value == null || typeof value === 'string'))
        }
        set(patch)
      }),
    ])
  }

  async function changeMood(payload) {
    const { chatToken, chatUser, myMood, moodSaving } = get()
    const uid = chatUser?.id
    if (!current(uid) || moodSaving) return { success: false }
    const version = ++writeVersion
    const day = localDay()
    let committed = false
    const clearing = payload === null
    const optimistic = payload?.for_today ? dailySelection(payload.mood_key, myMood) : myMood
    set({ moodSaving: true, myMood: clearing ? null : optimistic })
    try {
      const platform = getClientPlatform()
      const res = await apiFetch('/chat/mood', {
        method: clearing ? 'DELETE' : 'PUT',
        headers: { Authorization: `Bearer ${chatToken}`, 'X-JDLX-Platform': platform },
        body: JSON.stringify({ ...payload, timezone: localZone(), platform }),
      })
      const json = await res.json().catch(() => null)
      if (!current(uid) || version !== writeVersion) return { success: false }
      const mood = clearing ? null : activeMood(json?.data?.mood)
      if (res.ok && (clearing ? json?.success !== false : json?.success && mood)) {
        committed = true
        rememberCheckin(uid, day)
        set({ myMood: mood, moodCheckin: { uid, handled_day: day } })
        return { success: true, mood }
      }
      return { success: false, error: json?.message || json?.error || 'Could not update mood' }
    } catch {
      return { success: false, error: 'Could not update mood. Check your connection.' }
    } finally {
      if (current(uid) && version === writeVersion) {
        ++writeVersion
        set(committed ? { moodSaving: false } : { moodSaving: false, myMood: activeMood(myMood) })
      }
    }
  }

  return {
    fetchMoodState,
    saveMyMood: payload => changeMood(payload || {}),
    clearMyMood: async () => (await changeMood(null)).success,
    skipMoodCheckin() {
      const uid = get().chatUser?.id
      if (!current(uid)) return
      const day = localDay()
      rememberCheckin(uid, day)
      set({ moodCheckin: { uid, handled_day: day } })
      syncCheckin(uid, true)
    },
    expireMoods() {
      const { myMood, friendMoods } = get()
      const friends = friendMoods.filter(m => activeMood(m))
      if (friends.length !== friendMoods.length || myMood && !activeMood(myMood)) {
        set({ myMood: activeMood(myMood), friendMoods: friends })
      }
    },
  }
}
