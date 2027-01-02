import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { installDomShims, loadVirtualJsxModule } from './helpers/renderReact.mjs'

const denied = () => new DOMException('Access blocked', 'NotAllowedError')
const photo = { blob: new Blob(['photo'], { type: 'image/png' }), filename: 'photo.png' }

async function setup(t, { native = false, plugins = {}, nav = {} } = {}) {
  const { win, doc, localStorage } = installDomShims(t)
  const core = createRequire(import.meta.url)('@capacitor/core')
  win.Capacitor = core.Capacitor
  t.mock.method(core.Capacitor, 'isNativePlatform', () => native)
  t.mock.method(core.Capacitor, 'isPluginAvailable', name => Boolean(plugins[name]))
  t.mock.method(core, 'registerPlugin', name => plugins[name] || {})
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { userAgent: 'Android', ...nav },
  })
  const api = await loadVirtualJsxModule(`
    export * from './src/utils/permissionRecovery.js'
    export * from './src/utils/appPermissions.js'
    export * from './src/utils/fileDownload.js'
    export * from './src/utils/geolocation.js'
    export * from './src/utils/contacts.js'
    export * from './src/utils/nativePush.js'
  `, 'permission-recovery')
  const prompts = []
  const choices = []
  api.registerPermissionPrompt(request => {
    prompts.push(request)
    request.resolve(choices.shift() || 'cancel')
  })
  const anchors = []
  const createElement = doc.createElement
  doc.createElement = (name) => {
    const element = createElement(name)
    if (name === 'a') {
      element.click = () => anchors.push(element.download)
      element.remove = () => {}
    }
    return element
  }
  return { ...api, win, prompts, choices, anchors, localStorage }
}

test('PWA retries the same prepared photo on Allow and confirms only after close', async t => {
  const app = await setup(t)
  const events = []
  app.win.showSaveFilePicker = async options => {
    events.push(options.startIn)
    if (events.length === 1) throw denied()
    return {
      createWritable: async () => ({
        write: async blob => events.push(await blob.text()),
        close: async () => events.push('published'),
      }),
    }
  }
  app.choices.push('allow')
  const saved = await app.saveBlobCrossPlatform(photo)
  assert.equal(saved.method, 'web_picker')
  assert.deepEqual(events, ['pictures', 'pictures', 'photo', 'published'])
  assert.equal(app.prompts[0].primary, 'Allow')
  assert.deepEqual(app.anchors, [])
})

test('PWA handles repeated blocks, picker dismissal, failed writes and explicit download separately', async t => {
  const app = await setup(t)
  app.win.showSaveFilePicker = async () => { throw denied() }
  app.choices.push('allow', 'cancel')
  assert.equal((await app.downloadMediaUrl({ url: 'data:image/png;base64,QQ==' })).cancelled, true)
  assert.equal(app.prompts.length, 2)
  app.win.showSaveFilePicker = async () => { throw new DOMException('Dismissed', 'AbortError') }
  assert.equal((await app.saveBlobCrossPlatform(photo)).cancelled, true)
  assert.equal(app.prompts.length, 2)
  let aborted = 0
  app.win.showSaveFilePicker = async () => ({
    createWritable: async () => ({
      write: async () => {},
      close: async () => { throw denied() },
      abort: async () => { aborted++ },
    }),
  })
  assert.equal((await app.saveBlobCrossPlatform(photo)).cancelled, true)
  assert.equal(aborted, 1)
  assert.deepEqual(app.anchors, [])
  app.choices.push('download')
  assert.equal((await app.saveBlobCrossPlatform(photo)).method, 'blob')
  assert.deepEqual(app.anchors, ['photo.png'])
})

test('iOS share receives a local file, never claims a gallery save or downloads after cancellation', async t => {
  const files = []
  const app = await setup(t, { nav: {
    userAgent: 'iPhone',
    canShare: data => data.files[0] instanceof File,
    share: async data => {
      files.push(data.files[0])
      if (files.length === 2) throw new DOMException('Cancelled', 'AbortError')
    },
  } })
  app.choices.push('allow', 'allow')
  const result = await app.saveBlobCrossPlatform(photo)
  assert.equal(result.method, 'web_share')
  assert.equal(result.savedTo, undefined)
  assert.match(app.prompts[0].detail, /Save Image/)
  assert.equal(await files[0].text(), 'photo')
  assert.equal((await app.saveBlobCrossPlatform(photo)).cancelled, true)
  assert.deepEqual(app.anchors, [])
})

