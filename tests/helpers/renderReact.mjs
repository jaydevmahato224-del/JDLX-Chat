import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const moduleCache = new Map()

const EXTERNALS = [
  'react',
  'react-dom',
  'react-dom/server',
  'react/jsx-runtime',
  'react-router-dom',
  'react-hot-toast',
  'lucide-react',
  'zustand',
  'zustand/*',
  'qrcode',
  '@capacitor/*',
  '@aparajita/*',
  '@sentry/*',
  '@supabase/*',
]

function createTestRequire() {
  const baseReq = createRequire(resolve(ROOT, 'package.json'))
  const zustandVanilla = baseReq('zustand/vanilla')
  const zustandReal = baseReq('zustand')
  const useLiveStore = (api, selector = (arg) => arg) => React.useSyncExternalStore(
    api.subscribe,
    () => selector(api.getState()),
    () => selector(api.getState()),
  )
  const liveCreate = (createState) => {
    const init = (cs) => {
      const api = zustandVanilla.createStore(cs)
      const useBound = (selector) => useLiveStore(api, selector)
      Object.assign(useBound, api)
      return useBound
    }
    return createState ? init(createState) : init
  }
  const zustandLive = { ...zustandReal, create: liveCreate, useStore: useLiveStore }
  return (specifier) => (specifier === 'zustand' ? zustandLive : baseReq(specifier))
}

export async function loadJsxModule(relPath, { cacheKey = relPath } = {}) {
  let code = moduleCache.get(cacheKey)
  if (!code) {
    const res = await build({
      entryPoints: [resolve(ROOT, relPath)],
      bundle: true,
      write: false,
      format: 'cjs',
      platform: 'node',
      jsx: 'automatic',
      logLevel: 'silent',
      define: { 'import.meta.env': '{}' },
      external: EXTERNALS,
    })
    code = res.outputFiles[0].text
    moduleCache.set(cacheKey, code)
  }

  const mod = { exports: {} }
  const fn = new Function('require', 'module', 'exports', code)
  fn(createTestRequire(), mod, mod.exports)
  return mod.exports
}

export async function loadVirtualJsxModule(sourceCode, cacheKey) {
  let code = cacheKey ? moduleCache.get(cacheKey) : null
  if (!code) {
    const res = await build({
      stdin: {
        contents: sourceCode,
        resolveDir: ROOT,
        loader: 'jsx',
        sourcefile: 'virtual-test-entry.jsx',
      },
      bundle: true,
      write: false,
      format: 'cjs',
      platform: 'node',
      jsx: 'automatic',
      logLevel: 'silent',
      define: { 'import.meta.env': '{}' },
      external: EXTERNALS,
    })
    code = res.outputFiles[0].text
    if (cacheKey) moduleCache.set(cacheKey, code)
  }

  const mod = { exports: {} }
  const fn = new Function('require', 'module', 'exports', code)
  fn(createTestRequire(), mod, mod.exports)
  return mod.exports
}

export function renderComponent(Component, props = {}) {
  return renderToStaticMarkup(React.createElement(Component, props))
}

