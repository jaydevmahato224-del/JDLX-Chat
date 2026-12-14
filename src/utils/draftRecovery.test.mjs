import test from 'node:test'
import assert from 'node:assert/strict'
import { createDraftRecovery } from './draftRecovery.js'

test('a delayed send may restore its own room once, independently of other chats', () => {
  const drafts = createDraftRecovery()
  const first = drafts.begin(7)
  const other = drafts.begin('8')
  drafts.cancel(8)
  assert.equal(first(), true)
  assert.equal(first(), false)
  assert.equal(other(), false)
})

test('a new send, edit, room clear or account switch supersedes pending restores', () => {
  const drafts = createDraftRecovery()
  const old = drafts.begin(7)
  const latest = drafts.begin('7')
  assert.equal(old(), false)
  assert.equal(latest(), true)
  const edited = drafts.begin(7)
  drafts.cancel('7')
  assert.equal(edited(), false)
  const previousAccount = drafts.begin(7)
  drafts.clear()
  const currentAccount = drafts.begin(7)
  assert.equal(previousAccount(), false)
  assert.equal(currentAccount(), true)
})
