import assert from 'node:assert/strict'
import test from 'node:test'
import {
  archiveMessages,
  canArchive,
  downloadHistoryFile,
  inspectHistoryStorage,
  readHistoryFile,
  readHistoryMessage,
  removeHistory,
  removeHistoryFiles,
} from './chatHistory.js'
import { sanitizeCachedMessage } from './cacheSanitizers.js'

const identity = { userId: '7', privateKey: {}, publicKeyB64: 'test-public' }
const message = { id: 1, room_id: 8, message: 'fixture', archive_version: 'a'.repeat(64) }
const media = { ...message, id: 2, message: '', message_type: 'document', media_url: '/static/uploads/chat_test.pdf' }
const pdf = new TextEncoder().encode('%PDF-1.7\n%%EOF')
const file = { type: 'application/pdf', bytes: pdf.buffer }

// Simulate commit and abort separately from request success. Use real Web
// Crypto and structured cloning of non-extractable CryptoKeys in every test.
function fixture(t) {
  const state = { fail: false, receipts: [], identity: new Map(), messages: new Map(), files: new Map(), keys: new Map() }
  state.identity.set(JSON.stringify(identity.userId), identity)
  const previous = globalThis.indexedDB
  const prevRange = globalThis.IDBKeyRange
  globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) }
  t.after(() => { globalThis.indexedDB = previous; globalThis.IDBKeyRange = prevRange })
  const request = (result) => {
    const req = { result }
    queueMicrotask(() => req.onsuccess?.())
    return req
  }
  globalThis.indexedDB = {
    open: () => request({
      // The self-healing openers (chatCrypto/chatHistory) probe
      // objectStoreNames.contains(...) before using a database.
      objectStoreNames: {
        contains: (name) => ['identity', 'messages', 'files', 'keys'].includes(name),
      },
      createObjectStore: () => ({}),
      close() {},
      transaction(names, mode) {
        const writes = []
        const tx = {
          objectStore(name) {
            const store = state[name]
            return {
              get: (key) => request(structuredClone(store.get(JSON.stringify(key)))),
              put: (data, key) => writes.push(() => store.set(JSON.stringify(key), structuredClone(data))),
              delete: (key) => writes.push(() => store.delete(JSON.stringify(key))),
              openCursor: () => {
                const req = { result: null }
                const entries = Array.from(store.entries()).map(([k, v]) => [JSON.parse(k), structuredClone(v)])
                let idx = 0
                const advance = () => {
                  queueMicrotask(() => {
                    if (idx >= entries.length) {
                      req.result = null
                      req.onsuccess?.()
                      return
                    }
                    const [key, value] = entries[idx]
                    idx += 1
                    req.result = { key, value, continue: advance }
                    req.onsuccess?.()
                  })
                }
                advance()
                return req
              },
            }
          },
        }
        setImmediate(() => {
          if (state.fail && mode === 'readwrite' && names.includes('messages')) return tx.onabort()
          writes.forEach((write) => write())
          tx.oncomplete()
        })
        return tx
      },
    }),
  }
  state.save = (messages, download = async () => file) => archiveMessages({
    uid: 7, room: 8, identity, messages, download, active: () => true,
    confirm: (saved) => state.receipts.push(...saved.map(({ receipt }) => receipt)),
  })
  return state
}

test('only confirmed, readable, versioned messages qualify, including captionless media', () => {
  assert.ok(canArchive(message, 8))
  assert.ok(canArchive(media, '8'))
  assert.ok(!canArchive(message, 9))
  for (const flag of ['_locked', '_e2eeTampered', '_downgraded', '_pending', '_failed', '_uploading', 'deleted', 'archived', 'view_once']) {
    assert.ok(!canArchive({ ...message, [flag]: true }, 8))
  }
  for (const override of [{ id: -2 }, { archive_version: null }, { media_url: 'blob:test' }, { media_url: 'data:test' }]) {
    assert.ok(!canArchive({ ...media, ...override }, 8))
  }
  const cached = { ...media, raw_message: 'enc:v2:test' }
  assert.equal(sanitizeCachedMessage(cached).media_url, null)
  assert.equal(sanitizeCachedMessage({ ...cached, deleted: 1 }), null)
})

