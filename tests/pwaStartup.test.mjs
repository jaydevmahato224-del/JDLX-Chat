import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const origin = 'https://chat.example'
const entry = '/assets/index-fixture.js'
const style = '/assets/index-fixture.css'
const html = () => new Response('<script type="module" src="' + entry + '"></script>', {
  headers: { 'Content-Type': 'text/html' },
})
function bundle(path) {
  const type = path.endsWith('.css') ? 'text/css' : 'application/javascript; charset=utf-8'
  return new Response(path, { headers: { 'Content-Type': type } })
}

function worker(fetch, { disabled = false } = {}) {
  const handlers = {}
  const files = new Map()
  const key = request => typeof request === 'string' ? request : new URL(request.url).pathname
  const cache = {
    async put(request, response) { files.set(key(request), response) },
    async match(request) { return files.get(key(request))?.clone() },
    async add() {},
  }
  const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
    .replace('/* __CHAT_SHELL_ASSETS__ */', JSON.stringify(entry) + ',' + JSON.stringify(style))
  runInNewContext(source, {
    self: {
      location: { origin },
      addEventListener(name, handler) { handlers[name] = handler },
    },
    caches: { async open() {
      if (disabled) throw new Error('Unavailable')
      return cache
    } },
    fetch, AbortController, Response, URL, setTimeout, clearTimeout,
  })
  return {
    files,
    install() {
      let result
      handlers.install({ waitUntil(promise) { result = promise } })
      return result
    },
    request(path, mode = 'cors') {
      let result
      handlers.fetch({
        request: { url: origin + path, method: 'GET', mode },
        respondWith(promise) { result = promise },
      })
      return result
    },
  }
}

test('installed chat HTML, module and CSS work offline on the first repeat visit', async () => {
  let offline = false
  const app = worker(async request => {
    if (offline) throw new Error('Offline')
    if (typeof request !== 'string') return new Response('new deployment')
    return request === '/index.html' ? html() : bundle(request)
  })
  await app.install()
  assert.equal(await (await app.request('/chat', 'navigate')).text(), 'new deployment')
  offline = true
  assert.equal(await (await app.request('/chat', 'navigate')).text(), await html().text())
  for (const path of [entry, style]) assert.equal(await (await app.request(path)).text(), path)
  assert.equal(app.request('/api/chat/auth/session'), undefined)
  assert.equal(app.request('/downloads/official-chat.apk'), undefined)
})

test('HTML rewrites cannot replace scripts or styles during install or later requests', async () => {
  const app = worker(async () => html())
  await assert.rejects(app.install(), /bundle unavailable/)
  assert.equal(app.files.has('/index.html'), false)
  for (const path of [entry, style]) {
    assert.equal((await app.request(path)).type, 'error')
    assert.equal(app.files.has(path), false)
    app.files.set(path, bundle(path))
    assert.equal(await (await app.request(path)).text(), path)
  }
})

test('a worker cannot activate with another deployment’s HTML', async () => {
  const app = worker(async () => new Response('<script src="/new.js"></script>', {
    headers: { 'Content-Type': 'text/html' },
  }))
  await assert.rejects(app.install(), /version changed/)
  assert.equal(app.files.size, 0)
})

test('a stale HTML cache entry or unavailable cache does not block a valid download', async () => {
  for (const disabled of [true, false]) {
    const app = worker(async () => bundle(entry), { disabled })
    app.files.set(entry, html())
    assert.equal(await (await app.request(entry)).text(), entry)
    if (!disabled) assert.equal(await app.files.get(entry).text(), entry)
  }
})

test('blocking theme storage still leaves a working Retry on the pre-React splash', () => {
  const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
  let timeout, click, reloads = 0
  const nodes = {
    'pwa-splash-loader': {},
    'pwa-splash-status': {},
    'pwa-splash-fallback': { style: {} },
    'pwa-splash-retry': { addEventListener(_, handler) { click = handler } },
  }
  runInNewContext(script, {
    localStorage: { getItem() { throw new Error('Storage blocked') } },
    window: {
      setTimeout(handler) { timeout = handler },
      addEventListener() {},
      location: { reload() { reloads++ } },
    },
    navigator: { onLine: false },
    document: { getElementById: id => nodes[id], addEventListener() {} },
  })
  timeout()
  assert.equal(nodes['pwa-splash-status'].textContent, 'Offline')
  assert.equal(nodes['pwa-splash-fallback'].style.display, 'flex')
  click()
  assert.equal(reloads, 1)
})
