import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BLUR_BLANK_DEBOUNCE_MS,
  CAPTURE_CLIPBOARD_SOURCES,
  SHIELD_TEXT,
  shouldOverwriteClipboardForCaptureSource,
} from './screenProtectionHelpers.js'

test('privacy shield text is fixed copy with no user, room or account data', () => {
  assert.deepEqual(Object.keys(SHIELD_TEXT).sort(), ['brand', 'description', 'status', 'title'])
  for (const value of Object.values(SHIELD_TEXT)) {
    assert.equal(typeof value, 'string')
    assert.ok(value.trim().length > 0)
    assert.ok(!/[{}@]/.test(value), `shield text must not interpolate data: ${value}`)
  }
  assert.equal(SHIELD_TEXT.brand, 'JDLX Chat')
  assert.equal(SHIELD_TEXT.title, 'Your screen is hidden')
})

test('Issue 5: clipboard overwrite only triggers on genuine capture signals, never blur or visibility', () => {
  assert.ok(BLUR_BLANK_DEBOUNCE_MS >= 300)
  assert.deepEqual([...CAPTURE_CLIPBOARD_SOURCES].sort(), [
    'android_system_capture',
    'printscreen',
  ])

  assert.equal(shouldOverwriteClipboardForCaptureSource('printscreen'), true)
  assert.equal(shouldOverwriteClipboardForCaptureSource('android_system_capture'), true)

  // Window blur / visibility hidden / permission prompts / file pickers / shortcuts must NEVER wipe clipboard
  assert.equal(shouldOverwriteClipboardForCaptureSource('window_blur'), false)
  assert.equal(shouldOverwriteClipboardForCaptureSource('visibility_hidden'), false)
  assert.equal(shouldOverwriteClipboardForCaptureSource('capture_shortcut'), false)
  assert.equal(shouldOverwriteClipboardForCaptureSource('region_capture'), false)
  assert.equal(shouldOverwriteClipboardForCaptureSource('print'), false)
  assert.equal(shouldOverwriteClipboardForCaptureSource(''), false)
})

test('Issue 5: debounces blur blanking, preserves clipboard on blur/focus, and overwrites clipboard on PrintScreen', async () => {
  const prevWindow = globalThis.window
  const prevDocument = globalThis.document
  const prevStorage = globalThis.localStorage
  const prevCustomEvent = globalThis.CustomEvent
  const prevNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')

  const winListeners = new Map()
  const docListeners = new Map()
  const classes = new Set()
  const elements = new Map()
  const clipboardWrites = []
  let focused = true
  let hidden = false

  const makeEl = () => ({
    id: '',
    className: '',
    textContent: '',
    children: [],
    setAttribute() {},
    appendChild(child) {
      this.children.push(child)
      if (child?.id) elements.set(child.id, child)
    },
  })

  globalThis.CustomEvent = class MockCustomEvent {
    constructor(type, init = {}) {
      this.type = type
      this.detail = init.detail
    }
  }
  globalThis.localStorage = {
    getItem: () => null,
    setItem: () => {},
  }
  globalThis.document = {
    get hidden() { return hidden },
    hasFocus: () => focused,
    documentElement: {
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c),
      },
    },
    body: makeEl(),
    getElementById: (id) => elements.get(id) || null,
    createElement: () => makeEl(),
    addEventListener: (ev, fn) => {
      if (!docListeners.has(ev)) docListeners.set(ev, new Set())
      docListeners.get(ev).add(fn)
    },
    removeEventListener: (ev, fn) => {
      docListeners.get(ev)?.delete(fn)
    },
  }
  globalThis.window = {
    addEventListener: (ev, fn) => {
      if (!winListeners.has(ev)) winListeners.set(ev, new Set())
      winListeners.get(ev).add(fn)
    },
    removeEventListener: (ev, fn) => {
      winListeners.get(ev)?.delete(fn)
    },
    dispatchEvent: () => true,
  }
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        writeText: (txt) => {
          clipboardWrites.push(txt)
          return Promise.resolve()
        },
      },
    },
  })

  try {
    const sp = await import(`./screenProtection.js?test=${Date.now()}`)
    // Global app-wide protection is retired (isScreenSecurityEnabled is now
    // always false); activate via a room-forced reason, the surviving path.
    sp.setRoomProtectionForced('room-test', true)
    const fireWin = (ev, payload = {}) => {
      winListeners.get(ev)?.forEach((fn) => fn(payload))
    }

    // 1. Transient blur (<350ms, e.g. autofill/permission bounce) must NOT blank or overwrite clipboard
    focused = false
    fireWin('blur')
    await new Promise((r) => setTimeout(r, 80))
    assert.equal(classes.has('jdlx-blank-capture'), false)
    assert.equal(clipboardWrites.length, 0)
    focused = true
    fireWin('focus')

    // 2. Sustained blur (>=350ms) blanks screen visually ONLY, leaving clipboard untouched
    focused = false
    fireWin('blur')
    await new Promise((r) => setTimeout(r, BLUR_BLANK_DEBOUNCE_MS + 60))
    assert.equal(classes.has('jdlx-blank-capture'), true)
    assert.equal(sp.getShieldState().isWindowBlurred, true)
    assert.equal(clipboardWrites.length, 0)
    focused = true
    fireWin('focus')
    assert.equal(classes.has('jdlx-blank-capture'), false)

    // 3. Paused blur shield (permission dialog / file picker) never blanks even past debounce
    await sp.withBlurShieldPaused(async () => {
      focused = false
      fireWin('blur')
      await new Promise((r) => setTimeout(r, BLUR_BLANK_DEBOUNCE_MS + 40))
      assert.equal(classes.has('jdlx-blank-capture'), false)
      assert.equal(clipboardWrites.length, 0)
      focused = true
    }, 5000)

    // 4. Actual PrintScreen key DOES blank and DOES protect clipboard
    fireWin('keydown', { key: 'PrintScreen', preventDefault() {}, stopPropagation() {} })
    assert.equal(classes.has('jdlx-blank-capture'), true)
    assert.equal(clipboardWrites.length, 1)

    sp.dismissShield()
    sp.setRoomProtectionForced('room-test', false)
  } finally {
    globalThis.window = prevWindow
    globalThis.document = prevDocument
    globalThis.localStorage = prevStorage
    globalThis.CustomEvent = prevCustomEvent
    if (prevNavigatorDesc) Object.defineProperty(globalThis, 'navigator', prevNavigatorDesc)
  }
})