test('desktop downloads and document exports stay independent of media permissions', async t => {
  const app = await setup(t, { nav: { userAgent: 'Desktop' } })
  await app.saveBlobCrossPlatform(photo)
  navigator.userAgent = 'Android'
  await app.saveBlobCrossPlatform({ blob: new Blob(['{}'], { type: 'application/json' }), filename: 'export.json' })
  assert.deepEqual(app.anchors, ['photo.png', 'export.json'])
  assert.equal(app.prompts.length, 0)
  assert.equal((await app.saveBlobCrossPlatform(photo)).cancelled, true)
  assert.equal(app.anchors.length, 2)
})

test('Android gallery denial stops URL and blob fallbacks, then the original file can save on Allow', async t => {
  let requests = 0
  const saves = []
  const plugin = {
    requestGalleryPermission: async () => ({ granted: ++requests === 3 }),
    saveBase64File: async data => { saves.push(data); return { savedTo: data.destination } },
    downloadUrl: async data => { saves.push(data); return { queued: true } },
  }
  const app = await setup(t, { native: true, plugins: {
    FileDownload: plugin, AppPermissions: { requestStartupPermissions: async () => ({}) },
  } })
  const prev = globalThis.FileReader
  globalThis.FileReader = class {
    async readAsDataURL(blob) {
      this.result = 'data:image/png;base64,' + btoa(await blob.text())
      this.onloadend()
    }
  }
  t.after(() => { globalThis.FileReader = prev })
  const media = { url: 'https://cdn.example.test/photo.png' }
  assert.equal((await app.downloadMediaUrl(media)).cancelled, true)
  assert.equal(saves.length, 0)
  app.choices.push('allow')
  const saved = await app.saveBlobCrossPlatform(photo)
  assert.equal(saved.savedTo, 'gallery')
  assert.equal(saves.length, 1)
  assert.equal(atob(saves[0].base64), 'photo')
  assert.equal((await app.saveBlobCrossPlatform(photo)).cancelled, true)
  assert.equal(saves.length, 1)
  assert.equal(app.prompts.length, 3)
  assert.deepEqual(app.anchors, [])
  await app.downloadMediaUrl({ url: 'https://cdn.example.test/report.pdf' })
  app.localStorage.setItem('jdlx_download_destination', 'app')
  assert.equal((await app.saveBlobCrossPlatform(photo)).savedTo, 'app')
  assert.equal((await app.downloadMediaUrl(media)).queued, true)
  assert.equal(requests, 4)
  assert.equal(saves.length, 4)
})

test('media and contacts retry only on explicit Allow and stop on stale calls or hardware errors', async t => {
  const app = await setup(t)
  let count = 0
  navigator.mediaDevices = { getUserMedia: async () => {
    if (++count < 3) throw denied()
    return 'stream'
  } }
  app.choices.push('allow', 'allow')
  assert.equal(await app.requestCapture({ audio: true }), 'stream')
  assert.deepEqual(app.prompts.map(item => item.kind), ['microphone', 'microphone'])
  navigator.mediaDevices.getUserMedia = async () => { throw denied() }
  app.choices.push('audio')
  assert.equal(await app.requestCapture({ video: true, audio: true }, { audioOnly: () => 'audio' }), 'audio')
  await assert.rejects(app.requestCapture({ video: true }, { isCurrent: () => false }), { name: 'AbortError' })
  navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Busy', 'NotReadableError') }
  await assert.rejects(app.requestCapture({ video: true }), { name: 'NotReadableError' })
  assert.equal(app.prompts.length, 3)
  let picks = 0
  navigator.contacts = { select: async () => {
    if (++picks === 1) throw denied()
    return []
  } }
  app.choices.push('allow')
  await app.pickWebContacts()
  assert.equal(picks, 2)
  assert.equal(app.prompts.at(-1).kind, 'contacts')
})

test('live location updates do not re-prompt on revocation and user gestures recheck settings', async t => {
  const app = await setup(t)
  let state = 'denied'
  navigator.permissions = { query: async () => ({ state }) }
  await assert.rejects(app.getCurrentLocation(), { code: 'denied' })
  state = 'prompt'
  await assert.rejects(app.getCurrentLocation({ requestPermission: false }), { code: 'denied' })
  assert.equal(await app.ensureLocationPermission(), true)
  state = 'granted'
  assert.equal(await app.ensureLocationPermission({ requestPermission: false }), true)
})

