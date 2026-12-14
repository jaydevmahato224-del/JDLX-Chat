import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MONETAG_INPAGE_BLOCK_END,
  MONETAG_INPAGE_BLOCK_START,
  MONETAG_INPAGE_SCRIPT_URL,
  MONETAG_INPAGE_ZONE_ID,
  applyMonetagInPagePushBlock,
  getMonetagInPageEnabled,
  isMonetagInPageEnabledForDocument,
  isValidMonetagInPageZone,
  monetagInPageHeadTags,
  parseMonetagInPageEnabled,
  resolveAllowedMonetagInPageHosts,
  resolveAllowedMonetagInPageZones,
} from './monetagInPage.js'
import { monetagHeadTags } from './websiteAds.js'

const page = (inner) => `<!doctype html><html><head><title>x</title>${inner}</head><body>ok</body></html>`
const block = `${MONETAG_INPAGE_BLOCK_START}<meta name="jdlx-monetag-inpage" content="1"><script src="/monetag-inpage.js" async></script>${MONETAG_INPAGE_BLOCK_END}`

test('In-Page Push switch is independent and fail-closed by default', () => {
  assert.equal(MONETAG_INPAGE_ZONE_ID, '12481770')
  assert.equal(MONETAG_INPAGE_SCRIPT_URL, 'https://nap5k.com/tag.min.js')
  assert.equal(isValidMonetagInPageZone('12481770'), true)
  assert.equal(isValidMonetagInPageZone(''), false)
  assert.equal(isValidMonetagInPageZone('12x'), false)

  for (const off of [undefined, null, '', '0', 'false', 'yes', 'on', 1, true, [], {}]) {
    assert.equal(parseMonetagInPageEnabled(off), false, String(off))
    assert.deepEqual(monetagInPageHeadTags({ MONETAG_INPAGE_PUSH_ENABLED: off }), [])
  }
  assert.deepEqual(monetagInPageHeadTags({}), [])
  assert.deepEqual(monetagInPageHeadTags(null), [])
  for (const on of ['1', 'true', ' TRUE ', 'True']) {
    assert.equal(parseMonetagInPageEnabled(on), true, on)
    assert.deepEqual(
      monetagInPageHeadTags({ MONETAG_INPAGE_PUSH_ENABLED: on }),
      [{ tag: 'meta', attrs: { name: 'jdlx-monetag-inpage', content: '1' } }],
    )
  }

  // Turning In-Page Push off/on never changes the Direct Link behaviour.
  assert.deepEqual(monetagInPageHeadTags({ MONETAG_INPAGE_PUSH_ENABLED: '1' }).length, 1)
  assert.equal(monetagHeadTags({})[0].attrs.content, 'https://uplcm.com/4/12481716')
  assert.deepEqual(monetagHeadTags({ MONETAG_SMARTLINK: '' }), [])
})

test('SPA signal requires HTTPS and explicitly allowed official or build-configured hosts', () => {
  const doc = (content, allowedHosts = null) => ({
    head: {
      querySelector: () => (content === null ? null : {
        content,
        getAttribute: (name) => (name === 'data-allowed-hosts' ? allowedHosts : null),
      }),
    },
  })
  const origin = 'https://jdlx-chat.vercel.app'
  assert.equal(isMonetagInPageEnabledForDocument(doc('1'), origin), true)
  assert.equal(isMonetagInPageEnabledForDocument(doc('1'), 'https://chat.jdlxmobile.in'), true)
  assert.equal(isMonetagInPageEnabledForDocument(doc('1'), 'https://www.chat.jdlxmobile.in'), true)
  assert.equal(isMonetagInPageEnabledForDocument(doc('1'), 'https://preview.example'), false)
  assert.equal(
    isMonetagInPageEnabledForDocument(doc('1', 'jdlx-chat-git-feat.vercel.app'), 'https://jdlx-chat-git-feat.vercel.app'),
    true,
  )
  assert.equal(
    isMonetagInPageEnabledForDocument(doc('1', 'jdlx-chat-git-feat.vercel.app'), 'https://evil-jdlx.vercel.app'),
    false,
  )
  assert.equal(isMonetagInPageEnabledForDocument(doc('1'), 'http://jdlx-chat.vercel.app'), false)
  assert.equal(isMonetagInPageEnabledForDocument(doc('true'), origin), false)
  assert.equal(isMonetagInPageEnabledForDocument(doc(null), origin), false)
  assert.equal(isMonetagInPageEnabledForDocument(null, origin), false)
  assert.equal(isMonetagInPageEnabledForDocument(undefined, undefined), false)
  assert.equal(isMonetagInPageEnabledForDocument({ head: { querySelector: () => { throw new Error('x') } } }, origin), false)
})

