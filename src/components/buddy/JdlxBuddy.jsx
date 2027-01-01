import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import JdlxBuddySvg from './JdlxBuddySvg'
import { useVibeCatalogueState, vibePlayer } from '../../vibe/useVibePlayerStore'
import { isCapacitorNative } from '../../config'
import { collectVisibleBubbles, oncePerFrame, watchBuddyVisibility } from '../../buddy/buddyRuntime'
import { triggerHaptic } from '../../utils/haptics'
import { BUDDY_TOUCH_LINES } from '../../buddy/buddyManifest'
import {
  BUDDY_TIMINGS,
  buddyFloorY,
  buddyPlayBottom,
  buddyPopupBounds,
  buddySpeechPlacement,
  clampTooltipLeft,
  computeNextHint,
  computeSafeRoamBounds,
  createBuddyErrorTracker,
  findDropBubblePerch,
  pickBuddyLine,
  pickBuddyRoomEntry,
  pickChatBubblePerch,
  pickNextRoamX,
  pickTapReaction,
  pickTypingComposerAntic,
  resolveBuddyAccessories,
  resolveBuddyExpression,
  resolveBuddyState,
  resolveEffectiveMotion,
} from '../../buddy/buddyEngine'
import {
  TRICK_KINDS,
  applyVerticalHop,
  clamp,
  createBuddyBody,
  launchJumpTo,
  releaseToss,
  startMoveTo,
  stepBuddyPhysics,
  triggerSquash,
  wakeFromStun,
} from '../../buddy/buddyPhysics'
import {
  classifySearchCategory,
  collectBuddySurfaces,
  computeAvatarClipBottom,
  computeProfilePerchSpot,
  computeProfileSurfaceSeat,
  computeSearchScanX,
  computeSurfacePerchSeat,
  computeTargetAwareTooltip,
  computeTargetHighlightBox,
  computeVibeSeekSeat,
  computeVibeSheetSeat,
  computeYouTubePopupSeat,
  doesBoxOverlapRect,
  findDropSurfacePerch,
  findDropYouTubePopupPerch,
  findHintTarget,
  findProfileDropSpot,
  findVibeSheetDropSpot,
  getElementClipBounds,
  getProfileSurfaceLinePool,
  getSearchContainerElement,
  getVibeSheetLinePool,
  getYouTubePopupObstacle,
  isElementVisibleForBuddy,
  isSearchInputElement,
  isVibeSeekBarVisible,
  measureProfileMetaRight,
  pickAutonomousSurface,
  pickClearRoamX,
  readSeekBarProgress,
  resolveProfileFieldFocus,
  resolveScrollContainer,
} from '../../buddy/buddySurfaces'

// Unified buddy size everywhere — same as the login page (56 desktop / 46 mobile).
const DESKTOP_SPRITE_PX = 56
const MOBILE_SPRITE_PX = 46
const CHAT_ROOM_SPRITE_PX = 56
const CHAT_ROOM_MOBILE_SPRITE_PX = 46
const VIBE_SPRITE_PX = 56
const VIBE_MOBILE_SPRITE_PX = 46
const PAGE_SPRITE_PX = 56
const LOGIN_DESKTOP_SPRITE_PX = 56
const LOGIN_MOBILE_SPRITE_PX = 46
const MAX_PARTICLES = 14
const MAX_RINGS = 3
const EMPTY_SIGNALS = Object.freeze({})

function readViewportMetrics() {
  if (typeof window === 'undefined') return { w: 390, h: 844, top: 0, left: 0 }
  const vv = window.visualViewport
  return {
    w: Math.round(vv?.width || window.innerWidth || 390),
    h: Math.round(vv?.height || window.innerHeight || 844),
    top: Math.round(vv?.offsetTop || 0),
    left: Math.round(vv?.offsetLeft || 0),
  }
}
const VIBE_ROUTINES = ['vibe', 'vibe_chill', 'vibe_dj', 'vibe_wave', 'vibe_shuffle', 'vibe_spin']
const VIBE_STAGE_STATES = ['vibe', 'vibe_chill', 'vibe_dj', 'vibe_wave']
const CHAT_ROOM_POSES = ['sit_perch', 'peek', 'think', 'laugh', 'greet', 'idle']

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

function usePageVisible(native) {
  const [visible, setVisible] = useState(() => {
    if (typeof document === 'undefined') return true
    return document.visibilityState !== 'hidden'
  })
  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    return watchBuddyVisibility(document, setVisible, native ? () => import('@capacitor/app') : null)
  }, [native])
  return visible
}

function findBubbleElement(container, bubbleId) {
  if (!container || !bubbleId) return null
  const id = String(bubbleId)
  const bubble = container.ownerDocument.getElementById('msg-' + id)
  if (bubble?.dataset.messageId === id && container.contains(bubble)) return bubble
  return container.querySelector('[data-message-bubble="true"][data-message-id="' + CSS.escape(id) + '"]')
}

function roomEntry(container, rect, size, animate) {
  const obstacles = collectVisibleBubbles(container, rect).map(b => b.rect)
  const ytObstacle = container?.ownerDocument ? getYouTubePopupObstacle(container.ownerDocument, readViewportMetrics(), rect.bottom) : null
  if (ytObstacle) obstacles.push(ytObstacle.activeRect)
  const disc = container?.parentElement?.querySelector('.vcd-slot[data-placement="floating"] .vcd-toggle')
  const preferRight = animate && Math.random() < 0.5
  const preferHeader = !animate || Math.random() < 0.5
  return pickBuddyRoomEntry(rect, size, obstacles, preferRight, preferHeader, Boolean(disc))
}

/**
 * Production-ready, context-aware, real-physics JDLX Buddy companion.
 *
 * - Grab & slam above the bottom controls: velocity-scaled bounces off left/right
 *   walls, ceiling, and floor; rapid shake triggers dizzy spin; hard slams cause
 *   orbiting-stars dizziness (`chakkar`) or sideways fainting KO (`behos`) with
 *   funny Hinglish recovery lines!
 * - Inside an open Chat Room: perches cleanly on top of visible message bubble
 *   edges (scroll-synced directly via DOM without React re-renders), reacts to
 *   sent/received messages, gives expressions (`sit_perch`, `peek`, `think`,
 *   `laugh`), and paces thoughtfully above the composer bar.
 * - On Chat List / Vibe / Login / About / Support / Quiet pages: keeps all
 *   header peeking, hands-behind-back `think_walk`, Vibe headphones/dance, and
 *   safe bottom-ledge behavior.
 */
