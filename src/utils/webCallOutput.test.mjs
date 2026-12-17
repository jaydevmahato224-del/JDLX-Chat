import test from 'node:test'
import assert from 'node:assert/strict'
import { createWebCallOutput, webCallOutputs } from './webCallOutput.js'

const output = (deviceId, label) => ({ kind: 'audiooutput', deviceId, label })
const phone = [output('phone', 'Built-in speaker'), output('receiver', 'Phone receiver')]
const buds = output('buds', 'Bluetooth headphones')

function setup(t) {
  const original = ['navigator', 'HTMLMediaElement'].map((key) =>
    [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  const media = new EventTarget()
  media.devices = [...phone, buds]
  media.enumerateDevices = async () => media.devices
  const changes = []
  class AudioElement {
    sinkId = ''
    async setSinkId(id) {
      changes.push(id)
      this.sinkId = id
    }
  }
  const audio = new AudioElement()
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: media } })
  Object.defineProperty(globalThis, 'HTMLMediaElement', { configurable: true, value: AudioElement })
  t.after(() => {
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  })
  return { media, audio, changes, route: createWebCallOutput(() => audio) }
}

test('only accessible call outputs are considered, preferring the communications device', () => {
  assert.equal(webCallOutputs([{ ...buds, kind: 'audioinput' }, output('', 'AirPods'), output('hidden', '')]).headset, '')
  assert.equal(webCallOutputs([buds, output('more', 'AirPods')]).headset, '')
  assert.equal(webCallOutputs([output('music', 'Bluetooth soundbar')]).headset, '')
  assert.equal(webCallOutputs([buds, output('communications', 'Hands-Free Audio')]).headset, 'communications')
  assert.deepEqual(webCallOutputs([...phone, buds]), { headset: 'buds', ear: 'receiver', loud: 'phone' })
})

test('ringing only previews Bluetooth, start routes audio, a manual choice sticks until hangup', async (t) => {
  const { route, audio, media, changes } = setup(t)
  assert.equal((await route.refresh()).hasHeadset, true)
  assert.equal(changes.length, 0)
  assert.equal((await route.start(false, 'loud', false)).mode, 'headset')
  assert.equal(audio.sinkId, 'buds')
  await route.select('loud')
  media.devices = phone
  await route.refresh()
  media.devices = [...phone, buds]
  assert.equal((await route.refresh()).mode, 'loud')
  assert.equal(audio.sinkId, 'phone')
  await route.select('ear')
  assert.equal(audio.sinkId, 'receiver')
  await route.select('headset')
  assert.equal(audio.sinkId, 'buds')
  await route.stop()
  assert.equal(audio.sinkId, '')
  assert.equal((await route.start(true, 'ear', true)).mode, 'ear')
  assert.equal(audio.sinkId, 'receiver')
  await route.stop()
  assert.equal((await route.start(true, 'loud', false)).mode, 'headset')
})

test('devicechange routes a live call, handles disconnect and unsubscribes cleanly', async (t) => {
  const { media, route, audio } = setup(t)
  for (const video of [true, false]) {
    media.devices = phone
    await route.start(video, 'loud', false)
    const changed = Promise.withResolvers()
    const unlisten = route.subscribe(changed.resolve)
    media.devices = [...phone, buds]
    media.dispatchEvent(new Event('devicechange'))
    assert.equal((await changed.promise).mode, 'headset')
    unlisten()
    media.devices = phone
    media.dispatchEvent(new Event('devicechange'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(audio.sinkId, 'buds')
    const state = await route.refresh()
    assert.equal(state.mode, video ? 'loud' : 'ear')
    assert.equal(state.hasHeadset, false)
    assert.equal(audio.sinkId, video ? 'phone' : 'receiver')
    await route.stop()
  }
})

test('unsupported and denied devices leave browser playback intact', async (t) => {
  const { media, audio, route } = setup(t)
  audio.setSinkId = async () => { throw new Error('Permission denied') }
  const state = await route.start(false, 'headset', false)
  assert.equal(state.mode, 'ear')
  assert.equal(audio.sinkId, '')
  media.enumerateDevices = async () => { throw new Error('Not allowed') }
  assert.equal(await route.refresh(), null)
  delete globalThis.HTMLMediaElement
  assert.equal(await route.refresh(), null)
})

test('late detection and slow speaker changes cannot revive an ended call', async (t) => {
  const { media, route, audio, changes } = setup(t)
  const scan = Promise.withResolvers()
  media.enumerateDevices = () => scan.promise
  const starting = route.start(false, 'loud', false)
  await route.stop()
  scan.resolve([buds])
  assert.equal(await starting, null)
  assert.equal(changes.length, 0)
  const active = Promise.withResolvers()
  const slow = Promise.withResolvers()
  audio.setSinkId = async (id) => {
    if (id === 'buds') { active.resolve(); await slow.promise }
    audio.sinkId = id
  }
  const pending = route.start(false, 'loud', false)
  await active.promise
  const stopped = route.stop()
  slow.resolve()
  assert.equal(await pending, null)
  await stopped
  assert.equal(audio.sinkId, '')
})

test('an unplug during an unfinished Bluetooth selection restores the live voice output', async (t) => {
  const { media, audio, route } = setup(t)
  media.devices = phone
  await route.start(false, 'loud', false)
  const began = Promise.withResolvers()
  const finish = Promise.withResolvers()
  audio.setSinkId = async (id) => {
    if (id === 'buds') { began.resolve(); await finish.promise }
    audio.sinkId = id
  }
  media.devices = [...phone, buds]
  const plugging = route.refresh()
  await began.promise
  media.devices = phone
  const unplugging = route.refresh()
  finish.resolve()
  assert.equal(await plugging, null)
  assert.equal((await unplugging).mode, 'ear')
  assert.equal(audio.sinkId, 'receiver')
})
