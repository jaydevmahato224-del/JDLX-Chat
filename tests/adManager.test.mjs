import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { monetagHeadTags, parseSponsoredLink } from '../src/utils/websiteAds.js'

async function setupAds(t, { native = true, origin, link, inpage = false, play = false } = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const windowEvents = new EventTarget()
  globalThis.window = Object.assign(windowEvents, {
    location: { origin },
    matchMedia: () => Object.assign(new EventTarget(), { matches: true }),
  })
  globalThis.document = Object.assign(new EventTarget(), {
    hidden: false,
    head: {
      querySelector: name => {
        if (name === 'meta[name="jdlx-sponsored-link"]') return link ? { content: link } : null
        if (name === 'meta[name="jdlx-monetag-inpage"]') return inpage ? { content: '1' } : null
        return null
      },
    },
  })
  const calls = []
  const inventory = { fillBanner: false }
  globalThis.testAds = {
    initialize: async () => ({ ready: true }),
    showNative: async () => {
      calls.push('native')
      return { shown: false }
    },
    showBanner: async () => {
      calls.push('banner')
      return { shown: inventory.fillBanner }
    },
    hideAll: async () => { calls.push('hide') },
  }
  const hooks = registerHooks({
    resolve(name, context, next) {
      const sources = {
        './androidDistribution.js': `export const IS_PLAY_BUILD = ${play}`,
        '@capacitor/core': `export const Capacitor = {isNativePlatform: () => ${native}}; export const registerPlugin = () => globalThis.testAds`,
        '../config.js': `export const API_BASE_URL = "/api"; export const isCapacitorNative = () => ${native}`,
      }
      if (context.parentURL?.split('?')[0].endsWith('/adManager.js') && Object.hasOwn(sources, name)) {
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
  const ads = await import('../src/utils/adManager.js?' + encodeURIComponent(t.name))
  ads.initAds()
  return { ads, calls, inventory, windowEvents }
}

const website = { native: false, origin: 'https://jdlx-chat.vercel.app', link: 'https://uplcm.com/4/1234' }

test('Monetag only accepts a fixed, public Direct Link and respects an empty build override', () => {
  assert.deepEqual(monetagHeadTags({ MONETAG_SMARTLINK: '' }), [])
  assert.equal(monetagHeadTags({ MONETAG_SMARTLINK: website.link })[0].attrs.content, website.link)
  for (const link of ['javascript:alert(1)', 'https://uplcm.com.evil.invalid/4/1', 'https://uplcm.com/4/1?uid=1', '<script>']) {
    assert.equal(parseSponsoredLink(link), '')
    assert.throws(() => monetagHeadTags({ MONETAG_SMARTLINK: link }), /MONETAG_SMARTLINK/)
  }
})

test('In-Page Push signal switches the web slot to the framed inpage format', async t => {
  const { ads, calls } = await setupAds(t, { ...website, inpage: true })
  const initialize = t.mock.method(globalThis.testAds, 'initialize')
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    data: { ads_enabled: true, ads_banner_enabled: true, ads_native_enabled: true },
  }))
  ads.setAdsRoute('/chat')
  ads.setAdsContext({ placement: 'chat_list', eligible: true, formats: { banner: true, native: true } })
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, 'inpage')
  assert.equal(ads.getAdsSnapshot().spacerPx, 0)
  ads.revealAdFrame()
  assert.equal(ads.getAdsSnapshot().spacerPx, 124)
  assert.equal(ads.getAdsSnapshot().sponsoredLink, undefined)
  // Opening a conversation (context ineligible) removes the framed slot entirely.
  ads.setAdsContext({ placement: 'chat_list', eligible: false, formats: { banner: true, native: true } })
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, null)
  assert.equal(ads.getAdsSnapshot().spacerPx, 0)
  ads.revealAdFrame()
  assert.equal(ads.getAdsSnapshot().spacerPx, 0)
  assert.equal(initialize.mock.callCount(), 0)
  assert.deepEqual(calls, [])
})

