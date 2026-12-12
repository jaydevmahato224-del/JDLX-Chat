import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'

test('ads recover on the same screen and stop when the placement becomes ineligible', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const windowEvents = new EventTarget()
  globalThis.window = Object.assign(windowEvents, {
    matchMedia: () => Object.assign(new EventTarget(), { matches: true }),
  })
  globalThis.document = Object.assign(new EventTarget(), { hidden: false })
  const calls = []
  let fillBanner = false
  globalThis.testAds = {
    initialize: async () => ({ ready: true }),
    showNative: async () => {
      calls.push('native')
      return { shown: false }
    },
    showBanner: async () => {
      calls.push('banner')
      return { shown: fillBanner }
    },
    hideAll: async () => { calls.push('hide') },
  }
  const hooks = registerHooks({
    resolve(name, context, next) {
      const sources = {
        '@capacitor/core': 'export const Capacitor = {isNativePlatform: () => true}; export const registerPlugin = () => globalThis.testAds',
        '../config.js': 'export const API_BASE_URL = "/api"; export const isCapacitorNative = () => true',
      }
      if (context.parentURL?.endsWith('/adManager.js') && Object.hasOwn(sources, name)) {
        return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(sources[name]) }
      }
      return next(name, context)
    },
  })
  t.after(() => {
    hooks.deregister()
    delete globalThis.window
    delete globalThis.document
    delete globalThis.testAds
  })
  let configAvailable = false
  let enabled = true
  const fetchConfig = t.mock.method(globalThis, 'fetch', async () => {
    if (!configAvailable) throw new Error('offline')
    return Response.json({ data: { ads_enabled: enabled, ads_banner_enabled: true, ads_native_enabled: true } })
  })
  const ads = await import('../src/utils/adManager.js')
  ads.initAds()
  ads.setAdsRoute('/chat')
  const list = { placement: 'chat_list', eligible: true, formats: { banner: true, native: true } }
  ads.setAdsContext(list)
  await flush()
  assert.deepEqual(calls, [])
  configAvailable = true
  windowEvents.dispatchEvent(new Event('online'))
  await flush()
  assert.deepEqual(calls, ['native', 'banner', 'hide'])

  fillBanner = true
  t.mock.timers.tick(60_000)
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, 'banner')
  const afterFill = calls.length
  t.mock.timers.tick(240_000)
  await flush()
  assert.equal(calls.length, afterFill) // keep the filled fallback on config refresh

  enabled = false
  t.mock.timers.tick(300_000)
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, null)
  assert.equal(calls.at(-1), 'hide')
  const whenDisabled = calls.length
  enabled = true
  t.mock.timers.tick(300_000)
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, 'banner')
  assert.deepEqual(calls.slice(whenDisabled), ['native', 'banner'])

  fillBanner = false
  ads.setAdsContext(null)
  ads.setAdsRoute('/about')
  ads.setAdsContext({ placement: 'about_page', eligible: true, formats: { banner: true } })
  await flush()
  assert.deepEqual(calls.slice(-2), ['banner', 'hide'])
  fillBanner = true
  t.mock.timers.tick(60_000)
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, 'banner')
  document.hidden = true
  document.dispatchEvent(new Event('visibilitychange'))
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, null)
  fillBanner = false
  document.hidden = false
  document.dispatchEvent(new Event('visibilitychange'))
  await flush()
  assert.deepEqual(calls.slice(-2), ['banner', 'hide'])
  ads.setAdsContext(null)
  const beforeLeaving = [calls.length, fetchConfig.mock.callCount()]
  t.mock.timers.tick(900_000)
  await flush()
  assert.deepEqual([calls.length, fetchConfig.mock.callCount()], beforeLeaving)
})