test('encrypted text and files survive an identity rotation and reject account, version and record swaps', async (t) => {
  const db = fixture(t)
  await db.save([message])
  await db.save([media])
  assert.equal(db.receipts.length, 2)
  assert.match(db.receipts[1].media_sha256, /^[a-f0-9]{64}$/)
  assert.equal([...db.keys.values()][0].extractable, false)
  for (const record of [...db.messages.values(), ...db.files.values()]) {
    assert.deepEqual(Object.keys(record).sort(), ['ciphertext', 'iv'])
    assert.doesNotMatch(new TextDecoder().decode(record.ciphertext), /fixture|chat_test|%PDF/)
  }
  assert.equal((await readHistoryMessage(7, 8, 1, { ...identity, publicKeyB64: 'rotated' })).message, message.message)
  assert.equal(await readHistoryMessage(7, 8, 1, { ...identity, userId: '8' }), null)
  const row = await readHistoryMessage(7, 8, 2, identity)
  assert.deepEqual(await (await readHistoryFile(7, row, identity)).arrayBuffer(), pdf.buffer)
  await assert.rejects(readHistoryFile(7, { ...row, archive_version: 'b'.repeat(64) }, identity))
  db.messages.set('["7","8",2]', db.messages.get('["7","8",1]'))
  assert.equal(await readHistoryMessage(7, 8, 2, identity), null)
})

test('a missing key, quota abort or failed download never counts as saved', async (t) => {
  const db = fixture(t)
  db.fail = true
  await db.save([message])
  db.fail = false
  await db.save([media], async () => null)
  db.identity.clear()
  await db.save([message])
  assert.equal(db.messages.size, 0)
  assert.deepEqual(db.receipts, [])
})

test('a clear during download cannot resurrect deleted media or cancel unrelated saves', async (t) => {
  const db = fixture(t)
  await db.save([media, { ...media, id: 3 }], async (row) => {
    if (row.id === 2) await removeHistory(7, 8, { id: 2 })
    return file
  })
  assert.equal(await readHistoryMessage(7, 8, 2, identity), null)
  assert.deepEqual(db.receipts.map((r) => r.id), [3])
  db.files.clear()
  let downloads = 0
  await db.save([{ ...media, id: 3 }], async () => { downloads++; return file })
  assert.equal(downloads, 1)
  assert.equal(db.files.size, 1)
})

test('the background downloader restricts origins and rejects HTML and incomplete responses', async (t) => {
  const origin = 'https://chat.invalid'
  const candidates = [origin + media.media_url]
  const download = (row = media) => downloadHistoryFile(row, candidates, origin)
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(pdf, { headers: { 'Content-Type': file.type } }))
  assert.equal(await download({ ...media, media_url: 'https://external.invalid' + media.media_url }), null)
  assert.equal(fetch.mock.callCount(), 0)
  assert.deepEqual((await download()).bytes, pdf.buffer)
  fetch.mock.mockImplementation(async () => new Response('<html>', { headers: { 'Content-Type': file.type } }))
  assert.equal(await download(), null)
  fetch.mock.mockImplementation(async () => new Response(pdf, { headers: { 'Content-Type': file.type, 'Content-Length': '800' } }))
  assert.equal(await download(), null)
})

test('inspectHistoryStorage measures encrypted sizes and removeHistoryFiles removes only selected files while preserving text and keys', async (t) => {
  const db = fixture(t)
  await db.save([message, media, { ...media, id: 3 }])

  const before = await inspectHistoryStorage(7, identity)
  assert.equal(before.totalMessageCount, 3)
  assert.equal(before.totalFileCount, 2)
  assert.ok(before.totalFileBytes > 0)
  assert.ok(before.totalMessageBytes > 0)
  assert.equal(before.byRoom['8'].fileCount, 2)
  assert.equal(before.files.length, 2)
  assert.equal(before.files[0].fileName, 'chat_test.pdf')

  const removed = await removeHistoryFiles(7, [{ roomId: '8', id: 2 }])
  assert.equal(removed, 1)

  const after = await inspectHistoryStorage(7, identity)
  assert.equal(after.totalMessageCount, 3)
  assert.equal(after.totalFileCount, 1)
  assert.equal(after.files[0].id, 3)
  assert.equal((await readHistoryMessage(7, 8, 2, identity)).id, 2)
  assert.equal(db.keys.size, 1)
})