test('an empty frame only falls back to a configured, eligible Direct Link for this visit', async t => {
  const { ads, calls } = await setupAds(t, { ...website, inpage: true })
  let enabled = true
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    data: { ads_enabled: enabled, ads_banner_enabled: true, ads_native_enabled: true },
  }))
  const list = { placement: 'chat_list', eligible: true, formats: { banner: true, native: true } }
  ads.setAdsRoute('/chat')
  ads.setAdsContext(list)
  await flush()
  ads.dismissEmptyAdFrame()
  await flush()
  assert.equal(ads.getAdsSnapshot().sponsoredLink, website.link)
  assert.equal(ads.getAdsSnapshot().spacerPx, 46)
  t.mock.timers.tick(300_000)
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, 'smartlink')
  ads.setAdsContext(null)
  ads.setAdsContext(list)
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, 'inpage')
  const resume = ads.pauseAdsForDialog()
  ads.dismissEmptyAdFrame()
  assert.equal(ads.getAdsSnapshot().spacerPx, 0)
  resume()
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, 'inpage')
  enabled = false
  t.mock.timers.tick(300_000)
  await flush()
  assert.equal(ads.getAdsSnapshot().spacerPx, 0)
  assert.deepEqual(calls, [])
})

test('In-Page Push is independent of the Direct Link and never falls through to Android', async t => {
  const { ads, calls } = await setupAds(t, { ...website, link: '', inpage: true })
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    data: { ads_enabled: true, ads_banner_enabled: true, ads_native_enabled: true },
  }))
  ads.setAdsRoute('/chat')
  ads.setAdsContext({ placement: 'chat_list', eligible: true, formats: { banner: true, native: true } })
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, 'inpage')
  ads.dismissEmptyAdFrame()
  await flush()
  assert.equal(ads.getAdsSnapshot().spacerPx, 0)
  assert.deepEqual(calls, [])
})

test('framed In-Page Push shows on wide/desktop while the Direct Link stays hidden there', async t => {
  const { ads, calls } = await setupAds(t, { ...website, inpage: true })
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    data: { ads_enabled: true, ads_banner_enabled: true, ads_native_enabled: true },
  }))
  window.matchMedia = () => ({ matches: false }) // wide viewport: mobile query does not match
  ads.setAdsRoute('/chat')
  ads.setAdsContext({ placement: 'chat_list', eligible: true, formats: { banner: true, native: true } })
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, 'inpage')
  assert.equal(ads.getAdsSnapshot().spacerPx, 0)
  ads.revealAdFrame()
  assert.equal(ads.getAdsSnapshot().spacerPx, 124)
  ads.dismissEmptyAdFrame()
  await flush()
  assert.equal(ads.getAdsSnapshot().spacerPx, 0)
  assert.equal(ads.getAdsSnapshot().sponsoredLink, undefined)
  assert.deepEqual(calls, [])
})

test('website ads respect the screen, dialogs, opt-out, width and banner switch without touching Start.io', async t => {
  const { ads, calls } = await setupAds(t, website)
  const init = t.mock.method(globalThis.testAds, 'initialize')
  let banner = true
  const config = t.mock.method(globalThis, 'fetch', async () => Response.json({
    data: { ads_enabled: true, ads_banner_enabled: banner, ads_native_enabled: true },
  }))
  const list = { placement: 'chat_list', eligible: true, formats: { banner: true, native: true } }
  const about = { placement: 'about_page', eligible: true, formats: { banner: true } }
  const link = () => ads.getAdsSnapshot().sponsoredLink
  ads.setAdsRoute('/login')
  ads.setAdsContext(list)
  await flush()
  assert.equal(config.mock.callCount(), 0)
  ads.setAdsRoute('/chat')
  await flush()
  assert.equal(link(), website.link)
  assert.equal(ads.getAdsSnapshot().spacerPx, 46)
  ads.setAdsContext({ ...list, eligible: false })
  assert.equal(link(), undefined)
  window.matchMedia = () => ({ matches: false })
  ads.setAdsContext(list)
  await flush()
  assert.equal(link(), undefined)
  ads.setAdsRoute('/about')
  ads.setAdsContext(about)
  await flush()
  assert.equal(link(), website.link)
  const resume = ads.pauseAdsForDialog()
  assert.equal(link(), undefined)
  resume()
  await flush()
  assert.equal(link(), website.link)
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => '1' } })
  try {
    await ads.evaluateAds()
    assert.equal(link(), undefined)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
  }
  await ads.evaluateAds()
  assert.equal(link(), website.link)
  banner = false
  t.mock.timers.tick(300_000)
  await flush()
  assert.equal(link(), undefined)
  assert.equal(ads.getAdsSnapshot().spacerPx, 0)
  assert.equal(init.mock.callCount(), 0)
  assert.deepEqual(calls, [])
})

for (const options of [{ ...website, link: '' }, { ...website, origin: 'https://preview.invalid' }]) {
  test('no website ad requests on ' + options.origin + ' without an authorized link', async t => {
    const { ads, calls } = await setupAds(t, options)
    const config = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected fetch') })
    ads.setAdsRoute('/about')
    ads.setAdsContext({ placement: 'about_page', eligible: true, formats: { banner: true } })
    await flush()
    assert.equal(ads.getAdsSnapshot().visibleFormat, null)
    assert.equal(config.mock.callCount(), 0)
    assert.deepEqual(calls, [])
  })
}

