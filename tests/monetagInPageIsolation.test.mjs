import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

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
    assert.equal(source.includes('monetag-inpage'), false, path)
  }
  // The verification meta tag and PWA shell stay exactly as they were.
  assert.match(read('index.html'), /<meta name="monetag" content="41f8576d6902e5aae997696af1f80536">/)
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

test('loader is duplicate-proof, origin/path gated and free of sensitive access', () => {
  const loader = read('public/monetag-inpage.js')
  assert.match(loader, /var ZONE = '12481770'/)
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

test('CSP keeps nap5k.com off the app and scopes it to the isolated page only', () => {
  const vercel = JSON.parse(read('vercel.json'))
  const cspOf = (source) => {
    const entry = vercel.headers.find((h) => h.source === source)
    assert.ok(entry, source)
    return entry.headers.find((h) => h.key === 'Content-Security-Policy')?.value || ''
  }
  const appCsp = cspOf('/(.*)')
  assert.equal(appCsp.includes('nap5k.com'), false)
  for (const source of ['/sponsored.html', '/sponsored']) {
    const csp = cspOf(source)
    assert.match(csp, /script-src 'self' https:\/\/nap5k\.com;/)
    assert.equal(/script-src[^;]*'unsafe-inline'/.test(csp), false, source)
    assert.match(csp, /frame-ancestors 'none'/)
    assert.match(csp, /object-src 'none'/)
  }
  // The catch-all SPA rewrite must not swallow the isolated page.
  const sources = vercel.rewrites.map((r) => r.source)
  assert.ok(sources.indexOf('/sponsored') >= 0)
  assert.ok(sources.indexOf('/sponsored') < sources.indexOf('/(.*)'))

  const headers = read('public/_headers')
  const globalCspLine = headers.split('\n').find((l) => l.includes('Content-Security-Policy:'))
  assert.equal(globalCspLine.includes('nap5k.com'), false)
  assert.match(headers, /\/sponsored\.html[\s\S]*script-src 'self' https:\/\/nap5k\.com;/)
})
