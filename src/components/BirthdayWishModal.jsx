import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Cake, Sparkles, X } from 'lucide-react'
import JdlxBuddySvg from './buddy/JdlxBuddySvg'
import { useBuddyPrefs } from '../buddy/useBuddyPrefs'
import { resolveEffectiveMotion } from '../buddy/buddyEngine'
import {
  applyVerticalHop,
  createBuddyBody,
  launchJumpTo,
  releaseToss,
  stepBuddyPhysics,
  triggerSquash,
  wakeFromStun,
} from '../buddy/buddyPhysics'
import {
  createBalloonSet,
  createCandleSmoke,
  createConfettiBurst,
  createSparkleBurst,
  getBirthdayWishCopy,
  markBirthdayWished,
  shouldShowBirthdayWish,
  stepBalloons,
  stepBirthdayParticles,
} from '../utils/birthdayWish'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { registerNativeBackHandler } from '../utils/nativeBackHandler'
import { triggerHaptic } from '../utils/haptics'
import './birthdayWish.css'

const BUDDY_SIZE = 74
// Match the landscape layout in birthdayWish.css.
const sideLayout = (w, h) => w >= 510 && h <= 480
const buddyRestX = (w, h) => sideLayout(w, h) ? w - 132 : Math.max(12, Math.round(w / 2 - 166))

function PartyHat() {
  return (
    <svg
      viewBox="0 0 64 56"
      width="42"
      height="36"
      aria-hidden="true"
      className="pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2 -rotate-6 drop-shadow-[0_4px_8px_rgba(0,0,0,0.28)]"
    >
      <defs>
        <linearGradient id="jdlx-party-hat" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fb7185" />
          <stop offset="50%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#facc15" />
        </linearGradient>
      </defs>
      <polygon points="32,6 10,48 54,48" fill="url(#jdlx-party-hat)" stroke="#7c2d12" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M18 35 Q32 41 46 35" fill="none" stroke="#fff7ed" strokeWidth="3" strokeLinecap="round" opacity="0.88" />
      <path d="M23 24 Q32 28 41 24" fill="none" stroke="#fef08a" strokeWidth="2.5" strokeLinecap="round" opacity="0.9" />
      <circle cx="32" cy="7" r="6" fill="#fef08a" stroke="#b45309" strokeWidth="2" />
    </svg>
  )
}

function BirthdayCakeSvg({ candlesLit, isLight }) {
  return (
    <svg viewBox="0 0 180 132" className="h-[112px] w-[152px] select-none sm:h-[124px] sm:w-[168px]" aria-hidden="true">
      {/* Soft plate shadow */}
      <ellipse cx="90" cy="118" rx="68" ry="10" fill={isLight ? 'rgba(15,23,42,0.12)' : 'rgba(0,0,0,0.45)'} />
      <ellipse cx="90" cy="114" rx="64" ry="8" fill={isLight ? '#f8fafc' : '#27272a'} stroke={isLight ? '#e2e8f0' : 'rgba(255,255,255,0.12)'} strokeWidth="1.5" />

      {/* Bottom cake tier */}
      <rect x="34" y="76" width="112" height="36" rx="10" fill="#f59e0b" />
      <path d="M34 88 Q50 98 66 88 T98 88 T130 88 T146 88 L146 76 Q146 70 136 70 L44 70 Q34 70 34 76 Z" fill="#fef3c7" />

      {/* Top cake tier */}
      <rect x="52" y="44" width="76" height="30" rx="9" fill="#fb7185" />
      <path d="M52 54 Q64 62 76 54 T100 54 T128 54 L128 45 Q128 40 120 40 L60 40 Q52 40 52 45 Z" fill="#fff7ed" />

      {/* Sprinkles */}
      <circle cx="62" cy="98" r="2.6" fill="#fef08a" />
      <circle cx="88" cy="102" r="2.6" fill="#34d399" />
      <circle cx="114" cy="97" r="2.6" fill="#38bdf8" />
      <circle cx="72" cy="64" r="2.2" fill="#facc15" />
      <circle cx="106" cy="63" r="2.2" fill="#a78bfa" />

      {/* Candles */}
      {[68, 90, 112].map((cx, i) => (
        <g key={cx}>
          <rect
            x={cx - 4}
            y="22"
            width="8"
            height="20"
            rx="3"
            fill={i === 1 ? '#38bdf8' : i === 0 ? '#a78bfa' : '#34d399'}
          />
          <line x1={cx} y1="18" x2={cx} y2="23" stroke="#1e293b" strokeWidth="1.8" strokeLinecap="round" />
          {candlesLit && (
            <g className="jdlx-bday-flame" style={{ transformOrigin: `${cx}px 18px` }}>
              <ellipse cx={cx} cy="12" rx="5.5" ry="9" fill="rgba(251,191,36,0.35)" />
              <path
                d={`M${cx} 4 C${cx + 5} 10 ${cx + 4} 17 ${cx} 18 C${cx - 4} 17 ${cx - 5} 10 ${cx} 4 Z`}
                fill="#facc15"
              />
              <ellipse cx={cx} cy="13.5" rx="2" ry="3.6" fill="#fef9c3" />
            </g>
          )}
        </g>
      ))}
    </svg>
  )
}

