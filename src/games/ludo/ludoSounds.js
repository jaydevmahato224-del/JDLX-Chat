/**
 * Self-contained Web Audio sound effects & haptics for the standalone Ludo app.
 * Never modifies `src/utils/sounds.js`.
 *
 * Includes explicit AudioContext unlock for iOS Safari / Android WebView,
 * layered wooden dice rattle, distinct game event cues, quieter bot volume,
 * and persistent mute preference.
 */

const LUDO_PREFS_KEY = 'jdlx_ludo_lab_prefs_v1'
let sharedCtx = null
let noiseBuffer = null

export function readLudoPrefs() {
  const defaults = { soundOn: true, isLight: false }
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(LUDO_PREFS_KEY) : null
    if (!raw) return defaults
    const parsed = JSON.parse(raw)
    return {
      soundOn: parsed?.soundOn !== false,
      isLight: Boolean(parsed?.isLight),
    }
  } catch {
    return defaults
  }
}

export function writeLudoPrefs(patch) {
  try {
    if (typeof localStorage === 'undefined') return
    const next = { ...readLudoPrefs(), ...patch }
    localStorage.setItem(LUDO_PREFS_KEY, JSON.stringify(next))
  } catch {
    /* ignore blocked storage */
  }
}

function getAudioContext() {
  if (typeof window === 'undefined') return null
  const Ctx = window.AudioContext || window.webkitAudioContext
  if (!Ctx) return null
  try {
    if (!sharedCtx) sharedCtx = new Ctx()
    if (sharedCtx.state === 'suspended') {
      sharedCtx.resume?.().catch(() => {})
    }
    return sharedCtx
  } catch {
    return null
  }
}

/** Call inside a direct tap/click gesture so mobile browsers unlock audio cleanly. */
export function unlockLudoAudio() {
  const ctx = getAudioContext()
  if (!ctx) return
  try {
    if (ctx.state === 'suspended') ctx.resume?.().catch(() => {})
    const buf = ctx.createBuffer(1, 1, 22050)
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(ctx.destination)
    src.start(0)
  } catch {
    /* ignore */
  }
}

function getNoiseBuffer(ctx) {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) return noiseBuffer
  const len = Math.floor(ctx.sampleRate * 0.08)
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < len; i += 1) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.35))
  }
  noiseBuffer = buf
  return buf
}

function playTone({
  freq = 440,
  endFreq = null,
  duration = 0.08,
  type = 'sine',
  gain = 0.08,
  delay = 0,
} = {}) {
  const ctx = getAudioContext()
  if (!ctx || gain <= 0.0005) return
  try {
    const now = ctx.currentTime + delay
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(Math.max(40, freq), now)
    if (endFreq != null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration)
    }
    g.gain.setValueAtTime(0.0001, now)
    g.gain.exponentialRampToValueAtTime(gain, now + 0.01)
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration)
    osc.connect(g)
    g.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + duration + 0.025)
  } catch {
    /* ignore blocked audio */
  }
}

function playNoiseTick({ centerFreq = 900, gain = 0.07, delay = 0 } = {}) {
  const ctx = getAudioContext()
  if (!ctx || gain <= 0.0005) return
  try {
    const now = ctx.currentTime + delay
    const src = ctx.createBufferSource()
    src.buffer = getNoiseBuffer(ctx)
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(centerFreq, now)
    filter.Q.setValueAtTime(2.6, now)
    const g = ctx.createGain()
    g.gain.setValueAtTime(gain, now)
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.065)
    src.connect(filter)
    filter.connect(g)
    g.connect(ctx.destination)
    src.start(now)
    src.stop(now + 0.075)
  } catch {
    /* ignore */
  }
}

/**
 * Plays a distinct board-game sound effect.
 * `opts.soft = true` keeps bot moves gentle so rapid bot turns feel pleasant.
 */
