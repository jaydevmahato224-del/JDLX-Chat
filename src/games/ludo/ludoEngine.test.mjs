import test from 'node:test'
import assert from 'node:assert/strict'
import {
  HEX_OUTER_TRACK,
  HEX_SAFE_INDICES,
  HEX_SECTORS,
  HEX_TRACK_LENGTH,
  HOME_STEP,
  OUTER_TRACK,
  PLAYER_COLORS,
  PLAYER_ORDER,
  SAFE_TRACK_INDICES,
  STAR_SAFE_INDICES,
  START_SAFE_INDICES,
  TRACK_LENGTH,
  boardModeForCount,
  getSeatsForCount,
  getStackOffset,
  getTokenCenter,
  getTrackIndexForStep,
  isSafeTrackIndex,
} from './ludoBoard.js'
import {
  applyDiceRoll,
  applyTokenMove,
  buildStepPath,
  chooseBotMove,
  createGameState,
  getMovableTokens,
  restoreGameState,
  serializeGameState,
  skipCurrentTurn,
} from './ludoEngine.js'
import { LUDO_PROTOCOL_EVENTS, createLocalLudoTransport } from './ludoTransport.js'
import { getLudoBuddyReaction, pickLudoBuddyLine } from './ludoBuddy.js'

test('board geometry has 52 unique outer cells with zero overlaps and exact safe spacing', () => {
  assert.equal(OUTER_TRACK.length, TRACK_LENGTH)
  const seen = new Set()
  for (const [col, row] of OUTER_TRACK) {
    assert.ok(col >= 0 && col < 15 && row >= 0 && row < 15)
    const key = `${col},${row}`
    assert.equal(seen.has(key), false, `Duplicate outer track cell: ${key}`)
    seen.add(key)
    // Center 3x3 home block must never be on outer track
    assert.equal(col >= 6 && col <= 8 && row >= 6 && row <= 8, false)
  }

  for (const color of PLAYER_ORDER) {
    for (const [col, row] of PLAYER_COLORS[color].homeLane) {
      assert.equal(seen.has(`${col},${row}`), false, `Home lane overlaps track: ${col},${row}`)
    }
  }

  assert.equal(START_SAFE_INDICES.length, 4)
  assert.equal(STAR_SAFE_INDICES.length, 4)
  assert.equal(SAFE_TRACK_INDICES.size, 8)
  for (const idx of [0, 8, 13, 21, 26, 34, 39, 47]) {
    assert.equal(isSafeTrackIndex(idx), true)
  }
  assert.equal(isSafeTrackIndex(1), false)
  assert.equal(getSeatsForCount(2).join(','), 'red,yellow')
  assert.equal(getSeatsForCount(3).join(','), 'red,green,yellow')
  assert.equal(getSeatsForCount(4).join(','), 'red,green,yellow,blue')
})

test('token center and stack offsets map cleanly without NaN', () => {
  for (const color of PLAYER_ORDER) {
    for (const step of [-1, 0, 12, 50, 51, 55, HOME_STEP]) {
      const c = getTokenCenter(color, 0, step)
      assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y))
      assert.ok(c.x >= 0 && c.x <= 15 && c.y >= 0 && c.y <= 15)
    }
  }
  assert.equal(getStackOffset(0, 1).scale, 1)
  assert.ok(getStackOffset(0, 2).dx !== getStackOffset(1, 2).dx)
  assert.ok(getStackOffset(0, 4).scale < 1)
})

