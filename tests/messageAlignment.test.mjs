import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = readFileSync(new URL('../src/components/ChatMessageList.jsx', import.meta.url), 'utf8')

test('message alignment is ID-first (peer left, own right) with no username override', () => {
  // When both ids exist they alone decide side — a stale/empty denormalized
  // username must never flip a peer message to the own (right) side.
  assert.match(source, /m\.user_id != null && chatUserId != null/)
  assert.match(source, /\? sameId\(m\.user_id, chatUserId\)/)
  // Username fallback exists only for missing ids and needs both names present.
  assert.match(source, /Boolean\(chatUserUsername && m\.username && m\.sender_type === 'user' && m\.username === chatUserUsername\)/)
  // The old override-prone form is gone from the render path.
  assert.equal(
    source.includes("|| (m.sender_type === 'user' && m.username === chatUserUsername)"),
    false
  )
  // Alignment classes themselves were already correct and stay put.
  assert.match(source, /isUser \? 'items-end' : 'items-start'/)
  assert.match(source, /isUser \? 'ml-auto' : 'mr-auto'/)
  // Support-room specialist replies carry the customer's user_id with
  // sender_type='specialist' — authorship must win over id there, or staff
  // replies render on the customer's own (right) side in that one chat type.
  assert.match(source, /m\.sender_type === 'specialist'\s*\n?\s*\? false/)
})

test('mobile media keeps WhatsApp-style compact widths', () => {
  assert.match(source, /w-\[min\(280px,76vw\)\] sm:w-\[320px\]/)
  assert.match(source, /w-\[min\(300px,76vw\)\] sm:w-\[350px\]/)
  assert.match(source, /maxHeight: 'min\(440px, 62dvh\)'/)
  assert.equal(source.includes('max-h-72'), false)
})