test('getMonetagInPageEnabled reads the SPA signal fail-closed', (t) => {
  const doc = (content) => ({ head: { querySelector: () => (content === null ? null : { content }) } })
  const setGlobals = (documentValue, origin) => {
    globalThis.document = documentValue
    globalThis.window = { location: { origin } }
    t.after(() => { delete globalThis.document; delete globalThis.window })
  }
  setGlobals(doc('1'), 'https://jdlx-chat.vercel.app')
  assert.equal(getMonetagInPageEnabled(), true)
  setGlobals(doc('1'), 'https://preview.example')
  assert.equal(getMonetagInPageEnabled(), false)
  setGlobals(doc(null), 'https://jdlx-chat.vercel.app')
  assert.equal(getMonetagInPageEnabled(), false)
  setGlobals({ head: { querySelector: () => { throw new Error('x') } } }, 'https://jdlx-chat.vercel.app')
  assert.equal(getMonetagInPageEnabled(), false)
})

test('isolated page block is stripped when disabled and kept exactly once when enabled', () => {
  const html = page(block)
  const disabled = applyMonetagInPagePushBlock(html, false)
  assert.equal(disabled.includes('/monetag-inpage.js'), false)
  assert.equal(disabled.includes('jdlx-monetag-inpage'), false)
  assert.equal(disabled.includes(MONETAG_INPAGE_BLOCK_START), false)
  assert.equal(disabled.includes('<body>ok</body>'), true)

  const enabled = applyMonetagInPagePushBlock(html, true)
  assert.equal(enabled, html)
  assert.equal(enabled.split('/monetag-inpage.js').length - 1, 1)
  // Idempotent: applying the enabled transform twice never duplicates the loader.
  assert.equal(applyMonetagInPagePushBlock(enabled, true), enabled)
  // Disabled output stays disabled when transformed again.
  assert.equal(applyMonetagInPagePushBlock(disabled, false), disabled)
})

test('missing or duplicated loader block fails loudly only when enabled', () => {
  const bare = page('')
  assert.equal(applyMonetagInPagePushBlock(bare, false), bare)
  assert.throws(() => applyMonetagInPagePushBlock(bare, true), /missing/)
  assert.throws(() => applyMonetagInPagePushBlock(page(block + block), false), /duplicate/)
  assert.throws(() => applyMonetagInPagePushBlock(page(block + block), true), /duplicate/)
  assert.throws(() => applyMonetagInPagePushBlock(null, false), /string/)
})

test('resolveAllowedMonetagInPageZones keeps default zone and injects allowlist meta', () => {
  assert.deepEqual(resolveAllowedMonetagInPageZones({}), ['12481770'])
  assert.deepEqual(
    resolveAllowedMonetagInPageZones({ MONETAG_ALLOWED_ZONES: '11223344, bad, 12481770, 55667788' }),
    ['12481770', '11223344', '55667788'],
  )
  const hosts = resolveAllowedMonetagInPageHosts({
    MONETAG_ALLOWED_HOSTS: 'custom.example.com, https://evil/path, localhost',
    VERCEL_URL: 'jdlx-chat-git-fix.vercel.app',
  })
  assert.ok(hosts.includes('jdlx-chat.vercel.app'))
  assert.ok(hosts.includes('chat.jdlxmobile.in'))
  assert.ok(hosts.includes('custom.example.com'))
  assert.ok(hosts.includes('jdlx-chat-git-fix.vercel.app'))
  assert.equal(hosts.includes('localhost'), false)

  const html = page(`${MONETAG_INPAGE_BLOCK_START}<meta name="jdlx-monetag-inpage" content="1" /><meta name="jdlx-monetag-inpage-zone" content="12481770" data-allowed-zones="12481770" /><script src="/monetag-inpage.js"></script>${MONETAG_INPAGE_BLOCK_END}`)
  const updated = applyMonetagInPagePushBlock(html, true, ['12481770', '11223344'], hosts)
  assert.match(updated, /data-allowed-zones="12481770,11223344"/)
  assert.match(updated, /data-allowed-hosts="[^"]*jdlx-chat-git-fix\.vercel\.app/)

  const headWithHosts = monetagInPageHeadTags({
    MONETAG_INPAGE_PUSH_ENABLED: '1',
    VERCEL_URL: 'jdlx-chat-git-fix.vercel.app',
  })
  assert.match(headWithHosts[0].attrs['data-allowed-hosts'], /jdlx-chat-git-fix\.vercel\.app/)
})
