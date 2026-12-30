import test from 'node:test'
import assert from 'node:assert/strict'
import { bindDesktopPip, DESKTOP_PIP_EVENT, supportsDesktopPip } from './desktopPip.js'

function fixture(video = true) {
  const win = new EventTarget()
  win.top = win
  win.location = { origin: 'https://vibe.test' }
  const doc = Object.assign(new EventTarget(), { hidden: false, hasFocus: () => !doc.hidden })
  win.document = doc
  let handler, requests = 0, errors = 0, current = null, watch
  const transfers = []
  const mountRef = { current: {} }
  const resizes = []
  const ownerDocument = { defaultView: {}, URL: 'https://vibe.test/vibe-player.html' }
  const mount = { ownerDocument, replaceChildren() {} }
  ownerDocument.getElementById = id => id === 'vibe-video' ? mount : null
  const popup = Object.assign(new EventTarget(), {
    innerHeight: video ? 304 : 124,
    outerWidth: 432,
    outerHeight: video ? 304 : 124,
    document: {
      body: { append(node) { node.onload?.() } },
      createElement: tag => tag === 'iframe' ? { contentDocument: ownerDocument } : {},
    },
    resizeTo(width, height) { resizes.push([width, height]); this.outerWidth = width; this.outerHeight = height; this.innerHeight = height },
    close() { this.closed = true },
  })
  win.navigator = {
    mediaSession: { setActionHandler(name, fn) {
      assert.equal(name, 'enterpictureinpicture')
      handler = fn
    } },
    userActivation: { isActive: false },
  }
  win.documentPictureInPicture = { requestWindow: async () => { requests++; return popup } }
  const state = { currentTrack: { playback_provider: video ? 'youtube' : 'b2' }, status: 'playing' }
  const player = {
    getState: () => state,
    hasYouTubePlayer: () => true,
    subscribe: callback => { watch = callback; return () => { watch = null } },
    transferYouTubeContainer: (...args) => { transfers.push(args); return true },
  }
  return {
    win, popup, state, transfers, resizes, mountRef, mount,
    get handler() { return handler },
    get errors() { return errors },
    get requests() { return requests },
    get current() { return current },
    bind: (loadApi = async () => {}) => bindDesktopPip({
      win, player, mountRef, loadApi,
      onError: () => { errors++ }, onChange: session => { current = session },
    }),
    change: status => { state.status = status; watch?.() },
    toggle: () => win.dispatchEvent(new Event(DESKTOP_PIP_EVENT)),
    hide: hidden => { doc.hidden = hidden; doc.dispatchEvent(new Event('visibilitychange')) },
  }
}

