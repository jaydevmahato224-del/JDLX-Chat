import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  MessageSquareHeart,
  Send,
  Sparkles,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import JdlxBuddySvg from './buddy/JdlxBuddySvg'
import { SheetGrabHandle } from './SwipeableConversationRow'
import { useBuddyPrefs } from '../buddy/useBuddyPrefs'
import { resolveBuddyExpression, resolveEffectiveMotion } from '../buddy/buddyEngine'
import {
  applyVerticalHop,
  clamp,
  createBuddyBody,
  launchJumpTo,
  releaseToss,
  stepBuddyPhysics,
  triggerSquash,
  wakeFromStun,
} from '../buddy/buddyPhysics'
import { useChatStore } from '../store/useChatStore'
import { apiFetch } from '../utils/apiFetch'
import { isCapacitorNative } from '../config'
import { copyTextToClipboard } from '../utils/clipboard'
import { triggerHaptic } from '../utils/haptics'
import { useAnimatedPresence, backdropMotionClass, sheetModalMotionClass } from '../hooks/useAnimatedPresence'
import { useDialogA11y } from '../hooks/useDialogA11y'
import {
  FEEDBACK_MAX_MESSAGE_LEN,
  FEEDBACK_MIN_MESSAGE_LEN,
  FEEDBACK_MOODS,
  FEEDBACK_QUICK_CHIPS,
  FEEDBACK_TOPICS,
  appendQuickChipText,
  buildFeedbackTicketPayload,
  confirmedFeedbackTicket,
  createFeedbackBurst,
  formatFeedbackError,
  getFeedbackMoodById,
  pickDefaultTopicForMood,
  pickFeedbackLine,
  stepFeedbackParticles,
  validateFeedbackDraft,
} from '../utils/feedbackHelpers'
import './feedback.css'

const BUDDY_SIZE = 58
const STAGE_HEIGHT = 112
const FLOOR_PAD_BOTTOM = 11

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  })
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (e) => setReduced(Boolean(e.matches))
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])
  return reduced
}

/**
 * Interactive, real-physics JDLX Buddy Feedback Sheet.
 * Persists directly to the existing authenticated support ticket endpoint
 * (`POST /api/chat/support/tickets`) so every submission is real, tracked,
 * and visible in Help & Support and the Admin Panel.
 */