test('classic 6-to-open, no-moves advance, and quick-start work accurately', () => {
  const state = createGameState({ playerCount: 2 })
  assert.equal(state.players.length, 2)
  assert.deepEqual(state.players[0].tokens, [-1, -1, -1, -1])

  // Rolling non-6 with all tokens in yard advances turn immediately
  const r1 = applyDiceRoll(state, 4)
  assert.equal(r1.outcome, 'no_moves')
  assert.equal(r1.state.currentTurnIndex, 1)
  assert.equal(r1.state.phase, 'playing')

  // Rolling 6 unlocks yard tokens & allows move
  const r2 = applyDiceRoll(r1.state, 6)
  assert.equal(r2.outcome, 'await_move')
  assert.deepEqual(r2.movableTokenIndices, [0, 1, 2, 3])
  const m1 = applyTokenMove(r2.state, 0)
  assert.equal(m1.state.players[1].tokens[0], 0)
  assert.equal(m1.move.extraTurn, true)
  assert.equal(m1.state.currentTurnIndex, 1) // keeps bonus turn

  // Quick start opens one token at step 0 immediately
  const qs = createGameState({ playerCount: 2, rules: { quickStart: true } })
  assert.equal(qs.players[0].tokens[0], 0)
  assert.equal(qs.players[0].tokens[1], -1)
})

test('triple-6 forfeit passes turn without granting another roll', () => {
  let state = createGameState({ playerCount: 2, rules: { quickStart: true, tripleSixForfeit: true } })
  // 1st six
  let r = applyDiceRoll(state, 6)
  assert.equal(r.outcome, 'await_move')
  state = applyTokenMove(r.state, 0).state
  assert.equal(state.currentTurnIndex, 0)
  assert.equal(state.consecutiveSixes, 1)
  // 2nd six
  r = applyDiceRoll(state, 6)
  assert.equal(r.outcome, 'await_move')
  state = applyTokenMove(r.state, 0).state
  assert.equal(state.currentTurnIndex, 0)
  assert.equal(state.consecutiveSixes, 2)
  // 3rd six -> forfeit!
  r = applyDiceRoll(state, 6)
  assert.equal(r.outcome, 'triple_six')
  assert.equal(r.state.currentTurnIndex, 1)
  assert.equal(r.state.consecutiveSixes, 0)
  assert.equal(r.state.phase, 'playing')
})

test('capture cuts opponent on non-safe cell, grants bonus roll, and respects safe squares', () => {
  let state = createGameState({
    playerCount: 2,
    players: [
      { id: 'p1', color: 'red', name: 'A', isBot: false },
      { id: 'p2', color: 'yellow', name: 'B', isBot: false },
    ],
  })
  // Place red at step 2 -> track 2; yellow at step 29 -> (26+29)%52 = 3 (1 step ahead, non-safe)
  state = {
    ...state,
    players: [
      { ...state.players[0], tokens: [2, -1, -1, -1] },
      { ...state.players[1], tokens: [29, -1, -1, -1] },
    ],
  }
  assert.equal(getTrackIndexForStep('red', 3), getTrackIndexForStep('yellow', 29))
  assert.equal(isSafeTrackIndex(3), false)

  const roll = applyDiceRoll(state, 1)
  const moved = applyTokenMove(roll.state, 0)
  assert.equal(moved.move.captures.length, 1)
  assert.equal(moved.state.players[1].tokens[0], -1)
  assert.equal(moved.state.players[0].captures, 1)
  assert.equal(moved.move.extraTurn, true)
  assert.equal(moved.state.currentTurnIndex, 0)

  // Safe star square (track index 8) must NOT capture opponent
  let safeState = {
    ...state,
    players: [
      { ...state.players[0], tokens: [6, -1, -1, -1] }, // +2 -> track 8 (star)
      { ...state.players[1], tokens: [34, -1, -1, -1] }, // (26+34)%52 = 8 (star)
    ],
  }
  const safeRoll = applyDiceRoll(safeState, 2)
  const safeMoved = applyTokenMove(safeRoll.state, 0)
  assert.equal(safeMoved.move.captures.length, 0)
  assert.equal(safeMoved.move.landedOnSafe, true)
  assert.equal(safeMoved.state.players[1].tokens[0], 34)
})

