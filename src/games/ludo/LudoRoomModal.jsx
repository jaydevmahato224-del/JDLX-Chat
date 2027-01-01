import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bot,
  Crown,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import JdlxBuddySvg from '../../components/buddy/JdlxBuddySvg'
import { useBuddyPrefs } from '../../buddy/useBuddyPrefs'
import { useDialogA11y } from '../../hooks/useDialogA11y'
import { sameId } from '../../utils/ids'
import { describeSendFailure } from '../../utils/authSessionHelpers'
import LudoBoard from './LudoBoard'
import LudoDice from './LudoDice'
import LudoGame from './LudoGame'
import { practiceKey, readPractice } from './ludoRecovery'
import { rememberGame } from './ludoResume'
import { HOME_STEP, PLAYER_COLORS, boardModeForCount, getTokenCenter } from './ludoBoard'
import { getLudoBuddyReaction } from './ludoBuddy'
import { DEFAULT_LUDO_RULES, QUICK_REACTIONS } from './ludoEngine'
import {
  ludoHaptic,
  playLudoSound,
  readLudoPrefs,
  unlockLudoAudio,
  writeLudoPrefs,
} from './ludoSounds'
import {
  createRoomLudo,
  endRoomLudo,
  fetchRoomLudo,
  joinRoomLudo,
  moveRoomLudoToken,
  rollRoomLudoDice,
  sendRoomLudoReaction,
  skipRoomLudoTurn,
  startRoomLudo,
  stepRoomLudoBot,
  updateRoomLudoBot,
} from './ludoApi'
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

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Full-screen/sheet real-time multiplayer Ludo room overlay for JDLX Chat.
 * Uses server-authoritative REST routes + Supabase room broadcasts so every
 * roll, hop, capture, win, and reaction syncs across participants' devices.
 */
