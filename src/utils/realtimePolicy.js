/**
 * Security policy helper for Supabase Realtime channel subscriptions.
 * When private channels are required, a failure or missing token MUST fail
 * closed to authenticated HTTP polling rather than silently falling back to
 * unauthenticated public channels / public `chat_user_<id>` topics.
 */

export function resolveRealtimeChannelConfig({
  privateChannelsEnabled = true,
  privateReady = false,
} = {}) {
  if (privateChannelsEnabled) {
    if (!privateReady) {
      return {
        shouldSubscribe: false,
        isPrivate: false,
        allowPublicUserBroadcast: false,
      }
    }
    return {
      shouldSubscribe: true,
      isPrivate: true,
      allowPublicUserBroadcast: false,
    }
  }

  return {
    shouldSubscribe: true,
    isPrivate: false,
    allowPublicUserBroadcast: true,
  }
}