test('slow config and transient failures recover on About without a reload', async t => {
  const { ads, calls, inventory } = await setupAds(t)
  inventory.fillBanner = true
  const fetchConfig = t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      setTimeout(() => resolve(Response.json({
        data: { ads_enabled: true, ads_banner_enabled: true, ads_native_enabled: false },
      })), 8000)
    })
  })
  fetchConfig.mock.mockImplementationOnce(async () => Response.json({ data: {} }))
  ads.setAdsRoute('/about')
  ads.setAdsContext({ placement: 'about_page', eligible: true, formats: { banner: true } })
  await flush()
  assert.equal(ads.getAdsConfigSnapshot(), null)
  assert.equal((await ads.readAdStatus()).server, 'Invalid response')
  assert.deepEqual(calls, [])
  t.mock.timers.tick(3000)
  await flush()
  assert.equal(fetchConfig.mock.callCount(), 2)
  assert.equal((await ads.readAdStatus()).server, 'Loading…')
  t.mock.timers.tick(6000)
  await flush()
  assert.equal(fetchConfig.mock.calls[1].arguments[1].signal.aborted, false)
  assert.deepEqual(calls, [])
  t.mock.timers.tick(2000)
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, 'banner')
  assert.equal((await ads.readAdStatus()).server, 'Banners')
  assert.deepEqual(calls, ['banner'])
})

test('About reports the last SDK results without requesting ads or changing the retry schedule', async t => {
  const { ads, calls } = await setupAds(t)
  const fetchConfig = t.mock.method(globalThis, 'fetch', async () => Response.json({
    data: { ads_enabled: true, ads_banner_enabled: true, ads_native_enabled: true },
  }))
  const initialize = t.mock.method(globalThis.testAds, 'initialize')
  ads.setAdsRoute('/about')
  const resume = ads.pauseAdsForDialog()
  ads.setAdsContext({ placement: 'about_page', eligible: true, formats: { banner: true } })
  assert.deepEqual(await ads.readAdStatus(), { screen: 'Dialog open', server: 'Not checked', sdk: null })
  assert.equal(fetchConfig.mock.callCount(), 0)
  assert.equal(initialize.mock.callCount(), 0)
  globalThis.testAds.getAdDebugState = async () => ({
    isDebugBuild: false, init: 'callback', native: 'no-fill', listBanner: 'network', aboutBanner: 'timeout',
  })
  resume()
  await flush()
  for (let i = 0; i < 3; i++) {
    const status = await ads.readAdStatus()
    assert.equal(status.screen, 'Allowed')
    assert.equal(status.server, 'Cards + Banners')
    assert.equal(status.sdk.native, 'no-fill')
    assert.equal(status.sdk.listBanner, 'network')
    assert.equal(status.sdk.aboutBanner, 'timeout')
    t.mock.timers.tick(2000)
  }
  assert.deepEqual(calls, ['banner', 'hide'])
  assert.equal(initialize.mock.callCount(), 1)
  assert.equal(fetchConfig.mock.callCount(), 1)
  t.mock.timers.tick(54_000)
  await flush()
  assert.deepEqual(calls, ['banner', 'hide', 'banner', 'hide'])
})

test('config timeouts back off and a pending retry cannot open an ad inside a chat', async t => {
  const { ads, calls } = await setupAds(t)
  const fetchConfig = t.mock.method(globalThis, 'fetch', (_url, { signal }) =>
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })))
  ads.setAdsRoute('/chat')
  ads.setAdsContext({ placement: 'chat_list', eligible: true, formats: { native: true, banner: true } })
  for (const [index, delay] of [3000, 12000, 60000].entries()) {
    t.mock.timers.tick(15000)
    await flush()
    assert.equal(fetchConfig.mock.calls[index].arguments[1].signal.aborted, true)
    assert.equal((await ads.readAdStatus()).server, 'Timed out')
    t.mock.timers.tick(delay - 1)
    assert.equal(fetchConfig.mock.callCount(), index + 1)
    t.mock.timers.tick(1)
    await flush()
    assert.equal(fetchConfig.mock.callCount(), index + 2)
  }
  t.mock.timers.tick(15000)
  await flush()
  ads.setAdsContext(null)
  t.mock.timers.tick(90000)
  await flush()
  assert.equal(fetchConfig.mock.callCount(), 4)
  assert.deepEqual(calls, [])
})

