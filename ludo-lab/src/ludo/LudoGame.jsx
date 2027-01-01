import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Bot,
  Crown,
  HelpCircle,
  Moon,
  Play,
  RotateCcw,
  Smartphone,
  Sun,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import JdlxBuddySvg from '../../../src/components/buddy/JdlxBuddySvg'
import LudoBoard from './LudoBoard'
import LudoDice from './LudoDice'
import {
  HOME_STEP,
  PLAYER_COLORS,
  boardModeForCount,
  getSeatsForCount,
  getTokenCenter,
} from './ludoBoard'
import { getLudoBuddyReaction } from './ludoBuddy'
import {
  DEFAULT_LUDO_RULES,
  QUICK_REACTIONS,
  chooseBotMove,
  getActivePlayer,
} from './ludoEngine'
import {
  ludoHaptic,
  playLudoSound,
  readLudoPrefs,
  unlockLudoAudio,
  writeLudoPrefs,
} from './ludoSounds'
import { readPractice, savePractice } from './ludoRecovery'
import { LUDO_PROTOCOL_EVENTS, createLocalLudoTransport } from './ludoTransport'
import './ludo.css'

const SEAT_SLOTS_4 = [
  { color: 'green', pos: 'top-left' },
  { color: 'yellow', pos: 'top-right' },
  { color: 'red', pos: 'bottom-left' },
  { color: 'blue', pos: 'bottom-right' },
]

const SEAT_SLOTS_6 = [
  { color: 'yellow', pos: 'top-1' },
  { color: 'blue', pos: 'top-2' },
  { color: 'purple', pos: 'top-3' },
  { color: 'green', pos: 'bot-1' },
  { color: 'red', pos: 'bot-2' },
  { color: 'orange', pos: 'bot-3' },
]

function buildDefaultLobbyPlayers(count) {
  return getSeatsForCount(count).map((color, idx) => ({
    id: `seat-${color}`,
    color,
    name: idx === 0 ? 'You' : `${PLAYER_COLORS[color].name} ${idx === 1 ? 'Friend' : 'Bot'}`,
    isBot: idx >= 2,
  }))
}

function sanitizeSeats(seats) {
  return seats.map((s) => ({
    ...s,
    name: String(s.name || '').trim().slice(0, 20) || PLAYER_COLORS[s.color].name,
  }))
}

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Mobile-first, self-contained Ludo UI with rich Web Audio sounds,
 * interactive JDLX Buddy reactions, and transport-agnostic state sync.
 */