const FeedbackModal = memo(function FeedbackModal({
  open = false,
  onClose,
  onOpenSupportTicket,
  sendingRef,
  isLight = false,
}) {
  const chatUserId = useChatStore((s) => s.chatUser?.id)
  const { prefs } = useBuddyPrefs(chatUserId)
  const prefersReduced = usePrefersReducedMotion()
  const effectiveMotion = resolveEffectiveMotion(prefs.motionIntensity, prefersReduced)
  const motionEnabled = effectiveMotion !== 'off'
  const showBuddy = Boolean(prefs.enabled)

  const presence = useAnimatedPresence(open, 230)
  const [moodId, setMoodId] = useState(null)
  const [topicId, setTopicId] = useState('idea')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submittedTicket, setSubmittedTicket] = useState(null)
  const [copiedTicket, setCopiedTicket] = useState(false)

  // Buddy stage presentation state (positions live in physics body + DOM refs)
  const [buddyPose, setBuddyPose] = useState('greet')
  const [buddyFacing, setBuddyFacing] = useState('right')
  const [speechText, setSpeechText] = useState(() => pickFeedbackLine('intro'))
  const [speechKey, setSpeechKey] = useState(0)

  const mountedRef = useRef(true)
  const scrollContainerRef = useRef(null)
  const stageRef = useRef(null)
  const canvasRef = useRef(null)
  const actorRef = useRef(null)
  const squashRef = useRef(null)
  const textareaRef = useRef(null)
  const bodyRef = useRef(null)
  const stageSizeRef = useRef({ w: 360, h: STAGE_HEIGHT })
  const particlesRef = useRef([])
  const rafRef = useRef(null)
  const lastFrameRef = useRef(0)
  const dragRef = useRef(null)
  const suppressClickRef = useRef(false)
  const lastLineRef = useRef('')
  const lastPoseRef = useRef('idle')
  const lastFacingRef = useRef('right')
  const reachedMinRef = useRef(false)
  const typingTimerRef = useRef(null)
  const localGuardRef = useRef(false)
  const submitGuardRef = sendingRef ?? localGuardRef
  const lastDraftUserIdRef = useRef(chatUserId)
  const activeUserIdRef = useRef(chatUserId)
  activeUserIdRef.current = chatUserId

  const safeClose = useCallback(() => {
    if (submitting) return
    onClose?.()
  }, [submitting, onClose])

  const dialogRef = useDialogA11y(open, safeClose, 'h2')

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current)
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  // Prevent unsent feedback drafts from leaking across account switches.
  useEffect(() => {
    if (String(lastDraftUserIdRef.current ?? '') === String(chatUserId ?? '')) return
    lastDraftUserIdRef.current = chatUserId
    setMoodId(null)
    setTopicId('idea')
    setMessage('')
    setError('')
    setSubmittedTicket(null)
    setCopiedTicket(false)
    reachedMinRef.current = false
  }, [chatUserId])

  // Bring the celebrating Buddy & confirmation ticket cleanly into view on submit.
  useEffect(() => {
    if (!submittedTicket || !scrollContainerRef.current) return
    scrollContainerRef.current.scrollTo?.({ top: 0, behavior: motionEnabled ? 'smooth' : 'auto' })
  }, [submittedTicket, motionEnabled])

  const speak = useCallback((text) => {
    if (!text) return
    lastLineRef.current = text
    setSpeechText(text)
    setSpeechKey((k) => k + 1)
  }, [])

  const speakFromPool = useCallback((poolKey) => {
    const line = pickFeedbackLine(poolKey, lastLineRef.current)
    speak(line)
  }, [speak])

  const getBounds = useCallback(() => {
    const { w, h } = stageSizeRef.current
    const floorY = Math.max(8, h - BUDDY_SIZE - FLOOR_PAD_BOTTOM)
    return {
      minX: 8,
      maxX: Math.max(12, w - BUDDY_SIZE - 8),
      minY: 6,
      maxY: floorY,
    }
  }, [])

  const applyBodyDom = useCallback(() => {
    const body = bodyRef.current
    const actor = actorRef.current
    const squash = squashRef.current
    if (!body || !actor) return
    actor.style.transform = `translate3d(${Math.round(body.x)}px, ${Math.round(body.y)}px, 0)`
    if (squash) {
      const rot = body.flipping ? body.spinDeg : body.tiltDeg
      squash.style.transformOrigin = body.flipping || body.stunState === 'fainted' ? 'center' : ''
      const identity = Math.abs(rot) < 0.05 && Math.abs(body.scaleX - 1) < 0.005 && Math.abs(body.scaleY - 1) < 0.005
      squash.style.transform = identity
        ? ''
        : `rotate(${rot.toFixed(2)}deg) scale(${body.scaleX.toFixed(3)}, ${body.scaleY.toFixed(3)})`
    }
  }, [])

  const drawParticles = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const { w, h } = stageSizeRef.current
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)

    const list = particlesRef.current
    for (let i = 0; i < list.length; i += 1) {
      const p = list[i]
      const alpha = Math.max(0, 1 - p.life / p.maxLife)
      ctx.save()
      ctx.globalAlpha = alpha
      ctx.translate(p.x, p.y)
      ctx.rotate((p.rot * Math.PI) / 180)
      ctx.fillStyle = p.color
      if (p.kind === 'heart') {
        const s = p.size * 0.65
        ctx.beginPath()
        ctx.moveTo(0, s * 0.5)
        ctx.bezierCurveTo(-s * 1.4, -s * 0.5, -s * 0.9, -s * 1.6, 0, -s * 0.55)
        ctx.bezierCurveTo(s * 0.9, -s * 1.6, s * 1.4, -s * 0.5, 0, s * 0.5)
        ctx.fill()
      } else if (p.kind === 'star') {
        const r = p.size * 0.72
        ctx.beginPath()
        for (let k = 0; k < 5; k += 1) {
          const outer = (Math.PI * 2 * k) / 5 - Math.PI / 2
          const inner = outer + Math.PI / 5
          if (k === 0) ctx.moveTo(Math.cos(outer) * r, Math.sin(outer) * r)
          else ctx.lineTo(Math.cos(outer) * r, Math.sin(outer) * r)
          ctx.lineTo(Math.cos(inner) * r * 0.44, Math.sin(inner) * r * 0.44)
        }
        ctx.closePath()
        ctx.fill()
      } else if (p.kind === 'dust') {
        ctx.fillStyle = isLight ? 'rgba(148,163,184,0.55)' : 'rgba(226,232,240,0.5)'
        ctx.beginPath()
        ctx.arc(0, 0, p.size * 0.55, 0, Math.PI * 2)
        ctx.fill()
      } else {
        ctx.fillRect(-p.size * 0.55, -p.size * 0.3, p.size * 1.1, p.size * 0.6)
      }
      ctx.restore()
    }
  }, [isLight])

  const startLoop = useCallback(() => {
    if (!motionEnabled) {
      applyBodyDom()
      particlesRef.current = []
      drawParticles()
      return
    }
    if (rafRef.current != null) return
    lastFrameRef.current = 0
    const tick = (now) => {
      if (!mountedRef.current) {
        rafRef.current = null
        return
      }
      if (lastFrameRef.current === 0) {
        lastFrameRef.current = now
        rafRef.current = requestAnimationFrame(tick)
        return
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameRef.current) / 1000))
      lastFrameRef.current = now

      const body = bodyRef.current
      let bodyMoving = false
      if (body && showBuddy) {
        const bounds = getBounds()
        const events = stepBuddyPhysics(body, dt, {
          ...bounds,
          allowHorizontalBounce: true,
        })
        if (events.includes('impact_ko')) {
          triggerHaptic('heavy')
          speakFromPool('fainted')
        } else if (events.includes('impact_dizzy') || events.includes('ceiling_bonk')) {
          triggerHaptic('medium')
          speakFromPool('shake')
        } else if (events.includes('land') && particlesRef.current.length < 36) {
          particlesRef.current.push(
            ...createFeedbackBurst('dust', body.x + BUDDY_SIZE / 2, body.y + BUDDY_SIZE - 4, 4)
          )
        }
        applyBodyDom()
        if (body.lastPose !== lastPoseRef.current) {
          lastPoseRef.current = body.lastPose
          if (['fainted', 'dizzy', 'ouch', 'drag', 'air', 'flip', 'run', 'walk', 'crouch', 'skid'].includes(body.lastPose)) {
            setBuddyPose(body.lastPose)
          }
        }
        if (body.facing !== lastFacingRef.current) {
          lastFacingRef.current = body.facing
          setBuddyFacing(body.facing)
        }
        bodyMoving = !body.atRest || body.dragging
      }

      if (particlesRef.current.length > 0) {
        particlesRef.current = stepFeedbackParticles(particlesRef.current, dt)
        drawParticles()
      }

      if (bodyMoving || particlesRef.current.length > 0) {
        rafRef.current = requestAnimationFrame(tick)
      } else {
        rafRef.current = null
        lastFrameRef.current = 0
      }
    }
    rafRef.current = requestAnimationFrame(tick)
  }, [motionEnabled, showBuddy, getBounds, applyBodyDom, drawParticles, speakFromPool])

  const emitBurst = useCallback((kind, count = 12) => {
    if (!motionEnabled) return
    const body = bodyRef.current
    const x = body ? body.x + BUDDY_SIZE / 2 : stageSizeRef.current.w / 2
    const y = body ? body.y + BUDDY_SIZE * 0.42 : stageSizeRef.current.h * 0.45
    particlesRef.current = [...particlesRef.current.slice(-28), ...createFeedbackBurst(kind, x, y, count)]
    startLoop()
  }, [motionEnabled, startLoop])

  // Reset form cleanly when reopening after a completed submission, and measure stage physics bounds.
  useLayoutEffect(() => {
    if (!open) return
    const measure = () => {
      const el = stageRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      if (rect.width > 40) {
        stageSizeRef.current = { w: Math.round(rect.width), h: STAGE_HEIGHT }
      }
    }
    measure()

    const bounds = getBounds()
    const restX = Math.round(clamp(bounds.minX + 12, bounds.minX, bounds.maxX))
    if (!bodyRef.current) {
      bodyRef.current = createBuddyBody({ x: restX, y: bounds.maxY, floorY: bounds.maxY })
    }
    const body = bodyRef.current
    body.floorY = bounds.maxY
    body.x = restX
    body.y = motionEnabled ? Math.max(bounds.minY, bounds.maxY - 38) : bounds.maxY
    body.vx = 0
    body.vy = 0
    body.stunState = 'none'
    body.stunTimer = 0
    body.flipping = false
    body.spinDeg = 0
    body.onGround = !motionEnabled
    setBuddyFacing('right')
    lastFacingRef.current = 'right'
    if (submittedTicket) {
      setMoodId(null)
      setTopicId('idea')
      setMessage('')
      setError('')
      setSubmittedTicket(null)
      setCopiedTicket(false)
      reachedMinRef.current = false
    }
    setBuddyPose('greet')
    speakFromPool('intro')
    applyBodyDom()
    if (motionEnabled && showBuddy) {
      launchJumpTo(body, restX, bounds.maxY, { arcHeight: 28, floorYAfter: bounds.maxY, crouchSec: 0 })
      startLoop()
    }

    const onResize = () => {
      measure()
      const b = getBounds()
      if (bodyRef.current) {
        bodyRef.current.floorY = b.maxY
        bodyRef.current.x = clamp(bodyRef.current.x, b.minX, b.maxX)
        if (bodyRef.current.onGround) bodyRef.current.y = b.maxY
        applyBodyDom()
      }
      drawParticles()
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  // Pointer drag/toss physics on Buddy inside the feedback stage!
  const handleBuddyPointerDown = useCallback((e) => {
    if (!showBuddy || dragRef.current || e.isPrimary === false || (e.button !== undefined && e.button !== 0)) return
    e.stopPropagation()
    const body = bodyRef.current
    if (!body) return
    suppressClickRef.current = false
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      lastT: performance.now(),
      vx: 0,
      vy: 0,
      lastSignX: 0,
      shakeCount: 0,
      engaged: false,
      offsetX: e.clientX - body.x,
      offsetY: e.clientY - body.y,
    }
    try { e.currentTarget.setPointerCapture?.(e.pointerId) } catch { dragRef.current = null }
  }, [showBuddy])

  const handleBuddyPointerMove = useCallback((e) => {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    const body = bodyRef.current
    if (!body || !motionEnabled) return
    if (!d.engaged) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 6) return
      d.engaged = true
      suppressClickRef.current = true
      body.dragging = true
      body.flipping = false
      body.onGround = false
      triggerHaptic('light')
      startLoop()
    }
    const now = performance.now()
    const dt = Math.max(0.008, (now - d.lastT) / 1000)
    const dx = e.clientX - d.lastX
    const dy = e.clientY - d.lastY
    d.vx = d.vx * 0.45 + (dx / dt) * 0.55
    d.vy = d.vy * 0.45 + (dy / dt) * 0.55
    if (Math.abs(dx) > 4) {
      const sign = Math.sign(dx)
      if (d.lastSignX && sign !== d.lastSignX) d.shakeCount += 1
      d.lastSignX = sign
    }
    d.lastX = e.clientX
    d.lastY = e.clientY
    d.lastT = now
    const bounds = getBounds()
    body.x = clamp(e.clientX - d.offsetX, bounds.minX - 6, bounds.maxX + 6)
    body.y = clamp(e.clientY - d.offsetY, bounds.minY, bounds.maxY)
    body.vx = d.vx
    body.vy = d.vy
    applyBodyDom()
  }, [motionEnabled, getBounds, applyBodyDom, startLoop])

  const finishBuddyDrag = useCallback((e) => {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    dragRef.current = null
    if (!d.engaged) return
    const body = bodyRef.current
    if (!body) return
    const bounds = getBounds()
    const shakeIntensity = d.shakeCount >= 4 ? Math.min(1, d.shakeCount / 5) : 0
    releaseToss(body, d.vx * 0.9, d.vy * 0.9, bounds.maxY, {
      shakeIntensity,
      userThrew: Math.hypot(d.vx, d.vy) > 220 || shakeIntensity >= 0.7,
    })
    if (shakeIntensity >= 0.7) speakFromPool('shake')
    startLoop()
  }, [getBounds, startLoop, speakFromPool])

  const handleBuddyTap = useCallback(() => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    triggerHaptic('light')
    const body = bodyRef.current
    if (body) {
      if (body.stunState !== 'none') {
        wakeFromStun(body, { hopImpulse: -195 })
        setBuddyPose('laugh')
        emitBurst('star', 8)
        speak('Phew… I’m okay! Let’s send that feedback!')
        startLoop()
        return
      }
      if (motionEnabled) {
        applyVerticalHop(body, -205)
        triggerSquash(body, 0.86, 1.18)
        startLoop()
      }
    }
    setBuddyPose('greet')
    speakFromPool('tap')
    emitBurst('star', 6)
  }, [motionEnabled, emitBurst, speak, speakFromPool, startLoop])

  const handleSelectMood = useCallback((mood) => {
    triggerHaptic('light')
    setMoodId(mood.id)
    setTopicId(pickDefaultTopicForMood(mood.id))
    setError('')
    setBuddyPose(mood.buddyState)
    speak(mood.line)
    const body = bodyRef.current
    if (motionEnabled && body && !body.dragging) {
      if (body.stunState !== 'none') wakeFromStun(body, { hopImpulse: -160 })
      const bounds = getBounds()
      const idx = FEEDBACK_MOODS.findIndex((m) => m.id === mood.id)
      const targetRatio = 0.08 + (idx / Math.max(1, FEEDBACK_MOODS.length - 1)) * 0.24
      const targetX = Math.round(clamp(bounds.minX + (bounds.maxX - bounds.minX) * targetRatio, bounds.minX, bounds.maxX))
      if (mood.id === 'loved') {
        launchJumpTo(body, targetX, bounds.maxY, { arcHeight: 38, floorYAfter: bounds.maxY, spin: true, crouchSec: 0.05 })
        emitBurst('heart', 10)
      } else if (mood.id === 'good') {
        launchJumpTo(body, targetX, bounds.maxY, { arcHeight: 30, floorYAfter: bounds.maxY, crouchSec: 0.05 })
        emitBurst('star', 8)
      } else if (mood.id === 'buggy') {
        applyVerticalHop(body, -165)
        triggerSquash(body, 1.22, 0.8)
      } else {
        launchJumpTo(body, targetX, bounds.maxY, { arcHeight: 18, floorYAfter: bounds.maxY, crouchSec: 0.04 })
      }
      startLoop()
    }
  }, [motionEnabled, getBounds, emitBurst, speak, startLoop])

  const handleMessageChange = useCallback((nextValue) => {
    const clamped = String(nextValue || '').slice(0, FEEDBACK_MAX_MESSAGE_LEN)
    setMessage(clamped)
    if (error) setError('')
    const trimmedLen = clamped.trim().length
    if (trimmedLen >= FEEDBACK_MIN_MESSAGE_LEN && !reachedMinRef.current) {
      reachedMinRef.current = true
      if (moodId && !submitting) {
        setBuddyPose('greet')
        speakFromPool('ready')
        const body = bodyRef.current
        if (motionEnabled && body && !body.dragging && body.onGround) {
          applyVerticalHop(body, -135)
          emitBurst('star', 5)
          startLoop()
        }
      }
    } else if (trimmedLen === 0) {
      reachedMinRef.current = false
    } else if (trimmedLen > 0 && !submitting) {
      setBuddyPose('inspect_type')
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current)
      typingTimerRef.current = setTimeout(() => {
        typingTimerRef.current = null
        if (!mountedRef.current || submitting) return
        const mood = getFeedbackMoodById(moodId)
        setBuddyPose(mood ? mood.buddyState : 'think')
      }, 1400)
    }
  }, [error, moodId, submitting, motionEnabled, emitBurst, speakFromPool, startLoop])

  const handleQuickChip = useCallback((chip) => {
    triggerHaptic('light')
    const next = appendQuickChipText(message, chip)
    handleMessageChange(next)
    textareaRef.current?.focus?.()
  }, [message, handleMessageChange])

  const handleSubmit = useCallback(async (e) => {
    e?.preventDefault?.()
    if (submitGuardRef.current || submitting) return
    const check = validateFeedbackDraft({ moodId, message })
    if (!check.ok) {
      setError(check.error)
      setBuddyPose('ouch')
      speak(check.error)
      const body = bodyRef.current
      if (motionEnabled && body && !body.dragging && body.onGround) {
        applyVerticalHop(body, -135)
        startLoop()
      }
      if (check.field === 'message') textareaRef.current?.focus?.()
      return
    }

    submitGuardRef.current = true
    setSubmitting(true)
    setError('')
    setBuddyPose('think')
    speakFromPool('sending')
    const originUserId = activeUserIdRef.current
    const payload = buildFeedbackTicketPayload({
      moodId,
      topicId,
      message,
      deviceLabel: isCapacitorNative() ? 'Android app' : 'Web browser',
    })

    try {
      const res = await apiFetch('/chat/support/tickets', {
        method: 'POST',
        body: JSON.stringify(payload),
        timeoutMs: 20000,
      })
      const json = await res.json().catch(() => ({}))
      if (!mountedRef.current || String(activeUserIdRef.current) !== String(originUserId)) return
      if (!res.ok) {
        const msg = formatFeedbackError(
          new Error(json?.error || json?.message || ''),
          { status: res.status }
        )
        throw Object.assign(new Error(msg), { httpStatus: res.status })
      }
      setSubmittedTicket(confirmedFeedbackTicket(json))
      setBuddyPose('celebrate')
      speakFromPool('sent')
      triggerHaptic('medium')
      const body = bodyRef.current
      if (motionEnabled && body && !body.dragging) {
        if (body.stunState !== 'none') wakeFromStun(body, { hopImpulse: -210 })
        applyVerticalHop(body, -245, { spin: true })
        startLoop()
      }
      emitBurst('celebrate', 22)
    } catch (err) {
      if (!mountedRef.current || String(activeUserIdRef.current) !== String(originUserId)) return
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false
      const isTimeout = err?.isTimeout || err?.name === 'TimeoutError' || err?.name === 'AbortError'
      const friendlyMsg = formatFeedbackError(err, { isOffline, isTimeout })
      setError(friendlyMsg)
      setBuddyPose('ouch')
      speakFromPool('error')
      triggerHaptic('light')
      const body = bodyRef.current
      if (motionEnabled && body && !body.dragging && body.onGround) {
        applyVerticalHop(body, -135)
        startLoop()
      }
    } finally {
      submitGuardRef.current = false
      if (mountedRef.current) setSubmitting(false)
    }
  }, [submitting, submitGuardRef, moodId, topicId, message, motionEnabled, emitBurst, speak, speakFromPool, startLoop])

  const handleCopyTicket = useCallback(async () => {
    const num = submittedTicket?.ticket_number
    if (!num) return
    const ok = await copyTextToClipboard(num)
    if (ok) {
      setCopiedTicket(true)
      triggerHaptic('light')
      toast.success('Ticket number copied')
      setTimeout(() => { if (mountedRef.current) setCopiedTicket(false) }, 1800)
    }
  }, [submittedTicket?.ticket_number])

  const quickChips = useMemo(() => (moodId ? FEEDBACK_QUICK_CHIPS[moodId] || [] : []), [moodId])
  const selectedMood = useMemo(() => getFeedbackMoodById(moodId), [moodId])
  const buddyExpression = useMemo(() => resolveBuddyExpression({
    state: buddyPose,
    reaction: buddyPose === 'greet' ? 'wink' : null,
  }), [buddyPose])

  if (!presence.mounted) return null

  const trimmedLen = message.trim().length
  const surfaceClass = isLight
    ? 'bg-white text-slate-900 border-slate-200/90 shadow-2xl shadow-slate-900/15'
    : 'bg-[#111318] text-white border-white/[0.09] shadow-2xl shadow-black/80'

  return (
    <div
      className={`fixed inset-0 z-[140] flex items-end justify-center sm:items-center sm:p-4 bg-black/65 backdrop-blur-[3px] ${backdropMotionClass(presence.isClosing)}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) safeClose()
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="jdlx-feedback-title"
        tabIndex={-1}
        className={`relative flex max-h-[92dvh] w-full max-w-[440px] flex-col overflow-hidden rounded-t-[28px] border sm:rounded-[28px] ${surfaceClass} ${sheetModalMotionClass(presence.isClosing)}`}
      >
        <SheetGrabHandle onDismiss={safeClose} breakpoint="sm" />

        {/* Header */}
        <header className="flex items-center justify-between gap-3 px-5 pb-2 pt-2 sm:pt-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl border ${
              isLight
                ? 'border-amber-200 bg-amber-50 text-amber-600'
                : 'border-amber-400/25 bg-amber-400/10 text-amber-300'
            }`}>
              <MessageSquareHeart className="h-[18px] w-[18px]" />
            </span>
            <div className="min-w-0">
              <h2 id="jdlx-feedback-title" tabIndex={-1} className="truncate text-[15px] font-bold tracking-[-0.015em]">
                Send Feedback
              </h2>
              <p className={`truncate text-[11px] font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                Quick note to the JDLX team
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={safeClose}
            aria-label="Close feedback"
            className={`flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors disabled:opacity-40 ${
              isLight ? 'text-slate-500 hover:bg-slate-100 hover:text-slate-900' : 'text-zinc-400 hover:bg-white/10 hover:text-white'
            }`}
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Scrollable Content */}
        <div
          ref={scrollContainerRef}
          className="overflow-y-auto overscroll-contain px-5 pb-[max(1.25rem,env(safe-area-inset-bottom,1.25rem))] pt-1 space-y-4"
        >
          {/* Interactive Real-Physics Buddy Stage */}
          {showBuddy && (
            <div
              ref={stageRef}
              data-theme={isLight ? 'light' : 'dark'}
              data-mood={moodId || 'none'}
              data-sent={submittedTicket ? 'true' : undefined}
              style={{ height: STAGE_HEIGHT }}
              className={`jdlx-fb-stage rounded-2xl border ${
                isLight
                  ? 'border-amber-200/75 bg-gradient-to-b from-amber-50/85 via-white to-slate-50/70'
                  : 'border-white/[0.07] bg-gradient-to-b from-[#1a1c24] via-[#13161d] to-[#0f1116]'
              }`}
            >
              <div className="jdlx-fb-stage-glow" aria-hidden="true" />
              <canvas ref={canvasRef} className="jdlx-fb-canvas" aria-hidden="true" />
              <div className="jdlx-fb-floor" aria-hidden="true" />

              <button
                ref={actorRef}
                type="button"
                aria-label="Play with JDLX Buddy"
                title="Tap or drag Buddy!"
                onClick={handleBuddyTap}
                onPointerDown={handleBuddyPointerDown}
                onPointerMove={handleBuddyPointerMove}
                onPointerUp={finishBuddyDrag}
                onPointerCancel={finishBuddyDrag}
                onLostPointerCapture={finishBuddyDrag}
                className="jdlx-fb-actor focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 rounded-full"
                style={{ width: BUDDY_SIZE, height: BUDDY_SIZE }}
              >
                <span ref={squashRef} className="jdlx-fb-squash" style={{ width: BUDDY_SIZE, height: BUDDY_SIZE }}>
                  <JdlxBuddySvg
                    state={buddyPose}
                    expression={buddyExpression}
                    costumeId={prefs.costumeId}
                    motionIntensity={effectiveMotion}
                    facing={buddyFacing}
                    size={BUDDY_SIZE}
                    paused={!motionEnabled}
                  />
                </span>
              </button>

              {/* Dynamic Buddy Speech Bubble */}
              <div
                key={speechKey}
                role="status"
                aria-live="polite"
                className={`jdlx-fb-speech jdlx-fb-speech-pop pointer-events-none absolute right-3 top-3 left-[88px] rounded-2xl border px-3 py-2 text-[11.5px] font-semibold leading-snug shadow-sm ${
                  isLight
                    ? 'border-amber-200/90 bg-white/95 text-slate-800'
                    : 'border-amber-400/25 bg-[#191d25]/95 text-amber-100'
                }`}
              >
                {speechText}
              </div>
            </div>
          )}

          {submittedTicket ? (
            <div className="jdlx-fb-success-in space-y-4 py-2 text-center">
              <div className={`jdlx-fb-check-pop mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border ${
                isLight
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-600'
                  : 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300'
              }`}>
                <CheckCircle2 className="h-6 w-6" />
              </div>

              <div className="space-y-1">
                <h3 className="text-[16px] font-bold tracking-tight">Thank you! Feedback received</h3>
                <p className={`text-[12px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                  Your note is saved safely with our team. We really appreciate you helping improve JDLX Chat.
                </p>
              </div>

              {submittedTicket?.ticket_number && (
                <div className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-[11.5px] font-mono font-bold ${
                  isLight
                    ? 'border-slate-200 bg-slate-50 text-slate-800'
                    : 'border-white/10 bg-white/[0.05] text-amber-300'
                }`}>
                  <span>{submittedTicket.ticket_number}</span>
                  <button
                    type="button"
                    onClick={handleCopyTicket}
                    aria-label="Copy ticket number"
                    className={`cursor-pointer rounded-full p-1 transition-colors ${
                      isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-white/10 text-zinc-300'
                    }`}
                  >
                    {copiedTicket ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                {onOpenSupportTicket && (
                  <button
                    type="button"
                    onClick={() => onOpenSupportTicket(submittedTicket?.id)}
                    className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-2xl border px-4 py-2.5 text-xs font-bold transition-colors active:scale-[0.98] ${
                      isLight
                        ? 'border-slate-200 bg-slate-100 text-slate-800 hover:bg-slate-200/80'
                        : 'border-white/10 bg-white/[0.06] text-zinc-100 hover:bg-white/[0.1]'
                    }`}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>View in Support</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={safeClose}
                  className="flex-1 cursor-pointer rounded-2xl bg-amber-400 px-4 py-2.5 text-xs font-black text-[#171204] transition-transform hover:bg-amber-300 active:scale-[0.98]"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} aria-busy={submitting} className="space-y-4">
              {/* Step 1: Cute Mood Picker */}
              <div className="space-y-2">
                <span className={`block text-[11px] font-bold uppercase tracking-wider ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  How&apos;s your experience?
                </span>
                <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Experience rating">
                  {FEEDBACK_MOODS.map((mood) => {
                    const active = moodId === mood.id
                    return (
                      <button
                        key={mood.id}
                        disabled={submitting}
                        type="button"
                        aria-pressed={active}
                        onClick={() => handleSelectMood(mood)}
                        className={`jdlx-fb-mood-btn flex cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border px-1 py-2.5 text-center ${
                          active
                            ? isLight
                              ? 'border-amber-400 bg-amber-50 text-amber-900 shadow-sm shadow-amber-200/60'
                              : 'border-amber-400/60 bg-amber-400/[0.14] text-amber-200 shadow-sm shadow-amber-500/15'
                            : isLight
                              ? 'border-slate-200/80 bg-slate-50/80 text-slate-600 hover:bg-slate-100'
                              : 'border-white/[0.06] bg-white/[0.03] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200'
                        }`}
                      >
                        <span className="jdlx-fb-mood-emoji text-[22px] leading-none" aria-hidden="true">
                          {mood.emoji}
                        </span>
                        <span className="truncate text-[9.5px] font-bold leading-tight">
                          {mood.label}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Step 2: Topic Pills */}
              <div className="space-y-2">
                <span className={`block text-[11px] font-bold uppercase tracking-wider ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  Topic
                </span>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Feedback topic">
                  {FEEDBACK_TOPICS.map((t) => {
                    const active = topicId === t.id
                    return (
                      <button
                        key={t.id}
                        disabled={submitting}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          triggerHaptic('light')
                          setTopicId(t.id)
                        }}
                        className={`cursor-pointer rounded-full border px-3 py-1.5 text-[11px] font-bold transition-all active:scale-95 ${
                          active
                            ? isLight
                              ? 'border-[#101828] bg-[#101828] text-white'
                              : 'border-amber-400/45 bg-amber-400/[0.16] text-amber-200'
                            : isLight
                              ? 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                              : 'border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-200'
                        }`}
                      >
                        {t.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Step 3: Note + Mood-aware Quick Chips */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="jdlx-feedback-note"
                    className={`text-[11px] font-bold uppercase tracking-wider ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}
                  >
                    Tell us more
                  </label>
                  <span className={`text-[10.5px] font-medium tabular-nums ${
                    trimmedLen > FEEDBACK_MAX_MESSAGE_LEN - 80
                      ? 'text-amber-500'
                      : isLight ? 'text-slate-400' : 'text-zinc-500'
                  }`}>
                    {trimmedLen}/{FEEDBACK_MAX_MESSAGE_LEN}
                  </span>
                </div>

                {quickChips.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {quickChips.map((chip) => (
                      <button
                        key={chip}
                        disabled={submitting}
                        type="button"
                        onClick={() => handleQuickChip(chip)}
                        className={`inline-flex cursor-pointer items-center gap-1 rounded-full border border-dashed px-2.5 py-1 text-[10.5px] font-semibold transition-colors active:scale-95 ${
                          isLight
                            ? 'border-amber-300 bg-amber-50/70 text-amber-800 hover:bg-amber-100'
                            : 'border-amber-400/30 bg-amber-400/[0.06] text-amber-200/90 hover:bg-amber-400/[0.12]'
                        }`}
                      >
                        <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                        <span>{chip}</span>
                      </button>
                    ))}
                  </div>
                )}

                <textarea
                  ref={textareaRef}
                  id="jdlx-feedback-note"
                  disabled={submitting}
                  rows={3}
                  value={message}
                  maxLength={FEEDBACK_MAX_MESSAGE_LEN}
                  onChange={(e) => handleMessageChange(e.target.value)}
                  placeholder={selectedMood ? `Share what felt ${selectedMood.label.toLowerCase()}…` : 'Write your suggestion, idea, or bug here…'}
                  className={`w-full resize-none rounded-2xl border px-3.5 py-2.5 text-[13px] leading-relaxed transition-colors focus:outline-none ${
                    isLight
                      ? 'border-slate-200 bg-slate-50/80 text-slate-900 placeholder:text-slate-400 focus:border-amber-400 focus:bg-white focus:ring-2 focus:ring-amber-400/15'
                      : 'border-white/[0.09] bg-[#161920] text-white placeholder:text-zinc-500 focus:border-amber-400/45 focus:ring-2 focus:ring-amber-400/15'
                  }`}
                />

                {error && (
                  <p role="alert" className={`rounded-xl border px-3 py-2 text-[11.5px] font-semibold leading-snug ${
                    isLight
                      ? 'border-rose-200 bg-rose-50 text-rose-700'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                  }`}>
                    {error}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-amber-400 px-4 py-3 text-[13px] font-black text-[#171204] shadow-[0_8px_20px_-8px_rgba(250,204,21,0.55)] transition-all hover:bg-amber-300 active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-65"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Sending…</span>
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" />
                    <span>Send Feedback</span>
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      </section>
    </div>
  )
})

export default FeedbackModal
