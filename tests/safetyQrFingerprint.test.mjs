import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fingerprintPublicKey } from '../src/utils/chatCrypto.js'

const source = readFileSync(new URL('../src/pages/ChatConversation.jsx', import.meta.url), 'utf8')

async function makeSpkiB64() {
  const pair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )
  const spki = await globalThis.crypto.subtle.exportKey('spki', pair.publicKey)
  return Buffer.from(spki).toString('base64')
}

test('safety QR payload uses full-key fingerprints, not truncated SPKI headers', async () => {
  // Root-cause proof: the first 32 base64 chars of a P-256 SPKI are the
  // constant ASN.1 header — identical for every user.
  const keyA = await makeSpkiB64()
  const keyB = await makeSpkiB64()
  assert.equal(keyA.slice(0, 32), keyB.slice(0, 32))
  assert.notEqual(keyA, keyB)

  // The fix primitive: SHA-256 fingerprints of distinct keys differ.
  const fpA = await fingerprintPublicKey(keyA)
  const fpB = await fingerprintPublicKey(keyB)
  assert.match(fpA, /^[0-9a-f]{64}$/)
  assert.notEqual(fpA, fpB)

  // The QR payload no longer truncates key material, and does carry the
  // full-key fingerprints.
  assert.equal(source.includes('myKeyMaterial.slice(0, 32)'), false)
  assert.equal(source.includes('peerKeyMaterial.slice(0, 32)'), false)
  assert.match(source, /fingerprintOrFallback\(myKeyMaterial\)/)
  assert.match(source, /fingerprintOrFallback\(peerKeyMaterial\)/)
  assert.match(source, /fingerprintPublicKey\(clean\)/)

  // Numeric safety digits flow is untouched (full sorted keys hashed).
  assert.match(source, /crypto\.subtle\.digest\('SHA-256', data\)/)
  assert.match(source, /const sorted = \[k1, k2\]\.sort\(\)\.join\('::'\)/)
})