test('eligible tab switch and return transfer only once even with concurrent browser signals', async () => {
  const f = fixture()
  const cleanup = f.bind()
  f.win.navigator.userActivation.isActive = true
  f.hide(true)
  await f.handler({ enterPictureInPictureReason: 'contentoccluded' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.requests, 1)
  assert.equal(f.current.ready, true)
  assert.equal(f.transfers[0][0], f.mountRef.current)
  assert.equal(f.transfers[0][1], f.mount)
  assert.equal(f.current.frame.src, 'https://vibe.test/vibe-player.html')
  assert.match(f.current.frame.allow, /picture-in-picture/)
  f.hide(false)
  assert.equal(f.transfers.length, 2)
  assert.equal(f.transfers[0][1], f.transfers[1][0])
  assert.deepEqual(f.transfers[1][2], { resume: true, returning: true })
  assert.equal(f.popup.closed, true)
  assert.equal(f.current, null)
  cleanup()
  assert.equal(f.handler, null)
})

test('desktop audio uses the existing transport even without a permission or fresh gesture', async () => {
  const f = fixture(false)
  const cleanup = f.bind()
  assert.equal(f.win.navigator.mediaSession.playbackState, 'playing')
  f.hide(true)
  assert.equal(f.requests, 0)
  await f.handler()
  assert.equal(f.current.frame.hidden, true)
  f.hide(false)
  assert.equal(f.state.status, 'playing')
  assert.deepEqual(f.transfers, [])
  f.change('paused')
  assert.equal(f.win.navigator.mediaSession.playbackState, 'paused')
  assert.equal(f.handler, null)
  f.toggle()
  assert.equal(f.requests, 1)
  cleanup()
  assert.equal(f.win.navigator.mediaSession.playbackState, 'none')
})

test('manual PiP stays open on focus, and closing it while hidden does not restart hidden video', async () => {
  const f = fixture()
  const cleanup = f.bind()
  f.toggle()
  await new Promise(resolve => setImmediate(resolve))
  f.hide(true)
  f.hide(false)
  assert.ok(f.current.ready)
  f.hide(true)
  f.popup.dispatchEvent(new Event('pagehide'))
  assert.equal(f.transfers[1][2].resume, false)
  assert.equal(f.current, null)
  cleanup()
})

test('permission denial and pending requests never take playback from a paused or suspended session', async () => {
  const denied = fixture()
  denied.win.documentPictureInPicture.requestWindow = async () => { throw Error('Denied') }
  const release = denied.bind()
  denied.toggle()
  await Promise.resolve()
  assert.equal(denied.errors, 1)
  assert.equal(denied.transfers.length, 0)
  assert.equal(denied.state.status, 'playing')
  release()
  for (const stop of ['pause', 'suspend']) {
    const f = fixture()
    const cleanup = f.bind()
    f.toggle()
    if (stop === 'pause') f.change('paused')
    else cleanup()
    await Promise.resolve()
    assert.equal(f.popup.closed, true)
    assert.equal(f.transfers.length, 0)
    cleanup()
  }
})

test('native, unavailable, shared and private playback never open a desktop window', () => {
  const f = fixture()
  assert.equal(supportsDesktopPip({}), false)
  f.win.Capacitor = { isNativePlatform: () => true }
  assert.equal(supportsDesktopPip(f.win), false)
  delete f.win.Capacitor
  f.state.currentTrack.social = { use: 'listen' }
  const release = f.bind()
  f.toggle()
  assert.equal(f.requests, 0)
  assert.equal(f.handler, undefined)
  release()
})

test('mixed queues keep a single PiP window across audio and video', async () => {
  const f = fixture(false)
  const cleanup = f.bind()
  f.toggle()
  await new Promise(resolve => setImmediate(resolve))
  const { frame } = f.current
  assert.equal(frame.hidden, true)
  f.state.currentTrack = { playback_provider: 'youtube' }
  f.change('loading')
  assert.equal(frame.hidden, false)
  f.state.currentTrack = { playback_provider: 'b2' }
  f.change('loading')
  assert.equal(frame.hidden, true)
  assert.deepEqual(f.resizes, [[432, 304]])
  assert.equal(f.requests, 1)
  assert.equal(f.popup.closed, undefined)
  cleanup()
})

test('an unavailable embed document leaves the original video intact', async () => {
  const f = fixture()
  f.popup.document.body.append = frame => frame.onerror?.()
  const cleanup = f.bind()
  f.toggle()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.transfers.length, 0)
  assert.equal(f.errors, 1)
  assert.equal(f.popup.closed, true)
  assert.equal(f.state.status, 'playing')
  cleanup()
})

test('desktop without Document PiP opens a standalone window only from a user action', async () => {
  const f = fixture()
  delete f.win.documentPictureInPicture
  let opens = 0
  f.win.open = () => { opens++; return f.popup }
  const cleanup = f.bind()
  f.win.navigator.userActivation.isActive = true
  f.hide(true)
  f.hide(false)
  assert.equal(opens, 0)
  f.toggle()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(opens, 1)
  assert.equal(f.current.mount, f.mount)
  f.hide(true)
  f.hide(false)
  assert.equal(f.popup.closed, undefined)
  f.toggle()
  assert.equal(f.transfers.length, 2)
  cleanup()
})

test('a late video tab switch asks the browser and recovers if it requires a click', async () => {
  const f = fixture()
  const request = f.win.documentPictureInPicture.requestWindow
  let denied = 0
  f.win.documentPictureInPicture.requestWindow = async () => {
    denied++
    throw new DOMException('Activation required', 'NotAllowedError')
  }
  const cleanup = f.bind()
  f.hide(true)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(denied, 1)
  assert.equal(f.state.status, 'playing')
  assert.equal(f.transfers.length, 0)
  assert.equal(f.errors, 0)
  f.hide(false)
  f.win.documentPictureInPicture.requestWindow = request
  f.toggle()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.current.ready, true)
  cleanup()
})

test('a paused video can be moved by hand without activating auto PiP or forcing play', async () => {
  const f = fixture()
  f.state.status = 'paused'
  const cleanup = f.bind()
  f.hide(true)
  f.hide(false)
  assert.equal(f.requests, 0)
  f.toggle()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.current.ready, true)
  assert.equal(f.state.status, 'paused')
  cleanup()
})