export function makeFakeJwt(payload) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url')
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.sig`
}

export function createMemoryStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(String(k), String(v)) },
    removeItem: (k) => { map.delete(String(k)) },
    clear: () => { map.clear() },
    get length() { return map.size },
    _map: map,
  }
}

export function installDomShims(t, { isDark = true } = {}) {
  const localStorage = createMemoryStorage()
  const sessionStorage = createMemoryStorage()
  const makeClassList = (initial = []) => {
    const classes = new Set(initial)
    return {
      add(...items) { items.forEach((c) => classes.add(c)) },
      remove(...items) { items.forEach((c) => classes.delete(c)) },
      toggle(cls, force) {
        if (force === undefined) {
          if (classes.has(cls)) { classes.delete(cls); return false }
          classes.add(cls); return true
        }
        if (force) classes.add(cls); else classes.delete(cls)
        return Boolean(force)
      },
      contains: (cls) => classes.has(cls),
      _set: classes,
    }
  }
  const rootClassList = makeClassList(isDark ? ['dark'] : ['light'])
  const makeStubNode = () => {
    const node = {
      style: {},
      dataset: {},
      classList: makeClassList(),
      sheet: { cssRules: [], insertRule() {}, deleteRule() {} },
      childNodes: [],
      firstChild: { data: '' },
      setAttribute() {},
      getAttribute() { return null },
      appendChild(child) {
        if (this.childNodes.length === 0) this.firstChild = child
        this.childNodes.push(child)
        return child
      },
      removeChild() {},
    }
    return node
  }

  const prevWindow = globalThis.window
  const prevDocument = globalThis.document
  const prevLocalStorage = globalThis.localStorage
  const prevSessionStorage = globalThis.sessionStorage
  const prevNavigator = globalThis.navigator
  const prevBroadcastChannel = globalThis.BroadcastChannel
  const prevSetInterval = globalThis.setInterval
  const prevClearInterval = globalThis.clearInterval
  const prevSetTimeout = globalThis.setTimeout
  const prevClearTimeout = globalThis.clearTimeout

  const openChannels = new Set()
  const activeIntervals = new Set()
  const activeTimeouts = new Set()

  if (typeof prevBroadcastChannel === 'function') {
    globalThis.BroadcastChannel = class TrackedBroadcastChannel extends prevBroadcastChannel {
      constructor(name) {
        super(name)
        this.unref?.()
        openChannels.add(this)
      }
      close() {
        openChannels.delete(this)
        return super.close()
      }
    }
  }
  globalThis.setInterval = (...args) => {
    const id = prevSetInterval(...args)
    id?.unref?.()
    activeIntervals.add(id)
    return id
  }
  globalThis.clearInterval = (id) => {
    activeIntervals.delete(id)
    return prevClearInterval(id)
  }
  globalThis.setTimeout = (...args) => {
    const id = prevSetTimeout(...args)
    id?.unref?.()
    activeTimeouts.add(id)
    return id
  }
  globalThis.clearTimeout = (id) => {
    activeTimeouts.delete(id)
    return prevClearTimeout(id)
  }

  const headNode = makeStubNode()
  headNode.querySelector = () => null
  const doc = {
    documentElement: { classList: rootClassList },
    body: makeStubNode(),
    head: headNode,
    querySelector: () => null,
    createElement: () => makeStubNode(),
    createTextNode: (txt) => ({ data: String(txt ?? '') }),
  }
  const win = {
    innerWidth: 390,
    innerHeight: 844,
    location: { origin: 'https://jdlx-chat.vercel.app', href: 'https://jdlx-chat.vercel.app/chat' },
    localStorage,
    sessionStorage,
    atob: (str) => Buffer.from(str, 'base64').toString('binary'),
    btoa: (str) => Buffer.from(str, 'binary').toString('base64'),
    matchMedia: () => ({ matches: !isDark, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    crypto: globalThis.crypto,
  }

  globalThis.window = win
  globalThis.document = doc
  globalThis.localStorage = localStorage
  globalThis.sessionStorage = sessionStorage
  if (!globalThis.navigator) {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { userAgent: 'node-test' },
    })
  }

  t.after(() => {
    for (const ch of openChannels) {
      try { ch.close() } catch {}
    }
    openChannels.clear()
    for (const id of activeIntervals) prevClearInterval(id)
    activeIntervals.clear()
    for (const id of activeTimeouts) prevClearTimeout(id)
    activeTimeouts.clear()
    if (prevBroadcastChannel !== undefined) globalThis.BroadcastChannel = prevBroadcastChannel
    globalThis.setInterval = prevSetInterval
    globalThis.clearInterval = prevClearInterval
    globalThis.setTimeout = prevSetTimeout
    globalThis.clearTimeout = prevClearTimeout
    if (prevWindow === undefined) delete globalThis.window; else globalThis.window = prevWindow
    if (prevDocument === undefined) delete globalThis.document; else globalThis.document = prevDocument
    if (prevLocalStorage === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevLocalStorage
    if (prevSessionStorage === undefined) delete globalThis.sessionStorage; else globalThis.sessionStorage = prevSessionStorage
    if (prevNavigator !== undefined) {
      try { Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNavigator }) } catch {}
    }
  })

  return { win, doc, localStorage, sessionStorage, classes: rootClassList._set }
}
