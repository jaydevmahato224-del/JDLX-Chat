import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = readFileSync(new URL('../src/pages/ChatConversation.jsx', import.meta.url), 'utf8')

test('chat page no longer shows end-to-end encrypted marketing text', () => {
  // Background watermark text (was repeated x32 in protected rooms)
  assert.equal(source.includes('🔒 End-to-End Encrypted'), false)
  // WhatsApp-style notice pill at the top of every conversation
  assert.equal(source.includes('Messages and calls are end-to-end encrypted.'), false)
  // Header "Text E2EE" chip
  assert.equal(source.includes('<span>Text E2EE</span>'), false)

  // Functional encryption states/flows are untouched (presentation-only removal):
  // PIN unlock entry, key-syncing and key-missing actions still render.
  assert.match(source, /Unlock E2EE PIN/)
  assert.match(source, /Syncing keys…|Syncing encryption keys/)
  assert.match(source, /E2EE key missing/)
  assert.match(source, /Group encrypted|Legacy room/)
})