export default function LudoGame({
  onBack = null,
  saveKey = 'jdlx:ludo:lab:v1',
  transportFactory = createLocalLudoTransport,
  initialScreen = 'lobby',
}) {
  const initialPrefs = useMemo(() => readLudoPrefs(), [])
  const [screen, setScreen] = useState(initialScreen)
  const [isLight, setIsLight] = useState(initialPrefs.isLight)
  const [soundOn, setSoundOn] = useState(initialPrefs.soundOn)
  const [embedPreview, setEmbedPreview] = useState(false)
  const [showRules, setShowRules] = useState(false)

  // Lobby setup
  const [playerCount, setPlayerCount] = useState(4)
  const [lobbySeats, setLobbySeats] = useState(() => buildDefaultLobbyPlayers(4))
  const [rules, setRules] = useState({ ...DEFAULT_LUDO_RULES })

  // Match runtime state
  const transportRef = useRef(null)
  const [gameState, setGameState] = useState(null)
  const [saved, setSaved] = useState(() => readPractice(saveKey))
  const [confirmReplace, setConfirmReplace] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [diceDisplay, setDiceDisplay] = useState(6)
  const [rolling, setRolling] = useState(false)
  const [animating, setAnimating] = useState(false)
  const [visualSteps, setVisualSteps] = useState(null)
  const [hoppingKey, setHoppingKey] = useState(null)
  const [slidingKey, setSlidingKey] = useState(null)
  const [shaking, setShaking] = useState(false)
  const [burstEvent, setBurstEvent] = useState(null)
  const [reactionsByPlayer, setReactionsByPlayer] = useState({})
  const [timerLeft, setTimerLeft] = useState(null)

  // Buddy live reaction state
  const [buddy, setBuddy] = useState(() => ({
    ...getLudoBuddyReaction('welcome'),
    tick: 0,
  }))

  const mountedRef = useRef(true)
  const soundOnRef = useRef(soundOn)
  soundOnRef.current = soundOn
  const runIdRef = useRef(0)
  const moveLockRef = useRef(false)
  const lastBuddyTextRef = useRef('')

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      runIdRef.current += 1
      transportRef.current?.destroy?.()
      transportRef.current = null
    }
  }, [])

  const reactBuddy = useCallback((key, vars = {}) => {
    const next = getLudoBuddyReaction(key, vars, lastBuddyTextRef.current)
    lastBuddyTextRef.current = next.text
    setBuddy({ ...next, tick: Date.now() + Math.random() })
  }, [])

  const triggerBurst = useCallback((x, y, color, kind = 'spark', count = 16) => {
    setBurstEvent({ id: `${Date.now()}-${Math.random()}`, x, y, color, kind, count })
  }, [])

  const showFloatingReaction = useCallback((reaction) => {
    if (!reaction?.playerId) return
    setReactionsByPlayer((prev) => ({ ...prev, [reaction.playerId]: reaction }))
    setTimeout(() => {
      if (!mountedRef.current) return
      setReactionsByPlayer((prev) => {
        if (prev[reaction.playerId]?.id !== reaction.id) return prev
        const next = { ...prev }
        delete next[reaction.playerId]
        return next
      })
    }, 1450)
  }, [])

  // Persist the committed turn before animations. Closing during a hop cannot replay it.
  const checkpoint = useCallback((state) => {
    setSaved(state.phase === 'finished' ? null : state)
    setSaveFailed(!savePractice(saveKey, state))
  }, [saveKey])

  const ensureTransport = useCallback((config, restored) => {
    transportRef.current?.destroy?.()
    const t = transportFactory(config, restored)
    t.subscribe((evt) => {
      if (!mountedRef.current) return
      if (evt.state) checkpoint(evt.state)
      if (evt.type === LUDO_PROTOCOL_EVENTS.REACTION) {
        showFloatingReaction(evt.reaction)
        playLudoSound('reaction', soundOnRef.current)
        reactBuddy('reaction')
      }
    })
    transportRef.current = t
    return t
  }, [transportFactory, checkpoint, showFloatingReaction, reactBuddy])

  const startMatch = useCallback((restored = null) => {
    unlockLudoAudio()
    runIdRef.current += 1
    moveLockRef.current = false
    setConfirmReplace(false)
    const cleanSeats = sanitizeSeats(restored?.players || lobbySeats)
    if (restored) {
      setPlayerCount(restored.players.length)
      setRules(restored.rules)
    }
    setLobbySeats(cleanSeats)
    const config = {
      roomId: `ludo-${Date.now()}`,
      playerCount,
      players: cleanSeats,
      rules,
    }
    const t = ensureTransport(config, restored)
    const initial = t.getState()
    checkpoint(initial)
    const starter = getActivePlayer(initial)
    setGameState(initial)
    setVisualSteps(null)
    setHoppingKey(null)
    setSlidingKey(null)
    setRolling(false)
    setAnimating(false)
    setShaking(false)
    setDiceDisplay(initial.dice ?? 6)
    setReactionsByPlayer({})
    setTimerLeft(initial.rules.turnTimerSec || null)
    setScreen('play')
    playLudoSound('start', soundOnRef.current)
    ludoHaptic('medium')
    reactBuddy(starter?.isBot ? 'turn_bot' : initial.phase === 'await_move' ? 'await_move' : 'turn_human', { name: starter?.name })
  }, [playerCount, lobbySeats, rules, ensureTransport, checkpoint, reactBuddy])

  const handlePlayerCountChange = useCallback((nextCount) => {
    unlockLudoAudio()
    playLudoSound('ui', soundOnRef.current)
    setPlayerCount(nextCount)
    setLobbySeats((prev) => {
      const nextColors = getSeatsForCount(nextCount)
      return nextColors.map((color, idx) => {
        const existing = prev.find((p) => p.color === color)
        if (existing) return existing
        return {
          id: `seat-${color}`,
          color,
          name: idx === 0 ? 'You' : `${PLAYER_COLORS[color].name} ${idx === 1 ? 'Friend' : 'Bot'}`,
          isBot: idx >= 2,
        }
      })
    })
  }, [])

  const animateAndCommitMove = useCallback(async (tokenIndex) => {
    const t = transportRef.current
    if (!t || moveLockRef.current) return
    const beforeState = t.getState()
    const mover = getActivePlayer(beforeState)
    if (!mover) return

    const res = t.sendAction(LUDO_PROTOCOL_EVENTS.MOVE_TOKEN, { tokenIndex })
    if (!res.ok || !res.move) return

    moveLockRef.current = true
    const runId = runIdRef.current
    const { move, state: afterState } = res
    const tokenKey = `${mover.id}-${tokenIndex}`
    const isBotMove = Boolean(mover.isBot)
    setAnimating(true)

    const snapshot = {}
    for (const p of beforeState.players) {
      p.tokens.forEach((s, i) => { snapshot[`${p.id}-${i}`] = s })
    }
    setVisualSteps({ ...snapshot })

    if (move.fromStep === -1 && move.toStep === 0) {
      playLudoSound('unlock', soundOnRef.current, { soft: isBotMove })
      reactBuddy('unlock', { name: mover.name })
    }

    const stepDelay = move.path.length > 6 ? 110 : 145
    for (const nextStep of move.path) {
      if (!mountedRef.current || runId !== runIdRef.current) {
        moveLockRef.current = false
        return
      }
      snapshot[tokenKey] = nextStep
      setHoppingKey(tokenKey)
      setVisualSteps({ ...snapshot })
      playLudoSound('hop', soundOnRef.current, { soft: isBotMove })
      if (!isBotMove) ludoHaptic('light')
      await waitMs(stepDelay)
      if (!mountedRef.current || runId !== runIdRef.current) {
        moveLockRef.current = false
        return
      }
      setHoppingKey(null)
    }

    const activeMode = afterState.boardMode || boardModeForCount(afterState.players.length)
    if (move.captures.length > 0) {
      const targetCenter = getTokenCenter(mover.color, tokenIndex, move.toStep, activeMode)
      const victimPlayer = afterState.players[move.captures[0].playerIndex]
      const humanWasCut = Boolean(victimPlayer && !victimPlayer.isBot && mover.isBot)
      playLudoSound('capture', soundOnRef.current)
      ludoHaptic('heavy')
      setShaking(true)
      reactBuddy(humanWasCut ? 'captured_human' : 'capture', { victim: victimPlayer?.name })
      triggerBurst(targetCenter.x, targetCenter.y, PLAYER_COLORS[mover.color].primary, 'capture', 22)
      await waitMs(220)
      if (!mountedRef.current || runId !== runIdRef.current) {
        moveLockRef.current = false
        return
      }
      setShaking(false)
      for (const victim of move.captures) {
        const vKey = `${victim.playerId}-${victim.tokenIndex}`
        snapshot[vKey] = -1
        setSlidingKey(vKey)
      }
      setVisualSteps({ ...snapshot })
      await waitMs(440)
      if (!mountedRef.current || runId !== runIdRef.current) {
        moveLockRef.current = false
        return
      }
      setSlidingKey(null)
    } else if (move.reachedHome) {
      const homeCenter = getTokenCenter(mover.color, tokenIndex, HOME_STEP, activeMode)
      playLudoSound('home', soundOnRef.current)
      ludoHaptic('medium')
      reactBuddy('home', { name: mover.name })
      triggerBurst(homeCenter.x, homeCenter.y, PLAYER_COLORS[mover.color].primary, 'confetti', 26)
      await waitMs(260)
    } else if (move.landedOnSafe) {
      const safeCenter = getTokenCenter(mover.color, tokenIndex, move.toStep, activeMode)
      playLudoSound('safe', soundOnRef.current, { soft: isBotMove })
      reactBuddy('safe')
      triggerBurst(safeCenter.x, safeCenter.y, '#facc15', 'spark', 12)
    }

    if (move.matchFinished) {
      playLudoSound('win', soundOnRef.current)
      ludoHaptic('heavy')
      reactBuddy('win', { name: mover.name })
      triggerBurst(7.5, 7.5, '#facc15', 'confetti', 48)
    } else if (!move.captures.length && !move.reachedHome && !move.landedOnSafe && move.fromStep !== -1) {
      const nextP = getActivePlayer(afterState)
      reactBuddy(nextP?.isBot ? 'turn_bot' : 'turn_human', { name: nextP?.name })
    }

    setVisualSteps(null)
    setGameState(afterState)
    setAnimating(false)
    moveLockRef.current = false
  }, [triggerBurst, reactBuddy])

  const handleRoll = useCallback(async () => {
    const t = transportRef.current
    if (!t || rolling || animating || moveLockRef.current) return
    const current = t.getState()
    if (!current || current.phase !== 'playing') return
    const roller = getActivePlayer(current)
    const isBotRoll = Boolean(roller?.isBot)

    if (!isBotRoll) unlockLudoAudio()
    const runId = runIdRef.current
    setRolling(true)
    reactBuddy('rolling')
    playLudoSound('roll', soundOnRef.current, { soft: isBotRoll })
    if (!isBotRoll) ludoHaptic('light')

    for (let i = 0; i < 6; i += 1) {
      if (!mountedRef.current || runId !== runIdRef.current) return
      setDiceDisplay((i % 6) + 1)
      await waitMs(54)
    }
    if (!mountedRef.current || runId !== runIdRef.current) return

    const res = t.sendAction(LUDO_PROTOCOL_EVENTS.ROLL_DICE)
    setRolling(false)
    if (!res.ok) return

    setDiceDisplay(res.dice)
    setGameState(res.state)

    if (res.outcome === 'triple_six') {
      playLudoSound('triple_six', soundOnRef.current)
      ludoHaptic('heavy')
      reactBuddy('triple_six')
      return
    }
    if (res.outcome === 'no_moves') {
      playLudoSound('no_moves', soundOnRef.current, { soft: isBotRoll })
      reactBuddy('no_moves')
      return
    }

    if (res.dice === 6) {
      playLudoSound('six', soundOnRef.current, { soft: isBotRoll })
      if (!isBotRoll) ludoHaptic('medium')
      reactBuddy('six')
    } else if (!isBotRoll) {
      reactBuddy('await_move')
    }

    const active = getActivePlayer(res.state)
    if (res.outcome === 'await_move' && active && !active.isBot && res.state.movableTokenIndices.length === 1) {
      const onlyIdx = res.state.movableTokenIndices[0]
      await waitMs(380)
      if (!mountedRef.current || runId !== runIdRef.current) return
      const latest = t.getState()
      if (latest.phase === 'await_move' && latest.turnSeq === res.state.turnSeq && !moveLockRef.current) {
        await animateAndCommitMove(onlyIdx)
      }
    }
  }, [rolling, animating, animateAndCommitMove, reactBuddy])

  const handlePickToken = useCallback(async (tokenIndex) => {
    if (rolling || animating || moveLockRef.current) return
    const current = transportRef.current?.getState()
    if (!current || current.phase !== 'await_move') return
    const active = getActivePlayer(current)
    if (!active || active.isBot) return
    unlockLudoAudio()
    await animateAndCommitMove(tokenIndex)
  }, [rolling, animating, animateAndCommitMove])

  const handleSendReaction = useCallback((emoji) => {
    const t = transportRef.current
    const active = getActivePlayer(gameState)
    if (!t || !active) return
    unlockLudoAudio()
    t.sendReaction({ playerId: active.id, color: active.color, emoji })
    ludoHaptic('light')
  }, [gameState])

  const handleToggleSound = useCallback(() => {
    setSoundOn((prev) => {
      const next = !prev
      writeLudoPrefs({ soundOn: next })
      if (next) {
        unlockLudoAudio()
        playLudoSound('boop', true)
      }
      return next
    })
  }, [])

  const handleToggleTheme = useCallback(() => {
    setIsLight((prev) => {
      const next = !prev
      writeLudoPrefs({ isLight: next })
      playLudoSound('ui', soundOnRef.current)
      return next
    })
  }, [])

  const handleBuddyBoop = useCallback(() => {
    unlockLudoAudio()
    playLudoSound('boop', soundOnRef.current)
    ludoHaptic('light')
    reactBuddy('boop')
  }, [reactBuddy])

  // Automated Smart Bot turn driver
  useEffect(() => {
    if (screen !== 'play' || !gameState || gameState.phase === 'finished' || rolling || animating) return
    const active = getActivePlayer(gameState)
    if (!active?.isBot) return
    const runId = runIdRef.current

    if (gameState.phase === 'playing') {
      const id = setTimeout(() => {
        if (mountedRef.current && runId === runIdRef.current) handleRoll()
      }, 620)
      return () => clearTimeout(id)
    }

    if (gameState.phase === 'await_move') {
      const choice = chooseBotMove(gameState)
      if (choice == null) return undefined
      const id = setTimeout(() => {
        if (mountedRef.current && runId === runIdRef.current) animateAndCommitMove(choice)
      }, 500)
      return () => clearTimeout(id)
    }
    return undefined
  }, [screen, gameState, rolling, animating, handleRoll, animateAndCommitMove])

  // Optional turn countdown — pauses during roll/hop animation, warns at <= 5s, skips cleanly on 0
  const turnTimerSec = gameState?.rules?.turnTimerSec || 0
  useEffect(() => {
    if (screen !== 'play' || !gameState || gameState.phase === 'finished' || !turnTimerSec) {
      setTimerLeft(null)
      return undefined
    }
    const active = getActivePlayer(gameState)
    if (active?.isBot) {
      setTimerLeft(null)
      return undefined
    }
    setTimerLeft(turnTimerSec)
    return undefined
  }, [screen, gameState?.turnSeq, gameState?.phase, turnTimerSec]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (screen !== 'play' || !gameState || gameState.phase === 'finished' || !turnTimerSec) return undefined
    const active = getActivePlayer(gameState)
    if (active?.isBot || rolling || animating || timerLeft == null) return undefined

    if (timerLeft <= 0) {
      const t = transportRef.current
      if (t) {
        const next = t.sendAction(LUDO_PROTOCOL_EVENTS.SKIP_TURN, { reason: 'timeout' })
        if (next.ok) {
          playLudoSound('timeout', soundOnRef.current)
          reactBuddy('timeout')
          setGameState(next.state)
        }
      }
      return undefined
    }

    const id = setTimeout(() => {
      if (!mountedRef.current) return
      const nextVal = timerLeft - 1
      if (nextVal > 0 && nextVal <= 5) {
        playLudoSound('tick', soundOnRef.current)
        if (nextVal === 5) reactBuddy('timer_low', { sec: nextVal })
      }
      setTimerLeft(nextVal)
    }, 1000)
    return () => clearTimeout(id)
  }, [screen, gameState, turnTimerSec, rolling, animating, timerLeft, reactBuddy])

  const boardMode = gameState?.boardMode || boardModeForCount(gameState?.players?.length || playerCount)
  const useHexLayout = boardMode === 'hex6' || (gameState?.players?.length || 0) >= 5
  const seatSlots = useHexLayout ? SEAT_SLOTS_6 : SEAT_SLOTS_4
  const bandCols = useHexLayout ? 3 : 2
  const activePlayer = gameState ? getActivePlayer(gameState) : null
  const activeCfg = activePlayer ? PLAYER_COLORS[activePlayer.color] : PLAYER_COLORS.red
  const canHumanRoll = Boolean(
    gameState &&
    gameState.phase === 'playing' &&
    activePlayer &&
    !activePlayer.isBot &&
    !rolling &&
    !animating
  )

  const playerByColor = useMemo(() => {
    const map = {}
    for (const p of gameState?.players || []) map[p.color] = p
    return map
  }, [gameState?.players])

  const rankedPlayers = useMemo(() => {
    if (!gameState || gameState.phase !== 'finished') return []
    return [...gameState.players].sort((a, b) => {
      if (a.finishedRank != null && b.finishedRank != null) return a.finishedRank - b.finishedRank
      if (a.finishedRank != null) return -1
      if (b.finishedRank != null) return 1
      const sumA = a.tokens.reduce((acc, s) => acc + Math.max(0, s), 0)
      const sumB = b.tokens.reduce((acc, s) => acc + Math.max(0, s), 0)
      return sumB - sumA
    })
  }, [gameState])

  const renderSeatCard = (slot) => {
    const p = playerByColor[slot.color]
    if (!p) {
      return <div key={slot.color} className="ludo-player-card" data-empty="true" aria-hidden="true" />
    }
    const cfg = PLAYER_COLORS[p.color]
    const isActive = activePlayer?.id === p.id && gameState.phase !== 'finished'
    const homeCount = p.tokens.filter((s) => s === HOME_STEP).length
    const reaction = reactionsByPlayer[p.id]
    const showTimer = isActive && turnTimerSec > 0 && timerLeft != null && !p.isBot
    const timerRatio = showTimer ? Math.max(0, Math.min(1, timerLeft / turnTimerSec)) : 0

    return (
      <div
        key={slot.color}
        className="ludo-player-card"
        data-active={isActive ? 'true' : undefined}
        data-finished={p.finishedRank != null ? 'true' : undefined}
        style={{ '--p-color': cfg.primary, '--p-glow': cfg.glow }}
      >
        {reaction && (
          <span key={reaction.id} className="ludo-reaction-float" aria-hidden="true">
            {reaction.emoji}
          </span>
        )}
        <div className="ludo-player-avatar" style={{ background: cfg.primary }}>
          {p.finishedRank === 1 ? '👑' : p.isBot ? <Bot size={14} /> : p.name[0]?.toUpperCase() || 'P'}
        </div>
        <div className="ludo-player-meta">
          <div className="ludo-player-name-row">
            <span className="ludo-player-name">{p.name}</span>
            {p.isBot && <span className="ludo-player-tag">Bot</span>}
            {p.finishedRank != null && <span className="ludo-player-tag">#{p.finishedRank}</span>}
          </div>
          <div className="ludo-player-stats">
            <span className="ludo-home-dots" aria-label={`${homeCount} of 4 tokens home`}>
              {[0, 1, 2, 3].map((i) => (
                <span
                  key={i}
                  className="ludo-home-dot"
                  style={i < homeCount ? { background: cfg.primary } : undefined}
                />
              ))}
            </span>
            <span>⚔️ {p.captures}</span>
            {showTimer && <span style={timerLeft <= 5 ? { color: '#f87171' } : undefined}>⏱ {timerLeft}s</span>}
          </div>
        </div>
        {showTimer && (
          <div className="ludo-timer-track" aria-hidden="true">
            <div
              className="ludo-timer-fill"
              data-low={timerLeft <= 5 ? 'true' : undefined}
              style={{ transform: `scaleX(${timerRatio})` }}
            />
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="ludo-page" data-theme={isLight ? 'light' : 'dark'} data-screen={screen}>
      <div className="ludo-shell" data-embed={embedPreview ? 'chat' : 'full'}>
        {/* Compact Top Bar */}
        <header className="ludo-topbar">
          <div className="ludo-brand">
            {onBack && (
              <button
                type="button"
                className="ludo-icon-btn"
                onClick={onBack}
                aria-label="Back"
                title="Back"
              >
                <ArrowLeft size={16} />
              </button>
            )}
            <div className="ludo-brand-badge" aria-hidden="true">🎲</div>
            <div style={{ minWidth: 0 }}>
              <h1 className="ludo-title">Ludo</h1>
              <p className="ludo-subtitle">Play with friends or smart bots</p>
            </div>
          </div>

          <div className="ludo-top-actions">
            <button
              type="button"
              className="ludo-icon-btn ludo-embed-toggle"
              aria-pressed={embedPreview}
              onClick={() => setEmbedPreview((v) => !v)}
              title="Phone size preview"
            >
              <Smartphone size={14} />
              <span>{embedPreview ? 'Phone' : 'Wide'}</span>
            </button>
            <button
              type="button"
              className="ludo-icon-btn"
              aria-label="Rules"
              onClick={() => {
                unlockLudoAudio()
                playLudoSound('ui', soundOnRef.current)
                setShowRules(true)
              }}
            >
              <HelpCircle size={15} />
            </button>
            <button
              type="button"
              className="ludo-icon-btn"
              aria-pressed={!soundOn}
              aria-label={soundOn ? 'Mute sound' : 'Unmute sound'}
              onClick={handleToggleSound}
            >
              {soundOn ? <Volume2 size={15} /> : <VolumeX size={15} />}
            </button>
            <button
              type="button"
              className="ludo-icon-btn"
              aria-label={isLight ? 'Dark mode' : 'Light mode'}
              onClick={handleToggleTheme}
            >
              {isLight ? <Moon size={15} /> : <Sun size={15} />}
            </button>
            {screen === 'play' && (
              <button
                type="button"
                className="ludo-icon-btn"
                aria-label="Back to lobby"
                title="Match setup"
                onClick={() => {
                  runIdRef.current += 1
                  moveLockRef.current = false
                  setRolling(false)
                  setAnimating(false)
                  setShaking(false)
                  setVisualSteps(null)
                  setScreen('lobby')
                  reactBuddy('welcome')
                }}
              >
                <RotateCcw size={15} />
              </button>
            )}
          </div>
        </header>

        {saveFailed && <p role="alert" style={{ fontSize: 12, textAlign: 'center' }}>Storage unavailable. Progress may be lost if you close the app.</p>}

        {/* Lobby Screen */}
        {screen === 'lobby' && (
          <main className="ludo-lobby">
            {saved && (
              <button type="button" className="ludo-primary-btn" onClick={() => startMatch(saved)}>
                <Play size={16} fill="currentColor" />
                Resume Practice · Turn {saved.turnSeq}
              </button>
            )}
            <div className="ludo-buddy-bar" style={{ maxWidth: '100%' }}>
              <button
                type="button"
                className="ludo-buddy-avatar"
                data-anim={buddy.anim}
                key={`lb-${buddy.tick}`}
                aria-label="Tap Buddy"
                onClick={handleBuddyBoop}
              >
                <JdlxBuddySvg state={buddy.state} expression={buddy.expression} size={42} />
              </button>
              <div key={`lbs-${buddy.tick}`} className="ludo-buddy-bubble" role="status" aria-live="polite">
                <span className="ludo-buddy-hint-tag">Buddy</span>
                {buddy.text}
              </div>
            </div>

            <div className="ludo-hero">
              <h2>Let&apos;s Play!</h2>
              <p>Pick your players, set your rules, and play right here with friends or bots.</p>
            </div>

            <div>
              <span className="ludo-section-label">How many players?</span>
              <div className="ludo-segmented" data-count="5" role="group" aria-label="Number of players">
                {[2, 3, 4, 5, 6].map((count) => (
                  <button
                    key={count}
                    type="button"
                    className="ludo-seg-btn"
                    aria-pressed={playerCount === count}
                    onClick={() => handlePlayerCountChange(count)}
                  >
                    {count}P
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="ludo-section-label">Names &amp; Mode</span>
              <div className="ludo-seat-list">
                {lobbySeats.map((seat) => {
                  const cfg = PLAYER_COLORS[seat.color]
                  return (
                    <div key={seat.color} className="ludo-seat-row">
                      <span className="ludo-seat-dot" style={{ background: cfg.primary }} />
                      <input
                        type="text"
                        maxLength={20}
                        value={seat.name}
                        placeholder={cfg.name}
                        aria-label={`${cfg.name} player name`}
                        onChange={(e) => {
                          const value = e.target.value
                          setLobbySeats((prev) =>
                            prev.map((p) => (p.color === seat.color ? { ...p, name: value } : p))
                          )
                        }}
                        className="ludo-seat-input"
                      />
                      <button
                        type="button"
                        className="ludo-role-toggle"
                        onClick={() => {
                          unlockLudoAudio()
                          playLudoSound('ui', soundOnRef.current)
                          setLobbySeats((prev) =>
                            prev.map((p) => (p.color === seat.color ? { ...p, isBot: !p.isBot } : p))
                          )
                        }}
                      >
                        {seat.isBot ? <><Bot size={12} /> Bot</> : <><User size={12} /> Human</>}
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>

            <div>
              <span className="ludo-section-label">Game Rules</span>
              <div className="ludo-rules-grid">
                <button
                  type="button"
                  className="ludo-rule-pill"
                  aria-pressed={rules.quickStart}
                  onClick={() => {
                    playLudoSound('ui', soundOnRef.current)
                    setRules((r) => ({ ...r, quickStart: !r.quickStart }))
                  }}
                >
                  {rules.quickStart ? '✓ Quick Start (1 out)' : 'Classic (6 to open)'}
                </button>
                <button
                  type="button"
                  className="ludo-rule-pill"
                  aria-pressed={rules.tripleSixForfeit}
                  onClick={() => {
                    playLudoSound('ui', soundOnRef.current)
                    setRules((r) => ({ ...r, tripleSixForfeit: !r.tripleSixForfeit }))
                  }}
                >
                  {rules.tripleSixForfeit ? '✓ Three 6s skip turn' : 'Triple-6 off'}
                </button>
                <button
                  type="button"
                  className="ludo-rule-pill"
                  aria-pressed={rules.turnTimerSec > 0}
                  onClick={() => {
                    playLudoSound('ui', soundOnRef.current)
                    setRules((r) => ({
                      ...r,
                      turnTimerSec: r.turnTimerSec === 0 ? 15 : r.turnTimerSec === 15 ? 25 : 0,
                    }))
                  }}
                >
                  {rules.turnTimerSec > 0 ? `⏱ Timer: ${rules.turnTimerSec}s` : 'Timer: Off'}
                </button>
                <button
                  type="button"
                  className="ludo-rule-pill"
                  aria-pressed={rules.playForRanks}
                  onClick={() => {
                    playLudoSound('ui', soundOnRef.current)
                    setRules((r) => ({ ...r, playForRanks: !r.playForRanks }))
                  }}
                >
                  {rules.playForRanks ? '✓ Play for all ranks' : 'Ends at 1st winner'}
                </button>
              </div>
            </div>

            <div className="ludo-lobby-cta">
              {confirmReplace ? (
                <>
                  <button type="button" className="ludo-secondary-btn" onClick={() => setConfirmReplace(false)}>Cancel</button>
                  <button type="button" className="ludo-primary-btn" onClick={() => startMatch()}>Replace saved game</button>
                </>
              ) : (
                <button type="button" className="ludo-primary-btn" onClick={() => saved ? setConfirmReplace(true) : startMatch()}>
                  <Play size={16} fill="currentColor" />
                  <span>{saved ? 'Start New Game' : 'Start Game'}</span>
                </button>
              )}
            </div>
          </main>
        )}

        {/* Active Single-Viewport Game Screen */}
        {screen === 'play' && gameState && (
          <main className="ludo-play-stage">
            <div className="ludo-players-band" data-cols={bandCols}>
              {seatSlots.slice(0, bandCols).map(renderSeatCard)}
            </div>

            <div className="ludo-board-slot">
              <LudoBoard
                players={gameState.players}
                boardMode={boardMode}
                activeColor={activePlayer?.color}
                movableTokenIndices={gameState.movableTokenIndices}
                canPickToken={gameState.phase === 'await_move' && !activePlayer?.isBot && !animating && !rolling}
                visualSteps={visualSteps}
                hoppingKey={hoppingKey}
                slidingKey={slidingKey}
                shaking={shaking}
                burstEvent={burstEvent}
                isLight={isLight}
                onPickToken={handlePickToken}
              />
            </div>

            <div className="ludo-players-band" data-cols={bandCols}>
              {seatSlots.slice(bandCols, bandCols * 2).map(renderSeatCard)}
            </div>

            {/* Bottom Thumb Dock: Buddy + Turn Copy + Tactile Dice + Reactions */}
            <div className="ludo-dock">
              <div className="ludo-control-bar">
                <button
                  type="button"
                  className="ludo-buddy-avatar"
                  data-anim={buddy.anim}
                  key={`pb-${buddy.tick}`}
                  aria-label="Tap Buddy for luck"
                  title="Tap Buddy!"
                  onClick={handleBuddyBoop}
                >
                  <JdlxBuddySvg state={buddy.state} expression={buddy.expression} size={42} />
                </button>

                <div className="ludo-status-copy" role="status" aria-live="polite">
                  <div className="ludo-turn-label">
                    <span className="ludo-turn-dot" style={{ background: activeCfg.primary }} />
                    <span>{activePlayer?.name}&apos;s turn</span>
                    {gameState.rules.tripleSixForfeit && (
                      <span className="ludo-six-dots" title="Consecutive sixes">
                        {[0, 1, 2].map((i) => (
                          <span
                            key={i}
                            className="ludo-six-dot"
                            data-lit={i < gameState.consecutiveSixes ? 'true' : undefined}
                          />
                        ))}
                      </span>
                    )}
                  </div>
                  <p key={`msg-${buddy.tick}`} className="ludo-status-text">{buddy.text}</p>
                </div>

                <LudoDice
                  value={diceDisplay}
                  rolling={rolling}
                  ready={canHumanRoll}
                  disabled={!canHumanRoll}
                  accentColor={activeCfg.primary}
                  accentGlow={activeCfg.glow}
                  onRoll={handleRoll}
                  hintText={gameState.consecutiveSixes > 0 ? 'Bonus!' : 'Roll!'}
                />
              </div>

              <div className="ludo-reactions-bar">
                <span className="ludo-reaction-label">React</span>
                <div className="ludo-reaction-btns">
                  {QUICK_REACTIONS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      className="ludo-reaction-btn"
                      aria-label={`Send reaction ${emoji}`}
                      onClick={() => handleSendReaction(emoji)}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </main>
        )}

        {/* Victory Podium */}
        {screen === 'play' && gameState?.phase === 'finished' && (
          <div className="ludo-overlay" role="dialog" aria-modal="true" aria-labelledby="ludo-win-title">
            <div className="ludo-modal">
              <div style={{ textAlign: 'center' }}>
                <div style={{ width: 64, height: 64, margin: '0 auto 4px' }}>
                  <JdlxBuddySvg state="celebrate" expression="excited" size={64} />
                </div>
                <Crown size={24} color="#facc15" style={{ margin: '0 auto 4px' }} />
                <h2 id="ludo-win-title" style={{ margin: 0, fontSize: 21, fontWeight: 900 }}>
                  {rankedPlayers[0]?.name} Wins!
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: 12, opacity: 0.7 }}>
                  What a great match! Ready for a rematch?
                </p>
              </div>

              <div className="ludo-podium-list">
                {rankedPlayers.map((p, idx) => {
                  const cfg = PLAYER_COLORS[p.color]
                  const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣', '6️⃣']
                  return (
                    <div key={p.id} className="ludo-podium-row">
                      <span style={{ fontSize: 20 }}>{medals[idx] || idx + 1}</span>
                      <span className="ludo-seat-dot" style={{ width: 15, height: 15, background: cfg.primary }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <strong style={{ fontSize: 13 }}>{p.name}</strong>
                        <div style={{ fontSize: 10.5, opacity: 0.68 }}>
                          🏠 {p.tokens.filter((s) => s === HOME_STEP).length}/4 · ⚔️ {p.captures} cut · 🎲 {p.sixes} six
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>

              <button type="button" className="ludo-primary-btn" onClick={() => startMatch()}>
                <RotateCcw size={15} />
                <span>Play Again</span>
              </button>
              <button
                type="button"
                className="ludo-secondary-btn"
                onClick={() => {
                  setScreen('lobby')
                  reactBuddy('welcome')
                }}
              >
                Change Players or Rules
              </button>
            </div>
          </div>
        )}

        {/* Friendly Rules Sheet */}
        {showRules && (
          <div className="ludo-overlay" onClick={(e) => { if (e.target === e.currentTarget) setShowRules(false) }}>
            <div className="ludo-modal" role="dialog" aria-modal="true" aria-labelledby="ludo-rules-title">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h2 id="ludo-rules-title" style={{ margin: 0, fontSize: 17, fontWeight: 900 }}>How to Play</h2>
                <button type="button" className="ludo-icon-btn" onClick={() => setShowRules(false)} aria-label="Close rules">
                  <X size={15} />
                </button>
              </div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.65, opacity: 0.88 }}>
                <li>Roll a <strong>6</strong> to bring a token out onto the board — or turn on <strong>Quick Start</strong> in the lobby.</li>
                <li>Rolling a <strong>6</strong>, <strong>capturing</strong> an opponent, or reaching <strong>Home</strong> gives you a bonus roll.</li>
                <li>Colored start squares and <strong>⭐ star</strong> squares are safe — tokens cannot be captured there.</li>
                <li>You need the <strong>exact number</strong> to move inside the center Home triangle.</li>
                <li>With <strong>Three 6s skip turn</strong> on, rolling three 6s in a row ends your turn.</li>
              </ul>
              <button type="button" className="ludo-primary-btn" onClick={() => setShowRules(false)}>
                Got it!
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