export function playLudoSound(kind, enabled = true, { soft = false } = {}) {
  if (!enabled) return
  const vol = soft ? 0.45 : 1

  if (kind === 'ui') {
    playTone({ freq: 520, endFreq: 660, duration: 0.045, type: 'sine', gain: 0.04 * vol })
    return
  }
  if (kind === 'start') {
    playTone({ freq: 392, duration: 0.09, type: 'triangle', gain: 0.075 * vol, delay: 0 })
    playTone({ freq: 523, duration: 0.09, type: 'triangle', gain: 0.08 * vol, delay: 0.08 })
    playTone({ freq: 659, duration: 0.12, type: 'triangle', gain: 0.085 * vol, delay: 0.16 })
    playTone({ freq: 784, duration: 0.2, type: 'triangle', gain: 0.09 * vol, delay: 0.24 })
    return
  }
  if (kind === 'roll') {
    const rattleFreqs = [820, 1080, 740, 1220, 900]
    rattleFreqs.forEach((f, i) => {
      playNoiseTick({ centerFreq: f, gain: 0.075 * vol, delay: i * 0.058 })
      playTone({ freq: 240 + (i % 3) * 85, endFreq: 165 + i * 28, duration: 0.042, type: 'triangle', gain: 0.04 * vol, delay: i * 0.058 })
    })
    return
  }
  if (kind === 'six') {
    playTone({ freq: 523, duration: 0.1, type: 'triangle', gain: 0.085 * vol, delay: 0 })
    playTone({ freq: 659, duration: 0.1, type: 'triangle', gain: 0.09 * vol, delay: 0.065 })
    playTone({ freq: 784, duration: 0.11, type: 'triangle', gain: 0.09 * vol, delay: 0.13 })
    playTone({ freq: 1046, duration: 0.18, type: 'sine', gain: 0.075 * vol, delay: 0.195 })
    return
  }
  if (kind === 'unlock') {
    playTone({ freq: 340, endFreq: 680, duration: 0.11, type: 'triangle', gain: 0.08 * vol, delay: 0 })
    playTone({ freq: 880, duration: 0.12, type: 'sine', gain: 0.06 * vol, delay: 0.08 })
    return
  }
  if (kind === 'hop') {
    playTone({ freq: 300, endFreq: 510, duration: 0.065, type: 'triangle', gain: 0.068 * vol })
    return
  }
  if (kind === 'safe') {
    playTone({ freq: 659, duration: 0.09, type: 'sine', gain: 0.065 * vol, delay: 0 })
    playTone({ freq: 988, duration: 0.14, type: 'sine', gain: 0.055 * vol, delay: 0.065 })
    return
  }
  if (kind === 'capture') {
    playNoiseTick({ centerFreq: 480, gain: 0.11 * vol, delay: 0 })
    playTone({ freq: 520, endFreq: 130, duration: 0.19, type: 'sawtooth', gain: 0.065 * vol, delay: 0 })
    playTone({ freq: 330, endFreq: 740, duration: 0.16, type: 'triangle', gain: 0.08 * vol, delay: 0.14 })
    playTone({ freq: 988, duration: 0.16, type: 'sine', gain: 0.065 * vol, delay: 0.25 })
    return
  }
  if (kind === 'triple_six') {
    playTone({ freq: 370, endFreq: 330, duration: 0.14, type: 'sawtooth', gain: 0.055 * vol, delay: 0 })
    playTone({ freq: 310, endFreq: 210, duration: 0.26, type: 'sawtooth', gain: 0.055 * vol, delay: 0.15 })
    return
  }
  if (kind === 'no_moves') {
    playTone({ freq: 320, endFreq: 250, duration: 0.12, type: 'sine', gain: 0.048 * vol, delay: 0 })
    return
  }
  if (kind === 'tick') {
    playNoiseTick({ centerFreq: 1850, gain: 0.055 * vol, delay: 0 })
    playTone({ freq: 920, duration: 0.035, type: 'sine', gain: 0.032 * vol, delay: 0 })
    return
  }
  if (kind === 'timeout') {
    playTone({ freq: 440, endFreq: 220, duration: 0.22, type: 'triangle', gain: 0.07 * vol, delay: 0 })
    return
  }
  if (kind === 'home') {
    playTone({ freq: 523, duration: 0.1, type: 'triangle', gain: 0.085 * vol, delay: 0 })
    playTone({ freq: 659, duration: 0.1, type: 'triangle', gain: 0.085 * vol, delay: 0.075 })
    playTone({ freq: 784, duration: 0.11, type: 'triangle', gain: 0.09 * vol, delay: 0.15 })
    playTone({ freq: 1046, duration: 0.26, type: 'triangle', gain: 0.095 * vol, delay: 0.225 })
    return
  }
  if (kind === 'win') {
    const notes = [523, 659, 784, 659, 784, 1046]
    notes.forEach((f, idx) => {
      playTone({
        freq: f,
        duration: idx === notes.length - 1 ? 0.42 : 0.12,
        type: 'triangle',
        gain: (idx === notes.length - 1 ? 0.105 : 0.085) * vol,
        delay: idx * 0.1,
      })
    })
    return
  }
  if (kind === 'reaction') {
    playTone({ freq: 560, endFreq: 860, duration: 0.085, type: 'sine', gain: 0.055 * vol })
    return
  }
  if (kind === 'boop') {
    playTone({ freq: 580, endFreq: 960, duration: 0.09, type: 'sine', gain: 0.06 * vol, delay: 0 })
    playTone({ freq: 760, duration: 0.07, type: 'triangle', gain: 0.045 * vol, delay: 0.06 })
  }
}

export function ludoHaptic(kind = 'light') {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return
    if (kind === 'heavy') navigator.vibrate([22, 18, 30])
    else if (kind === 'medium') navigator.vibrate(15)
    else navigator.vibrate(8)
  } catch {
    /* ignore */
  }
}
