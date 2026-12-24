import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const gate = readFileSync(new URL('../src/components/ChatLockGate.jsx', import.meta.url), 'utf8')
const page = readFileSync(new URL('../src/pages/ChatConversation.jsx', import.meta.url), 'utf8')

test('lock gate offers PIN-verified lock removal when a PIN is configured', () => {
  // Shared verification: unlock and remove both go through verifyEnteredPin,
  // so removal can never bypass PIN check or lockout accounting.
  assert.match(gate, /const verifyEnteredPin = async \(candidatePin = pin\) => \{/)
  assert.match(gate, /const ok = await verifyAppLockPin\(candidatePin\)/)
  assert.match(gate, /const res = recordPinFailure\(\)/)

  const removeIdx = gate.indexOf('const removeLockWithPin')
  assert.notEqual(removeIdx, -1, 'removeLockWithPin handler exists')
  const segment = gate.slice(removeIdx, gate.indexOf('const avatarSrc', removeIdx))
  const verifyAt = segment.indexOf('await verifyEnteredPin()')
  const removeAt = segment.indexOf('onRemoveLock?.(conv)')
  assert.ok(verifyAt !== -1 && removeAt !== -1 && verifyAt < removeAt,
    'onRemoveLock is called only after PIN verification succeeds')

  // The visible remove action lives in the PIN-configured branch (the old
  // no-PIN recovery button is unchanged above it).
  assert.match(gate, /onClick=\{removeLockWithPin\}/)
  assert.match(gate, /title="Enter your PIN above, then remove this chat's lock permanently"/)
  assert.match(gate, /disabled=\{busy \|\| lockedOut \|\| pin\.length < 4\}/)
})

test('desktop contact info exposes chat lock removal next to chat settings', () => {
  // Mobile chat menu already had Remove Chat Lock; the contact-info settings
  // section now mirrors it for desktop (both states render from the same card).
  assert.ok((page.match(/Remove Chat Lock/g) || []).length >= 2)
  assert.match(page, /CHAT LOCK CARD/)
  assert.match(page, /this chat needs your PIN to open on this device/)
  assert.match(page, /setChatLocked\(uid, activeRoomId, false\)/)
})

test('complete PIN auto-opens the chat; partial probes never record attempts', () => {
  assert.match(gate, /const handlePinChange = \(e\) => \{/)
  assert.match(gate, /if \(next\.length === 6\) void autoSubmitPin\(next\)/)
  assert.match(gate, /else void probeEnteredPin\(next\)/)
  // Manual Unlock tap shares the auto-submit path (same verification).
  assert.match(gate, /const submitPin = async \(e\) => \{\s*\n\s*e\.preventDefault\(\)\s*\n\s*void autoSubmitPin\(pin\)/)

  const probeStart = gate.indexOf('const probeEnteredPin')
  const probeEnd = gate.indexOf('const handlePinChange', probeStart)
  assert.notEqual(probeStart, -1)
  const probeSegment = gate.slice(probeStart, probeEnd)
  assert.match(probeSegment, /verifyAppLockPin\(candidatePin\)/)
  assert.doesNotMatch(probeSegment, /recordPinFailure/)
  assert.match(probeSegment, /completeSessionUnlock\(\)/)

  // Full verification (6-digit auto-submit + manual tap + remove) still
  // records failures through the existing lockout accounting.
  const verifyStart = gate.indexOf('const verifyEnteredPin')
  const verifySegment = gate.slice(verifyStart, gate.indexOf('const completeSessionUnlock', verifyStart))
  assert.match(verifySegment, /recordPinFailure\(\)/)
  assert.match(verifySegment, /setShaking\(true\)/)
})

test('existing lock/re-lock flows are untouched', () => {
  // Swipe toggle: session-unlocked locked chat re-locks, otherwise opens the gate.
  assert.match(page, /if \(isChatUnlockedInSession\(convId\)\) \{\s*\n\s*setChatLocked\(uid, convId, true\)/)
  assert.match(page, /toast\.success\('Chat locked'\)/)
  // Gate session unlock still goes through unlockChatInSession + onUnlocked.
  assert.match(gate, /unlockChatInSession\(roomId\)/)
  assert.match(gate, /onUnlocked\?\.\(conv\)/)
})