test('exact roll is required to finish Home and completing 4 tokens ends match cleanly', () => {
  let state = createGameState({
    playerCount: 2,
    players: [
      { id: 'p1', color: 'red', name: 'A', isBot: false },
      { id: 'p2', color: 'yellow', name: 'B', isBot: false },
    ],
  })
  state = {
    ...state,
    players: [
      { ...state.players[0], tokens: [HOME_STEP, HOME_STEP, HOME_STEP, 54] },
      { ...state.players[1], tokens: [0, -1, -1, -1] },
    ],
  }
  assert.deepEqual(getMovableTokens(state.players[0], 3), [])
  assert.deepEqual(getMovableTokens(state.players[0], 2), [3])

  const r = applyDiceRoll(state, 2)
  const m = applyTokenMove(r.state, 3)
  assert.equal(m.move.reachedHome, true)
  assert.equal(m.move.playerFinished, true)
  assert.equal(m.move.matchFinished, true)
  assert.equal(m.state.phase, 'finished')
  assert.deepEqual(m.state.rankings, ['p1', 'p2'])
  assert.deepEqual(buildStepPath(54, HOME_STEP), [55, 56])
})

test('smart bot prefers winning home and capturing over plain advance', () => {
  let state = createGameState({
    playerCount: 2,
    players: [
      { id: 'p1', color: 'red', name: 'Bot', isBot: true },
      { id: 'p2', color: 'yellow', name: 'Human', isBot: false },
    ],
  })
  // Token 0 can reach exact home (+120), token 1 can capture (+95), token 2 just advances
  state = {
    ...state,
    phase: 'await_move',
    dice: 2,
    movableTokenIndices: [0, 1, 2],
    players: [
      { ...state.players[0], tokens: [54, 1, 10, -1] }, // t0 -> 56 home, t1 -> track 3 (cut)
      { ...state.players[1], tokens: [29, -1, -1, -1] }, // track 3
    ],
  }
  assert.equal(chooseBotMove(state), 0)

  // Without home finish, bot picks capture token 1
  const capOnly = {
    ...state,
    players: [
      { ...state.players[0], tokens: [12, 1, 10, -1] },
      state.players[1],
    ],
  }
  assert.equal(chooseBotMove(capOnly), 1)
})

test('serialize/restore, skipCurrentTurn, and local transport contract work cleanly', () => {
  const t = createLocalLudoTransport({ playerCount: 2, rules: { quickStart: true } })
  const events = []
  const unsub = t.subscribe((e) => events.push(e.type))

  const roll = t.sendAction(LUDO_PROTOCOL_EVENTS.ROLL_DICE, { forcedValue: 3 })
  assert.equal(roll.ok, true)
  const move = t.sendAction(LUDO_PROTOCOL_EVENTS.MOVE_TOKEN, { tokenIndex: 0 })
  assert.equal(move.ok, true)
  t.sendReaction({ playerId: 'seat-red', color: 'red', emoji: '🔥' })

  const skipped = skipCurrentTurn(t.getState(), { reason: 'timeout' })
  assert.equal(skipped.currentTurnIndex, 0)

  const roundTrip = restoreGameState(serializeGameState(t.getState()))
  assert.deepEqual(roundTrip.players, t.getState().players)
  assert.deepEqual(events, [
    LUDO_PROTOCOL_EVENTS.ROLL_DICE,
    LUDO_PROTOCOL_EVENTS.MOVE_TOKEN,
    LUDO_PROTOCOL_EVENTS.REACTION,
  ])

  unsub()
  t.destroy()
})

test('Buddy reactions map moods, avoid immediate repeat lines, and interpolate names cleanly', () => {
  const cap = getLudoBuddyReaction('capture', { victim: 'Rahul' }, '', () => 0)
  assert.equal(cap.state, 'laugh')
  assert.equal(cap.anim, 'flip')
  assert.match(cap.text, /Rahul/)

  const nextLine = pickLudoBuddyLine('boop', { lastLine: 'Hehe! Good luck!', rand: () => 0 })
  assert.notEqual(nextLine, 'Hehe! Good luck!')

  const dizzy = getLudoBuddyReaction('triple_six')
  assert.equal(dizzy.state, 'dizzy')
  assert.equal(dizzy.expression, 'dizzy')

  // Timeout during await_move cleanly clears movable highlights and advances turn
  const state = createGameState({ playerCount: 2, rules: { quickStart: true } })
  const rolled = applyDiceRoll(state, 4)
  assert.equal(rolled.state.phase, 'await_move')
  assert.ok(rolled.state.movableTokenIndices.length > 0)
  const skipped = skipCurrentTurn(rolled.state, { reason: 'timeout' })
  assert.equal(skipped.phase, 'playing')
  assert.deepEqual(skipped.movableTokenIndices, [])
  assert.equal(skipped.currentTurnIndex, 1)
})

