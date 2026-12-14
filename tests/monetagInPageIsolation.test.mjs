import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { createHash } from 'node:crypto'

// Security/isolation audit for the Monetag In-Page Push integration.
// The ad script must be unreachable from the SPA shell (login, private
// chats, calls, authenticated screens) and may only run on the standalone
// public page /sponsored.html. See docs/advertising.md.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

test('Monetag In-Page Push script is absent from the SPA shell and service worker', () => {
  for (const path of ['index.html', 'public/sw.js', 'src/App.jsx', 'src/main.jsx']) {
    const source = read(path)
    assert.equal(source.includes('nap5k.com'), false, path)
    assert.equal(source.includes('12481770'), false, path)
    // The worker only mentions the loader in its network-only bypass.
    if (path !== 'public/sw.js') assert.equal(source.includes('monetag-inpage'), false, path)
  }
  // The verification meta tag and PWA shell stay exactly as they were.
  assert.match(read('index.html'), /<meta name="monetag" content="41f8576d6902e5aae997696af1f80536">/)
})

test('sponsored navigation and loader bypass the PWA fallback while chat still works offline', async () => {
  const origin = 'https://jdlx-chat.vercel.app'
  const listeners = {}
  const cached = { appShell: true }
  runInNewContext(read('public/sw.js'), {
    self: {
      location: { origin },
      addEventListener(type, handler) { listeners[type] = handler },
    },
    URL, AbortController,
    setTimeout() {},
    fetch: async () => { throw new Error('offline') },
    caches: { open: async () => ({ match: async path => path === '/index.html' ? cached : null }) },
  })
  function intercept(path, mode = 'navigate') {
    let result
    listeners.fetch({
      request: { method: 'GET', mode, url: origin + path },
      respondWith(promise) { result = promise },
    })
    return result
  }
  assert.equal(intercept('/sponsored.html'), undefined)
  assert.equal(intercept('/sponsored'), undefined)
  assert.equal(intercept('/monetag-inpage.js', 'no-cors'), undefined)
  assert.equal(await intercept('/chat'), cached)
  assert.equal(typeof listeners.push, 'function')
})

test('isolated public page carries no app bundle, storage or session surface', () => {
  const page = read('public/sponsored.html')
  assert.equal(page.includes('/src/main.jsx'), false)
  assert.equal(page.includes('type="module"'), false)
  assert.equal(page.includes('localStorage'), false)
  assert.equal(page.includes('sessionStorage'), false)
  assert.equal(page.includes('document.cookie'), false)
  assert.equal(page.includes('<form'), false)
  // Official APK download stays independent of sponsorship.
  assert.match(page, /href="\/downloads\/official-chat\.apk"/)
  // Exactly one delimited loader block for the build switch to keep/strip.
  assert.equal(page.split('JDLX_MONETAG_INPAGE_PUSH_START').length - 1, 1)
  assert.equal(page.split('JDLX_MONETAG_INPAGE_PUSH_END').length - 1, 1)
  assert.match(page, /<meta name="robots" content="noindex, nofollow" \/>/)
})

