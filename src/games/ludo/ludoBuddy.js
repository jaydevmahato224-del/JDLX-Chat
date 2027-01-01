/**
 * Pure Buddy reaction & friendly English dialogue mapper for Ludo.
 * Warm, simple, easy-to-understand lines with zero jargon.
 */

export const LUDO_BUDDY_LINES = Object.freeze({
  welcome: Object.freeze([
    "Let's play Ludo! Pick your players below to start.",
    'Hey! Ready for a fun Ludo match? Tap Start Game!',
  ]),
  turn_human: Object.freeze([
    "It's {name}'s turn! Tap the dice to roll.",
    "Go {name}! Let's see what you roll.",
  ]),
  turn_bot: Object.freeze([
    '{name} is thinking…',
    'Hang on, {name} is taking a turn!',
  ]),
  rolling: Object.freeze([
    'Rolling… hoping for a 6!',
    'Fingers crossed! What will it be?',
  ]),
  await_move: Object.freeze([
    'Tap a glowing token to move!',
    'Pick a token to move forward!',
  ]),
  six: Object.freeze([
    'Nice! You rolled a 6 — roll again!',
    'Awesome! A 6 gives you a bonus roll!',
  ]),
  unlock: Object.freeze([
    'Your token is out! Let the race begin!',
    'Great start! Moving onto the board!',
  ]),
  safe: Object.freeze([
    'Safe star! No one can capture you here.',
    'Safe spot! You can relax for a bit.',
  ]),
  capture: Object.freeze([
    'Boom! Captured {victim}! Bonus roll!',
    'Awesome cut! You earned another roll!',
  ]),
  captured_human: Object.freeze([
    'Ouch! Back to start — you can still win this!',
    'Oh no, captured! Time for a comeback!',
  ]),
  triple_six: Object.freeze([
    'Oops! Three 6s in a row — turn skipped!',
    'Whoa, too lucky! Triple 6 passes the turn!',
  ]),
  no_moves: Object.freeze([
    'No legal moves right now — next turn!',
    'Nowhere to move this roll — passing turn!',
  ]),
  timeout: Object.freeze([
    "Time's up! Passing to the next player!",
    'Timer ran out — next turn!',
  ]),
  home: Object.freeze([
    'Right into Home! Bonus roll!',
    'Made it Home! Roll again!',
  ]),
  win: Object.freeze([
    'Woohoo! {name} wins the game!',
    'Champion! {name} takes the crown!',
  ]),
  timer_low: Object.freeze([
    'Hurry! Only {sec}s left!',
    'Almost out of time — make your move!',
  ]),
  boop: Object.freeze([
    'Hehe! Good luck!',
    'Boop! I feel a 6 coming!',
    'Tapping me for extra luck?',
  ]),
  reaction: Object.freeze([
    'Love the energy in this match!',
    'Great vibes! Keep playing!',
  ]),
})

const BUDDY_MOOD_BY_KEY = Object.freeze({
  welcome: Object.freeze({ state: 'greet', expression: 'happy', anim: 'bob' }),
  turn_human: Object.freeze({ state: 'greet', expression: 'happy', anim: 'bob' }),
  turn_bot: Object.freeze({ state: 'think', expression: 'curious', anim: 'peek' }),
  rolling: Object.freeze({ state: 'air', expression: 'curious', anim: 'wiggle' }),
  await_move: Object.freeze({ state: 'guide', expression: 'wink', anim: 'bob' }),
  six: Object.freeze({ state: 'celebrate', expression: 'excited', anim: 'flip' }),
  unlock: Object.freeze({ state: 'laugh', expression: 'excited', anim: 'hop' }),
  safe: Object.freeze({ state: 'sit_perch', expression: 'happy', anim: 'hop' }),
  capture: Object.freeze({ state: 'laugh', expression: 'laugh', anim: 'flip' }),
  captured_human: Object.freeze({ state: 'ouch', expression: 'ouch', anim: 'shake' }),
  triple_six: Object.freeze({ state: 'dizzy', expression: 'dizzy', anim: 'dizzy' }),
  no_moves: Object.freeze({ state: 'miss', expression: 'miss', anim: 'sag' }),
  timeout: Object.freeze({ state: 'ouch', expression: 'curious', anim: 'shake' }),
  home: Object.freeze({ state: 'love', expression: 'love', anim: 'flip' }),
  win: Object.freeze({ state: 'celebrate', expression: 'excited', anim: 'flip' }),
  timer_low: Object.freeze({ state: 'ouch', expression: 'curious', anim: 'wiggle' }),
  boop: Object.freeze({ state: 'funny', expression: 'laugh', anim: 'hop' }),
  reaction: Object.freeze({ state: 'love', expression: 'happy', anim: 'hop' }),
})

export function pickLudoBuddyLine(key, { name = '', victim = '', sec = '', lastLine = '', rand = Math.random } = {}) {
  const pool = LUDO_BUDDY_LINES[key] || LUDO_BUDDY_LINES.turn_human
  const choices = pool.length > 1 ? pool.filter((l) => l !== lastLine) : pool
  const template = (choices.length ? choices : pool)[Math.floor(rand() * (choices.length || pool.length))]
  return template
    .replaceAll('{name}', name || 'Player')
    .replaceAll('{victim}', victim || 'Opponent')
    .replaceAll('{sec}', String(sec))
}

export function getLudoBuddyReaction(key, vars = {}, lastLine = '', rand = Math.random) {
  const mood = BUDDY_MOOD_BY_KEY[key] || BUDDY_MOOD_BY_KEY.turn_human
  return {
    key,
    state: mood.state,
    expression: mood.expression,
    anim: mood.anim,
    text: pickLudoBuddyLine(key, { ...vars, lastLine, rand }),
  }
}
