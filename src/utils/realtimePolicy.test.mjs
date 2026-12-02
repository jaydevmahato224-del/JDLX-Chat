import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveRealtimeChannelConfig } from './realtimePolicy.js'

test('Audit #10: private realtime channel failure fails closed and never falls back to public chat_user_<id>', () => {
  assert.deepEqual(
    resolveRealtimeChannelConfig({ privateChannelsEnabled: true, privateReady: false }),
    {
      shouldSubscribe: false,
      isPrivate: false,
      allowPublicUserBroadcast: false,
    }
  )

  assert.deepEqual(
    resolveRealtimeChannelConfig({ privateChannelsEnabled: true, privateReady: true }),
    {
      shouldSubscribe: true,
      isPrivate: true,
      allowPublicUserBroadcast: false,
    }
  )

  assert.deepEqual(
    resolveRealtimeChannelConfig({ privateChannelsEnabled: false, privateReady: false }),
    {
      shouldSubscribe: true,
      isPrivate: false,
      allowPublicUserBroadcast: true,
    }
  )
})