/**
 * Full-screen interactive Birthday Wish celebration with real physics:
 * - DPR-scaled canvas confetti cannons, buoyant swaying balloons (tap to pop!),
 *   and candle smoke puffs.
 * - Real-physics draggable, tossable, bouncing JDLX Buddy wearing a party hat
 *   speaking warm English birthday greetings.
 * - Interactive cake: blow out candles for a giant cannon burst + Buddy flip!
 */
const BirthdayWishModal = memo(function BirthdayWishModal({
  user,
  isLight = false,
  suppressed = false,
}) {
  const { prefs } = useBuddyPrefs(user?.id ?? null)
  const [wishSession, setWishSession] = useState(null) // { year, age, firstName, isLeapDayFallback }
  const [candlesLit, setCandlesLit] = useState(true)
  const [buddyState, setBuddyState] = useState('celebrate')
  const [buddyExpression, setBuddyExpression] = useState('excited')
  const [buddyFacing, setBuddyFacing] = useState('right')
  const [buddyLine, setBuddyLine] = useState('')
  const [lineTick, setLineTick] = useState(0)
  const [prefersReduced, setPrefersReduced] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  })

  const canvasRef = useRef(null)
  const fxCanvasRef = useRef(null)
  const buddyActorRef = useRef(null)
  const buddySquashRef = useRef(null)
  const speechRef = useRef(null)
  const bodyRef = useRef(null)
  const particlesRef = useRef([])
  const balloonsRef = useRef([])
  const dragRef = useRef(null)
  const tapCountRef = useRef(0)
  const rafRef = useRef(null)
  const startTimeRef = useRef(0)
  const lastFrameRef = useRef(0)
  const speechTimerRef = useRef(null)
  const sizeRef = useRef({ w: 390, h: 844 })

  const effectiveMotion = resolveEffectiveMotion(prefs?.motionIntensity || 'normal', prefersReduced)
  const motionEnabled = effectiveMotion !== 'off'

  const copy = useMemo(() => (
    wishSession ? getBirthdayWishCopy({ firstName: wishSession.firstName, age: wishSession.age }) : null
  ), [wishSession])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (e) => setPrefersReduced(Boolean(e.matches))
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  const userId = user?.id
  const dob = user?.date_of_birth
  const name = user?.name
  const openWish = useCallback((replay = false) => {
    if (suppressed || wishSession) return
    const check = shouldShowBirthdayWish({ user: { id: userId, date_of_birth: dob, name }, replay })
    if (!check.show) return
    setCandlesLit(true)
    setBuddyState('celebrate')
    setBuddyExpression('excited')
    setWishSession(check)
  }, [suppressed, wishSession, userId, dob, name])

  // Wait for setup, recovery or another dialog to finish. Only explicit
  // replay from the saved birthday in Profile may open over that dialog.
  useEffect(() => {
    if (suppressed || !dob) {
      setWishSession(null)
      return undefined
    }
    if (wishSession) return undefined
    let timer
    const tryOpen = () => {
      clearTimeout(timer)
      if (document.hidden) return
      if (!shouldShowBirthdayWish({ user: { id: userId, date_of_birth: dob } }).show) {
        // A persistent chat session can span midnight without a reload.
        const nextDay = new Date()
        nextDay.setHours(24, 0, 1, 0)
        timer = setTimeout(tryOpen, nextDay.getTime() - Date.now())
        return
      }
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
        timer = setTimeout(tryOpen, 1000)
        return
      }
      openWish()
    }
    timer = setTimeout(tryOpen, 650)
    document.addEventListener('visibilitychange', tryOpen)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', tryOpen)
    }
  }, [suppressed, userId, dob, openWish, wishSession])

  useEffect(() => {
    const onReplay = () => openWish(true)
    window.addEventListener('jdlx:replay-birthday-wish', onReplay)
    return () => window.removeEventListener('jdlx:replay-birthday-wish', onReplay)
  }, [openWish])

  const dismiss = useCallback(() => {
    if (wishSession?.year) markBirthdayWished(userId, wishSession.year)
    setWishSession(null)
  }, [wishSession, userId])

  const stageRef = useDialogA11y(Boolean(wishSession), dismiss)
  useEffect(() => {
    if (!wishSession) return undefined
    return registerNativeBackHandler(() => {
      dismiss()
      return true
    })
  }, [wishSession, dismiss])

  const say = useCallback((text, state = null, expr = null) => {
    if (text) {
      setBuddyLine(text)
      setLineTick((t) => t + 1)
    }
    if (state) setBuddyState(state)
    if (expr) setBuddyExpression(expr)
    if (speechTimerRef.current) clearTimeout(speechTimerRef.current)
    speechTimerRef.current = setTimeout(() => {
      if (bodyRef.current?.stunState === 'none') {
        setBuddyState('celebrate')
        setBuddyExpression('happy')
      }
    }, 2400)
  }, [])

  useEffect(() => () => {
    if (speechTimerRef.current) clearTimeout(speechTimerRef.current)
  }, [])

  const fireConfettiCannons = useCallback((intensity = 1) => {
    if (!motionEnabled) return
    const { w, h } = sizeRef.current
    const perSide = Math.round(38 * intensity)
    particlesRef.current.push(
      ...createConfettiBurst({
        originX: 16,
        originY: h - 30,
        count: perSide,
        baseAngleRad: -Math.PI * 0.36,
        spreadRad: Math.PI * 0.34,
        powerMin: 340,
        powerMax: 720,
      }),
      ...createConfettiBurst({
        originX: w - 16,
        originY: h - 30,
        count: perSide,
        baseAngleRad: -Math.PI * 0.64,
        spreadRad: Math.PI * 0.34,
        powerMin: 340,
        powerMax: 720,
      }),
    )
    if (particlesRef.current.length > 260) {
      particlesRef.current.splice(0, particlesRef.current.length - 260)
    }
  }, [motionEnabled])

  const applyBuddyDom = useCallback(() => {
    const body = bodyRef.current
    const actor = buddyActorRef.current
    const squash = buddySquashRef.current
    const speech = speechRef.current
    if (!body || !actor) return
    const { w, h } = sizeRef.current
    actor.style.left = `${Math.round(body.x)}px`
    actor.style.top = `${Math.round(body.y)}px`
    if (squash) {
      const rot = body.flipping ? body.spinDeg : body.tiltDeg
      squash.style.transformOrigin = body.flipping || body.stunState === 'fainted' ? 'center' : 'center bottom'
      squash.style.transform = `rotate(${rot.toFixed(2)}deg) scale(${body.scaleX.toFixed(3)}, ${body.scaleY.toFixed(3)})`
    }
    if (speech) {
      const rightSpace = w - body.x - BUDDY_SIZE - 24
      const leftSpace = body.x - 24
      const beside = !sideLayout(w, h) && body.y >= h - 120 && Math.max(rightSpace, leftSpace) >= 180
      const maxW = sideLayout(w, h) ? 158 : Math.min(248, beside ? Math.max(rightSpace, leftSpace) : w - 32)
      speech.style.maxWidth = `${maxW}px`
      const halfW = (speech.offsetWidth || maxW) / 2
      const sh = speech.offsetHeight || 52
      const cx = beside
        ? (rightSpace > leftSpace ? body.x + BUDDY_SIZE + 10 + halfW : body.x - 10 - halfW)
        : Math.max(halfW + 14, Math.min(w - halfW - 14, body.x + BUDDY_SIZE / 2))
      const top = beside
        ? body.y + (BUDDY_SIZE - sh) / 2
        : (body.y >= sh + 40 ? body.y - sh - 26 : body.y + BUDDY_SIZE + 14)
      speech.style.left = `${Math.round(cx)}px`
      speech.style.top = `${Math.round(Math.max(14, Math.min(h - sh - 14, top)))}px`
    }
  }, [])

  // With motion off there is no frame loop to position a newly mounted
  // speech bubble or adapt its width when the device rotates.
  useEffect(() => {
    if (!wishSession || motionEnabled) return undefined
    const placeBuddy = () => {
      const body = bodyRef.current
      if (!body) return
      const { innerWidth: w, innerHeight: h } = window
      sizeRef.current = { w, h }
      body.x = buddyRestX(w, h)
      body.y = Math.max(16, h - BUDDY_SIZE - 26)
      applyBuddyDom()
    }
    placeBuddy()
    window.addEventListener('resize', placeBuddy)
    return () => window.removeEventListener('resize', placeBuddy)
  }, [wishSession, motionEnabled, lineTick, applyBuddyDom])

  // Main real-physics loop: Canvas confetti + balloons + smoke AND Buddy rigid body!
  useEffect(() => {
    if (!wishSession || !copy) return undefined
    const w = window.innerWidth || 390
    const h = window.innerHeight || 844
    sizeRef.current = { w, h }

    const floorY = Math.max(120, h - BUDDY_SIZE - 26)
    const startX = buddyRestX(w, h)
    const body = createBuddyBody({ x: startX, y: h + 16, floorY })
    body.facing = 'right'
    bodyRef.current = body
    setBuddyLine(copy.buddyGreeting)
    setLineTick((t) => t + 1)

    if (!motionEnabled) {
      body.x = startX
      body.y = Math.max(16, h - BUDDY_SIZE - 26)
      applyBuddyDom()
      return undefined
    }

    balloonsRef.current = createBalloonSet({ width: w, height: h, count: w < 520 ? 6 : 9 })
    particlesRef.current = []
    fireConfettiCannons(1)

    launchJumpTo(body, startX, Math.max(40, h * 0.14), {
      arcHeight: 68,
      floorYAfter: Math.max(40, h - BUDDY_SIZE - 26),
      crouchSec: 0,
    })
    applyBuddyDom()

    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    const fxCanvas = fxCanvasRef.current
    const fxCtx = fxCanvas?.getContext('2d')
    const resize = () => {
      const nw = window.innerWidth || 390
      const nh = window.innerHeight || 844
      sizeRef.current = { w: nw, h: nh }
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      for (const [el, context] of [[canvas, ctx], [fxCanvas, fxCtx]]) {
        if (el) {
          el.width = Math.round(nw * dpr)
          el.height = Math.round(nh * dpr)
          el.style.width = `${nw}px`
          el.style.height = `${nh}px`
          context?.setTransform(dpr, 0, 0, dpr, 0, 0)
        }
      }
      if (bodyRef.current) {
        const nf = Math.max(80, nh - BUDDY_SIZE - 26)
        bodyRef.current.floorY = nf
        if (bodyRef.current.onGround && !bodyRef.current.dragging) {
          bodyRef.current.x = buddyRestX(nw, nh)
          bodyRef.current.y = nf
        }
        if (bodyRef.current.y > nf) bodyRef.current.y = nf
        if (bodyRef.current.x > nw - BUDDY_SIZE - 8) bodyRef.current.x = Math.max(8, nw - BUDDY_SIZE - 8)
      }
    }
    resize()
    window.addEventListener('resize', resize, { passive: true })

    startTimeRef.current = performance.now()
    lastFrameRef.current = startTimeRef.current

    const drawBalloon = (b) => {
      if (!ctx || b.popped) return
      ctx.save()
      ctx.translate(b.x, b.y)
      // String
      ctx.beginPath()
      ctx.moveTo(0, b.radius * 1.12)
      ctx.quadraticCurveTo(Math.sin(b.swayPhase + performance.now() * 0.002) * 8, b.radius * 1.85, 0, b.radius * 2.55)
      ctx.strokeStyle = isLight ? 'rgba(100,116,139,0.42)' : 'rgba(255,255,255,0.28)'
      ctx.lineWidth = 1.4
      ctx.stroke()
      // Knot
      ctx.beginPath()
      ctx.moveTo(-4, b.radius * 1.16)
      ctx.lineTo(4, b.radius * 1.16)
      ctx.lineTo(0, b.radius * 1.02)
      ctx.closePath()
      ctx.fillStyle = b.color
      ctx.fill()
      // Balloon body
      ctx.beginPath()
      ctx.ellipse(0, 0, b.radius * 0.88, b.radius * 1.08, 0, 0, Math.PI * 2)
      ctx.fillStyle = b.color
      ctx.globalAlpha = isLight ? 0.88 : 0.78
      ctx.fill()
      // Specular gloss highlight
      ctx.beginPath()
      ctx.ellipse(-b.radius * 0.28, -b.radius * 0.34, b.radius * 0.2, b.radius * 0.36, -0.4, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(255,255,255,0.45)'
      ctx.fill()
      ctx.restore()
    }

    const tick = (now) => {
      const dt = Math.max(0.001, Math.min(0.05, (now - lastFrameRef.current) / 1000))
      lastFrameRef.current = now
      const elapsed = (now - startTimeRef.current) / 1000
      const { w: cw, h: ch } = sizeRef.current

      // Step physics for Buddy rigid body
      const bBody = bodyRef.current
      if (bBody) {
        const facing = bBody.facing
        const speed = Math.hypot(bBody.vx, bBody.vy)
        const events = stepBuddyPhysics(bBody, dt, {
          minX: 8,
          maxX: Math.max(12, cw - BUDDY_SIZE - 8),
          minY: 12,
          maxY: Math.max(40, ch - BUDDY_SIZE - 26),
          allowHorizontalBounce: true,
          speedScale: 1,
        })
        if (bBody.facing !== facing) setBuddyFacing(bBody.facing)
        for (const ev of events) {
          if (ev === 'wall_bounce' || ev === 'ceiling_bonk' || ev === 'land') {
            if (speed > 190) {
              particlesRef.current.push(...createSparkleBurst({
                originX: bBody.x + BUDDY_SIZE / 2,
                originY: bBody.y + BUDDY_SIZE / 2,
                count: 10,
              }))
            }
          }
          if (ev === 'impact_dizzy' || ev === 'impact_ko') {
            setBuddyState('dizzy')
            setBuddyExpression('dizzy')
            say('Whoa! Too much birthday spin!', 'dizzy', 'dizzy')
          } else if (ev === 'stun_recover') {
            setBuddyState('celebrate')
            setBuddyExpression('laugh')
            say('Phew! Still ready to party!', 'laugh', 'laugh')
          }
        }
        applyBuddyDom()
      }

      // Step canvas particles & buoyant balloons
      particlesRef.current = stepBirthdayParticles(particlesRef.current, dt, { height: ch })
      stepBalloons(balloonsRef.current, dt, { width: cw, height: ch, time: elapsed })

      if (ctx) {
        ctx.clearRect(0, 0, cw, ch)
        for (let i = 0; i < balloonsRef.current.length; i += 1) {
          drawBalloon(balloonsRef.current[i])
        }
      }
      if (fxCtx) {
        fxCtx.clearRect(0, 0, cw, ch)
        for (let i = 0; i < particlesRef.current.length; i += 1) {
          const p = particlesRef.current[i]
          fxCtx.save()
          fxCtx.globalAlpha = p.alpha
          if (p.kind === 'confetti') {
            fxCtx.translate(p.x, p.y)
            fxCtx.rotate(p.angle)
            fxCtx.scale(1, Math.max(0.25, Math.abs(Math.cos(p.flutterPhase))))
            fxCtx.fillStyle = p.color
            fxCtx.fillRect(-p.width / 2, -p.height / 2, p.width, p.height)
          } else if (p.kind === 'sparkle') {
            fxCtx.fillStyle = p.color
            fxCtx.beginPath()
            fxCtx.arc(p.x, p.y, p.radius, 0, Math.PI * 2)
            fxCtx.fill()
          } else if (p.kind === 'smoke') {
            fxCtx.fillStyle = p.color
            fxCtx.beginPath()
            fxCtx.arc(p.x, p.y, p.radius, 0, Math.PI * 2)
            fxCtx.fill()
          }
          fxCtx.restore()
        }
      }

      rafRef.current = requestAnimationFrame(tick)
    }

    rafRef.current = requestAnimationFrame(tick)
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
      rafRef.current = null
      window.removeEventListener('resize', resize)
    }
  }, [wishSession, copy, motionEnabled, isLight, applyBuddyDom, fireConfettiCannons, say])

  const handleStageClick = (e) => {
    if (!motionEnabled) return
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    for (let i = balloonsRef.current.length - 1; i >= 0; i -= 1) {
      const b = balloonsRef.current[i]
      if (b.popped) continue
      const dx = x - b.x
      const dy = y - b.y
      if (dx * dx + dy * dy <= (b.radius * 1.25) ** 2) {
        b.popped = true
        triggerHaptic('light')
        particlesRef.current.push(
          ...createSparkleBurst({ originX: b.x, originY: b.y, count: 16 }),
          ...createConfettiBurst({ originX: b.x, originY: b.y, count: 18, spreadRad: Math.PI * 2, powerMin: 120, powerMax: 300 }),
        )
        setTimeout(() => {
          b.popped = false
          b.y = sizeRef.current.h + b.radius + 40
          b.x = Math.max(b.radius + 14, Math.min(sizeRef.current.w - b.radius - 14, Math.random() * sizeRef.current.w))
        }, 2600)
        say('Pop! Nice catch!', 'laugh', 'laugh')
        break
      }
    }
  }

  const handleBlowCandles = () => {
    triggerHaptic('medium')
    const { w, h } = sizeRef.current
    if (candlesLit) {
      setCandlesLit(false)
      if (motionEnabled) {
        particlesRef.current.push(
          ...createCandleSmoke({ originX: w / 2, originY: h * 0.34, count: 18 }),
        )
      }
      fireConfettiCannons(1.45)
      if (bodyRef.current && motionEnabled) {
        launchJumpTo(bodyRef.current, buddyRestX(w, h), Math.max(24, h * 0.14), {
          arcHeight: 82,
          floorYAfter: Math.max(40, h - BUDDY_SIZE - 26),
          spin: true,
          crouchSec: 0.06,
        })
      }
      say(copy.buddyWishGranted, 'celebrate', 'love')
    } else {
      fireConfettiCannons(1.25)
      if (bodyRef.current && motionEnabled) {
        applyVerticalHop(bodyRef.current, -360)
      }
      say('More confetti coming right up!', 'celebrate', 'excited')
    }
  }

  const handleBuddyPointerDown = (e) => {
    e.stopPropagation()
    const body = bodyRef.current
    if (!body) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    dragRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      lastAt: performance.now(),
      vx: 0,
      vy: 0,
      moved: false,
      reversals: 0,
      prevSign: 0,
    }
    body.dragging = true
    body.onGround = false
    wakeFromStun(body)
    setBuddyState('drag')
    setBuddyExpression('curious')
  }

  const handleBuddyPointerMove = (e) => {
    const drag = dragRef.current
    const body = bodyRef.current
    if (!drag || !body || drag.id !== e.pointerId) return
    const now = performance.now()
    const dt = Math.max(0.008, (now - drag.lastAt) / 1000)
    const dx = e.clientX - drag.lastX
    const dy = e.clientY - drag.lastY
    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 6) {
      drag.moved = true
    }
    const sign = dx > 2 ? 1 : dx < -2 ? -1 : 0
    if (sign && drag.prevSign && sign !== drag.prevSign) drag.reversals += 1
    if (sign) drag.prevSign = sign
    drag.vx = drag.vx * 0.45 + (dx / dt) * 0.55
    drag.vy = drag.vy * 0.45 + (dy / dt) * 0.55
    drag.lastX = e.clientX
    drag.lastY = e.clientY
    drag.lastAt = now
    body.x = Math.max(8, Math.min(sizeRef.current.w - BUDDY_SIZE - 8, body.x + dx))
    body.y = Math.max(12, Math.min(sizeRef.current.h - BUDDY_SIZE - 16, body.y + dy))
    body.tiltDeg = Math.max(-22, Math.min(22, drag.vx * 0.025))
    applyBuddyDom()
  }

  const handleBuddyPointerUp = (e) => {
    const drag = dragRef.current
    const body = bodyRef.current
    if (!drag || !body || drag.id !== e.pointerId) return
    dragRef.current = null
    e.currentTarget.releasePointerCapture?.(e.pointerId)
    body.dragging = false

    if (!drag.moved) {
      tapCountRef.current += 1
      triggerHaptic('light')
      if (motionEnabled) {
        triggerSquash(body, 1.18, 0.84)
        applyVerticalHop(body, -340)
        particlesRef.current.push(...createSparkleBurst({
          originX: body.x + BUDDY_SIZE / 2,
          originY: body.y + BUDDY_SIZE / 2,
          count: 14,
        }))
      }
      const line = copy.buddyTapLines[tapCountRef.current % copy.buddyTapLines.length]
      say(line, tapCountRef.current % 2 === 0 ? 'laugh' : 'greet', 'happy')
      return
    }

    const shakeIntensity = Math.min(1, drag.reversals / 5)
    releaseToss(body, drag.vx * 0.9, drag.vy * 0.9, { shakeIntensity })
    const tossLine = copy.buddyTossLines[Math.floor(Math.random() * copy.buddyTossLines.length)]
    say(tossLine, 'celebrate', 'excited')
  }

  if (!wishSession || !copy) return null

  return (
    <div
      ref={stageRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={copy.headline}
      onClick={handleStageClick}
      className={`jdlx-bday-overlay fixed inset-0 z-[9999997] flex flex-col items-center justify-center overflow-hidden px-4 pt-[calc(4rem+env(safe-area-inset-top,0px))] pb-[max(8rem,env(safe-area-inset-bottom,0px))] ${
        isLight
          ? 'bg-gradient-to-b from-[#fffbeb]/98 via-[#fef9c3]/95 to-[#ffe4e6]/96 text-slate-900'
          : 'bg-gradient-to-b from-[#0b0a12]/98 via-[#12101a]/97 to-[#090a0c]/98 text-white'
      }`}
    >
      {/* Ambient celebratory glow */}
      <div
        aria-hidden="true"
        className={`jdlx-bday-glow pointer-events-none absolute left-1/2 top-[16%] h-80 w-80 rounded-full blur-3xl ${
          isLight ? 'bg-amber-300/45' : 'bg-amber-400/[0.18]'
        }`}
      />

      {/* Back physics canvas: buoyant swaying balloons */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-10 h-full w-full"
      />

      {/* Front physics canvas: confetti cannons, sparkles, and candle smoke */}
      <canvas
        ref={fxCanvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[25] h-full w-full"
      />

      {/* Dismiss button */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          dismiss()
        }}
        aria-label="Close birthday wish"
        className={`absolute right-4 top-[max(1rem,env(safe-area-inset-top,0px))] z-40 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border backdrop-blur-md transition-transform active:scale-90 ${
          isLight
            ? 'border-slate-200 bg-white/85 text-slate-700 hover:bg-white shadow-sm'
            : 'border-white/15 bg-white/[0.08] text-zinc-200 hover:bg-white/[0.14]'
        }`}
      >
        <X className="h-5 w-5" />
      </button>

      {/* Main Birthday Greeting Card */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`jdlx-bday-card relative z-20 flex max-h-full w-full max-w-[392px] flex-col items-center overflow-y-auto overscroll-contain rounded-[30px] border px-6 py-7 text-center [overflow-wrap:anywhere] backdrop-blur-xl ${
          isLight
            ? 'border-amber-200/90 bg-white/88 shadow-[0_30px_70px_-20px_rgba(245,158,11,0.34)]'
            : 'border-amber-400/25 bg-[#15141e]/82 shadow-[0_32px_80px_-20px_rgba(0,0,0,0.85)]'
        }`}
      >
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[10.5px] font-bold uppercase tracking-[0.14em] ${
          isLight
            ? 'border-amber-300 bg-amber-50 text-amber-800'
            : 'border-amber-400/35 bg-amber-400/12 text-amber-300'
        }`}>
          <Sparkles className="h-3.5 w-3.5" />
          <span>{copy.badge}</span>
        </span>

        {/* Interactive Cake */}
        <button
          type="button"
          onClick={handleBlowCandles}
          aria-label={candlesLit ? 'Blow out the birthday candles' : 'Launch more birthday confetti'}
          className="mt-2 cursor-pointer transition-transform duration-150 hover:scale-[1.04] active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded-2xl"
        >
          <BirthdayCakeSvg candlesLit={candlesLit} isLight={isLight} />
        </button>

        <h1 className={`mt-1 text-[27px] font-black leading-tight tracking-tight sm:text-[30px] ${
          isLight ? 'text-slate-900' : 'text-white'
        }`}>
          {copy.headline}
        </h1>

        <p className={`mt-2.5 text-[13.5px] leading-relaxed ${
          isLight ? 'text-slate-600' : 'text-zinc-300'
        }`}>
          {copy.message}
        </p>

        {wishSession.isLeapDayFallback && (
          <p className={`mt-2 text-[11px] font-semibold ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>
            Celebrating your leap-day birthday a day early today!
          </p>
        )}

        <div className="mt-5 flex w-full flex-col gap-2.5">
          <button
            type="button"
            onClick={handleBlowCandles}
            className="ui-btn ui-btn-primary min-h-[48px] w-full rounded-full text-[14.5px] font-bold shadow-[0_14px_30px_-10px_rgba(245,158,11,0.55)] touch-manipulation"
          >
            <Cake className="h-4 w-4" />
            <span>{candlesLit ? 'Make a Wish & Blow Candles' : 'Celebrate Again!'}</span>
          </button>

          <button
            type="button"
            onClick={dismiss}
            className={`min-h-[44px] w-full cursor-pointer rounded-full border text-[13.5px] font-semibold transition-all active:scale-[0.985] ${
              isLight
                ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                : 'border-white/12 bg-white/[0.06] text-zinc-200 hover:bg-white/[0.12]'
            }`}
          >
            Thank you, Buddy!
          </button>
        </div>

        <p className={`mt-3 text-[10.5px] font-medium ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
          {motionEnabled ? 'Tap balloons to pop · Toss Buddy around!' : 'Tap Buddy for another message!'}
        </p>
      </div>

      {/* Live speech bubble following real-physics Buddy */}
      {buddyLine && (
        <div
          ref={speechRef}
          key={lineTick}
          role="status"
          aria-live="polite"
          className={`jdlx-bday-speech pointer-events-none fixed z-30 w-max rounded-2xl border px-3.5 py-2 text-center text-[12px] font-semibold leading-snug shadow-lg backdrop-blur-md ${
            isLight
              ? 'border-amber-200 bg-white/95 text-slate-800'
              : 'border-amber-400/30 bg-[#1a1822]/94 text-amber-100'
          }`}
        >
          {buddyLine}
        </div>
      )}

      {/* Draggable, tossable, real-physics Buddy with party hat */}
      <button
        ref={buddyActorRef}
        type="button"
        onPointerDown={handleBuddyPointerDown}
        onPointerMove={handleBuddyPointerMove}
        onPointerUp={handleBuddyPointerUp}
        onPointerCancel={handleBuddyPointerUp}
        aria-label="JDLX Buddy celebrating your birthday. Tap or toss!"
        style={{ width: BUDDY_SIZE, height: BUDDY_SIZE, touchAction: 'none' }}
        className="fixed z-30 flex cursor-grab items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 active:cursor-grabbing"
      >
        <span ref={buddySquashRef} className="relative inline-flex items-center justify-center">
          <PartyHat />
          <JdlxBuddySvg
            state={buddyState}
            expression={buddyExpression}
            costumeId={prefs?.costumeId || 'classic_gold'}
            motionIntensity={effectiveMotion}
            facing={buddyFacing}
            size={BUDDY_SIZE}
            paused={!motionEnabled}
            decorative
          />
        </span>
      </button>
    </div>
  )
})

export default BirthdayWishModal