test('the isolated loader uses the exact publisher tag once, with no access to app data', () => {
  const loader = read('public/monetag-inpage.js')
  // The tag itself is unchanged; only the zone value is resolved (validated
  // ?zone= param from the framing app, else the shipped default below).
  const snippet = `(function(s){s.dataset.zone=ZONE,s.src='https://nap5k.com/tag.min.js'})([document.documentElement, document.body].filter(Boolean).pop().appendChild(document.createElement('script')))`
  assert.equal(loader.split(snippet).length, 2)
  assert.match(read('public/sponsored.html'), /<meta name="referrer" content="no-referrer" \/>[\s\S]*<script src="\/monetag-inpage\.js"><\/script>[\s\S]*<\/head>/)
  assert.match(loader, /zoneParam.*12481770/)
  assert.match(loader, /URLSearchParams\(window\.location\.search\)/)
  assert.match(loader, /var SRC = 'https:\/\/nap5k\.com\/tag\.min\.js'/)
  assert.match(loader, /jdlx-chat\.vercel\.app/)
  assert.match(loader, /\/sponsored\.html/)
  assert.match(loader, /script\[data-zone=/)
  assert.match(loader, /__jdlxMonetagInPageLoaded/)
  assert.match(loader, /catch/)
  for (const forbidden of [
    'localStorage', 'sessionStorage', 'document.cookie', 'fetch(', 'XMLHttpRequest',
    'WebSocket', 'requestPermission', 'chatToken', 'password', 'privateKey',
  ]) {
    assert.equal(loader.includes(forbidden), false, forbidden)
  }
})

test('only About may link to the isolated page; chat and login never reference it', () => {
  const about = read('src/pages/AboutApp.jsx')
  assert.match(about, /isMonetagInPageEnabledForDocument/)
  assert.match(about, /href="\/sponsored\.html"/)
  for (const path of ['src/pages/ChatConversation.jsx', 'src/pages/ChatLogin.jsx', 'src/App.jsx']) {
    assert.equal(read(path).includes('sponsored.html'), false, path)
    assert.equal(read(path).includes('monetagInPage'), false, path)
  }
})

test('chat-list slot frames the isolated page instead of loading Monetag in the SPA', () => {
  const slot = read('src/components/ChatAdSlot.jsx')
  assert.match(slot, /visibleFormat === 'inpage'/)
  assert.match(slot, /\/sponsored\.html\?zone=/)
  assert.match(slot, /\/sponsored\.html#slot/)
  assert.match(slot, /sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"/)
  assert.match(slot, /event\.source !== frame\.current\?\.contentWindow/)
  assert.match(slot, /visibility: ready \? 'visible' : 'hidden'/)
  assert.match(read('public/sponsored.html'), /html:is\(:target, \.framed\) \.wrap \{ display: none;/)
  assert.match(slot, /scrolling="no"/)
  assert.match(slot, /Sponsored · Monetag/)
  assert.equal(slot.includes('nap5k.com'), false)
  assert.equal(slot.includes('createElement'), false)
  // Removing the slot (chat/call/dialog open) removes the frame and its script.
  assert.match(slot, /snapshot\.visibleFormat === 'inpage'[\s\S]*<\/aside>/)
})

test('CSP keeps nap5k.com off the app and scopes it to the isolated page only', () => {
  const vercel = JSON.parse(read('vercel.json'))
  const cspOf = (source) => {
    const entry = vercel.headers.find((h) => h.source === source)
    assert.ok(entry, source)
    return entry.headers.find((h) => h.key === 'Content-Security-Policy')?.value || ''
  }
  const appCsp = cspOf('/(.*)')
  assert.doesNotMatch(appCsp, /nap5k\.com|jhnwr\.com|rtmark\.net/)
  const hash = createHash('sha256').update(read('public/monetag-inpage.js').replaceAll('\r\n', '\n')).digest('base64')
  assert.equal(appCsp.includes(hash), false)
  for (const source of ['/sponsored.html', '/sponsored']) {
    const csp = cspOf(source)
    assert.ok(csp.includes(`script-src 'self' https://nap5k.com 'sha256-${hash}';`))
    assert.ok(csp.includes("connect-src 'self' https://nap5k.com https://jhnwr.com https://my.rtmark.net;"))
    assert.equal(/script-src[^;]*'unsafe-inline'/.test(csp), false, source)
    // 'self' only (the app's own chat/About shell may frame this page);
    // third-party framing stays blocked by object-src/default-src.
    assert.match(csp, /frame-ancestors 'self'/)
    assert.match(csp, /object-src 'none'/)
  }
  // The catch-all SPA rewrite must not swallow the isolated page.
  const sources = vercel.rewrites.map((r) => r.source)
  assert.ok(sources.indexOf('/sponsored') >= 0)
  assert.ok(sources.indexOf('/sponsored') < sources.indexOf('/(.*)'))

  const headers = read('public/_headers')
  const globalCspLine = headers.split('\n').find((l) => l.includes('Content-Security-Policy:'))
  assert.doesNotMatch(globalCspLine, /nap5k\.com|jhnwr\.com|rtmark\.net/)
  assert.equal(headers.split(cspOf('/sponsored.html')).length - 1, 2)
  assert.equal(globalCspLine.includes(hash), false)
})

test('a framed loader enforces the production host and signals only panel layout changes', () => {
  const messages = []
  const scripts = []
  const nodes = []
  let checkLayout
  const location = { protocol: 'https:', host: 'preview.invalid', pathname: '/sponsored.html' }
  const context = {
    window: {
      location, innerWidth: 360, innerHeight: 142,
      parent: { postMessage: (value, target) => {
        assert.equal(target, 'https://jdlx-chat.vercel.app')
        messages.push(value)
      } },
      getComputedStyle: node => node.style,
    },
    document: {
      documentElement: {
        classList: { add() {} },
        appendChild(script) { scripts.push(script); return script },
      },
      querySelector: selector => selector.startsWith('meta') ? { content: selector.includes('zone') ? '12481770' : '1' } : scripts[0],
      querySelectorAll: () => nodes,
      createElement: () => ({ dataset: {} }),
    },
    setInterval(callback) { checkLayout = callback },
    clearInterval() {},
  }
  const run = () => runInNewContext(read('public/monetag-inpage.js'), context)
  run()
  assert.deepEqual(scripts, [])
  location.host = 'jdlx-chat.vercel.app'
  run()
  run()
  assert.equal(scripts.length, 1)
  assert.equal(scripts[0].src, 'https://nap5k.com/tag.min.js')
  assert.equal(scripts[0].dataset.zone, '12481770')
  const rect = { top: 0, left: 0, bottom: 1, right: 1 }
  const style = { visibility: 'visible', opacity: '1' }
  nodes.push({ getBoundingClientRect: () => rect, style })
  checkLayout()
  Object.assign(rect, { right: 320, bottom: 96 })
  style.opacity = '0'
  checkLayout()
  assert.deepEqual(messages, ['jdlx:slot:ready'])
  style.opacity = '1'
  checkLayout()
  checkLayout()
  nodes.pop()
  checkLayout()
  assert.deepEqual(messages, ['jdlx:slot:ready', 'jdlx:slot:panel', 'jdlx:slot:empty'])
})

test('loader supports official custom domains and explicitly allowlisted preview hosts', () => {
  for (const [host, allowedHostsAttr, shouldLoad] of [
    ['chat.jdlxmobile.in', '', true],
    ['www.chat.jdlxmobile.in', '', true],
    ['jdlx-chat-git-preview.vercel.app', 'jdlx-chat-git-preview.vercel.app', true],
    ['evil-jdlx.vercel.app', 'jdlx-chat-git-preview.vercel.app', false],
  ]) {
    const scripts = []
    const posted = []
    const location = { protocol: 'https:', host, pathname: '/sponsored.html', search: '' }
    const win = {
      location,
      innerWidth: 360,
      innerHeight: 142,
      parent: { postMessage: (val, target) => posted.push({ val, target }) },
      getComputedStyle: () => ({ visibility: 'visible', opacity: '1' }),
    }
    const ctx = {
      window: win,
      URLSearchParams,
      document: {
        documentElement: {
          classList: { add() {} },
          appendChild(script) { scripts.push(script); return script },
        },
        querySelector: (selector) => {
          if (selector === 'meta[name="jdlx-monetag-inpage"]') {
            return {
              content: '1',
              getAttribute: (n) => (n === 'data-allowed-hosts' ? allowedHostsAttr : null),
            }
          }
          if (selector === 'meta[name="jdlx-monetag-inpage-zone"]') {
            return { content: '12481770', getAttribute: () => '12481770' }
          }
          return scripts[0]
        },
        querySelectorAll: () => [],
        createElement: () => ({ dataset: {} }),
      },
      setInterval: () => 0,
      clearInterval() {},
    }
    runInNewContext(read('public/monetag-inpage.js'), ctx)
    if (shouldLoad) {
      assert.equal(scripts.length, 1, host)
      assert.deepEqual(posted, [{ val: 'jdlx:slot:ready', target: `https://${host}` }])
    } else {
      assert.deepEqual(scripts, [], host)
      assert.deepEqual(posted, [], host)
    }
  }
})

test('loader ignores ?zone= hijacks on direct visits and rejects unallowlisted framed zones', () => {
  const runCase = ({ framed, search, allowedZones }) => {
    const scripts = []
    const win = {
      location: { protocol: 'https:', host: 'jdlx-chat.vercel.app', pathname: '/sponsored.html', search },
      innerWidth: 360,
      innerHeight: 142,
      getComputedStyle: () => ({ visibility: 'visible', opacity: '1' }),
    }
    win.parent = framed ? { postMessage() {} } : win
    const context = {
      window: win,
      URLSearchParams,
      document: {
        documentElement: {
          classList: { add() {} },
          appendChild(script) { scripts.push(script); return script },
        },
        querySelector: (selector) => {
          if (selector === 'meta[name="jdlx-monetag-inpage"]') return { content: '1' }
          if (selector === 'meta[name="jdlx-monetag-inpage-zone"]') {
            return {
              content: '12481770',
              getAttribute: (name) => (name === 'data-allowed-zones' ? allowedZones : null),
            }
          }
          return scripts[0]
        },
        querySelectorAll: () => [],
        createElement: () => ({ dataset: {} }),
      },
      setInterval: () => 0,
      clearInterval() {},
    }
    runInNewContext(read('public/monetag-inpage.js'), context)
    return scripts[0]?.dataset?.zone
  }

  // Direct visit (?zone=99999999 or even ?zone=11223344) cannot hijack our public page.
  assert.equal(runCase({ framed: false, search: '?zone=99999999', allowedZones: '12481770,11223344' }), '12481770')
  assert.equal(runCase({ framed: false, search: '?zone=11223344', allowedZones: '12481770,11223344' }), '12481770')
  // Framed visit rejects arbitrary non-allowlisted zone IDs.
  assert.equal(runCase({ framed: true, search: '?zone=99999999', allowedZones: '12481770' }), '12481770')
  // Framed visit accepts an explicitly allowlisted publisher zone.
  assert.equal(runCase({ framed: true, search: '?zone=11223344', allowedZones: '12481770,11223344' }), '11223344')
})