test('a native card stays hidden until all blocking dialogs have closed', async t => {
  const { ads, calls } = await setupAds(t)
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    data: { ads_enabled: true, ads_banner_enabled: true, ads_native_enabled: true },
  }))
  globalThis.testAds.showNative = async () => {
    calls.push('native')
    return { shown: true }
  }
  ads.setAdsRoute('/chat')
  ads.setAdsContext({ placement: 'chat_list', eligible: true, formats: { native: true, banner: true } })
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, 'native')
  const closeRecovery = ads.pauseAdsForDialog()
  const closeUpdate = ads.pauseAdsForDialog()
  assert.equal(ads.getAdsSnapshot().visibleFormat, null)
  closeRecovery()
  await flush()
  assert.deepEqual(calls, ['native', 'hide'])
  closeUpdate()
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, 'native')
  assert.deepEqual(calls, ['native', 'hide', 'native'])
})

test('ads recover on the same screen and stop when the placement becomes ineligible', async t => {
  const { ads, calls, inventory, windowEvents } = await setupAds(t)
  let configAvailable = false
  let enabled = true
  const fetchConfig = t.mock.method(globalThis, 'fetch', async () => {
    if (!configAvailable) throw new Error('offline')
    return Response.json({ data: { ads_enabled: enabled, ads_banner_enabled: true, ads_native_enabled: true } })
  })
  ads.setAdsRoute('/chat')
  const list = { placement: 'chat_list', eligible: true, formats: { banner: true, native: true } }
  ads.setAdsContext(list)
  await flush()
  assert.equal((await ads.readAdStatus()).server, 'Network error')
  assert.deepEqual(calls, [])
  configAvailable = true
  windowEvents.dispatchEvent(new Event('online'))
  await flush()
  assert.deepEqual(calls, ['native', 'banner', 'hide'])

  inventory.fillBanner = true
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
  assert.equal((await ads.readAdStatus()).server, 'Ads off')
  assert.equal(ads.getAdsSnapshot().visibleFormat, null)
  assert.equal(calls.at(-1), 'hide')
  const whenDisabled = calls.length
  enabled = true
  t.mock.timers.tick(300_000)
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, 'banner')
  assert.deepEqual(calls.slice(whenDisabled), ['native', 'banner'])

  inventory.fillBanner = false
  ads.setAdsContext(null)
  ads.setAdsRoute('/about')
  ads.setAdsContext({ placement: 'about_page', eligible: true, formats: { banner: true } })
  await flush()
  assert.deepEqual(calls.slice(-2), ['banner', 'hide'])
  inventory.fillBanner = true
  t.mock.timers.tick(60_000)
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, 'banner')
  document.hidden = true
  document.dispatchEvent(new Event('visibilitychange'))
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, null)
  inventory.fillBanner = false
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

test('Play requires an explicit choice before SDK startup, respects refusal and can revoke after fill', async t => {
  const { ads, calls, inventory } = await setupAds(t, { play: true })
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const saved = new Map()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: k => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: k => saved.delete(k),
  } })
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old)
    else delete globalThis.localStorage
  })
  const init = t.mock.method(globalThis.testAds, 'initialize')
  inventory.fillBanner = true
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    data: { ads_enabled: true, ads_banner_enabled: true, ads_native_enabled: true },
  }))
  const list = { placement: 'chat_list', eligible: true, formats: { banner: true, native: true } }
  ads.setAdsRoute('/chat')
  ads.setAdsContext(list)
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, 'consent')
  const resume = ads.pauseAdsForDialog()
  assert.equal(ads.getAdsSnapshot().spacerPx, 0)
  resume()
  await flush()
  ads.setAdsOptOut(true)
  ads.allowPlayAds()
  await flush()
  assert.equal(ads.playAdsChoice(), 'off')
  assert.equal(ads.getAdsSnapshot().visibleFormat, null)
  assert.equal(init.mock.callCount(), 0)
  ads.setAdsOptOut(false)
  await flush()
  assert.equal(ads.playAdsChoice(), 'ask')
  assert.deepEqual(calls, [])
  ads.allowPlayAds()
  await flush()
  assert.equal(init.mock.callCount(), 1)
  assert.equal(ads.playAdsChoice(), 'on')
  assert.equal(ads.getAdsSnapshot().visibleFormat, 'banner')
  ads.setAdsOptOut(true)
  await flush()
  assert.equal(ads.getAdsSnapshot().visibleFormat, null)
  assert.deepEqual(calls, ['native', 'banner', 'hide'])
})