test('Android does not immediately request notifications again after startup denial', async t => {
  const requests = []
  const status = { notifications: 'prompt-with-rationale' }
  const app = await setup(t, { native: true, plugins: { AppPermissions: {
    requestStartupPermissions: async () => { requests.push('startup'); return status },
    getStatus: async () => status,
    requestPermission: async ({ alias }) => { requests.push(alias); return status },
  } } })
  await app.initChatNativePush()
  await app.initChatNativePush()
  await app.enableChatNativePush({ requestPermission: false })
  assert.deepEqual(requests, ['startup'])
  assert.equal((await app.enableChatNativePush()).denied, true)
  assert.deepEqual(requests, ['startup', 'notifications'])
})

test('a late mic grant releases the stream when the recording room has closed', async t => {
  const app = await setup(t)
  let active = true
  let stopped = false
  navigator.mediaDevices = { getUserMedia: async () => {
    active = false
    return { getTracks: () => [{ stop() { stopped = true } }] }
  } }
  await assert.rejects(app.requestCapture({ audio: true }, { isCurrent: () => active }), { name: 'AbortError' })
  assert.equal(stopped, true)
  assert.deepEqual(app.prompts, [])
})

test('Android retries the same URL after permission is revoked during the save', async t => {
  const files = []
  const app = await setup(t, { native: true, plugins: {
    AppPermissions: { requestStartupPermissions: async () => ({}) },
    FileDownload: {
      requestGalleryPermission: async () => ({ granted: true }),
      downloadUrl: async request => {
        files.push(request)
        if (files.length === 1) throw Object.assign(new Error('revoked'), { code: 'GALLERY_PERMISSION_DENIED' })
        return { filename: request.filename, savedTo: 'gallery' }
      },
    },
  } })
  app.choices.push('allow')
  const result = await app.downloadMediaUrl({ url: 'https://cdn.example.test/demo.mp4' })
  assert.equal(result.savedTo, 'gallery')
  assert.equal(files.length, 2)
  assert.deepEqual(files[0], files[1])
  assert.equal(files[0].mimeType, 'video/mp4')
  assert.equal(app.prompts.length, 1)
})

test('a long PWA fetch waits for the next user gesture before opening a picker', async t => {
  const app = await setup(t, { nav: { userAgent: 'Desktop', standalone: true, userActivation: { isActive: false } } })
  let opened = 0
  app.win.showSaveFilePicker = async () => { opened++; throw denied() }
  assert.equal((await app.saveBlobCrossPlatform(photo)).cancelled, true)
  assert.equal(opened, 0)
  assert.equal(app.prompts[0].primary, 'Choose folder')
  assert.equal(app.anchors.length, 0)
})

test('revocation while refining a GPS fix discards the earlier sample and stops watching', async t => {
  const app = await setup(t)
  let cleared
  navigator.permissions = { query: async () => ({ state: 'granted' }) }
  navigator.geolocation = {
    watchPosition(onFix, onError) {
      onFix({ coords: { latitude: 1, longitude: 1, accuracy: 500 } })
      onError({ code: 1 })
      return 17
    },
    clearWatch(id) { cleared = id },
  }
  await assert.rejects(app.getCurrentLocation(), { code: 'denied' })
  assert.equal(cleared, 17)
})

test('Add Friend uses the current handle for both Android invite intents and the web link', async t => {
  const opened = []
  const app = await setup(t, { native: true, plugins: { Contacts: {
    openSmsInvite: async data => opened.push(data),
    openWhatsAppInvite: async data => opened.push(data),
  } } })
  const message = app.buildInviteMessage({
    recipientName: 'Friend', chatUser: { username: 'current_handle' }, inviteInfo: { username: 'old_handle' },
  })
  assert.match(message, /Hi Friend, .*https:\/\/jdlx-chat\.vercel\.app\/chat\/login\?ref=@current_handle$/)
  assert.doesNotMatch(message, /old_handle/)
  assert.equal(await app.inviteViaSms({ phone: '+91 98765-00123', message }), true)
  assert.equal(await app.inviteViaWhatsApp({ phone: '09876500123', message }), true)
  assert.deepEqual(opened, [{ phone: '9876500123', message }, { phone: '9876500123', message }])
})

test('a failed phonebook read does not look like a successful empty sync', async t => {
  let response = {}
  const app = await setup(t, { native: true, plugins: { Contacts: {
    checkPermission: async () => ({ granted: true }),
    getContacts: async () => response,
  } } })
  await assert.rejects(app.readNativeDeviceContacts(), /Could not read/)
  response = { contacts: [] }
  assert.deepEqual((await app.readNativeDeviceContacts()).contacts, [])
  response = { contacts: [
    { phone: '+91 98765-00001' }, { name: 'Friend', phone: '9876500001' }, { phone: '123' },
  ] }
  assert.deepEqual((await app.readNativeDeviceContacts()).contacts, [{ name: 'Friend', phone: '9876500001' }])
})
