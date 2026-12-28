import assert from 'node:assert/strict'
import test from 'node:test'
import { installDomShims, loadVirtualJsxModule, renderComponent } from './helpers/renderReact.mjs'

async function callFixture(t) {
  installDomShims(t)
  const { useChatStore: store, SpeakerSwitch, supabase } = await loadVirtualJsxModule(`
    export { useChatStore } from './src/store/useChatStore.js'
    export { default as SpeakerSwitch } from './src/components/SpeakerSwitch.jsx'
    export { supabase } from './src/utils/supabaseClient.js'
  `, 'call-audio-switch')
  t.after(() => supabase?.auth?.stopAutoRefresh?.())
  store.setState({ activeCall: { roomId: 7, callType: 'voice', state: 'ringing' }, callIsMuted: true })
  const render = () => renderComponent(SpeakerSwitch, {
    mode: store.getState().callSpeakerMode, headsetInfo: store.getState().callHeadsetInfo,
  })
  return { store, render }
}

const connected = { hasHeadset: true, headsetType: 'bluetooth', mode: 'loud', routeManaged: false }
const disconnected = { hasHeadset: false, headsetType: '' }

test('idle call cleanup leaves vibration alone and an active ringtone stops just once', async t => {
  installDomShims(t)
  const original = Object.getOwnPropertyDescriptor(navigator, 'vibrate')
  const calls = []
  Object.defineProperty(navigator, 'vibrate', { configurable: true, value: pattern => calls.push(pattern) })
  t.after(() => {
    if (original) Object.defineProperty(navigator, 'vibrate', original)
    else delete navigator.vibrate
  })
  const { startIncomingRingtone, stopIncomingRingtone, stopAllCallSounds } = await import('../src/utils/sounds.js')
  stopIncomingRingtone()
  stopAllCallSounds()
  assert.deepEqual(calls, [])
  startIncomingRingtone()
  stopIncomingRingtone()
  stopAllCallSounds()
  assert.deepEqual(calls, [0])
})

test('Bluetooth is selectable while ringing, honors manual choices and leaves mute and call state alone', async (t) => {
  const { store, render } = await callFixture(t)
  const chat = store.getState()
  assert.doesNotMatch(render(), /Bluetooth/)
  chat.applyNativeAudioRoutesPayload(connected)
  assert.equal(store.getState().callSpeakerMode, 'headset')
  assert.equal(store.getState().callIsSpeakerOn, false)
  assert.match(render(), /aria-checked="true" aria-label="Switch to Bluetooth headset"/)
  chat.setSpeakerMode('loud')
  chat.applyNativeAudioRoutesPayload(connected)
  assert.equal(store.getState().callSpeakerMode, 'loud')
  assert.equal(store.getState().callIsSpeakerOn, true)
  chat.setSpeakerMode('headset')
  chat.applyNativeAudioRoutesPayload(disconnected)
  assert.equal(store.getState().callSpeakerMode, 'ear')
  assert.doesNotMatch(render(), /Bluetooth/)
  assert.equal(store.getState().callIsMuted, true)
  assert.equal(store.getState().activeCall, chat.activeCall)
})

test('native fallback, legacy device changes and video unplug respect the effective route', async (t) => {
  const { store, render } = await callFixture(t)
  const chat = store.getState()
  store.setState({ activeCall: { roomId: 7, callType: 'video', state: 'active' } })
  chat.applyNativeAudioRoutesPayload({ hasHeadset: true, headsetType: 'bluetooth' })
  assert.equal(store.getState().callSpeakerMode, 'headset')
  chat.applyNativeAudioRoutesPayload({ ...connected, routeManaged: true, mode: 'loud' })
  assert.equal(store.getState().callSpeakerMode, 'loud')
  chat.applyNativeAudioRoutesPayload({ ...connected, routeManaged: true, mode: 'headset' })
  assert.equal(store.getState().callSpeakerMode, 'headset')
  chat.applyNativeAudioRoutesPayload({ mode: 'loud' })
  assert.equal(store.getState().callSpeakerMode, 'headset')
  chat.applyNativeAudioRoutesPayload(disconnected)
  assert.equal(store.getState().callSpeakerMode, 'loud')
  chat.applyNativeAudioRoutesPayload({ hasHeadset: true, headsetType: 'wired' })
  assert.match(render(), /Switch to wired headset/)
  assert.equal(store.getState().callSpeakerMode, 'loud')
})

test('ending the call clears the route and ignores late device events', async (t) => {
  const { store } = await callFixture(t)
  const chat = store.getState()
  chat.applyNativeAudioRoutesPayload(connected)
  chat.setSpeakerMode('ear')
  chat.cleanupCallResources()
  chat.applyNativeAudioRoutesPayload(connected)
  assert.equal(store.getState().activeCall, null)
  assert.equal(store.getState().callHeadsetInfo.connected, false)
  assert.equal(store.getState().callSpeakerMode, 'loud')
  store.setState({ activeCall: { roomId: 8, callType: 'voice', state: 'ringing' } })
  chat.applyNativeAudioRoutesPayload(connected)
  assert.equal(store.getState().callSpeakerMode, 'headset')
})