test('6-player hexagonal board has 54 unique adjacent cells, 12 safe squares, and full hex6 gameplay', () => {
  assert.equal(HEX_OUTER_TRACK.length, HEX_TRACK_LENGTH)
  assert.equal(HEX_SAFE_INDICES.size, 12)
  assert.equal(boardModeForCount(4), 'classic4')
  assert.equal(boardModeForCount(5), 'hex6')
  assert.equal(boardModeForCount(6), 'hex6')
  assert.equal(getSeatsForCount(5).join(','), 'red,green,yellow,blue,purple')
  assert.equal(getSeatsForCount(6).join(','), 'red,green,yellow,blue,purple,orange')

  const coords = new Set()
  for (let i = 0; i < HEX_OUTER_TRACK.length; i += 1) {
    const c = HEX_OUTER_TRACK[i]
    const key = `${c.x.toFixed(2)},${c.y.toFixed(2)}`
    assert.equal(coords.has(key), false, `Overlapping hex cell at index ${i}`)
    coords.add(key)
    assert.ok(c.x > 0.5 && c.x < 14.5 && c.y > 0.5 && c.y < 14.5, `Hex cell out of bounds: ${c.x},${c.y}`)
    const next = HEX_OUTER_TRACK[(i + 1) % HEX_OUTER_TRACK.length]
    const dist = Math.hypot(next.x - c.x, next.y - c.y)
    assert.ok(dist > 0.5 && dist < 2.2, `Non-adjacent hex step ${i}->${(i + 1) % 54}: dist=${dist}`)
  }

  for (const sec of HEX_SECTORS) {
    for (const laneCell of sec.homeLane) {
      const key = `${laneCell.x.toFixed(2)},${laneCell.y.toFixed(2)}`
      assert.equal(coords.has(key), false, `Hex home lane overlaps outer track`)
    }
    assert.ok(sec.yardCenter.x > 1 && sec.yardCenter.x < 14 && sec.yardCenter.y > 1 && sec.yardCenter.y < 14)
  }

  // Create 6-player match and verify capture, safe square, and exact home win
  const st = createGameState({ playerCount: 6, rules: { quickStart: true } })
  assert.equal(st.boardMode, 'hex6')
  assert.equal(st.players.length, 6)
  assert.equal(st.players[4].color, 'purple')
  assert.equal(st.players[5].color, 'orange')

  // Capture on non-safe hex cell (red step 2 -> track 2; orange step 11 -> (45+11)%54 = 2)
  const capState = {
    ...st,
    players: st.players.map((p, i) => {
      if (i === 0) return { ...p, tokens: [1, -1, -1, -1] }
      if (i === 5) return { ...p, tokens: [11, -1, -1, -1] }
      return p
    }),
  }
  assert.equal(getTrackIndexForStep('red', 2, 'hex6'), getTrackIndexForStep('orange', 11, 'hex6'))
  assert.equal(isSafeTrackIndex(2, 'hex6'), false)
  const rCap = applyDiceRoll(capState, 1)
  const mCap = applyTokenMove(rCap.state, 0)
  assert.equal(mCap.move.captures.length, 1)
  assert.equal(mCap.state.players[5].tokens[0], -1)
  assert.equal(mCap.move.extraTurn, true)

  // Orange exact home entry at step 56 finishes cleanly
  const winState = {
    ...st,
    currentTurnIndex: 5,
    players: st.players.map((p, i) =>
      i === 5 ? { ...p, tokens: [HOME_STEP, HOME_STEP, HOME_STEP, 54] } : p
    ),
  }
  const rWin = applyDiceRoll(winState, 2)
  const mWin = applyTokenMove(rWin.state, 3)
  assert.equal(mWin.move.reachedHome, true)
  assert.equal(mWin.move.matchFinished, true)
  assert.equal(mWin.state.phase, 'finished')
})