function JdlxBuddy({
  prefs,
  onDismissHint,
  onMarkHintSeen,
  onHintAction = null,
  isLight = false,
  pageMode: pageModeProp = null,
  isVibeRoute = false,
  isWideViewport = false,
  suppressed = false,
  keyboardOpen = false,
  anchorRef = null,
  headerRef = null,
  headerLeftEndRef = null,
  headerRightStartRef = null,
  messagesContainerRef = null,
  composerRef = null,
  hasActiveRoom = false,
  roomId = null,
  lastMessageMeta = null,
  sendStatusMeta = null,
  signals = EMPTY_SIGNALS,
  adSpacerPx = 0,
  bottomNavVisible = false,
  profileOpen = false,
  profileTab = 'profile',
}) {
  const pageMode = pageModeProp || (isVibeRoute ? 'vibe' : 'chat')
  const isChatMode = pageMode === 'chat'
  const isVibeMode = pageMode === 'vibe'
  const isLoginMode = pageMode === 'login'
  const isQuietMode = pageMode === 'quiet'
  const isBottomLedgeMode = isVibeMode || isLoginMode || pageMode === 'about' || pageMode === 'support' || pageMode === 'info' || isQuietMode
  const chatRoomActive = Boolean(isChatMode && hasActiveRoom && messagesContainerRef)
  const activeRoomKey = chatRoomActive ? String(roomId) : null

  const native = isCapacitorNative()
  const lightEffects = native && (navigator.deviceMemory <= 2 || navigator.hardwareConcurrency <= 4)
  const prefersReducedMotion = usePrefersReducedMotion()
  const pageVisible = usePageVisible(native)
  const { status: vibeStatus, currentTrack, queue, sheetOpen: vibeSheetRawOpen } = useVibeCatalogueState()
  const vibeTrackId = currentTrack?.id ?? null
  const vibeSheetOpen = Boolean(vibeSheetRawOpen && currentTrack && !profileOpen && !isQuietMode && !isLoginMode)
  const isYouTubePopupWatch = Boolean(currentTrack?.playback_provider === 'youtube' && !vibeSheetOpen && !profileOpen && !isQuietMode && !isLoginMode)
  const vibeAudioDock = isVibeMode && Boolean(currentTrack ? currentTrack.playback_provider !== 'youtube' : queue?.length)

  const enabled = Boolean(prefs?.enabled)
  const effectiveMotion = resolveEffectiveMotion(prefs?.motionIntensity, prefersReducedMotion)
  const motionEnabled = effectiveMotion !== 'off'
  const speedScale = effectiveMotion === 'calm' ? 0.72 : effectiveMotion === 'lively' ? 1.24 : 1
  const vibeEnabled = Boolean(prefs?.vibeIntegration)
  const hintsEnabled = Boolean(prefs?.hintsEnabled)
  const roamingEnabled = Boolean(prefs?.roamingEnabled)

  const spriteSize = isVibeMode
    ? (isWideViewport ? VIBE_SPRITE_PX : VIBE_MOBILE_SPRITE_PX)
    : isLoginMode
      ? (isWideViewport ? LOGIN_DESKTOP_SPRITE_PX : LOGIN_MOBILE_SPRITE_PX)
      : isBottomLedgeMode
        ? (isWideViewport ? PAGE_SPRITE_PX : MOBILE_SPRITE_PX)
        : chatRoomActive
          ? (isWideViewport ? CHAT_ROOM_SPRITE_PX : CHAT_ROOM_MOBILE_SPRITE_PX)
          : isWideViewport
            ? DESKTOP_SPRITE_PX
            : MOBILE_SPRITE_PX

  const [personaPose, setPersonaPose] = useState(() => (
    isQuietMode ? 'sit_perch' : isVibeMode ? 'idle' : 'peek'
  ))
  const [isAsleep, setIsAsleep] = useState(false)
  const [isIdleNudgeReady, setIsIdleNudgeReady] = useState(false)
  const [celebrating, setCelebrating] = useState(false)
  const [reaction, setReaction] = useState(null)
  const [touchBubble, setTouchBubble] = useState(null)
  const [activeHint, setActiveHint] = useState(null)
  const [vibeSlowBuffering, setVibeSlowBuffering] = useState(false)
  const [vibeRoutine, setVibeRoutine] = useState('vibe')
  const [repeatedErrorCount, setRepeatedErrorCount] = useState(0)

  const [physicsPose, setPhysicsPose] = useState('idle')
  const [facing, setFacing] = useState('right')
  const [onShelf, setOnShelf] = useState(false)
  const [particles, setParticles] = useState([])
  const [impactRings, setImpactRings] = useState([])
  const [climbProp, setClimbProp] = useState(null) // { kind: 'rope' | 'ladder', x, topY, height, side }
  const [searchActive, setSearchActive] = useState(false)
  const [highlightTarget, setHighlightTarget] = useState(null) // { kind, feature }
  const [layout, setLayout] = useState({
    perchX: 44,
    perchY: 4,
    roamY: 28,
    headerBottom: 64,
    canRoam: false,
    minX: 0,
    maxX: 0,
    roomLeft: 0,
    roomRight: 390,
    roomTop: 64,
    roomBottom: 700,
    viewportTop: 0,
    viewportLeft: 0,
    viewportW: typeof window !== 'undefined' ? window.innerWidth : 390,
    viewportH: typeof window !== 'undefined' ? window.innerHeight : 844,
  })

  const overlayRef = useRef(null)
  const actorRef = useRef(null)
  const squashRef = useRef(null)
  const highlightRef = useRef(null)
  const bodyRef = useRef(null)
  const rafRef = useRef(null)
  const lastFrameRef = useRef(0)
  const accumulatorRef = useRef(0)
  const layoutRef = useRef(layout)
  const spriteSizeRef = useRef(spriteSize)
  spriteSizeRef.current = spriteSize
  const onShelfRef = useRef(onShelf)
  onShelfRef.current = onShelf
  const isTypingRef = useRef(Boolean(signals?.isTyping))
  isTypingRef.current = Boolean(signals?.isTyping)
  const keyboardOpenRef = useRef(Boolean(keyboardOpen))
  keyboardOpenRef.current = Boolean(keyboardOpen)
  const speechRef = useRef(null)
  const speechWidthRef = useRef(244)
  const syncPerchRef = useRef(null)
  const syncSurfaceRef = useRef(null)
  const isThrownRef = useRef(false)
  const perchedBubbleRef = useRef(null) // { id, offsetX }
  const perchedSurfaceRef = useRef(null) // { el, scroller, kind, feature, offsetX, anchorMode, avoidTopRightPx }
  const guideTargetRef = useRef(null) // { el, scroller, kind, feature, offsetX, anchorMode, avoidTopRightPx }
  const searchSessionRef = useRef(null) // { inputEl, shellEl, scroller, category, anchorMode, lastLen, lastSpeechAt, resultChecked, hadInput }
  const searchActiveRef = useRef(false)
  searchActiveRef.current = searchActive
  const profileOpenRef = useRef(profileOpen)
  profileOpenRef.current = profileOpen
  const profileTabRef = useRef(profileTab)
  profileTabRef.current = profileTab
  const profileEmergeRef = useRef(null) // { phase, avatarEl, cardEl, metaEl, dialogEl, peekY, springVy, holdT, dest }
  const profileAnchorRef = useRef(null) // { anchorMode, avatarEl, cardEl, metaEl, dialogEl }
  const vibeSheetOpenRef = useRef(vibeSheetOpen)
  vibeSheetOpenRef.current = vibeSheetOpen
  const vibeSheetAnchorRef = useRef(null) // { el, sheetEl, feature, offsetX, lastProgress }
  const scrubbingSeekRef = useRef(false)
  const lastSeekJumpRef = useRef(0)
  const prevProfileTabRef = useRef(profileTab)
  const prevCostumeIdRef = useRef(prefs?.costumeId || 'classic_gold')
  const typingAnticRef = useRef(null) // { kind, pose, ratioX, linePool }
  const lastTypingAnticRef = useRef(null)
  const typingCooldownRef = useRef(0)
  const typingLongSaidRef = useRef(false)
  const typingSlowCooldownRef = useRef(0)
  const typingSessionStartRef = useRef(0)
  const lastTypingSweetRef = useRef(null)
  const slowSendWarnedIdRef = useRef(null)
  const lastFailedMsgIdRef = useRef(null)
  const prevRoomIdRef = useRef(null)
  const loginHeroActiveRef = useRef(false)
  const loginWelcomedRef = useRef(false)
  const prevVibeStatusRef = useRef(vibeStatus)
  const prevVibeTrackIdRef = useRef(vibeTrackId)
  const vibeRoutineIdxRef = useRef(0)
  const lastVibeSpeechAtRef = useRef(0)
  const climbRef = useRef(null) // { phase: 'falling'|'to_wall'|'climbing'|'caught', side, wallX, topY, floorY, kind, phaseT, targetHeaderX }
  const wallPeekRef = useRef(false)
  const chatRoomActiveRef = useRef(chatRoomActive)
  chatRoomActiveRef.current = chatRoomActive
  const lastLineRef = useRef('')
  const lastPoseRef = useRef('idle')
  const lastFacingRef = useRef('right')
  const trickIndexRef = useRef(0)
  const particleIdRef = useRef(0)
  const dustCooldownRef = useRef(0)
  const dragRef = useRef(null)
  const suppressClickRef = useRef(false)
  const seenMsgRef = useRef({ roomId: null, msgId: null })
  const lastMsgSpeechAtRef = useRef(0)

  const sessionShownRef = useRef({})
  const sessionHintCountRef = useRef(0)
  const lastHintAtRef = useRef(0)
  const errorTrackerRef = useRef(createBuddyErrorTracker())
  const tapCounterRef = useRef(0)
  const recentTapsRef = useRef([])
  const lastCelebrateTickRef = useRef(signals?.celebrateTick || 0)
  const lastErrorTickRef = useRef(signals?.errorTick || 0)
  const lastHiddenUnlockTickRef = useRef(signals?.hiddenUnlockCelebrateTick || 0)
  const timersRef = useRef({})

  if (!bodyRef.current) {
    bodyRef.current = createBuddyBody({ x: 44, y: 4, floorY: 4 })
  }

  const clearTimer = useCallback((key) => {
    if (timersRef.current[key]) {
      clearTimeout(timersRef.current[key])
      timersRef.current[key] = null
    }
  }, [])

  const stopPhysicsLoop = useCallback(() => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    lastFrameRef.current = 0
    accumulatorRef.current = 0
  }, [])

  const getFullArenaBounds = useCallback(() => {
    const lay = layoutRef.current
    const sz = spriteSizeRef.current
    const vv = readViewportMetrics()
    const minY = Math.max(6, vv.top + 6)
    return {
      minX: Math.max(6, vv.left + 6),
      maxX: Math.max(12, vv.left + vv.w - sz - 6),
      minY,
      maxY: Math.max(minY, buddyFloorY(Math.min(lay.roomBottom, vv.top + vv.h), sz)),
    }
  }, [])

  const emitParticles = useCallback((kind, originX, originY, count = 4) => {
    if (!motionEnabled) return
    // Keep every reaction, with fewer simultaneous layers on smaller devices.
    if (lightEffects) count = Math.ceil(count / 2)
    const now = Date.now()
    const batch = []
    for (let i = 0; i < count; i += 1) {
      particleIdRef.current += 1
      const angle = (kind === 'sparkle' || kind === 'star' || kind === 'heart')
        ? (Math.PI * 2 * i) / Math.max(1, count) - Math.PI / 2
        : -Math.PI * (0.15 + Math.random() * 0.7)
      const dist = kind === 'heart' ? 22 + Math.random() * 18 : kind === 'star' ? 24 + Math.random() * 20 : kind === 'sparkle' ? 18 + Math.random() * 14 : 10 + Math.random() * 16
      batch.push({
        id: particleIdRef.current,
        kind,
        x: Math.round(originX),
        y: Math.round(originY),
        dx: Math.round(Math.cos(angle) * dist),
        dy: Math.round(Math.sin(angle) * dist - (kind === 'dust' ? 4 : 6)),
        at: now,
      })
    }
    setParticles((prev) => [...prev, ...batch].slice(lightEffects ? -7 : -MAX_PARTICLES))
    clearTimer('particleSweep')
    timersRef.current.particleSweep = setTimeout(() => {
      const cutoff = Date.now() - 680
      setParticles((prev) => prev.filter((p) => p.at > cutoff))
    }, 700)
  }, [motionEnabled, lightEffects, clearTimer])

  const emitImpactRing = useCallback((hitX, hitY) => {
    if (!motionEnabled) return
    particleIdRef.current += 1
    const ring = { id: particleIdRef.current, x: Math.round(hitX), y: Math.round(hitY), at: Date.now() }
    setImpactRings((prev) => [...prev.slice(-(MAX_RINGS - 1)), ring])
    clearTimer('ringSweep')
    timersRef.current.ringSweep = setTimeout(() => {
      const cutoff = Date.now() - 480
      setImpactRings((prev) => prev.filter((r) => r.at > cutoff))
    }, 500)
  }, [motionEnabled, clearTimer])

  const sayText = useCallback((text, durationMs = 2200) => {
    if (!text) return
    lastLineRef.current = text
    setTouchBubble(text)
    clearTimer('speech')
    timersRef.current.speech = setTimeout(() => {
      timersRef.current.speech = null
      setTouchBubble(null)
    }, durationMs)
  }, [clearTimer])

  const sayFromPool = useCallback((poolKey, durationMs = 2400) => {
    const line = pickBuddyLine(poolKey, lastLineRef.current)
    sayText(line, durationMs)
  }, [sayText])

  // Position speech with the same DOM update as the sprite, including
  // scroll, drag, climb and resize events that run outside the physics loop.
  const positionSpeech = useCallback(() => {
    const speech = speechRef.current
    if (!speech) return
    const bounds = buddyPopupBounds(
      layoutRef.current,
      chatRoomActiveRef.current && !isThrownRef.current && !searchSessionRef.current && !guideTargetRef.current && !profileOpenRef.current && !vibeSheetOpenRef.current
    )
    const { left, top, width } = buddySpeechPlacement(bodyRef.current, spriteSizeRef.current, bounds, isLoginMode, speechWidthRef.current)
    speech.style.left = `${left}px`
    speech.style.top = `${top}px`
    speech.style.maxWidth = `${width}px`
  }, [isLoginMode])

  const syncSpotlightDom = useCallback(() => {
    const el = highlightRef.current
    if (!el) return
    const targetEl = guideTargetRef.current?.el || searchSessionRef.current?.shellEl || null
    if (!targetEl || !isElementVisibleForBuddy(targetEl, { minWidth: 20, minHeight: 16 })) {
      el.style.opacity = '0'
      return
    }
    const vv = readViewportMetrics()
    const box = computeTargetHighlightBox(targetEl.getBoundingClientRect(), vv, layoutRef.current.roomBottom)
    if (!box) {
      el.style.opacity = '0'
      return
    }
    el.style.transform = `translate3d(${box.left}px, ${box.top}px, 0)`
    el.style.width = `${box.width}px`
    el.style.height = `${box.height}px`
    el.style.opacity = '1'
  }, [])

  useLayoutEffect(() => {
    if (!speechRef.current) return
    // Read the text width only when it changes, never in the animation loop.
    speechRef.current.style.maxWidth = '244px'
    speechWidthRef.current = speechRef.current.offsetWidth
    positionSpeech()
  }, [touchBubble, activeHint, layout, spriteSize, positionSpeech])

  const clearProfileClip = useCallback(() => {
    const actor = actorRef.current
    if (!actor) return
    if (actor.style.clipPath) actor.style.clipPath = ''
    if (actor.dataset.buddyEmerge) delete actor.dataset.buddyEmerge
    if (actor.dataset.buddySeekClip) delete actor.dataset.buddySeekClip
  }, [])

  const applySeekClip = useCallback((clipTop) => {
    const actor = actorRef.current
    const body = bodyRef.current
    if (!actor || !body) return
    const clipPx = Math.max(0, Math.round(clipTop - body.y))
    if (clipPx > 0) {
      actor.style.clipPath = `inset(${clipPx}px -999px -999px -999px)`
      actor.dataset.buddySeekClip = 'true'
    } else if (actor.dataset.buddySeekClip) {
      actor.style.clipPath = ''
      delete actor.dataset.buddySeekClip
    }
  }, [])

  const setSeekPerchAttr = useCallback((active) => {
    const overlay = overlayRef.current
    if (!overlay) return
    if (active) {
      if (overlay.dataset.seekPerch !== 'true') overlay.dataset.seekPerch = 'true'
    } else if (overlay.dataset.seekPerch) {
      delete overlay.dataset.seekPerch
    }
  }, [])

  const setYtPerchAttr = useCallback((active) => {
    const overlay = overlayRef.current
    if (!overlay) return
    if (active) {
      if (overlay.dataset.ytPerch !== 'true') overlay.dataset.ytPerch = 'true'
    } else if (overlay.dataset.ytPerch) {
      delete overlay.dataset.ytPerch
    }
  }, [])

  const lastYtSpeechAtRef = useRef(0)

  const resolveVisibleVibeSeekTarget = useCallback(() => {
    if (typeof document === 'undefined') return null
    const sheetEl = document.querySelector('[data-buddy-player-sheet="true"]')
    const seekEl = sheetEl?.querySelector?.('[data-buddy-seek="true"]') || null
    if (!sheetEl || !seekEl) return null
    const vv = readViewportMetrics()
    const floor = vv.top + vv.h
    if (!isVibeSeekBarVisible(seekEl, vv, floor)) return null
    const rect = seekEl.getBoundingClientRect()
    const bounds = getElementClipBounds(seekEl, vv, floor)
    const progress = readSeekBarProgress(seekEl)
    const seat = computeVibeSeekSeat(rect, {
      progress,
      viewport: vv,
      bounds,
      spriteSize: spriteSizeRef.current,
    })
    if (!seat) return null
    return { sheetEl, seekEl, rect, bounds, progress, seat }
  }, [])

  const applyAvatarClip = useCallback((avatarTop) => {
    const actor = actorRef.current
    const body = bodyRef.current
    if (!actor || !body) return 0
    const clipBottom = computeAvatarClipBottom(body.y, spriteSizeRef.current, avatarTop, 2)
    if (clipBottom > 0) {
      actor.style.clipPath = `inset(-999px -999px ${clipBottom}px -999px)`
      actor.dataset.buddyEmerge = 'behind'
    } else {
      clearProfileClip()
    }
    return clipBottom
  }, [clearProfileClip])

  const applyBodyDom = useCallback(() => {
    const body = bodyRef.current
    const actor = actorRef.current
    const squash = squashRef.current
    if (!body || !actor) return
    // A held drag, a scroll-linked perch or a stunned Buddy can be outside
    // the physics loop when the keyboard or bottom controls move up.
    const floor = buddyFloorY(layoutRef.current.roomBottom, spriteSizeRef.current)
    if (body.y > floor) {
      body.y = floor
      if (body.onGround) body.floorY = floor
    }
    actor.style.left = `${Math.round(body.x)}px`
    actor.style.top = `${Math.round(body.y)}px`
    positionSpeech()
    if (squash) {
      const rot = body.flipping ? body.spinDeg : body.tiltDeg
      squash.style.transformOrigin = body.flipping || body.stunState === 'fainted' ? 'center' : ''
      const atIdentity = Math.abs(rot) < 0.05 && Math.abs(body.scaleX - 1) < 0.005 && Math.abs(body.scaleY - 1) < 0.005
      squash.style.transform = atIdentity
        ? ''
        : `rotate(${rot.toFixed(2)}deg) scale(${body.scaleX.toFixed(3)}, ${body.scaleY.toFixed(3)})`
    }
  }, [positionSpeech])

  const returnAfterTossRef = useRef(null)

  const startPhysicsLoop = useCallback(() => {
    if (!motionEnabled || !enabled || suppressed || !pageVisible) {
      applyBodyDom()
      return
    }
    if (rafRef.current != null) return
    bodyRef.current.atRest = false
    bodyRef.current.restFrames = 0
    lastFrameRef.current = 0
    accumulatorRef.current = 0

    const FIXED_DT = 1 / 60

    const tick = (now) => {
      const body = bodyRef.current
      const lay = layoutRef.current
      const sz = spriteSizeRef.current

      // Capture first timestamp from rAF's own monotonic clock to avoid frame-0 spikes
      if (lastFrameRef.current === 0) {
        lastFrameRef.current = now
        rafRef.current = requestAnimationFrame(tick)
        return
      }
      const rawDt = Math.max(0, Math.min(0.05, (now - lastFrameRef.current) / 1000))
      lastFrameRef.current = now
      accumulatorRef.current = Math.min(0.05, accumulatorRef.current + rawDt)

      // Custom rhythmic hand-over-hand rope/ladder climb physics!
      const cl = climbRef.current
      if (cl && !body.dragging && (cl.phase === 'climbing' || cl.phase === 'caught')) {
        cl.phaseT += rawDt
        if (cl.phase === 'climbing') {
          const pullSpeed = (68 + Math.sin(cl.phaseT * 11) * 26) * speedScale
          body.y -= pullSpeed * rawDt
          const swayAmp = cl.kind === 'rope' ? 2.8 : 0.6
          body.x = cl.wallX + Math.sin(cl.phaseT * 6.5) * swayAmp
          body.tiltDeg = Math.sin(cl.phaseT * 6.5) * (cl.kind === 'rope' ? 5 : 1.5)
          body.scaleX = 1 + Math.sin(cl.phaseT * 11) * 0.04
          body.scaleY = 1 - Math.sin(cl.phaseT * 11) * 0.05
          body.facing = cl.side === 'left' ? 'right' : 'left'
          body.lastPose = 'climb'
          if (lastPoseRef.current !== 'climb') { lastPoseRef.current = 'climb'; setPhysicsPose('climb') }
          if (lastFacingRef.current !== body.facing) { lastFacingRef.current = body.facing; setFacing(body.facing) }
          applyBodyDom()
          if (body.y <= cl.topY) {
            body.y = cl.topY
            body.tiltDeg = 0
            body.scaleX = 1
            body.scaleY = 1
            body.onGround = true
            climbRef.current = null
            setPersonaPose('celebrate')
            launchJumpTo(body, cl.targetHeaderX, cl.topY, { arcHeight: 22, floorYAfter: cl.topY, crouchSec: 0 })
            emitParticles('sparkle', cl.targetHeaderX + sz / 2, cl.topY + sz / 2, 6)
            sayFromPool('climb_done', 2300)
            clearTimer('climbFade')
            timersRef.current.climbFade = setTimeout(() => {
              timersRef.current.climbFade = null
              setClimbProp(null)
              if (!bodyRef.current?.dragging && !isThrownRef.current && bodyRef.current?.stunState === 'none') {
                setPersonaPose('idle')
              }
            }, 900)
          }
        } else {
          // 'caught': gentle dangling sway while user holds/taps Buddy mid-climb!
          body.x = cl.wallX + Math.sin(cl.phaseT * 5.2) * 3.2
          body.tiltDeg = Math.sin(cl.phaseT * 5.2) * 6.5
          body.lastPose = 'climb_caught'
          if (lastPoseRef.current !== 'climb_caught') { lastPoseRef.current = 'climb_caught'; setPhysicsPose('climb_caught') }
          applyBodyDom()
        }
        rafRef.current = requestAnimationFrame(tick)
        return
      }

      // Profile photo emerge choreography: Buddy springs UP from behind the avatar's
      // flat top border (real CSS clip mask + underdamped spring), waves, crouches,
      // and launches out via true parabolic gravity physics!
      const pe = profileEmergeRef.current
      if (pe && !body.dragging && (pe.phase === 'rising' || pe.phase === 'peeking')) {
        const avEl = pe.avatarEl
        if (!avEl || !avEl.isConnected) {
          profileEmergeRef.current = null
          clearProfileClip()
        } else {
          const avRect = avEl.getBoundingClientRect()
          const targetX = Math.round(avRect.left + avRect.width / 2 - sz / 2)
          const peekY = Math.round(avRect.top - Math.round(sz * 0.56))
          body.x = targetX
          body.facing = 'right'
          if (pe.phase === 'rising') {
            const k = 210
            const d = 17
            const disp = peekY - body.y
            pe.springVy += (disp * k - pe.springVy * d) * rawDt
            body.y += pe.springVy * rawDt
            body.scaleX = clamp(1 - Math.abs(pe.springVy) * 0.0005, 0.9, 1.06)
            body.scaleY = clamp(1 + Math.abs(pe.springVy) * 0.0006, 0.94, 1.12)
            body.tiltDeg = Math.sin(pe.springVy * 0.015) * 4
            applyBodyDom()
            applyAvatarClip(avRect.top)
            if (Math.abs(disp) < 1.2 && Math.abs(pe.springVy) < 14) {
              body.y = peekY
              body.scaleX = 1
              body.scaleY = 1
              body.tiltDeg = 0
              pe.phase = 'peeking'
              pe.holdT = 0
              setPersonaPose('greet')
              emitParticles('sparkle', targetX + sz / 2, avRect.top + 2, 5)
              sayFromPool('profile_emerge', 2200)
              applyBodyDom()
              applyAvatarClip(avRect.top)
            }
          } else {
            pe.holdT += rawDt
            body.y = peekY + Math.sin(pe.holdT * 4.2) * 1.6
            body.tiltDeg = Math.sin(pe.holdT * 3.1) * 3.5
            applyBodyDom()
            applyAvatarClip(avRect.top)
            if (pe.holdT >= 0.92) {
              const vv = readViewportMetrics()
              const cardRect = pe.cardEl?.isConnected ? pe.cardEl.getBoundingClientRect() : null
              const dialogRect = pe.dialogEl?.isConnected ? pe.dialogEl.getBoundingClientRect() : null
              const contentRight = pe.metaEl?.isConnected ? measureProfileMetaRight(pe.metaEl) : null
              const dest = computeProfilePerchSpot({
                avatarRect: avRect,
                cardRect,
                contentRight,
                dialogRect,
                viewport: vv,
                spriteSize: sz,
              })
              pe.dest = dest
              pe.phase = 'leaping'
              body.floorY = dest.y
              setPersonaPose('idle')
              launchJumpTo(body, dest.x, dest.y, {
                arcHeight: Math.min(58, Math.max(32, Math.abs(body.y - dest.y) * 0.3 + 26)),
                floorYAfter: dest.y,
                crouchSec: 0.08,
              })
            }
          }
          rafRef.current = requestAnimationFrame(tick)
          return
        }
      }

      const freeArena = isThrownRef.current || body.dragging || body.moveMode === 'free'
      const surfaceArena = Boolean(perchedSurfaceRef.current || guideTargetRef.current || searchSessionRef.current || profileOpenRef.current || vibeSheetOpenRef.current)
      const arena = (freeArena || surfaceArena) ? getFullArenaBounds() : null

      let minX = arena?.minX
      let maxX = arena?.maxX
      let minY = arena?.minY
      let maxY = arena?.maxY

      if (!freeArena && !surfaceArena) {
        if (chatRoomActiveRef.current) {
          minX = wallPeekRef.current ? Math.max(-sz, lay.roomLeft - sz) : Math.max(6, lay.roomLeft + 8)
          maxX = wallPeekRef.current
            ? lay.roomRight + sz
            : Math.max(minX, Math.min(lay.viewportW - sz - 8, lay.roomRight - sz - 8))
          minY = Math.max(6, lay.roomTop + 4)
          maxY = Math.max(minY, buddyFloorY(lay.roomBottom, sz))
        } else if (isBottomLedgeMode) {
          minX = isLoginMode && loginHeroActiveRef.current ? 4 : lay.minX
          maxX = lay.maxX
          minY = isLoginMode ? 12 : Math.max(40, lay.roamY - 120)
          maxY = lay.roamY
        } else {
          const useShelfBounds = onShelfRef.current && lay.canRoam
          minX = body.moveMode === 'jump_arc' ? 4 : (useShelfBounds ? lay.minX : Math.min(lay.perchX, lay.viewportW - sz - 8))
          maxX = body.moveMode === 'jump_arc' ? lay.viewportW - sz - 4 : (useShelfBounds ? lay.maxX : Math.max(minX, lay.viewportW - sz - 8))
          minY = 2
          maxY = Math.max(lay.perchY, lay.roamY)
        }
      }

      // Fixed-timestep integration for silky-uniform physics on 60/90/120Hz displays
      const events = []
      let steps = 0
      const stepOpts = {
        minX,
        maxX,
        minY,
        maxY,
        allowHorizontalBounce: freeArena || body.moveMode === 'slide',
        speedScale,
      }
      if (body.dragging) {
        events.push(...stepBuddyPhysics(body, Math.max(0.001, rawDt), stepOpts))
        accumulatorRef.current = 0
      } else {
        while (accumulatorRef.current >= FIXED_DT && steps < 3) {
          events.push(...stepBuddyPhysics(body, FIXED_DT, stepOpts))
          accumulatorRef.current -= FIXED_DT
          steps += 1
        }
        // On ultra-high-refresh screens (120Hz+), smoothly interpolate leftover tiny dt
        if (steps === 0 && rawDt > 0) {
          events.push(...stepBuddyPhysics(body, rawDt, stepOpts))
          accumulatorRef.current = 0
        }
      }

      applyBodyDom()

      // Release behind-avatar clip mask the instant Buddy clears the photo top border!
      const peAir = profileEmergeRef.current
      if (peAir && (peAir.phase === 'leaping' || peAir.phase === 'clearing')) {
        if (peAir.phase === 'leaping' && peAir.avatarEl?.isConnected) {
          const avTop = peAir.avatarEl.getBoundingClientRect().top
          const rem = applyAvatarClip(avTop)
          if (rem === 0 && !body.onGround) {
            peAir.phase = 'clearing'
            emitParticles('sparkle', body.x + sz / 2, avTop + 2, 6)
          }
        } else {
          clearProfileClip()
        }
      }

      const footX = body.x + sz / 2
      const footY = body.y + sz - 4
      if (events.includes('takeoff')) emitParticles('dust', footX, footY, 3)
      if (events.includes('skid')) emitParticles('dust', footX + (body.facing === 'right' ? 8 : -8), footY, 3)

      const col = body.lastCollision
      if (events.includes('impact_ko') && col) {
        const rx = col.surface === 'left' ? col.x + 2 : col.surface === 'right' ? col.x + sz - 2 : col.x + sz / 2
        const ry = col.surface === 'ceiling' ? col.y + 4 : col.surface === 'floor' ? col.y + sz - 2 : col.y + sz / 2
        emitImpactRing(rx, ry)
        emitParticles('star', rx, ry, 7)
        triggerHaptic('heavy')
        sayFromPool('fainted', 3800)
        perchedBubbleRef.current = null
      } else if (events.includes('impact_dizzy') && col) {
        const rx = col.surface === 'left' ? col.x + 2 : col.surface === 'right' ? col.x + sz - 2 : col.x + sz / 2
        const ry = col.surface === 'ceiling' ? col.y + 4 : col.surface === 'floor' ? col.y + sz - 2 : col.y + sz / 2
        emitImpactRing(rx, ry)
        emitParticles('star', rx, ry, 5)
        triggerHaptic('medium')
        sayFromPool(
          col.surface === 'ceiling' ? 'ceiling_bonk' : col.surface === 'floor' ? 'floor_slam' : 'wall_dizzy',
          2900
        )
        perchedBubbleRef.current = null
      } else if (events.includes('impact_bump') && col) {
        const rx = col.surface === 'left' ? col.x + 2 : col.surface === 'right' ? col.x + sz - 2 : col.x + sz / 2
        const ry = col.surface === 'ceiling' ? col.y + 4 : col.surface === 'floor' ? col.y + sz - 2 : col.y + sz / 2
        emitImpactRing(rx, ry)
        emitParticles('sparkle', rx, ry, 3)
        triggerHaptic('light')
        if (body.stunState === 'bump') sayFromPool('bump', 1400)
      } else if (events.includes('land')) {
        emitParticles('dust', footX, footY, 4)
        // Finish slip-fall from header once truly settled -> express fell -> walk to wall -> climb rope/ladder!
        if (climbRef.current?.phase === 'falling' && body.onGround) {
          const cl = climbRef.current
          climbRef.current = null
          setPersonaPose('ouch')
          sayFromPool('header_fell', 2000)
          clearTimer('climbDelay')
          timersRef.current.climbDelay = setTimeout(() => {
            timersRef.current.climbDelay = null
            const curBody = bodyRef.current
            if (!curBody || curBody.dragging || isThrownRef.current || curBody.stunState !== 'none') return
            const kind = Math.random() < 0.55 ? 'rope' : 'ladder'
            setClimbProp({
              kind,
              x: cl.side === 'left' ? Math.max(6, cl.wallX + sz / 2 - 12) : Math.min(layoutRef.current.viewportW - 26, cl.wallX + sz / 2 - 12),
              topY: cl.topY + 4,
              height: Math.max(110, cl.floorY - cl.topY + sz - 8),
              side: cl.side,
            })
            climbRef.current = { ...cl, phase: 'to_wall', kind, phaseT: 0 }
            setPersonaPose('idle')
            sayFromPool('climb_start', 2200)
            startMoveTo(curBody, cl.wallX, 'walk', cl.floorY)
            startPhysicsLoop()
          }, 1450)
        }
      } else if (events.includes('wall_bounce')) {
        emitParticles('sparkle', body.facing === 'right' ? body.x + 2 : body.x + sz - 2, body.y + sz / 2, 4)
      }

      if (events.includes('stun_recover')) {
        emitParticles('sparkle', footX, body.y + sz / 2, 5)
        triggerHaptic('light')
        sayFromPool(body.lastStunWasThrown ? 'recover' : 'recover_drop', 2400)
      }

      if ((body.lastPose === 'run' || body.lastPose === 'slide') && body.onGround && now - dustCooldownRef.current > 170) {
        dustCooldownRef.current = now
        emitParticles('dust', body.x + (body.facing === 'right' ? 4 : sz - 4), footY, 1)
      }

      if (body.lastPose !== lastPoseRef.current) {
        lastPoseRef.current = body.lastPose
        setPhysicsPose(body.lastPose)
      }
      if (body.facing !== lastFacingRef.current) {
        lastFacingRef.current = body.facing
        setFacing(body.facing)
      }

      if (body.dragging && dragRef.current && now - dragRef.current.lastT > 360) {
        // A stationary finger holds the pose. The next move/up restarts physics.
        stopPhysicsLoop()
      } else if (!body.atRest) {
        rafRef.current = requestAnimationFrame(tick)
      } else {
        rafRef.current = null
        lastFrameRef.current = 0
        if (wallPeekRef.current) wallPeekRef.current = false
        const peDone = profileEmergeRef.current
        if (peDone && (peDone.phase === 'leaping' || peDone.phase === 'clearing')) {
          profileEmergeRef.current = null
          clearProfileClip()
          if (peDone.dest) {
            profileAnchorRef.current = {
              anchorMode: peDone.dest.anchorMode,
              feature: peDone.dest.anchorMode,
              avatarEl: peDone.avatarEl,
              cardEl: peDone.cardEl,
              metaEl: peDone.metaEl,
              dialogEl: peDone.dialogEl,
            }
            body.facing = peDone.dest.facing
            if (lastFacingRef.current !== body.facing) {
              lastFacingRef.current = body.facing
              setFacing(body.facing)
            }
            setPersonaPose(peDone.dest.anchorMode === 'profile_card_right' ? 'idle' : 'sit_perch')
            if (peDone.sayLand !== false) sayFromPool('profile_land', 2100)
          }
        }
        if (perchedBubbleRef.current) syncPerchRef.current?.()
        if (perchedSurfaceRef.current || guideTargetRef.current || searchSessionRef.current || vibeSheetAnchorRef.current) {
          const anchor = guideTargetRef.current || perchedSurfaceRef.current
          if (anchor?.anchorMode === 'beside_left') body.facing = 'right'
          else if (anchor?.anchorMode === 'beside_right') body.facing = 'left'
          if (lastFacingRef.current !== body.facing) {
            lastFacingRef.current = body.facing
            setFacing(body.facing)
          }
          syncSurfaceRef.current?.()
        }
        if (climbRef.current?.phase === 'to_wall') {
          const cl = climbRef.current
          climbRef.current = { ...cl, phase: 'climbing', phaseT: 0 }
          body.onGround = false
          body.moveMode = 'idle'
          setPersonaPose('climb')
          rafRef.current = requestAnimationFrame(tick)
          return
        }
        if (isThrownRef.current && body.stunState === 'none') {
          isThrownRef.current = false
          positionSpeech()
          if (!isBottomLedgeMode) {
            clearTimer('returnAfterToss')
            timersRef.current.returnAfterToss = setTimeout(() => {
              timersRef.current.returnAfterToss = null
              returnAfterTossRef.current?.()
            }, 950)
          }
        }
      }
    }

    rafRef.current = requestAnimationFrame(tick)
  }, [
    motionEnabled,
    enabled,
    suppressed,
    pageVisible,
    isBottomLedgeMode,
    isLoginMode,
    speedScale,
    stopPhysicsLoop,
    getFullArenaBounds,
    positionSpeech,
    applyBodyDom,
    emitParticles,
    emitImpactRing,
    sayFromPool,
    clearTimer,
    clearProfileClip,
    applyAvatarClip,
  ])

  useEffect(() => () => {
    stopPhysicsLoop()
    Object.values(timersRef.current).forEach((t) => { if (t) clearTimeout(t) })
    timersRef.current = {}
  }, [stopPhysicsLoop])

  // A delayed reaction or captured drag must never carry into another chat,
  // a locked screen, or a new viewport after the app returns from background.
  useLayoutEffect(() => {
    stopPhysicsLoop()
    for (const key of ['msgHop', 'msgPose', 'sendPose', 'sendSlow', 'sendVerySlow', 'chatSitSay',
      'scrollRehop', 'typingSay', 'typingLeave', 'typingSlow', 'typingAntic', 'returnAfterToss',
      'wallPeekWait', 'wallPeekWalk', 'headerSlip', 'climbDelay', 'climbResume', 'climbFade',
      'speech', 'reaction', 'hintOpen', 'hintClose', 'searchBlur', 'searchResultCheck', 'surfaceSay',
      'profileWait', 'vibeSheetWait']) clearTimer(key)
    dragRef.current = null
    isThrownRef.current = false
    perchedBubbleRef.current = null
    perchedSurfaceRef.current = null
    guideTargetRef.current = null
    searchSessionRef.current = null
    profileEmergeRef.current = null
    profileAnchorRef.current = null
    scrubbingSeekRef.current = false
    setSeekPerchAttr(false)
    setYtPerchAttr(false)
    clearProfileClip()
    setSearchActive(false)
    setHighlightTarget(null)
    typingAnticRef.current = null
    wallPeekRef.current = false
    climbRef.current = null
    setClimbProp(null)
    recentTapsRef.current = []
    lastFailedMsgIdRef.current = null
    lastTypingSweetRef.current = null
    typingSessionStartRef.current = 0
    typingLongSaidRef.current = false
    const lay = layoutRef.current
    const sz = spriteSizeRef.current
    const hasRoom = chatRoomActiveRef.current && lay.roomRight - lay.roomLeft >= sz + 16 && lay.roomBottom - lay.roomTop >= sz + 16
    const resetX = hasRoom ? lay.roomLeft + 12 : (isBottomLedgeMode ? clamp(lay.perchX, lay.minX, lay.maxX) : lay.perchX)
    const resetY = hasRoom ? lay.roomTop + 8 : (isBottomLedgeMode ? lay.roamY : lay.perchY)
    bodyRef.current = createBuddyBody({ x: resetX, y: resetY, floorY: resetY })
    applyBodyDom()
    lastPoseRef.current = 'idle'
    lastFacingRef.current = 'right'
    setFacing('right')
    setPhysicsPose('idle')
    setReaction(null)
    setTouchBubble(null)
    setActiveHint(null)
    setPersonaPose('peek')
    setParticles([])
    setImpactRings([])
  }, [activeRoomKey, pageMode, isBottomLedgeMode, enabled, suppressed, pageVisible, motionEnabled, stopPhysicsLoop, applyBodyDom, clearTimer, clearProfileClip, setSeekPerchAttr, setYtPerchAttr])

  // Jump cleanly to a visible chat bubble top edge (or safe chat-room bottom ledge)
  const hopToChatRoomSpot = useCallback(({ preferNewest = false, quiet = false } = {}) => {
    const body = bodyRef.current
    const container = messagesContainerRef?.current
    const sz = spriteSizeRef.current
    if (!body || !container || !motionEnabled || body.dragging || isThrownRef.current || body.stunState !== 'none') {
      return false
    }
    const cRect = container.getBoundingClientRect()
    if (cRect.width < 120 || cRect.height < 120) return false

    const vv = readViewportMetrics()
    const ytObstacle = getYouTubePopupObstacle(document, vv, layoutRef.current.roomBottom)
    const bubbles = collectVisibleBubbles(container, cRect)
    const perch = pickChatBubblePerch({
      bubbles,
      containerRect: cRect,
      viewportW: layoutRef.current.viewportW,
      spriteSize: sz,
      currentBubbleId: perchedBubbleRef.current?.id || null,
      preferNewest,
      obstacles: ytObstacle ? [ytObstacle.activeRect] : [],
    })

    if (perch) {
      setYtPerchAttr(false)
      const targetEl = findBubbleElement(container, perch.id)
      const targetRect = targetEl?.getBoundingClientRect()
      perchedSurfaceRef.current = null
      perchedBubbleRef.current = {
        id: perch.id,
        offsetX: targetRect ? perch.x - targetRect.left : 14,
      }
      onShelfRef.current = true
      setOnShelf(true)
      const nextPose = quiet ? 'peek' : CHAT_ROOM_POSES[Math.floor(Math.random() * CHAT_ROOM_POSES.length) % CHAT_ROOM_POSES.length]
      setPersonaPose(nextPose)
      launchJumpTo(body, perch.x, perch.y, {
        arcHeight: Math.min(48, Math.max(24, Math.abs(body.y - perch.y) * 0.28)),
        floorYAfter: perch.y,
        crouchSec: 0.07,
      })
      startPhysicsLoop()
      if (!quiet && Math.random() < 0.32) {
        clearTimer('chatSitSay')
        timersRef.current.chatSitSay = setTimeout(() => {
          timersRef.current.chatSitSay = null
          if (!isThrownRef.current && bodyRef.current?.stunState === 'none') sayFromPool('chat_sit', 2000)
        }, 620)
      }
      return true
    }

    // Fallback: sit / stroll on open chat room ledge above composer, clear of any YouTube popup!
    perchedBubbleRef.current = null
    const floorY = Math.round(cRect.bottom - sz - 8)
    const minLedgeX = Math.round(cRect.left + 10)
    const maxLedgeX = Math.round(Math.max(minLedgeX, cRect.right - sz - 10))
    const rawLedgeX = Math.round(clamp(cRect.left + 16 + Math.random() * Math.max(20, cRect.width - sz - 36), minLedgeX, maxLedgeX))
    const ledgeX = ytObstacle
      ? pickClearRoamX({ minX: minLedgeX, maxX: maxLedgeX, floorY, spriteSize: sz, obstacleRect: ytObstacle.activeRect, preferredX: rawLedgeX })
      : rawLedgeX
    if (ledgeX == null && ytObstacle && ytObstacle.mode !== 'dock_list') {
      const seat = computeYouTubePopupSeat(ytObstacle, { viewport: vv, roomBottom: layoutRef.current.roomBottom, spriteSize: sz, currentX: body.x })
      if (seat) {
        perchedSurfaceRef.current = {
          el: ytObstacle.el,
          scroller: null,
          kind: 'grid_card',
          feature: 'yt_popup',
          offsetX: seat.offsetX,
          anchorMode: seat.anchorMode,
          avoidTopRightPx: 0,
        }
        setYtPerchAttr(seat.anchorMode === 'top')
        onShelfRef.current = true
        setOnShelf(true)
        setPersonaPose(vibeStatus === 'playing' ? 'idle' : 'sit_perch')
        launchJumpTo(body, seat.x, seat.y, { arcHeight: 28, floorYAfter: seat.y, crouchSec: 0.05 })
        startPhysicsLoop()
        return true
      }
    }
    setYtPerchAttr(false)
    perchedSurfaceRef.current = null
    const finalX = ledgeX ?? rawLedgeX
    onShelfRef.current = true
    setOnShelf(true)
    setPersonaPose(quiet ? 'peek' : 'sit_perch')
    launchJumpTo(body, finalX, floorY, { arcHeight: 28, floorYAfter: floorY, crouchSec: 0.07 })
    startPhysicsLoop()
    return true
  }, [messagesContainerRef, motionEnabled, vibeStatus, setYtPerchAttr, startPhysicsLoop, sayFromPool, clearTimer])

  const getSurfaceLinePool = useCallback((feature, el = null) => {
    if (feature === 'yt_popup') return 'yt_popup_perch'
    if (feature === 'vibe_track') {
      if (el?.dataset?.playing === 'true') return 'grid_vibe_playing'
      if (el?.dataset?.provider === 'youtube') return 'grid_vibe_video'
      return 'grid_vibe_track'
    }
    if (feature === 'vibe_spotlight') return 'grid_vibe_spot'
    if (feature === 'vibe_library') return 'grid_vibe_library'
    if (feature === 'vibe_listen') return 'grid_vibe_listen'
    return 'grid_card_sit'
  }, [])

  const getSearchLinePool = useCallback((category) => {
    if (category === 'music') return 'search_music'
    if (category === 'messages') return 'search_messages'
    if (category === 'chats') return 'search_chats'
    if (category === 'people') return 'search_people'
    if (category === 'memories') return 'search_memories'
    if (category === 'settings') return 'search_settings'
    return 'search_generic'
  }, [])

  const hopToSurface = useCallback((surface, {
    pose = 'sit_perch',
    speak = false,
    quiet = false,
    isGuide = false,
  } = {}) => {
    const body = bodyRef.current
    if (!body || !surface?.el || !surface?.seat || body.dragging || isThrownRef.current || body.stunState !== 'none') {
      return false
    }
    perchedBubbleRef.current = null
    typingAnticRef.current = null
    const record = {
      el: surface.el,
      scroller: surface.scroller || resolveScrollContainer(surface.el),
      kind: surface.kind,
      feature: surface.feature,
      offsetX: Number.isFinite(surface.offsetX) ? surface.offsetX : surface.seat.x - surface.rect.left,
      anchorMode: surface.seat.anchorMode || 'top',
      avoidTopRightPx: surface.avoidTopRightPx || 18,
    }
    if (isGuide) guideTargetRef.current = record
    else perchedSurfaceRef.current = record

    setYtPerchAttr(!isGuide && surface.feature === 'yt_popup' && (surface.seat.anchorMode || 'top') === 'top')
    onShelfRef.current = true
    setOnShelf(true)
    if (!isGuide && !searchActiveRef.current) setPersonaPose(quiet ? 'sit_perch' : pose)
    if (motionEnabled) {
      launchJumpTo(body, surface.seat.x, surface.seat.y, {
        arcHeight: Math.min(54, Math.max(20, Math.abs(body.y - surface.seat.y) * 0.25)),
        floorYAfter: surface.seat.y,
        crouchSec: 0.06,
      })
      if (Math.abs(surface.seat.x - body.x) < 6) {
        body.facing = surface.seat.facing
        if (lastFacingRef.current !== body.facing) {
          lastFacingRef.current = body.facing
          setFacing(body.facing)
        }
      }
      startPhysicsLoop()
    } else {
      body.x = surface.seat.x
      body.y = surface.seat.y
      body.floorY = surface.seat.y
      body.onGround = true
      body.facing = surface.seat.facing
      if (lastFacingRef.current !== body.facing) {
        lastFacingRef.current = body.facing
        setFacing(body.facing)
      }
      applyBodyDom()
    }
    if (isGuide) syncSpotlightDom()
    if (speak && !quiet) {
      const pool = getSurfaceLinePool(surface.feature, surface.el)
      clearTimer('surfaceSay')
      timersRef.current.surfaceSay = setTimeout(() => {
        timersRef.current.surfaceSay = null
        if (!isThrownRef.current && bodyRef.current?.stunState === 'none' && !searchActiveRef.current) {
          sayFromPool(pool, 2100)
        }
      }, motionEnabled ? 580 : 120)
    }
    return true
  }, [motionEnabled, setYtPerchAttr, startPhysicsLoop, applyBodyDom, syncSpotlightDom, getSurfaceLinePool, sayFromPool, clearTimer])

  const hopToAnyGridCard = useCallback(({ preferCurrentTrack = false, speak = false, quiet = false } = {}) => {
    if (typeof document === 'undefined' || !motionEnabled || isQuietMode || isLoginMode) return false
    const body = bodyRef.current
    if (!body || body.dragging || isThrownRef.current || body.stunState !== 'none') return false
    const vv = readViewportMetrics()
    const surfaces = collectBuddySurfaces(document, {
      pageMode,
      isVibeRoute: isVibeMode,
      viewport: vv,
      roomBottom: layoutRef.current.roomBottom,
      spriteSize: spriteSizeRef.current,
    })
    const pick = pickAutonomousSurface(surfaces, {
      currentEl: perchedSurfaceRef.current?.el || null,
      preferCurrentTrack,
    })
    if (!pick) return false
    const pose = preferCurrentTrack && pick.isCurrent ? 'idle' : (pick.feature === 'vibe_spotlight' ? 'sit_perch' : (Math.random() < 0.68 ? 'sit_perch' : 'peek'))
    return hopToSurface(pick, { pose, speak, quiet })
  }, [motionEnabled, isQuietMode, isLoginMode, pageMode, isVibeMode, hopToSurface])

  // Register return-after-toss callback
  returnAfterTossRef.current = () => {
    const body = bodyRef.current
    const lay = layoutRef.current
    if (!body || body.dragging || body.stunState !== 'none') return
    if (searchActiveRef.current || guideTargetRef.current) return
    if (vibeSheetOpenRef.current) {
      const seekTarget = resolveVisibleVibeSeekTarget()
      if (seekTarget) {
        vibeSheetAnchorRef.current = {
          el: seekTarget.seekEl,
          sheetEl: seekTarget.sheetEl,
          feature: 'vibe_player_seek',
          offsetX: seekTarget.seat.offsetX,
          lastProgress: seekTarget.progress,
        }
        onShelfRef.current = true
        setOnShelf(true)
        setSeekPerchAttr(true)
        setPersonaPose(vibeStatus === 'playing' ? 'idle' : (vibeStatus === 'loading' || vibeStatus === 'buffering') ? 'think' : 'sit_perch')
        launchJumpTo(body, seekTarget.seat.x, seekTarget.seat.y, {
          arcHeight: Math.min(44, Math.max(18, Math.abs(body.y - seekTarget.seat.y) * 0.22)),
          floorYAfter: seekTarget.seat.y,
          crouchSec: 0.05,
        })
        startPhysicsLoop()
        return
      }
      const sheetEl = document.querySelector('[data-buddy-player-sheet="true"]')
      const sheetRect = sheetEl?.getBoundingClientRect?.() || null
      if (sheetRect) {
        const vv = readViewportMetrics()
        const dest = computeVibeSheetSeat(sheetRect, {
          feature: 'vibe_player_sheet',
          viewport: vv,
          spriteSize: spriteSizeRef.current,
        })
        if (dest) {
          vibeSheetAnchorRef.current = { el: sheetEl, sheetEl, feature: dest.anchorMode, offsetX: dest.offsetX, lastProgress: 0 }
          onShelfRef.current = true
          setOnShelf(true)
          setSeekPerchAttr(false)
          clearProfileClip()
          setPersonaPose('sit_perch')
          launchJumpTo(body, dest.x, dest.y, {
            arcHeight: Math.min(44, Math.max(20, Math.abs(body.y - dest.y) * 0.2)),
            floorYAfter: dest.y,
            crouchSec: 0.06,
          })
          startPhysicsLoop()
          return
        }
      }
    }
    if (profileOpenRef.current) {
      const dialogEl = document.querySelector('[data-buddy-profile-dialog="true"]')
      const cardEl = document.querySelector('[data-buddy-profile-card="true"]')
      const avatarEl = document.querySelector('[data-buddy-profile-avatar="true"]')
      const metaEl = document.querySelector('[data-buddy-profile-meta="true"]')
      const vv = readViewportMetrics()
      const dest = computeProfilePerchSpot({
        avatarRect: avatarEl?.getBoundingClientRect?.() || null,
        cardRect: cardEl?.getBoundingClientRect?.() || null,
        contentRight: metaEl ? measureProfileMetaRight(metaEl) : null,
        dialogRect: dialogEl?.getBoundingClientRect?.() || null,
        viewport: vv,
        spriteSize: spriteSizeRef.current,
      })
      profileAnchorRef.current = { anchorMode: dest.anchorMode, avatarEl, cardEl, metaEl, dialogEl }
      setPersonaPose(dest.anchorMode === 'profile_card_right' ? 'idle' : 'sit_perch')
      launchJumpTo(body, dest.x, dest.y, {
        arcHeight: Math.min(48, Math.max(24, Math.abs(body.y - dest.y) * 0.2)),
        floorYAfter: dest.y,
        crouchSec: 0.07,
      })
      startPhysicsLoop()
      return
    }
    if (chatRoomActiveRef.current && roamingEnabled) {
      const vv = readViewportMetrics()
      const ytObstacle = getYouTubePopupObstacle(document, vv, layoutRef.current.roomBottom)
      if (ytObstacle && ytObstacle.mode !== 'dock_list' && doesBoxOverlapRect(
        { left: body.x, top: body.y, right: body.x + spriteSizeRef.current, bottom: body.y + spriteSizeRef.current },
        ytObstacle.activeRect,
        4
      )) {
        const seat = computeYouTubePopupSeat(ytObstacle, { viewport: vv, roomBottom: layoutRef.current.roomBottom, spriteSize: spriteSizeRef.current, currentX: body.x })
        if (seat) {
          perchedBubbleRef.current = null
          perchedSurfaceRef.current = { el: ytObstacle.el, scroller: null, kind: 'grid_card', feature: 'yt_popup', offsetX: seat.offsetX, anchorMode: seat.anchorMode, avoidTopRightPx: 0 }
          setYtPerchAttr(seat.anchorMode === 'top')
          onShelfRef.current = true
          setOnShelf(true)
          setPersonaPose(vibeStatus === 'playing' ? 'idle' : 'sit_perch')
          launchJumpTo(body, seat.x, seat.y, { arcHeight: 28, floorYAfter: seat.y, crouchSec: 0 })
          startPhysicsLoop()
          return
        }
      }
      hopToChatRoomSpot()
      return
    }
    if (isVibeMode && roamingEnabled) {
      if (hopToAnyGridCard({ preferCurrentTrack: vibeStatus === 'playing', quiet: true })) return
      onShelfRef.current = false
      setOnShelf(false)
      setPersonaPose('idle')
      launchJumpTo(body, clamp(lay.perchX, lay.minX, lay.maxX), lay.roamY, {
        arcHeight: Math.min(48, Math.max(24, Math.abs(body.y - lay.roamY) * 0.2)),
        floorYAfter: lay.roamY,
        crouchSec: 0.08,
      })
      startPhysicsLoop()
      return
    }
    if (isChatMode && !isBottomLedgeMode) {
      onShelfRef.current = false
      setOnShelf(false)
      setPersonaPose('peek')
      launchJumpTo(body, lay.perchX, lay.perchY, {
        arcHeight: Math.min(54, Math.max(28, Math.abs(body.y - lay.perchY) * 0.2)),
        floorYAfter: lay.perchY,
        crouchSec: 0.08,
      })
      startPhysicsLoop()
    }
  }

  // Trigger a playful slip-off-header -> fall -> rope/ladder climb back up sequence!
  const startHeaderSlipAndClimb = useCallback(() => {
    const body = bodyRef.current
    const lay = layoutRef.current
    const sz = spriteSizeRef.current
    if (!body || !motionEnabled || body.dragging || isThrownRef.current || climbRef.current || body.stunState !== 'none' || perchedSurfaceRef.current?.feature === 'yt_popup') {
      return false
    }
    const topY = Math.max(8, lay.roomTop + 4)
    const floorY = lay.roomBottom - sz - 8
    if (floorY < topY + 130) return false
    const side = body.x + sz / 2 < (lay.roomLeft + lay.roomRight) / 2 ? 'left' : 'right'
    const wallX = side === 'left'
      ? Math.max(8, lay.roomLeft + 8)
      : Math.max(12, Math.min(lay.viewportW - sz - 8, lay.roomRight - sz - 8))
    const targetHeaderX = side === 'left' ? Math.min(lay.roomRight - sz - 24, wallX + 52) : Math.max(lay.roomLeft + 16, wallX - 52)

    perchedBubbleRef.current = null
    typingAnticRef.current = null
    climbRef.current = { phase: 'falling', side, wallX, topY, floorY, kind: 'rope', phaseT: 0, targetHeaderX }
    setPersonaPose('ouch')
    body.floorY = floorY
    body.moveMode = 'slip_fall'
    body.wasThrown = false
    body.onGround = false
    body.vx = side === 'left' ? 36 : -36
    body.vy = 25
    emitParticles('dust', body.x + sz / 2, body.y + sz - 2, 3)
    triggerHaptic('light')
    startPhysicsLoop()
    return true
  }, [motionEnabled, emitParticles, startPhysicsLoop])

  // Side-wall peek -> walk out cleanly on BOTH chat-room open & room switch (NO falling from ceiling!)
  // On mobile, wait for .mobile-chat-pane's 310ms slide-in animation so cRect is on-screen.
  useEffect(() => {
    const prevRoom = prevRoomIdRef.current
    const switchedRoom = prevRoom != null && roomId != null && String(prevRoom) !== String(roomId)
    prevRoomIdRef.current = roomId

    perchedBubbleRef.current = null
    typingAnticRef.current = null
    slowSendWarnedIdRef.current = null
    isThrownRef.current = false
    climbRef.current = null
    wallPeekRef.current = false
    setClimbProp(null)
    clearTimer('wallPeekWait')
    clearTimer('wallPeekWalk')
    clearTimer('headerSlip')
    clearTimer('climbDelay')
    clearTimer('climbResume')
    clearTimer('climbFade')
    if (!chatRoomActive) return undefined

    if (enabled && !suppressed && pageVisible && motionEnabled && !keyboardOpenRef.current) {
      let attempts = 0
      const startWallPeek = () => {
        const body = bodyRef.current
        const vv = readViewportMetrics()
        const rawRect = messagesContainerRef?.current?.getBoundingClientRect?.()
        if (!body || !rawRect || body.dragging || body.stunState !== 'none' || keyboardOpenRef.current) return

        // Wait until mobile slide-in puts the chat pane visibly on screen (up to ~700ms)
        const sliding = !isWideViewport && rawRect.right > vv.left + vv.w + 1
        if ((sliding || rawRect.left > vv.left + vv.w - 64 || rawRect.right < vv.left + 64 || rawRect.width < 120) && attempts < 10) {
          attempts += 1
          timersRef.current.wallPeekWait = setTimeout(startWallPeek, 70)
          return
        }

        const cRect = {
          left: Math.max(vv.left, rawRect.left),
          right: Math.min(vv.left + vv.w, rawRect.right),
          width: rawRect.width,
          top: Math.max(vv.top, rawRect.top),
          bottom: Math.min(vv.top + vv.h, rawRect.bottom),
        }
        const sz = spriteSizeRef.current
        if (cRect.right - cRect.left < sz + 16 || cRect.bottom - cRect.top < sz + 16) return
        const { fromRight, useHeader, x: walkTargetX, y: entryY } = roomEntry(messagesContainerRef.current, cRect, sz, true)
        const startX = fromRight
          ? Math.min(vv.left + vv.w - Math.round(sz * 0.45), Math.round(cRect.right - sz * 0.42))
          : Math.max(vv.left - Math.round(sz * 0.35), Math.round(cRect.left - sz * 0.5))

        wallPeekRef.current = true
        body.x = startX
        body.y = entryY
        body.floorY = entryY
        body.vx = 0
        body.vy = 0
        body.onGround = true
        body.facing = fromRight ? 'left' : 'right'
        body.tiltDeg = 0
        body.scaleX = 1
        body.scaleY = 1
        applyBodyDom()
        setPersonaPose('peek')

        timersRef.current.wallPeekWalk = setTimeout(() => {
          timersRef.current.wallPeekWalk = null
          const curBody = bodyRef.current
          if (!curBody || curBody.dragging || isThrownRef.current || curBody.stunState !== 'none') {
            wallPeekRef.current = false
            return
          }
          if (Math.random() < (switchedRoom ? 0.6 : 0.45)) {
            sayFromPool(switchedRoom ? 'room_switch' : 'wall_peek_enter', 2100)
          }
          setPersonaPose('idle')
          onShelfRef.current = true
          setOnShelf(true)
          startMoveTo(curBody, walkTargetX, 'walk', entryY)
          startPhysicsLoop()

          // If Buddy walked out along the header, playfully slip off & climb back up once!
          if (useHeader && roamingEnabled && !keyboardOpenRef.current) {
            timersRef.current.headerSlip = setTimeout(() => {
              timersRef.current.headerSlip = null
              if (!isTypingRef.current && !perchedBubbleRef.current && !typingAnticRef.current) {
                startHeaderSlipAndClimb()
              }
            }, 6800)
          }
        }, switchedRoom ? 700 : 950)
      }

      timersRef.current.wallPeekWait = setTimeout(startWallPeek, isWideViewport ? 40 : 340)
      return () => {
        clearTimer('wallPeekWait')
        clearTimer('wallPeekWalk')
        clearTimer('headerSlip')
      }
    }
    return undefined
  }, [
    chatRoomActive,
    roomId,
    isWideViewport,
    roamingEnabled,
    enabled,
    suppressed,
    pageVisible,
    motionEnabled,
    messagesContainerRef,
    applyBodyDom,
    startPhysicsLoop,
    sayFromPool,
    startHeaderSlipAndClimb,
    clearTimer,
  ])

  // On mobile keyboard open inside chat room, keep Buddy cozy above composer (never off-screen!)
  useEffect(() => {
    if (!chatRoomActive || !keyboardOpen || !enabled || suppressed || !pageVisible) return
    const compEl = composerRef?.current
    const body = bodyRef.current
    if (!compEl || !body || body.dragging || isThrownRef.current || body.stunState !== 'none') return
    const vv = readViewportMetrics()
    const r = compEl.getBoundingClientRect()
    const sz = spriteSizeRef.current
    if (r.top < vv.top + sz + 12 || r.top > vv.top + vv.h) return
    const rimY = buddyFloorY(layoutRef.current.roomBottom, sz)
    if (body.y < r.top - sz - 24 || body.y > rimY || wallPeekRef.current) {
      clearTimer('wallPeekWalk')
      clearTimer('headerSlip')
      wallPeekRef.current = false
      climbRef.current = null
      setClimbProp(null)
      perchedBubbleRef.current = null
      const safeX = Math.round(clamp(body.x, Math.max(8, r.left + 44), Math.min(vv.left + vv.w - sz - 8, r.right - sz - 22)))
      body.x = safeX
      body.y = rimY
      body.floorY = rimY
      body.onGround = true
      applyBodyDom()
      setPersonaPose('peek')
    }
  }, [chatRoomActive, activeRoomKey, keyboardOpen, enabled, suppressed, pageVisible, composerRef, applyBodyDom, clearTimer])

  // Real-physics reaction when an outgoing SMS/message takes too long to send (or fails)
  const pendingSendId = sendStatusMeta?.pendingId ?? null
  const pendingIsUploading = Boolean(sendStatusMeta?.isUploading)
  const failedSendId = sendStatusMeta?.failedId ?? null
  const lastOutFailed = Boolean(sendStatusMeta?.lastOutFailed)

  useEffect(() => {
    clearTimer('sendSlow')
    clearTimer('sendVerySlow')
    if (!chatRoomActive || !enabled || suppressed || !pageVisible || !motionEnabled) return undefined

    // 1. Outgoing message failed -> worried bounce + Retry hint
    if (lastOutFailed && failedSendId != null && failedSendId !== lastFailedMsgIdRef.current) {
      lastFailedMsgIdRef.current = failedSendId
      slowSendWarnedIdRef.current = null
      const body = bodyRef.current
      if (body && !body.dragging && !isThrownRef.current && body.stunState === 'none') {
        setPersonaPose('ouch')
        applyVerticalHop(body, -140)
        startPhysicsLoop()
        sayFromPool('send_failed', 3000)
        clearTimer('sendPose')
        timersRef.current.sendPose = setTimeout(() => {
          timersRef.current.sendPose = null
          if (!bodyRef.current?.dragging && !isThrownRef.current && bodyRef.current?.stunState === 'none') {
            setPersonaPose('think')
          }
        }, 1600)
      }
      return undefined
    }

    // 2. Slow message finally sent! -> happy relief hop
    if (pendingSendId == null) {
      if (slowSendWarnedIdRef.current != null && !lastOutFailed) {
        slowSendWarnedIdRef.current = null
        const body = bodyRef.current
        if (body && !body.dragging && !isThrownRef.current && body.stunState === 'none') {
          setPersonaPose('laugh')
          applyVerticalHop(body, -190)
          emitParticles('sparkle', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current / 2, 5)
          startPhysicsLoop()
          sayFromPool('send_recovered', 2400)
          clearTimer('sendPose')
          timersRef.current.sendPose = setTimeout(() => {
            timersRef.current.sendPose = null
            if (!bodyRef.current?.dragging && !isThrownRef.current && bodyRef.current?.stunState === 'none') {
              setPersonaPose('sit_perch')
            }
          }, 2000)
        }
      }
      return undefined
    }

    // 3. Message stuck sending/uploading -> leap onto that pending bubble and comment!
    if (slowSendWarnedIdRef.current === pendingSendId) return undefined
    const waitMs = pendingIsUploading ? 6500 : 4200
    timersRef.current.sendSlow = setTimeout(() => {
      timersRef.current.sendSlow = null
      const curBody = bodyRef.current
      if (!curBody || curBody.dragging || isThrownRef.current || curBody.stunState !== 'none') return
      slowSendWarnedIdRef.current = pendingSendId

      const container = messagesContainerRef?.current
      const el = findBubbleElement(container, pendingSendId)
      const cRect = container?.getBoundingClientRect?.()
      const sz = spriteSizeRef.current
      if (el && cRect && roamingEnabled) {
        const r = el.getBoundingClientRect()
        if (r.top >= cRect.top + sz * 0.6 && r.top <= cRect.bottom + 12) {
          const targetX = Math.round(
            clamp(r.right - sz - 14, Math.max(6, cRect.left + 6), Math.min(layoutRef.current.viewportW - sz - 6, cRect.right - sz - 6))
          )
          const targetY = Math.round(r.top - sz + 5)
          perchedBubbleRef.current = { id: pendingSendId, offsetX: targetX - r.left }
          typingAnticRef.current = null
          onShelfRef.current = true
          setOnShelf(true)
          setPersonaPose('think')
          launchJumpTo(curBody, targetX, targetY, {
            arcHeight: Math.min(44, Math.max(22, Math.abs(curBody.y - targetY) * 0.25)),
            floorYAfter: targetY,
            crouchSec: 0.07,
          })
          emitParticles('dust', curBody.x + sz / 2, curBody.y + sz - 2, 3)
          startPhysicsLoop()
        } else {
          setPersonaPose('think')
          applyVerticalHop(curBody, -135)
          startPhysicsLoop()
        }
      } else {
        setPersonaPose('think')
        applyVerticalHop(curBody, -135)
        startPhysicsLoop()
      }
      sayFromPool(pendingIsUploading ? 'send_slow_upload' : 'send_slow', 3100)

      // Stage 2: if STILL stuck ~8s later (~12s+ total), escalate humorously!
      timersRef.current.sendVerySlow = setTimeout(() => {
        timersRef.current.sendVerySlow = null
        if (slowSendWarnedIdRef.current !== pendingSendId) return
        const b = bodyRef.current
        if (!b || b.dragging || isThrownRef.current || b.stunState !== 'none') return
        setPersonaPose('funny')
        applyVerticalHop(b, -155)
        startPhysicsLoop()
        sayFromPool('send_very_slow', 3400)
      }, 8000)
    }, waitMs)

    return () => {
      clearTimer('sendSlow')
      clearTimer('sendVerySlow')
    }
  }, [
    chatRoomActive,
    enabled,
    suppressed,
    pageVisible,
    motionEnabled,
    activeRoomKey,
    pendingSendId,
    pendingIsUploading,
    lastOutFailed,
    failedSendId,
    roamingEnabled,
    messagesContainerRef,
    emitParticles,
    startPhysicsLoop,
    sayFromPool,
    clearTimer,
  ])

  // Smooth passive scroll sync when Buddy sits on top of a chat bubble (0 re-renders!)
  useEffect(() => {
    if (!chatRoomActive || !enabled || suppressed || !pageVisible) return undefined
    const container = messagesContainerRef?.current
    if (!container) return undefined
    let pendingRehop = false

    const onScroll = () => {
      const perch = perchedBubbleRef.current
      const body = bodyRef.current
      if (!perch || !body || body.dragging || isThrownRef.current || body.stunState !== 'none') return
      const el = findBubbleElement(container, perch.id)
      const cRect = container.getBoundingClientRect()
      const sz = spriteSizeRef.current

      if (!el) {
        perchedBubbleRef.current = null
        if (!pendingRehop && roamingEnabled) {
          pendingRehop = true
          clearTimer('scrollRehop')
          timersRef.current.scrollRehop = setTimeout(() => {
            timersRef.current.scrollRehop = null
            pendingRehop = false
            hopToChatRoomSpot()
          }, 180)
        }
        return
      }
      const r = el.getBoundingClientRect()
      if (r.top < cRect.top + sz + 4 || r.top > cRect.bottom - 10) {
        perchedBubbleRef.current = null
        if (!pendingRehop && roamingEnabled) {
          pendingRehop = true
          clearTimer('scrollRehop')
          timersRef.current.scrollRehop = setTimeout(() => {
            timersRef.current.scrollRehop = null
            pendingRehop = false
            hopToChatRoomSpot()
          }, 140)
        }
        return
      }
      const nextX = Math.round(clamp(r.left + perch.offsetX, cRect.left + 6, cRect.right - sz - 6))
      const nextY = Math.round(r.top - sz + 5)
      if (body.onGround && body.moveMode !== 'jump_arc' && (Math.abs(body.x - nextX) > 0.5 || Math.abs(body.y - nextY) > 0.5)) {
        body.x = nextX
        body.y = nextY
        body.floorY = nextY
        applyBodyDom()
      }
    }

    const scheduleScroll = oncePerFrame(onScroll)
    syncPerchRef.current = scheduleScroll
    container.addEventListener('scroll', scheduleScroll, { passive: true })
    return () => {
      container.removeEventListener('scroll', scheduleScroll)
      syncPerchRef.current = null
      scheduleScroll.cancel()
      clearTimer('scrollRehop')
    }
  }, [chatRoomActive, activeRoomKey, enabled, suppressed, pageVisible, messagesContainerRef, roamingEnabled, hopToChatRoomSpot, applyBodyDom, clearTimer])

  // Passive scroll sync for ANY perched grid card, search bar, or guided option (0 re-renders!)
  useEffect(() => {
    if (!enabled || suppressed || !pageVisible) return undefined

    const syncActiveAnchor = () => {
      syncSpotlightDom()
      const body = bodyRef.current
      if (!body || body.dragging || isThrownRef.current || body.stunState !== 'none') return
      const vv = readViewportMetrics()
      const sz = spriteSizeRef.current
      const roomBottom = layoutRef.current.roomBottom

      // 1. Active guided hint target takes highest visual anchor priority
      const guide = guideTargetRef.current
      if (guide?.el) {
        if (!isElementVisibleForBuddy(guide.el, { minWidth: 20, minHeight: 16 })) {
          syncSpotlightDom()
          return
        }
        const rect = guide.el.getBoundingClientRect()
        const bounds = getElementClipBounds(guide.el, vv, roomBottom)
        if (rect.bottom <= bounds.top + 6 || rect.top >= bounds.bottom - 6) {
          syncSpotlightDom()
          return
        }
        const seat = computeSurfacePerchSeat(rect, {
          kind: guide.kind,
          feature: guide.feature,
          viewport: vv,
          bounds,
          spriteSize: sz,
          avoidTopRightPx: guide.avoidTopRightPx || 18,
        })
        if (seat && body.onGround && body.moveMode !== 'jump_arc') {
          if (Math.abs(body.x - seat.x) > 0.5 || Math.abs(body.y - seat.y) > 0.5) {
            body.x = seat.x
            body.y = seat.y
            body.floorY = seat.y
            body.facing = seat.facing
            if (lastFacingRef.current !== seat.facing) {
              lastFacingRef.current = seat.facing
              setFacing(seat.facing)
            }
            applyBodyDom()
          }
        }
        syncSpotlightDom()
        return
      }

      // 2. Active search bar anchor keeps magnifying-glass Buddy beside/atop bar
      const sess = searchSessionRef.current
      if (sess?.shellEl) {
        if (!isElementVisibleForBuddy(sess.shellEl, { minWidth: 20, minHeight: 16 })) {
          syncSpotlightDom()
          return
        }
        const rect = sess.shellEl.getBoundingClientRect()
        const bounds = getElementClipBounds(sess.shellEl, vv, roomBottom)
        const seat = computeSurfacePerchSeat(rect, {
          kind: 'search',
          feature: sess.category === 'music' ? 'vibe_search' : sess.category,
          viewport: vv,
          bounds,
          spriteSize: sz,
        })
        if (seat && body.onGround && body.moveMode === 'idle') {
          const nextX = seat.anchorMode === 'top' && sess.lastLen > 0
            ? computeSearchScanX(rect, sess.lastLen, {
              feature: sess.category === 'music' ? 'vibe_search' : sess.category,
              viewport: vv,
              bounds,
              spriteSize: sz,
            }) ?? seat.x
            : seat.x
          if (Math.abs(body.x - nextX) > 0.5 || Math.abs(body.y - seat.y) > 0.5) {
            body.x = nextX
            body.y = seat.y
            body.floorY = seat.y
            applyBodyDom()
          }
        }
        syncSpotlightDom()
        return
      }

      // 3. Autonomous / manually dropped grid card perch (Vibe cards, Spotlight, Info cards, etc.)
      const perch = perchedSurfaceRef.current
      if (!perch?.el) {
        // 3b. VibePlayerSheet anchor: dance directly on the visible progress bar
        // (tracking the live thumb position & clipping behind sticky tabs while
        // scrolling), or fall back to the sheet rim when hidden/scrolled away.
        const va = vibeSheetAnchorRef.current
        if (vibeSheetOpenRef.current && va) {
          const sheetEl = va.sheetEl?.isConnected ? va.sheetEl : document.querySelector('[data-buddy-player-sheet="true"]')
          const sheetRect = sheetEl?.getBoundingClientRect?.() || null
          if (!sheetRect) return

          const canAutoSeek = va.feature === 'vibe_player_seek' || va.feature === 'vibe_player_sheet'
          const seekTarget = canAutoSeek ? resolveVisibleVibeSeekTarget() : null
          if (seekTarget) {
            const { seekEl, bounds, progress, seat } = seekTarget
            const prevProgress = Number.isFinite(va.lastProgress) ? va.lastProgress : progress
            const nextFacing = progress < prevProgress - 0.002 ? 'left' : progress > prevProgress + 0.002 ? 'right' : body.facing
            const switchedToSeek = va.feature !== 'vibe_player_seek'
            vibeSheetAnchorRef.current = {
              el: seekEl,
              sheetEl,
              feature: 'vibe_player_seek',
              offsetX: seat.offsetX,
              lastProgress: progress,
            }
            setSeekPerchAttr(true)
            if (switchedToSeek) {
              setPersonaPose(vibeStatus === 'playing' ? 'idle' : (vibeStatus === 'loading' || vibeStatus === 'buffering') ? 'think' : 'sit_perch')
            }
            if (lastFacingRef.current !== nextFacing) {
              body.facing = nextFacing
              lastFacingRef.current = nextFacing
              setFacing(nextFacing)
            }
            body.floorY = seat.y
            const dx = Math.abs(seat.x - body.x)
            const nowMs = Date.now()
            if (
              body.onGround &&
              body.moveMode === 'idle' &&
              motionEnabled &&
              !scrubbingSeekRef.current &&
              (switchedToSeek || (dx > 48 && nowMs - lastSeekJumpRef.current > 240))
            ) {
              lastSeekJumpRef.current = nowMs
              clearProfileClip()
              launchJumpTo(body, seat.x, seat.y, {
                arcHeight: Math.min(42, Math.max(16, Math.abs(body.y - seat.y) * 0.25 + dx * 0.08)),
                floorYAfter: seat.y,
                crouchSec: 0.04,
              })
              startPhysicsLoop()
            } else if (body.onGround && body.moveMode !== 'jump_arc') {
              if (Math.abs(body.x - seat.x) > 0.5 || Math.abs(body.y - seat.y) > 0.5) {
                body.x = seat.x
                body.y = seat.y
                body.floorY = seat.y
                applyBodyDom()
              }
              applySeekClip(bounds.top)
            }
            return
          }

          setSeekPerchAttr(false)
          clearProfileClip()
          const targetEl = va.feature !== 'vibe_player_seek' && va.el?.isConnected && isElementVisibleForBuddy(va.el, { minWidth: sz + 8, minHeight: 20 })
            ? va.el
            : sheetEl
          const targetRect = targetEl.getBoundingClientRect()
          const targetFeature = targetEl === sheetEl ? 'vibe_player_sheet' : va.feature
          const switchedFromSeek = va.feature === 'vibe_player_seek'
          const seat = computeVibeSheetSeat(targetRect, {
            feature: targetFeature,
            preferX: switchedFromSeek ? null : targetRect.left + (Number.isFinite(va.offsetX) ? va.offsetX : 18),
            viewport: vv,
            spriteSize: sz,
          })
          vibeSheetAnchorRef.current = {
            el: targetEl,
            sheetEl,
            feature: targetFeature,
            offsetX: seat?.offsetX ?? 0,
            lastProgress: va.lastProgress ?? 0,
          }
          if (seat && body.onGround && body.moveMode === 'idle') {
            if (switchedFromSeek && motionEnabled) {
              setPersonaPose('sit_perch')
              launchJumpTo(body, seat.x, seat.y, {
                arcHeight: Math.min(46, Math.max(20, Math.abs(body.y - seat.y) * 0.22)),
                floorYAfter: seat.y,
                crouchSec: 0.04,
              })
              startPhysicsLoop()
            } else if (Math.abs(body.x - seat.x) > 0.5 || Math.abs(body.y - seat.y) > 0.5) {
              body.x = seat.x
              body.y = seat.y
              body.floorY = seat.y
              applyBodyDom()
            }
          }
          return
        }
        // 4. Profile & Settings anchor: stay glued to Profile bars, inputs, cards, or modal rim on scroll!
        const pa = profileAnchorRef.current
        if (profileOpenRef.current && pa && !profileEmergeRef.current) {
          const dlg = pa.dialogEl?.isConnected ? pa.dialogEl : document.querySelector('[data-buddy-profile-dialog="true"]')
          const dlgRect = dlg?.getBoundingClientRect?.() || null
          if (!dlgRect) return
          if (pa.anchorMode === 'profile_surface' && pa.el) {
            const targetVisible = pa.el.isConnected && isElementVisibleForBuddy(pa.el, { minWidth: 24, minHeight: 20 })
            if (targetVisible) {
              const r = pa.el.getBoundingClientRect()
              const scrollerRect = pa.scrollable && pa.scroller?.isConnected ? pa.scroller.getBoundingClientRect() : dlgRect
              const inView = !pa.scrollable || (r.top >= scrollerRect.top + 4 && r.top <= scrollerRect.bottom - 10)
              if (inView) {
                const seat = computeProfileSurfaceSeat(r, {
                  feature: pa.feature,
                  preferX: r.left + (Number.isFinite(pa.offsetX) ? pa.offsetX : 12),
                  avoidTopRightPx: pa.avoidTopRightPx || 16,
                  viewport: vv,
                  spriteSize: sz,
                })
                if (seat && body.onGround && body.moveMode === 'idle') {
                  if (Math.abs(body.x - seat.x) > 0.5 || Math.abs(body.y - seat.y) > 0.5) {
                    body.x = seat.x
                    body.y = seat.y
                    body.floorY = seat.y
                    applyBodyDom()
                  }
                }
                return
              }
            }
            // Bar scrolled out of view or detached -> hop cleanly onto golden modal rim!
            const rimSpot = computeProfilePerchSpot({ dialogRect: dlgRect, viewport: vv, spriteSize: sz })
            profileAnchorRef.current = { ...pa, anchorMode: rimSpot.anchorMode, feature: rimSpot.anchorMode, el: dlg, dialogEl: dlg }
            if (motionEnabled && body.onGround) {
              setPersonaPose('sit_perch')
              launchJumpTo(body, rimSpot.x, rimSpot.y, { arcHeight: 34, floorYAfter: rimSpot.y, crouchSec: 0.05 })
              startPhysicsLoop()
            } else {
              body.x = rimSpot.x
              body.y = rimSpot.y
              body.floorY = rimSpot.y
              applyBodyDom()
            }
            return
          }
          if (pa.anchorMode === 'profile_card_right' && pa.cardEl?.isConnected && pa.avatarEl?.isConnected) {
            const cardRect = pa.cardEl.getBoundingClientRect()
            const scroller = resolveScrollContainer(pa.cardEl)
            const sRect = scroller?.getBoundingClientRect?.() || dlgRect
            if (cardRect.top >= sRect.top - 8 && cardRect.bottom <= sRect.bottom + 8) {
              const spot = computeProfilePerchSpot({
                avatarRect: pa.avatarEl.getBoundingClientRect(),
                cardRect,
                contentRight: pa.metaEl?.isConnected ? measureProfileMetaRight(pa.metaEl) : null,
                dialogRect: dlgRect,
                viewport: vv,
                spriteSize: sz,
              })
              if (spot.anchorMode === 'profile_card_right' && body.onGround && body.moveMode === 'idle') {
                if (Math.abs(body.x - spot.x) > 0.5 || Math.abs(body.y - spot.y) > 0.5) {
                  body.x = spot.x
                  body.y = spot.y
                  body.floorY = spot.y
                  applyBodyDom()
                }
                return
              }
            }
            // Scrolled past the Profile Hero Card -> smoothly hop up onto the modal rim!
            const rimSpot = computeProfilePerchSpot({ dialogRect: dlgRect, viewport: vv, spriteSize: sz })
            profileAnchorRef.current = { ...pa, anchorMode: rimSpot.anchorMode, dialogEl: dlg }
            if (motionEnabled && body.onGround) {
              setPersonaPose('sit_perch')
              launchJumpTo(body, rimSpot.x, rimSpot.y, { arcHeight: 34, floorYAfter: rimSpot.y, crouchSec: 0.05 })
              startPhysicsLoop()
            } else {
              body.x = rimSpot.x
              body.y = rimSpot.y
              body.floorY = rimSpot.y
              applyBodyDom()
            }
            return
          }
          const spot = computeProfilePerchSpot({ dialogRect: dlgRect, viewport: vv, spriteSize: sz })
          if (body.onGround && body.moveMode === 'idle' && (Math.abs(body.x - spot.x) > 0.5 || Math.abs(body.y - spot.y) > 0.5)) {
            body.x = spot.x
            body.y = spot.y
            body.floorY = spot.y
            applyBodyDom()
          }
        }
        return
      }
      if (perch.feature === 'yt_popup') {
        const ytObstacle = getYouTubePopupObstacle(document, vv, roomBottom)
        if (!ytObstacle || ytObstacle.mode === 'dock_list') {
          perchedSurfaceRef.current = null
          setYtPerchAttr(false)
          if (chatRoomActiveRef.current) hopToChatRoomSpot({ quiet: true })
          else if (roamingEnabled && !isQuietMode && !isLoginMode) {
            if (!hopToAnyGridCard({ preferCurrentTrack: vibeStatus === 'playing', quiet: true })) {
              returnAfterTossRef.current?.()
            }
          }
          return
        }
        const seat = computeYouTubePopupSeat(ytObstacle, {
          preferX: ytObstacle.frameRect.left + (Number.isFinite(perch.offsetX) ? perch.offsetX : 16),
          viewport: vv,
          roomBottom,
          spriteSize: sz,
          currentX: body.x,
        })
        if (!seat) return
        perchedSurfaceRef.current = {
          ...perch,
          el: ytObstacle.el,
          offsetX: seat.offsetX,
          anchorMode: seat.anchorMode,
        }
        setYtPerchAttr(seat.anchorMode === 'top')
        if (lastFacingRef.current !== seat.facing) {
          body.facing = seat.facing
          lastFacingRef.current = seat.facing
          setFacing(seat.facing)
        }
        if (body.onGround && body.moveMode !== 'jump_arc') {
          if (Math.abs(body.y - seat.y) > 20 && motionEnabled && ytObstacle.el.dataset?.interacting !== 'drag') {
            launchJumpTo(body, seat.x, seat.y, { arcHeight: 20, floorYAfter: seat.y, crouchSec: 0 })
            startPhysicsLoop()
          } else if (Math.abs(body.x - seat.x) > 0.5 || Math.abs(body.y - seat.y) > 0.5) {
            body.x = seat.x
            body.y = seat.y
            body.floorY = seat.y
            applyBodyDom()
          }
        }
        return
      }
      if (!perch.el.isConnected || !isElementVisibleForBuddy(perch.el, { minWidth: sz + 16, minHeight: 28 })) {
        perchedSurfaceRef.current = null
        if (roamingEnabled && !isQuietMode && !isLoginMode && !chatRoomActiveRef.current) {
          if (!hopToAnyGridCard({ preferCurrentTrack: vibeStatus === 'playing', quiet: true })) {
            returnAfterTossRef.current?.()
          }
        }
        return
      }
      const rect = perch.el.getBoundingClientRect()
      const bounds = getElementClipBounds(perch.el, vv, roomBottom)
      if (rect.top < bounds.top + sz * 0.58 || rect.top > bounds.bottom - 14) {
        perchedSurfaceRef.current = null
        if (roamingEnabled && !isQuietMode && !isLoginMode && !chatRoomActiveRef.current) {
          if (!hopToAnyGridCard({ preferCurrentTrack: vibeStatus === 'playing', quiet: true })) {
            returnAfterTossRef.current?.()
          }
        }
        return
      }
      const safeMaxCardX = Math.max(rect.left + 6, rect.right - sz - Math.max(8, perch.avoidTopRightPx || 16))
      const nextX = Math.round(clamp(clamp(rect.left + perch.offsetX, rect.left + 6, safeMaxCardX), bounds.left + 6, Math.max(bounds.left + 6, bounds.right - sz - 6)))
      const nextY = Math.round(clamp(rect.top - sz + 6, bounds.top + 4, Math.max(bounds.top + 4, bounds.bottom - sz - 6)))
      if (body.onGround && body.moveMode !== 'jump_arc' && (Math.abs(body.x - nextX) > 0.5 || Math.abs(body.y - nextY) > 0.5)) {
        body.x = nextX
        body.y = nextY
        body.floorY = nextY
        applyBodyDom()
      }
    }

    const scheduleSurface = oncePerFrame(syncActiveAnchor)
    syncSurfaceRef.current = scheduleSurface
    const onAnyScroll = () => {
      if (perchedSurfaceRef.current || guideTargetRef.current || searchSessionRef.current || profileAnchorRef.current || vibeSheetAnchorRef.current) {
        scheduleSurface()
      }
    }
    window.addEventListener('scroll', onAnyScroll, { passive: true, capture: true })
    window.addEventListener('resize', onAnyScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onAnyScroll, { capture: true })
      window.removeEventListener('resize', onAnyScroll)
      syncSurfaceRef.current = null
      scheduleSurface.cancel()
    }
  }, [enabled, suppressed, pageVisible, roamingEnabled, isQuietMode, isLoginMode, vibeStatus, motionEnabled, hopToAnyGridCard, hopToChatRoomSpot, applyBodyDom, applySeekClip, clearProfileClip, resolveVisibleVibeSeekTarget, setSeekPerchAttr, setYtPerchAttr, syncSpotlightDom, startPhysicsLoop])

  // Profile & Settings modal: Buddy pops out from BEHIND the profile image with
  // real spring physics + clip-path mask, waves, and leaps onto a clear spot!
  const startProfileAvatarEmerge = useCallback((sayLand = true) => {
    clearTimer('profileWait')
    if (!enabled || suppressed || !pageVisible || !profileOpenRef.current) return
    let attempts = 0
    const tryStart = () => {
      if (!profileOpenRef.current || !enabled || suppressed || !pageVisible) return
      const body = bodyRef.current
      if (!body || body.dragging || body.stunState !== 'none') return
      const dialogEl = document.querySelector('[data-buddy-profile-dialog="true"]')
      const useBigAvatar = profileTabRef.current === 'profile'
      const avatarEl = useBigAvatar
        ? (document.querySelector('[data-buddy-profile-avatar="true"]') || document.querySelector('[data-buddy-profile-header-avatar="true"]'))
        : document.querySelector('[data-buddy-profile-header-avatar="true"]')
      const cardEl = useBigAvatar ? document.querySelector('[data-buddy-profile-card="true"]') : null
      const metaEl = useBigAvatar ? document.querySelector('[data-buddy-profile-meta="true"]') : null
      if ((!dialogEl || !avatarEl) && attempts < 14) {
        attempts += 1
        timersRef.current.profileWait = setTimeout(tryStart, 45)
        return
      }
      if (!dialogEl || !avatarEl) return
      const avRect = avatarEl.getBoundingClientRect()
      if (avRect.height < 28 && attempts < 14) {
        attempts += 1
        timersRef.current.profileWait = setTimeout(tryStart, 45)
        return
      }
      const sz = spriteSizeRef.current
      perchedSurfaceRef.current = null
      perchedBubbleRef.current = null
      guideTargetRef.current = null
      typingAnticRef.current = null
      climbRef.current = null
      wallPeekRef.current = false
      isThrownRef.current = false
      setClimbProp(null)
      setHighlightTarget(null)
      onShelfRef.current = true
      setOnShelf(true)

      if (!motionEnabled) {
        clearProfileClip()
        const vv = readViewportMetrics()
        const dest = computeProfilePerchSpot({
          avatarRect: avRect,
          cardRect: cardEl?.getBoundingClientRect?.() || null,
          contentRight: metaEl ? measureProfileMetaRight(metaEl) : null,
          dialogRect: dialogEl.getBoundingClientRect(),
          viewport: vv,
          spriteSize: sz,
        })
        profileAnchorRef.current = { anchorMode: dest.anchorMode, avatarEl, cardEl, metaEl, dialogEl }
        body.x = dest.x
        body.y = dest.y
        body.floorY = dest.y
        body.onGround = true
        body.facing = dest.facing
        applyBodyDom()
        setPersonaPose(dest.anchorMode === 'profile_card_right' ? 'idle' : 'sit_perch')
        sayFromPool('profile_emerge', 2200)
        return
      }

      // Tuck Buddy directly behind the avatar's top border, then spring UP!
      const startX = Math.round(avRect.left + avRect.width / 2 - sz / 2)
      const startY = Math.round(avRect.top + 8)
      body.x = startX
      body.y = startY
      body.vx = 0
      body.vy = 0
      body.floorY = startY
      body.moveMode = 'idle'
      body.onGround = true
      body.facing = 'right'
      body.scaleX = 1
      body.scaleY = 1
      body.tiltDeg = 0
      if (lastFacingRef.current !== 'right') {
        lastFacingRef.current = 'right'
        setFacing('right')
      }
      setPersonaPose('peek')
      profileAnchorRef.current = null
      profileEmergeRef.current = {
        phase: 'rising',
        avatarEl,
        cardEl,
        metaEl,
        dialogEl,
        springVy: 0,
        holdT: 0,
        dest: null,
        sayLand,
      }
      applyBodyDom()
      applyAvatarClip(avRect.top)
      startPhysicsLoop()
    }
    // Wait briefly for ProfileSettingsModal entrance sheet animation to settle so avatar coordinates are crisp
    timersRef.current.profileWait = setTimeout(tryStart, 220)
  }, [enabled, suppressed, pageVisible, motionEnabled, clearTimer, clearProfileClip, applyBodyDom, applyAvatarClip, startPhysicsLoop, sayFromPool])

  useEffect(() => {
    if (profileOpen && enabled && !suppressed && pageVisible) {
      prevProfileTabRef.current = profileTab
      startProfileAvatarEmerge(true)
      return () => {
        clearTimer('profileWait')
        profileEmergeRef.current = null
        profileAnchorRef.current = null
        clearProfileClip()
      }
    }
    clearTimer('profileWait')
    if (profileEmergeRef.current || profileAnchorRef.current) {
      profileEmergeRef.current = null
      profileAnchorRef.current = null
      clearProfileClip()
      isThrownRef.current = false
      const body = bodyRef.current
      const lay = layoutRef.current
      if (body && !body.dragging && body.stunState === 'none') {
        if (chatRoomActiveRef.current) {
          hopToChatRoomSpot({ quiet: true })
        } else if (isVibeMode) {
          if (!hopToAnyGridCard({ preferCurrentTrack: vibeStatus === 'playing', quiet: true })) {
            body.x = clamp(lay.perchX, lay.minX, lay.maxX)
            body.y = lay.roamY
            body.floorY = lay.roamY
            applyBodyDom()
          }
        } else {
          onShelfRef.current = false
          setOnShelf(false)
          setPersonaPose('peek')
          if (motionEnabled) {
            launchJumpTo(body, lay.perchX, lay.perchY, {
              arcHeight: Math.min(48, Math.max(24, Math.abs(body.y - lay.perchY) * 0.2)),
              floorYAfter: lay.perchY,
              crouchSec: 0.06,
            })
            startPhysicsLoop()
          } else {
            body.x = lay.perchX
            body.y = lay.perchY
            body.floorY = lay.perchY
            applyBodyDom()
          }
        }
      }
    }
    return undefined
  }, [profileOpen, enabled, suppressed, pageVisible]) // eslint-disable-line react-hooks/exhaustive-deps

  // React smoothly when switching tabs inside Profile & Settings (Profile / Settings / Security)
  useEffect(() => {
    if (!profileOpen || !enabled || suppressed || !pageVisible) {
      prevProfileTabRef.current = profileTab
      return undefined
    }
    const prevTab = prevProfileTabRef.current
    prevProfileTabRef.current = profileTab
    if (prevTab === profileTab) return undefined
    if (searchSessionRef.current) return undefined

    if (profileTab === 'profile') {
      startProfileAvatarEmerge(false)
      return undefined
    }

    profileEmergeRef.current = null
    clearProfileClip()
    const body = bodyRef.current
    if (!body || body.dragging || body.stunState !== 'none') return undefined
    const dialogEl = document.querySelector('[data-buddy-profile-dialog="true"]')
    const vv = readViewportMetrics()
    const spot = computeProfilePerchSpot({
      dialogRect: dialogEl?.getBoundingClientRect?.() || null,
      viewport: vv,
      spriteSize: spriteSizeRef.current,
    })
    profileAnchorRef.current = { anchorMode: spot.anchorMode, dialogEl, avatarEl: null, cardEl: null, metaEl: null }
    setPersonaPose(profileTab === 'security' ? 'think' : 'sit_perch')
    if (motionEnabled) {
      launchJumpTo(body, spot.x, spot.y, {
        arcHeight: Math.min(44, Math.max(20, Math.abs(body.y - spot.y) * 0.24)),
        floorYAfter: spot.y,
        crouchSec: 0.05,
      })
      startPhysicsLoop()
    } else {
      body.x = spot.x
      body.y = spot.y
      body.floorY = spot.y
      applyBodyDom()
    }
    sayFromPool(profileTab === 'security' ? 'profile_security' : 'profile_settings', 2100)
    return undefined
  }, [profileOpen, profileTab, enabled, suppressed, pageVisible, motionEnabled, startProfileAvatarEmerge, clearProfileClip, applyBodyDom, startPhysicsLoop, sayFromPool])

  // Dance directly on top of VibePlayerSheet's progress bar while it is visible
  // (tracking live playback/scrub ticks with zero React re-renders), fall back to
  // the sheet rim on Queue/scroll-out, and return smoothly when the sheet closes.
  useEffect(() => {
    clearTimer('vibeSheetWait')
    if (!vibeSheetOpen || !enabled || suppressed || !pageVisible) {
      setSeekPerchAttr(false)
      setYtPerchAttr(false)
      clearProfileClip()
      scrubbingSeekRef.current = false
      const staleSheet = document.querySelector?.('[data-buddy-player-sheet="true"]')
      if (staleSheet?.dataset?.buddySeekStage) delete staleSheet.dataset.buddySeekStage
      if (vibeSheetAnchorRef.current) {
        vibeSheetAnchorRef.current = null
        if (enabled && !suppressed && pageVisible && !profileOpenRef.current) {
          onShelfRef.current = false
          setOnShelf(false)
          if (isVibeMode || !chatRoomActiveRef.current) returnAfterTossRef.current?.()
          else hopToChatRoomSpot({ quiet: true })
        }
      }
      return undefined
    }

    let cancelled = false
    let observer = null
    let sheetRo = null
    let mountedSheet = null
    let attempts = 0
    const scheduleSeekSync = oncePerFrame(() => {
      if (!cancelled && vibeSheetOpenRef.current) syncSurfaceRef.current?.()
    })

    const attachAndAnchor = () => {
      if (cancelled || !vibeSheetOpenRef.current) return
      const sheetEl = document.querySelector('[data-buddy-player-sheet="true"]')
      if (!sheetEl) {
        // VibeChatSheet lazy-loads VibePlayerSheet on /chat — wait briefly.
        if (attempts < 24) {
          attempts += 1
          timersRef.current.vibeSheetWait = setTimeout(attachAndAnchor, 50)
        }
        return
      }
      mountedSheet = sheetEl
      if (sheetEl.dataset.buddySeekStage !== 'true') {
        sheetEl.dataset.buddySeekStage = 'true'
      }
      if (typeof MutationObserver === 'function' && !observer) {
        observer = new MutationObserver(() => scheduleSeekSync())
        observer.observe(sheetEl, { attributes: true, attributeFilter: ['data-tab'] })
      }
      if (typeof ResizeObserver === 'function' && !sheetRo) {
        sheetRo = new ResizeObserver(scheduleSeekSync)
        sheetRo.observe(sheetEl)
        const sheetBody = sheetEl.querySelector?.('.jdlx-vibe-sheet-body')
        if (sheetBody) sheetRo.observe(sheetBody)
        if (sheetEl.parentElement) sheetRo.observe(sheetEl.parentElement)
      }

      const body = bodyRef.current
      if (!body || body.dragging || body.stunState !== 'none') return
      perchedSurfaceRef.current = null
      perchedBubbleRef.current = null
      guideTargetRef.current = null

      const seekTarget = resolveVisibleVibeSeekTarget()
      if (seekTarget) {
        vibeSheetAnchorRef.current = {
          el: seekTarget.seekEl,
          sheetEl,
          feature: 'vibe_player_seek',
          offsetX: seekTarget.seat.offsetX,
          lastProgress: seekTarget.progress,
        }
        onShelfRef.current = true
        setOnShelf(true)
        setSeekPerchAttr(true)
        setPersonaPose(vibeStatus === 'playing' ? 'idle' : (vibeStatus === 'loading' || vibeStatus === 'buffering') ? 'think' : 'sit_perch')
        body.facing = seekTarget.seat.facing
        if (lastFacingRef.current !== seekTarget.seat.facing) {
          lastFacingRef.current = seekTarget.seat.facing
          setFacing(seekTarget.seat.facing)
        }
        if (motionEnabled) {
          clearProfileClip()
          launchJumpTo(body, seekTarget.seat.x, seekTarget.seat.y, {
            arcHeight: Math.min(48, Math.max(18, Math.abs(body.y - seekTarget.seat.y) * 0.25)),
            floorYAfter: seekTarget.seat.y,
            crouchSec: 0.05,
          })
          startPhysicsLoop()
        } else {
          body.x = seekTarget.seat.x
          body.y = seekTarget.seat.y
          body.floorY = seekTarget.seat.y
          applyBodyDom()
          applySeekClip(seekTarget.bounds.top)
        }
        if (Math.random() < 0.72) {
          sayFromPool(getVibeSheetLinePool('vibe_player_seek', vibeStatus === 'playing'), 2400)
        }
      } else {
        const sheetRect = sheetEl.getBoundingClientRect()
        const vv = readViewportMetrics()
        const seat = computeVibeSheetSeat(sheetRect, {
          feature: 'vibe_player_sheet',
          viewport: vv,
          spriteSize: spriteSizeRef.current,
        })
        if (!seat) return
        vibeSheetAnchorRef.current = { el: sheetEl, sheetEl, feature: seat.anchorMode, offsetX: seat.offsetX, lastProgress: 0 }
        onShelfRef.current = true
        setOnShelf(true)
        setSeekPerchAttr(false)
        setPersonaPose('sit_perch')
        body.facing = seat.facing
        if (lastFacingRef.current !== seat.facing) {
          lastFacingRef.current = seat.facing
          setFacing(seat.facing)
        }
        if (motionEnabled) {
          launchJumpTo(body, seat.x, seat.y, {
            arcHeight: Math.min(48, Math.max(18, Math.abs(body.y - seat.y) * 0.25)),
            floorYAfter: seat.y,
            crouchSec: 0.05,
          })
          startPhysicsLoop()
        } else {
          body.x = seat.x
          body.y = seat.y
          body.floorY = seat.y
          applyBodyDom()
        }
        if (Math.random() < 0.7) {
          sayFromPool(getVibeSheetLinePool(seat.anchorMode, vibeStatus === 'playing'), 2400)
        }
      }
      // Re-sync after the player sheet's 420ms expand animation settles.
      timersRef.current.vibeSheetWait = setTimeout(() => {
        timersRef.current.vibeSheetWait = null
        scheduleSeekSync()
      }, 450)
    }

    const onSeekPointerDown = (e) => {
      if (e.target?.matches?.('[data-buddy-seek="true"]')) {
        scrubbingSeekRef.current = true
        scheduleSeekSync()
      }
    }
    const onSeekPointerEnd = () => {
      if (!scrubbingSeekRef.current) return
      scrubbingSeekRef.current = false
      scheduleSeekSync()
    }
    const onSeekInput = (e) => {
      if (e.target?.matches?.('[data-buddy-seek="true"]')) scheduleSeekSync()
    }

    const unsubscribePlayer = vibePlayer.subscribe(scheduleSeekSync)
    document.addEventListener('pointerdown', onSeekPointerDown, true)
    document.addEventListener('pointerup', onSeekPointerEnd, true)
    document.addEventListener('pointercancel', onSeekPointerEnd, true)
    document.addEventListener('input', onSeekInput, true)
    document.addEventListener('change', onSeekInput, true)
    const rafId = requestAnimationFrame(attachAndAnchor)

    return () => {
      cancelled = true
      cancelAnimationFrame(rafId)
      clearTimer('vibeSheetWait')
      scheduleSeekSync.cancel()
      observer?.disconnect()
      sheetRo?.disconnect()
      unsubscribePlayer()
      document.removeEventListener('pointerdown', onSeekPointerDown, true)
      document.removeEventListener('pointerup', onSeekPointerEnd, true)
      document.removeEventListener('pointercancel', onSeekPointerEnd, true)
      document.removeEventListener('input', onSeekInput, true)
      document.removeEventListener('change', onSeekInput, true)
      scrubbingSeekRef.current = false
      if (mountedSheet?.dataset?.buddySeekStage) delete mountedSheet.dataset.buddySeekStage
      setSeekPerchAttr(false)
      setYtPerchAttr(false)
      clearProfileClip()
    }
  }, [vibeSheetOpen, enabled, suppressed, pageVisible, isVibeMode, motionEnabled, applyBodyDom, applySeekClip, clearProfileClip, clearTimer, hopToChatRoomSpot, resolveVisibleVibeSeekTarget, setSeekPerchAttr, startPhysicsLoop, sayFromPool]) // eslint-disable-line react-hooks/exhaustive-deps

  // Recognize the floating/docked YouTube popup video player card so Buddy
  // never hides behind it: hops immediately onto its top rim (zero iframe
  // occlusion) when overlapped, and rides along at 60fps during drag/resize.
  useEffect(() => {
    if (!isYouTubePopupWatch || !enabled || suppressed || !pageVisible) {
      setYtPerchAttr(false)
      if (perchedSurfaceRef.current?.feature === 'yt_popup') {
        perchedSurfaceRef.current = null
        if (enabled && !suppressed && pageVisible && !profileOpenRef.current && !vibeSheetOpenRef.current) {
          if (chatRoomActiveRef.current) hopToChatRoomSpot({ quiet: true })
          else if (isVibeMode) returnAfterTossRef.current?.()
        }
      }
      return undefined
    }

    let cancelled = false
    let mo = null
    let ro = null
    let retryTimer = null
    let settleTimer = null
    let observedEl = null
    let attempts = 0

    const syncYtCard = () => {
      if (cancelled || profileOpenRef.current || vibeSheetOpenRef.current || searchSessionRef.current || guideTargetRef.current) return
      const body = bodyRef.current
      if (!body || body.dragging || isThrownRef.current || body.stunState !== 'none') return
      const vv = readViewportMetrics()
      const roomBottom = layoutRef.current.roomBottom
      const sz = spriteSizeRef.current
      const ytObstacle = getYouTubePopupObstacle(document, vv, roomBottom)
      if (!ytObstacle || ytObstacle.mode === 'dock_list') {
        setYtPerchAttr(false)
        if (perchedSurfaceRef.current?.feature === 'yt_popup') {
          perchedSurfaceRef.current = null
          if (chatRoomActiveRef.current) hopToChatRoomSpot({ quiet: true })
          else if (isVibeMode && roamingEnabled) returnAfterTossRef.current?.()
        }
        return
      }

      if (perchedSurfaceRef.current?.feature === 'yt_popup') {
        syncSurfaceRef.current?.()
        return
      }

      const buddyBox = { left: body.x, top: body.y, right: body.x + sz, bottom: body.y + sz }
      if (!doesBoxOverlapRect(buddyBox, ytObstacle.activeRect, 4)) return

      // Buddy is hidden behind (or overlapping) the popup video card — hop clear onto its top rim!
      const seat = computeYouTubePopupSeat(ytObstacle, {
        viewport: vv,
        roomBottom,
        spriteSize: sz,
        currentX: body.x,
      })
      if (!seat) return
      perchedBubbleRef.current = null
      typingAnticRef.current = null
      wallPeekRef.current = false
      climbRef.current = null
      setClimbProp(null)
      perchedSurfaceRef.current = {
        el: ytObstacle.el,
        scroller: null,
        kind: 'grid_card',
        feature: 'yt_popup',
        offsetX: seat.offsetX,
        anchorMode: seat.anchorMode,
        avoidTopRightPx: 0,
      }
      setYtPerchAttr(seat.anchorMode === 'top')
      onShelfRef.current = true
      setOnShelf(true)
      setPersonaPose(vibeStatus === 'playing' ? 'idle' : 'sit_perch')
      body.facing = seat.facing
      if (lastFacingRef.current !== seat.facing) {
        lastFacingRef.current = seat.facing
        setFacing(seat.facing)
      }
      if (motionEnabled) {
        launchJumpTo(body, seat.x, seat.y, {
          arcHeight: Math.min(36, Math.max(14, Math.abs(body.y - seat.y) * 0.2)),
          floorYAfter: seat.y,
          crouchSec: 0,
        })
        startPhysicsLoop()
      } else {
        body.x = seat.x
        body.y = seat.y
        body.floorY = seat.y
        applyBodyDom()
      }
      const now = Date.now()
      if (now - lastYtSpeechAtRef.current > 15_000) {
        lastYtSpeechAtRef.current = now
        sayFromPool('yt_popup_perch', 2200)
      }
    }

    const scheduleYtSync = oncePerFrame(syncYtCard)
    const scheduleSettle = () => {
      scheduleYtSync()
      if (settleTimer) clearTimeout(settleTimer)
      settleTimer = setTimeout(() => {
        settleTimer = null
        scheduleYtSync()
      }, 330)
    }

    const attach = () => {
      if (cancelled) return
      const el = document.querySelector('.jdlx-yt-host')
      if (!el) {
        if (attempts < 24) {
          attempts += 1
          retryTimer = setTimeout(attach, 80)
        }
        return
      }
      observedEl = el
      if (typeof MutationObserver === 'function' && !mo) {
        mo = new MutationObserver(scheduleSettle)
        mo.observe(el, {
          attributes: true,
          attributeFilter: ['style', 'data-mode', 'data-surface', 'data-chrome', 'data-interacting'],
        })
      }
      if (typeof ResizeObserver === 'function' && !ro) {
        ro = new ResizeObserver(scheduleYtSync)
        ro.observe(el)
        const frame = el.querySelector?.('.jdlx-yt-frame-wrap')
        if (frame) ro.observe(frame)
        const bar = el.querySelector?.('.jdlx-yt-bar-collapse')
        if (bar) ro.observe(bar)
      }
      syncYtCard()
      // Recheck right after any 300ms dock/floating glide or room slide-in settles.
      settleTimer = setTimeout(() => {
        settleTimer = null
        if (!cancelled && observedEl?.isConnected) syncYtCard()
      }, 380)
    }

    attach()
    window.addEventListener('resize', scheduleYtSync, { passive: true })
    return () => {
      cancelled = true
      if (retryTimer) clearTimeout(retryTimer)
      if (settleTimer) clearTimeout(settleTimer)
      scheduleYtSync.cancel()
      mo?.disconnect()
      ro?.disconnect()
      window.removeEventListener('resize', scheduleYtSync)
    }
  }, [isYouTubePopupWatch, enabled, suppressed, pageVisible, chatRoomActive, activeRoomKey, isVibeMode, roamingEnabled, motionEnabled, vibeStatus, setYtPerchAttr, hopToChatRoomSpot, applyBodyDom, startPhysicsLoop, sayFromPool])

  // Celebrate joyfully with a spin-hop & sparkles when the user switches Buddy's outfit!
  const currentCostumeId = prefs?.costumeId || 'classic_gold'
  useEffect(() => {
    const prev = prevCostumeIdRef.current
    prevCostumeIdRef.current = currentCostumeId
    if (prev === currentCostumeId || !enabled || suppressed || !pageVisible) return undefined
    const body = bodyRef.current
    if (!body || body.dragging || body.stunState !== 'none') return undefined
    if (motionEnabled && !profileEmergeRef.current) {
      applyVerticalHop(body, -210, { spin: true })
      emitParticles('sparkle', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current / 2, 7)
      startPhysicsLoop()
    }
    const pool = currentCostumeId === 'obsidian_night'
      ? 'outfit_obsidian'
      : currentCostumeId === 'mint_chill'
        ? 'outfit_mint'
        : 'outfit_gold'
    triggerHaptic('light')
    sayFromPool(pool, 2500)
    return undefined
  }, [currentCostumeId, enabled, suppressed, pageVisible, motionEnabled, emitParticles, startPhysicsLoop, sayFromPool])

  // Cute human-like reactions when focusing/typing in Profile Name, Username, or Bio bars!
  // Privacy-safe: inspects ONLY static field enum & numeric `value.length` (zero text read).
  useEffect(() => {
    if (!profileOpen || !enabled || suppressed || !pageVisible) return undefined
    let lastTypingSayAt = 0
    let lastField = null
    let lastLen = 0

    const reactToField = (inputEl, { fromInput = false } = {}) => {
      const field = resolveProfileFieldFocus(inputEl)
      if (!field) return
      const body = bodyRef.current
      if (!body || body.dragging || body.stunState !== 'none') return
      const wrapper = inputEl.closest?.(`[data-buddy-surface="${field}"]`) || inputEl
      if (!isElementVisibleForBuddy(wrapper, { minWidth: 24, minHeight: 20 })) return
      const dialogEl = document.querySelector('[data-buddy-profile-dialog="true"]')
      const scroller = dialogEl?.querySelector?.('.overflow-y-auto') || null
      const vv = readViewportMetrics()
      const sz = spriteSizeRef.current
      const rect = wrapper.getBoundingClientRect()
      const len = Number(inputEl.value?.length) || 0

      if (!fromInput || lastField !== field) {
        const seat = computeProfileSurfaceSeat(rect, {
          feature: field,
          avoidTopRightPx: 14,
          viewport: vv,
          spriteSize: sz,
        })
        if (!seat) return
        profileEmergeRef.current = null
        clearProfileClip()
        isThrownRef.current = false
        lastField = field
        lastLen = len
        profileAnchorRef.current = {
          anchorMode: 'profile_surface',
          el: wrapper,
          dialogEl,
          scroller,
          feature: field,
          offsetX: seat.offsetX,
          avoidTopRightPx: 14,
          scrollable: true,
        }
        onShelfRef.current = true
        setOnShelf(true)
        setPersonaPose('inspect_type')
        if (motionEnabled) {
          launchJumpTo(body, seat.x, seat.y, {
            arcHeight: Math.min(44, Math.max(18, Math.abs(body.y - seat.y) * 0.25)),
            floorYAfter: seat.y,
            crouchSec: 0.05,
          })
          emitParticles('sparkle', seat.x + sz / 2, seat.y + sz / 2, 3)
          startPhysicsLoop()
        } else {
          body.x = seat.x
          body.y = seat.y
          body.floorY = seat.y
          body.onGround = true
          applyBodyDom()
        }
        const now = Date.now()
        if (now - lastTypingSayAt > 2500) {
          lastTypingSayAt = now
          sayFromPool(getProfileSurfaceLinePool(field), 2400)
        }
        return
      }

      if (len === lastLen) return
      lastLen = len
      // Gentle physical glance along the field rim driven purely by numeric length
      if (motionEnabled && body.onGround && body.moveMode !== 'jump_arc') {
        const ratio = ((len % 16) <= 8 ? (len % 16) / 8 : (16 - (len % 16)) / 8)
        const minFieldX = rect.left + 12
        const maxFieldX = Math.max(minFieldX, rect.right - sz - 14)
        const scanX = Math.round(minFieldX + (maxFieldX - minFieldX) * (0.18 + ratio * 0.78))
        if (Math.abs(scanX - body.x) > 12) {
          const clampedY = computeProfileSurfaceSeat(rect, { feature: field, preferX: scanX, avoidTopRightPx: 14, viewport: vv, spriteSize: sz })?.y ?? body.floorY
          startMoveTo(body, scanX, 'walk', clampedY)
          startPhysicsLoop()
        }
        if (profileAnchorRef.current?.feature === field) {
          profileAnchorRef.current.offsetX = scanX - rect.left
        }
      }
      const now = Date.now()
      if (len > 0 && now - lastTypingSayAt > 7500) {
        lastTypingSayAt = now
        sayFromPool(getProfileSurfaceLinePool(field, { typing: true }), 2200)
      }
    }

    const onFocusIn = (e) => reactToField(e.target)
    const onInput = (e) => reactToField(e.target, { fromInput: true })
    document.addEventListener('focusin', onFocusIn, true)
    document.addEventListener('input', onInput, true)
    return () => {
      document.removeEventListener('focusin', onFocusIn, true)
      document.removeEventListener('input', onInput, true)
    }
  }, [profileOpen, enabled, suppressed, pageVisible, motionEnabled, clearProfileClip, applyBodyDom, emitParticles, startPhysicsLoop, sayFromPool])

  // Global search-bar magnifying glass reaction (ANY search bar anywhere in the app!)
  // Privacy-safe: inspects ONLY static category enum & numeric `el.value.length`.
  useEffect(() => {
    if (!enabled || suppressed || !pageVisible || isQuietMode) return undefined

    const endSearchSession = (delayMs = 1100) => {
      clearTimer('searchBlur')
      clearTimer('searchResultCheck')
      timersRef.current.searchBlur = setTimeout(() => {
        timersRef.current.searchBlur = null
        const activeEl = document.activeElement
        if (activeEl && isSearchInputElement(activeEl)) return
        searchSessionRef.current = null
        setSearchActive(false)
        if (!guideTargetRef.current) setHighlightTarget(null)
        if (!activeHint && !perchedSurfaceRef.current && !perchedBubbleRef.current && !isThrownRef.current && bodyRef.current?.stunState === 'none') {
          if (isVibeMode) {
            hopToAnyGridCard({ preferCurrentTrack: vibeStatus === 'playing', quiet: true })
          } else if (!chatRoomActiveRef.current && !isBottomLedgeMode) {
            returnAfterTossRef.current?.()
          }
        }
      }, delayMs)
    }

    const inspectVibeSearchOutcome = (session) => {
      if (!session || session.category !== 'music' || session.lastLen <= 0 || session.resultChecked) return
      clearTimer('searchResultCheck')
      timersRef.current.searchResultCheck = setTimeout(() => {
        timersRef.current.searchResultCheck = null
        const cur = searchSessionRef.current
        if (!cur || cur !== session || cur.lastLen <= 0) return
        const spinning = Boolean(document.querySelector('.jdlx-vibe-page .vd-search-spin'))
        if (spinning) {
          inspectVibeSearchOutcome(session)
          return
        }
        cur.resultChecked = true
        const count = document.querySelectorAll('.jdlx-vibe-page .vd-track').length
        const emptyNotice = Boolean(document.querySelector('.jdlx-vibe-page .vd-notice'))
        const b = bodyRef.current
        if (!b || b.dragging || isThrownRef.current || b.stunState !== 'none') return
        if (count > 0 && !emptyNotice) {
          if (motionEnabled) {
            applyVerticalHop(b, -150)
            emitParticles('sparkle', b.x + spriteSizeRef.current / 2, b.y + spriteSizeRef.current / 2, 5)
            startPhysicsLoop()
          }
          sayFromPool('search_found', 2000)
        } else if (emptyNotice || count === 0) {
          sayFromPool('search_empty', 2400)
        }
      }, 650)
    }

    const engageSearch = (inputEl, { fromInput = false, submitted = false } = {}) => {
      if (!isSearchInputElement(inputEl)) return
      const shellEl = getSearchContainerElement(inputEl)
      if (!shellEl || !isElementVisibleForBuddy(shellEl, { minWidth: 24, minHeight: 20 })) return
      const body = bodyRef.current
      if (!body || body.dragging || isThrownRef.current || body.stunState !== 'none') return

      clearTimer('searchBlur')
      const len = Number(inputEl.value?.length) || 0
      const category = classifySearchCategory(inputEl)
      const featureKey = category === 'music' ? 'vibe_search' : category
      const vv = readViewportMetrics()
      const sz = spriteSizeRef.current
      const rect = shellEl.getBoundingClientRect()
      const bounds = getElementClipBounds(shellEl, vv, layoutRef.current.roomBottom)
      const seat = computeSurfacePerchSeat(rect, {
        kind: 'search',
        feature: featureKey,
        viewport: vv,
        bounds,
        spriteSize: sz,
      })
      if (!seat) return

      const now = Date.now()
      const existing = searchSessionRef.current
      const sameBar = existing && existing.inputEl === inputEl
      if (!sameBar) {
        const session = {
          inputEl,
          shellEl,
          scroller: bounds.scroller,
          category,
          anchorMode: seat.anchorMode,
          lastLen: len,
          lastSpeechAt: now,
          resultChecked: false,
          hadInput: len > 0,
        }
        searchSessionRef.current = session
        perchedSurfaceRef.current = null
        perchedBubbleRef.current = null
        typingAnticRef.current = null
        setSearchActive(true)
        setHighlightTarget({ kind: 'search', feature: featureKey })
        onShelfRef.current = true
        setOnShelf(true)
        const targetX = seat.anchorMode === 'top' && len > 0
          ? computeSearchScanX(rect, len, { feature: featureKey, viewport: vv, bounds, spriteSize: sz }) ?? seat.x
          : seat.x
        if (motionEnabled) {
          launchJumpTo(body, targetX, seat.y, {
            arcHeight: Math.min(46, Math.max(16, Math.abs(body.y - seat.y) * 0.25)),
            floorYAfter: seat.y,
            crouchSec: 0.05,
          })
          emitParticles('sparkle', targetX + sz / 2, seat.y + sz / 2, 4)
          startPhysicsLoop()
        } else {
          body.x = targetX
          body.y = seat.y
          body.floorY = seat.y
          body.onGround = true
          body.facing = seat.facing
          applyBodyDom()
        }
        syncSpotlightDom()
        sayFromPool(getSearchLinePool(category), 2500)
        if (category === 'music' && len > 0) inspectVibeSearchOutcome(session)
        return
      }

      // Already watching this exact search bar: sweep magnifying glass with real physics!
      existing.shellEl = shellEl
      existing.anchorMode = seat.anchorMode
      if (len > 0) {
        existing.hadInput = true
        if (len !== existing.lastLen) existing.resultChecked = false
      }
      existing.lastLen = len
      if (!searchActiveRef.current) setSearchActive(true)
      syncSpotlightDom()

      if (fromInput && len > 0 && seat.anchorMode === 'top' && motionEnabled && body.onGround && body.moveMode !== 'jump_arc') {
        const scanX = computeSearchScanX(rect, len, { feature: featureKey, viewport: vv, bounds, spriteSize: sz })
        if (scanX != null && Math.abs(scanX - body.x) > 10) {
          startMoveTo(body, scanX, 'walk', seat.y)
          startPhysicsLoop()
        }
      }
      if (fromInput && len > 0 && now - existing.lastSpeechAt > 8500) {
        existing.lastSpeechAt = now
        sayFromPool(getSearchLinePool(category), 2100)
      }
      if ((fromInput || submitted) && category === 'music' && len > 0) {
        inspectVibeSearchOutcome(existing)
      }
      if (submitted && len > 0 && category !== 'music' && motionEnabled) {
        applyVerticalHop(body, -135)
        emitParticles('sparkle', body.x + sz / 2, body.y + sz / 2, 4)
        startPhysicsLoop()
        sayFromPool('search_found', 1800)
      }
    }

    const onFocusIn = (e) => {
      if (isSearchInputElement(e.target)) engageSearch(e.target)
    }
    const onInput = (e) => {
      if (isSearchInputElement(e.target)) engageSearch(e.target, { fromInput: true })
    }
    const onKeyDown = (e) => {
      if (e.key === 'Enter' && !e.isComposing && isSearchInputElement(e.target)) {
        engageSearch(e.target, { submitted: true })
      }
    }
    const onFocusOut = (e) => {
      if (searchSessionRef.current && e.target === searchSessionRef.current.inputEl) {
        endSearchSession(1100)
      }
    }
    const onClearSearchClick = (e) => {
      const btn = e.target?.closest?.('button[aria-label="Clear search"], button[aria-label="Clear blocked user search"]')
      const sess = searchSessionRef.current
      if (!btn || !sess) return
      sess.lastLen = 0
      sess.resultChecked = false
      clearTimer('searchResultCheck')
      const body = bodyRef.current
      if (body && sess.anchorMode === 'top' && sess.shellEl?.isConnected && motionEnabled && body.onGround) {
        const vv = readViewportMetrics()
        const rect = sess.shellEl.getBoundingClientRect()
        const bounds = getElementClipBounds(sess.shellEl, vv, layoutRef.current.roomBottom)
        const seat = computeSurfacePerchSeat(rect, {
          kind: 'search',
          feature: sess.category === 'music' ? 'vibe_search' : sess.category,
          viewport: vv,
          bounds,
          spriteSize: spriteSizeRef.current,
        })
        if (seat && Math.abs(seat.x - body.x) > 8) {
          startMoveTo(body, seat.x, 'walk', seat.y)
          startPhysicsLoop()
        }
      }
    }

    document.addEventListener('focusin', onFocusIn, true)
    document.addEventListener('input', onInput, true)
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('focusout', onFocusOut, true)
    document.addEventListener('click', onClearSearchClick, true)

    // Pick up an already-focused search bar immediately on mount/route settle
    if (document.activeElement && isSearchInputElement(document.activeElement)) {
      engageSearch(document.activeElement)
    }

    return () => {
      document.removeEventListener('focusin', onFocusIn, true)
      document.removeEventListener('input', onInput, true)
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('focusout', onFocusOut, true)
      document.removeEventListener('click', onClearSearchClick, true)
      clearTimer('searchBlur')
      clearTimer('searchResultCheck')
    }
  }, [
    enabled,
    suppressed,
    pageVisible,
    isQuietMode,
    isVibeMode,
    isBottomLedgeMode,
    motionEnabled,
    activeHint,
    vibeStatus,
    getSearchLinePool,
    hopToAnyGridCard,
    applyBodyDom,
    syncSpotlightDom,
    emitParticles,
    sayFromPool,
    startPhysicsLoop,
    clearTimer,
  ])

  // Randomly react while user is typing (only when Buddy "feels like it"!)
  // Uses strictly numeric `signals.typingLength` — never reads text content.
  const isTypingActive = Boolean(signals?.isTyping)
  const typingLength = Number(signals?.typingLength) || 0

  const typingSweetKind = signals?.typingSweetKind || null

  useEffect(() => {
    clearTimer('typingAntic')
    clearTimer('typingLeave')
    clearTimer('typingSlow')
    if (!chatRoomActive || !roamingEnabled || !enabled || suppressed || !pageVisible || !motionEnabled) {
      return undefined
    }

    const body = bodyRef.current
    if (!isTypingActive) {
      typingLongSaidRef.current = false
      typingSessionStartRef.current = 0
      lastTypingSweetRef.current = null
      if (typingAnticRef.current) {
        timersRef.current.typingLeave = setTimeout(() => {
          timersRef.current.typingLeave = null
          typingAnticRef.current = null
          if (!isThrownRef.current && bodyRef.current?.stunState === 'none' && !bodyRef.current?.dragging) {
            hopToChatRoomSpot()
          }
        }, 1250)
      }
      return undefined
    }

    // Special sweet typing reaction ("i love you" / "i miss you") — strictly enum!
    if (!typingSweetKind) {
      lastTypingSweetRef.current = null
    } else if (typingSweetKind !== lastTypingSweetRef.current && body && !body.dragging && !isThrownRef.current && body.stunState === 'none') {
      lastTypingSweetRef.current = typingSweetKind
      const compEl = composerRef?.current
      const isLove = typingSweetKind === 'love'
      const linePool = isLove ? 'sweet_love' : 'sweet_miss'
      if (compEl) {
        const compRect = compEl.getBoundingClientRect()
        const sz = spriteSizeRef.current
        const targetX = Math.round(
          clamp(compRect.left + compRect.width * 0.5 - sz / 2, Math.max(8, compRect.left + 44), Math.min(layoutRef.current.viewportW - sz - 8, compRect.right - sz - 22))
        )
        const rimY = buddyFloorY(layoutRef.current.roomBottom, sz)
        perchedBubbleRef.current = null
        typingAnticRef.current = { kind: isLove ? 'sweet_love' : 'sweet_miss', pose: typingSweetKind, linePool, ratioX: 0.5 }
        onShelfRef.current = true
        setOnShelf(true)
        setPersonaPose(typingSweetKind)
        launchJumpTo(body, targetX, rimY, {
          arcHeight: Math.min(48, Math.max(24, Math.abs(body.y - rimY) * 0.28)),
          floorYAfter: rimY,
          spin: isLove,
          crouchSec: 0.06,
        })
        emitParticles(isLove ? 'heart' : 'sparkle', targetX + sz / 2, rimY + sz / 2, isLove ? 7 : 5)
        startPhysicsLoop()
      } else {
        setPersonaPose(typingSweetKind)
        applyVerticalHop(body, isLove ? -200 : -140, { spin: isLove })
        emitParticles(isLove ? 'heart' : 'sparkle', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current / 2, 6)
        startPhysicsLoop()
      }
      sayFromPool(linePool, 3200)
      return undefined
    }

    // Long message reaction (strictly numeric length >= 100 chars — zero text access!)
    if (typingLength >= 100 && !typingLongSaidRef.current && body && !body.dragging && !isThrownRef.current && body.stunState === 'none') {
      typingLongSaidRef.current = true
      const compEl = composerRef?.current
      if (compEl && !typingAnticRef.current) {
        const compRect = compEl.getBoundingClientRect()
        const antic = pickTypingComposerAntic({
          composerRect: compRect,
          roomBottom: layoutRef.current.roomBottom,
          viewportW: layoutRef.current.viewportW,
          spriteSize: spriteSizeRef.current,
          typingLength,
          lastAntic: lastTypingAnticRef.current,
          triggerChance: 1,
        })
        if (antic) {
          perchedBubbleRef.current = null
          typingAnticRef.current = { ...antic, pose: 'laugh', linePool: 'typing_long' }
          lastTypingAnticRef.current = antic.kind
          onShelfRef.current = true
          setOnShelf(true)
          setPersonaPose('laugh')
          launchJumpTo(body, antic.x, antic.y, {
            arcHeight: Math.min(46, Math.max(24, Math.abs(body.y - antic.y) * 0.25)),
            floorYAfter: antic.y,
            crouchSec: 0.06,
          })
          emitParticles('sparkle', antic.x + spriteSizeRef.current / 2, antic.y + spriteSizeRef.current / 2, 5)
          startPhysicsLoop()
        }
      } else {
        setPersonaPose('laugh')
        applyVerticalHop(body, -165)
        emitParticles('sparkle', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current / 2, 4)
        startPhysicsLoop()
      }
      sayFromPool('typing_long', 2900)
    }

    if (!typingSessionStartRef.current) {
      typingSessionStartRef.current = Date.now()
    }

    // Slow typing reaction: if user stays typing continuously >= 18s (measured from session start), nudge playfully!
    if (Date.now() >= typingSlowCooldownRef.current && body && !body.dragging && !isThrownRef.current && body.stunState === 'none') {
      const elapsedMs = Date.now() - typingSessionStartRef.current
      const waitMs = Math.max(800, 18_000 - elapsedMs)
      timersRef.current.typingSlow = setTimeout(() => {
        timersRef.current.typingSlow = null
        const curBody = bodyRef.current
        if (!curBody || curBody.dragging || isThrownRef.current || curBody.stunState !== 'none') return
        if (Math.random() > 0.78) {
          typingSlowCooldownRef.current = Date.now() + 14_000
          return
        }
        typingSlowCooldownRef.current = Date.now() + 26_000
        const compEl = composerRef?.current
        if (compEl && !typingAnticRef.current) {
          const compRect = compEl.getBoundingClientRect()
          const antic = pickTypingComposerAntic({
            composerRect: compRect,
            roomBottom: layoutRef.current.roomBottom,
            viewportW: layoutRef.current.viewportW,
            spriteSize: spriteSizeRef.current,
            typingLength,
            lastAntic: lastTypingAnticRef.current,
            triggerChance: 1,
          })
          if (antic) {
            perchedBubbleRef.current = null
            typingAnticRef.current = { ...antic, pose: 'think', linePool: 'typing_slow' }
            onShelfRef.current = true
            setOnShelf(true)
            setPersonaPose('think')
            launchJumpTo(curBody, antic.x, antic.y, {
              arcHeight: 34,
              floorYAfter: antic.y,
              crouchSec: 0.07,
            })
            startPhysicsLoop()
          }
        } else {
          setPersonaPose('think')
          applyVerticalHop(curBody, -135)
          startPhysicsLoop()
        }
        sayFromPool('typing_slow', 3100)
      }, waitMs)
    }

    // If already inspecting along the text bar, stroll smoothly with numeric typing length!
    if (typingAnticRef.current?.kind === 'composer_inspect' && body && !body.dragging && !isThrownRef.current && body.stunState === 'none') {
      const compRect = composerRef?.current?.getBoundingClientRect?.()
      if (compRect && compRect.width >= spriteSizeRef.current + 44) {
        const sz = spriteSizeRef.current
        const safeLeft = Math.max(8, compRect.left + 44)
        const safeRight = Math.min(layoutRef.current.viewportW - sz - 8, compRect.right - sz - 22)
        const ratio = Math.min(1, Math.max(0.08, (Math.max(1, typingLength) % 36) / 36))
        const targetX = Math.round(safeLeft + Math.max(0, safeRight - safeLeft) * ratio)
        const rimY = buddyFloorY(layoutRef.current.roomBottom, sz)
        if (Math.abs(targetX - body.x) > 16 && body.onGround) {
          startMoveTo(body, targetX, 'walk', rimY)
          startPhysicsLoop()
        }
      }
      return undefined
    }

    // Otherwise roll randomly (cooldown prevents spam) to jump onto the composer bar!
    const now = Date.now()
    if (typingAnticRef.current || now < typingCooldownRef.current) return undefined

    timersRef.current.typingAntic = setTimeout(() => {
      timersRef.current.typingAntic = null
      const curBody = bodyRef.current
      const compEl = composerRef?.current
      if (!curBody || !compEl || curBody.dragging || isThrownRef.current || curBody.stunState !== 'none') return
      const compRect = compEl.getBoundingClientRect()
      const vv = readViewportMetrics()
      const ytObstacle = getYouTubePopupObstacle(document, vv, layoutRef.current.roomBottom)
      const antic = pickTypingComposerAntic({
        composerRect: compRect,
        roomBottom: layoutRef.current.roomBottom,
        viewportW: layoutRef.current.viewportW,
        spriteSize: spriteSizeRef.current,
        typingLength,
        lastAntic: lastTypingAnticRef.current,
        triggerChance: 0.62,
        obstacles: ytObstacle ? [ytObstacle.activeRect] : [],
      })
      if (!antic) {
        typingCooldownRef.current = Date.now() + 7200
        return
      }
      perchedBubbleRef.current = null
      typingAnticRef.current = antic
      lastTypingAnticRef.current = antic.kind
      typingCooldownRef.current = Date.now() + 11_000 + Math.round(Math.random() * 6000)
      onShelfRef.current = true
      setOnShelf(true)
      setPersonaPose(antic.pose)
      launchJumpTo(curBody, antic.x, antic.y, {
        arcHeight: Math.min(44, Math.max(22, Math.abs(curBody.y - antic.y) * 0.25)),
        floorYAfter: antic.y,
        crouchSec: 0.07,
      })
      startPhysicsLoop()
      if (Math.random() < 0.6) {
        clearTimer('typingSay')
        timersRef.current.typingSay = setTimeout(() => {
          timersRef.current.typingSay = null
          if (typingAnticRef.current?.kind === antic.kind && !isThrownRef.current && bodyRef.current?.stunState === 'none') {
            sayFromPool(antic.linePool, 2400)
          }
        }, 560)
      }
    }, 450)

    return () => clearTimer('typingAntic')
  }, [
    chatRoomActive,
    roamingEnabled,
    enabled,
    suppressed,
    pageVisible,
    motionEnabled,
    activeRoomKey,
    isTypingActive,
    typingLength,
    typingSweetKind,
    composerRef,
    hopToChatRoomSpot,
    sayFromPool,
    emitParticles,
    startPhysicsLoop,
    clearTimer,
  ])

  useEffect(() => {
    const msgId = lastMessageMeta?.id ?? null
    if (!chatRoomActive || !msgId) {
      seenMsgRef.current = { roomId, msgId }
      return undefined
    }
    const prev = seenMsgRef.current
    seenMsgRef.current = { roomId, msgId }
    if (prev.roomId !== roomId || prev.msgId == null || prev.msgId === msgId) return undefined
    if (!enabled || suppressed || !pageVisible || !motionEnabled || isThrownRef.current || bodyRef.current?.stunState !== 'none') return undefined

    const now = Date.now()
    const sweetKind = lastMessageMeta.sweetKind || null

    // Special "i love you" / "i miss you" reaction -> leap RIGHT onto that exact message bubble!
    if (sweetKind === 'love' || sweetKind === 'miss') {
      const isLove = sweetKind === 'love'
      const linePool = isLove ? 'sweet_love' : 'sweet_miss'
      clearTimer('msgHop')
      clearTimer('msgPose')
      typingAnticRef.current = null
      const leapToExactBubble = () => {
        const curBody = bodyRef.current
        const container = messagesContainerRef?.current
        if (!curBody || curBody.dragging || isThrownRef.current || curBody.stunState !== 'none') return
        const el = findBubbleElement(container, msgId)
        const cRect = container?.getBoundingClientRect?.()
        const sz = spriteSizeRef.current
        if (el && cRect) {
          const r = el.getBoundingClientRect()
          if (r.top >= cRect.top + sz * 0.6 && r.top <= cRect.bottom + 12) {
            const targetX = Math.round(
              clamp(
                lastMessageMeta.isMine ? r.right - sz - 14 : r.left + 14,
                Math.max(6, cRect.left + 6),
                Math.min(layoutRef.current.viewportW - sz - 6, cRect.right - sz - 6)
              )
            )
            const targetY = Math.round(r.top - sz + 5)
            perchedBubbleRef.current = { id: msgId, offsetX: targetX - r.left }
            onShelfRef.current = true
            setOnShelf(true)
            setPersonaPose(sweetKind)
            launchJumpTo(curBody, targetX, targetY, {
              arcHeight: Math.min(54, Math.max(26, Math.abs(curBody.y - targetY) * 0.28)),
              floorYAfter: targetY,
              spin: isLove,
              crouchSec: 0.06,
            })
            emitParticles(isLove ? 'heart' : 'sparkle', targetX + sz / 2, targetY + sz / 2, isLove ? 8 : 5)
            startPhysicsLoop()
            sayFromPool(linePool, 3600)
            timersRef.current.msgPose = setTimeout(() => {
              timersRef.current.msgPose = null
              if (!bodyRef.current?.dragging && !isThrownRef.current && bodyRef.current?.stunState === 'none') {
                setPersonaPose('sit_perch')
              }
            }, 4800)
            return
          }
        }
        // Fallback when bubble is just mounting/scrolling
        setPersonaPose(sweetKind)
        if (roamingEnabled) hopToChatRoomSpot({ preferNewest: true, quiet: true })
        emitParticles(isLove ? 'heart' : 'sparkle', curBody.x + sz / 2, curBody.y + sz / 2, isLove ? 7 : 5)
        sayFromPool(linePool, 3600)
        timersRef.current.msgPose = setTimeout(() => {
          timersRef.current.msgPose = null
          if (!bodyRef.current?.dragging && !isThrownRef.current && bodyRef.current?.stunState === 'none') {
            setPersonaPose('sit_perch')
          }
        }, 4800)
      }
      timersRef.current.msgHop = setTimeout(() => {
        timersRef.current.msgHop = null
        leapToExactBubble()
      }, 220)
      return undefined
    }

    if (lastMessageMeta.isMine) {
      setPersonaPose('laugh')
      applyVerticalHop(bodyRef.current, -175)
      emitParticles('sparkle', bodyRef.current.x + spriteSizeRef.current / 2, bodyRef.current.y + spriteSizeRef.current / 2, 4)
      startPhysicsLoop()
      if (now - lastMsgSpeechAtRef.current > 9000) {
        lastMsgSpeechAtRef.current = now
        sayFromPool('chat_new_msg', 1800)
      }
      clearTimer('msgPose')
      timersRef.current.msgPose = setTimeout(() => {
        timersRef.current.msgPose = null
        if (!bodyRef.current?.dragging && !isThrownRef.current && bodyRef.current?.stunState === 'none') {
          setPersonaPose('sit_perch')
        }
      }, 1700)
    } else if (roamingEnabled && !isTypingRef.current) {
      clearTimer('msgHop')
      timersRef.current.msgHop = setTimeout(() => {
        timersRef.current.msgHop = null
        hopToChatRoomSpot({ preferNewest: true })
      }, 750)
    }
    return undefined
  }, [chatRoomActive, roomId, lastMessageMeta, enabled, suppressed, pageVisible, motionEnabled, roamingEnabled, messagesContainerRef, emitParticles, startPhysicsLoop, sayFromPool, hopToChatRoomSpot, clearTimer])

  // Reset persona intro smoothly whenever page mode changes
  useEffect(() => {
    clearTimer('persona')
    clearTimer('loginHero')
    loginHeroActiveRef.current = false
    if (!isLoginMode) loginWelcomedRef.current = false
    if (!chatRoomActive) {
      setOnShelf(false)
      onShelfRef.current = false
      perchedBubbleRef.current = null
    }
    if (isQuietMode) {
      setPersonaPose('sit_perch')
      return undefined
    }
    if (isVibeMode) {
      setPersonaPose('idle')
      return undefined
    }
    if (chatRoomActive) return undefined

    // Memorable two-beat welcome on EVERY /login visit (new & returning, mobile & desktop!):
    // Beat 1: "Hiii! I'm your JDLX Buddy!" -> Beat 2: "Welcome to JDLX Chat! 👋"
    if (isLoginMode) {
      // Closing the keyboard or returning from background is the same visit.
      if (loginWelcomedRef.current) {
        setPersonaPose('sit_perch')
        return undefined
      }
      setPersonaPose('greet')
      if (enabled && !suppressed && pageVisible) {
        const vv = readViewportMetrics()
        const viewportW = vv.w
        const viewportH = vv.h
        const wideHero = viewportW >= 920 && viewportH >= 520
        const sz = viewportW >= 768 ? LOGIN_DESKTOP_SPRITE_PX : LOGIN_MOBILE_SPRITE_PX
        const floorY = Math.max(48, vv.top + viewportH - (viewportW >= 768 ? 18 : 20) - sz)
        const targetX = wideHero ? Math.max(36, Math.round(viewportW * 0.5 - 305)) : vv.left + 16
        const targetY = wideHero ? Math.round(vv.top + viewportH * 0.49) : vv.top + 14

        if (motionEnabled && bodyRef.current) {
          const body = bodyRef.current
          loginHeroActiveRef.current = true
          body.x = wideHero ? 6 : vv.left + 2
          body.y = wideHero ? Math.min(floorY, targetY + 42) : vv.top + 52
          body.vx = 0
          body.vy = 0
          body.onGround = true
          body.facing = 'right'
          applyBodyDom()
          launchJumpTo(body, targetX, targetY, {
            arcHeight: wideHero ? 56 : 24,
            floorYAfter: targetY,
            spin: false,
            crouchSec: 0,
          })
          startPhysicsLoop()
        }

        timersRef.current.persona = setTimeout(() => {
          timersRef.current.persona = null
          setPersonaPose('greet')
          const curBody = bodyRef.current
          if (curBody) emitParticles('sparkle', curBody.x + sz / 2, curBody.y + sz / 2, 6)
          sayFromPool('login_hi', 2300)

          timersRef.current.loginWelcomeBeat = setTimeout(() => {
            timersRef.current.loginWelcomeBeat = null
            if (bodyRef.current && !bodyRef.current.dragging && bodyRef.current.stunState === 'none') {
              if (motionEnabled) {
                applyVerticalHop(bodyRef.current, -120)
                startPhysicsLoop()
              }
              loginWelcomedRef.current = true
              sayFromPool('login_welcome_line', 3200)
            }
          }, 2350)
        }, motionEnabled ? 620 : 120)

        // After welcoming the user, desktop hops to bottom ledge; mobile rests cleanly in top-left corner away from APK/footer!
        timersRef.current.loginHero = setTimeout(() => {
          timersRef.current.loginHero = null
          if (!loginHeroActiveRef.current) return
          loginHeroActiveRef.current = false
          const curBody = bodyRef.current
          if (!curBody || curBody.dragging || isThrownRef.current || curBody.stunState !== 'none') return
          if (wideHero && motionEnabled) {
            setPersonaPose('idle')
            const dropX = Math.max(16, Math.min(viewportW - sz - 16, targetX - 40))
            launchJumpTo(curBody, dropX, floorY, { arcHeight: 38, floorYAfter: floorY, crouchSec: 0.08 })
            startPhysicsLoop()
          } else {
            setPersonaPose('sit_perch')
          }
        }, 7200)
      }
      return () => {
        clearTimer('persona')
        clearTimer('loginWelcomeBeat')
        clearTimer('loginHero')
      }
    }

    setPersonaPose('peek')
    if (enabled && !suppressed && pageVisible) {
      timersRef.current.persona = setTimeout(() => {
        timersRef.current.persona = null
        setPersonaPose('greet')
        timersRef.current.persona = setTimeout(() => {
          timersRef.current.persona = null
          setPersonaPose('idle')
        }, BUDDY_TIMINGS.greetMs)
      }, isChatMode ? 5200 : 2800)
    }
    return () => clearTimer('persona')
  }, [pageMode, chatRoomActive, isQuietMode, isVibeMode, isLoginMode, isChatMode, enabled, suppressed, pageVisible, motionEnabled, applyBodyDom, emitParticles, startPhysicsLoop, sayFromPool, clearTimer])

  // Track slow Vibe buffering / errors + play/pause/track-change real-physics reactions!
  useEffect(() => {
    clearTimer('vibeBuf')
    setVibeSlowBuffering(false)
    const prevStatus = prevVibeStatusRef.current
    const prevTrack = prevVibeTrackIdRef.current
    prevVibeStatusRef.current = vibeStatus
    prevVibeTrackIdRef.current = vibeTrackId

    if (!enabled || !vibeEnabled || suppressed || !pageVisible) return undefined
    const body = bodyRef.current
    const canAnimate = !suppressed && pageVisible && motionEnabled && body && !body.dragging && !isThrownRef.current && body.stunState === 'none'
    const now = Date.now()

    if (vibeStatus === 'playing' && prevStatus !== 'playing') {
      const next = VIBE_STAGE_STATES[vibeRoutineIdxRef.current % VIBE_STAGE_STATES.length]
      setVibeRoutine(next)
      if (canAnimate) {
        applyVerticalHop(body, -195)
        emitParticles('sparkle', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current / 2, 6)
        startPhysicsLoop()
      }
      if (isVibeMode && now - lastVibeSpeechAtRef.current > 12_000) {
        lastVibeSpeechAtRef.current = now
        sayFromPool('vibe_play', 2400)
      }
    } else if (vibeStatus === 'playing' && vibeTrackId != null && prevTrack != null && String(vibeTrackId) !== String(prevTrack)) {
      vibeRoutineIdxRef.current += 1
      setVibeRoutine(VIBE_STAGE_STATES[vibeRoutineIdxRef.current % VIBE_STAGE_STATES.length])
      if (canAnimate) {
        applyVerticalHop(body, -235, { spin: true })
        emitParticles('sparkle', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current / 2, 7)
        startPhysicsLoop()
      }
      if (isVibeMode && now - lastVibeSpeechAtRef.current > 7000) {
        lastVibeSpeechAtRef.current = now
        sayFromPool('vibe_track_change', 2400)
      }
    } else if (vibeStatus === 'paused' && prevStatus === 'playing' && isVibeMode && now - lastVibeSpeechAtRef.current > 18_000) {
      lastVibeSpeechAtRef.current = now
      sayFromPool('vibe_pause', 2100)
    }

    if (vibeStatus === 'loading' || vibeStatus === 'buffering') {
      timersRef.current.vibeBuf = setTimeout(() => {
        timersRef.current.vibeBuf = null
        setVibeSlowBuffering(true)
      }, BUDDY_TIMINGS.vibeSlowBufferMs)
    } else if (vibeStatus === 'error' && (prevStatus !== 'error' || prevTrack !== vibeTrackId)) {
      setRepeatedErrorCount(errorTrackerRef.current.record('vibe_error'))
    }
    return () => clearTimer('vibeBuf')
  }, [enabled, vibeEnabled, vibeStatus, vibeTrackId, isVibeMode, suppressed, pageVisible, motionEnabled, emitParticles, startPhysicsLoop, sayFromPool, clearTimer])

  useEffect(() => {
    const tick = Number(signals?.errorTick) || 0
    if (tick > lastErrorTickRef.current) {
      lastErrorTickRef.current = tick
      setRepeatedErrorCount(errorTrackerRef.current.record('app_error'))
    }
  }, [signals?.errorTick])

  useEffect(() => {
    const tick = Number(signals?.celebrateTick) || 0
    if (tick > lastCelebrateTickRef.current) {
      lastCelebrateTickRef.current = tick
      setIsAsleep(false)
      setIsIdleNudgeReady(false)
      setCelebrating(true)
      if (motionEnabled && enabled && !suppressed && pageVisible) {
        const body = bodyRef.current
        applyVerticalHop(body, -260, { spin: true })
        emitParticles('sparkle', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current / 2, 6)
        startPhysicsLoop()
      }
      clearTimer('celebrate')
      timersRef.current.celebrate = setTimeout(() => {
        timersRef.current.celebrate = null
        setCelebrating(false)
      }, BUDDY_TIMINGS.celebrateMs)
    }
  }, [signals?.celebrateTick, motionEnabled, enabled, suppressed, pageVisible, emitParticles, startPhysicsLoop, clearTimer])

  // Inactivity timer -> cozy sleep
  const resetActivity = useCallback(() => {
    setIsAsleep(false)
    setIsIdleNudgeReady(false)
    clearTimer('idleNudge')
    clearTimer('sleep')
    if (!enabled || suppressed || !pageVisible || isQuietMode) return
    if (vibeEnabled && vibeStatus === 'playing') return
    timersRef.current.idleNudge = setTimeout(() => {
      timersRef.current.idleNudge = null
      setIsIdleNudgeReady(true)
    }, BUDDY_TIMINGS.inactivityNudgeMs)
    timersRef.current.sleep = setTimeout(() => {
      timersRef.current.sleep = null
      setIsAsleep(true)
    }, BUDDY_TIMINGS.sleepAfterMs)
  }, [enabled, suppressed, pageVisible, isQuietMode, vibeEnabled, vibeStatus, clearTimer])

  useEffect(() => {
    if (!enabled || suppressed || !pageVisible || isQuietMode || (vibeEnabled && vibeStatus === 'playing')) {
      clearTimer('idleNudge')
      clearTimer('sleep')
      if (vibeEnabled && vibeStatus === 'playing') {
        setIsAsleep(false)
        setIsIdleNudgeReady(false)
      }
      return undefined
    }
    resetActivity()
    let throttle = 0
    const onActivity = () => {
      const now = Date.now()
      if (now - throttle < 2500) return
      throttle = now
      resetActivity()
    }
    window.addEventListener('pointerdown', onActivity, { passive: true })
    window.addEventListener('keydown', onActivity, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', onActivity)
      window.removeEventListener('keydown', onActivity)
      clearTimer('idleNudge')
      clearTimer('sleep')
    }
  }, [enabled, suppressed, pageVisible, isQuietMode, vibeEnabled, vibeStatus, resetActivity, clearTimer])

  // ResizeObserver runs before paint. Move the floor and clip the enlarged
  // touch target here so a growing draft never waits for a React render.
  const syncLayout = useCallback((next) => {
    const prev = layoutRef.current
    overlayRef.current?.style.setProperty('--jb-bottom', `${Math.max(0, next.roomBottom)}px`)
    if (Object.keys(next).every(key => next[key] === prev[key])) return
    layoutRef.current = next
    if (next.roomBottom !== prev.roomBottom) {
      const body = bodyRef.current
      if (typingAnticRef.current && body.onGround && !body.dragging && !isThrownRef.current && body.stunState === 'none') {
        body.y = body.floorY = buddyFloorY(next.roomBottom, spriteSizeRef.current)
      }
      applyBodyDom()
    }
    setLayout(next)
  }, [applyBodyDom])

  // Measure safe anchors, chat-room container, and roam ledges dynamically (visualViewport-aware for APK/PWA)
  const measureLayout = useCallback(() => {
    if (typeof window === 'undefined') return
    const vv = readViewportMetrics()
    const viewportW = vv.w
    const viewportH = vv.h
    const viewportBottom = vv.top + viewportH
    // CSS resolves the browser and Capacitor system bar insets to one length.
    const safeInset = overlayRef.current ? parseFloat(getComputedStyle(overlayRef.current).bottom) || 0 : 0
    const fullOverlayOpen = profileOpen || vibeSheetOpen
    const navRect = !fullOverlayOpen && bottomNavVisible ? document.querySelector('.jdlx-vibe-nav-anchor')?.getBoundingClientRect() : null
    const msgRect = !fullOverlayOpen && chatRoomActive ? messagesContainerRef?.current?.getBoundingClientRect() : null
    const composerRect = !fullOverlayOpen && chatRoomActive ? composerRef?.current?.getBoundingClientRect() : null
    const playBottom = buddyPlayBottom({
      viewportBottom,
      safeInset,
      spacer: fullOverlayOpen ? 0 : Math.max(0, Number(adSpacerPx) || 0),
      navTop: navRect?.height ? navRect.top : undefined,
      messagesBottom: msgRect?.bottom ?? (!fullOverlayOpen && chatRoomActive ? viewportBottom - 72 : undefined),
      composerTop: composerRect?.top,
    })

    if (isBottomLedgeMode) {
      const sz = isVibeMode
        ? (viewportW >= 768 ? VIBE_SPRITE_PX : VIBE_MOBILE_SPRITE_PX)
        : isLoginMode
          ? (viewportW >= 768 ? LOGIN_DESKTOP_SPRITE_PX : LOGIN_MOBILE_SPRITE_PX)
          : (viewportW >= 768 ? PAGE_SPRITE_PX : MOBILE_SPRITE_PX)
      const scroll = isVibeMode && document.querySelector('.jdlx-vibe-scroll')
      const dockClearance = (scroll && parseFloat(getComputedStyle(scroll).marginBottom)) ||
        (viewportW >= 768 ? 82 : 91) + (vibeAudioDock ? 68 : 0)
      const roomBottom = (isVibeMode && !vibeSheetOpen) ? Math.min(playBottom, viewportBottom - dockClearance - 4) : playBottom
      const mobileLoginTop = isLoginMode && viewportW < 920
      const floorY = mobileLoginTop ? vv.top + 14 : Math.max(vv.top + 6, buddyFloorY(roomBottom, sz))
      const minX = vv.left + (mobileLoginTop ? 16 : 12)
      const maxX = Math.max(minX, vv.left + viewportW - sz - (mobileLoginTop ? 68 : 12))
      const perchX = isQuietMode ? maxX : (mobileLoginTop ? vv.left + 16 : vv.left + 14)
      const canRoam = !isQuietMode && !mobileLoginTop && maxX - minX >= 110
      const next = {
        perchX,
        perchY: floorY,
        roamY: floorY,
        headerBottom: vv.top,
        canRoam,
        minX,
        maxX,
        roomLeft: vv.left,
        roomRight: vv.left + viewportW,
        roomTop: vv.top,
        roomBottom,
        viewportTop: vv.top,
        viewportLeft: vv.left,
        viewportW,
        viewportH,
      }
      syncLayout(next)
      return
    }

    const anchorRect = anchorRef?.current?.getBoundingClientRect?.()
    const headerRect = headerRef?.current?.getBoundingClientRect?.()
    const leftRect = headerLeftEndRef?.current?.getBoundingClientRect?.()
    const rightRect = headerRightStartRef?.current?.getBoundingClientRect?.()
    const sz = spriteSizeRef.current
    const perchX = anchorRect
      ? Math.max(vv.left + 4, Math.min(vv.left + viewportW - sz - 6, Math.round(anchorRect.right - 10)))
      : vv.left + 42
    const perchY = anchorRect
      ? Math.max(vv.top + 2, Math.round(anchorRect.top - 9))
      : vv.top + 4
    const headerBottom = headerRect ? Math.round(headerRect.bottom) : vv.top + 64
    const roamY = Math.max(vv.top + 6, headerBottom - sz - 2)

    const bounds = computeSafeRoamBounds({
      leftEndX: leftRect?.right ?? 0,
      rightStartX: rightRect?.left ?? 0,
      spriteSize: sz,
      paddingPx: 18,
      isWideViewport,
      isVibeRoute: false,
    })

    const safeRoomLeft = msgRect ? Math.max(vv.left, Math.round(msgRect.left)) : vv.left
    const safeRoomRight = msgRect ? Math.min(vv.left + viewportW, Math.round(msgRect.right)) : vv.left + viewportW
    const safeRoomTop = msgRect ? Math.max(vv.top, Math.round(msgRect.top)) : headerBottom

    const next = {
      perchX,
      perchY,
      roamY,
      headerBottom,
      canRoam: bounds.canRoam || (chatRoomActive && Boolean(safeRoomRight - safeRoomLeft >= 120)),
      minX: bounds.minX,
      maxX: bounds.maxX,
      roomLeft: safeRoomLeft,
      roomRight: safeRoomRight,
      roomTop: safeRoomTop,
      roomBottom: playBottom,
      viewportTop: vv.top,
      viewportLeft: vv.left,
      viewportW,
      viewportH,
    }
    syncLayout(next)
  }, [syncLayout, isBottomLedgeMode, isLoginMode, isVibeMode, vibeAudioDock, vibeSheetOpen, isQuietMode, adSpacerPx, bottomNavVisible, profileOpen, anchorRef, headerRef, headerLeftEndRef, headerRightStartRef, messagesContainerRef, composerRef, isWideViewport, chatRoomActive])

  useLayoutEffect(() => {
    if (!enabled || suppressed || !pageVisible) return undefined
    measureLayout()
    const scheduleLayout = oncePerFrame(measureLayout)
    scheduleLayout()
    // A translating pane changes its screen coordinates without resizing.
    const pane = chatRoomActive && messagesContainerRef?.current?.closest?.('.mobile-chat-pane')
    const onSlideEnd = event => {
      if (event.target === pane && event.propertyName === 'transform') scheduleLayout()
    }
    if (pane) pane.addEventListener('transitionend', onSlideEnd)
    window.addEventListener('resize', scheduleLayout, { passive: true })
    window.addEventListener('orientationchange', scheduleLayout, { passive: true })
    window.visualViewport?.addEventListener?.('resize', scheduleLayout, { passive: true })
    window.visualViewport?.addEventListener?.('scroll', scheduleLayout, { passive: true })
    let ro = null
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(measureLayout)
      if (overlayRef.current) ro.observe(overlayRef.current)
      if (headerRef?.current) ro.observe(headerRef.current)
      if (headerLeftEndRef?.current) ro.observe(headerLeftEndRef.current)
      if (headerRightStartRef?.current) ro.observe(headerRightStartRef.current)
      if (messagesContainerRef?.current) ro.observe(messagesContainerRef.current)
      if (composerRef?.current) ro.observe(composerRef.current)
      const nav = bottomNavVisible && document.querySelector('.jdlx-vibe-nav-anchor')
      if (nav) ro.observe(nav)
      const scroll = isVibeMode && document.querySelector('.jdlx-vibe-scroll')
      if (scroll) ro.observe(scroll)
    }
    return () => {
      scheduleLayout.cancel()
      if (pane) pane.removeEventListener('transitionend', onSlideEnd)
      window.removeEventListener('resize', scheduleLayout)
      window.removeEventListener('orientationchange', scheduleLayout)
      window.visualViewport?.removeEventListener?.('resize', scheduleLayout)
      window.visualViewport?.removeEventListener?.('scroll', scheduleLayout)
      ro?.disconnect()
    }
  }, [enabled, suppressed, pageVisible, pageMode, chatRoomActive, activeRoomKey, keyboardOpen, isWideViewport, isVibeMode, vibeSheetOpen, measureLayout, headerRef, headerLeftEndRef, headerRightStartRef, messagesContainerRef, composerRef, bottomNavVisible])

  // Keep body anchored cleanly at perch / bottom ledge (never overrides thrown/stunned/guided/searching/profile Buddy!)
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (!body || isThrownRef.current || body.dragging || body.stunState !== 'none') return
    if (perchedSurfaceRef.current || guideTargetRef.current || searchSessionRef.current || profileOpen || profileEmergeRef.current || profileAnchorRef.current || vibeSheetOpen || vibeSheetAnchorRef.current) {
      syncSurfaceRef.current?.()
      return
    }
    const targetX = layout.perchX
    const targetY = layout.perchY

    if (chatRoomActive) {
      // The avatar perch belongs to the chat list. In a room it sits over
      // Back, especially with reduced motion where there is no entry walk.
      const sz = spriteSizeRef.current
      const { roomLeft, roomRight, roomTop, roomBottom } = layout
      if (roomRight - roomLeft < sz + 16 || roomBottom - roomTop < sz + 16) return
      if (!wallPeekRef.current && body.atRest && (!motionEnabled ||
        body.x < roomLeft || body.x + sz > roomRight || body.y < roomTop || body.y + sz > roomBottom)) {
        const entry = roomEntry(messagesContainerRef?.current, {
          left: roomLeft, right: roomRight, width: roomRight - roomLeft, top: roomTop, bottom: roomBottom,
        }, sz, false)
        body.x = entry.x
        body.y = body.floorY = entry.y
        applyBodyDom()
      }
      return
    }

    if (isBottomLedgeMode) {
      if (isLoginMode && loginHeroActiveRef.current) return
      body.floorY = layout.roamY
      if (body.onGround && body.atRest) {
        if (!onShelf) body.x = clamp(targetX, layout.minX, layout.maxX)
        else body.x = clamp(body.x, layout.minX, layout.maxX)
        body.y = layout.roamY
        applyBodyDom()
      }
      return
    }

    if (!onShelf || !layout.canRoam || !roamingEnabled) {
      if (onShelf && motionEnabled && !suppressed && pageVisible && body.onGround) {
        onShelfRef.current = false
        setOnShelf(false)
        launchJumpTo(body, targetX, targetY, { arcHeight: 28, floorYAfter: targetY, crouchSec: 0.08 })
        startPhysicsLoop()
      } else {
        onShelfRef.current = false
        setOnShelf(false)
        if (body.atRest && body.onGround) {
          body.x = targetX
          body.y = targetY
          body.floorY = targetY
          applyBodyDom()
        }
      }
      return
    }

    if (body.x < layout.minX || body.x > layout.maxX) {
      body.x = clamp(body.x, layout.minX, layout.maxX)
    }
    body.floorY = layout.roamY
    if (body.onGround && body.atRest) {
      body.y = layout.roamY
      applyBodyDom()
    }
  }, [
    chatRoomActive,
    activeRoomKey,
    enabled,
    profileOpen,
    vibeSheetOpen,
    layout,
    messagesContainerRef,
    isBottomLedgeMode,
    isLoginMode,
    roamingEnabled,
    onShelf,
    motionEnabled,
    suppressed,
    pageVisible,
    applyBodyDom,
    startPhysicsLoop,
  ])

  useLayoutEffect(() => {
    if (!enabled || suppressed || !pageVisible) return
    applyBodyDom()
  }, [enabled, suppressed, pageVisible, spriteSize, applyBodyDom])

  // Human-like autonomous antics (bubble-hopping inside chat room, think_walk on header/ledge)
  useEffect(() => {
    clearTimer('trick')
    const isPlayingVibe = vibeEnabled && vibeStatus === 'playing'
    const canPerform =
      enabled &&
      !suppressed &&
      pageVisible &&
      motionEnabled &&
      !isQuietMode &&
      !profileOpen &&
      !(vibeSheetOpen && !isPlayingVibe) &&
      !isAsleep &&
      !activeHint &&
      !searchActive &&
      !celebrating &&
      !reaction &&
      !signals?.isTyping &&
      !(isChatMode && !chatRoomActive && !vibeSheetOpen && (!roamingEnabled || !layout.canRoam)) &&
      !(chatRoomActive && !vibeSheetOpen && !roamingEnabled) &&
      !(isBottomLedgeMode && !vibeSheetOpen && !roamingEnabled && !isPlayingVibe)

    if (!canPerform) {
      if (enabled && !suppressed && pageVisible && motionEnabled && !profileOpen && isChatMode && !chatRoomActive && !layout.canRoam && !isAsleep && !activeHint && !searchActive && !celebrating && !reaction) {
        const mobileCycle = ['peek', 'think', 'sit_perch', 'greet']
        const scheduleMobile = () => {
          timersRef.current.trick = setTimeout(() => {
            timersRef.current.trick = null
            if (isThrownRef.current || bodyRef.current?.stunState !== 'none') {
              scheduleMobile()
              return
            }
            const next = mobileCycle[trickIndexRef.current % mobileCycle.length]
            trickIndexRef.current += 1
            setPersonaPose(next)
            if (next === 'greet' && motionEnabled && bodyRef.current) {
              applyVerticalHop(bodyRef.current, -135)
              startPhysicsLoop()
            }
            scheduleMobile()
          }, signals?.isTyping ? 9000 : 6200)
        }
        scheduleMobile()
        return () => clearTimer('trick')
      }
      return undefined
    }

    const scheduleNext = () => {
      const delay = isPlayingVibe
        ? 5800 + Math.round(Math.random() * 4000)
        : chatRoomActive
          ? 5200 + Math.round(Math.random() * 3800)
          : onShelfRef.current
            ? 4400 + Math.round(Math.random() * 4200)
            : isChatMode
              ? 5600 + Math.round(Math.random() * 3400)
              : 4200 + Math.round(Math.random() * 3200)

      timersRef.current.trick = setTimeout(() => {
        timersRef.current.trick = null
        const body = bodyRef.current
        const lay = layoutRef.current
        if (!body || isThrownRef.current || body.dragging || body.stunState !== 'none' || !body.onGround || !body.atRest) {
          scheduleNext()
          return
        }

        // On the music player sheet, keep Buddy dancing in place on top of the
        // progress bar and cycle choreography without wandering off the bar.
        if (vibeSheetOpen) {
          if (isPlayingVibe && vibeSheetAnchorRef.current?.feature === 'vibe_player_seek') {
            vibeRoutineIdxRef.current += 1
            const next = VIBE_STAGE_STATES[vibeRoutineIdxRef.current % VIBE_STAGE_STATES.length]
            setVibeRoutine(next)
            emitParticles('sparkle', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current / 2, 3)
          }
          scheduleNext()
          return
        }

        // Chat Room mode: mix sitting/expressing on bubbles, pacing, & playful header slip + rope climb!
        if (chatRoomActive) {
          if (climbRef.current || wallPeekRef.current) {
            scheduleNext()
            return
          }
          // When dancing on the floating YouTube popup card, stay right on top
          // of it cycling dance moves instead of hopping down behind the player!
          if (perchedSurfaceRef.current?.feature === 'yt_popup') {
            if (isPlayingVibe) {
              vibeRoutineIdxRef.current += 1
              setVibeRoutine(VIBE_STAGE_STATES[vibeRoutineIdxRef.current % VIBE_STAGE_STATES.length])
              emitParticles('sparkle', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current / 2, 3)
            }
            scheduleNext()
            return
          }
          const step = trickIndexRef.current % 6
          trickIndexRef.current += 1
          if (step === 0 || step === 2) {
            hopToChatRoomSpot()
          } else if (step === 4) {
            startHeaderSlipAndClimb()
          } else if (step === 1 && perchedBubbleRef.current) {
            const pose = CHAT_ROOM_POSES[Math.floor(Math.random() * CHAT_ROOM_POSES.length) % CHAT_ROOM_POSES.length]
            setPersonaPose(pose)
            if (pose === 'laugh' || pose === 'greet') {
              applyVerticalHop(body, -145)
              startPhysicsLoop()
            }
          } else {
            // Hop down to chat-room bottom ledge and think_walk / run / slide (clear of YouTube popup)!
            perchedBubbleRef.current = null
            const floorY = buddyFloorY(lay.roomBottom, spriteSizeRef.current)
            const minRoomX = Math.max(8, lay.roomLeft + 10)
            const maxRoomX = Math.max(16, Math.min(lay.viewportW - spriteSizeRef.current - 8, lay.roomRight - spriteSizeRef.current - 10))
            const ytObstacle = getYouTubePopupObstacle(document, readViewportMetrics(), lay.roomBottom)
            const rawDestX = pickNextRoamX({
              currentX: body.x,
              minX: minRoomX,
              maxX: maxRoomX,
            })
            const destX = ytObstacle
              ? pickClearRoamX({ minX: minRoomX, maxX: maxRoomX, floorY, spriteSize: spriteSizeRef.current, obstacleRect: ytObstacle.activeRect, preferredX: rawDestX })
              : rawDestX
            if (destX == null) {
              hopToChatRoomSpot({ quiet: true })
              scheduleNext()
              return
            }
            if (Math.abs(body.y - floorY) > 12) {
              setPersonaPose('idle')
              launchJumpTo(body, destX, floorY, { arcHeight: 34, floorYAfter: floorY, crouchSec: 0.08 })
            } else {
              const mode = step === 3 ? 'think_walk' : (Math.random() < 0.45 ? 'slide' : 'run')
              setPersonaPose('idle')
              startMoveTo(body, destX, mode, floorY)
            }
            startPhysicsLoop()
          }
          scheduleNext()
          return
        }

        if (!lay.canRoam) {
          scheduleNext()
          return
        }

        if (isChatMode && !onShelfRef.current) {
          onShelfRef.current = true
          setOnShelf(true)
          setPersonaPose('idle')
          const landingX = Math.min(lay.maxX, lay.minX + 26 + Math.round(Math.random() * Math.min(90, lay.maxX - lay.minX)))
          launchJumpTo(body, landingX, lay.roamY, { arcHeight: 30, floorYAfter: lay.roamY, crouchSec: 0.1 })
          startPhysicsLoop()
          scheduleNext()
          return
        }

        if (isPlayingVibe) {
          vibeRoutineIdxRef.current += 1
          const routine = VIBE_ROUTINES[vibeRoutineIdxRef.current % VIBE_ROUTINES.length]
          const now = Date.now()

          // In Vibe mode, periodically hop up onto the currently playing / visible music card grid!
          if (isVibeMode && roamingEnabled && (vibeRoutineIdxRef.current % 2 === 1 || !perchedSurfaceRef.current)) {
            if (hopToAnyGridCard({ preferCurrentTrack: true, speak: now - lastVibeSpeechAtRef.current > 22_000 })) {
              if (now - lastVibeSpeechAtRef.current > 22_000) lastVibeSpeechAtRef.current = now
              scheduleNext()
              return
            }
          }

          if (routine === 'vibe_shuffle' && roamingEnabled && lay.canRoam && perchedSurfaceRef.current?.feature !== 'yt_popup') {
            perchedSurfaceRef.current = null
            const destX = pickNextRoamX({ currentX: body.x, minX: lay.minX, maxX: lay.maxX })
            const move = Math.random() < 0.4 ? 'slide' : (Math.random() < 0.5 ? 'hop_skip' : 'walk')
            startMoveTo(body, destX, move, lay.roamY)
            emitParticles('dust', body.x + spriteSizeRef.current / 2, lay.roamY + spriteSizeRef.current - 4, 3)
            startPhysicsLoop()
          } else if (routine === 'vibe_spin') {
            if (roamingEnabled && lay.canRoam && !perchedSurfaceRef.current) {
              const destX = pickNextRoamX({ currentX: body.x, minX: lay.minX, maxX: lay.maxX })
              const hopX = clamp(Math.round(body.x + clamp(destX - body.x, -110, 110)), lay.minX, lay.maxX)
              launchJumpTo(body, hopX, lay.roamY, { arcHeight: 44, floorYAfter: lay.roamY, spin: true, crouchSec: 0.08 })
            } else {
              applyVerticalHop(body, -230, { spin: true })
            }
            emitParticles('sparkle', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current / 2, 6)
            startPhysicsLoop()
          } else {
            setVibeRoutine(routine)
            if (routine === 'vibe_dj' || routine === 'vibe_wave') {
              applyVerticalHop(body, -145)
              emitParticles('sparkle', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current / 2, 4)
              startPhysicsLoop()
            } else if (roamingEnabled && lay.canRoam && !perchedSurfaceRef.current && Math.random() < 0.5) {
              const destX = pickNextRoamX({ currentX: body.x, minX: lay.minX, maxX: lay.maxX })
              const smallHop = Math.round(body.x + clamp(destX - body.x, -100, 100))
              launchJumpTo(body, clamp(smallHop, lay.minX, lay.maxX), lay.roamY, { arcHeight: 24, floorYAfter: lay.roamY, crouchSec: 0.06 })
              startPhysicsLoop()
            }
            if (isVibeMode && now - lastVibeSpeechAtRef.current > 18_000 && Math.random() < 0.4 && (routine === 'vibe_chill' || routine === 'vibe_dj' || routine === 'vibe_wave')) {
              lastVibeSpeechAtRef.current = now
              sayFromPool(routine, 2300)
            }
          }
          scheduleNext()
          return
        }

        // Autonomous grid card exploration on Vibe (idle) & About/Support/Info pages!
        if ((isVibeMode || pageMode === 'about' || pageMode === 'support' || pageMode === 'info') && roamingEnabled && !isQuietMode) {
          const gridRoll = trickIndexRef.current % 3
          if (gridRoll === 0 || gridRoll === 1) {
            trickIndexRef.current += 1
            if (hopToAnyGridCard({ preferCurrentTrack: false, speak: false })) {
              scheduleNext()
              return
            }
          } else if (perchedSurfaceRef.current) {
            // Hop down cleanly to the safe bottom ledge for pacing/slides!
            perchedSurfaceRef.current = null
            trickIndexRef.current += 1
            const destX = pickNextRoamX({ currentX: body.x, minX: lay.minX, maxX: lay.maxX })
            setPersonaPose('idle')
            launchJumpTo(body, destX, lay.roamY, { arcHeight: 36, floorYAfter: lay.roamY, crouchSec: 0.08 })
            startPhysicsLoop()
            scheduleNext()
            return
          }
        }

        const pool = isChatMode
          ? TRICK_KINDS
          : ['think_walk', 'sit_perch', 'think_pause', 'waddle_patrol', 'peek_bounce']
        const trick = pool[trickIndexRef.current % pool.length]
        trickIndexRef.current += 1
        const destX = pickNextRoamX({ currentX: body.x, minX: lay.minX, maxX: lay.maxX })

        if (trick === 'think_walk') {
          onShelfRef.current = true
          setOnShelf(true)
          setPersonaPose('idle')
          startMoveTo(body, destX, 'think_walk', lay.roamY)
        } else if (trick === 'think_pause') {
          setPersonaPose('think')
        } else if (trick === 'sit_perch') {
          setPersonaPose('sit_perch')
        } else if (trick === 'peek_back' && isChatMode) {
          onShelfRef.current = false
          setOnShelf(false)
          setPersonaPose('peek')
          launchJumpTo(body, lay.perchX, lay.perchY, { arcHeight: 30, floorYAfter: lay.perchY, crouchSec: 0.08 })
        } else if (trick === 'run_dash') {
          setPersonaPose('idle')
          startMoveTo(body, destX, 'run', lay.roamY)
        } else if (trick === 'belly_slide') {
          setPersonaPose('idle')
          startMoveTo(body, destX, 'slide', lay.roamY)
          emitParticles('dust', body.x + spriteSizeRef.current / 2, lay.roamY + spriteSizeRef.current - 4, 4)
        } else if (trick === 'spin_flip') {
          setPersonaPose('idle')
          const hopDest = Math.round(body.x + (destX - body.x) * 0.52)
          launchJumpTo(body, clamp(hopDest, lay.minX, lay.maxX), lay.roamY, { arcHeight: 38, floorYAfter: lay.roamY, spin: true, crouchSec: 0.1 })
          emitParticles('sparkle', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current / 2, 5)
        } else if (trick === 'hop_skip') {
          setPersonaPose('idle')
          startMoveTo(body, destX, 'hop_skip', lay.roamY)
        } else if (trick === 'peek_bounce') {
          setPersonaPose('idle')
          applyVerticalHop(body, -195)
          emitParticles('dust', body.x + spriteSizeRef.current / 2, lay.roamY + spriteSizeRef.current - 4, 3)
        } else {
          setPersonaPose('idle')
          startMoveTo(body, destX, 'walk', lay.roamY)
        }

        startPhysicsLoop()
        scheduleNext()
      }, delay)
    }

    scheduleNext()
    return () => clearTimer('trick')
  }, [
    enabled,
    suppressed,
    pageVisible,
    motionEnabled,
    isQuietMode,
    isChatMode,
    chatRoomActive,
    isBottomLedgeMode,
    roamingEnabled,
    layout.canRoam,
    isAsleep,
    profileOpen,
    activeHint,
    searchActive,
    celebrating,
    reaction,
    signals?.isTyping,
    vibeEnabled,
    vibeStatus,
    vibeSheetOpen,
    isVibeMode,
    pageMode,
    hopToChatRoomSpot,
    hopToAnyGridCard,
    startHeaderSlipAndClimb,
    startPhysicsLoop,
    emitParticles,
    sayFromPool,
    clearTimer,
  ])

  // Whenever Buddy explains something (`activeHint`), physically hop in front
  // of that visible option (or onto its grid card) and spotlight it smoothly!
  useEffect(() => {
    if (!activeHint || !enabled || suppressed || !pageVisible) {
      if (guideTargetRef.current) {
        guideTargetRef.current = null
        if (!searchSessionRef.current) setHighlightTarget(null)
      }
      return undefined
    }
    if (searchSessionRef.current) return undefined
    const body = bodyRef.current
    if (!body || body.dragging || isThrownRef.current || body.stunState !== 'none') return undefined

    const vv = readViewportMetrics()
    const target = findHintTarget(document, activeHint.id, {
      viewport: vv,
      roomBottom: layoutRef.current.roomBottom,
      spriteSize: spriteSizeRef.current,
    })
    if (!target) {
      guideTargetRef.current = null
      setHighlightTarget(null)
      return undefined
    }

    setHighlightTarget({ kind: target.kind, feature: target.feature })
    hopToSurface(target, { isGuide: true, quiet: true })
    if (activeHint.id === 'hidden_chats_access' && motionEnabled) {
      emitParticles('sparkle', target.seat.x + spriteSizeRef.current / 2, target.seat.y + spriteSizeRef.current / 2, 6)
    }
    return () => {
      guideTargetRef.current = null
      if (!searchSessionRef.current) setHighlightTarget(null)
    }
  }, [activeHint, enabled, suppressed, pageVisible, hopToSurface, motionEnabled, emitParticles])

  useLayoutEffect(() => {
    if (!highlightTarget) return
    syncSpotlightDom()
  }, [highlightTarget, layout, spriteSize, syncSpotlightDom])

  // Keep Buddy's reactions, but get a tip out of the way when the user
  // starts working with a message or searching the inbox.
  useEffect(() => {
    if (!isChatMode || !signals?.chatInteraction || !activeHint) return
    clearTimer('hintClose')
    setActiveHint(null)
  }, [isChatMode, signals?.chatInteraction, activeHint, clearTimer])

  // If a lower-priority hint is open right when the user hides a chat for the
  // first time, yield the stage immediately so Buddy guides the secret gesture.
  useEffect(() => {
    if (!signals?.hiddenChatsGuideUrgent || !enabled || !hintsEnabled || suppressed || !pageVisible) return
    if (activeHint && activeHint.id !== 'hidden_chats_access') {
      clearTimer('hintClose')
      setActiveHint(null)
    }
  }, [signals?.hiddenChatsGuideUrgent, enabled, hintsEnabled, suppressed, pageVisible, activeHint, clearTimer])

  // Celebrate with a playful flip & sparkle burst the very first time the
  // user unlocks Hidden Space via the press-and-hold gesture.
  useEffect(() => {
    const tick = Number(signals?.hiddenUnlockCelebrateTick) || 0
    if (tick <= lastHiddenUnlockTickRef.current) {
      lastHiddenUnlockTickRef.current = tick
      return
    }
    lastHiddenUnlockTickRef.current = tick
    if (!enabled || suppressed || !pageVisible) return
    if (activeHint?.id === 'hidden_chats_access') {
      clearTimer('hintClose')
      onDismissHint?.('hidden_chats_access', { permanent: true })
      setActiveHint(null)
    }
    const body = bodyRef.current
    if (motionEnabled && body && !body.dragging && body.stunState === 'none') {
      applyVerticalHop(body, -205, { spin: true })
      emitParticles('sparkle', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current / 2, 7)
      startPhysicsLoop()
    }
    setReaction('celebrate')
    sayFromPool('hidden_unlocked', BUDDY_TIMINGS.celebrateMs)
    clearTimer('reaction')
    timersRef.current.reaction = setTimeout(() => {
      timersRef.current.reaction = null
      setReaction(null)
    }, BUDDY_TIMINGS.celebrateMs)
  }, [
    signals?.hiddenUnlockCelebrateTick,
    enabled,
    suppressed,
    pageVisible,
    activeHint,
    motionEnabled,
    onDismissHint,
    emitParticles,
    startPhysicsLoop,
    sayFromPool,
    clearTimer,
  ])

  // Close the hidden-chats tip automatically once the user opens Hidden Space.
  useEffect(() => {
    if (!signals?.inHiddenView || activeHint?.id !== 'hidden_chats_access') return
    clearTimer('hintClose')
    onDismissHint?.('hidden_chats_access', { permanent: true })
    setActiveHint(null)
  }, [signals?.inHiddenView, activeHint, onDismissHint, clearTimer])

  // The parent creates a fresh signals object on every render. Only restart
  // the delay if the selected hint or its screen actually changes.
  const candidate = !enabled || !hintsEnabled || suppressed || !pageVisible || activeHint || isQuietMode || profileOpen
    ? null
    : computeNextHint({
      prefs,
      signals,
      pageMode,
      isVibeRoute: isVibeMode,
      vibeStatus,
      vibeSlowBuffering,
      repeatedErrorCount,
      isIdleNudgeReady,
      sessionShownIds: sessionShownRef.current,
      sessionHintCount: sessionHintCountRef.current,
      lastHintAt: lastHintAtRef.current,
      bypassCooldown: repeatedErrorCount >= 2 || Boolean(signals?.showFirstFriendAction) || Boolean(signals?.hiddenChatsGuideUrgent) || isVibeMode || pageMode === 'login',
      ignoreSessionCap: Boolean(signals?.hiddenChatsGuideUrgent),
    })
  useEffect(() => {
    if (!candidate) return undefined

    const delayMs = candidate.id === 'first_launch' || candidate.id === 'login_welcome'
      ? 5800
      : candidate.id === 'vibe_default_home_tip'
        ? 3200
        : candidate.id === 'hidden_chats_access'
          ? 380
          : 500
    timersRef.current.hintOpen = setTimeout(() => {
      timersRef.current.hintOpen = null
      sessionShownRef.current[candidate.id] = true
      sessionHintCountRef.current += 1
      lastHintAtRef.current = Date.now()
      onMarkHintSeen?.(candidate.id)
      setActiveHint(candidate)
      timersRef.current.hintClose = setTimeout(() => {
        timersRef.current.hintClose = null
        setActiveHint(null)
      }, BUDDY_TIMINGS.hintAutoDismissMs)
    }, delayMs)

    return () => clearTimer('hintOpen')
  }, [candidate, activeRoomKey, pageMode, motionEnabled, onMarkHintSeen, clearTimer])

  const closeHint = useCallback((permanent = false) => {
    if (!activeHint) return
    clearTimer('hintClose')
    onDismissHint?.(activeHint.id, { permanent })
    setActiveHint(null)
    if (activeHint.id === 'repeated_error') {
      errorTrackerRef.current.clear()
      setRepeatedErrorCount(0)
    }
  }, [activeHint, onDismissHint, clearTimer])

  const handleHintCta = useCallback(() => {
    if (!activeHint) return
    if (activeHint.actionId && onHintAction) {
      onHintAction(activeHint.actionId)
      closeHint(true)
      return
    }
    closeHint(false)
  }, [activeHint, onHintAction, closeHint])

  // Dragging and tossing share the same floor as autonomous movement.
  const onPointerDown = useCallback((e) => {
    if (dragRef.current || e.isPrimary === false || (e.button !== undefined && e.button !== 0)) return
    e.stopPropagation()
    const body = bodyRef.current
    if (!body) return
    suppressClickRef.current = false
    clearTimer('returnAfterToss')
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
      lastFlipAt: 0,
      shakeCount: 0,
      shakeWarned: false,
      engaged: false,
      offsetX: e.clientX - body.x,
      offsetY: e.clientY - body.y,
    }
    try { e.currentTarget.setPointerCapture?.(e.pointerId) } catch { dragRef.current = null }
  }, [clearTimer])

  const onPointerMove = useCallback((e) => {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    e.stopPropagation()
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    const body = bodyRef.current

    if (!d.engaged) {
      if (Math.hypot(dx, dy) < 6) return
      if (!motionEnabled) return
      d.engaged = true
      isThrownRef.current = true
      loginHeroActiveRef.current = false
      climbRef.current = null
      wallPeekRef.current = false
      setClimbProp(null)
      clearTimer('wallPeekWalk')
      clearTimer('headerSlip')
      clearTimer('climbDelay')
      clearTimer('climbResume')
      perchedBubbleRef.current = null
      perchedSurfaceRef.current = null
      guideTargetRef.current = null
      vibeSheetAnchorRef.current = null
      profileEmergeRef.current = null
      profileAnchorRef.current = null
      setSeekPerchAttr(false)
      setYtPerchAttr(false)
      clearProfileClip()
      typingAnticRef.current = null
      body.dragging = true
      body.sliding = false
      body.skidding = false
      body.flipping = false
      body.pendingArc = null
      onShelfRef.current = true
      setOnShelf(true)
      setPersonaPose('idle')
      resetActivity()
      triggerHaptic('light')
    }

    const now = performance.now()
    const dt = Math.max(0.008, (now - d.lastT) / 1000)
    const instVx = (e.clientX - d.lastX) / dt
    const instVy = (e.clientY - d.lastY) / dt
    d.vx = d.vx * 0.38 + instVx * 0.62
    d.vy = d.vy * 0.38 + instVy * 0.62
    d.lastX = e.clientX
    d.lastY = e.clientY
    d.lastT = now

    // Rapid left/right whip detection -> builds dizzy meter while held!
    if (Math.abs(instVx) > 260) {
      const sign = Math.sign(instVx)
      if (d.lastSignX !== 0 && sign !== d.lastSignX && now - d.lastFlipAt < 520) {
        d.shakeCount += 1
        body.dizzyScore = Math.min(2.6, body.dizzyScore + 0.36)
        if (d.shakeCount >= 3 && !d.shakeWarned) {
          d.shakeWarned = true
          sayFromPool('shake_dizzy', 1800)
          emitParticles('star', body.x + spriteSizeRef.current / 2, body.y, 4)
        }
      }
      d.lastSignX = sign
      d.lastFlipAt = now
    }

    const arena = getFullArenaBounds()
    body.x = clamp(e.clientX - d.offsetX, arena.minX, arena.maxX)
    body.y = clamp(e.clientY - d.offsetY, arena.minY, arena.maxY)
    body.vx = d.vx
    body.vy = d.vy
    if (Math.abs(d.vx) > 20) body.facing = d.vx < 0 ? 'left' : 'right'
    applyBodyDom()
    startPhysicsLoop()
  }, [motionEnabled, getFullArenaBounds, resetActivity, sayFromPool, emitParticles, startPhysicsLoop, applyBodyDom, clearTimer, clearProfileClip, setSeekPerchAttr, setYtPerchAttr])

  const finishDrag = useCallback((e) => {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    dragRef.current = null
    if (!d.engaged) return
    e.stopPropagation()
    suppressClickRef.current = true
    setTimeout(() => { suppressClickRef.current = false }, 0)
    const body = bodyRef.current
    const arena = getFullArenaBounds()
    // A hold, interrupted touch or OS gesture isn't a fling.
    if (e.type !== 'pointerup' || performance.now() - d.lastT > 120) {
      d.vx = d.vy = 0
      d.shakeCount = 0
    }
    const shakeIntensity = Math.min(1, d.shakeCount / 4)
    const releaseSpeed = Math.hypot(d.vx, d.vy)

    // Gentle manual drop onto the floating/docked YouTube popup video player card
    if (releaseSpeed < 260 && shakeIntensity < 0.55 && !isQuietMode && !isLoginMode && !searchSessionRef.current && !profileOpenRef.current && !vibeSheetOpenRef.current) {
      const sz = spriteSizeRef.current
      const vv = readViewportMetrics()
      const ytDrop = findDropYouTubePopupPerch(document, {
        dropX: body.x,
        dropY: body.y,
        viewport: vv,
        roomBottom: layoutRef.current.roomBottom,
        spriteSize: sz,
      })
      if (ytDrop) {
        isThrownRef.current = false
        body.dragging = false
        body.stunState = 'none'
        body.stunTimer = 0
        perchedBubbleRef.current = null
        typingAnticRef.current = null
        perchedSurfaceRef.current = {
          el: ytDrop.el,
          scroller: null,
          kind: 'grid_card',
          feature: 'yt_popup',
          offsetX: ytDrop.offsetX,
          anchorMode: ytDrop.seat.anchorMode,
          avoidTopRightPx: 0,
        }
        setYtPerchAttr(ytDrop.seat.anchorMode === 'top')
        onShelfRef.current = true
        setOnShelf(true)
        setPersonaPose(vibeStatus === 'playing' ? 'idle' : 'sit_perch')
        body.facing = ytDrop.seat.facing
        if (lastFacingRef.current !== ytDrop.seat.facing) {
          lastFacingRef.current = ytDrop.seat.facing
          setFacing(ytDrop.seat.facing)
        }
        launchJumpTo(body, ytDrop.seat.x, ytDrop.seat.y, {
          arcHeight: Math.min(26, Math.max(10, Math.abs(body.y - ytDrop.seat.y) * 0.25)),
          floorYAfter: ytDrop.seat.y,
          crouchSec: 0,
        })
        emitParticles('dust', ytDrop.seat.x + sz / 2, ytDrop.seat.y + sz - 2, 3)
        triggerHaptic('light')
        sayFromPool('yt_popup_perch', 2200)
        startPhysicsLoop()
        return
      }
    }

    // Gentle manual drop onto any chat message bubble (or composer rim) seats Buddy right there!
    if (chatRoomActiveRef.current && releaseSpeed < 240 && shakeIntensity < 0.55) {
      const container = messagesContainerRef?.current
      const sz = spriteSizeRef.current
      if (container) {
        const cRect = container.getBoundingClientRect()
        const bubbles = collectVisibleBubbles(container, cRect)
        const ytObstacle = getYouTubePopupObstacle(document, readViewportMetrics(), layoutRef.current.roomBottom)
        const target = findDropBubblePerch({
          bubbles,
          containerRect: cRect,
          dropX: body.x,
          dropY: body.y,
          viewportW: layoutRef.current.viewportW,
          spriteSize: sz,
          obstacles: ytObstacle ? [ytObstacle.activeRect] : [],
        })
        if (target) {
          isThrownRef.current = false
          body.dragging = false
          body.stunState = 'none'
          body.stunTimer = 0
          typingAnticRef.current = null
          perchedBubbleRef.current = { id: target.id, offsetX: target.offsetX }
          onShelfRef.current = true
          setOnShelf(true)
          const posePool = ['sit_perch', 'laugh', 'innocent', 'funny', 'think', 'greet']
          const chosenPose = posePool[Math.floor(Math.random() * posePool.length) % posePool.length]
          setPersonaPose(chosenPose)
          launchJumpTo(body, target.x, target.y, {
            arcHeight: Math.min(26, Math.max(12, Math.abs(body.y - target.y) * 0.25)),
            floorYAfter: target.y,
            crouchSec: 0,
          })
          emitParticles('dust', target.x + sz / 2, target.y + sz - 2, 3)
          triggerHaptic('light')
          sayFromPool('drop_on_bubble', 2200)
          startPhysicsLoop()
          return
        }
      }

      // Gentle drop right onto the composer bar top rim
      const compEl = composerRef?.current
      if (compEl) {
        const r = compEl.getBoundingClientRect()
        const cx = body.x + sz / 2
        if (cx >= r.left + 12 && cx <= r.right - 12 && body.y + sz >= r.top - 48 && body.y <= r.bottom + 12) {
          const clampedX = Math.round(clamp(body.x, Math.max(8, r.left + 44), Math.min(layoutRef.current.viewportW - sz - 8, r.right - sz - 22)))
          const rimY = buddyFloorY(layoutRef.current.roomBottom, sz)
          isThrownRef.current = false
          body.dragging = false
          perchedBubbleRef.current = null
          typingAnticRef.current = { kind: 'composer_sit', pose: 'innocent', linePool: 'composer_sit', ratioX: 0.5 }
          onShelfRef.current = true
          setOnShelf(true)
          setPersonaPose('innocent')
          launchJumpTo(body, clampedX, rimY, { arcHeight: 14, floorYAfter: rimY, crouchSec: 0 })
          emitParticles('dust', clampedX + sz / 2, rimY + sz - 2, 3)
          triggerHaptic('light')
          sayFromPool('composer_sit', 2100)
          startPhysicsLoop()
          return
        }
      }
    }

    // Gentle manual drop onto ANY Profile & Settings bar (Display Name, Username, Bio, Hero Card, Tabs, Settings/Security, Footer, Modal Rim)!
    if (profileOpenRef.current && releaseSpeed < 280 && shakeIntensity < 0.55) {
      const sz = spriteSizeRef.current
      const vv = readViewportMetrics()
      const spot = findProfileDropSpot({
        doc: document,
        dropX: body.x,
        dropY: body.y,
        viewport: vv,
        spriteSize: sz,
      })
      if (spot) {
        profileEmergeRef.current = null
        clearProfileClip()
        isThrownRef.current = false
        body.dragging = false
        body.stunState = 'none'
        body.stunTimer = 0
        perchedBubbleRef.current = null
        perchedSurfaceRef.current = null
        typingAnticRef.current = null
        profileAnchorRef.current = {
          anchorMode: 'profile_surface',
          el: spot.el,
          dialogEl: spot.dialogEl,
          scroller: spot.scroller,
          feature: spot.feature,
          offsetX: spot.offsetX,
          avoidTopRightPx: spot.avoidTopRightPx,
          scrollable: spot.scrollable,
        }
        onShelfRef.current = true
        setOnShelf(true)
        const chosenPose =
          spot.feature === 'display_name' || spot.feature === 'username' || spot.feature === 'bio'
            ? (Math.random() < 0.55 ? 'inspect_type' : 'sit_perch')
            : spot.feature === 'buddy_settings'
              ? 'laugh'
              : spot.feature === 'security_card'
                ? 'think'
                : 'sit_perch'
        setPersonaPose(chosenPose)
        body.facing = spot.facing
        if (lastFacingRef.current !== spot.facing) {
          lastFacingRef.current = spot.facing
          setFacing(spot.facing)
        }
        launchJumpTo(body, spot.x, spot.y, {
          arcHeight: Math.min(26, Math.max(10, Math.abs(body.y - spot.y) * 0.25)),
          floorYAfter: spot.y,
          crouchSec: 0.04,
        })
        emitParticles('dust', spot.x + sz / 2, spot.y + sz - 2, 3)
        triggerHaptic('light')
        sayFromPool(getProfileSurfaceLinePool(spot.feature), 2500)
        startPhysicsLoop()
        return
      }
    }

    // Gentle manual drop onto VibePlayerSheet (rim, hero artwork, controls bar, or queue header)
    if (vibeSheetOpenRef.current && releaseSpeed < 280 && shakeIntensity < 0.55) {
      const sz = spriteSizeRef.current
      const vv = readViewportMetrics()
      const spot = findVibeSheetDropSpot({
        doc: document,
        dropX: body.x,
        dropY: body.y,
        viewport: vv,
        spriteSize: sz,
      })
      if (spot) {
        isThrownRef.current = false
        body.dragging = false
        body.stunState = 'none'
        body.stunTimer = 0
        perchedBubbleRef.current = null
        perchedSurfaceRef.current = null
        typingAnticRef.current = null
        vibeSheetAnchorRef.current = {
          el: spot.el,
          sheetEl: spot.sheetEl,
          feature: spot.feature,
          offsetX: spot.offsetX,
          lastProgress: spot.feature === 'vibe_player_seek' ? (spot.progress ?? 0) : 0,
        }
        onShelfRef.current = true
        setOnShelf(true)
        setSeekPerchAttr(spot.feature === 'vibe_player_seek')
        setPersonaPose(
          spot.feature === 'vibe_player_seek'
            ? (vibeStatus === 'playing' ? 'idle' : (vibeStatus === 'loading' || vibeStatus === 'buffering') ? 'think' : 'sit_perch')
            : spot.feature === 'vibe_player_art'
              ? 'idle'
              : 'sit_perch'
        )
        body.facing = spot.facing
        if (lastFacingRef.current !== spot.facing) {
          lastFacingRef.current = spot.facing
          setFacing(spot.facing)
        }
        launchJumpTo(body, spot.x, spot.y, {
          arcHeight: Math.min(26, Math.max(10, Math.abs(body.y - spot.y) * 0.25)),
          floorYAfter: spot.y,
          crouchSec: 0.04,
        })
        emitParticles('dust', spot.x + sz / 2, spot.y + sz - 2, 3)
        triggerHaptic('light')
        sayFromPool(getVibeSheetLinePool(spot.feature, vibeStatus === 'playing'), 2400)
        startPhysicsLoop()
        return
      }
    }

    // Gentle manual drop onto ANY visible grid/card (Vibe music cards, Spotlight, Library bar, Info/About cards, Status!)
    if (releaseSpeed < 240 && shakeIntensity < 0.55 && !isQuietMode && !isLoginMode && !searchSessionRef.current && !profileOpenRef.current && !vibeSheetOpenRef.current) {
      const sz = spriteSizeRef.current
      const vv = readViewportMetrics()
      const surfaces = collectBuddySurfaces(document, {
        pageMode,
        isVibeRoute: isVibeMode,
        viewport: vv,
        roomBottom: layoutRef.current.roomBottom,
        spriteSize: sz,
      })
      const landedSurface = findDropSurfacePerch({
        surfaces,
        dropX: body.x,
        dropY: body.y,
        spriteSize: sz,
      })
      if (landedSurface) {
        isThrownRef.current = false
        body.dragging = false
        body.stunState = 'none'
        body.stunTimer = 0
        perchedBubbleRef.current = null
        typingAnticRef.current = null
        hopToSurface(landedSurface, {
          pose: landedSurface.isCurrent ? 'idle' : 'sit_perch',
          speak: true,
        })
        emitParticles('dust', landedSurface.seat.x + sz / 2, landedSurface.seat.y + sz - 2, 3)
        triggerHaptic('light')
        return
      }
    }

    const actuallyThrew = releaseSpeed >= 240 || shakeIntensity >= 0.55
    releaseToss(body, d.vx, d.vy, arena.maxY, { shakeIntensity, userThrew: actuallyThrew })
    triggerHaptic(releaseSpeed > 420 ? 'heavy' : actuallyThrew ? 'medium' : 'light')
    if (shakeIntensity >= 0.7) {
      sayFromPool('shake_dizzy', 2400)
    } else if (releaseSpeed > 360) {
      emitParticles('sparkle', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current / 2, 5)
    }
    startPhysicsLoop()
  }, [getFullArenaBounds, messagesContainerRef, composerRef, isQuietMode, isLoginMode, isVibeMode, pageMode, vibeStatus, hopToSurface, clearProfileClip, setSeekPerchAttr, setYtPerchAttr, sayFromPool, emitParticles, startPhysicsLoop])

  const handleTap = useCallback((e) => {
    e.stopPropagation()
    e.preventDefault()
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    triggerHaptic('light')

    const body = bodyRef.current
    // Tapping Buddy while peeking out from behind the profile avatar pops him right out!
    if (profileEmergeRef.current && (profileEmergeRef.current.phase === 'rising' || profileEmergeRef.current.phase === 'peeking')) {
      profileEmergeRef.current.phase = 'peeking'
      profileEmergeRef.current.holdT = 1.0
      return
    }
    // Tapping Buddy mid-climb catches/pauses it in surprise on the rope or ladder!
    if (climbRef.current && (climbRef.current.phase === 'climbing' || climbRef.current.phase === 'caught')) {
      climbRef.current = { ...climbRef.current, phase: 'caught', phaseT: 0 }
      setPersonaPose('climb_caught')
      sayFromPool('climb_caught', 2300)
      clearTimer('climbResume')
      timersRef.current.climbResume = setTimeout(() => {
        timersRef.current.climbResume = null
        if (climbRef.current?.phase === 'caught' && !bodyRef.current?.dragging && !isThrownRef.current) {
          climbRef.current = { ...climbRef.current, phase: 'climbing' }
          setPersonaPose('climb')
        }
      }, 2200)
      return
    }
    // Tapping a dizzy or fainted Buddy wakes it up early with a startled hop!
    if (body && (body.stunState === 'fainted' || body.stunState === 'dizzy')) {
      const wasThrownStun = Boolean(body.lastStunWasThrown)
      wakeFromStun(body, { hopImpulse: -215 })
      emitParticles('sparkle', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current / 2, 5)
      sayFromPool(wasThrownStun ? 'recover' : 'recover_drop', 2200)
      startPhysicsLoop()
      return
    }
    if (typingAnticRef.current) {
      const pool = typingAnticRef.current.linePool
      setPersonaPose('funny')
      applyVerticalHop(body, -155)
      startPhysicsLoop()
      sayFromPool(pool, 1800)
      return
    }
    if (vibeSheetOpenRef.current && vibeSheetAnchorRef.current && !searchActiveRef.current) {
      const feat = vibeSheetAnchorRef.current.feature || 'vibe_player_sheet'
      const nowTap = Date.now()
      recentTapsRef.current = [...recentTapsRef.current.filter((t) => nowTap - t < 1100), nowTap]
      const isTriple = recentTapsRef.current.length >= 3
      if (isTriple) recentTapsRef.current = []
      if (motionEnabled && body) {
        applyVerticalHop(body, isTriple ? -255 : -170, { spin: isTriple })
        emitParticles(isTriple ? 'sparkle' : 'dust', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current - 2, isTriple ? 6 : 3)
        startPhysicsLoop()
      }
      sayFromPool(isTriple ? 'chat_new_msg' : getVibeSheetLinePool(feat, vibeStatus === 'playing'), 2300)
      return
    }
    if (profileOpenRef.current && profileAnchorRef.current && !searchActiveRef.current) {
      const feat = profileAnchorRef.current.feature || profileAnchorRef.current.anchorMode
      const nowTap = Date.now()
      recentTapsRef.current = [...recentTapsRef.current.filter((t) => nowTap - t < 1100), nowTap]
      const isTriple = recentTapsRef.current.length >= 3
      if (isTriple) recentTapsRef.current = []
      if (motionEnabled && body) {
        applyVerticalHop(body, isTriple ? -255 : -170, { spin: isTriple })
        emitParticles(isTriple ? 'sparkle' : 'dust', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current - 2, isTriple ? 6 : 3)
        startPhysicsLoop()
      }
      sayFromPool(isTriple ? 'chat_new_msg' : getProfileSurfaceLinePool(feat), 2300)
      return
    }
    if (perchedSurfaceRef.current && !searchActiveRef.current) {
      const perch = perchedSurfaceRef.current
      const nowTap = Date.now()
      recentTapsRef.current = [...recentTapsRef.current.filter((t) => nowTap - t < 1100), nowTap]
      const isTriple = recentTapsRef.current.length >= 3
      if (isTriple) recentTapsRef.current = []
      if (motionEnabled && body) {
        applyVerticalHop(body, isTriple ? -255 : -175, { spin: isTriple })
        emitParticles(isTriple ? 'sparkle' : 'dust', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current - 2, isTriple ? 6 : 3)
        startPhysicsLoop()
      }
      sayFromPool(isTriple ? 'chat_new_msg' : getSurfaceLinePool(perch.feature, perch.el), 2200)
      return
    }

    const now = Date.now()
    recentTapsRef.current = [...recentTapsRef.current.filter((t) => now - t < 1100), now]
    const tripleTap = recentTapsRef.current.length >= 3
    if (tripleTap) recentTapsRef.current = []

    tapCounterRef.current += 1
    const wasAsleep = isAsleep
    const wasPeeking = personaPose === 'peek'
    const nextReaction = pickTapReaction(tapCounterRef.current, { isAsleep: wasAsleep, tripleTap })
    resetActivity()

    if (motionEnabled && body) {
      if (tripleTap) {
        applyVerticalHop(body, -275, { spin: true })
        emitParticles('sparkle', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current / 2, 6)
      } else {
        applyVerticalHop(body, -210)
        triggerSquash(body, 0.86, 1.18)
        emitParticles('dust', body.x + spriteSizeRef.current / 2, body.y + spriteSizeRef.current - 2, 3)
      }
      startPhysicsLoop()
    }

    if (vibeEnabled && vibeStatus === 'playing' && !tripleTap) {
      setReaction('bounce')
      sayText(BUDDY_TOUCH_LINES.vibe, BUDDY_TIMINGS.reactionMs)
    } else if (wasPeeking) {
      setPersonaPose('greet')
      setReaction('wave')
      sayText(BUDDY_TOUCH_LINES.peek, BUDDY_TIMINGS.reactionMs)
    } else if (nextReaction === 'wake') {
      setReaction('wave')
      sayText(BUDDY_TOUCH_LINES.wake, BUDDY_TIMINGS.reactionMs)
    } else {
      setReaction(nextReaction)
      sayText(
        tripleTap
          ? BUDDY_TOUCH_LINES.flip
          : (BUDDY_TOUCH_LINES[nextReaction] || BUDDY_TOUCH_LINES.wave),
        nextReaction === 'celebrate' ? BUDDY_TIMINGS.celebrateMs : BUDDY_TIMINGS.reactionMs
      )
    }

    clearTimer('reaction')
    timersRef.current.reaction = setTimeout(() => {
      timersRef.current.reaction = null
      setReaction(null)
      if (wasPeeking) setPersonaPose('idle')
    }, nextReaction === 'celebrate' ? BUDDY_TIMINGS.celebrateMs : BUDDY_TIMINGS.reactionMs)
  }, [isAsleep, personaPose, motionEnabled, vibeEnabled, vibeStatus, resetActivity, emitParticles, getSurfaceLinePool, sayFromPool, sayText, startPhysicsLoop, clearTimer])

  const buddyState = useMemo(() => {
    const base = resolveBuddyState({
      enabled,
      suppressed,
      pageVisible,
      reaction,
      celebrating,
      hasActiveHint: Boolean(activeHint),
      hintsEnabled,
      vibeIntegration: vibeEnabled,
      vibeStatus,
      isAsleep,
      isGreeting: personaPose === 'greet',
      isWalking: false,
      roamingEnabled,
      canRoam: layout.canRoam,
    })
    if (base === 'hidden') return 'hidden'
    // Highest priority: physical impact/stun/motion poses!
    if (motionEnabled && ['fainted', 'dizzy', 'ouch', 'climb', 'climb_caught', 'drag', 'crouch', 'flip', 'air', 'slide', 'skid', 'run', 'think_walk'].includes(physicsPose)) {
      return physicsPose
    }
    if (searchActive && !['fainted', 'dizzy', 'ouch', 'climb', 'climb_caught', 'drag', 'crouch', 'flip', 'air', 'slide', 'skid'].includes(physicsPose)) {
      return 'search'
    }
    if (motionEnabled && physicsPose === 'walk') {
      return 'walk'
    }
    if (base === 'guide' && activeHint?.id === 'hidden_chats_access') {
      return 'secret_hush'
    }
    if (base === 'vibe') {
      return VIBE_STAGE_STATES.includes(vibeRoutine) ? vibeRoutine : 'vibe'
    }
    if (base === 'idle') {
      if ((isVibeMode || vibeSheetOpen) && vibeEnabled && vibeStatus === 'paused') return 'sit_perch'
      if ((isVibeMode || vibeSheetOpen) && vibeEnabled && (vibeStatus === 'loading' || vibeStatus === 'buffering')) return 'think'
      if (['peek', 'think', 'sit_perch', 'climb', 'climb_caught', 'laugh', 'ouch', 'innocent', 'funny', 'peek_behind', 'inspect_type', 'love', 'miss'].includes(personaPose)) {
        return personaPose
      }
      if (isChatMode && signals?.isTyping) return 'peek'
    }
    return base
  }, [
    enabled,
    suppressed,
    pageVisible,
    reaction,
    celebrating,
    activeHint,
    hintsEnabled,
    vibeEnabled,
    vibeStatus,
    vibeRoutine,
    isAsleep,
    personaPose,
    searchActive,
    roamingEnabled,
    layout.canRoam,
    motionEnabled,
    physicsPose,
    isVibeMode,
    vibeSheetOpen,
    isChatMode,
    signals?.isTyping,
  ])

  const expression = resolveBuddyExpression({ state: buddyState, reaction, vibeStatus })
  const accessories = useMemo(() => resolveBuddyAccessories({
    accessoryIds: prefs?.accessoryIds,
    vibeIntegration: vibeEnabled,
    vibeStatus,
    state: buddyState,
  }), [prefs?.accessoryIds, vibeEnabled, vibeStatus, buddyState])

  if (buddyState === 'hidden') return null

  const currentX = bodyRef.current?.x ?? layout.perchX
  const currentY = bodyRef.current?.y ?? layout.perchY
  const popup = buddyPopupBounds(layout, chatRoomActive)
  const popupWidth = popup.right - popup.left
  const popupHeight = popup.bottom - popup.top
  const isMobileLoginTop = isLoginMode && popupWidth < 920 && currentY < popup.top + 120
  const loginHero = isLoginMode && loginHeroActiveRef.current && popupWidth >= 920

  const guidedEl = guideTargetRef.current?.el || null
  const guidedRect = guidedEl && isElementVisibleForBuddy(guidedEl, { minWidth: 20, minHeight: 16 })
    ? guidedEl.getBoundingClientRect()
    : null
  const smartTip = guidedRect
    ? computeTargetAwareTooltip({
      targetRect: guidedRect,
      bodyX: currentX,
      bodyY: currentY,
      spriteSize,
      popup,
      tooltipWidth: 238,
      estimatedHeight: 132,
      marginPx: 12,
    })
    : null
  const tooltipRect = smartTip
    ? { left: smartTip.left - popup.left, width: smartTip.width }
    : clampTooltipLeft({
      anchorCenterX: (loginHero ? Math.max(118, currentX - 108) : currentX + spriteSize / 2) - popup.left,
      tooltipWidth: 238,
      viewportWidth: popupWidth,
      marginPx: 12,
    })
  const below = currentY + spriteSize + 8
  const tipY = smartTip
    ? smartTip.top
    : isMobileLoginTop || loginHero
      ? below + 2
      : (isBottomLedgeMode || currentY > popup.top + popupHeight * 0.55)
        ? currentY - 130
        : Math.max(layout.headerBottom + 6, below)
  const tooltipTop = Math.max(popup.top + 8, Math.min(popup.bottom - 138, tipY))

  const stateLabel =
    buddyState === 'fainted'
      ? 'JDLX Buddy fainted! Tap to wake up.'
      : buddyState === 'dizzy'
        ? 'JDLX Buddy is dizzy! Tap to help recover.'
        : buddyState === 'search'
          ? 'JDLX Buddy is searching with a magnifying glass. Tap to interact.'
          : buddyState === 'vibe'
            ? 'JDLX Buddy is dancing to Vibe. Tap to interact.'
          : buddyState === 'sleep'
            ? 'JDLX Buddy is sleeping. Tap to wake.'
            : buddyState === 'peek'
              ? 'JDLX Buddy is peeking. Tap to say hi.'
              : buddyState === 'think_walk' || buddyState === 'think'
                ? 'JDLX Buddy is thinking. Tap to interact.'
                : 'JDLX Buddy. Tap to play, triple-tap to flip, or grab and toss against walls!'

  return (
    <div ref={overlayRef} className="jb-overlay" data-buddy-motion={effectiveMotion}
      style={{
        visibility: layout.roomBottom - (chatRoomActive && !profileOpen && !vibeSheetOpen ? layout.roomTop : layout.viewportTop) < spriteSize + 12 ? 'hidden' : undefined,
      }}
      data-vibe={isVibeMode || undefined}
      data-vibe-sheet={vibeSheetOpen || undefined}
      data-profile={profileOpen || undefined}
      aria-live="polite">
      {highlightTarget && (
        <div
          ref={highlightRef}
          className="jb-target-spotlight"
          data-kind={highlightTarget.kind}
          data-feature={highlightTarget.feature}
          aria-hidden="true"
          style={{ opacity: 0 }}
        />
      )}
      {climbProp && (
        <div
          className="jb-climb-prop"
          aria-hidden="true"
          style={{
            left: climbProp.x,
            top: climbProp.topY,
            height: climbProp.height,
          }}
        >
          <div className={climbProp.kind === 'ladder' ? 'jb-climb-ladder' : 'jb-climb-rope'} />
        </div>
      )}
      {(particles.length > 0 || impactRings.length > 0) && (
        <div className="jb-dust-layer" aria-hidden="true">
          {impactRings.map((r) => (
            <span
              key={r.id}
              className="jb-impact-ring"
              style={{ '--ix': `${r.x}px`, '--iy': `${r.y}px` }}
            />
          ))}
          {particles.map((p) => (
            <span
              key={p.id}
              className={`jb-particle ${
                p.kind === 'heart'
                  ? 'jb-particle-heart'
                  : p.kind === 'star'
                    ? 'jb-particle-star'
                    : p.kind === 'sparkle'
                      ? 'jb-particle-sparkle'
                      : 'jb-particle-dust'
              }`}
              style={{
                '--px': `${p.x}px`,
                '--py': `${p.y}px`,
                '--dx': `${p.dx}px`,
                '--dy': `${p.dy}px`,
              }}
            />
          ))}
        </div>
      )}

      {/* applyBodyDom owns the position between React renders. */}
      <div
        ref={actorRef}
        className="jb-roam-track-actor"
        style={{
          width: spriteSize,
          height: spriteSize,
        }}
      >
        <div ref={squashRef} className="jb-physics-squash">
          <button
            type="button"
            onClick={handleTap}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            onLostPointerCapture={finishDrag}
            aria-label={stateLabel}
            title="Tap to play · Triple-tap to flip · Grab & slam anywhere!"
            className="jb-hitbox"
            style={{ width: spriteSize, height: spriteSize }}
          >
            <JdlxBuddySvg
              state={buddyState}
              expression={expression}
              costumeId={prefs?.costumeId}
              accessories={accessories}
              motionIntensity={effectiveMotion}
              facing={facing}
              size={spriteSize}
              paused={!pageVisible}
            />
          </button>
        </div>
      </div>

      {touchBubble && !activeHint && (
        <span
          role="status"
          ref={speechRef}
          className={`jb-touch-pop pointer-events-none absolute z-[43] whitespace-normal rounded-2xl border px-3 py-1.5 text-center text-[10.5px] font-bold leading-snug shadow-md ${
            isLight
              ? 'border-amber-200 bg-white/95 text-slate-900'
              : 'border-amber-400/35 bg-[#171a21]/95 text-amber-200'
          }`}
        >
          {touchBubble}
        </span>
      )}

      {activeHint && hintsEnabled && (
        <div
          role="status"
          aria-label={activeHint.title}
          className={`jb-tooltip pointer-events-auto absolute z-[44] overflow-y-auto rounded-2xl border p-3 shadow-xl backdrop-blur-md ${
            isLight
              ? 'border-amber-200/90 bg-white/95 text-slate-900 shadow-slate-900/10'
              : 'border-amber-400/25 bg-[#15181f]/95 text-white shadow-black/50'
          }`}
          style={{
            left: popup.left + tooltipRect.left,
            top: tooltipTop,
            maxHeight: Math.max(0, popup.bottom - tooltipTop - 8),
            width: tooltipRect.width,
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <p className={`text-[12px] font-bold leading-snug ${isLight ? 'text-slate-900' : 'text-amber-200'}`}>
              {activeHint.title}
            </p>
            <button
              type="button"
              onClick={() => closeHint(false)}
              aria-label="Dismiss tip"
              className={`-mr-1 -mt-1 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors ${
                isLight ? 'text-slate-400 hover:bg-slate-100 hover:text-slate-700' : 'text-zinc-500 hover:bg-white/10 hover:text-white'
              }`}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className={`mt-1 text-[11px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
            {activeHint.body}
          </p>
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => closeHint(true)}
              className={`cursor-pointer text-[10.5px] font-semibold transition-colors hover:underline ${
                isLight ? 'text-slate-500 hover:text-slate-800' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Don&apos;t show again
            </button>
            <button
              type="button"
              onClick={handleHintCta}
              className="cursor-pointer rounded-full bg-amber-400 px-3 py-1 text-[10.5px] font-bold text-[#171204] transition-transform active:scale-95 hover:bg-amber-300"
            >
              {activeHint.ctaLabel || 'Got it'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default memo(JdlxBuddy)