const LudoRoomModal = memo(function LudoRoomModal({
  open = false,
  onlineAvailable = true,
  roomId,
  roomType = 'direct',
  peerName = 'Friend',
  myUserId,
  isLight = false,
  onClose,
}) {
  const { prefs: buddyPrefs } = useBuddyPrefs(myUserId)
  const showBuddy = Boolean(buddyPrefs?.enabled)

  const initialPrefs = useMemo(() => readLudoPrefs(), [])
  const [soundOn, setSoundOn] = useState(initialPrefs.soundOn)
  const [practiceMode, setPracticeMode] = useState(false)
  const [missingApi, setMissingApi] = useState(false)
  const offlineOnly = !onlineAvailable || missingApi
  const [confirmEnd, setConfirmEnd] = useState(false)
  const saveKey = practiceKey(myUserId, roomId)
  const savedPractice = useMemo(() => !practiceMode && readPractice(saveKey), [practiceMode, saveKey])

  const [match, setMatch] = useState(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [draftRules, setDraftRules] = useState({ ...DEFAULT_LUDO_RULES })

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
  const [buddy, setBuddy] = useState(() => ({ ...getLudoBuddyReaction('welcome'), tick: 0 }))

  const mountedRef = useRef(true)
  const soundOnRef = useRef(soundOn)
  soundOnRef.current = soundOn
  const lastMoveSeqRef = useRef(0)
  const lastMatchIdRef = useRef(null)
  const lastVersionRef = useRef(0)
  const lastTurnSeqRef = useRef(0)
  const pendingLoad = useRef(null)
  const clockSkew = useRef(0)
  const [botRetry, setBotRetry] = useState(0)
  const skipSentForVerRef = useRef(0)
  const prevStateRef = useRef(null)
  const runIdRef = useRef(0)
  const lastBuddyLineRef = useRef('')

  const safeClose = useCallback(() => {
    if (confirmEnd) setConfirmEnd(false)
    else onClose?.()
  }, [onClose, confirmEnd])

  const dialogRef = useDialogA11y(open && !practiceMode, safeClose, 'h1')
  const practiceRef = useDialogA11y(open && practiceMode, () => setPracticeMode(false))
  const endDialogRef = useDialogA11y(open && confirmEnd && Boolean(match), () => setConfirmEnd(false))

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      runIdRef.current += 1
    }
  }, [])

  const reactBuddy = useCallback((key, vars = {}) => {
    const next = getLudoBuddyReaction(key, vars, lastBuddyLineRef.current)
    lastBuddyLineRef.current = next.text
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

  const animateMove = useCallback(async (prevPlayers, nextMatch, move) => {
    if (!move || !Array.isArray(move.path) || !move.path.length) return
    const runId = runIdRef.current
    const tokenKey = `${move.playerId}-${move.tokenIndex}`
    const mover = nextMatch.state.players.find((p) => p.id === move.playerId)
    const isBotMove = Boolean(mover?.isBot)

    setAnimating(true)
    const snapshot = {}
    for (const p of prevPlayers || nextMatch.state.players) {
      p.tokens.forEach((s, i) => { snapshot[`${p.id}-${i}`] = s })
    }
    snapshot[tokenKey] = move.fromStep
    setVisualSteps({ ...snapshot })

    if (move.fromStep === -1 && move.toStep === 0) {
      playLudoSound('unlock', soundOnRef.current, { soft: isBotMove })
      reactBuddy('unlock', { name: mover?.name })
    }

    const delay = move.path.length > 6 ? 105 : 140
    for (const nextStep of move.path) {
      if (!mountedRef.current || runId !== runIdRef.current) return
      snapshot[tokenKey] = nextStep
      setHoppingKey(tokenKey)
      setVisualSteps({ ...snapshot })
      playLudoSound('hop', soundOnRef.current, { soft: isBotMove })
      if (!isBotMove) ludoHaptic('light')
      await waitMs(delay)
      if (!mountedRef.current || runId !== runIdRef.current) return
      setHoppingKey(null)
    }

    const activeMode = nextMatch.state.boardMode || boardModeForCount(nextMatch.state.players.length)
    if (Array.isArray(move.captures) && move.captures.length > 0) {
      const targetCenter = getTokenCenter(move.color, move.tokenIndex, move.toStep, activeMode)
      const victimPlayer = nextMatch.state.players[move.captures[0].playerIndex]
      const cutMe = victimPlayer && !victimPlayer.isBot && sameId(victimPlayer.userId, myUserId)
      playLudoSound('capture', soundOnRef.current)
      ludoHaptic('heavy')
      setShaking(true)
      reactBuddy(cutMe ? 'captured_human' : 'capture', { victim: victimPlayer?.name })
      triggerBurst(targetCenter.x, targetCenter.y, PLAYER_COLORS[move.color]?.primary || '#facc15', 'capture', 22)
      await waitMs(220)
      if (!mountedRef.current || runId !== runIdRef.current) return
      setShaking(false)
      for (const victim of move.captures) {
        snapshot[`${victim.playerId}-${victim.tokenIndex}`] = -1
        setSlidingKey(`${victim.playerId}-${victim.tokenIndex}`)
      }
      setVisualSteps({ ...snapshot })
      await waitMs(420)
      if (!mountedRef.current || runId !== runIdRef.current) return
      setSlidingKey(null)
    } else if (move.reachedHome) {
      const homeCenter = getTokenCenter(move.color, move.tokenIndex, HOME_STEP, activeMode)
      playLudoSound('home', soundOnRef.current)
      ludoHaptic('medium')
      reactBuddy('home', { name: mover?.name })
      triggerBurst(homeCenter.x, homeCenter.y, PLAYER_COLORS[move.color]?.primary || '#facc15', 'confetti', 26)
      await waitMs(240)
    } else if (move.landedOnSafe) {
      const safeCenter = getTokenCenter(move.color, move.tokenIndex, move.toStep, activeMode)
      playLudoSound('safe', soundOnRef.current, { soft: isBotMove })
      reactBuddy('safe')
      triggerBurst(safeCenter.x, safeCenter.y, '#facc15', 'spark', 12)
    }

    if (!mountedRef.current || runId !== runIdRef.current) return
    if (move.matchFinished) {
      playLudoSound('win', soundOnRef.current)
      ludoHaptic('heavy')
      reactBuddy('win', { name: mover?.name })
      triggerBurst(7.5, 7.5, '#facc15', 'confetti', 48)
    }

    setVisualSteps(null)
    setAnimating(false)
  }, [myUserId, triggerBurst, reactBuddy])

  const applyServerMatch = useCallback((nextMatch, { skipAnim = false } = {}) => {
    pendingLoad.current = null
    if (!nextMatch || nextMatch.match_id !== lastMatchIdRef.current) {
      runIdRef.current += 1
      setConfirmEnd(false)
      setShaking(false)
      setSlidingKey(null)
      setHoppingKey(null)
      setVisualSteps(null)
      setAnimating(false)
      setRolling(false)
      setDiceDisplay(6)
    }
    if (!nextMatch) {
      rememberGame(myUserId, roomId, null)
      setMatch(null)
      prevStateRef.current = null
      lastMatchIdRef.current = null
      lastVersionRef.current = 0
      lastMoveSeqRef.current = 0
      lastTurnSeqRef.current = 0
      skipSentForVerRef.current = 0
      return
    }

    const st = nextMatch.state
    const prevSt = prevStateRef.current
    const isNewMatch = lastMatchIdRef.current !== nextMatch.match_id
    if (nextMatch.server_time) clockSkew.current = nextMatch.server_time - Math.floor(Date.now() / 1000)
    // Ignore stale out-of-order poll responses so UI state never rolls backward.
    if (!isNewMatch && Number(nextMatch.version || 0) <= lastVersionRef.current) return
    lastVersionRef.current = Number(nextMatch.version || 0)

    if (isNewMatch) {
      lastMatchIdRef.current = nextMatch.match_id
      lastMoveSeqRef.current = st?.lastMove?.moveSeq || 0
      lastTurnSeqRef.current = st?.turnSeq || 0
      skipSentForVerRef.current = 0
    }

    if (st?.dice) setDiceDisplay(st.dice)
    rememberGame(myUserId, roomId, nextMatch)
    setBotRetry(0)
    setMatch(nextMatch)
    prevStateRef.current = st

    if (skipAnim || isNewMatch || !st) {
      const active = st?.players?.[st.currentTurnIndex]
      if (active && (st.phase === 'playing' || st.phase === 'await_move')) {
        const action = active.isBot ? 'turn_bot' : st.phase === 'await_move' ? 'await_move' : 'turn_human'
        reactBuddy(action, { name: active.name })
      }
      return
    }

    const move = st.lastMove
    if (move && move.moveSeq > lastMoveSeqRef.current) {
      lastMoveSeqRef.current = move.moveSeq
      lastTurnSeqRef.current = st.turnSeq
      animateMove(prevSt?.players, nextMatch, move)
    } else if (st.turnSeq > lastTurnSeqRef.current) {
      lastTurnSeqRef.current = st.turnSeq
      const evType = st.lastEvent?.type
      if (evType === 'triple_six') {
        playLudoSound('triple_six', soundOnRef.current)
        reactBuddy('triple_six')
      } else if (evType === 'no_moves') {
        playLudoSound('no_moves', soundOnRef.current, { soft: true })
        reactBuddy('no_moves')
      } else if (evType === 'turn_skipped') {
        playLudoSound('timeout', soundOnRef.current)
        reactBuddy('timeout')
      } else {
        const active = st.players?.[st.currentTurnIndex]
        reactBuddy(active?.isBot ? 'turn_bot' : 'turn_human', { name: active?.name })
      }
    } else if (st.phase === 'await_move' && st.dice === 6 && prevSt?.phase === 'playing') {
      playLudoSound('six', soundOnRef.current)
      reactBuddy('six')
    }
  }, [animateMove, reactBuddy, roomId, myUserId])

  const loadMatch = useCallback(async ({ silent = false } = {}) => {
    if (!roomId || !open || (silent && pendingLoad.current)) return
    const request = {}
    pendingLoad.current = request
    if (!silent) setLoading(true)
    try {
      const data = await fetchRoomLudo(roomId)
      if (!mountedRef.current || request !== pendingLoad.current) return
      setLoadError('')
      applyServerMatch(data?.match || null, { skipAnim: !silent })
    } catch (err) {
      if (!mountedRef.current || request !== pendingLoad.current) return
      if (err?.status === 404) setMissingApi(true)
      if ([403, 404].includes(err?.status)) applyServerMatch(null)
      if (!silent) {
        const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false
        setLoadError(describeSendFailure(err, { isOffline }).toast)
      }
    } finally {
      if (request === pendingLoad.current) pendingLoad.current = null
      if (mountedRef.current && !silent) setLoading(false)
    }
  }, [roomId, open, applyServerMatch])

  // Initial fetch, live Supabase broadcast listener & smart fallback polling
  useEffect(() => {
    if (!open || !roomId || practiceMode || offlineOnly) return undefined
    loadMatch()

    const onUpdate = (ev) => {
      if (sameId(ev?.detail?.roomId, roomId)) loadMatch({ silent: true })
    }
    const onReaction = (ev) => {
      if (!sameId(ev?.detail?.roomId, roomId)) return
      const rx = ev?.detail?.reaction
      if (!rx) return
      showFloatingReaction(rx)
      playLudoSound('reaction', soundOnRef.current)
      reactBuddy('reaction')
    }
    window.addEventListener('jdlx:ludo-updated', onUpdate)
    window.addEventListener('jdlx:ludo-reaction', onReaction)

    const resume = () => { if (!document.hidden) loadMatch({ silent: true }) }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('online', resume)
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadMatch({ silent: true })
      }
    }, 1800)

    return () => {
      window.removeEventListener('jdlx:ludo-updated', onUpdate)
      window.removeEventListener('jdlx:ludo-reaction', onReaction)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('online', resume)
      pendingLoad.current = null
      clearInterval(poll)
    }
  }, [open, roomId, practiceMode, offlineOnly, loadMatch, showFloatingReaction, reactBuddy])

  // Host / participants smoothly advance bot turns (guarded by optimistic version)
  useEffect(() => {
    if (!open || offlineOnly || practiceMode || !match?.state || rolling || animating) return undefined
    const st = match.state
    if (st.phase !== 'playing' && st.phase !== 'await_move') return undefined
    const active = st.players?.[st.currentTurnIndex]
    if (!active?.isBot) return undefined
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const data = await stepRoomLudoBot(roomId, match)
        if (!cancelled && mountedRef.current) applyServerMatch(data.match)
      } catch {
        if (!cancelled && mountedRef.current) {
          loadMatch({ silent: true })
          setBotRetry((n) => n + 1)
        }
      }
    }, botRetry ? 1800 : (st.phase === 'playing' ? 750 : 620))
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [open, offlineOnly, practiceMode, match, roomId, rolling, animating, applyServerMatch, loadMatch, botRetry])

  // Synced countdown display (server checks real timeout on skip)
  useEffect(() => {
    if (!open || offlineOnly || practiceMode || !match?.state) {
      setTimerLeft(null)
      return undefined
    }
    const st = match.state
    const limit = Number(st.rules?.turnTimerSec || 0)
    const active = st.players?.[st.currentTurnIndex]
    if (!limit || active?.isBot || (st.phase !== 'playing' && st.phase !== 'await_move')) {
      setTimerLeft(null)
      return undefined
    }

    const update = () => {
      const serverNow = Math.floor(Date.now() / 1000) + clockSkew.current
      const remain = Math.max(0, limit - (serverNow - Number(st.turnStartedAt || serverNow)))
      setTimerLeft(remain)
      if (remain > 0 && remain <= 5) {
        playLudoSound('tick', soundOnRef.current)
        if (remain === 5) reactBuddy('timer_low', { sec: 5 })
      } else if (remain === 0 && !rolling && !animating && skipSentForVerRef.current !== match.version) {
        skipSentForVerRef.current = match.version
        skipRoomLudoTurn(roomId, match)
          .then((d) => {
            if (d?.match && mountedRef.current && lastMatchIdRef.current === match.match_id) applyServerMatch(d.match)
          })
          .catch(() => { skipSentForVerRef.current = 0 })
      }
    }
    update()
    const iv = setInterval(update, 1000)
    return () => clearInterval(iv)
  }, [open, offlineOnly, practiceMode, match, roomId, rolling, animating, applyServerMatch, reactBuddy])

  const handleAction = async (fn, fallbackMsg) => {
    if (busy) return
    unlockLudoAudio()
    setBusy(true)
    try {
      const data = await fn()
      if (!mountedRef.current) return
      if (match && match.match_id !== lastMatchIdRef.current) return
      if (data?.ended) applyServerMatch(null)
      else if (data?.match !== undefined) applyServerMatch(data.match)
    } catch (err) {
      if (!mountedRef.current) return
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false
      if (err?.status === 409) loadMatch({ silent: true })
      toast.error(err?.message && !/failed to fetch/i.test(err.message) ? err.message : (describeSendFailure(err, { isOffline }).toast || fallbackMsg))
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  const handleRoll = async () => {
    if (!match || busy || rolling || animating) return
    unlockLudoAudio()
    setRolling(true)
    reactBuddy('rolling')
    playLudoSound('roll', soundOnRef.current)
    ludoHaptic('light')

    for (let i = 0; i < 5; i += 1) {
      if (!mountedRef.current) return
      setDiceDisplay((i % 6) + 1)
      await waitMs(52)
    }
    try {
      const data = await rollRoomLudoDice(roomId, match)
      if (!mountedRef.current) return
      setRolling(false)
      if (match.match_id !== lastMatchIdRef.current) return
      if (data?.dice) setDiceDisplay(data.dice)
      if (data?.match) applyServerMatch(data.match)
      if (data?.outcome === 'await_move' && data?.dice !== 6) {
        reactBuddy('await_move')
      }
    } catch (err) {
      if (!mountedRef.current) return
      setRolling(false)
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false
      if (err?.status === 409) loadMatch({ silent: true })
      toast.error(err?.message && !/failed to fetch/i.test(err.message) ? err.message : describeSendFailure(err, { isOffline }).toast)
    }
  }

  const handlePickToken = async (tokenIndex) => {
    if (!match || busy || rolling || animating) return
    unlockLudoAudio()
    setBusy(true)
    try {
      const data = await moveRoomLudoToken(roomId, match, tokenIndex)
      if (!mountedRef.current) return
      if (data?.match && lastMatchIdRef.current === match.match_id) applyServerMatch(data.match)
    } catch (err) {
      if (!mountedRef.current) return
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false
      if (err?.status === 409) loadMatch({ silent: true })
      toast.error(err?.message && !/failed to fetch/i.test(err.message) ? err.message : describeSendFailure(err, { isOffline }).toast)
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  const handleSendReaction = async (emoji) => {
    unlockLudoAudio()
    ludoHaptic('light')
    try {
      const data = await sendRoomLudoReaction(roomId, emoji)
      if (mountedRef.current && data?.reaction) showFloatingReaction(data.reaction)
    } catch {
      /* ignore reaction rate limit */
    }
  }

  const handleToggleSound = () => {
    setSoundOn((prev) => {
      const next = !prev
      writeLudoPrefs({ soundOn: next })
      if (next) {
        unlockLudoAudio()
        playLudoSound('boop', true)
      }
      return next
    })
  }

  if (!open) return null

  if (practiceMode) {
    return (
      <div ref={practiceRef} role="dialog" aria-modal="true" aria-label="Offline Ludo practice" tabIndex={-1} className="fixed inset-0 z-[145] overflow-y-auto bg-[#090b10]">
        <LudoGame saveKey={saveKey} onBack={() => setPracticeMode(false)} />
      </div>
    )
  }

  const st = match?.state || null
  const isHost = Boolean(match && sameId(match.creator_id, myUserId))
  const players = st?.players || []
  const maxPlayers = Number(st?.maxPlayers || (roomType === 'group' ? 6 : 2))
  const boardMode = st?.boardMode || boardModeForCount(players.length)
  const useHexLayout = boardMode === 'hex6' || players.length >= 5
  const seatSlots = useHexLayout ? SEAT_SLOTS_6 : SEAT_SLOTS_4
  const bandCols = useHexLayout ? 3 : 2
  const activePlayer = st ? players[st.currentTurnIndex] : null
  const activeCfg = activePlayer ? PLAYER_COLORS[activePlayer.color] : PLAYER_COLORS.red
  const isMyTurn = Boolean(
    st &&
    (st.phase === 'playing' || st.phase === 'await_move') &&
    !activePlayer?.isBot &&
    sameId(activePlayer?.userId, myUserId)
  )
  const canRoll = Boolean(isMyTurn && st?.phase === 'playing' && !rolling && !animating && !busy)
  const isJoined = players.some((p) => !p.isBot && sameId(p.userId, myUserId))
  const playerByColor = Object.fromEntries(players.map((p) => [p.color, p]))

  const rankedPlayers = st?.phase === 'finished'
    ? [...players].sort((a, b) => {
      if (a.finishedRank != null && b.finishedRank != null) return a.finishedRank - b.finishedRank
      if (a.finishedRank != null) return -1
      if (b.finishedRank != null) return 1
      return b.tokens.reduce((acc, s) => acc + Math.max(0, s), 0) - a.tokens.reduce((acc, s) => acc + Math.max(0, s), 0)
    })
    : []

  const renderSeat = (slot) => {
    const p = playerByColor[slot.color]
    if (!p) return <div key={slot.color} className="ludo-player-card" data-empty="true" aria-hidden="true" />
    const cfg = PLAYER_COLORS[p.color]
    const active = activePlayer?.id === p.id && st?.phase !== 'finished'
    const homeCount = p.tokens.filter((s) => s === HOME_STEP).length
    const rx = reactionsByPlayer[p.id]
    const showTimer = active && Number(st?.rules?.turnTimerSec) > 0 && timerLeft != null && !p.isBot
    const timerRatio = showTimer ? Math.max(0, Math.min(1, timerLeft / Number(st.rules.turnTimerSec))) : 0

    return (
      <div
        key={slot.color}
        className="ludo-player-card"
        data-active={active ? 'true' : undefined}
        data-finished={p.finishedRank != null ? 'true' : undefined}
        style={{ '--p-color': cfg.primary, '--p-glow': cfg.glow }}
      >
        {rx && <span key={rx.id} className="ludo-reaction-float" aria-hidden="true">{rx.emoji}</span>}
        <div className="ludo-player-avatar" style={{ background: cfg.primary }}>
          {p.finishedRank === 1 ? '👑' : p.isBot ? <Bot size={14} /> : p.name[0]?.toUpperCase() || 'P'}
        </div>
        <div className="ludo-player-meta">
          <div className="ludo-player-name-row">
            <span className="ludo-player-name">{p.name}{sameId(p.userId, myUserId) ? ' (You)' : ''}</span>
            {p.isBot && <span className="ludo-player-tag">Bot</span>}
            {p.finishedRank != null && <span className="ludo-player-tag">#{p.finishedRank}</span>}
          </div>
          <div className="ludo-player-stats">
            <span className="ludo-home-dots">
              {[0, 1, 2, 3].map((i) => (
                <span key={i} className="ludo-home-dot" style={i < homeCount ? { background: cfg.primary } : undefined} />
              ))}
            </span>
            <span>⚔️ {p.captures}</span>
            {showTimer && <span style={timerLeft <= 5 ? { color: '#f87171' } : undefined}>⏱ {timerLeft}s</span>}
          </div>
        </div>
        {showTimer && (
          <div className="ludo-timer-track" aria-hidden="true">
            <div className="ludo-timer-fill" data-low={timerLeft <= 5 ? 'true' : undefined} style={{ transform: `scaleX(${timerRatio})` }} />
          </div>
        )}
      </div>
    )
  }

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="jdlx-ludo-room-title"
      tabIndex={-1}
      className="ludo-page fixed inset-0 z-[145] overflow-y-auto overscroll-contain"
      data-theme={isLight ? 'light' : 'dark'}
      data-screen={st?.phase === 'playing' || st?.phase === 'await_move' || st?.phase === 'finished' ? 'play' : 'lobby'}
    >
      <div className="ludo-shell">
        <header className="ludo-topbar">
          <div className="ludo-brand">
            <div className="ludo-brand-badge" aria-hidden="true">🎲</div>
            <div style={{ minWidth: 0 }}>
              <h1 id="jdlx-ludo-room-title" tabIndex={-1} className="ludo-title">Ludo</h1>
              <p className="ludo-subtitle">{roomType === 'group' ? 'Group match (up to 6 players)' : `1 vs 1 with ${peerName}`}</p>
            </div>
          </div>

          <div className="ludo-top-actions">
            <button
              type="button"
              className="ludo-icon-btn"
              aria-pressed={!soundOn}
              aria-label={soundOn ? 'Mute sound' : 'Unmute sound'}
              onClick={handleToggleSound}
            >
              {soundOn ? <Volume2 size={15} /> : <VolumeX size={15} />}
            </button>
            {match && savedPractice && (
              <button type="button" className="ludo-icon-btn" aria-label="Resume Offline Practice"
                title="Resume Offline Practice" onClick={() => setPracticeMode(true)}>
                <Bot size={15} />
              </button>
            )}
            {match && (isHost || st?.phase === 'finished') && (
              <button
                type="button"
                className="ludo-icon-btn"
                aria-label="Close match"
                disabled={busy || rolling || animating}
                title="Close match"
                onClick={() => setConfirmEnd(true)}
              >
                <Trash2 size={14} />
              </button>
            )}
            <button
              type="button"
              className="ludo-icon-btn"
              aria-label="Minimize Ludo"
              onClick={safeClose}
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {confirmEnd && match && (
          <div ref={endDialogRef} tabIndex={-1} className="ludo-overlay" role="alertdialog" aria-modal="true" aria-labelledby="ludo-end-title">
            <div className="ludo-modal">
              <h2 id="ludo-end-title">End this match for everyone?</h2>
              <p>Minimize to return to chat and resume later.</p>
              <button type="button" className="ludo-primary-btn" onClick={() => setConfirmEnd(false)}>Keep playing</button>
              <button type="button" className="ludo-secondary-btn" disabled={busy}
                onClick={() => handleAction(() => endRoomLudo(roomId, match), 'Could not close the match')}>
                End match
              </button>
            </div>
          </div>
        )}

        {offlineOnly ? (
          <main className="ludo-lobby">
            <div className="ludo-hero">
              <h2>Offline practice</h2>
              <p>Online matches are unavailable right now. You can still play on this device.</p>
            </div>
            <button type="button" className="ludo-primary-btn" onClick={() => setPracticeMode(true)}>
              {savedPractice ? 'Resume Offline Practice' : 'Offline Practice Mode'}
            </button>
          </main>
        ) : loading && !match ? (
          <div className="flex flex-1 items-center justify-center gap-2 text-xs opacity-70">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading Ludo room…
          </div>
        ) : !match ? (
          <main className="ludo-lobby">
            {showBuddy && (
              <div className="ludo-buddy-bar" style={{ maxWidth: '100%' }}>
                <div className="ludo-buddy-avatar" data-anim="bob">
                  <JdlxBuddySvg state="greet" expression="happy" size={42} />
                </div>
                <div className="ludo-buddy-bubble">
                  <span className="ludo-buddy-hint-tag">Buddy</span>
                  {roomType === 'group'
                    ? 'Start a Ludo match in this group! Up to 6 players can join.'
                    : `Want to play a 1 vs 1 live Ludo match with ${peerName}?`}
                </div>
              </div>
            )}

            <div className="ludo-hero">
              <h2>Ludo</h2>
              <p>Invite friends, roll the dice, and play live right inside this chat!</p>
            </div>

            {loadError && (
              <p role="alert" style={{ margin: 0, fontSize: 12, color: '#f87171', textAlign: 'center', fontWeight: 700 }}>
                {loadError}
              </p>
            )}

            <div>
              <span className="ludo-section-label">Rules</span>
              <div className="ludo-rules-grid">
                <button
                  type="button"
                  className="ludo-rule-pill"
                  aria-pressed={draftRules.quickStart}
                  onClick={() => setDraftRules((r) => ({ ...r, quickStart: !r.quickStart }))}
                >
                  {draftRules.quickStart ? '✓ Quick Start (1 out)' : 'Classic (6 to open)'}
                </button>
                <button
                  type="button"
                  className="ludo-rule-pill"
                  aria-pressed={draftRules.tripleSixForfeit}
                  onClick={() => setDraftRules((r) => ({ ...r, tripleSixForfeit: !r.tripleSixForfeit }))}
                >
                  {draftRules.tripleSixForfeit ? '✓ Three 6s skip turn' : 'Triple-6 off'}
                </button>
                <button
                  type="button"
                  className="ludo-rule-pill"
                  aria-pressed={draftRules.turnTimerSec > 0}
                  onClick={() => setDraftRules((r) => ({ ...r, turnTimerSec: r.turnTimerSec === 0 ? 15 : r.turnTimerSec === 15 ? 25 : 0 }))}
                >
                  {draftRules.turnTimerSec > 0 ? `⏱ Timer: ${draftRules.turnTimerSec}s` : 'Timer: Off'}
                </button>
              </div>
            </div>

            <button
              type="button"
              disabled={busy || Boolean(loadError)}
              className="ludo-primary-btn"
              onClick={() => handleAction(() => createRoomLudo(roomId, { rules: draftRules }), 'Could not create lobby')}
            >
              <Play size={16} fill="currentColor" />
              <span>{roomType === 'group' ? 'Start Group Ludo (Up to 6)' : `Challenge ${peerName} (1 vs 1)`}</span>
            </button>

            <button
              type="button"
              disabled={busy || Boolean(loadError)}
              className="ludo-secondary-btn"
              onClick={() => handleAction(() => createRoomLudo(roomId, { withBot: true, rules: draftRules }), 'Could not start bot game')}
            >
              <Bot size={14} style={{ display: 'inline', marginRight: 6 }} />
              {roomType === 'group' ? 'Play vs Bot Now' : 'Play vs Bot (1 vs 1)'}
            </button>

            <button
              type="button"
              className="ludo-secondary-btn"
              onClick={() => setPracticeMode(true)}
            >
              {savedPractice ? 'Resume Offline Practice' : 'Offline Practice Mode'}
            </button>
          </main>
        ) : st?.phase === 'lobby' ? (
          <main className="ludo-lobby">
            <div className="ludo-hero">
              <h2>Ludo Lobby ({players.length}/{maxPlayers})</h2>
              <p>
                {players.length >= 5
                  ? '6-player hexagonal board ready!'
                  : (st.lastEvent?.text || 'Waiting for players to join…')}
              </p>
            </div>

            <div className="ludo-seat-list">
              {players.map((p) => {
                const cfg = PLAYER_COLORS[p.color]
                return (
                  <div key={p.id} className="ludo-seat-row">
                    <span className="ludo-seat-dot" style={{ background: cfg.primary }} />
                    <span className="ludo-seat-input" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {p.name}{sameId(p.userId, myUserId) ? ' (You)' : ''}
                    </span>
                    <span className="ludo-role-toggle" style={{ cursor: 'default' }}>
                      {p.isBot ? <><Bot size={12} /> Bot</> : <><User size={12} /> Player</>}
                    </span>
                  </div>
                )
              })}
            </div>

            {isHost && (players.length < maxPlayers || players.some((p) => p.isBot)) && (
              <div style={{ display: 'flex', gap: 8 }}>
                {players.length < maxPlayers && (
                  <button
                    type="button"
                    disabled={busy}
                    className="ludo-secondary-btn"
                    onClick={() => handleAction(() => updateRoomLudoBot(roomId, match, 'add'), 'Could not add bot')}
                  >
                    <Plus size={14} style={{ display: 'inline', marginRight: 4 }} /> Add Bot
                  </button>
                )}
                {players.some((p) => p.isBot) && (
                  <button
                    type="button"
                    disabled={busy}
                    className="ludo-secondary-btn"
                    onClick={() => handleAction(() => updateRoomLudoBot(roomId, match, 'remove'), 'Could not remove bot')}
                  >
                    Remove Bot
                  </button>
                )}
              </div>
            )}

            {!isJoined && players.length < maxPlayers && (
              <button
                type="button"
                disabled={busy}
                className="ludo-primary-btn"
                onClick={() => handleAction(() => joinRoomLudo(roomId, match), 'Could not join match')}
              >
                Join Match
              </button>
            )}

            {isHost && (
              <button
                type="button"
                disabled={busy || players.length < 2}
                className="ludo-primary-btn"
                onClick={() => handleAction(() => startRoomLudo(roomId, match), 'Could not start match')}
              >
                <Play size={16} fill="currentColor" />
                <span>{players.length < 2 ? 'Need 1 more player or bot' : 'Start Game'}</span>
              </button>
            )}
          </main>
        ) : (
          <main className="ludo-play-stage">
            <div className="ludo-players-band" data-cols={bandCols}>{seatSlots.slice(0, bandCols).map(renderSeat)}</div>

            <div className="ludo-board-slot">
              <LudoBoard
                players={players}
                boardMode={boardMode}
                activeColor={activePlayer?.color}
                movableTokenIndices={st.movableTokenIndices || []}
                canPickToken={isMyTurn && st.phase === 'await_move' && !rolling && !animating && !busy}
                visualSteps={visualSteps}
                hoppingKey={hoppingKey}
                slidingKey={slidingKey}
                shaking={shaking}
                burstEvent={burstEvent}
                isLight={isLight}
                onPickToken={handlePickToken}
              />
            </div>

            <div className="ludo-players-band" data-cols={bandCols}>{seatSlots.slice(bandCols, bandCols * 2).map(renderSeat)}</div>

            <div className="ludo-dock">
              <div className="ludo-control-bar">
                {showBuddy && (
                  <button
                    type="button"
                    className="ludo-buddy-avatar"
                    data-anim={buddy.anim}
                    key={`rb-${buddy.tick}`}
                    aria-label="Tap Buddy"
                    onClick={() => {
                      unlockLudoAudio()
                      playLudoSound('boop', soundOnRef.current)
                      reactBuddy('boop')
                    }}
                  >
                    <JdlxBuddySvg state={buddy.state} expression={buddy.expression} size={42} />
                  </button>
                )}

                <div className="ludo-status-copy" role="status" aria-live="polite">
                  <div className="ludo-turn-label">
                    <span className="ludo-turn-dot" style={{ background: activeCfg.primary }} />
                    <span>{isMyTurn ? 'Your turn!' : `${activePlayer?.name || 'Player'}'s turn`}</span>
                    {st.rules?.tripleSixForfeit && (
                      <span className="ludo-six-dots">
                        {[0, 1, 2].map((i) => (
                          <span key={i} className="ludo-six-dot" data-lit={i < st.consecutiveSixes ? 'true' : undefined} />
                        ))}
                      </span>
                    )}
                  </div>
                  <p key={`rm-${buddy.tick}`} className="ludo-status-text">
                    {!isMyTurn ? st.lastEvent?.text : st.phase === 'await_move' ? 'Tap a glowing token to move.' : buddy.text || st.lastEvent?.text}
                  </p>
                </div>

                <LudoDice
                  value={diceDisplay}
                  rolling={rolling}
                  ready={canRoll}
                  disabled={!canRoll}
                  accentColor={activeCfg.primary}
                  accentGlow={activeCfg.glow}
                  onRoll={handleRoll}
                  hintText={st.consecutiveSixes > 0 ? 'Bonus!' : 'Roll!'}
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

        {st?.phase === 'finished' && (
          <div className="ludo-overlay" role="dialog" aria-modal="true" aria-labelledby="ludo-room-win-title">
            <div className="ludo-modal">
              <div style={{ textAlign: 'center' }}>
                {showBuddy && (
                  <div style={{ width: 64, height: 64, margin: '0 auto 4px' }}>
                    <JdlxBuddySvg state="celebrate" expression="excited" size={64} />
                  </div>
                )}
                <Crown size={24} color="#facc15" style={{ margin: '0 auto 4px' }} />
                <h2 id="ludo-room-win-title" style={{ margin: 0, fontSize: 21, fontWeight: 900 }}>
                  {rankedPlayers[0]?.name} Wins!
                </h2>
              </div>
              <div className="ludo-podium-list">
                {rankedPlayers.map((p, idx) => (
                  <div key={p.id} className="ludo-podium-row">
                    <span style={{ fontSize: 20 }}>{['🥇', '🥈', '🥉', '4️⃣', '5️⃣', '6️⃣'][idx] || idx + 1}</span>
                    <span className="ludo-seat-dot" style={{ width: 15, height: 15, background: PLAYER_COLORS[p.color]?.primary }} />
                    <div style={{ flex: 1 }}>
                      <strong style={{ fontSize: 13 }}>{p.name}</strong>
                      <div style={{ fontSize: 10.5, opacity: 0.68 }}>
                        🏠 {p.tokens.filter((s) => s === HOME_STEP).length}/4 · ⚔️ {p.captures} cut · 🎲 {p.sixes} six
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                disabled={busy}
                className="ludo-primary-btn"
                onClick={() => handleAction(
                  () => createRoomLudo(roomId, {
                    withBot: players.length === 2 && players.some((p) => p.isBot),
                    rules: st.rules,
                    previous: match,
                  }),
                  'Could not start rematch'
                )}
              >
                <RotateCcw size={15} />
                <span>Play Again</span>
              </button>
              <button type="button" className="ludo-secondary-btn" onClick={safeClose}>
                Back to Chat
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
})

export default LudoRoomModal
