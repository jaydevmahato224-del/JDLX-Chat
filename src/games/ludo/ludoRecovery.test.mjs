import test from 'node:test'
import assert from 'node:assert/strict'
import { createLocalLudoTransport, LUDO_PROTOCOL_EVENTS as events } from './ludoTransport.js'
import { practiceKey, readPractice, savePractice } from './ludoRecovery.js'
import { canResume, recentGame, rememberGame } from './ludoResume.js'

function memory() {
  const values = new Map()
  return { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v), removeItem: k => values.delete(k) }
}

test('close and resume practice from a pending roll or committed hop on every board', () => {
  for (const playerCount of [2, 3, 4, 5, 6]) {
    const storage = memory()
    const key = practiceKey(1, 11)
    const game = createLocalLudoTransport({ playerCount, rules: { quickStart: true, turnTimerSec: 15 } })
    game.subscribe(({ state }) => savePractice(key, state, storage))
    const roll = game.sendAction(events.ROLL_DICE, { forcedValue: 4 })
    game.destroy()
    const saved = readPractice(key, storage)
    assert.deepEqual(saved, roll.state)
    assert.equal(readPractice(practiceKey(2, 11), storage), null)
    assert.equal(readPractice(practiceKey(1, 22), storage), null)
    const resumed = createLocalLudoTransport({}, saved)
    assert.equal(resumed.sendAction(events.ROLL_DICE).ok, false)
    resumed.subscribe(({ state }) => savePractice(key, state, storage))
    const moved = resumed.sendAction(events.MOVE_TOKEN, { tokenIndex: 0 })
    assert.equal(moved.ok, true)
    resumed.destroy()
    assert.deepEqual(readPractice(key, storage), moved.state)
    assert.equal(readPractice(key, storage).players[0].tokens[0], 4)
    savePractice(key, { ...moved.state, phase: 'finished' }, storage)
    assert.equal(readPractice(key, storage), null)
  }
})

test('practice tolerates corrupt and unavailable storage', () => {
  const storage = memory()
  for (const bad of ['{', '[]', '{"version":1,"players":[{},{}]}']) {
    storage.setItem('save', bad)
    assert.equal(readPractice('save', storage), null)
  }
  const state = createLocalLudoTransport().getState()
  state.players[0].tokens[1] = 100
  savePractice('save', state, storage)
  assert.equal(readPractice('save', storage), null)
  assert.equal(savePractice('save', state, {}), false)
})

test('multiplayer recovery is account scoped and stores only the room and match pointer', () => {
  const storage = memory()
  const match = { match_id: 'm', state: { phase: 'playing', players: [{ userId: 7, name: 'Test' }] } }
  assert.equal(canResume(9, match), false)
  rememberGame(7, 42, match, storage)
  assert.equal(recentGame(9, storage), null)
  rememberGame(7, 55, null, storage)
  assert.deepEqual(recentGame(7, storage), { roomId: 42, matchId: 'm' })
  match.state.phase = 'finished'
  rememberGame(7, 42, match, storage)
  assert.equal(recentGame(7, storage), null)
})
