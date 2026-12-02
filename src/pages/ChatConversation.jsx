import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import { 
  ArrowLeft, 
  Send, 
  Paperclip, 
  CheckCheck, 
  Check, 
  ShieldCheck, 
  ShieldAlert,
  Bell, 
  X, 
  AlertCircle, 
  RefreshCw,
  MoreVertical, 
  RotateCcw, 
  LogOut, 
  Sparkles,
  Search,
  User,
  AtSign,
  Sun,
  Moon,
  Monitor,
  Palette,
  Phone,
  Mail,
  CheckCircle2,
  Lock,
  UserPlus,
  Users,
  Share2,
  Copy,
  Clock,
  MessageCircle,  MessageSquare, 
  ArrowRight,
  Ban,
  Flag,
  Mic,
  Camera,
  Video,
  Square,
  Play,
  Pause,
  Download,
  ExternalLink,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  Trash2,
  Music,
  Image as ImageIcon,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Reply,
  Loader2,
  Smile,
  FileText,
  RotateCw,
  Pin,
  Edit3,
  Key,
  Volume2,
  VolumeX,
  Settings,
  Sliders,
  Database,
  Upload,
  Plus,
  QrCode,
  Timer,
  Tag,
  StickyNote,
  BellOff,
  Calendar,
  Star,
  AlertTriangle,
  History,
  HeartHandshake,
  Smartphone,
  Hourglass,
  Bookmark,
  Ghost,
  MessageSquarePlus,
  SmilePlus,
  PenLine,
  CircleOff,
  Info
} from 'lucide-react'
import QRCode from 'qrcode'
import { useChatStore } from '../store/useChatStore'
import { apiFetch, refreshChatAccessToken } from '../utils/apiFetch'
import { compressImageForChat, compressAvatarImage } from '../utils/imageCompression'
import { resolveMediaUrl, mediaProxyUrl, getUploadProxyFallbackUrl, API_BASE_URL, isCapacitorNative } from '../config'
import { downloadMediaUrl } from '../utils/fileDownload'
import { buildDownloadFetchCandidates, isValidDownloadedBlob } from '../utils/fileDownloadHelpers'
import { normalizeUploadFilename, classifyRetryStrategy } from '../utils/uploadHelpers'
import { sameId } from '../utils/ids'
import { fingerprintPublicKey } from '../utils/chatCrypto'
import { triggerHaptic } from '../utils/haptics'
import { copyTextToClipboard } from '../utils/clipboard'
import {
  extractSearchablePhone,
  formatIndianPhoneDisplay,
  normalizeIndianPhone,
  buildInviteMessage,
  inviteViaSms,
  inviteViaWhatsApp,
  isWebContactPickerSupported,
  pickWebContacts
} from '../utils/contacts'
import {
  waitForStartupPermissions,
  getAppPermissionsStatus,
  requestSingleAppPermission,
  openNativeAppSettings
} from '../utils/appPermissions'
import { useDialogA11y } from '../hooks/useDialogA11y'
import {
  backdropMotionClass,
  drawerMotionClass,
  modalMotionClass,
  popoverMotionClass,
  sheetModalMotionClass,
  useAnimatedPresence
} from '../hooks/useAnimatedPresence'
import { 
  useScreenProtection, 
  useScreenProtectionState,
  dismissShield,
  pauseBlurShield,
  isScreenSecurityEnabled, 
  setScreenSecurityEnabled, 
  isStealthModeEnabled,
  setStealthModeEnabled,
  toggleStealthMode,
  protectedMediaProps 
} from '../utils/screenProtection'
import toast from 'react-hot-toast'
import IncomingCallModal from '../components/IncomingCallModal'
import { playSound, setSoundEnabled } from '../utils/sounds'
import CallScreen from '../components/CallScreen'
import CallHistorySheet from '../components/CallHistorySheet'
import CallEndedScreen from '../components/CallEndedScreen'
import MoodConnectModal from '../components/MoodConnectModal'
import ReconnectModal from '../components/ReconnectModal'
import ReconnectSuggestionsCard from '../components/ReconnectSuggestionsCard'
import PrivacyShieldModal from '../components/PrivacyShieldModal'
import AppOnlyFeatureNotice from '../components/AppOnlyFeatureNotice'
import CapsuleComposerModal from '../components/CapsuleComposerModal'
import MemoriesModal from '../components/MemoriesModal'
import GhostModeModal from '../components/GhostModeModal'
import StatusComposerModal from '../components/StatusComposerModal'
import StatusViewerModal from '../components/StatusViewerModal'
import AvatarImage from '../components/AvatarImage'
import { splitTextWithUrls } from '../utils/privacyShield'
import { getCapabilityStatus, openSafeExternalUrl } from '../utils/platformCapabilities'

// Intl formatters are expensive to construct. Reuse one per format instead of
// building a new formatter for every timestamp on every render.
const timeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  hour12: true
})
const shortDateFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric'
})
const dividerDateFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric'
})
const dividerDateWithYearFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric'
})

// ── CUSTOM VOICE NOTE WAVEFORM PLAYER (WhatsApp / Telegram Caliber) ──
function VoiceNotePlayer({ audioUrl, isUser, isLight, seedId }) {
  const [isPlaying, setIsPlaying] = useState(false)
  const [duration, setDuration] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [isScrubbing, setIsScrubbing] = useState(false)
  const [scrubPercent, setScrubPercent] = useState(null)
  const audioRef = useRef(null)
  const waveformRef = useRef(null)

  // Generate 32 deterministic natural harmonic waveform frequency bars
  const bars = useRef(null)
  if (!bars.current) {
    let hash = 0
    const str = String(seedId || audioUrl || 'jdlx-audio')
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash) + str.charCodeAt(i)
      hash |= 0
    }
    const generated = []
    const barCount = 32
    for (let i = 0; i < barCount; i++) {
      const wave1 = Math.sin(hash * 0.1 + i * 0.45)
      const wave2 = Math.sin(hash * 0.05 + i * 0.9) * 0.5
      const wave3 = Math.cos(i * 1.618) * 0.25
      const normalized = Math.abs(wave1 + wave2 + wave3) / 1.75
      const height = Math.round(Math.max(18, Math.min(100, normalized * 100)))
      generated.push(height)
    }
    bars.current = generated
  }

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return

    const handleLoadedMetadata = () => {
      if (audio.duration && !isNaN(audio.duration) && isFinite(audio.duration)) {
        setDuration(audio.duration)
      } else if (!isFinite(audio.duration) || audio.duration === Infinity) {
        // Fix Chromium Infinity duration on recorded WebM/OGG audio
        audio.currentTime = 1e101
        audio.ontimeupdate = () => {
          audio.ontimeupdate = null
          if (isFinite(audio.duration)) {
            setDuration(audio.duration)
          }
          audio.currentTime = 0
        }
      }
    }

    const handleTimeUpdate = () => {
      if (!isScrubbing) {
        setCurrentTime(audio.currentTime)
      }
    }

    const handleEnded = () => {
      setIsPlaying(false)
      setCurrentTime(0)
      audio.currentTime = 0
    }

    audio.addEventListener('loadedmetadata', handleLoadedMetadata)
    audio.addEventListener('timeupdate', handleTimeUpdate)
    audio.addEventListener('ended', handleEnded)

    return () => {
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata)
      audio.removeEventListener('timeupdate', handleTimeUpdate)
      audio.removeEventListener('ended', handleEnded)
    }
  }, [audioUrl, isScrubbing])

  const togglePlay = () => {
    const audio = audioRef.current
    if (!audio) return
    if (isPlaying) {
      audio.pause()
      setIsPlaying(false)
    } else {
      audio.play().then(() => {
        setIsPlaying(true)
      }).catch((e) => {
        console.warn('Playback error:', e)
      })
    }
  }

  const cycleSpeed = (e) => {
    e.stopPropagation()
    const rates = [1, 1.5, 2]
    const nextIdx = (rates.indexOf(playbackRate) + 1) % rates.length
    const nextRate = rates[nextIdx]
    setPlaybackRate(nextRate)
    if (audioRef.current) {
      audioRef.current.playbackRate = nextRate
    }
  }

  const updateScrub = (e) => {
    if (!waveformRef.current || !audioRef.current) return
    const rect = waveformRef.current.getBoundingClientRect()
    const clickX = e.clientX - rect.left
    const percent = Math.max(0, Math.min(1, clickX / rect.width))
    setScrubPercent(percent)
    const total = duration || audioRef.current.duration || 0
    const targetTime = percent * total
    if (!isNaN(targetTime) && isFinite(targetTime)) {
      audioRef.current.currentTime = targetTime
      setCurrentTime(targetTime)
    }
  }

  const handlePointerDown = (e) => {
    setIsScrubbing(true)
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {}
    updateScrub(e)
  }

  const handlePointerMove = (e) => {
    if (isScrubbing) {
      updateScrub(e)
    }
  }

  const handlePointerUp = (e) => {
    if (isScrubbing) {
      setIsScrubbing(false)
      setScrubPercent(null)
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {}
    }
  }

  const formatSeconds = (sec) => {
    if (!sec || isNaN(sec) || !isFinite(sec)) return '0:00'
    const mins = Math.floor(sec / 60)
    const secs = Math.floor(sec % 60)
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`
  }

  const activePercent = isScrubbing && scrubPercent !== null 
    ? scrubPercent 
    : (duration > 0 ? currentTime / duration : 0)

  return (
    <div className="w-64 sm:w-72 max-w-full my-1.5 select-none">
      <audio ref={audioRef} src={audioUrl} preload="metadata" />

      <div className="flex items-center gap-3">
        {/* Play / Pause circular luxury button */}
        <button
          type="button"
          onClick={togglePlay}
          className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 shadow-lg active:scale-90 hover:scale-105 transition-all cursor-pointer ${
            isUser
              ? 'bg-[#09090b] text-[#facc15] hover:bg-[#18181b] shadow-black/20'
              : isLight
                ? 'bg-gradient-to-tr from-amber-500 to-amber-600 text-white shadow-amber-500/25 hover:brightness-105'
                : 'bg-gradient-to-tr from-[#facc15] to-[#eab308] text-[#09090b] shadow-yellow-500/20 hover:brightness-105'
          }`}
          title={isPlaying ? 'Pause voice note' : 'Play voice note'}
          aria-label={isPlaying ? 'Pause voice note' : 'Play voice note'}
        >
          {isPlaying ? (
            <Pause className="w-4 h-4 fill-current" />
          ) : (
            <Play className="w-4 h-4 fill-current ml-0.5" />
          )}
        </button>

        {/* Waveform and scrubbing */}
        <div className="flex-1 flex flex-col justify-center min-w-0">
          <div
            ref={waveformRef}
            onTouchStart={(e) => e.stopPropagation()}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="flex items-center gap-[2.5px] h-7 cursor-pointer py-1 group touch-none"
            title="Drag or click to seek"
          >
            {bars.current.map((height, i) => {
              const barPercent = (i + 0.5) / bars.current.length
              const isPlayed = barPercent <= activePercent
              const isHead = isPlaying && Math.abs(barPercent - activePercent) <= (1.2 / bars.current.length)

              return (
                <div
                  key={i}
                  style={{ height: `${height}%` }}
                  className={`flex-1 rounded-full transition-all duration-100 min-w-[2px] ${
                    isPlayed
                      ? isUser
                        ? 'bg-[#09090b] shadow-xs'
                        : isLight
                          ? 'bg-amber-600 shadow-xs'
                          : 'bg-[#facc15] shadow-xs'
                      : isUser
                        ? 'bg-black/20 group-hover:bg-black/35'
                        : isLight
                          ? 'bg-slate-300 group-hover:bg-slate-400'
                          : 'bg-zinc-700/80 group-hover:bg-zinc-600'
                  } ${isHead ? 'scale-y-125 brightness-125' : isPlaying && isPlayed ? 'brightness-110' : ''}`}
                />
              )
            })}
          </div>

          {/* Time & speed multiplier pill */}
          <div className="flex items-center justify-between text-[11px] font-mono leading-none mt-1">
            <span className={
              isUser
                ? 'text-[#09090b]/80 font-bold'
                : isLight
                  ? 'text-slate-600 font-semibold'
                  : 'text-zinc-400 font-semibold'
            }>
              {isPlaying || isScrubbing 
                ? formatSeconds(currentTime) 
                : (duration > 0 ? formatSeconds(duration) : 'Voice note')}
            </span>

            <button
              type="button"
              onTouchStart={(e) => e.stopPropagation()}
              onClick={cycleSpeed}
              title="Change playback speed"
              className={`px-2 py-0.5 rounded-full text-[10px] font-black transition-all active:scale-95 cursor-pointer shadow-xs ${
                playbackRate > 1
                  ? isUser
                    ? 'bg-black text-[#facc15]'
                    : 'bg-[#facc15] text-[#09090b]'
                  : isUser
                    ? 'bg-black/15 text-[#09090b] hover:bg-black/25'
                    : isLight
                      ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      : 'bg-[#27272a] text-zinc-300 hover:bg-[#3f3f46]'
              }`}
            >
              {playbackRate}x
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── MOBILE BOTTOM SHEET DRAG-TO-DISMISS GRAB HANDLE ──
function SheetGrabHandle({ onDismiss }) {
  const touchStartY = useRef(0)

  const handleTouchStart = (e) => {
    if (e.touches.length !== 1) return
    touchStartY.current = e.touches[0].clientY
  }

  const handleTouchEnd = (e) => {
    if (e.changedTouches.length !== 1) return
    const deltaY = e.changedTouches[0].clientY - touchStartY.current
    if (deltaY > 45) {
      triggerHaptic('light')
      onDismiss?.()
    }
  }

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className="w-full pt-2.5 pb-2 flex items-center justify-center cursor-grab active:cursor-grabbing sm:hidden [@media(hover:hover)]:hidden shrink-0 touch-none select-none"
      title="Swipe down to dismiss"
    >
      <div className="w-12 h-1.5 rounded-full bg-zinc-500/40 dark:bg-zinc-400/40" />
    </div>
  )
}

// ── SWIPEABLE CONVERSATION ROW (Mobile WhatsApp / iOS Mail style swipe to Pin & Clear) ──
function SwipeableConversationRow({
  children,
  conv,
  isPinned,
  isOpen,
  onOpen,
  onClose,
  onTogglePin,
  onClear,
  onSelect,
  onLongPress,
  onContextMenu,
  isLight
}) {
  const [offsetX, setOffsetX] = useState(0)
  const [isAnimating, setIsAnimating] = useState(false)
  const rowRef = useRef(null)
  const touchStartRef = useRef({ x: 0, y: 0 })
  const startOffsetRef = useRef(0)
  const isSwipingRef = useRef(false)
  const isVerticalScrollRef = useRef(false)
  const hasTickHapticRef = useRef(false)
  const offsetXRef = useRef(0)
  const animTimerRef = useRef(null)
  const longPressTimerRef = useRef(null)
  const longPressFiredRef = useRef(false)
  const onLongPressRef = useRef(onLongPress)
  onLongPressRef.current = onLongPress

  const triggerRowSnapAnimation = useCallback(() => {
    clearTimeout(animTimerRef.current)
    setIsAnimating(true)
    // Fallback ensures behind-card actions hide even if transitionend doesn't fire (e.g. reduced motion)
    animTimerRef.current = setTimeout(() => {
      animTimerRef.current = null
      setIsAnimating(false)
    }, 260)
  }, [])

  const finishRowSnapAnimation = useCallback(() => {
    clearTimeout(animTimerRef.current)
    animTimerRef.current = null
    setIsAnimating(false)
  }, [])

  useEffect(() => () => {
    clearTimeout(animTimerRef.current)
    clearTimeout(longPressTimerRef.current)
  }, [])

  // Keep internal offset synchronized with external isOpen state
  useEffect(() => {
    if (!isOpen && offsetXRef.current !== 0) {
      triggerRowSnapAnimation()
      offsetXRef.current = 0
      setOffsetX(0)
    }
  }, [isOpen, triggerRowSnapAnimation])

  useEffect(() => {
    const el = rowRef.current
    if (!el) return

    const clearLongPress = () => {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current)
        longPressTimerRef.current = null
      }
    }

    const handleTouchStart = (e) => {
      if (e.touches.length !== 1) return
      const touch = e.touches[0]
      // Never intercept gestures initiated near the screen edge (reserved for Edge Swipe-to-Back)
      if (touch.clientX <= 28) return

      touchStartRef.current = { x: touch.clientX, y: touch.clientY }
      startOffsetRef.current = isOpen ? -140 : 0
      isSwipingRef.current = false
      isVerticalScrollRef.current = false
      hasTickHapticRef.current = false
      longPressFiredRef.current = false
      clearLongPress()
      if (!isOpen && onLongPressRef.current) {
        longPressTimerRef.current = setTimeout(() => {
          longPressTimerRef.current = null
          if (!isSwipingRef.current && !isVerticalScrollRef.current) {
            longPressFiredRef.current = true
            triggerHaptic('heavy')
            onLongPressRef.current?.(conv)
          }
        }, 480)
      }
      finishRowSnapAnimation()
    }

    const handleTouchMove = (e) => {
      if (e.touches.length !== 1) return
      if (isVerticalScrollRef.current) return

      const touch = e.touches[0]
      const deltaX = touch.clientX - touchStartRef.current.x
      const deltaY = touch.clientY - touchStartRef.current.y
      const absX = Math.abs(deltaX)
      const absY = Math.abs(deltaY)

      if (absX > 8 || absY > 8) {
        clearLongPress()
      }

      if (!isSwipingRef.current) {
        if (absY > 7 && absY > absX) {
          isVerticalScrollRef.current = true
          return
        }
        if (absX >= 7 && absX > absY) {
          isSwipingRef.current = true
        }
      }

      if (isSwipingRef.current) {
        if (e.cancelable) e.preventDefault()

        const rawTarget = startOffsetRef.current + deltaX
        let finalOffset = rawTarget

        if (rawTarget > 0) {
          // Resist swipe right beyond 0 with elastic damping
          finalOffset = Math.min(20, Math.pow(rawTarget, 0.6) * 1.5)
        } else if (rawTarget < -140) {
          // Resist swipe left beyond -140px with elastic damping
          const over = Math.abs(rawTarget) - 140
          finalOffset = -140 - Math.min(30, Math.pow(over, 0.6) * 2)
        }

        offsetXRef.current = finalOffset
        setOffsetX(finalOffset)

        if (finalOffset <= -70 && !hasTickHapticRef.current) {
          hasTickHapticRef.current = true
          triggerHaptic('light')
        } else if (finalOffset > -70) {
          hasTickHapticRef.current = false
        }
      }
    }

    const handleTouchEnd = () => {
      clearLongPress()
      if (longPressFiredRef.current) {
        setTimeout(() => {
          longPressFiredRef.current = false
        }, 160)
        isSwipingRef.current = false
        isVerticalScrollRef.current = false
        hasTickHapticRef.current = false
        return
      }
      if (isSwipingRef.current) {
        triggerRowSnapAnimation()
        if (startOffsetRef.current === 0) {
          if (offsetXRef.current <= -60) {
            offsetXRef.current = -140
            setOffsetX(-140)
            triggerHaptic('medium')
            onOpen?.(conv.id)
          } else {
            offsetXRef.current = 0
            setOffsetX(0)
            onClose?.()
          }
        } else {
          // Started from open (-140)
          if (offsetXRef.current > -100) {
            offsetXRef.current = 0
            setOffsetX(0)
            triggerHaptic('light')
            onClose?.()
          } else {
            offsetXRef.current = -140
            setOffsetX(-140)
          }
        }
      }
      isSwipingRef.current = false
      isVerticalScrollRef.current = false
      hasTickHapticRef.current = false
    }

    el.addEventListener('touchstart', handleTouchStart, { passive: true })
    el.addEventListener('touchmove', handleTouchMove, { passive: false })
    el.addEventListener('touchend', handleTouchEnd, { passive: true })

    return () => {
      el.removeEventListener('touchstart', handleTouchStart)
      el.removeEventListener('touchmove', handleTouchMove)
      el.removeEventListener('touchend', handleTouchEnd)
    }
  }, [isOpen, conv.id, onOpen, onClose, triggerRowSnapAnimation, finishRowSnapAnimation])

  const handleCardClick = (e) => {
    if (longPressFiredRef.current) {
      e.preventDefault()
      e.stopPropagation()
      return
    }
    if (isOpen || Math.abs(offsetX) > 10) {
      e.preventDefault()
      e.stopPropagation()
      triggerRowSnapAnimation()
      offsetXRef.current = 0
      setOffsetX(0)
      onClose?.()
      return
    }
    onSelect?.(conv)
  }

  // Keep swipe tray hidden at rest so its amber/rose background cannot bleed 1px seams on HiDPI screens
  const showSwipeActions = isOpen || Math.abs(offsetX) > 0.5 || isAnimating

  return (
    <div ref={rowRef} className="relative overflow-hidden w-full select-none">
      {/* Background Action Buttons (Revealed on Swipe Left) */}
      <div
        className={`absolute inset-y-px right-0 flex items-stretch w-[140px] z-0 ${
          showSwipeActions ? 'opacity-100 pointer-events-auto visible' : 'opacity-0 pointer-events-none invisible'
        }`}
      >
        {/* Pin / Unpin Button */}
        <button
          type="button"
          tabIndex={isOpen ? 0 : -1}
          aria-hidden={!isOpen}
          onClick={(e) => {
            e.stopPropagation()
            triggerHaptic('medium')
            onTogglePin?.(e, conv.id)
            triggerRowSnapAnimation()
            offsetXRef.current = 0
            setOffsetX(0)
            onClose?.()
          }}
          className="flex w-[70px] cursor-pointer select-none flex-col items-center justify-center gap-1 bg-amber-400 text-[11px] font-semibold text-[#171204] transition-all hover:bg-amber-300 active:scale-95"
          title={isPinned ? 'Unpin chat' : 'Pin chat'}
        >
          <Pin className={`w-4 h-4 ${isPinned ? 'fill-current' : ''}`} />
          <span>{isPinned ? 'Unpin' : 'Pin'}</span>
        </button>

        {/* Clear History Button */}
        <button
          type="button"
          tabIndex={isOpen ? 0 : -1}
          aria-hidden={!isOpen}
          onClick={(e) => {
            e.stopPropagation()
            triggerHaptic('medium')
            triggerRowSnapAnimation()
            offsetXRef.current = 0
            setOffsetX(0)
            onClose?.()
            onClear?.(conv)
          }}
          className="flex w-[70px] cursor-pointer select-none flex-col items-center justify-center gap-1 bg-rose-600 text-[11px] font-semibold text-white transition-all hover:bg-rose-700 active:scale-95"
          title="Clear chat history"
        >
          <Trash2 className="w-4 h-4" />
          <span>Clear</span>
        </button>
      </div>

      {/* Foreground Content Card */}
      <div
        onClick={handleCardClick}
        onContextMenu={(e) => {
          if (!onContextMenu) return
          onContextMenu(e)
        }}
        onTransitionEnd={(e) => {
          if (e.target === e.currentTarget && e.propertyName === 'transform') {
            finishRowSnapAnimation()
          }
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            handleCardClick(e)
          }
        }}
        role="button"
        tabIndex={0}
        aria-label={`Open chat with ${conv.contact_name || conv.name || 'contact'}`}
        style={{
          transform: offsetX !== 0 || isAnimating ? `translateX(${offsetX}px)` : undefined,
          transition: isAnimating ? 'transform 0.22s cubic-bezier(0.16, 1, 0.3, 1)' : 'none'
        }}
        className={`relative z-10 w-full ${isLight ? 'bg-white' : 'bg-[#0f1114]'}`}
      >
        {children}
      </div>
    </div>
  )
}

// ── SWIPE-TO-REPLY, DOUBLE-TAP & TAP-AND-HOLD ACTION WRAPPER (Mobile WhatsApp Style) ──
function SwipeableMessageBubble({ children, isUser, onSwipeReply, onDoubleTap, onLongPress, m }) {
  const [offsetX, setOffsetX] = useState(0)
  const [isAnimating, setIsAnimating] = useState(false)
  const [isPressed, setIsPressed] = useState(false)
  const [isHighlighted, setIsHighlighted] = useState(false)
  const touchStartRef = useRef({ x: 0, y: 0, id: null })
  const isSwipingRef = useRef(false)
  const isVerticalScrollRef = useRef(false)
  const lastTapRef = useRef(0)
  const containerRef = useRef(null)
  const offsetXRef = useRef(0)
  const hasTriggeredHapticRef = useRef(false)
  const pressTimerRef = useRef(null)
  const longPressTimerRef = useRef(null)
  const isLongPressTriggeredRef = useRef(false)
  const animTimerRef = useRef(null)

  // Keep references fresh without triggering effect teardown/listener churn on every keystroke
  const onSwipeReplyRef = useRef(onSwipeReply)
  onSwipeReplyRef.current = onSwipeReply
  const onDoubleTapRef = useRef(onDoubleTap)
  onDoubleTapRef.current = onDoubleTap
  const onLongPressRef = useRef(onLongPress)
  onLongPressRef.current = onLongPress
  const mRef = useRef(m)
  mRef.current = m
  const isUserRef = useRef(isUser)
  isUserRef.current = isUser

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const cleanupWindowListeners = () => {
      window.removeEventListener('touchmove', handleTouchMove)
      window.removeEventListener('touchend', handleTouchEnd)
      window.removeEventListener('touchcancel', resetSwipe)
    }

    const resetSwipe = () => {
      cleanupWindowListeners()
      if (pressTimerRef.current) clearTimeout(pressTimerRef.current)
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current)
      setIsPressed(false)
      isLongPressTriggeredRef.current = false
      setIsAnimating(true)
      offsetXRef.current = 0
      setOffsetX(0)
      isSwipingRef.current = false
      isVerticalScrollRef.current = false
      hasTriggeredHapticRef.current = false

      if (animTimerRef.current) clearTimeout(animTimerRef.current)
      animTimerRef.current = setTimeout(() => {
        setIsAnimating(false)
      }, 200)
    }

    const handleTouchStart = (e) => {
      if (e.touches.length !== 1) return
      const touch = e.touches[0]
      const screenW = typeof window !== 'undefined' ? window.innerWidth : 400
      // Never intercept gestures initiated near the screen edges (reserved for OS swipe-to-back)
      if (touch.clientX <= 24 || touch.clientX >= screenW - 24) return

      touchStartRef.current = { x: touch.clientX, y: touch.clientY, id: touch.identifier }
      isSwipingRef.current = false
      isVerticalScrollRef.current = false
      hasTriggeredHapticRef.current = false
      isLongPressTriggeredRef.current = false
      setIsAnimating(false)
      setIsPressed(false)
      setIsHighlighted(false)
      if (animTimerRef.current) {
        clearTimeout(animTimerRef.current)
        animTimerRef.current = null
      }

      // Attach touchmove, touchend, touchcancel to window to guarantee capture even if finger moves off bubble or scrolls
      window.addEventListener('touchmove', handleTouchMove, { passive: false })
      window.addEventListener('touchend', handleTouchEnd, { passive: true })
      window.addEventListener('touchcancel', resetSwipe, { passive: true })

      try {
        if (window.getSelection) {
          window.getSelection().removeAllRanges()
        }
      } catch {}

      // Tactile press depression after 50ms hold (visual response)
      if (pressTimerRef.current) clearTimeout(pressTimerRef.current)
      pressTimerRef.current = setTimeout(() => {
        setIsPressed(true)
      }, 50)

      // Start Tap-and-Hold timer for mobile message actions (WhatsApp style)
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = setTimeout(() => {
        isLongPressTriggeredRef.current = true
        setIsPressed(false)
        setIsHighlighted(true)
        try {
          if (window.getSelection) {
            window.getSelection().removeAllRanges()
          }
        } catch {}
        triggerHaptic('heavy')
        const rect = el ? el.getBoundingClientRect() : null
        onLongPressRef.current?.(mRef.current, rect)
        setTimeout(() => {
          setIsHighlighted(false)
        }, 350)
      }, 360)
    }

    const handleTouchMove = (e) => {
      if (e.touches.length !== 1) return
      if (isVerticalScrollRef.current) return

      const touch = e.touches[0]
      const deltaX = touch.clientX - touchStartRef.current.x
      const deltaY = touch.clientY - touchStartRef.current.y
      const absX = Math.abs(deltaX)
      const absY = Math.abs(deltaY)

      // Cancel Tap-and-Hold if finger moves more than 7px in any direction
      if (absX > 7 || absY > 7) {
        if (pressTimerRef.current) {
          clearTimeout(pressTimerRef.current)
          pressTimerRef.current = null
        }
        if (longPressTimerRef.current) {
          clearTimeout(longPressTimerRef.current)
          longPressTimerRef.current = null
        }
        setIsPressed(false)
      }

      // If user is scrolling vertically, lock out horizontal swipe for this gesture
      if (!isSwipingRef.current) {
        if (absY > 6 && absY > absX) {
          isVerticalScrollRef.current = true
          resetSwipe()
          return
        }
        // Direction check before claiming swipe:
        // Incoming (!isUser): swipe RIGHT (deltaX > 0)
        // Outgoing (isUser): swipe LEFT (deltaX < 0)
        const validDirection = !isUserRef.current ? deltaX > 0 : deltaX < 0
        if (absX >= 6 && absX > absY && validDirection) {
          isSwipingRef.current = true
        }
      }

      if (isSwipingRef.current) {
        if (e.cancelable) {
          e.preventDefault()
        }

        // WhatsApp swipe right (or Telegram swipe left):
        const sign = !isUserRef.current ? (deltaX > 0 ? 1 : 0) : (deltaX < 0 ? -1 : 0)
        // Smooth elastic damping capped at 56px maximum (never overflows screen width or touches indicator)
        const damped = Math.min(56, Math.pow(absX, 0.74) * 2.3)
        const finalOffset = sign * damped
        offsetXRef.current = finalOffset
        setOffsetX(finalOffset)

        // Light haptic tick when crossing reply threshold (30px)
        if (Math.abs(finalOffset) >= 30 && !hasTriggeredHapticRef.current) {
          hasTriggeredHapticRef.current = true
          triggerHaptic('light')
        } else if (Math.abs(finalOffset) < 30) {
          hasTriggeredHapticRef.current = false
        }
      }
    }

    const handleTouchEnd = () => {
      cleanupWindowListeners()
      if (pressTimerRef.current) {
        clearTimeout(pressTimerRef.current)
        pressTimerRef.current = null
      }
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current)
        longPressTimerRef.current = null
      }
      setIsPressed(false)

      if (isLongPressTriggeredRef.current) {
        resetSwipe()
        return
      }

      const wasSwiping = isSwipingRef.current
      const currentOffset = offsetXRef.current
      const threshold = 30
      const thresholdCrossed = wasSwiping && Math.abs(currentOffset) >= threshold

      // Snap back immediately with spring animation
      resetSwipe()

      if (thresholdCrossed) {
        triggerHaptic('medium')
        // Dispatch reply on next animation frame so bubble snap-back starts cleanly
        requestAnimationFrame(() => {
          onSwipeReplyRef.current?.(mRef.current)
        })
      } else if (!isVerticalScrollRef.current && !wasSwiping) {
        // Double-tap detector for quick ❤️ reaction (smooth 340ms window)
        const now = Date.now()
        if (now - lastTapRef.current < 340) {
          onDoubleTapRef.current?.(mRef.current)
          lastTapRef.current = 0
          return
        }
        lastTapRef.current = now
      }
    }

    el.addEventListener('touchstart', handleTouchStart, { passive: true })
    window.addEventListener('blur', resetSwipe)

    return () => {
      cleanupWindowListeners()
      if (pressTimerRef.current) clearTimeout(pressTimerRef.current)
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current)
      if (animTimerRef.current) clearTimeout(animTimerRef.current)
      el.removeEventListener('touchstart', handleTouchStart)
      window.removeEventListener('blur', resetSwipe)
      offsetXRef.current = 0
      setOffsetX(0)
      setIsAnimating(false)
    }
  }, [m?.id])

  const isSwipingRight = offsetX > 0
  const isThresholdMet = Math.abs(offsetX) >= 30
  // ONLY show indicator when actively dragged (Math.abs(offsetX) >= 8). Never stuck on screen!
  const showIndicator = Math.abs(offsetX) >= 8

  return (
    <div
      ref={containerRef}
      onContextMenu={(e) => {
        // Desktop / Mouse Right-Click opens same Floating Action Menu
        e.preventDefault()
        const rect = containerRef.current ? containerRef.current.getBoundingClientRect() : null
        onLongPressRef.current?.(mRef.current, rect)
      }}
      className="relative max-w-full select-none"
      style={{
        touchAction: 'pan-y',
        overscrollBehaviorX: 'none',
        WebkitTouchCallout: 'none',
        WebkitUserSelect: 'none',
        userSelect: 'none'
      }}
    >
      {/* Reply Action Indicator: pinned in the gutter revealed by the swipe */}
      {showIndicator && (
        <div
          className="absolute top-1/2 flex items-center justify-center pointer-events-none z-0"
          style={{
            ...(isSwipingRight
              ? {
                  left: '8px',
                  transform: `translateY(-50%) scale(${isThresholdMet ? 1.12 : Math.min(1, Math.max(0.5, Math.abs(offsetX) / 30))})`
                }
              : {
                  right: '8px',
                  transform: `translateY(-50%) scale(${isThresholdMet ? 1.12 : Math.min(1, Math.max(0.5, Math.abs(offsetX) / 30))})`
                }),
            opacity: Math.min(1, Math.max(0, (Math.abs(offsetX) - 6) / 20)),
            transition: isAnimating ? 'transform 0.18s cubic-bezier(0.175, 0.885, 0.32, 1.275), opacity 0.15s ease' : 'none'
          }}
        >
          <div
            className={`w-7 h-7 rounded-full flex items-center justify-center transition-all ${
              isThresholdMet
                ? 'bg-[#facc15] text-[#09090b] shadow-md shadow-yellow-500/40 ring-2 ring-yellow-400/40'
                : 'bg-[#facc15]/30 text-[#facc15] ring-1 ring-yellow-400/30'
            }`}
          >
            <Reply className={`w-3.5 h-3.5 stroke-[2.5] ${isSwipingRight ? '' : 'scale-x-[-1]'}`} />
          </div>
        </div>
      )}

      {/* Moving Message Bubble Content with Tap-and-Hold Animation */}
      <div
        style={{
          transform: `translateX(${offsetX}px) scale(${isHighlighted ? 1.03 : isPressed ? 0.96 : 1})`,
          transition: isAnimating || isPressed || isHighlighted
            ? 'transform 0.22s cubic-bezier(0.175, 0.885, 0.32, 1.275), box-shadow 0.2s ease, filter 0.2s ease'
            : 'none'
        }}
        className={`relative z-10 will-change-transform max-w-full rounded-2xl transition-all duration-200 ${
          isHighlighted ? 'ring-2 ring-yellow-400/60 shadow-lg shadow-yellow-500/20 brightness-105' : ''
        }`}
      >
        {children}
      </div>
    </div>
  )
}

const QUICK_EMOJI_CATEGORIES = [
  {
    name: 'Popular',
    icon: '🔥',
    emojis: ['❤️', '👍', '😂', '🔥', '🙏', '😍', '🎉', '💯', '✨', '👏', '🚀', '⭐', '🥰', '😘', '😎', '🤩']
  },
  {
    name: 'Smileys',
    icon: '😀',
    emojis: [
      '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '🙃', '😉', '😊',
      '😇', '🥰', '😍', '🤩', '😘', '😗', '😚', '😙', '😋', '😛', '😜', '🤪',
      '😝', '🤑', '🤗', '🤭', '🤫', '🤔', '🤐', '🤨', '😐', '😑', '😶', '😏',
      '😒', '🙄', '😬', '🤥', '😌', '😔', '😪', '🤤', '😴', '😷', '🤒', '🤕',
      '🤢', '🤮', '🤧', '🥵', '🥶', '🥴', '😵', '🤯', '🤠', '🥳', '😎', '🤓'
    ]
  },
  {
    name: 'Gestures',
    icon: '👍',
    emojis: [
      '👍', '👎', '👊', '✊', '🤛', '🤜', '🤞', '✌️', '🤟', '🤘', '👌', '🤏',
      '👈', '👉', '👆', '👇', '☝️', '✋', '🤚', '🖐️', '🖖', '👋', '🤙', '💪',
      '🙏', '🤝', '✍️', '💅', '🤳', '👏', '🙌', '👐'
    ]
  },
  {
    name: 'Hearts & Vibes',
    icon: '❤️',
    emojis: [
      '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❣️', '💕',
      '💞', '💓', '💗', '💖', '💘', '💝', '💟', '🔥', '✨', '⭐', '🌟', '💫',
      '💥', '🎉', '🎊', '💯', '✔️', '✅', '⚡', '💎', '👑', '🏆', '🎯', '🚀'
    ]
  }
]

// The chat pane is only permanently visible on md+ screens. On phones the list
// stays visible until the user taps a conversation, so room fetches/receipts
// must wait for mobileView === 'chat'.
const isWideChatViewport = () => (
  typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia('(min-width: 768px)').matches
)

// Generate consistent, verified 16-digit Signal/WhatsApp safety fingerprint
function formatSafetyFingerprint(roomId, publicKey) {
  const seed = `${roomId || 'room'}-${publicKey || 'e2ee'}`
  let hash = 0
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) - hash) + seed.charCodeAt(i)
    hash |= 0
  }
  const pos = Math.abs(hash)
  const p1 = String((pos % 9000) + 1000)
  const p2 = String(((pos * 3) % 9000) + 1000)
  const p3 = String(((pos * 7) % 9000) + 1000)
  const p4 = String(((pos * 13) % 9000) + 1000)
  return `${p1}  ${p2}  ${p3}  ${p4}`
}

// ── ATTACHMENT TYPE HELPERS ──────────────────────────────────────────────────
// media_url is a URL, so `?token=…` / `#fragment` used to defeat the old
// endsWith('.mp4') checks: a video with a signed query string rendered as a
// photo, a PDF with ?sig= counted as media, and office documents landed in the
// photo grid as broken thumbnails. message_type is authoritative; the
// extension is only a fallback for legacy rows that predate it.
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'm4v', 'avi', 'mkv', '3gp', 'ogv'])
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'aac', 'opus', 'flac'])
const DOCUMENT_EXTENSIONS = new Set([
  'pdf', 'doc', 'docx', 'txt', 'rtf', 'zip', 'rar', '7z',
  'xls', 'xlsx', 'csv', 'ppt', 'pptx', 'odt', 'ods', 'odp'
])

function getMediaPath(value) {
  if (!value || typeof value !== 'string') return ''
  return value.split('#')[0].split('?')[0]
}

function getMediaExtension(value) {
  const path = getMediaPath(value)
  if (/^(blob|data):/i.test(path)) return ''
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return dot > -1 ? name.slice(dot + 1).toLowerCase() : ''
}

function getMediaFileName(value, fallback = '') {
  const path = getMediaPath(value)
  const name = path.slice(path.lastIndexOf('/') + 1)
  return name || fallback
}

function getChatAttachmentKind(m) {
  if (!m || !m.media_url) return 'text'
  const declared = String(m.message_type || '').toLowerCase()
  if (declared === 'deleted') return 'deleted'
  if (declared === 'audio' || declared === 'voice') return 'audio'
  if (declared === 'video') return 'video'
  if (declared === 'document' || declared === 'file') return 'document'
  if (declared === 'image' || declared === 'photo' || declared === 'sticker') return 'image'
  const ext = getMediaExtension(m.media_url)
  if (VIDEO_EXTENSIONS.has(ext)) return 'video'
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio'
  if (DOCUMENT_EXTENSIONS.has(ext)) return 'document'
  return 'image'
}

const ATTACHMENT_PLACEHOLDER_CAPTIONS = new Set([
  'Sent an attachment',
  'Sent an image attachment',
  'Sent an audio attachment',
  'Sent a video attachment',
  'Sent a document attachment',
  'Attachment',
])

/**
 * Returns real user-authored text/caption for a message, hiding auto-generated
 * attachment placeholders stored by the server or legacy upload flows.
 */
function getMeaningfulMessageText(m) {
  if (!m || m.deleted || m.message_type === 'deleted') return ''
  const raw = typeof m.message === 'string' ? m.message : ''
  if (!raw) return ''
  if (m.media_url && ATTACHMENT_PLACEHOLDER_CAPTIONS.has(raw.trim())) {
    return ''
  }
  return raw
}

function getMessageMediaFallbackLabel(m) {
  if (!m || !m.media_url) return ''
  const kind = getChatAttachmentKind(m)
  if (kind === 'image') return 'Photo'
  if (kind === 'audio') return 'Voice note'
  if (kind === 'video') return 'Video'
  if (kind === 'document') return 'Document'
  return 'Attachment'
}

/**
 * XSS & Scheme injection sanitizer for URLs (allows only http, https, blob, or root-relative paths).
 */
function sanitizeSafeUrl(url, fallback = '#') {
  if (!url || typeof url !== 'string') return fallback
  const trimmed = url.trim()
  if (/^(https?:\/\/|blob:|\/(?!\/))/i.test(trimmed)) {
    return trimmed
  }
  return fallback
}

// ── DISAPPEARING MESSAGES DURATIONS & AUTO-DELETE CONFIGURATION ──
const DISAPPEARING_OPTIONS = [
  { id: '5m', label: '5 Minutes', subtitle: 'Disappears 5 minutes after sending (great for testing)', icon: 'timer', ms: 5 * 60 * 1000 },
  { id: '1h', label: '1 Hour', subtitle: 'Disappears 1 hour after sending', icon: 'timer', ms: 60 * 60 * 1000 },
  { id: '24h', label: '24 Hours', subtitle: 'Disappears 24 hours after sending', icon: 'timer', ms: 24 * 60 * 60 * 1000 },
  { id: '7d', label: '7 Days', subtitle: 'Disappears 7 days after sending', icon: 'timer', ms: 7 * 24 * 60 * 60 * 1000 },
  { id: '90d', label: '90 Days', subtitle: 'Disappears 90 days after sending', icon: 'timer', ms: 90 * 24 * 60 * 60 * 1000 },
  { id: 'off', label: 'Off', subtitle: 'Messages do not automatically disappear', icon: 'off' },
]

// ── MUTE DURATIONS CONFIGURATION (WhatsApp / Telegram Standard - Item 2.6) ──
const MUTE_DURATIONS = [
  { id: '8h', label: '8 Hours', subtitle: 'Silence notifications for work or sleep', durationMs: 8 * 60 * 60 * 1000 },
  { id: '1w', label: '1 Week', subtitle: 'Silence notifications for 7 days', durationMs: 7 * 24 * 60 * 60 * 1000 },
  { id: 'always', label: 'Always', subtitle: 'Silence notifications indefinitely until unmuted', durationMs: null },
]

// ── CHAT WALLPAPER & THEME PRESETS (Item 2.7) ──
const CHAT_WALLPAPER_PRESETS = [
  { id: 'default', label: 'Default Theme', subtitle: 'Standard app wallpaper', className: '', previewClass: 'bg-zinc-800' },
  { id: 'doodle', label: 'Starlight Doodle', subtitle: 'Geometric star pattern', className: 'chat-wallpaper-doodle', previewClass: 'bg-[#09090b]' },
  { id: 'midnight', label: 'Midnight Blue', subtitle: 'Deep galaxy navy gradient', className: 'chat-wallpaper-midnight', previewClass: 'bg-gradient-to-br from-blue-950 to-slate-950' },
  { id: 'emerald', label: 'Emerald Forest', subtitle: 'Dark jade & evergreen tone', className: 'chat-wallpaper-emerald', previewClass: 'bg-gradient-to-br from-emerald-950 to-teal-950' },
  { id: 'cyberpunk', label: 'Cyber Violet', subtitle: 'Neon purple & dark amethyst', className: 'chat-wallpaper-cyber', previewClass: 'bg-gradient-to-br from-purple-950 to-indigo-950' },
  { id: 'sunset', label: 'Amber Sunset', subtitle: 'Warm amber glow & bronze', className: 'chat-wallpaper-sunset', previewClass: 'bg-gradient-to-br from-amber-950 to-stone-950' },
  { id: 'crimson', label: 'Velvet Rose', subtitle: 'Dark ruby & crimson velvet', className: 'chat-wallpaper-crimson', previewClass: 'bg-gradient-to-br from-rose-950 to-zinc-950' },
  { id: 'oled', label: 'OLED Jet Black', subtitle: 'Pure black for contrast', className: 'chat-wallpaper-oled', previewClass: 'bg-black' },
]

export default function ChatConversation() {
  const navigate = useNavigate()
  const { 
    chatToken, 
    chatUser,
    chatTheme,
    resolvedChatTheme,
    officialChatLogo,
    officialChatName,
    conversationsLoaded,
    conversationsLoading,
    conversationsError,
    setChatTheme,
    toggleChatTheme,
    conversations,
    activeConversation,
    activeRoomId,
    fetchConversations,
    selectConversation,
    fetchRoomMessages,
    hydrateCachedMessages,
    openRecoverySetup,
    sendRoomMessage,
    openDirectChat,
    // Voice / Video call state & actions
    activeCall,
    initiateCall,
    openCallHistory,
    answerCall,
    handleCallDeepLink,
    endCall,
    startCallWatcher,
    stopCallWatcher,
    friends,
    incomingRequests,
    outgoingRequests,
    pendingRequestsCount,
    fetchFriendsAndRequests,
    sendFriendRequest,
    respondFriendRequest,
    inviteInfo,
    fetchInviteInfo,
    contactSuggestions,
    unregisteredContacts,
    contactsPermission,
    contactsSyncing,
    fetchContactSuggestions,
    syncDeviceContacts,
    searchUsers,
    messages, 
    messagesLoading,
    messagesError,
    messagesHasMore,
    loadingOlderMessages,
    loadOlderMessages,
    notifications, 
    unreadCount, 
    sending, 
    fetchNotifications, 
    fetchUnreadCount,
    markNotificationRead,
    markAllNotificationsRead,
    deleteNotification,
    clearChatHistory, 
    chatLogout,
    enablePushNotifications,
    startRealtime,
    stopRealtime,
    startSocialRealtime,
    stopSocialRealtime,
    sendTyping,
    stopTyping,
    peerTyping,
    peerTypingUser,
    peerOnline,
    peerLastReadId,
    peerLastDeliveredId,
    blockUser,
    unblockUser,
    reportUser,
    editMessage,
    deleteMessage,
    toggleReaction,
    createGroup,
    fetchGroupDetails,
    renameGroup,
    addGroupMembers,
    removeGroupMember,
    leaveGroup,
    uploadGroupAvatar,
    setGroupMemberRole,
    updateChatProfile,
    uploadProfileAvatar,
    addOptimisticMediaMessage,
    updateMessageUploadState,
    removeOptimisticMessage,
    identityPublicKey,
    featureFlags,
    myMood,
    friendMoods,
    reconnectSuggestions,
    reconnectSettings,
    fetchFeatureFlags,
    fetchMoodState,
    fetchReconnectState,
    trackInnovationEvent,
    capsulesByRoom,
    fetchRoomCapsules,
    savedMemoryMessageIds,
    memoriesStats,
    fetchMemories,
    saveMemory,
    unsaveMemoryByMessage,
    ghostSettings,
    fetchGhostSettings,
    myStatuses,
    friendStatuses,
    fetchStatuses
  // Shallow selector: the 3s realtime long-poll writes to the store even when
  // nothing changed, and subscribing without an equality check re-rendered
  // this whole screen (and every bubble) on each cycle.
  //
  // The call-only fields are deliberately dropped: `callTimerSeconds` ticks
  // once per second while a call is up, and selecting the whole store made
  // this 14k-line screen re-render (with every message bubble) every second —
  // which is what made taps feel late and queue up. CallScreen and
  // IncomingCallModal read those fields themselves.
  } = useChatStore(useShallow((state) => {
    const {
      callTimerSeconds,
      callIsMuted,
      callIsSpeakerOn,
      callSpeakerMode,
      callHeadsetInfo,
      callIsCameraOff,
      callCameraFacing,
      callIsMinimized,
      ...rest
    } = state
    return rest
  }))

  // One tap = one call attempt. Setting up a call needs the mic permission and
  // an offer round-trip, so on a slow link the button used to stay unresponsive
  // for seconds; extra taps fired more offers, which the backend rejected with
  // "A call is already in progress" and left the UI stuck. The ref guards the
  // wall-clock tap (state updates land too late), the state only drives the
  // disabled/spinner UI.
  const callStartingRef = useRef(false)
  const [callStarting, setCallStarting] = useState(false)
  const startCall = useCallback(async (callType) => {
    if (!activeRoomId) {
      toast.error(`Cannot start ${callType} call: conversation room not available`)
      return
    }
    if (callStartingRef.current) return
    callStartingRef.current = true
    setCallStarting(true)
    triggerHaptic('light')
    try {
      const res = await initiateCall(activeRoomId, callType)
      if (res && res.success === false) {
        toast.error(res.error || (callType === 'video' ? 'Video call failed' : 'Voice call failed'))
      }
    } finally {
      callStartingRef.current = false
      setCallStarting(false)
    }
  }, [activeRoomId, initiateCall])

  const isLight = resolvedChatTheme === 'light'
  const chatBrandName = officialChatName || 'JDLX Chat'
  const themeLabel = chatTheme === 'system' ? 'System' : chatTheme === 'light' ? 'Light' : 'Dark'
  const isBlockedConversation = Boolean(
    activeConversation?.blocked_by_me || activeConversation?.blocked_me
  )

  // View state: 'list' (WhatsApp chat list) or 'chat' (active room) on small screens
  const [mobileView, setMobileView] = useState('list')
  const [conversationFilter, setConversationFilter] = useState('')

  // Mobile VisualViewport & Keyboard Docking (Zero-jitter layout)
  const rootContainerRef = useRef(null)
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false)
  const maxViewportHeightRef = useRef(typeof window !== 'undefined' ? window.innerHeight : 800)
  const syncVisualViewportRef = useRef(null)
  const focusViewportTimersRef = useRef([])

  // Mobile Edge Swipe-to-Back (iOS / Android Native standard: clientX <= 28px)
  const [edgeSwipeOffset, setEdgeSwipeOffset] = useState(0)
  const [isEdgeDragging, setIsEdgeDragging] = useState(false)
  const isEdgeSwipingRef = useRef(false)
  const edgeSwipeStartRef = useRef({ x: 0, y: 0 })
  const edgeHapticFiredRef = useRef(false)

  // Modals & Drawers
  const [showAddFriendModal, setShowAddFriendModal] = useState(false)
  const [friendModalTab, setFriendModalTab] = useState('search') // 'search' | 'contacts' | 'requests' | 'invite'
  const [contactsTabFilter, setContactsTabFilter] = useState('')
  const [appPermissions, setAppPermissions] = useState(null)
  const [requestingPermAlias, setRequestingPermAlias] = useState('')
  const [showPushPrompt, setShowPushPrompt] = useState(false)
  const [showProfileDrawer, setShowProfileDrawer] = useState(false)
  const [showNotificationsDrawer, setShowNotificationsDrawer] = useState(false)
  const [showContactInfoModal, setShowContactInfoModal] = useState(false)
  const [contactMediaTab, setContactMediaTab] = useState('media') // 'media' | 'docs' | 'links'
  const [showMoodModal, setShowMoodModal] = useState(false)
  const [moodModalTab, setMoodModalTab] = useState('mine')
  const [showReconnectModal, setShowReconnectModal] = useState(false)
  const [showCapsuleModal, setShowCapsuleModal] = useState(false)
  const [showMemoriesModal, setShowMemoriesModal] = useState(false)
  const [showGhostModal, setShowGhostModal] = useState(false)
  const [showStatusComposer, setShowStatusComposer] = useState(false)
  const [statusViewerState, setStatusViewerState] = useState(null)
  const [privacyShieldTarget, setPrivacyShieldTarget] = useState(null)
  const [appOnlyNoticeTitle, setAppOnlyNoticeTitle] = useState('')
  // ── Group chat UI state ──
  const [showCreateGroupModal, setShowCreateGroupModal] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [newGroupMemberIds, setNewGroupMemberIds] = useState([])
  const [creatingGroup, setCreatingGroup] = useState(false)
  const [groupDetails, setGroupDetails] = useState(null)
  const [groupDetailsLoading, setGroupDetailsLoading] = useState(false)
  const [showAddGroupMembers, setShowAddGroupMembers] = useState(false)
  const [addGroupMemberIds, setAddGroupMemberIds] = useState([])
  const [groupActionBusy, setGroupActionBusy] = useState(false)
  const [isEditingGroupName, setIsEditingGroupName] = useState(false)
  const [groupNameDraft, setGroupNameDraft] = useState('')
  const [isUploadingGroupAvatar, setIsUploadingGroupAvatar] = useState(false)
  const groupAvatarInputRef = useRef(null)
  const [isSearchingChat, setIsSearchingChat] = useState(false)
  const [chatSearchQuery, setChatSearchQuery] = useState('')
  const [chatSearchMatchIndex, setChatSearchMatchIndex] = useState(0)
  const chatSearchInputRef = useRef(null)

  // ── CUSTOM CONTACT NICKNAME & PRIVATE NOTES (Item 2.5) ──
  const [contactCustomData, setContactCustomData] = useState(() => {
    try {
      const saved = localStorage.getItem('jdlx_chat_contact_custom_data')
      return saved ? JSON.parse(saved) : {}
    } catch {
      return {}
    }
  })
  const [isEditingNickname, setIsEditingNickname] = useState(false)
  const [nicknameDraft, setNicknameDraft] = useState('')
  const [isEditingNote, setIsEditingNote] = useState(false)
  const [noteDraft, setNoteDraft] = useState('')

  const getContactKeys = useCallback((conv) => {
    if (!conv) return []
    const keys = []
    const userId = conv.other_user?.id || conv.other_user_id || conv.contact_id || conv.friend_id
    if (userId) keys.push(String(userId))
    const rawUsername = conv.contact_username || conv.username
    if (rawUsername) {
      const cleanUname = String(rawUsername).toLowerCase().replace(/^@/, '').trim()
      if (cleanUname) {
        keys.push(cleanUname)
        keys.push(`@${cleanUname}`)
      }
    }
    if (conv.id) keys.push(String(conv.id))
    return keys
  }, [])

  const getContactKey = useCallback((conv) => {
    if (!conv) return ''
    const keys = getContactKeys(conv)
    return keys[0] || String(conv.id || '')
  }, [getContactKeys])

  const getContactCustomNickname = useCallback((conv) => {
    if (!conv) return ''
    const keys = getContactKeys(conv)
    for (const k of keys) {
      const nick = contactCustomData[k]?.nickname?.trim()
      if (nick) return nick
    }
    return ''
  }, [contactCustomData, getContactKeys])

  const getContactDisplayName = useCallback((conv) => {
    if (!conv) return ''
    const custom = getContactCustomNickname(conv)
    if (custom) return custom
    return conv.contact_name || conv.name || (conv.contact_username ? conv.contact_username : 'Contact')
  }, [getContactCustomNickname])

  const getContactPrivateNote = useCallback((conv) => {
    if (!conv) return ''
    const keys = getContactKeys(conv)
    for (const k of keys) {
      const note = contactCustomData[k]?.note
      if (note !== undefined && note !== null && String(note).trim()) return note
    }
    return ''
  }, [contactCustomData, getContactKeys])

  const saveContactCustomData = useCallback((conv, updates) => {
    const keys = getContactKeys(conv)
    if (keys.length === 0) return
    setContactCustomData((prev) => {
      let current = {}
      for (const k of keys) {
        if (prev[k]) {
          current = { ...prev[k] }
          break
        }
      }
      const sanitizedUpdates = { ...updates }
      if (typeof sanitizedUpdates.nickname === 'string') {
        sanitizedUpdates.nickname = sanitizedUpdates.nickname
          .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
          .trim()
          .slice(0, 32)
      }
      if (typeof sanitizedUpdates.note === 'string') {
        sanitizedUpdates.note = sanitizedUpdates.note
          .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
          .trim()
          .slice(0, 500)
      }
      const nextForContact = { ...current, ...sanitizedUpdates, updatedAt: new Date().toISOString() }
      const isCleared = !nextForContact.nickname?.trim() && !nextForContact.note?.trim() && !nextForContact.wallpaper?.trim()
      const next = { ...prev }
      for (const k of keys) {
        if (isCleared) {
          delete next[k]
        } else {
          next[k] = nextForContact
        }
      }
      try {
        localStorage.setItem('jdlx_chat_contact_custom_data', JSON.stringify(next))
      } catch {}
      return next
    })
  }, [getContactKeys])

  useEffect(() => {
    if (showContactInfoModal && activeConversation) {
      setNicknameDraft(getContactCustomNickname(activeConversation))
      setNoteDraft(getContactPrivateNote(activeConversation))
      setIsEditingNickname(false)
      setIsEditingNote(false)
    }
  }, [showContactInfoModal, activeConversation, getContactCustomNickname, getContactPrivateNote])

  // ── LUXURY AVATAR & AMBIENT GLOW / USERNAME COPY (Item 3.3) ──
  const [copiedUsername, setCopiedUsername] = useState(false)

  // ── QUICK ACTION TILES / SHARE CONTACT (Item 3.4) ──
  const [sharedContactCard, setSharedContactCard] = useState(false)

  const handleShareContact = useCallback(async () => {
    if (!activeConversation) return
    triggerHaptic('light')
    const contactName = getContactDisplayName(activeConversation)
    const contactHandle = activeConversation.contact_username ? `@${activeConversation.contact_username}` : ''
    const shareUrl = typeof window !== 'undefined' ? `${window.location.origin}/chat?user=${activeConversation.contact_username || ''}` : ''
    const shareText = `Connect with ${contactName} (${contactHandle}) on JDLX Chat: ${shareUrl}`

    if (typeof navigator !== 'undefined' && navigator.share && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `${contactName} on JDLX Chat`,
          text: shareText,
          url: shareUrl,
        })
        setSharedContactCard(true)
        toast.success('Contact shared!')
        setTimeout(() => setSharedContactCard(false), 2200)
        return
      } catch (err) {
        if (err?.name === 'AbortError') return
      }
    }

    const ok = await copyTextToClipboard(shareText)
    if (ok) {
      setSharedContactCard(true)
      toast.success('Contact link copied to clipboard!')
      setTimeout(() => setSharedContactCard(false), 2200)
    } else {
      toast.error('Could not copy contact link')
    }
  }, [activeConversation, getContactDisplayName])

  // ── UNIFIED ONLINE PRESENCE ACROSS ALL SOURCES ──
  const isContactOnline = useMemo(() => {
    if (!activeConversation || ghostSettings?.hide_online_status) return false
    // 1. Live socket / polling peer online flag
    if (peerOnline) return true
    // 2. Direct flags on active conversation
    if (activeConversation.contact_online || activeConversation.other_user?.is_online) return true
    // 3. Match from friends list (which updates globally)
    const otherId = activeConversation.other_user?.id || activeConversation.contact_id || activeConversation.user_id
    const otherUsername = (activeConversation.other_user?.username || activeConversation.contact_username || '').toLowerCase()
    if (friends && friends.length > 0) {
      const match = friends.find((f) => 
        (otherId && (sameId(f.friend_id, otherId) || sameId(f.id, otherId))) ||
        (otherUsername && f.username && f.username.toLowerCase() === otherUsername)
      )
      if (match?.is_online) return true
    }
    // 4. Match from conversations list
    if (conversations && conversations.length > 0) {
      const matchConv = conversations.find((c) => sameId(c.id, activeRoomId))
      if (matchConv && (matchConv.contact_online || matchConv.other_user?.is_online)) return true
    }
    return false
  }, [peerOnline, activeConversation, activeRoomId, friends, conversations, ghostSettings?.hide_online_status])

  // ── CUSTOM CHAT WALLPAPER PER CONTACT (Item 2.7) ──
  const [showWallpaperModal, setShowWallpaperModal] = useState(false)

  const getContactWallpaper = useCallback((conv) => {
    if (!conv) return 'default'
    const keys = getContactKeys(conv)
    for (const k of keys) {
      const wp = contactCustomData[k]?.wallpaper
      if (wp) return wp
    }
    return 'default'
  }, [contactCustomData, getContactKeys])

  const setContactWallpaper = useCallback((conv, wallpaperId) => {
    if (!conv) return
    triggerHaptic('light')
    saveContactCustomData(conv, { wallpaper: wallpaperId })
    const preset = CHAT_WALLPAPER_PRESETS.find((p) => p.id === wallpaperId)
    toast.success(`Wallpaper set to ${preset?.label || wallpaperId}! 🎨`)
  }, [saveContactCustomData])

  // ── STARRED / SAVED MESSAGES (Item 2.8) ──
  const [showStarredModal, setShowStarredModal] = useState(false)
  const [starredMessages, setStarredMessages] = useState(() => {
    try {
      const saved = localStorage.getItem('jdlx_chat_starred_messages')
      return saved ? JSON.parse(saved) : {}
    } catch {
      return {}
    }
  })

  const isMessageStarred = useCallback((messageId) => {
    if (!messageId) return false
    return Boolean(starredMessages[messageId])
  }, [starredMessages])

  const toggleStarMessage = useCallback((m) => {
    if (!m || !m.id) return
    triggerHaptic('medium')
    setStarredMessages((prev) => {
      const isStarred = Boolean(prev[m.id])
      const next = { ...prev }
      if (isStarred) {
        delete next[m.id]
        toast('Message unstarred', { icon: '⭐' })
      } else {
        next[m.id] = {
          id: m.id,
          roomId: activeRoomId || m.room_id,
          message: m.message || '',
          media_url: m.media_url || null,
          message_type: m.message_type || 'text',
          created_at: m.created_at || new Date().toISOString(),
          user_id: m.user_id,
          sender_name: m.user?.display_name || m.user?.username || m.username || 'Contact',
          starredAt: new Date().toISOString()
        }
        toast.success('Message starred! ⭐')
      }
      try {
        localStorage.setItem('jdlx_chat_starred_messages', JSON.stringify(next))
      } catch {}
      return next
    })
  }, [activeRoomId])

  const activeRoomStarredMessages = useMemo(() => {
    if (!activeRoomId) return []
    return Object.values(starredMessages)
      .filter((m) => sameId(m.roomId, activeRoomId))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
  }, [starredMessages, activeRoomId])

  // Interactive E2EE Safety Verification
  const [showSafetyVerificationModal, setShowSafetyVerificationModal] = useState(false)
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState('')
  const [safetyNumberBlocks, setSafetyNumberBlocks] = useState([])
  const [activePeerKeyHash, setActivePeerKeyHash] = useState('')
  const [verifiedContacts, setVerifiedContacts] = useState(() => {
    try {
      const saved = localStorage.getItem('jdlx_chat_verified_contacts')
      return saved ? JSON.parse(saved) : {}
    } catch {
      return {}
    }
  })

  useEffect(() => {
    let cancelled = false
    const rawKey = activeConversation?.contact_public_key || ''
    if (!rawKey) {
      setActivePeerKeyHash('')
      return undefined
    }
    fingerprintPublicKey(rawKey).then((hash) => {
      if (!cancelled) setActivePeerKeyHash(hash || '')
    })
    return () => { cancelled = true }
  }, [activeConversation?.contact_public_key])

  const getVerificationState = useCallback((contactId) => {
    if (!contactId) return 'unverified'
    const entry = verifiedContacts[contactId]
    if (!entry) return 'unverified'
    if (typeof entry === 'object' && entry.keyFingerprint && activePeerKeyHash) {
      return entry.keyFingerprint === activePeerKeyHash ? 'verified' : 'changed'
    }
    return 'verified'
  }, [verifiedContacts, activePeerKeyHash])

  const activeVerificationState = getVerificationState(activeConversation?.id)

  const toggleContactVerification = useCallback((contactId) => {
    if (!contactId) return
    triggerHaptic('medium')
    setVerifiedContacts((prev) => {
      const existing = prev[contactId]
      const keyChanged = Boolean(
        existing &&
        typeof existing === 'object' &&
        existing.keyFingerprint &&
        activePeerKeyHash &&
        existing.keyFingerprint !== activePeerKeyHash
      )
      const isVerified = Boolean(existing) && !keyChanged
      const next = { ...prev }
      if (isVerified) {
        delete next[contactId]
        toast('Verification unpinned', { icon: 'ℹ️' })
      } else {
        next[contactId] = {
          verifiedAt: new Date().toISOString(),
          keyFingerprint: activePeerKeyHash || null,
        }
        toast.success('Security code verified & pinned! 🛡️')
      }
      try {
        localStorage.setItem('jdlx_chat_verified_contacts', JSON.stringify(next))
      } catch {}
      return next
    })
  }, [activePeerKeyHash])

  // Generate scannable QR Code & 60-digit deterministic safety numbers (Signal/WhatsApp Standard)
  useEffect(() => {
    if (!showSafetyVerificationModal || !activeConversation) return
    let cancelled = false

    const myKeyMaterial = String(identityPublicKey || chatUser?.public_key || chatUser?.id || '')
    const peerKeyMaterial = String(
      activeConversation.contact_public_key || activeConversation.other_user?.public_key || ''
    )

    try {
      const verifyPayload = JSON.stringify({
        app: 'JDLX Chat',
        room: activeConversation.id,
        p1: myKeyMaterial.slice(0, 32),
        p2: peerKeyMaterial.slice(0, 32),
      })
      QRCode.toDataURL(verifyPayload, {
        width: 320,
        margin: 1.5,
        color: { dark: '#000000', light: '#ffffff' },
      })
        .then((url) => { if (!cancelled) setQrCodeDataUrl(url) })
        .catch((err) => console.error('Failed to generate verification QR code:', err))
    } catch (err) {
      console.error('Failed to build verification QR payload:', err)
    }

    async function computeSafetyDigits() {
      try {
        const k1 = String(identityPublicKey || chatUser?.public_key || chatUser?.id || 'key-a')
        const k2 = String(peerKeyMaterial || activeConversation.id || 'key-b')
        const sorted = [k1, k2].sort().join('::') + `::${activeConversation.id || 'room'}`
        if (!window.crypto?.subtle?.digest) {
          throw new Error('SubtleCrypto unavailable')
        }
        const encoder = new TextEncoder()
        const data = encoder.encode(sorted)
        const hashBuffer = await window.crypto.subtle.digest('SHA-256', data)
        const hashArray = Array.from(new Uint8Array(hashBuffer))
        const blocks = []
        for (let i = 0; i < 12; i++) {
          const b1 = hashArray[(i * 2) % hashArray.length]
          const b2 = hashArray[(i * 2 + 1) % hashArray.length]
          const num = (((b1 << 8) | b2) % 90000) + 10000
          blocks.push(String(num))
        }
        if (!cancelled) setSafetyNumberBlocks(blocks)
      } catch {
        const seed = `${activeConversation.id}-${peerKeyMaterial || 'key'}`
        let h = 0
        for (let i = 0; i < seed.length; i++) h = (h << 5) - h + seed.charCodeAt(i)
        const pos = Math.abs(h)
        const blocks = Array.from({ length: 12 }, (_, idx) => String(((pos * (idx + 3)) % 90000) + 10000))
        if (!cancelled) setSafetyNumberBlocks(blocks)
      }
    }

    computeSafetyDigits()
    return () => { cancelled = true }
  }, [showSafetyVerificationModal, activeConversation, identityPublicKey, chatUser?.public_key, chatUser?.id])

  // Disappearing Messages (timers) & per-friend auto-delete state
  const [showDisappearingModal, setShowDisappearingModal] = useState(false)
  const [disappearingModalContact, setDisappearingModalContact] = useState(null)
  const [disappearingSettings, setDisappearingSettings] = useState(() => {
    try {
      const saved = localStorage.getItem('jdlx_chat_disappearing_settings')
      const parsed = saved ? JSON.parse(saved) : {}
      // The "delete after seen" mode was removed. Drop any value saved before
      // that so it can never linger as a mode the engine no longer supports.
      const cleaned = Object.fromEntries(
        Object.entries(parsed || {}).filter(([, mode]) => mode !== 'seen')
      )
      if (saved && Object.keys(cleaned).length !== Object.keys(parsed || {}).length) {
        localStorage.setItem('jdlx_chat_disappearing_settings', JSON.stringify(cleaned))
      }
      return cleaned
    } catch {
      return {}
    }
  })
  // Baselines: WHEN each disappearing mode was enabled (per contact key).
  // The auto-delete engine only reaps messages created after this timestamp —
  // turning a mode on must never retroactively destroy the existing history.
  const [disappearingBaselines, setDisappearingBaselines] = useState(() => {
    try {
      const saved = localStorage.getItem('jdlx_chat_disappearing_baselines')
      return saved ? JSON.parse(saved) : {}
    } catch {
      return {}
    }
  })

  // Per-friend disappearing mode resolver (checks room id, friend_id, user id, and username)
  const getDisappearingMode = useCallback((convOrFriendOrRoomId) => {
    if (!convOrFriendOrRoomId) return 'off'
    if (typeof convOrFriendOrRoomId === 'object') {
      const keys = getContactKeys(convOrFriendOrRoomId)
      for (const k of keys) {
        if (disappearingSettings[k]) return disappearingSettings[k]
      }
      if (convOrFriendOrRoomId.friend_id && disappearingSettings[String(convOrFriendOrRoomId.friend_id)]) {
        return disappearingSettings[String(convOrFriendOrRoomId.friend_id)]
      }
      if (convOrFriendOrRoomId.id && disappearingSettings[String(convOrFriendOrRoomId.id)]) {
        return disappearingSettings[String(convOrFriendOrRoomId.id)]
      }
      return 'off'
    }
    const str = String(convOrFriendOrRoomId)
    if (disappearingSettings[str]) return disappearingSettings[str]
    if (activeConversation) {
      const keys = getContactKeys(activeConversation)
      if (keys.includes(str) || String(activeRoomId) === str || String(activeConversation.id) === str) {
        for (const k of keys) {
          if (disappearingSettings[k]) return disappearingSettings[k]
        }
      }
    }
    return 'off'
  }, [disappearingSettings, getContactKeys, activeConversation, activeRoomId])

  // Baseline resolver: mirrors getDisappearingMode's key precedence and returns
  // when the mode was enabled for this contact (0 = unknown / legacy setting).
  const getDisappearingBaseline = useCallback((convOrFriendOrRoomId) => {
    if (!convOrFriendOrRoomId) return 0
    const pick = (keys) => {
      for (const k of keys) {
        const b = disappearingBaselines[k]
        if (b && typeof b.at === 'number') return b.at
      }
      return 0
    }
    if (typeof convOrFriendOrRoomId === 'object') {
      const keys = getContactKeys(convOrFriendOrRoomId)
      const extra = []
      if (convOrFriendOrRoomId.friend_id && !keys.includes(String(convOrFriendOrRoomId.friend_id))) extra.push(String(convOrFriendOrRoomId.friend_id))
      if (convOrFriendOrRoomId.id && !keys.includes(String(convOrFriendOrRoomId.id))) extra.push(String(convOrFriendOrRoomId.id))
      return pick([...keys, ...extra])
    }
    const str = String(convOrFriendOrRoomId)
    const direct = disappearingBaselines[str]
    if (direct && typeof direct.at === 'number') return direct.at
    if (activeConversation) {
      const keys = getContactKeys(activeConversation)
      if (keys.includes(str) || String(activeRoomId) === str || String(activeConversation.id) === str) {
        return pick(keys)
      }
    }
    return 0
  }, [disappearingBaselines, getContactKeys, activeConversation, activeRoomId])

  const currentDisappearingMode = useMemo(() => {
    if (activeConversation) return getDisappearingMode(activeConversation)
    if (activeRoomId) return getDisappearingMode(activeRoomId)
    return 'off'
  }, [activeConversation, activeRoomId, getDisappearingMode])

  // When the active room's disappearing mode was enabled (0 = unknown/legacy).
  const currentDisappearingBaseline = useMemo(() => {
    const anchor = activeConversation || activeRoomId
    if (!anchor) return 0
    return getDisappearingBaseline(anchor)
  }, [activeConversation, activeRoomId, getDisappearingBaseline])

  const setRoomDisappearingMode = useCallback((targetConvOrFriendOrRoomId, mode) => {
    let conv = null
    let fallbackId = null
    if (typeof targetConvOrFriendOrRoomId === 'object' && targetConvOrFriendOrRoomId !== null) {
      conv = targetConvOrFriendOrRoomId
    } else if (typeof targetConvOrFriendOrRoomId === 'string' || typeof targetConvOrFriendOrRoomId === 'number') {
      fallbackId = String(targetConvOrFriendOrRoomId)
      if (activeConversation && (String(activeConversation.id) === fallbackId || String(activeRoomId) === fallbackId)) {
        conv = activeConversation
      }
    } else if (activeConversation) {
      conv = activeConversation
    }

    const keys = conv ? getContactKeys(conv) : (fallbackId ? [fallbackId] : [])
    if (conv?.friend_id && !keys.includes(String(conv.friend_id))) keys.push(String(conv.friend_id))
    if (fallbackId && !keys.includes(fallbackId)) keys.push(fallbackId)
    if (activeRoomId && conv && activeConversation && conv === activeConversation && !keys.includes(String(activeRoomId))) {
      keys.push(String(activeRoomId))
    }
    if (keys.length === 0) return

    triggerHaptic('medium')
    const nowMs = Date.now()
    setDisappearingSettings((prev) => {
      const next = { ...prev }
      for (const k of keys) {
        if (mode === 'off') {
          delete next[k]
        } else {
          next[k] = mode
        }
      }
      try {
        localStorage.setItem('jdlx_chat_disappearing_settings', JSON.stringify(next))
      } catch {}
      return next
    })

    // Stamp when the mode was enabled for these keys — the auto-delete engine
    // only reaps messages created after this moment, so enabling (or switching)
    // a mode never retroactively destroys the existing conversation history.
    setDisappearingBaselines((prev) => {
      const next = { ...prev }
      for (const k of keys) {
        if (mode === 'off') {
          delete next[k]
        } else {
          next[k] = { mode, at: nowMs }
        }
      }
      try {
        localStorage.setItem('jdlx_chat_disappearing_baselines', JSON.stringify(next))
      } catch {}
      return next
    })

    const opt = DISAPPEARING_OPTIONS.find((o) => o.id === mode)
    const targetName = conv ? getContactDisplayName(conv) : 'this chat'
    toast.success(`Auto-delete for ${targetName}: ${opt ? opt.label : mode}`)
  }, [activeConversation, activeRoomId, getContactKeys, getContactDisplayName])

  // Friends Bar Custom Settings & Sorting State
  const [friendsSortMode, setFriendsSortMode] = useState('online')
  const [showFriendsMenu, setShowFriendsMenu] = useState(false)
  const friendsMenuRef = useRef(null)

  // Friend Quick Actions Bottom Sheet (Mobile Tap & Hold / 3-Dot)
  const [friendQuickActionsTarget, setFriendQuickActionsTarget] = useState(null)
  const touchTimerRef = useRef(null)
  const friendTouchOriginRef = useRef({ x: 0, y: 0 })
  const isLongPressTriggeredRef = useRef(false)

  const handleFriendTouchStart = useCallback((fr, e) => {
    isLongPressTriggeredRef.current = false
    const t = e?.touches?.[0]
    friendTouchOriginRef.current = t ? { x: t.clientX, y: t.clientY } : { x: 0, y: 0 }
    if (touchTimerRef.current) clearTimeout(touchTimerRef.current)
    touchTimerRef.current = setTimeout(() => {
      isLongPressTriggeredRef.current = true
      triggerHaptic('heavy')
      setFriendQuickActionsTarget(fr)
    }, 480)
  }, [])

  const handleFriendTouchEnd = useCallback((e) => {
    if (touchTimerRef.current) {
      clearTimeout(touchTimerRef.current)
      touchTimerRef.current = null
    }
    if (isLongPressTriggeredRef.current) {
      if (e?.cancelable) e.preventDefault()
      e?.stopPropagation()
      setTimeout(() => {
        isLongPressTriggeredRef.current = false
      }, 140)
    }
  }, [])

  const handleFriendTouchMove = useCallback((e) => {
    if (!touchTimerRef.current) return
    const t = e?.touches?.[0]
    if (t) {
      const dx = t.clientX - friendTouchOriginRef.current.x
      const dy = t.clientY - friendTouchOriginRef.current.y
      if (Math.hypot(dx, dy) <= 10) return
    }
    clearTimeout(touchTimerRef.current)
    touchTimerRef.current = null
  }, [])

  // Clean up any pending touch timer on unmount
  useEffect(() => () => {
    if (touchTimerRef.current) {
      clearTimeout(touchTimerRef.current)
      touchTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!showFriendsMenu) return
    const handleOutside = (e) => {
      if (friendsMenuRef.current && !friendsMenuRef.current.contains(e.target)) {
        setShowFriendsMenu(false)
      }
    }
    document.addEventListener('pointerdown', handleOutside)
    return () => document.removeEventListener('pointerdown', handleOutside)
  }, [showFriendsMenu])

  const getConversationForFriend = useCallback((fr) => {
    if (!fr) return null
    const friendId = fr.friend_id || fr.id
    return (conversations || []).find((c) =>
      (friendId && (sameId(c.other_user?.id, friendId) || sameId(c.user_two_id, friendId) || sameId(c.contact_id, friendId))) ||
      (fr.username && c.contact_username && c.contact_username.toLowerCase() === fr.username.toLowerCase())
    ) || null
  }, [conversations])

  const sortedFriends = useMemo(() => {
    if (!friends || !friends.length) return []
    const list = [...friends]
    if (friendsSortMode === 'online') {
      return list.sort((a, b) => {
        const aOnline = Boolean(
          a.is_online || 
          (activeConversation && (sameId(a.friend_id, activeConversation.other_user?.id) || sameId(a.friend_id, activeConversation.contact_id)) && isContactOnline)
        )
        const bOnline = Boolean(
          b.is_online || 
          (activeConversation && (sameId(b.friend_id, activeConversation.other_user?.id) || sameId(b.friend_id, activeConversation.contact_id)) && isContactOnline)
        )
        if (aOnline !== bOnline) return aOnline ? -1 : 1
        const aName = getContactDisplayName(a) || a.name || a.username || ''
        const bName = getContactDisplayName(b) || b.name || b.username || ''
        return aName.localeCompare(bName)
      })
    }
    if (friendsSortMode === 'alphabetical') {
      return list.sort((a, b) => {
        const aName = getContactDisplayName(a) || a.name || a.username || ''
        const bName = getContactDisplayName(b) || b.name || b.username || ''
        return aName.localeCompare(bName)
      })
    }
    return list
  }, [friends, friendsSortMode, activeConversation, isContactOnline, getContactDisplayName])

  const filteredSortedFriends = useMemo(() => {
    if (!sortedFriends.length) return []
    const q = conversationFilter.trim().toLowerCase()
    if (!q) return sortedFriends
    return sortedFriends.filter((fr) => {
      const display = (getContactDisplayName(fr) || '').toLowerCase()
      const name = (fr.name || '').toLowerCase()
      const uname = (fr.username || '').toLowerCase()
      return display.includes(q) || name.includes(q) || uname.includes(q)
    })
  }, [sortedFriends, conversationFilter, getContactDisplayName])

  const getFriendForConversation = useCallback((conv) => {
    if (!conv || conv.is_group) return null
    const peerId = conv.other_user?.id || conv.user_two_id || conv.contact_id
    const uname = (conv.contact_username || conv.other_user?.username || '').toLowerCase()
    const match = (friends || []).find((f) =>
      (peerId && sameId(f.friend_id, peerId)) ||
      (uname && f.username && f.username.toLowerCase() === uname)
    )
    if (match) return match
    if (!peerId) return null
    return {
      friend_id: peerId,
      id: peerId,
      name: conv.contact_name || conv.other_user?.name || uname || 'Friend',
      username: conv.contact_username || conv.other_user?.username || '',
      profile_image: conv.contact_avatar || conv.other_user?.profile_image || '',
      is_online: Boolean(conv.contact_online || conv.other_user?.is_online),
    }
  }, [friends])

  const statusBundles = useMemo(() => {
    const list = []
    if (Array.isArray(myStatuses) && myStatuses.length > 0) {
      list.push({
        user_id: chatUser?.id,
        name: chatUser?.name || 'My Status',
        username: chatUser?.username || '',
        avatar: chatUser?.profile_image || chatUser?.avatar || '',
        isMe: true,
        statuses: myStatuses,
        unseen_count: 0,
        total_count: myStatuses.length,
      })
    }
    for (const fb of friendStatuses || []) {
      if (Array.isArray(fb?.statuses) && fb.statuses.length > 0) {
        list.push({ ...fb, isMe: false })
      }
    }
    return list
  }, [myStatuses, friendStatuses, chatUser])

  // Auto-Delete (timer) Engine
  useEffect(() => {
    if (!activeRoomId || !currentDisappearingMode || currentDisappearingMode === 'off') return

    // Only messages CREATED AFTER the mode was enabled may disappear. For a
    // legacy setting saved before baselines existed, treat the moment this
    // effect first runs as the baseline (safe: existing history is preserved,
    // only future messages become subject to deletion).
    const legacyBaselineMs = Date.now()
    const baselineMs = currentDisappearingBaseline > 0 ? currentDisappearingBaseline : legacyBaselineMs

    // Migrate legacy settings (saved before baselines existed): stamp a one-time
    // baseline so this setting only affects messages from now on, instead of
    // re-wiping history on every app start.
    if (currentDisappearingBaseline <= 0) {
      const conv = activeConversation
      const keys = conv ? getContactKeys(conv) : []
      if (conv?.friend_id && !keys.includes(String(conv.friend_id))) keys.push(String(conv.friend_id))
      if (conv?.id && !keys.includes(String(conv.id))) keys.push(String(conv.id))
      if (activeRoomId && !keys.includes(String(activeRoomId))) keys.push(String(activeRoomId))
      if (keys.length > 0) {
        setDisappearingBaselines((prev) => {
          const next = { ...prev }
          for (const k of keys) {
            if (!next[k]) next[k] = { mode: currentDisappearingMode, at: legacyBaselineMs }
          }
          try {
            localStorage.setItem('jdlx_chat_disappearing_baselines', JSON.stringify(next))
          } catch {}
          return next
        })
      }
    }

    const interval = setInterval(() => {
      const now = Date.now()
      const currentMessages = messages || []

      // Time-based expiration (5m, 1h, 24h, 7d, 90d)
      const opt = DISAPPEARING_OPTIONS.find((o) => o.id === currentDisappearingMode)
      if (!opt || !opt.ms) return

      currentMessages.forEach((m) => {
        if (!m || (typeof m.id === 'number' && m.id < 0) || m.deleted || m.message_type === 'deleted' || !m.created_at) return
        const createdMs = new Date(m.created_at).getTime()
        if (!createdMs || createdMs < baselineMs) return
        if (now - createdMs >= opt.ms) {
          const isUser = sameId(m.user_id, chatUser?.id) || (m.sender_type === 'user' && m.username === chatUser?.username)
          deleteMessage(m.id, isUser ? 'everyone' : 'me')
        }
      })
    }, 1500)

    return () => clearInterval(interval)
  }, [activeRoomId, currentDisappearingMode, currentDisappearingBaseline, messages, chatUser?.id, chatUser?.username, deleteMessage, activeConversation, getContactKeys])

  // ── SEND & RECEIVE STATUS TICKS (Single tick = Sent, Double tick = Delivered, Highlighted = Seen) ──
  const renderMessageStatusTicks = useCallback((targetMsg, { isFloatingDark = false, isAlbum = false, albumMessages = [], onRetry = null } = {}) => {
    if (!targetMsg) return null

    // 1. Sending / Uploading in-progress state
    const isPending = isAlbum 
      ? albumMessages.some((pm) => pm._pending || pm._uploading) 
      : Boolean(targetMsg._pending || targetMsg._uploading)
    if (isPending) {
      return (
        <span key="pending" className="inline-flex items-center ml-0.5 select-none pointer-events-none" title="Sending…">
          <span className={`w-3 h-3 border-2 border-t-transparent rounded-full animate-spin ${
            isFloatingDark ? 'border-white/80' : 'border-current opacity-70'
          }`} />
        </span>
      )
    }

    // 2. Failed state
    const isFailed = isAlbum 
      ? albumMessages.some((pm) => pm._failed || pm._uploadFailed) 
      : Boolean(targetMsg._failed || targetMsg._uploadFailed)
    if (isFailed) {
      if (onRetry) {
        return (
          <button
            key="failed-retry"
            type="button"
            onClick={(e) => { e.stopPropagation(); onRetry(targetMsg); }}
            className={`inline-flex items-center gap-1 text-[9.5px] font-black px-2 py-0.5 rounded-full hover:scale-105 active:scale-95 transition cursor-pointer shadow-xs ml-0.5 ${
              isFloatingDark
                ? 'text-white bg-rose-500 hover:bg-rose-400'
                : 'text-rose-950 bg-rose-200/95 hover:bg-rose-300'
            }`}
            title="Send failed. Tap to retry."
          >
            <span>Retry</span>
            <RotateCcw className="w-2.5 h-2.5" />
          </button>
        )
      }
      return (
        <span key="failed" className="inline-flex items-center ml-0.5 select-none" title="Failed to send">
          <span className="text-rose-500 font-black text-xs">!</span>
        </span>
      )
    }

    // 3. Sent / Delivered / Seen states
    const msgId = Number(targetMsg.id) || 0
    const isRead = !ghostSettings?.hide_read_receipts && Boolean(
      (peerLastReadId && peerLastReadId >= msgId) || 
      targetMsg.is_read
    )
    const isPeerOnline = !ghostSettings?.hide_online_status && Boolean(
      isContactOnline ||
      peerOnline || 
      activeConversation?.contact_online || 
      activeConversation?.other_user?.is_online
    )
    const isDelivered = Boolean(
      isRead || 
      (peerLastDeliveredId && peerLastDeliveredId >= msgId) || 
      targetMsg.is_delivered || 
      isPeerOnline
    )

    // A) Seen / Read -> Double tick highlighted (Vivid Sky Blue / Cyan)
    if (isRead) {
      return (
        <span 
          key="read"
          title="Seen" 
          className="inline-flex items-center ml-0.5 select-none animate-tick-pop"
        >
          {isFloatingDark ? (
            <CheckCheck className="w-3.5 h-3.5 text-sky-400 drop-shadow-sm stroke-[2.4]" />
          ) : (
            <CheckCheck className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 stroke-[2.4] drop-shadow-xs" />
          )}
        </span>
      )
    }

    // B) Delivered / Received by user's device -> Double tick (Neutral Gray / White)
    if (isDelivered) {
      return (
        <span 
          key="delivered"
          title="Delivered" 
          className="inline-flex items-center ml-0.5 select-none animate-tick-pop"
        >
          {isFloatingDark ? (
            <CheckCheck className="w-3.5 h-3.5 text-white/70 stroke-[2]" />
          ) : (
            <CheckCheck className="w-3.5 h-3.5 text-[#09090b]/55 dark:text-white/60 stroke-[2]" />
          )}
        </span>
      )
    }

    // C) Sent to server only (Recipient offline / waiting for delivery) -> Single tick
    return (
      <span 
        key="sent"
        title="Sent" 
        className="inline-flex items-center ml-0.5 select-none animate-tick-pop"
      >
        {isFloatingDark ? (
          <Check className="w-3.5 h-3.5 text-white/70 stroke-[2]" />
        ) : (
          <Check className="w-3.5 h-3.5 text-[#09090b]/50 dark:text-white/50 stroke-[2]" />
        )}
      </span>
    )
  }, [peerLastReadId, peerLastDeliveredId, peerOnline, activeConversation?.contact_online, activeConversation?.other_user?.is_online, ghostSettings?.hide_read_receipts, ghostSettings?.hide_online_status])

  // ── MUTE NOTIFICATIONS STATE & DURATION ENGINE (Item 2.6) ──
  const [showMuteModal, setShowMuteModal] = useState(false)
  const [selectedMuteDuration, setSelectedMuteDuration] = useState('8h')
  const [mutedRooms, setMutedRooms] = useState(() => {
    try {
      const savedV2 = localStorage.getItem('jdlx_chat_muted_rooms_v2')
      if (savedV2) return JSON.parse(savedV2)
      const savedV1 = localStorage.getItem('jdlx_chat_muted_rooms')
      if (savedV1) {
        const arr = JSON.parse(savedV1)
        if (Array.isArray(arr)) {
          const migrated = {}
          arr.forEach((id) => {
            migrated[id] = { until: 'always', label: 'Always', durationId: 'always', mutedAt: new Date().toISOString() }
          })
          return migrated
        }
      }
      return {}
    } catch {
      return {}
    }
  })

  const isRoomMuted = useCallback((roomId) => {
    if (!roomId) return false
    const entry = mutedRooms[roomId]
    if (!entry) return false
    if (entry.until === 'always') return true
    if (typeof entry.until === 'number') {
      return Date.now() < entry.until
    }
    return Boolean(entry)
  }, [mutedRooms])

  const getMuteRemainingLabel = useCallback((roomId) => {
    if (!roomId) return ''
    const entry = mutedRooms[roomId]
    if (!entry) return ''
    if (entry.until === 'always') return 'Always'
    if (typeof entry.until === 'number') {
      const remainingMs = entry.until - Date.now()
      if (remainingMs <= 0) return 'Expired'
      const hours = Math.ceil(remainingMs / (1000 * 60 * 60))
      if (hours < 24) return `${hours}h left`
      const days = Math.ceil(hours / 24)
      return `${days}d left`
    }
    return 'Muted'
  }, [mutedRooms])

  const muteRoomWithDuration = useCallback((roomId, durationId) => {
    if (!roomId) return
    triggerHaptic('medium')
    const opt = MUTE_DURATIONS.find((d) => d.id === durationId) || MUTE_DURATIONS[0]
    const now = Date.now()
    const until = opt.durationMs ? now + opt.durationMs : 'always'
    
    setMutedRooms((prev) => {
      const next = {
        ...prev,
        [roomId]: {
          until,
          label: opt.label,
          durationId: opt.id,
          mutedAt: new Date().toISOString()
        }
      }
      try {
        localStorage.setItem('jdlx_chat_muted_rooms_v2', JSON.stringify(next))
      } catch {}
      return next
    })

    toast.success(`Notifications muted: ${opt.label}`, {
      icon: '🔕'
    })
  }, [])

  const unmuteRoom = useCallback((roomId) => {
    if (!roomId) return
    triggerHaptic('light')
    setMutedRooms((prev) => {
      const next = { ...prev }
      delete next[roomId]
      try {
        localStorage.setItem('jdlx_chat_muted_rooms_v2', JSON.stringify(next))
      } catch {}
      return next
    })
    toast.success('Notifications unmuted for this chat', {
      icon: '🔔'
    })
  }, [])

  const toggleMuteRoom = useCallback((roomId) => {
    if (!roomId) return
    if (isRoomMuted(roomId)) {
      unmuteRoom(roomId)
    } else {
      setSelectedMuteDuration('8h')
      setShowMuteModal(true)
    }
  }, [isRoomMuted, unmuteRoom])

  // Prune expired mutes periodically
  useEffect(() => {
    const now = Date.now()
    let hasExpired = false
    const cleaned = { ...mutedRooms }
    Object.entries(cleaned).forEach(([id, entry]) => {
      if (entry && typeof entry.until === 'number' && entry.until <= now) {
        delete cleaned[id]
        hasExpired = true
      }
    })
    if (hasExpired) {
      setMutedRooms(cleaned)
      try {
        localStorage.setItem('jdlx_chat_muted_rooms_v2', JSON.stringify(cleaned))
      } catch {}
    }
  }, [mutedRooms])
  const [deferredPrompt, setDeferredPrompt] = useState(null)
  const [showPwaInstallModal, setShowPwaInstallModal] = useState(false)
  const [isPwaInstalled, setIsPwaInstalled] = useState(false)
  const [selectedPreviewImage, setSelectedPreviewImage] = useState(null)
  const [previewImageFailed, setPreviewImageFailed] = useState(false)
  const [isClosingPreview, setIsClosingPreview] = useState(false)
  const isClosingPreviewRef = useRef(false)
  const [previewImages, setPreviewImages] = useState([])
  const [previewIndex, setPreviewIndex] = useState(0)
  const [previewZoom, setPreviewZoom] = useState(1)
  const [previewRotation, setPreviewRotation] = useState(0)
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 })
  const [isFullscreen, setIsFullscreen] = useState(false)
  const isPanningRef = useRef(false)
  const panStartRef = useRef({ x: 0, y: 0 })
  const touchDistRef = useRef(null)
  const swipeTouchStartRef = useRef({ x: 0, y: 0 })

  // ── PRE-SEND IMAGE PREVIEW & CAPTION MODAL STATE (WhatsApp Standard) ──
  const [imageSendModal, setImageSendModal] = useState(null)
  const addMoreImagesInputRef = useRef(null)

  // ── DESKTOP DRAG & DROP AND CLIPBOARD PASTE STATE (Item 4) ──
  const [isDraggingOver, setIsDraggingOver] = useState(false)
  const dragCounterRef = useRef(0)

  // ── EDITABLE PROFILE & LUXURY SETTINGS STATE ──
  const [profileTab, setProfileTab] = useState('profile') // 'profile' | 'settings' | 'security'
  const [editName, setEditName] = useState('')
  const [editUsername, setEditUsername] = useState('')
  const [usernameError, setUsernameError] = useState('')
  const [editBio, setEditBio] = useState('')
  const [editGender, setEditGender] = useState('prefer_not_to_say')
  const [isSavingProfile, setIsSavingProfile] = useState(false)
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false)
  const avatarFileInputRef = useRef(null)

  // Chat Preferences
  const [enterToSend, setEnterToSend] = useState(() => {
    try {
      const val = localStorage.getItem('jdlx_chat_enter_send')
      return val === null ? true : val === 'true'
    } catch {
      return true
    }
  })
  const [chatSounds, setChatSounds] = useState(() => {
    try {
      const val = localStorage.getItem('jdlx_chat_sound')
      return val === null ? true : val === 'true'
    } catch {
      return true
    }
  })
  const [showDoodle, setShowDoodle] = useState(() => {
    try {
      const val = localStorage.getItem('jdlx_chat_doodle')
      return val === null ? true : val === 'true'
    } catch {
      return true
    }
  })
  const [screenSecurity, setScreenSecurity] = useState(() => isScreenSecurityEnabled())
  const [stealthMode, setStealthMode] = useState(() => isStealthModeEnabled())
  const { showShield } = useScreenProtectionState()

  useEffect(() => {
    const handleStealthChange = (e) => {
      setStealthMode(Boolean(e.detail?.enabled))
    }
    window.addEventListener('jdlx_stealth_mode_changed', handleStealthChange)
    return () => window.removeEventListener('jdlx_stealth_mode_changed', handleStealthChange)
  }, [])

  // Chimes, ringtone and call tones all live in the shared sounds module: one
  // AudioContext for the whole app and one preference behind the toggle.
  const playChatSound = useCallback(() => playSound('receive'), [])

  // Prefill editable fields when Profile drawer opens
  useEffect(() => {
    if (!showProfileDrawer || !chatUser) return
    setEditName(chatUser.name || '')
    setEditUsername(chatUser.username || '')
    setEditBio(chatUser.bio || 'Hey there! I am using JDLX Chat')
    setEditGender(chatUser.gender || 'prefer_not_to_say')
    if (isCapacitorNative()) {
      getAppPermissionsStatus().then(setAppPermissions).catch(() => {})
    }
  }, [showProfileDrawer, chatUser])

  // Reset contact rename & note draft states when modal closes
  useEffect(() => {
    if (!showContactInfoModal) {
      setIsEditingNickname(false)
      setIsEditingNote(false)
    }
  }, [showContactInfoModal])

  const handleToggleEnterToSend = (enabled) => {
    setEnterToSend(enabled)
    try { localStorage.setItem('jdlx_chat_enter_send', String(enabled)) } catch {}
  }

  const handleToggleChatSounds = (enabled) => {
    setChatSounds(enabled)
    setSoundEnabled(enabled)
    try { localStorage.setItem('jdlx_chat_sound', String(enabled)) } catch {}
    // Preview the chime on enable (also unlocks the AudioContext on iOS).
    if (enabled) playSound('receive')
  }

  const handleToggleDoodle = (enabled) => {
    setShowDoodle(enabled)
    try { localStorage.setItem('jdlx_chat_doodle', String(enabled)) } catch {}
  }

  const handleToggleScreenSecurity = (enabled) => {
    setScreenSecurity(enabled)
    setScreenSecurityEnabled(enabled)
    triggerHaptic('light')
    toast(enabled ? '🔒 Screenshot Protection Active' : '🔓 Screenshot Protection Disabled', {
      icon: enabled ? '🛡️' : '⚠️',
      duration: 2500,
      style: {
        background: '#18181b',
        color: '#facc15',
        border: '1px solid rgba(250, 204, 21, 0.4)',
        fontWeight: '600',
        fontSize: '12px',
      }
    })
  }

  // Screenshot & Screen Capture Protection across sensitive areas:
  // 1. Entire Chat workspace on Desktop & Mobile
  useScreenProtection('chat_app', Boolean(screenSecurity))
  // 2. Chat Conversation active room
  useScreenProtection('chat', Boolean((activeConversation || activeRoomId) && screenSecurity))
  // 3. Profile & Settings Drawer
  useScreenProtection('profile', Boolean(showProfileDrawer && screenSecurity))
  // 4. Friend / Contact Info Modal
  useScreenProtection('contact_profile', Boolean(showContactInfoModal && screenSecurity))
  // 5. Media & Avatar Lightbox
  const [downloadingPreview, setDownloadingPreview] = useState(false)
  useScreenProtection('lightbox', Boolean(selectedPreviewImage && screenSecurity))

  const handleAvatarSelect = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toast.error('Please choose a valid image file (PNG, JPG, WebP)')
      return
    }
    if (file.size > 15 * 1024 * 1024) {
      toast.error('Image size must be under 15MB')
      return
    }
    setIsUploadingAvatar(true)
    try {
      const compressedAvatar = await compressAvatarImage(file)
      const res = await uploadProfileAvatar(compressedAvatar)
      if (res.success) {
        toast.success('Profile avatar updated successfully!')
      } else {
        toast.error(res.error || 'Failed to upload avatar')
      }
    } catch (err) {
      toast.error(err.message || 'Error uploading avatar')
    } finally {
      setIsUploadingAvatar(false)
      if (avatarFileInputRef.current) avatarFileInputRef.current.value = ''
    }
  }

  const handleSaveProfile = async (e) => {
    e?.preventDefault?.()
    if (!editName.trim()) {
      toast.error('Full Name cannot be empty')
      return
    }
    setIsSavingProfile(true)
    try {
      const res = await updateChatProfile({
        name: editName.trim(),
        username: editUsername.trim() || '',
        bio: editBio.trim(),
        gender: editGender
      })
      if (res.success) {
        toast.success('Profile updated successfully!')
      } else {
        toast.error(res.error || 'Failed to update profile')
      }
    } catch (err) {
      toast.error(err.message || 'Error updating profile')
    } finally {
      setIsSavingProfile(false)
    }
  }

  const handleCopyPublicKey = async () => {
    const key = String(identityPublicKey || chatUser?.public_key || '') || 'No ECDH public key found'
    const copied = await copyTextToClipboard(key)
    if (copied) toast.success('Device fingerprint copied to clipboard!')
    else toast.error('Could not copy to clipboard')
  }

  const handleClearCache = async () => {
    try {
      if ('caches' in window) {
        const keys = await caches.keys()
        await Promise.all(keys.map((k) => caches.delete(k)))
      }
      toast.success('Local cache cleared! Reloading...')
      setTimeout(() => window.location.reload(), 600)
    } catch (err) {
      toast.error('Failed to clear local cache')
    }
  }

  const toggleFullscreen = useCallback(() => {
    try {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {})
      } else {
        document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {})
      }
    } catch {}
  }, [])

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [])

  const openLightbox = useCallback((url, imagesList = [], initialIndex = 0) => {
    isClosingPreviewRef.current = false
    setIsClosingPreview(false)
    const list = imagesList && imagesList.length > 0
      ? imagesList
      : [{ url, id: 'single', caption: '' }]
    const validIndex = initialIndex >= 0 && initialIndex < list.length ? initialIndex : 0
    setPreviewImages(list)
    setPreviewIndex(validIndex)
    setPreviewImageFailed(false)
    setSelectedPreviewImage(url || list[validIndex]?.url)
    setPreviewZoom(1)
    setPreviewRotation(0)
    setPanOffset({ x: 0, y: 0 })
  }, [])

  const handleClosePreview = useCallback(() => {
    if (isClosingPreviewRef.current) return
    isClosingPreviewRef.current = true
    setIsClosingPreview(true)
    setTimeout(() => {
      setSelectedPreviewImage(null)
      setPreviewImageFailed(false)
      setPreviewImages([])
      setPreviewIndex(0)
      setPreviewZoom(1)
      setPreviewRotation(0)
      setPanOffset({ x: 0, y: 0 })
      setIsClosingPreview(false)
      isClosingPreviewRef.current = false
      if (document.fullscreenElement) {
        try { document.exitFullscreen().catch(() => {}) } catch {}
      }
    }, 250)
  }, [])

  // Mirror the lightbox state in refs so navigation never has to call a setter
  // from inside another setter's updater (React may run those twice in
  // StrictMode and the nested update can point at a stale list/index).
  const previewImagesRef = useRef(previewImages)
  const previewIndexRef = useRef(previewIndex)
  useEffect(() => { previewImagesRef.current = previewImages }, [previewImages])
  useEffect(() => { previewIndexRef.current = previewIndex }, [previewIndex])

  const showPreviewAt = useCallback((nextIndex) => {
    const list = previewImagesRef.current
    if (!list || nextIndex < 0 || nextIndex >= list.length) return
    previewIndexRef.current = nextIndex
    setPreviewIndex(nextIndex)
    setPreviewImageFailed(false)
    setSelectedPreviewImage(list[nextIndex]?.url)
    setPreviewZoom(1)
    setPreviewRotation(0)
    setPanOffset({ x: 0, y: 0 })
  }, [])

  const handleNextPreview = useCallback(() => {
    const list = previewImagesRef.current
    if (!list || list.length <= 1) return
    showPreviewAt((previewIndexRef.current + 1) % list.length)
  }, [showPreviewAt])

  const handlePrevPreview = useCallback(() => {
    const list = previewImagesRef.current
    if (!list || list.length <= 1) return
    showPreviewAt((previewIndexRef.current - 1 + list.length) % list.length)
  }, [showPreviewAt])

  const handleJumpToPreview = useCallback((idx) => {
    showPreviewAt(idx)
  }, [showPreviewAt])

  const handleDownloadMedia = useCallback(async (url, customName = '', fallbackPrefix = 'JDLX_Photo') => {
    if (!url) return
    setDownloadingPreview(true)
    const isGenericPhoto = !customName && fallbackPrefix === 'JDLX_Photo'
    const toastId = toast.loading(isGenericPhoto ? 'Downloading photo...' : 'Downloading file...')
    try {
      const result = await downloadMediaUrl({ url, customName, fallbackPrefix })
      if (result?.ok) {
        const successText = isCapacitorNative()
          ? (result.method === 'capacitor_browser' ? 'Download started!' : 'Saved to Downloads!')
          : (isGenericPhoto ? 'Photo downloaded!' : 'File downloaded!')
        toast.success(successText, { id: toastId })
      } else if (result?.cancelled) {
        toast.dismiss(toastId)
      } else {
        toast.error(result?.error || 'Could not download file', { id: toastId })
      }
    } catch (err) {
      console.warn('Download error:', err)
      toast.error('Could not download file', { id: toastId })
    } finally {
      setDownloadingPreview(false)
    }
  }, [])

  const handleCopyMedia = useCallback(async (url) => {
    if (!url) return
    const candidates = buildDownloadFetchCandidates(url, mediaProxyUrl(url))
    try {
      if (navigator.clipboard && window.ClipboardItem) {
        let fetchedBlob = null
        for (const candidate of candidates) {
          try {
            const isLocal = /^(blob|data):/i.test(candidate)
            const res = await fetch(candidate, isLocal ? undefined : { mode: 'cors', credentials: 'omit' })
            if (!res.ok) continue
            const ct = res.headers?.get?.('content-type') || ''
            const b = await res.blob()
            if (isValidDownloadedBlob(b, ct)) {
              fetchedBlob = b
              break
            }
          } catch {}
        }
        if (fetchedBlob) {
          let clipboardBlob = fetchedBlob
          // ClipboardItem in desktop browsers reliably accepts image/png.
          if (fetchedBlob.type && fetchedBlob.type !== 'image/png' && fetchedBlob.type.startsWith('image/')) {
            try {
              const objUrl = URL.createObjectURL(fetchedBlob)
              try {
                const img = await new Promise((resolve, reject) => {
                  const el = new window.Image()
                  el.onload = () => resolve(el)
                  el.onerror = reject
                  el.src = objUrl
                })
                const canvas = document.createElement('canvas')
                canvas.width = img.naturalWidth || img.width
                canvas.height = img.naturalHeight || img.height
                const ctx = canvas.getContext('2d')
                ctx?.drawImage(img, 0, 0)
                const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
                if (pngBlob) clipboardBlob = pngBlob
              } finally {
                URL.revokeObjectURL(objUrl)
              }
            } catch {
              /* fall back to original blob type */
            }
          }
          await navigator.clipboard.write([
            new ClipboardItem({ [clipboardBlob.type || 'image/png']: clipboardBlob })
          ])
          toast.success('Image copied to clipboard!')
          return
        }
      }
      const copied = await copyTextToClipboard(url)
      if (copied) toast.success('Image link copied!')
      else toast.error('Could not copy image')
    } catch {
      const copied = await copyTextToClipboard(url)
      if (copied) toast.success('Image link copied!')
      else toast.error('Could not copy image')
    }
  }, [])

  // Lightbox keyboard controls: ESC, Arrows, +, -, 0, R, F, D, C
  useEffect(() => {
    if (!selectedPreviewImage) return undefined
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        handleClosePreview()
      } else if (e.key === 'ArrowRight') {
        handleNextPreview()
      } else if (e.key === 'ArrowLeft') {
        handlePrevPreview()
      } else if (e.key === '+' || e.key === '=') {
        setPreviewZoom((z) => Math.min(3.5, +(z + 0.5).toFixed(1)))
      } else if (e.key === '-') {
        setPreviewZoom((z) => {
          const next = Math.max(1, +(z - 0.5).toFixed(1))
          if (next === 1) setPanOffset({ x: 0, y: 0 })
          return next
        })
      } else if (e.key === '0') {
        setPreviewZoom(1)
        setPanOffset({ x: 0, y: 0 })
      } else if (e.key === 'r' || e.key === 'R') {
        setPreviewRotation((r) => (r + 90) % 360)
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen()
      } else if (e.key === 'd' || e.key === 'D') {
        handleDownloadMedia(selectedPreviewImage)
      } else if (e.key === 'c' || e.key === 'C') {
        handleCopyMedia(selectedPreviewImage)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [selectedPreviewImage, handleClosePreview, handleNextPreview, handlePrevPreview, toggleFullscreen, handleDownloadMedia, handleCopyMedia])

  const [showMenu, setShowMenu] = useState(false)
  const [showReportModal, setShowReportModal] = useState(false)
  const [reportReason, setReportReason] = useState('spam')
  const [reportDetails, setReportDetails] = useState('')
  // Messenger actions: reply/quote, edit and floating per-message action menu (WhatsApp style)
  const [replyTo, setReplyTo] = useState(null)
  const [actionMessage, setActionMessage] = useState(null)
  const [actionMessageAnchor, setActionMessageAnchor] = useState(null)
  const [editingId, setEditingId] = useState(null)
  const [editDraft, setEditDraft] = useState('')

  const handleOpenActionMenu = useCallback((msg, rect = null) => {
    setActionMessage(msg)
    setActionMessageAnchor(rect)
  }, [])

  const handleCloseActionMenu = useCallback(() => {
    setActionMessage(null)
    setActionMessageAnchor(null)
  }, [])

  // Search state inside Add Friend modal
  const [globalSearchQuery, setGlobalSearchQuery] = useState('')
  const [globalSearchResults, setGlobalSearchResults] = useState([])
  const [searchingGlobal, setSearchingGlobal] = useState(false)
  const [requestActionLoading, setRequestActionLoading] = useState(null)

  // Messaging state & unsent drafts per room (persisted across reloads/switches)
  const [inputText, setInputText] = useState('')
  const [drafts, setDrafts] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('jdlx_chat_drafts') || '{}')
    } catch {
      return {}
    }
  })

  // Pinned conversation IDs in sidebar (persisted in localStorage)
  const [pinnedRoomIds, setPinnedRoomIds] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('jdlx_chat_pinned_rooms') || '[]')
    } catch {
      return []
    }
  })

  const togglePinConversation = useCallback((e, roomId) => {
    if (e && typeof e.stopPropagation === 'function') e.stopPropagation()
    setPinnedRoomIds((prev) => {
      const isPinned = prev.some((id) => sameId(id, roomId))
      const next = isPinned ? prev.filter((id) => !sameId(id, roomId)) : [...prev, roomId]
      try {
        localStorage.setItem('jdlx_chat_pinned_rooms', JSON.stringify(next))
      } catch {}
      toast.success(isPinned ? 'Chat unpinned' : 'Chat pinned to top', {
        icon: isPinned ? '📌' : '⭐',
        duration: 2000
      })
      return next
    })
  }, [])

  // Swiped-open conversation row ID (mobile swipe to reveal Pin/Clear)
  const [openSwipeId, setOpenSwipeId] = useState(null)

  // Thumb filter tabs for sidebar ('all' | 'unread' | 'pinned')
  const [conversationTabFilter, setConversationTabFilter] = useState('all')

  // In-app confirmation sheet. window.confirm() blocks the JS thread, looks
  // broken in the installed PWA/TWA, and ignores dark mode + safe areas.
  const [confirmDialog, setConfirmDialog] = useState(null)
  const requestConfirm = useCallback((options) => setConfirmDialog(options), [])

  // ── Group chat state/actions (member list, rename, add/remove, leave) ──
  useEffect(() => {
    if (!showContactInfoModal) {
      setGroupDetails(null)
      setIsEditingGroupName(false)
      setShowAddGroupMembers(false)
      return undefined
    }
    if (!activeConversation?.is_group) return undefined
    let cancelled = false
    setGroupDetails(null)
    setGroupDetailsLoading(true)
    fetchGroupDetails(activeConversation.id).then((res) => {
      if (cancelled) return
      if (res.success) setGroupDetails(res.group)
      else toast.error(res.error || 'Could not load group details')
    }).finally(() => {
      if (!cancelled) setGroupDetailsLoading(false)
    })
    return () => { cancelled = true }
  }, [showContactInfoModal, activeConversation?.id, activeConversation?.is_group, fetchGroupDetails])

  const refreshGroupDetails = useCallback(async (roomId) => {
    const res = await fetchGroupDetails(roomId)
    if (res.success) setGroupDetails(res.group)
    return res
  }, [fetchGroupDetails])

  const groupMemberIdSet = useMemo(() => new Set(
    (groupDetails?.members || []).map((m) => Number(m.id))
  ), [groupDetails])

  const addableGroupFriends = useMemo(() => (
    (friends || []).filter((f) => {
      const id = Number(f.friend_id ?? f.id)
      return Number.isFinite(id) && !groupMemberIdSet.has(id)
    })
  ), [friends, groupMemberIdSet])

  const toggleNewGroupMember = (userId) => {
    const id = Number(userId)
    if (!Number.isFinite(id)) return
    setNewGroupMemberIds((prev) => (
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    ))
  }

  const handleCreateGroup = async () => {
    if (creatingGroup) return
    triggerHaptic('light')
    setCreatingGroup(true)
    const res = await createGroup({ name: newGroupName, memberIds: newGroupMemberIds })
    setCreatingGroup(false)
    if (!res.success) {
      toast.error(res.error || 'Could not create the group')
      return
    }
    toast.success('Group created')
    setShowCreateGroupModal(false)
    setNewGroupName('')
    setNewGroupMemberIds([])
    setMobileView('chat')
  }

  const handleRenameGroup = async () => {
    if (!activeRoomId || groupActionBusy) return
    const title = groupNameDraft.trim()
    if (title.length < 2) {
      toast.error('Group name must be at least 2 characters')
      return
    }
    setGroupActionBusy(true)
    const res = await renameGroup(activeRoomId, title)
    setGroupActionBusy(false)
    if (!res.success) {
      toast.error(res.error || 'Could not rename the group')
      return
    }
    setIsEditingGroupName(false)
    toast.success('Group renamed')
    refreshGroupDetails(activeRoomId)
  }

  const handleAddGroupMembers = async () => {
    if (!activeRoomId || groupActionBusy) return
    if (!addGroupMemberIds.length) {
      toast.error('Select at least one friend to add')
      return
    }
    setGroupActionBusy(true)
    const res = await addGroupMembers(activeRoomId, addGroupMemberIds)
    setGroupActionBusy(false)
    if (!res.success) {
      toast.error(res.error || 'Could not add members')
      return
    }
    setShowAddGroupMembers(false)
    setAddGroupMemberIds([])
    toast.success('Members added')
    refreshGroupDetails(activeRoomId)
  }

  const handleGroupAvatarChange = async (event) => {
    const file = event.target.files?.[0]
    if (!file || !activeRoomId) return
    if (!file.type.startsWith('image/')) {
      toast.error('Please choose a valid image file (PNG, JPG, WebP)')
      return
    }
    if (file.size > 15 * 1024 * 1024) {
      toast.error('Image size must be under 15MB')
      return
    }
    setIsUploadingGroupAvatar(true)
    try {
      const compressedAvatar = await compressAvatarImage(file)
      const res = await uploadGroupAvatar(activeRoomId, compressedAvatar)
      if (res.success) {
        if (res.group) setGroupDetails(res.group)
        else refreshGroupDetails(activeRoomId)
        toast.success('Group picture updated')
      } else {
        toast.error(res.error || 'Failed to upload the group picture')
      }
    } catch (err) {
      toast.error(err.message || 'Error uploading the group picture')
    } finally {
      setIsUploadingGroupAvatar(false)
      if (groupAvatarInputRef.current) groupAvatarInputRef.current.value = ''
    }
  }

  const handleToggleGroupMemberRole = async (member) => {
    if (!activeRoomId || !member?.id || groupActionBusy) return
    const nextRole = (member.role || 'member') === 'admin' ? 'member' : 'admin'
    setGroupActionBusy(true)
    const res = await setGroupMemberRole(activeRoomId, member.id, nextRole)
    setGroupActionBusy(false)
    if (!res.success) {
      toast.error(res.error || 'Could not update the member role')
      return
    }
    if (res.group) setGroupDetails(res.group)
    else refreshGroupDetails(activeRoomId)
    toast.success(
      nextRole === 'admin'
        ? `${member.name || member.username || 'Member'} is now an admin`
        : 'Admin rights removed'
    )
  }

  const handleRemoveGroupMember = (member) => {
    if (!activeRoomId || !member?.id) return
    const memberName = member.name || member.username || 'this member'
    triggerHaptic('medium')
    requestConfirm({
      title: 'Remove member?',
      message: `Remove ${memberName} from this group? They will lose access to the group chat.`,
      confirmLabel: 'Remove',
      destructive: true,
      icon: 'trash',
      onConfirm: async () => {
        setGroupActionBusy(true)
        const res = await removeGroupMember(activeRoomId, member.id)
        setGroupActionBusy(false)
        if (!res.success) {
          toast.error(res.error || 'Could not remove the member')
          return
        }
        toast.success('Member removed')
        refreshGroupDetails(activeRoomId)
      }
    })
  }

  const activeGroupIsAdmin = Boolean(
    groupDetails?.is_creator
    || activeConversation?.is_creator
    || (groupDetails?.my_role || activeConversation?.my_role) === 'admin'
  )
  const activeGroupMembers = groupDetails?.members || []
  const activeGroupMemberCount = (
    groupDetails?.member_count
    ?? activeGroupMembers.length
    ?? activeConversation?.member_count
    ?? 0
  )

  const handleLeaveGroup = () => {
    if (!activeRoomId || groupActionBusy) return
    triggerHaptic('medium')
    requestConfirm({
      title: 'Leave group?',
      message: 'You will stop receiving messages from this group. This cannot be undone.',
      confirmLabel: 'Leave',
      destructive: true,
      icon: 'trash',
      onConfirm: async () => {
        setGroupActionBusy(true)
        const res = await leaveGroup(activeRoomId)
        setGroupActionBusy(false)
        if (!res.success) {
          toast.error(res.error || 'Could not leave the group')
          return
        }
        setShowContactInfoModal(false)
        setGroupDetails(null)
        setMobileView('list')
        toast.success('You left the group')
      }
    })
  }

  // Every modal gets initial focus, a Tab trap, Escape-to-close and focus
  // restoration. The hook only closes the top-most sheet, so Cancel in the
  // confirm sheet does not also dismiss the profile underneath it.
  const contactDialogRef = useDialogA11y(showContactInfoModal, () => setShowContactInfoModal(false))
  const createGroupDialogRef = useDialogA11y(showCreateGroupModal, () => setShowCreateGroupModal(false))
  const addGroupMembersDialogRef = useDialogA11y(showAddGroupMembers, () => setShowAddGroupMembers(false))
  const confirmDialogRef = useDialogA11y(Boolean(confirmDialog), () => setConfirmDialog(null))
  const addFriendDialogRef = useDialogA11y(showAddFriendModal, () => {
    setShowAddFriendModal(false)
    setGlobalSearchQuery('')
    setGlobalSearchResults([])
  }, 'input[type="search"], input[placeholder^="Search by @username"]')
  const profileDialogRef = useDialogA11y(showProfileDrawer, () => setShowProfileDrawer(false))
  const notificationsDialogRef = useDialogA11y(showNotificationsDrawer, () => setShowNotificationsDrawer(false))
  const reportDialogRef = useDialogA11y(showReportModal, () => setShowReportModal(false))
  const imageSendDialogRef = useDialogA11y(Boolean(imageSendModal?.items?.length), () => handleCloseImageSendModal())
  const lightboxDialogRef = useDialogA11y(Boolean(selectedPreviewImage), () => handleClosePreview())
  const safetyDialogRef = useDialogA11y(showSafetyVerificationModal, () => setShowSafetyVerificationModal(false))
  const disappearingDialogRef = useDialogA11y(showDisappearingModal, () => setShowDisappearingModal(false))
  const pwaDialogRef = useDialogA11y(showPwaInstallModal, () => setShowPwaInstallModal(false))

  const handleSwipeClear = useCallback((conv) => {
    if (!conv) return
    triggerHaptic('medium')
    const displayName = getContactDisplayName(conv) || (conv.contact_username ? `@${conv.contact_username}` : 'this user')
    requestConfirm({
      title: 'Clear conversation?',
      message: `Clear all messages in chat with ${displayName}? This cannot be undone.`,
      confirmLabel: 'Clear',
      destructive: true,
      icon: 'trash',
      onConfirm: async () => {
        const ok = await clearChatHistory(conv.id)
        if (ok) toast.success('Conversation cleared')
        else toast.error('Could not clear conversation')
      },
    })
  }, [clearChatHistory, getContactDisplayName, requestConfirm])

  // Pull-to-Refresh on Conversation List (Mobile touch)
  const [pullY, setPullY] = useState(0)
  const [isPullRefreshing, setIsPullRefreshing] = useState(false)
  const convListRef = useRef(null)
  const pullTouchStartRef = useRef({ y: 0, x: 0 })
  const isPullingRef = useRef(false)
  const pullYRef = useRef(0)
  const hasTriggeredPullHapticRef = useRef(false)
  const isRefreshingRef = useRef(false)

  useEffect(() => {
    isRefreshingRef.current = isPullRefreshing
  }, [isPullRefreshing])

  useEffect(() => {
    const listEl = convListRef.current
    if (!listEl) return

    const handleTouchStart = (e) => {
      if (e.touches.length !== 1) return
      // Only initiate pull-to-refresh if list is at the very top
      if (listEl.scrollTop > 2) return
      pullTouchStartRef.current = { y: e.touches[0].clientY, x: e.touches[0].clientX }
      isPullingRef.current = false
      hasTriggeredPullHapticRef.current = false
    }

    const handleTouchMove = (e) => {
      if (e.touches.length !== 1) return
      if (isRefreshingRef.current) return

      const deltaY = e.touches[0].clientY - pullTouchStartRef.current.y
      const deltaX = e.touches[0].clientX - pullTouchStartRef.current.x

      // Only engage if pulling down and list is at top
      if (listEl.scrollTop <= 0 && deltaY > 8 && Math.abs(deltaY) > Math.abs(deltaX)) {
        isPullingRef.current = true
        if (e.cancelable) e.preventDefault()

        const damped = Math.min(78, Math.pow(deltaY, 0.72) * 2.1)
        pullYRef.current = damped
        setPullY(damped)

        if (damped >= 52 && !hasTriggeredPullHapticRef.current) {
          hasTriggeredPullHapticRef.current = true
          triggerHaptic('light')
        } else if (damped < 52) {
          hasTriggeredPullHapticRef.current = false
        }
      }
    }

    const handleTouchEnd = async () => {
      if (!isPullingRef.current) return
      isPullingRef.current = false

      if (pullYRef.current >= 52 && !isRefreshingRef.current) {
        setIsPullRefreshing(true)
        setPullY(46)
        pullYRef.current = 46
        triggerHaptic('medium')
        try {
          await Promise.all([
            fetchConversations?.(),
            fetchFriendsAndRequests?.(),
            fetchNotifications?.()
          ])
        } catch (err) {
          console.warn('Pull-to-refresh sync error:', err)
        } finally {
          setIsPullRefreshing(false)
          setPullY(0)
          pullYRef.current = 0
          hasTriggeredPullHapticRef.current = false
        }
      } else {
        setPullY(0)
        pullYRef.current = 0
        hasTriggeredPullHapticRef.current = false
      }
    }

    listEl.addEventListener('touchstart', handleTouchStart, { passive: true })
    listEl.addEventListener('touchmove', handleTouchMove, { passive: false })
    listEl.addEventListener('touchend', handleTouchEnd, { passive: true })

    return () => {
      listEl.removeEventListener('touchstart', handleTouchStart)
      listEl.removeEventListener('touchmove', handleTouchMove)
      listEl.removeEventListener('touchend', handleTouchEnd)
    }
  }, [fetchConversations, fetchFriendsAndRequests, fetchNotifications])

  const updateDraft = useCallback((roomId, text) => {
    if (!roomId) return
    setDrafts((prev) => {
      const next = { ...prev }
      if (text && text.trim()) {
        next[roomId] = text
      } else {
        delete next[roomId]
      }
      try {
        localStorage.setItem('jdlx_chat_drafts', JSON.stringify(next))
      } catch {}
      return next
    })
  }, [])

  const [uploadingImage, setUploadingImage] = useState(false)
  const [isRecording, setIsRecording] = useState(false)
  const [isVoiceLocked, setIsVoiceLocked] = useState(false)
  const [voiceSlideX, setVoiceSlideX] = useState(0)
  const [voiceSlideY, setVoiceSlideY] = useState(0)
  const voiceTouchStartRef = useRef({ x: 0, y: 0, time: 0 })
  const isTouchRecordingRef = useRef(false)
  const [showAttachmentTray, setShowAttachmentTray] = useState(false)
  const [showEmojiPicker, setShowEmojiPicker] = useState(false)
  const [showMobileListMenu, setShowMobileListMenu] = useState(false)
  const [showMobileChatMenu, setShowMobileChatMenu] = useState(false)
  const mobileListMenuRef = useRef(null)
  const mobileChatMenuRef = useRef(null)

  // Symmetric exit-animation presence trackers (keeps overlays mounted cleanly
  // through CSS exit keyframes without delaying state cleanup or business logic).
  const mobileChatPresence = useAnimatedPresence(mobileView === 'chat', 310)
  const [mobileChatSlideIn, setMobileChatSlideIn] = useState(false)
  useEffect(() => {
    setShowMobileChatMenu(false)
    if (mobileView !== 'chat') {
      setMobileChatSlideIn(false)
      return undefined
    }
    setShowMobileListMenu(false)
    let raf2 = null
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setMobileChatSlideIn(true))
    })
    return () => {
      cancelAnimationFrame(raf1)
      if (raf2 != null) cancelAnimationFrame(raf2)
    }
  }, [mobileView])

  useEffect(() => {
    setShowMobileChatMenu(false)
  }, [activeRoomId])

  useEffect(() => {
    if (!showMobileListMenu && !showMobileChatMenu) return undefined
    const handleOutside = (e) => {
      if (showMobileListMenu && mobileListMenuRef.current && !mobileListMenuRef.current.contains(e.target)) {
        setShowMobileListMenu(false)
      }
      if (showMobileChatMenu && mobileChatMenuRef.current && !mobileChatMenuRef.current.contains(e.target)) {
        setShowMobileChatMenu(false)
      }
    }
    document.addEventListener('pointerdown', handleOutside)
    return () => document.removeEventListener('pointerdown', handleOutside)
  }, [showMobileListMenu, showMobileChatMenu])

  const friendsMenuPresence = useAnimatedPresence(showFriendsMenu, 210)
  const mobileListMenuPresence = useAnimatedPresence(showMobileListMenu, 210)
  const mobileChatMenuPresence = useAnimatedPresence(showMobileChatMenu, 210)
  const attachmentTrayPresence = useAnimatedPresence(showAttachmentTray && !isBlockedConversation, 210)
  const emojiPickerPresence = useAnimatedPresence(showEmojiPicker, 210)
  const actionMenuPresence = useAnimatedPresence(
    actionMessage ? { msg: actionMessage, anchor: actionMessageAnchor } : null,
    250
  )
  const addFriendModalPresence = useAnimatedPresence(showAddFriendModal, 290)
  const profileDrawerPresence = useAnimatedPresence(showProfileDrawer, 290)
  const notificationsDrawerPresence = useAnimatedPresence(showNotificationsDrawer, 290)
  const reportModalPresence = useAnimatedPresence(showReportModal, 290)
  const imageSendPresence = useAnimatedPresence(imageSendModal?.items?.length ? imageSendModal : null, 250)
  const contactInfoPresence = useAnimatedPresence(
    showContactInfoModal && activeConversation ? activeConversation : null,
    290
  )
  const addGroupMembersPresence = useAnimatedPresence(
    showAddGroupMembers && activeConversation?.is_group ? activeConversation : null,
    290
  )
  const createGroupPresence = useAnimatedPresence(showCreateGroupModal, 290)
  const safetyModalPresence = useAnimatedPresence(
    showSafetyVerificationModal && activeConversation ? activeConversation : null,
    290
  )
  const disappearingModalPresence = useAnimatedPresence(
    showDisappearingModal && (disappearingModalContact || activeConversation)
      ? (disappearingModalContact || activeConversation)
      : null,
    290
  )
  const friendQuickPresence = useAnimatedPresence(friendQuickActionsTarget, 290)
  const muteModalPresence = useAnimatedPresence(
    showMuteModal && activeConversation ? activeConversation : null,
    290
  )
  const wallpaperModalPresence = useAnimatedPresence(
    showWallpaperModal && activeConversation ? activeConversation : null,
    290
  )
  const starredModalPresence = useAnimatedPresence(showStarredModal, 290)
  const dragOverlayPresence = useAnimatedPresence(Boolean(isDraggingOver && activeConversation), 250)
  const pwaInstallPresence = useAnimatedPresence(showPwaInstallModal, 290)
  const confirmDialogPresence = useAnimatedPresence(confirmDialog, 250)

  // Popovers are dismissible with Escape, matching the modal sheets.
  useEffect(() => {
    if (!showAttachmentTray && !showEmojiPicker && !showMobileListMenu && !showMobileChatMenu) return undefined
    const handleKeyDown = (event) => {
      if (event.key !== 'Escape') return
      setShowAttachmentTray(false)
      setShowEmojiPicker(false)
      setShowMobileListMenu(false)
      setShowMobileChatMenu(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [showAttachmentTray, showEmojiPicker, showMobileListMenu, showMobileChatMenu])
  const [activeEmojiCategory, setActiveEmojiCategory] = useState(0)
  const [recordingDuration, setRecordingDuration] = useState(0)
  const [showScrollBottomFab, setShowScrollBottomFab] = useState(false)
  const [unreadBelowCount, setUnreadBelowCount] = useState(0)
  const [floatingHeartId, setFloatingHeartId] = useState(null)

  const handleInsertEmoji = (emoji) => {
    setInputText((prev) => (prev || '') + emoji)
    adjustTextareaHeight()
    if (textareaRef.current) {
      textareaRef.current.focus()
    }
  }

  const textareaRef = useRef(null)
  const footerRef = useRef(null)
  const messagesContainerRef = useRef(null)
  const messagesEndRef = useRef(null)
  const lastRenderedMessageIdRef = useRef(null)
  // Whether the view is glued to the newest message while a freshly opened
  // room finishes loading (see effect 3b).
  const pinStateRef = useRef({ active: false, roomId: null, expectedTop: 0 })
  const lastSoundEventRef = useRef({ roomId: null, id: null })
  const isCancelledRecordingRef = useRef(false)
  const isReviewingRef = useRef(false)
  const currentDurationRef = useRef(0)
  const recordingTimerRef = useRef(null)
  const reviewAudioRef = useRef(null)
  const activeUploadsRef = useRef({})
  // Tracks uploads cancelled while a token refresh was in flight, so the
  // retried XHR cannot upload an orphan after the bubble was removed.
  const cancelledUploadsRef = useRef(new Set())

  useEffect(() => () => {
    Object.values(activeUploadsRef.current || {}).forEach((xhr) => {
      try { xhr?.abort?.() } catch {}
    })
    activeUploadsRef.current = {}
  }, [])
  const [voiceReview, setVoiceReview] = useState(null)
  const [reviewPlaybackRate, setReviewPlaybackRate] = useState(1)

  const scrollToBottom = useCallback((smooth = true) => {
    const el = messagesContainerRef.current
    if (!el) return
    if (smooth) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    } else {
      el.scrollTop = el.scrollHeight
    }
  }, [])

  // ── SMART CHAT LOAD: SEAMLESS AUTO-PAGINATION & SCROLL ANCHORING ──
  const scrollAnchorRef = useRef(null)
  const isAutoLoadingOlderRef = useRef(false)

  const handleSmartLoadOlder = useCallback(async () => {
    if (!messagesHasMore || loadingOlderMessages || isAutoLoadingOlderRef.current) return
    isAutoLoadingOlderRef.current = true
    const el = messagesContainerRef.current
    if (el) {
      scrollAnchorRef.current = {
        scrollHeight: el.scrollHeight,
        scrollTop: el.scrollTop
      }
    }
    try {
      await loadOlderMessages()
    } finally {
      setTimeout(() => {
        isAutoLoadingOlderRef.current = false
      }, 400)
    }
  }, [messagesHasMore, loadingOlderMessages, loadOlderMessages])

  // Preserve viewport anchor smoothly when older messages are prepended to top
  useLayoutEffect(() => {
    const el = messagesContainerRef.current
    const anchor = scrollAnchorRef.current
    if (el && anchor) {
      const heightDelta = el.scrollHeight - anchor.scrollHeight
      if (heightDelta > 0) {
        el.scrollTop = anchor.scrollTop + heightDelta
      }
      scrollAnchorRef.current = null
    }
  }, [messages])

  const handleMessagesScroll = (e) => {
    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget
    const distanceToBottom = scrollHeight - scrollTop - clientHeight
    const isScrolledUp = distanceToBottom > 220
    setShowScrollBottomFab(isScrolledUp)
    if (isScrolledUp) {
      // Reading history always wins over the initial-load bottom pin.
      pinStateRef.current.active = false
    } else {
      setUnreadBelowCount(0)
    }

    // Smart Chat Load: auto-trigger earlier messages when scrolled near top (< 140px)
    if (scrollTop < 140 && messagesHasMore && !loadingOlderMessages) {
      handleSmartLoadOlder()
    }
  }

  const handleJumpToBottom = () => {
    scrollToBottom(true)
    setShowScrollBottomFab(false)
    setUnreadBelowCount(0)
  }

  const handleDoubleTapReaction = useCallback((m) => {
    if (!m || (typeof m.id === 'number' && m.id < 0) || m.deleted || m.message_type === 'deleted') return
    triggerHaptic('double')
    setFloatingHeartId(m.id)
    setTimeout(() => setFloatingHeartId(null), 700)
    toggleReaction(m.id, '❤️')
  }, [toggleReaction])

  const handleSwipeReply = useCallback((msg) => {
    if (!msg || (typeof msg.id === 'number' && msg.id < 0)) return
    setReplyTo(msg)
    if (textareaRef.current) {
      textareaRef.current.focus()
    }
    // Auto-scroll slightly if at bottom so the reply bar doesn't push latest message out of view
    setTimeout(() => {
      const el = messagesContainerRef.current
      if (el) {
        const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight
        if (distanceToBottom < 220) {
          el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
        }
      }
    }, 80)
  }, [])

  const handleLongPressMessage = useCallback((msg, rect) => {
    triggerHaptic('heavy')
    handleOpenActionMenu(msg, rect)
  }, [handleOpenActionMenu])

  const adjustTextareaHeight = useCallback(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
      const nextHeight = Math.min(Math.max(textareaRef.current.scrollHeight, 40), 120)
      textareaRef.current.style.height = `${nextHeight}px`
    }
  }, [])

  const formatRecordingDuration = (seconds) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`
  }

  // Mobile VisualViewport listener: lock layout and mobile chat pane to visible area with 0ms jitter
  useEffect(() => {
    if (typeof window === 'undefined') return
    const vv = window.visualViewport

    let rafId = null

    const handleViewportChange = () => {
      if (rafId) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        // Prevent layout drift from background window scrolling
        if (typeof window !== 'undefined' && (window.scrollY !== 0 || window.scrollX !== 0)) {
          window.scrollTo(0, 0)
        }

        const vh = Math.round(vv ? vv.height : window.innerHeight)
        const vTop = Math.round(vv?.offsetTop || 0)

        if (vh > maxViewportHeightRef.current) {
          maxViewportHeightRef.current = vh
        }
        const keyboardOpen = (maxViewportHeightRef.current - vh) > 100

        setIsKeyboardOpen((prev) => {
          if (!prev && keyboardOpen && mobileView === 'chat') {
            setTimeout(() => scrollToBottom(false), 160)
          }
          return keyboardOpen
        })

        // Dock root container and .mobile-chat-pane via CSS vars so React re-renders never reset them
        if (rootContainerRef.current) {
          const elStyle = rootContainerRef.current.style
          elStyle.setProperty('--mobile-vv-top', `${vTop}px`)
          elStyle.setProperty('--mobile-vv-height', `${vh}px`)
          elStyle.top = `${vTop}px`
          elStyle.height = `${vh}px`
          elStyle.maxHeight = `${vh}px`
          elStyle.bottom = 'auto'
        }
      })
    }

    syncVisualViewportRef.current = handleViewportChange

    const handleWindowScroll = () => {
      if (typeof window !== 'undefined' && (window.scrollY !== 0 || window.scrollX !== 0)) {
        window.scrollTo(0, 0)
      }
    }

    const handleOrientationChange = () => {
      setTimeout(() => {
        if (typeof window !== 'undefined') {
          const nextVh = window.visualViewport ? window.visualViewport.height : window.innerHeight
          maxViewportHeightRef.current = Math.round(nextVh)
          handleViewportChange()
        }
      }, 150)
    }

    handleViewportChange()
    if (vv) {
      vv.addEventListener('resize', handleViewportChange, { passive: true })
      vv.addEventListener('scroll', handleViewportChange, { passive: true })
    }
    window.addEventListener('resize', handleViewportChange, { passive: true })
    window.addEventListener('scroll', handleWindowScroll, { passive: true })
    window.addEventListener('orientationchange', handleOrientationChange)

    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      syncVisualViewportRef.current = null
      focusViewportTimersRef.current.forEach((id) => clearTimeout(id))
      focusViewportTimersRef.current = []
      if (vv) {
        vv.removeEventListener('resize', handleViewportChange)
        vv.removeEventListener('scroll', handleViewportChange)
      }
      window.removeEventListener('resize', handleViewportChange)
      window.removeEventListener('scroll', handleWindowScroll)
      window.removeEventListener('orientationchange', handleOrientationChange)
    }
  }, [mobileView, scrollToBottom])

  // Mobile Edge Swipe-to-Back gesture handlers
  const handleEdgeTouchStart = (e) => {
    if (mobileView !== 'chat' || e.touches.length !== 1) return
    const touch = e.touches[0]
    if (touch.clientX <= 28) {
      isEdgeSwipingRef.current = true
      setIsEdgeDragging(true)
      edgeSwipeStartRef.current = { x: touch.clientX, y: touch.clientY }
      edgeHapticFiredRef.current = false
    } else {
      isEdgeSwipingRef.current = false
      setIsEdgeDragging(false)
    }
  }

  const handleEdgeTouchMove = (e) => {
    if (!isEdgeSwipingRef.current || e.touches.length !== 1) return
    const touch = e.touches[0]
    const deltaX = touch.clientX - edgeSwipeStartRef.current.x
    const deltaY = Math.abs(touch.clientY - edgeSwipeStartRef.current.y)

    // Cancel if gesture is predominantly vertical scroll
    if (deltaY > 35 && deltaX < 20) {
      isEdgeSwipingRef.current = false
      setIsEdgeDragging(false)
      setEdgeSwipeOffset(0)
      return
    }

    if (deltaX > 0) {
      const clampedOffset = deltaX > 120 ? 120 + (deltaX - 120) * 0.25 : deltaX
      setEdgeSwipeOffset(clampedOffset)

      if (deltaX >= 60 && !edgeHapticFiredRef.current) {
        edgeHapticFiredRef.current = true
        triggerHaptic('medium')
      } else if (deltaX < 60) {
        edgeHapticFiredRef.current = false
      }
    }
  }

  const handleEdgeTouchEnd = () => {
    if (!isEdgeSwipingRef.current) return
    isEdgeSwipingRef.current = false
    setIsEdgeDragging(false)

    if (edgeSwipeOffset >= 60) {
      triggerHaptic('light')
      setMobileView('list')
    }
    // Clear swipe offset on the next frame so .mobile-chat-pane re-enables
    // its CSS transform transition before animating to 100% (or back to 0%).
    requestAnimationFrame(() => {
      setEdgeSwipeOffset(0)
    })
    edgeHapticFiredRef.current = false
  }

  const fileInputRef = useRef(null)
  const mediaRecorderRef = useRef(null)
  const activeRecordingStreamRef = useRef(null)
  const recordingChunksRef = useRef([])
  // Double-start protection: getUserMedia is async, so the recording state is
  // not visible to a second call made during initialization; and touch devices
  // fire a synthetic click right after touchend on the mic button.
  const recordingStartInFlightRef = useRef(false)
  const lastVoiceTouchEndAtRef = useRef(0)
  // The conversation the recording was STARTED in — a voice note always
  // belongs to that room, even if the user navigates away mid-recording.
  const voiceRecordingRoomRef = useRef(null)
  // Friend-request toast bookkeeping: ids already announced, plus the time
  // this session started (so old pending requests never toast on app open).
  const seenRequestIdsRef = useRef(null)
  const socialSessionStartRef = useRef(Date.now())

  // PWA installation listener and status detection
  useEffect(() => {
    const handleBeforeInstall = (e) => {
      e.preventDefault()
      setDeferredPrompt(e)
    }
    const handleAppInstalled = () => {
      setDeferredPrompt(null)
      setIsPwaInstalled(true)
      toast.success('JDLX Chat installed successfully!', { icon: '🎉' })
    }
    window.addEventListener('beforeinstallprompt', handleBeforeInstall)
    window.addEventListener('appinstalled', handleAppInstalled)
    if (
      (typeof window !== 'undefined' && window.matchMedia('(display-mode: standalone)').matches) ||
      (typeof navigator !== 'undefined' && navigator.standalone === true)
    ) {
      setIsPwaInstalled(true)
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall)
      window.removeEventListener('appinstalled', handleAppInstalled)
    }
  }, [])

  const triggerPwaInstall = async () => {
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt()
        const choice = await deferredPrompt.userChoice
        if (choice?.outcome === 'accepted') {
          setDeferredPrompt(null)
          setIsPwaInstalled(true)
        }
      } catch {
        setShowPwaInstallModal(true)
      }
    } else {
      setShowPwaInstallModal(true)
    }
  }

  // 1. Guard route: redirect to chat login if no chat session exists
  useEffect(() => {
    if (!chatToken) {
      navigate('/chat/login', { replace: true })
    }
  }, [chatToken, navigate])

  // 2. Initial load and periodic safety net (30-second interval)
  useEffect(() => {
    fetchFeatureFlags()
    fetchConversations()
    fetchFriendsAndRequests()
    fetchNotifications()
    fetchUnreadCount()
    fetchInviteInfo()
    fetchContactSuggestions()
    fetchMoodState()
    fetchReconnectState()
    fetchMemories()
    fetchGhostSettings()
    fetchStatuses()

    const interval = setInterval(() => {
      fetchConversations()
      fetchFriendsAndRequests()
      fetchNotifications()
      fetchUnreadCount()
      fetchMoodState()
      fetchReconnectState()
      fetchGhostSettings()
      fetchStatuses()
      const currentRoom = useChatStore.getState().activeRoomId
      if (currentRoom) fetchRoomCapsules(currentRoom)
    }, 30000)

    return () => clearInterval(interval)
  }, [fetchFeatureFlags, fetchConversations, fetchFriendsAndRequests, fetchNotifications, fetchUnreadCount, fetchInviteInfo, fetchContactSuggestions, fetchMoodState, fetchReconnectState, fetchMemories, fetchRoomCapsules, fetchGhostSettings, fetchStatuses])

  useEffect(() => {
    if (!chatToken || !activeRoomId) return
    fetchRoomCapsules(activeRoomId)
  }, [chatToken, activeRoomId, fetchRoomCapsules])

  // 2a-contacts. Sync device contacts & load permission status after startup prompt.
  useEffect(() => {
    if (!chatToken || !chatUser?.id) return undefined
    let cancelled = false

    const hydratePermissionsAndContacts = async () => {
      await waitForStartupPermissions()
      if (cancelled) return
      if (isCapacitorNative()) {
        const status = await getAppPermissionsStatus()
        if (!cancelled) setAppPermissions(status)
        await syncDeviceContacts({ requestPermission: false })
      } else {
        await fetchContactSuggestions()
      }
    }

    hydratePermissionsAndContacts().catch(() => {})

    const onVisibility = () => {
      if (document.visibilityState !== 'visible' || !isCapacitorNative()) return
      getAppPermissionsStatus().then((status) => {
        if (cancelled) return
        setAppPermissions(status)
        if (status?.contacts === 'granted') {
          syncDeviceContacts({ requestPermission: false }).catch(() => {})
        }
      }).catch(() => {})
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [chatToken, chatUser?.id, syncDeviceContacts, fetchContactSuggestions])

  // 2-invite. Open the inviter's chat after login/registration when the user
  // arrived through a ?ref=@username invite link.
  useEffect(() => {
    if (!chatToken || !conversationsLoaded) return

    let pendingRef = ''
    try {
      pendingRef = (localStorage.getItem('jdlx_chat_pending_invite') || '').trim()
    } catch {
      return
    }
    if (!pendingRef) return

    // Consume once so refreshes/re-logins do not keep reopening the chat.
    try { localStorage.removeItem('jdlx_chat_pending_invite') } catch { /* ignore */ }

    let cancelled = false
    const connectToInviter = async () => {
      const results = await searchUsers(pendingRef)
      if (cancelled) return

      const needle = pendingRef.toLowerCase()
      const target = (results || []).find(
        (u) => String(u?.username || '').toLowerCase() === needle
      )
      if (!target) {
        toast.error(`Could not find @${pendingRef}. Ask them to share their invite again.`)
        return
      }
      if (sameId(target.id, chatUser?.id)) {
        toast.error('That invite link belongs to your own account.')
        return
      }

      const res = await openDirectChat(target.id)
      if (cancelled) return
      if (res.success) {
        setMobileView('chat')
        toast.success(`Connected with @${target.username}!`, { icon: '💬' })
      } else if (!res.inFlight) {
        toast.error(res.error || `Could not open chat with @${target.username}`)
      }
    }
    connectToInviter()

    return () => { cancelled = true }
  }, [chatToken, conversationsLoaded, searchUsers, openDirectChat, chatUser?.id])

  // 2-wake. Auto-reconnect & resync immediately when mobile device unlocks or tab becomes visible
  useEffect(() => {
    const handleWakeup = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        fetchConversations()
        fetchFriendsAndRequests()
        fetchUnreadCount()
        if (activeRoomId && (isWideChatViewport() || mobileView === 'chat')) {
          fetchRoomMessages(activeRoomId)
          startRealtime()
        }
      }
    }
    const handleOnline = () => {
      fetchConversations()
      fetchUnreadCount()
      if (activeRoomId && (isWideChatViewport() || mobileView === 'chat')) {
        fetchRoomMessages(activeRoomId)
        startRealtime()
      }
    }
    document.addEventListener('visibilitychange', handleWakeup)
    window.addEventListener('online', handleOnline)
    return () => {
      document.removeEventListener('visibilitychange', handleWakeup)
      window.removeEventListener('online', handleOnline)
    }
  }, [activeRoomId, mobileView, fetchConversations, fetchFriendsAndRequests, fetchUnreadCount, fetchRoomMessages, startRealtime])

  // 2a. Synchronize active room messages when activeRoomId initializes or changes
  const initialRoomFetchedRef = useRef(null)
  useEffect(() => {
    if (
      activeRoomId
      && initialRoomFetchedRef.current !== activeRoomId
      && (isWideChatViewport() || mobileView === 'chat')
    ) {
      initialRoomFetchedRef.current = activeRoomId
      hydrateCachedMessages()
      fetchRoomMessages(activeRoomId)
    }
  }, [activeRoomId, mobileView, fetchRoomMessages, hydrateCachedMessages])

  // 2b. Realtime for the open room: messages, typing, presence, read receipts.
  // On a phone, do not subscribe until the conversation pane is actually open;
  // otherwise realtime read receipts mark messages read from the list screen.
  useEffect(() => {
    if (!activeRoomId) return undefined
    if (!isWideChatViewport() && mobileView !== 'chat') return undefined
    startRealtime()
    return () => stopRealtime()
  }, [activeRoomId, mobileView, startRealtime, stopRealtime])

  // 2b-1. Incoming-call watcher: polls for a ringing call in ANY of this
  // user's chats, so a call rings even when its conversation (or no
  // conversation at all) is open. Pauses itself while a call is in progress.
  useEffect(() => {
    if (!chatUser) {
      stopCallWatcher()
      return undefined
    }
    startCallWatcher()
    return () => stopCallWatcher()
  }, [chatUser?.id, startCallWatcher, stopCallWatcher])

  // 2c. Friend requests & accepts arrive instantly instead of on the next
  // 30-second refresh (the poll below stays only as a safety net).
  useEffect(() => {
    startSocialRealtime()
    return () => stopSocialRealtime()
  }, [startSocialRealtime, stopSocialRealtime])

  // 2d. Announce a NEW friend request immediately: a tappable toast that opens
  // the Requests tab, while the header/banner badges update from the same
  // realtime payload. Requests that existed before this session are ignored.
  useEffect(() => {
    const requests = incomingRequests || []
    const ids = new Set(requests.map((r) => r.request_id))

    if (seenRequestIdsRef.current === null) {
      seenRequestIdsRef.current = ids
      return
    }

    const fresh = requests.filter((r) => {
      if (seenRequestIdsRef.current.has(r.request_id)) return false
      const created = parseUtcDate(r.created_at)
      return !created || created.getTime() >= socialSessionStartRef.current - 15000
    })
    seenRequestIdsRef.current = ids
    if (!fresh.length) return

    const first = fresh[0]
    const label = first.username ? `@${first.username}` : (first.name || 'Someone')
    const extra = fresh.length > 1 ? ` (+${fresh.length - 1} more)` : ''

    toast.custom((t) => (
      <button
        type="button"
        onClick={() => {
          toast.dismiss(t.id)
          setShowAddFriendModal(true)
          setFriendModalTab('requests')
        }}
        className={`flex items-center gap-3 px-4 py-3 rounded-2xl border shadow-2xl text-left max-w-sm cursor-pointer active:scale-[0.98] transition-transform ${
          isLight
            ? 'bg-white border-slate-200 text-slate-900'
            : 'bg-[#18181b] border-white/[0.07] text-white'
        }`}
        style={{ pointerEvents: 'auto' }}
      >
        <span className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
          <UserPlus className="w-5 h-5" />
        </span>
        <span className="min-w-0">
          <span className="block text-xs font-black truncate">New friend request</span>
          <span className={`block text-[11px] font-medium truncate ${
            isLight ? 'text-slate-600' : 'text-zinc-300'
          }`}>
            {label}{extra} wants to connect. Tap to review.
          </span>
        </span>
      </button>
    ), { duration: 7000 })
  }, [incomingRequests])

  // 2e. Web Push: re-register silently when permission was already granted,
  // otherwise offer a one-time prompt (permission needs a user gesture on
  // some browsers).
  useEffect(() => {
    if (typeof window === 'undefined') return
    // The APK registers through FCM on login (App.jsx); Web Push/VAPID does
    // not exist in the WebView and would only produce a server-config error.
    if (isCapacitorNative()) return
    if (!('Notification' in window) || !('PushManager' in window) || !('serviceWorker' in navigator)) return
    if (Notification.permission === 'granted') {
      enablePushNotifications({ silent: true })
    } else if (Notification.permission === 'default') {
      setShowPushPrompt(true)
    }
  }, [enablePushNotifications])

  // 2f/2g. Notification + deep-link routing for web push, native FCM and a
  // cold-start URL. A message notification opens that exact chat; a friend
  // request opens the Requests tab.
  useEffect(() => {
    const openTarget = async (targetUrl) => {
      let parsed
      try {
        parsed = new URL(targetUrl, window.location.origin)
      } catch {
        return
      }
      if (parsed.searchParams.get('open') === 'requests') {
        setShowAddFriendModal(true)
        setFriendModalTab('requests')
        return
      }
      if (parsed.searchParams.get('open') === 'suggestions') {
        setShowAddFriendModal(true)
        setFriendModalTab('contacts')
        fetchContactSuggestions()
        return
      }
      // Web Push / native FCM call notification: ring the in-app modal for the
      // call that woke us, even if the watcher has not polled yet. Answering
      // stays a manual tap in IncomingCallModal.
      const incomingCallId = parsed.searchParams.get('incoming_call')
      if (incomingCallId) {
        handleCallDeepLink(incomingCallId, 'ring').catch(() => {})
      }
      const roomId = parsed.searchParams.get('room')
      if (!roomId) return
      if (parsed.searchParams.get('reconnect') === '1') {
        useChatStore.getState().trackInnovationEvent('reconnect_mvp', 'opened')
      }
      await fetchConversations()
      const conv = useChatStore.getState().conversations
        .find((c) => sameId(c.id, roomId))
      if (conv) {
        await selectConversation(conv)
        setMobileView('chat')
        scrollToBottom(false)
      }
    }

    const onServiceWorkerMessage = (event) => {
      if (event.data?.type === 'JDLX_CHAT_OPEN_REQUESTS') {
        setShowAddFriendModal(true)
        setFriendModalTab('requests')
      } else if (event.data?.type === 'JDLX_CHAT_OPEN_URL') {
        openTarget(event.data.url)
      }
    }
    const onNativePush = (event) => openTarget(event.detail?.url)

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onServiceWorkerMessage)
    }
    window.addEventListener('jdlx:chat-push-nav', onNativePush)

    try {
      const params = new URLSearchParams(window.location.search)
      if (params.get('open') === 'requests' || params.get('open') === 'suggestions' || params.get('room') || params.get('incoming_call')) {
        const target = window.location.href
        window.history.replaceState({}, document.title, window.location.pathname)
        openTarget(target)
      }
    } catch {
      /* ignore malformed URL */
    }

    return () => {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onServiceWorkerMessage)
      }
      window.removeEventListener('jdlx:chat-push-nav', onNativePush)
    }
  }, [fetchConversations, selectConversation, scrollToBottom, handleCallDeepLink, fetchContactSuggestions])

  // 3. Scroll to bottom when messages update
  // Only scroll for a NEW last message. Prepending an older page keeps the
  // same last id, so loading history no longer yanks the user back to the
  // bottom before they can read it.
  useEffect(() => {
    const lastId = messages.length ? messages[messages.length - 1].id : null
    if (lastId == null) {
      lastRenderedMessageIdRef.current = null
      return
    }
    const previousId = lastRenderedMessageIdRef.current
    lastRenderedMessageIdRef.current = lastId
    if (!sameId(previousId, lastId)) {
      if (showScrollBottomFab) {
        setUnreadBelowCount((c) => c + 1)
      } else {
        scrollToBottom(previousId != null)
      }
    }
  }, [messages, scrollToBottom, showScrollBottomFab])

  // 3a. Keep the typing bubble inside the viewport when the reader is already
  // near the bottom, without ever yanking someone scrolling older history.
  useEffect(() => {
    if (!peerTyping || showScrollBottomFab) return
    const el = messagesContainerRef.current
    if (!el) return
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    if (distanceToBottom <= 140) {
      const rafId = requestAnimationFrame(() => scrollToBottom(true))
      return () => cancelAnimationFrame(rafId)
    }
  }, [peerTyping, showScrollBottomFab, scrollToBottom])

  // 3b. Keep the newest message in view while a freshly opened chat settles.
  // After a refresh the first paint grows underneath us (attachment thumbnails,
  // media players and decrypted bubbles replacing "Tap to decrypt"
  // placeholders), which pushes the latest message below the fold and makes the
  // page look like it scrolled up on its own. Re-pin briefly, and stop at once
  // if the user scrolls up so reading history is never fought.
  useEffect(() => {
    if (!activeRoomId || !messages.length) return
    const el = messagesContainerRef.current
    if (!el) return

    const state = pinStateRef.current
    if (!sameId(state.roomId, activeRoomId)) {
      state.roomId = activeRoomId
      state.active = false
    }
    if (!state.active) {
      // Only pin an update that arrives while we are already at the bottom;
      // if the user is reading history, leave them where they are.
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight
      if (distance > 220) return
      state.active = true
      state.expectedTop = el.scrollTop
    }

    let raf = 0
    const startedAt = Date.now()
    const pin = () => {
      if (!state.active) return
      // Unchanged scrollTop = the layout grew above us (cached list replaced by
      // the server page, images/decryption settling) -> stay at the bottom.
      // Smaller scrollTop = the user scrolled up -> stop immediately.
      if (el.scrollTop < state.expectedTop - 40) {
        state.active = false
        return
      }
      state.expectedTop = el.scrollHeight - el.clientHeight
      el.scrollTop = state.expectedTop
      // The room's server page can take seconds to arrive and replace the
      // short cached list, so keep watching well past first paint.
      if (Date.now() - startedAt < 8000) raf = requestAnimationFrame(pin)
    }
    pin()
    return () => {
      if (raf) cancelAnimationFrame(raf)
    }
  }, [activeRoomId, mobileView, messages.length])

  // Sound Effects preference: chime once for a new incoming message in the
  // open room. Room switches and older-page merges are treated as baseline.
  useEffect(() => {
    const last = messages.length ? messages[messages.length - 1] : null
    if (!activeRoomId || !last || last.id == null) return

    const previous = lastSoundEventRef.current
    const roomChanged = !sameId(previous.roomId, activeRoomId)
    const isNewMessage = !roomChanged && !sameId(previous.id, last.id)
    lastSoundEventRef.current = { roomId: activeRoomId, id: last.id }

    if (!isNewMessage || !chatSounds) return
    if (sameId(last.user_id, chatUser?.id)) return
    if (isRoomMuted(activeRoomId)) return
    playChatSound()
  }, [messages, activeRoomId, chatUser?.id, chatSounds, playChatSound, isRoomMuted])

  // Android hardware back: close overlays, then leave the open chat for the
  // conversation list, and only exit the app from the list itself.
  const backHandlerStateRef = useRef({})
  useEffect(() => {
    backHandlerStateRef.current = {
      appOnlyNoticeTitle,
      privacyShieldTarget,
      showCapsuleModal,
      showMemoriesModal,
      showGhostModal,
      showStatusComposer,
      statusViewerState,
      showMoodModal,
      showReconnectModal,
      confirmDialog,
      selectedPreviewImage,
      friendQuickActionsTarget,
      showFriendsMenu,
      showDisappearingModal,
      showContactInfoModal,
      showSafetyVerificationModal,
      showAddGroupMembers,
      showCreateGroupModal,
      showMuteModal,
      showWallpaperModal,
      showStarredModal,
      showPwaInstallModal,
      showReportModal,
      showNotificationsDrawer,
      showProfileDrawer,
      showAddFriendModal,
      showAttachmentTray,
      showEmojiPicker,
      showMobileListMenu,
      showMobileChatMenu,
      actionMessage,
      editingId,
      showMenu,
      mobileView
    }
  })

  useEffect(() => {
    if (!isCapacitorNative()) return undefined
    let handle = null
    let active = true

    ;(async () => {
      try {
        const { App } = await import('@capacitor/app')
        const listener = await App.addListener('backButton', () => {
          const storeState = useChatStore.getState()
          const c = storeState.activeCall
          const uid = storeState.chatUser?.id
          const callFullscreen = Boolean(
            c && !storeState.callIsMinimized
            && (c.state === 'active' || (c.state === 'ringing' && String(c.callerId) === String(uid)))
          )
          if (callFullscreen) { storeState.minimizeCall(); return }
          if (storeState.callEndedInfo) { storeState.dismissCallEnded(); return }
          if (storeState.callHistoryOpen) { storeState.closeCallHistory(); return }

          const s = backHandlerStateRef.current
          if (s.appOnlyNoticeTitle) { setAppOnlyNoticeTitle(''); return }
          if (s.privacyShieldTarget) { setPrivacyShieldTarget(null); return }
          if (s.statusViewerState) { setStatusViewerState(null); return }
          if (s.showStatusComposer) { setShowStatusComposer(false); return }
          if (s.showCapsuleModal) { setShowCapsuleModal(false); return }
          if (s.showMemoriesModal) { setShowMemoriesModal(false); return }
          if (s.showGhostModal) { setShowGhostModal(false); return }
          if (s.showMoodModal) { setShowMoodModal(false); return }
          if (s.showReconnectModal) { setShowReconnectModal(false); return }
          if (s.confirmDialog) { setConfirmDialog(null); return }
          if (s.selectedPreviewImage) { handleClosePreview(); return }
          if (s.friendQuickActionsTarget) { setFriendQuickActionsTarget(null); return }
          if (s.showFriendsMenu) { setShowFriendsMenu(false); return }
          if (s.showMobileListMenu) { setShowMobileListMenu(false); return }
          if (s.showMobileChatMenu) { setShowMobileChatMenu(false); return }
          if (s.showSafetyVerificationModal) { setShowSafetyVerificationModal(false); return }
          if (s.showDisappearingModal) { setShowDisappearingModal(false); return }
          if (s.showStarredModal) { setShowStarredModal(false); return }
          if (s.showMuteModal) { setShowMuteModal(false); return }
          if (s.showWallpaperModal) { setShowWallpaperModal(false); return }
          if (s.showAddGroupMembers) { setShowAddGroupMembers(false); return }
          if (s.showCreateGroupModal) { setShowCreateGroupModal(false); return }
          if (s.showContactInfoModal) { setShowContactInfoModal(false); return }
          if (s.showPwaInstallModal) { setShowPwaInstallModal(false); return }
          if (s.showReportModal) { setShowReportModal(false); return }
          if (s.showNotificationsDrawer) { setShowNotificationsDrawer(false); return }
          if (s.showProfileDrawer) { setShowProfileDrawer(false); return }
          if (s.showAddFriendModal) { setShowAddFriendModal(false); return }
          if (s.showAttachmentTray) { setShowAttachmentTray(false); return }
          if (s.showEmojiPicker) { setShowEmojiPicker(false); return }
          if (s.actionMessage) { setActionMessage(null); return }
          if (s.editingId) { setEditingId(null); setEditDraft(''); return }
          if (s.showMenu) { setShowMenu(false); return }
          if (s.mobileView === 'chat') { setMobileView('list'); return }
          App.exitApp()
        })
        if (!active) {
          listener.remove().catch(() => {})
        } else {
          handle = listener
        }
      } catch (e) {
        console.warn('Android back handler unavailable:', e)
      }
    })()

    return () => {
      active = false
      if (handle) {
        handle.remove().catch(() => {})
      }
    }
  }, [])

  // Native incoming-call screen / notification action deep link:
  // jdlxchat://call/<call_id>?action=answer|decline
  useEffect(() => {
    if (!isCapacitorNative()) return undefined
    let active = true
    let listener = null

    const handleUrl = async (rawUrl) => {
      if (!rawUrl) return
      try {
        const parsed = new URL(rawUrl)
        if (parsed.protocol !== 'jdlxchat:') return
        if (parsed.hostname === 'reconnect' || parsed.hostname === 'capsule') {
          const roomId = parsed.pathname.replace(/^\/+/, '')
          if (roomId) {
            const store = useChatStore.getState()
            if (parsed.hostname === 'reconnect') {
              store.trackInnovationEvent('reconnect_mvp', 'opened')
            } else {
              store.trackInnovationEvent('secret_capsule', 'opened')
            }
            await store.fetchConversations()
            const conv = useChatStore.getState().conversations.find((c) => sameId(c.id, roomId))
            if (conv) {
              await store.selectConversation(conv)
              setMobileView('chat')
              if (parsed.hostname === 'capsule') {
                store.fetchRoomCapsules(roomId)
              }
              scrollToBottom(false)
            }
          }
          return
        }
        if (parsed.hostname !== 'call') return
        const callId = parsed.pathname.replace(/^\/+/, '')
        const action = parsed.searchParams.get('action') === 'decline' ? 'decline' : 'answer'
        handleCallDeepLink(callId, action).catch(() => {})
      } catch {
        /* malformed deep link */
      }
    }

    ;(async () => {
      try {
        const { App } = await import('@capacitor/app')
        const sub = await App.addListener('appUrlOpen', ({ url }) => handleUrl(url))
        if (!active) {
          sub.remove().catch(() => {})
          return
        }
        listener = sub
        const launch = await App.getLaunchUrl().catch(() => null)
        if (launch?.url) handleUrl(launch.url)
      } catch (e) {
        console.warn('Call deep link handler unavailable:', e)
      }
    })()

    return () => {
      active = false
      if (listener) listener.remove().catch(() => {})
    }
  }, [handleCallDeepLink])

  // 5. Select a conversation thread
  const handleSelectConversation = (conv) => {
    if (!conv) return
    triggerHaptic('light')
    if (activeRoomId && !sameId(activeRoomId, conv.id)) {
      updateDraft(activeRoomId, inputText)
      // Editing/Reply belong to the room they were started in — they must not
      // survive the switch or the composer would target the wrong chat.
      if (editingId) { setEditingId(null); setEditDraft('') }
      if (replyTo) setReplyTo(null)
    }
    const savedDraft = drafts[conv.id] || ''
    setInputText(savedDraft)
    setShowAttachmentTray(false)
    setMobileView('chat')
    selectConversation(conv)
    setTimeout(() => {
      adjustTextareaHeight()
      scrollToBottom(false)
    }, 20)
  }

  // 6. Send message in active room
  const isSendingRef = useRef(false)

  const submitReport = async () => {
    const targetId = activeConversation?.other_user?.id
    if (!targetId) return
    const ok = await reportUser({
      userId: targetId,
      roomId: activeRoomId,
      reason: reportReason,
      details: reportDetails
    })
    setShowReportModal(false)
    setReportDetails('')
    if (ok) toast.success('Report submitted. Our team will review it.')
    else toast.error('Could not submit report')
  }

  const handleSendMessage = async (e) => {
    if (e) e.preventDefault()
    const trimmed = inputText.trim()
    if (!trimmed) return

    triggerHaptic('light')

    if (!activeRoomId) {
      toast.error('Please select a conversation first')
      return
    }

    // If currently editing a previously sent message
    if (editingId) {
      const targetId = editingId
      setEditingId(null)
      setInputText('')
      updateDraft(activeRoomId, '')
      if (textareaRef.current) textareaRef.current.style.height = 'auto'
      const ok = await editMessage(targetId, trimmed)
      if (ok) toast.success('Message edited')
      else toast.error('Could not edit message')
      return
    }

    const replyToId = replyTo?.id || null
    const pendingReply = replyTo
    stopTyping(activeRoomId)
    setInputText('')
    setReplyTo(null)
    updateDraft(activeRoomId, '')
    setShowAttachmentTray(false)
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
    }

    try {
      const result = await sendRoomMessage(activeRoomId, trimmed, null, 'text', replyToId)
      if (!result.success) {
        // Never silently lose the draft: put it back if the send failed.
        setInputText((current) => current || trimmed)
        updateDraft(activeRoomId, trimmed)
        setReplyTo((current) => current || pendingReply)
        setTimeout(() => adjustTextareaHeight(), 50)
        toast.error(result.error || 'Failed to send message')
      } else {
        scrollToBottom(true)
      }
    } catch (err) {
      console.warn('handleSendMessage error:', err)
    }
  }

  const handleRetryMessage = useCallback(async (failedMsg) => {
    const targetRoomId = failedMsg?.room_id || activeRoomId
    if (!failedMsg || !targetRoomId) return
    // Keep the same optimistic bubble (and its _clientId) so the backend
    // deduplicates a send that actually committed before the timeout/500.
    const res = await sendRoomMessage(
      targetRoomId,
      failedMsg.message,
      failedMsg.media_url,
      failedMsg.message_type,
      failedMsg.reply_to_id,
      failedMsg.id,
      failedMsg._clientId,
      false
    )
    if (res && res.success === false && !res.deduped) {
      toast.error(res.error || 'Failed to send. Tap Retry.')
    }
  }, [activeRoomId, sendRoomMessage])

  // 7. Image attachment upload & rotation helper
  // WhatsApp-grade client-side adaptive compression (1280px max, quality 0.74,
  // 320KB target) - drops multi-megabyte photos to ~150KB for fast transfer.
  const compressImageFile = async (file) => {
    return compressImageForChat(file, {
      maxDimension: 1280,
      initialQuality: 0.74,
      secondaryQuality: 0.65,
      maxByteThreshold: 320 * 1024,
    })
  }

  const applyRotationToFile = async (file, degrees) => {
    if (!degrees || degrees % 360 === 0) return file
    return new Promise((resolve) => {
      const img = new Image()
      const url = URL.createObjectURL(file)
      img.onload = () => {
        URL.revokeObjectURL(url)
        const rad = (degrees * Math.PI) / 180
        const is90or270 = degrees % 180 !== 0
        const canvas = document.createElement('canvas')
        canvas.width = is90or270 ? img.naturalHeight : img.naturalWidth
        canvas.height = is90or270 ? img.naturalWidth : img.naturalHeight
        const ctx = canvas.getContext('2d')
        if (!ctx) return resolve(file)
        ctx.translate(canvas.width / 2, canvas.height / 2)
        ctx.rotate(rad)
        ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2)
        canvas.toBlob((blob) => {
          if (!blob) return resolve(file)
          const name = (file.name || 'image').replace(/\.[^.]+$/, '') + '.jpg'
          resolve(new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() }))
        }, 'image/jpeg', 0.92)
      }
      img.onerror = () => {
        URL.revokeObjectURL(url)
        resolve(file)
      }
      img.src = url
    })
  }

  // Pass the room explicitly for batch uploads so switching conversations
  // mid-upload cannot redirect later files into the new room.
  // Size-aware upload deadline (min 60s, max 10m, assumes >= ~64 KB/s).
  const getUploadTimeoutMs = (file) => Math.min(
    10 * 60 * 1000,
    Math.max(60 * 1000, Math.ceil(((file && file.size) || 0) / (64 * 1024)) * 1000 + 30000)
  )

  const uploadSingleMediaWithProgress = useCallback((optimisticMsg) => {
    if (!optimisticMsg) return
    const { id: tempId, _rawFile: file, _kind: kind, _caption: customCaption, room_id: targetRoomId } = optimisticMsg

    const markFailed = (message) => {
      if (cancelledUploadsRef.current.has(tempId)) {
        cancelledUploadsRef.current.delete(tempId)
        return
      }
      updateMessageUploadState(tempId, {
        _uploading: false,
        _uploadFailed: true,
        _pending: false,
        _failReason: message
      })
      toast.error(message)
    }

    const storeState = useChatStore.getState()
    const targetConv = (storeState.conversations || []).find((c) => sameId(c.id, targetRoomId)) || activeConversation
    const targetBlocked = Boolean(targetConv?.blocked_by_me || targetConv?.blocked_me)
    if (targetBlocked) {
      markFailed('Unblock this user to send attachments')
      return
    }
    if (!file || !targetRoomId) {
      markFailed('Attachment unavailable. Please re-select the file.')
      return
    }
    if (activeUploadsRef.current[tempId]) return

    const formData = new FormData()
    formData.append('file', file, normalizeUploadFilename(file, kind || 'image'))
    formData.append('room_id', String(targetRoomId))
    formData.append('kind', kind || 'image')

    const startUpload = (initialToken, isRetry = false) => {
      if (cancelledUploadsRef.current.has(tempId)) return

      let authToken = initialToken || useChatStore.getState().chatToken || chatToken
      if (!authToken) {
        try { authToken = localStorage.getItem('jdlx_chat_token') } catch {}
      }
      if (!authToken) {
        markFailed('Session expired while uploading. Tap Retry to send again.')
        return
      }

      updateMessageUploadState(tempId, {
        _uploading: true,
        _pending: true,
        _uploadProgress: 0,
        _uploadFailed: false,
        _failed: false,
        _failReason: null
      })

      const xhr = new XMLHttpRequest()
      activeUploadsRef.current[tempId] = xhr

      // Hard deadline per upload attempt. Without it a stalled connection left
      // the bubble "uploading" forever (the only way out was manual cancel).
      xhr.timeout = getUploadTimeoutMs(file)

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          const percent = Math.min(98, Math.round((event.loaded / event.total) * 100))
          updateMessageUploadState(tempId, { _uploadProgress: percent })
        }
      }

      xhr.onload = async () => {
        delete activeUploadsRef.current[tempId]

        // The direct XHR bypasses apiFetch, so it must participate in the
        // same token rotation. On an expired access token, refresh once and
        // retry the same upload/bubble instead of failing.
        if (xhr.status === 401 && !isRetry) {
          let latestToken = null
          try {
            latestToken = localStorage.getItem('jdlx_chat_token')
          } catch { /* ignore storage error */ }

          if (!latestToken || latestToken === authToken) {
            const refreshResult = await refreshChatAccessToken()
            latestToken = refreshResult?.token || null
          }

          if (cancelledUploadsRef.current.has(tempId)) {
            cancelledUploadsRef.current.delete(tempId)
            return
          }
          if (latestToken && latestToken !== authToken) {
            startUpload(latestToken, true)
            return
          }
          markFailed('Session expired while uploading. Tap Retry to send again.')
          return
        }

        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const json = JSON.parse(xhr.responseText)
            if (json.success && json.data?.url) {
              if (cancelledUploadsRef.current.has(tempId)) {
                cancelledUploadsRef.current.delete(tempId)
                return
              }
              updateMessageUploadState(tempId, {
                _uploadProgress: 100,
                _uploading: false,
                _uploadFailed: false,
                media_url: json.data.url
              })
              const defaultCaptions = {
                image: '',
                audio: 'Sent an audio attachment',
                video: 'Sent a video attachment',
                document: 'Sent a document attachment'
              }
              const finalMessage = (customCaption && customCaption.trim())
                ? customCaption.trim()
                : (defaultCaptions[json.data.media_kind || kind] ?? '')

              const sendRes = await sendRoomMessage(
                targetRoomId,
                finalMessage,
                json.data.url,
                json.data.media_kind || kind,
                null,
                tempId,
                optimisticMsg?._clientId || null,
                true
              )
              if (sendRes?.success) {
                scrollToBottom(true)
              } else if (sendRes?.error) {
                toast.error(sendRes.error)
              }
              return
            }
          } catch (err) {
            console.warn('Upload parse error:', err)
          }
        }

        let serverErrorMsg = null
        try {
          const errJson = JSON.parse(xhr.responseText || '{}')
          serverErrorMsg = [errJson?.message, errJson?.error].find(
            (v) => typeof v === 'string' && v.trim()
          ) || null
        } catch { /* non-JSON body */ }

        const kindLabel = kind === 'image' ? 'photo' : (kind || 'file')
        markFailed(
          xhr.status === 401
            ? 'Session expired while uploading. Tap Retry to send again.'
            : (serverErrorMsg || `Upload failed. Tap Retry on ${kindLabel}.`)
        )
      }

      xhr.onerror = () => {
        delete activeUploadsRef.current[tempId]
        markFailed('Network error during upload. Tap Retry.')
      }

      xhr.ontimeout = () => {
        delete activeUploadsRef.current[tempId]
        markFailed('Upload timed out. Tap Retry to send again.')
      }

      xhr.onabort = () => {
        delete activeUploadsRef.current[tempId]
      }

      xhr.open('POST', `${API_BASE_URL}/chat/upload`)
      xhr.setRequestHeader('Authorization', `Bearer ${authToken}`)
      xhr.send(formData)
    }

    startUpload(useChatStore.getState().chatToken || chatToken)
  }, [API_BASE_URL, chatToken, activeConversation, sendRoomMessage, scrollToBottom, updateMessageUploadState])

  const uploadChatMedia = useCallback((file, kind, customCaption = null, targetRoomId = null) => {
    const roomId = targetRoomId || activeRoomId
    if (!roomId) {
      toast.error('Please select a conversation first')
      return false
    }
    const storeState = useChatStore.getState()
    const targetConv = (storeState.conversations || []).find((c) => sameId(c.id, roomId)) || activeConversation
    if (targetConv?.blocked_by_me || targetConv?.blocked_me) {
      toast.error('Unblock this user to send attachments')
      return false
    }
    if (!file) return false

    const localBlobUrl = URL.createObjectURL(file)
    const tempId = -Date.now() - Math.floor(Math.random() * 100000)
    const optimisticMsg = {
      id: tempId,
      room_id: roomId,
      user_id: chatUser?.id,
      sender_type: 'user',
      sender_name: chatUser?.name || 'You',
      username: chatUser?.username,
      message: (customCaption && customCaption.trim()) || '',
      media_url: localBlobUrl,
      _previewUrl: localBlobUrl,
      message_type: kind || 'document',
      created_at: new Date().toISOString(),
      is_read: 0,
      _pending: true,
      _uploading: true,
      _uploadProgress: 0,
      _uploadFailed: false,
      _failed: false,
      _rawFile: file,
      _caption: (customCaption && customCaption.trim()) || '',
      _kind: kind || 'document',
    }
    addOptimisticMediaMessage(optimisticMsg)
    scrollToBottom(true)
    uploadSingleMediaWithProgress(optimisticMsg)
    return true
  }, [activeRoomId, activeConversation, chatUser, addOptimisticMediaMessage, scrollToBottom, uploadSingleMediaWithProgress])

  const handleRetryUpload = useCallback((msg) => {
    if (!msg || !msg._rawFile) {
      toast.error('Cannot retry. Please re-select the file.')
      return
    }
    cancelledUploadsRef.current.delete(msg.id)
    uploadSingleMediaWithProgress(msg)
  }, [uploadSingleMediaWithProgress])

  const handleRetryAnyMessage = useCallback((msg) => {
    const strategy = classifyRetryStrategy(msg)
    if (strategy === 'none') return
    if (strategy === 'upload') {
      handleRetryUpload(msg)
      return
    }
    handleRetryMessage(msg)
  }, [handleRetryUpload, handleRetryMessage])

  const handleRetryAlbum = useCallback((albumMessages) => {
    (albumMessages || []).forEach((pm) => {
      if (pm && (pm._uploadFailed || pm._failed)) {
        handleRetryAnyMessage(pm)
      }
    })
  }, [handleRetryAnyMessage])

  const handleCancelUpload = useCallback((tempId) => {
    cancelledUploadsRef.current.add(tempId)
    if (activeUploadsRef.current[tempId]) {
      try { activeUploadsRef.current[tempId].abort() } catch {}
      delete activeUploadsRef.current[tempId]
    }
    removeOptimisticMessage(tempId)
    toast('Removed unsent message', { icon: '🗑️' })
  }, [removeOptimisticMessage])

  // ── PRE-SEND IMAGE PREVIEW & CAPTION MODAL HANDLERS ──
  const openImageSendPreview = async (files) => {
    if (isBlockedConversation) {
      toast.error('Unblock this user to send attachments')
      return
    }
    const fileList = Array.isArray(files) ? files : [files]
    if (!fileList.length) return
    const newItems = await Promise.all(
      fileList.map(async (file, idx) => {
        const url = URL.createObjectURL(file)
        const dims = await new Promise((res) => {
          const img = new Image()
          img.onload = () => res({ width: img.naturalWidth, height: img.naturalHeight })
          img.onerror = () => res({ width: 0, height: 0 })
          img.src = url
        })
        return {
          id: `img-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          url,
          rotation: 0,
          caption: '',
          width: dims.width,
          height: dims.height,
          size: file.size,
        }
      })
    )

    setImageSendModal((prev) => {
      if (prev && prev.items) {
        return {
          ...prev,
          items: [...prev.items, ...newItems],
        }
      }
      return {
        items: newItems,
        activeIndex: 0,
        showEmoji: false,
      }
    })
  }

  const handleCloseImageSendModal = useCallback(() => {
    const urlsToRevoke = []
    setImageSendModal((prev) => {
      if (prev?.items) {
        prev.items.forEach((item) => {
          if (item?.url) urlsToRevoke.push(item.url)
        })
      }
      return null
    })
    if (urlsToRevoke.length > 0) {
      setTimeout(() => {
        urlsToRevoke.forEach((url) => {
          try { URL.revokeObjectURL(url) } catch {}
        })
      }, 260)
    }
    if (fileInputRef.current) fileInputRef.current.value = ''
    if (addMoreImagesInputRef.current) addMoreImagesInputRef.current.value = ''
  }, [])

  const handleRotateActiveImage = useCallback(() => {
    setImageSendModal((prev) => {
      if (!prev || !prev.items[prev.activeIndex]) return prev
      const nextItems = [...prev.items]
      const cur = nextItems[prev.activeIndex]
      nextItems[prev.activeIndex] = {
        ...cur,
        rotation: (cur.rotation + 90) % 360,
      }
      return { ...prev, items: nextItems }
    })
  }, [])

  // Pre-Send Image Preview keyboard controls: ESC to dismiss, R to rotate
  useEffect(() => {
    if (!imageSendModal) return undefined
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        handleCloseImageSendModal()
      } else if ((e.key === 'r' || e.key === 'R') && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        handleRotateActiveImage()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [imageSendModal, handleCloseImageSendModal, handleRotateActiveImage])

  const handleCaptionChange = (val) => {
    setImageSendModal((prev) => {
      if (!prev || !prev.items[prev.activeIndex]) return prev
      const nextItems = [...prev.items]
      nextItems[prev.activeIndex] = {
        ...nextItems[prev.activeIndex],
        caption: val,
      }
      return { ...prev, items: nextItems }
    })
  }

  const handleRemovePreviewImage = (indexToRemove) => {
    setImageSendModal((prev) => {
      if (!prev) return null
      const target = prev.items[indexToRemove]
      if (target) {
        try { URL.revokeObjectURL(target.url) } catch {}
      }
      const nextItems = prev.items.filter((_, i) => i !== indexToRemove)
      if (!nextItems.length) {
        if (fileInputRef.current) fileInputRef.current.value = ''
        if (addMoreImagesInputRef.current) addMoreImagesInputRef.current.value = ''
        return null
      }
      // Removing an item BEFORE the active one shifts the active index left —
      // otherwise the viewport/caption silently move to a different photo
      // while the user keeps typing for the one they removed.
      const nextActive = Math.max(0, Math.min(
        prev.activeIndex > indexToRemove ? prev.activeIndex - 1 : prev.activeIndex,
        nextItems.length - 1
      ))
      return {
        ...prev,
        items: nextItems,
        activeIndex: nextActive,
      }
    })
  }

  const handleAddMoreImages = (e) => {
    if (isBlockedConversation) {
      toast.error('Unblock this user to send attachments')
      return
    }
    const files = Array.from(e.target.files || [])
    if (!files.length) return
    const imageFiles = files.filter((f) => getChatMediaKind(f) === 'image')
    if (imageFiles.length) {
      openImageSendPreview(imageFiles)
    }
    if (addMoreImagesInputRef.current) addMoreImagesInputRef.current.value = ''
  }

  const handleConfirmSendImages = async () => {
    if (isBlockedConversation) {
      toast.error('Unblock this user to send attachments')
      handleCloseImageSendModal()
      return
    }
    if (!imageSendModal || !activeRoomId) return
    if (isSendingRef.current) return
    isSendingRef.current = true

    try {
      const itemsToSend = [...imageSendModal.items]
      const currentTargetRoomId = activeRoomId
      handleCloseImageSendModal()

      for (const item of itemsToSend) {
      try {
        let fileToProcess = item.file
        if (item.rotation % 360 !== 0) {
          fileToProcess = await applyRotationToFile(fileToProcess, item.rotation)
        }
        const compressedFile = await compressImageFile(fileToProcess)
        const localBlobUrl = URL.createObjectURL(compressedFile)
        const tempId = -Date.now() - Math.floor(Math.random() * 100000)

        const optimisticMsg = {
          id: tempId,
          room_id: currentTargetRoomId,
          user_id: chatUser?.id,
          sender_type: 'user',
          sender_name: chatUser?.name || 'You',
          username: chatUser?.username,
          message: item.caption?.trim() || '',
          media_url: localBlobUrl,
          _previewUrl: localBlobUrl,
          message_type: 'image',
          created_at: new Date().toISOString(),
          is_read: 0,
          _pending: true,
          _uploading: true,
          _uploadProgress: 0,
          _uploadFailed: false,
          _failed: false,
          _rawFile: compressedFile,
          _caption: item.caption?.trim() || '',
          _kind: 'image',
        }

        addOptimisticMediaMessage(optimisticMsg)
        scrollToBottom(true)

        // Upload in background with circular progress ring
        uploadSingleMediaWithProgress(optimisticMsg)
      } catch (err) {
        console.warn('Error processing image:', err)
        toast.error('Failed to prepare image for sending')
        }
      }
    } finally {
      isSendingRef.current = false
    }
  }

  const CHAT_MEDIA_LIMITS = { audio: 15, video: 30, document: 20 }

  const getChatMediaKind = (file) => {
    if (!file) return null
    const type = (file.type || '').toLowerCase()
    const name = (file.name || '').toLowerCase()
    if (type.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif|bmp|avif)$/.test(name)) return 'image'
    if (type.startsWith('audio/') || /\.(mp3|m4a|ogg|aac|wav)$/.test(name)) return 'audio'
    if (type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/.test(name)) return 'video'
    if (type === 'application/pdf' || name.endsWith('.pdf')) return 'document'
    return null
  }

  // Shared by the file picker and drag-drop: process every selected file, not
  // just the first one. Images keep the existing preview/caption flow; other
  // supported files are validated per file and uploaded sequentially.
  const processSelectedMediaFiles = async (files) => {
    if (isBlockedConversation) {
      toast.error('Unblock this user to send attachments')
      return
    }
    if (!activeRoomId) {
      toast.error('Please select a conversation first')
      return
    }

    const list = Array.from(files || [])
    if (!list.length) return

    // Anchor the whole batch to the conversation that was open on selection.
    const targetRoomId = activeRoomId
    const imageFiles = []
    const mediaFiles = []
    const oversized = []
    const unsupported = []

    list.forEach((file) => {
      const kind = getChatMediaKind(file)
      if (!kind) {
        unsupported.push(file)
        return
      }
      if (kind === 'image') {
        imageFiles.push(file)
        return
      }
      if (file.size > CHAT_MEDIA_LIMITS[kind] * 1024 * 1024) {
        oversized.push({ file, kind })
        return
      }
      mediaFiles.push({ file, kind })
    })

    if (oversized.length) {
      const { file, kind } = oversized[0]
      const label = kind === 'audio' ? 'Audio' : kind === 'video' ? 'Video' : 'Document'
      const extra = oversized.length > 1 ? ` (+${oversized.length - 1} more skipped)` : ''
      toast.error(`${label} size must be under ${CHAT_MEDIA_LIMITS[kind]}MB: ${file.name}${extra}`)
    }

    if (!imageFiles.length && !mediaFiles.length) {
      if (unsupported.length) {
        toast.error('Only images, audio, video or PDF documents are supported')
      }
      return
    }

    if (unsupported.length) {
      toast.error(`${unsupported.length} unsupported file${unsupported.length > 1 ? 's were' : ' was'} skipped`)
    }

    if (imageFiles.length) {
      await openImageSendPreview(imageFiles)
    }

    for (const { file, kind } of mediaFiles) {
      await uploadChatMedia(file, kind, null, targetRoomId)
    }
  }

  const handleMediaSelect = async (e) => {
    const files = Array.from(e.target.files || [])
    if (!files.length) return
    try {
      await processSelectedMediaFiles(files)
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handlePaste = useCallback(async (e) => {
    if (!activeRoomId || isBlockedConversation || uploadingImage || imageSendModal) return
    const items = e.clipboardData?.items
    if (!items || !items.length) return
    const imageFiles = []
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) {
          const namedFile = new File([file], `screenshot_${Date.now()}.png`, { type: file.type })
          imageFiles.push(namedFile)
        }
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault()
      await openImageSendPreview(imageFiles)
    }
  }, [activeRoomId, isBlockedConversation, uploadingImage, imageSendModal, openImageSendPreview])

  // Window-level paste listener: Catch screenshots / Ctrl+V even when textarea isn't focused
  useEffect(() => {
    if (!activeRoomId) return undefined

    const handleWindowPaste = async (e) => {
      if (isBlockedConversation || imageSendModal || uploadingImage) return

      // Don't intercept if user is typing into other inputs like search or settings
      const activeEl = document.activeElement
      if (
        activeEl &&
        activeEl !== textareaRef.current &&
        (activeEl.tagName === 'INPUT' || (activeEl.tagName === 'TEXTAREA' && activeEl !== textareaRef.current))
      ) {
        return
      }

      const items = e.clipboardData?.items
      if (!items || !items.length) return

      const imageFiles = []
      for (let i = 0; i < items.length; i++) {
        const item = items[i]
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile()
          if (file) {
            const namedFile = new File([file], `screenshot_${Date.now()}.png`, { type: file.type })
            imageFiles.push(namedFile)
          }
        }
      }

      if (imageFiles.length > 0) {
        e.preventDefault()
        await openImageSendPreview(imageFiles)
      }
    }

    window.addEventListener('paste', handleWindowPaste)
    return () => window.removeEventListener('paste', handleWindowPaste)
  }, [activeRoomId, isBlockedConversation, imageSendModal, uploadingImage, openImageSendPreview])

  // Desktop Drag & Drop: Drag files over chat window to reveal luxury dropzone
  useEffect(() => {
    if (!activeRoomId || isBlockedConversation) return undefined

    const handleWindowDragEnter = (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files')) {
        dragCounterRef.current += 1
        setIsDraggingOver(true)
      }
    }

    const handleWindowDragOver = (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy'
      }
    }

    const handleWindowDragLeave = (e) => {
      e.preventDefault()
      e.stopPropagation()
      dragCounterRef.current -= 1
      if (dragCounterRef.current <= 0) {
        dragCounterRef.current = 0
        setIsDraggingOver(false)
      }
    }

    const handleWindowDrop = async (e) => {
      e.preventDefault()
      e.stopPropagation()
      dragCounterRef.current = 0
      setIsDraggingOver(false)

      if (!activeRoomId || imageSendModal) return
      const files = Array.from(e.dataTransfer?.files || [])
      if (!files.length) return

      await processSelectedMediaFiles(files)
    }

    window.addEventListener('dragenter', handleWindowDragEnter)
    window.addEventListener('dragover', handleWindowDragOver)
    window.addEventListener('dragleave', handleWindowDragLeave)
    window.addEventListener('drop', handleWindowDrop)

    return () => {
      window.removeEventListener('dragenter', handleWindowDragEnter)
      window.removeEventListener('dragover', handleWindowDragOver)
      window.removeEventListener('dragleave', handleWindowDragLeave)
      window.removeEventListener('drop', handleWindowDrop)
    }
  }, [activeRoomId, isBlockedConversation, imageSendModal, processSelectedMediaFiles])

  const releaseRecordingStream = () => {
    const stream = activeRecordingStreamRef.current
    activeRecordingStreamRef.current = null
    if (stream) {
      try { stream.getTracks().forEach((track) => track.stop()) } catch {}
    }
  }

  const startVoiceRecording = async () => {
    if (isBlockedConversation) {
      toast.error('Unblock this user to send voice notes')
      return
    }
    // Single recorder at a time. On touch devices this same button receives
    // BOTH the gesture events and the synthetic click browsers fire after
    // touchend — without these guards one tap launches two MediaRecorders
    // into the shared chunk buffer (corrupt note + a leaked mic stream), and
    // a click after hold-release instantly starts a stray new recording.
    if (recordingStartInFlightRef.current || mediaRecorderRef.current || activeRecordingStreamRef.current) {
      return
    }
    if (Date.now() - lastVoiceTouchEndAtRef.current < 600) {
      return
    }
    if (!activeRoomId) {
      toast.error('Please select a conversation first')
      return
    }
    voiceRecordingRoomRef.current = activeRoomId
    if (
      typeof navigator === 'undefined'
      || !navigator.mediaDevices?.getUserMedia
      || typeof MediaRecorder === 'undefined'
    ) {
      toast.error('Voice recording is not supported in this browser')
      return
    }
    // Discard any previous un-sent voice review
    if (voiceReview?.url) {
      try { URL.revokeObjectURL(voiceReview.url) } catch {}
      setVoiceReview(null)
    }
    let stream = null
    recordingStartInFlightRef.current = true
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      activeRecordingStreamRef.current = stream
      // Prefer audio/mp4 (AAC) for universal playback on iOS Safari, Android, and Desktop,
      // falling back to audio/webm or audio/ogg if unsupported.
      const candidates = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg']
      let preferred = ''
      for (const mime of candidates) {
        if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime)) {
          preferred = mime
          break
        }
      }
      const recorder = new MediaRecorder(stream, preferred ? { mimeType: preferred } : undefined)
      recordingChunksRef.current = []
      isCancelledRecordingRef.current = false
      isReviewingRef.current = false

      recorder.ondataavailable = (event) => {
        if (event.data.size) recordingChunksRef.current.push(event.data)
      }
      recorder.onstop = async () => {
        try { stream.getTracks().forEach((track) => track.stop()) } catch {}
        if (activeRecordingStreamRef.current === stream) activeRecordingStreamRef.current = null
        if (isCancelledRecordingRef.current) {
          isCancelledRecordingRef.current = false
          recordingChunksRef.current = []
          return
        }
        const mimeType = recorder.mimeType || (recordingChunksRef.current[0] && recordingChunksRef.current[0].type) || 'audio/mp4'
        const blob = new Blob(recordingChunksRef.current, { type: mimeType })
        if (blob.size) {
          const lower = mimeType.toLowerCase()
          const ext = (lower.includes('mp4') || lower.includes('m4a') || lower.includes('aac'))
            ? 'm4a'
            : lower.includes('ogg')
              ? 'ogg'
              : 'webm'
          const file = new File([blob], `voice-${Date.now()}.${ext}`, { type: blob.type || (ext === 'm4a' ? 'audio/mp4' : 'audio/webm') })

          if (isReviewingRef.current) {
            isReviewingRef.current = false
            const url = URL.createObjectURL(blob)
            setVoiceReview({
              file,
              url,
              duration: currentDurationRef.current || 0,
              isPlaying: false,
              currentTime: 0,
            })
          } else {
            // Anchor the send to the room the recording was STARTED in — the
            // recorder can outlive a room switch, and uploadChatMedia would
            // otherwise resolve the room at call time (wrong conversation).
            await uploadChatMedia(file, 'audio', null, voiceRecordingRoomRef.current)
          }
        }
      }

      recorder.start()
      triggerHaptic('medium')
      mediaRecorderRef.current = recorder
      setIsRecording(true)
      setRecordingDuration(0)
      currentDurationRef.current = 0
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current)
      recordingTimerRef.current = setInterval(() => {
        setRecordingDuration((prev) => {
          const next = prev + 1
          currentDurationRef.current = next
          return next
        })
      }, 1000)
    } catch (err) {
      try { stream?.getTracks().forEach((track) => track.stop()) } catch {}
      if (activeRecordingStreamRef.current === stream) activeRecordingStreamRef.current = null
      const name = err?.name || ''
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
        toast.error('Microphone permission denied')
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        toast.error('No microphone found on this device')
      } else if (name === 'NotSupportedError' || name === 'NotReadableError') {
        toast.error('Microphone is busy or not supported')
      } else {
        toast.error('Could not start recording. Please try again.')
      }
      console.warn('Voice recording error:', err)
    } finally {
      recordingStartInFlightRef.current = false
    }
  }

  // Stop recording to review (WhatsApp Pause/Review feature)
  const stopVoiceRecordingToReview = () => {
    isReviewingRef.current = true
    setIsVoiceLocked(false)
    setVoiceSlideX(0)
    setVoiceSlideY(0)
    isTouchRecordingRef.current = false
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current)
    try {
      mediaRecorderRef.current?.stop()
    } catch {
      /* ignore */
    }
    mediaRecorderRef.current = null
    releaseRecordingStream()
    setIsRecording(false)
    setRecordingDuration(0)
  }

  const stopVoiceRecording = () => {
    triggerHaptic('light')
    isReviewingRef.current = false
    setIsVoiceLocked(false)
    setVoiceSlideX(0)
    setVoiceSlideY(0)
    isTouchRecordingRef.current = false
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current)
    try {
      mediaRecorderRef.current?.stop()
    } catch {
      /* ignore */
    }
    mediaRecorderRef.current = null
    releaseRecordingStream()
    setIsRecording(false)
    setRecordingDuration(0)
  }

  const cancelVoiceRecording = () => {
    triggerHaptic('error')
    isCancelledRecordingRef.current = true
    isReviewingRef.current = false
    setIsVoiceLocked(false)
    setVoiceSlideX(0)
    setVoiceSlideY(0)
    isTouchRecordingRef.current = false
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current)
    try {
      mediaRecorderRef.current?.stop()
    } catch {
      /* ignore */
    }
    mediaRecorderRef.current = null
    releaseRecordingStream()
    setIsRecording(false)
    setRecordingDuration(0)
    toast('Recording cancelled', { icon: '🗑️' })
  }

  // Mobile Voice Gestures: Hold-to-speak, Slide-to-cancel, Slide-up Lock
  const handleMicTouchStart = (e) => {
    if (uploadingImage || isBlockedConversation) return
    const touch = e.touches[0]
    voiceTouchStartRef.current = { x: touch.clientX, y: touch.clientY, time: Date.now() }
    isTouchRecordingRef.current = true
    setIsVoiceLocked(false)
    setVoiceSlideX(0)
    setVoiceSlideY(0)
    startVoiceRecording()
  }

  const handleMicTouchMove = (e) => {
    if (!isTouchRecordingRef.current || isVoiceLocked || e.touches.length !== 1) return
    const touch = e.touches[0]
    const deltaX = touch.clientX - voiceTouchStartRef.current.x
    const deltaY = touch.clientY - voiceTouchStartRef.current.y

    // Left slide to cancel:
    if (deltaX < 0) {
      setVoiceSlideX(deltaX)
      if (deltaX <= -80) {
        isTouchRecordingRef.current = false
        setIsVoiceLocked(false)
        setVoiceSlideX(0)
        setVoiceSlideY(0)
        cancelVoiceRecording()
        return
      }
    } else {
      setVoiceSlideX(0)
    }

    // Upward slide to lock:
    if (deltaY < 0) {
      setVoiceSlideY(deltaY)
      if (deltaY <= -55) {
        setIsVoiceLocked(true)
        triggerHaptic('medium')
        setVoiceSlideX(0)
        setVoiceSlideY(0)
        return
      }
    } else {
      setVoiceSlideY(0)
    }
  }

  const handleMicTouchEnd = () => {
    if (!isTouchRecordingRef.current) return
    isTouchRecordingRef.current = false
    // Stamp the gesture end: the browser fires a synthetic click on the mic
    // button right after this, which must not start a new recording.
    lastVoiceTouchEndAtRef.current = Date.now()
    setVoiceSlideX(0)
    setVoiceSlideY(0)

    if (isVoiceLocked) {
      return
    }

    const duration = Date.now() - voiceTouchStartRef.current.time
    if (duration < 380) {
      // Tap: keep hands-free recording active
      setIsVoiceLocked(true)
      triggerHaptic('light')
    } else {
      // Hold-to-talk release: send immediately!
      stopVoiceRecording()
    }
  }

  // Review mode handlers
  const discardVoiceReview = () => {
    if (voiceReview?.url) {
      try { URL.revokeObjectURL(voiceReview.url) } catch {}
    }
    if (reviewAudioRef.current) {
      try { reviewAudioRef.current.pause() } catch {}
    }
    setVoiceReview(null)
    setReviewPlaybackRate(1)
    toast('Voice note discarded', { icon: '🗑️' })
  }

  // Discard voice review on Escape key
  useEffect(() => {
    if (!voiceReview) return undefined
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        discardVoiceReview()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [voiceReview])

  // Release the microphone if the screen unmounts mid-recording.
  useEffect(() => () => {
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current)
    try { activeRecordingStreamRef.current?.getTracks().forEach((track) => track.stop()) } catch {}
    activeRecordingStreamRef.current = null
  }, [])

  // Clean up active voice review when switching conversation
  useEffect(() => {
    if (voiceReview?.url) {
      try { URL.revokeObjectURL(voiceReview.url) } catch {}
      setVoiceReview(null)
    }
    // An in-progress recording belongs to the room it started in: switching
    // conversations cancels it instead of letting the user send it from (or
    // into) the wrong chat.
    if (mediaRecorderRef.current || activeRecordingStreamRef.current) {
      cancelVoiceRecording()
    }
    voiceRecordingRoomRef.current = null
  }, [activeRoomId])

  const sendReviewedVoiceNote = async () => {
    if (!voiceReview?.file) return
    const fileToSend = voiceReview.file
    const urlToRevoke = voiceReview.url
    if (reviewAudioRef.current) {
      try { reviewAudioRef.current.pause() } catch {}
    }
    setReviewPlaybackRate(1)
    // uploadChatMedia never throws — it returns true only on success. The
    // review bar must stay mounted on failure: the review's File is the only
    // reference to the recording, so clearing it up front destroyed the note
    // on any failed upload, leaving the user with just a toast.
    const ok = await uploadChatMedia(fileToSend, 'audio')
    if (ok) {
      setVoiceReview(null)
      try { URL.revokeObjectURL(urlToRevoke) } catch {}
    }
  }

  const toggleReviewPlay = () => {
    if (!reviewAudioRef.current) return
    if (voiceReview?.isPlaying) {
      reviewAudioRef.current.pause()
      setVoiceReview((prev) => prev ? { ...prev, isPlaying: false } : null)
    } else {
      reviewAudioRef.current.play().then(() => {
        setVoiceReview((prev) => prev ? { ...prev, isPlaying: true } : null)
      }).catch((e) => console.warn('Review playback error:', e))
    }
  }

  const handleReviewScrub = (e) => {
    if (!reviewAudioRef.current || !voiceReview) return
    const rect = e.currentTarget.getBoundingClientRect()
    const clickX = e.clientX - rect.left
    const percent = Math.max(0, Math.min(1, clickX / rect.width))
    const total = voiceReview.duration || reviewAudioRef.current.duration || 1
    const targetTime = percent * total
    if (!isNaN(targetTime) && isFinite(targetTime)) {
      reviewAudioRef.current.currentTime = targetTime
      setVoiceReview((prev) => prev ? { ...prev, currentTime: targetTime } : null)
    }
  }

  const cycleReviewSpeed = (e) => {
    e?.stopPropagation?.()
    const rates = [1, 1.5, 2]
    const nextIdx = (rates.indexOf(reviewPlaybackRate) + 1) % rates.length
    const nextRate = rates[nextIdx]
    setReviewPlaybackRate(nextRate)
    if (reviewAudioRef.current) {
      reviewAudioRef.current.playbackRate = nextRate
    }
  }

  // 8. Global User Search in Add Friend modal
  const handleGlobalSearch = async (e) => {
    if (e) e.preventDefault()
    const trimmed = globalSearchQuery.trim()
    if (!trimmed) return

    setSearchingGlobal(true)
    try {
      const results = await searchUsers(trimmed)
      setGlobalSearchResults(results || [])
    } finally {
      setSearchingGlobal(false)
    }
  }

  // Live debounced search as user types in Add Friend modal
  useEffect(() => {
    const trimmed = globalSearchQuery.trim()
    if (!trimmed) {
      setGlobalSearchResults([])
      setSearchingGlobal(false)
      return
    }

    if (trimmed.length < 2) {
      setGlobalSearchResults([])
      setSearchingGlobal(false)
      return
    }

    setSearchingGlobal(true)
    const timer = setTimeout(async () => {
      try {
        const results = await searchUsers(trimmed)
        setGlobalSearchResults(results || [])
      } catch (err) {
        console.error('Live user search failed:', err)
      } finally {
        setSearchingGlobal(false)
      }
    }, 280)

    return () => clearTimeout(timer)
  }, [globalSearchQuery, searchUsers])

  // 9. Send Friend Request
  const handleSendFriendRequest = async (targetUser) => {
    setRequestActionLoading(targetUser.id)
    try {
      const res = await sendFriendRequest(targetUser.id, targetUser.username)
      if (res.success) {
        toast.success(`Friend request sent to @${targetUser.username}!`)
        // Update local search results to show pending
        setGlobalSearchResults((prev) =>
          prev.map((u) => (sameId(u.id, targetUser.id) ? { ...u, friend_status: 'pending_sent' } : u))
        )
      } else {
        toast.error(res.error || 'Failed to send request')
      }
    } finally {
      setRequestActionLoading(null)
    }
  }

  // 10. Respond to Friend Request (Accept / Decline)
  const handleRespondRequest = async (reqId, action) => {
    setRequestActionLoading(reqId)
    try {
      const res = await respondFriendRequest(reqId, action)
      if (res.success) {
        if (action === 'accept') {
          toast.success('Friend connected! Starting chat...')
          setShowAddFriendModal(false)
          if (res.data?.room_id) {
            await fetchConversations()
            const matching = useChatStore.getState().conversations.find((c) => sameId(c.id, res.data.room_id))
            if (matching) {
              await handleSelectConversation(matching)
            }
          }
        } else {
          toast('Request declined', { icon: 'ℹ️' })
        }
      } else {
        toast.error(res.error || 'Action failed')
      }
    } finally {
      setRequestActionLoading(null)
    }
  }

  // 11. Open direct 1-to-1 chat immediately with a user
  const [startingChatUserId, setStartingChatUserId] = useState(null)
  const handleDirectChatStart = async (targetUser) => {
    if (!targetUser?.id || sameId(startingChatUserId, targetUser.id)) return

    // Instant local shortcut: if conversation already in state, switch in 0ms without waiting!
    const existing = conversations.find((c) =>
      sameId(c.other_user?.id, targetUser.id) ||
      sameId(c.user_two_id, targetUser.id) ||
      c.contact_username === targetUser.username
    )
    if (existing) {
      setShowAddFriendModal(false)
      handleSelectConversation(existing)
      return
    }

    setStartingChatUserId(targetUser.id)
    try {
      const res = await openDirectChat(targetUser.id)
      if (res.success && res.conversation) {
        setShowAddFriendModal(false)
        setMobileView('chat')
        scrollToBottom(false)
        toast.success(`Chat opened with @${targetUser.username}!`, { icon: '💬' })
      } else {
        toast.error(res.error || 'Could not open chat')
      }
    } finally {
      setStartingChatUserId(null)
    }
  }

  const handleReplyToStatus = useCallback(async ({ user, status, replyText }) => {
    if (!user?.user_id || !replyText?.trim()) return false
    let targetConv = getConversationForFriend({ friend_id: user.user_id, username: user.username })
    if (!targetConv) {
      const res = await openDirectChat(user.user_id)
      if (!res?.success || !res?.conversation) {
        toast.error(res?.error || 'Could not open chat to reply')
        return false
      }
      targetConv = res.conversation
    }
    const snippet = (status?.text_content || '').trim()
    const preview = snippet
      ? snippet.slice(0, 70) + (snippet.length > 70 ? '…' : '')
      : (status?.status_type === 'video' ? 'Video status' : status?.status_type === 'image' ? 'Photo status' : 'Status update')
    const msgBody = `Replied to status ("${preview}"):\n${replyText.trim()}`
    const sent = await sendRoomMessage(targetConv.id, msgBody, null, 'text')
    if (sent?.success === false) {
      toast.error(sent.error || 'Could not send status reply')
      return false
    }
    trackInnovationEvent('status_stories', 'status_replied')
    return true
  }, [getConversationForFriend, openDirectChat, sendRoomMessage, trackInnovationEvent])

  // 12. Handle clicking a notification in the Notifications Drawer
  const handleNotificationClick = async (n) => {
    if (!n) return

    // 1. Mark as read immediately if not already read
    if (!n.is_read) {
      markNotificationRead(n.id)
    }

    // 2. If notification has a room_id, navigate to that chat
    if (n.room_id) {
      let targetConv = conversations.find((c) => sameId(c.id, n.room_id))
      if (!targetConv) {
        await fetchConversations()
        targetConv = useChatStore.getState().conversations.find((c) => sameId(c.id, n.room_id))
      }

      if (targetConv) {
        setShowNotificationsDrawer(false)
        handleSelectConversation(targetConv)
        return
      }
    }

    // 3. If notification is about a Friend Request
    const lowerTitle = (n.title || '').toLowerCase()
    const lowerMsg = (n.message || '').toLowerCase()
    if (lowerTitle.includes('friend request') || lowerMsg.includes('friend request')) {
      setShowNotificationsDrawer(false)
      setShowAddFriendModal(true)
      setFriendModalTab('requests')
      fetchFriendsAndRequests()
      return
    }

    // 3b. Contact Suggestion / Joined notification -> open Contact Suggestions
    if (
      lowerTitle.includes('contact on jdlx')
      || lowerMsg.includes('using jdlx chat')
      || lowerMsg.includes('now on jdlx chat')
    ) {
      setShowNotificationsDrawer(false)
      setShowAddFriendModal(true)
      setFriendModalTab('contacts')
      fetchContactSuggestions()
      return
    }

    // 4. If notification mentions @username
    const usernameMatch = n.message?.match(/@([a-zA-Z0-9_\.]+)/)
    if (usernameMatch) {
      const uname = usernameMatch[1]
      let targetConv = conversations.find(
        (c) => (c.contact_username || '').toLowerCase() === uname.toLowerCase()
      )
      if (!targetConv) {
        await fetchConversations()
        targetConv = useChatStore.getState().conversations.find(
          (c) => (c.contact_username || '').toLowerCase() === uname.toLowerCase()
        )
      }
      if (targetConv) {
        setShowNotificationsDrawer(false)
        handleSelectConversation(targetConv)
        return
      }
    }

    // Otherwise, close drawer
    setShowNotificationsDrawer(false)
  }

  // 13. Copy Invite Link & Share (SMS / WhatsApp / Contact Sync)
  const searchedPhoneCandidate = useMemo(
    () => extractSearchablePhone(globalSearchQuery),
    [globalSearchQuery]
  )
  const isSearchingOwnPhone = Boolean(
    searchedPhoneCandidate && normalizeIndianPhone(chatUser?.phone) === searchedPhoneCandidate
  )

  const unconnectedContactSuggestions = useMemo(
    () => (contactSuggestions || []).filter((u) => u.friend_status !== 'friends'),
    [contactSuggestions]
  )

  const filteredContactSuggestions = useMemo(() => {
    const q = contactsTabFilter.trim().toLowerCase()
    if (!q) return contactSuggestions || []
    return (contactSuggestions || []).filter((u) =>
      `${u.contact_name || ''} ${u.name || ''} ${u.username || ''}`.toLowerCase().includes(q)
    )
  }, [contactSuggestions, contactsTabFilter])

  const filteredUnregisteredContacts = useMemo(() => {
    const q = contactsTabFilter.trim().toLowerCase()
    if (!q) return unregisteredContacts || []
    return (unregisteredContacts || []).filter((c) =>
      `${c.contact_name || ''} ${c.phone || ''}`.toLowerCase().includes(q)
    )
  }, [unregisteredContacts, contactsTabFilter])

  const handleCopyInviteLink = async () => {
    const link = inviteInfo?.invite_url || `${window.location.origin}/chat/login?ref=@${chatUser?.username || 'member'}`
    const copied = await copyTextToClipboard(link)
    if (copied) toast.success('Invite link copied to clipboard!', { icon: '📋' })
    else toast.error('Could not copy invite link')
  }

  const handleShareInviteWhatsapp = async () => {
    const text = buildInviteMessage({ inviteInfo, chatUser, brandName: chatBrandName })
    await inviteViaWhatsApp({ message: text })
  }

  const handleShareInviteSms = async () => {
    const text = buildInviteMessage({ inviteInfo, chatUser, brandName: chatBrandName })
    await inviteViaSms({ message: text })
  }

  const handleInvitePhoneViaSms = async (phone, recipientName = '') => {
    const text = buildInviteMessage({ recipientName, inviteInfo, chatUser, brandName: chatBrandName })
    const ok = await inviteViaSms({ phone, message: text })
    if (!ok) toast.error('Could not open SMS app')
  }

  const handleInvitePhoneViaWhatsapp = async (phone, recipientName = '') => {
    const text = buildInviteMessage({ recipientName, inviteInfo, chatUser, brandName: chatBrandName })
    const ok = await inviteViaWhatsApp({ phone, message: text })
    if (!ok) toast.error('Could not open WhatsApp')
  }

  const handleSyncContactsAction = async ({ requestPermission = true } = {}) => {
    if (!isCapacitorNative()) {
      if (isWebContactPickerSupported()) {
        try {
          const picked = await pickWebContacts()
          if (!picked.length) return
          const res = await syncDeviceContacts({ manualContacts: picked })
          if (res.success) {
            toast.success(`Synced ${picked.length} contacts — ${res.registered_count || 0} on ${chatBrandName}`)
          } else {
            toast.error(res.error || 'Could not sync contacts')
          }
        } catch (err) {
          if (err?.name !== 'AbortError') {
            toast.error('Could not open browser contact picker')
          }
        }
        return
      }
      await fetchContactSuggestions()
      toast.success('Contact suggestions refreshed')
      return
    }

    const res = await syncDeviceContacts({ requestPermission })
    const nextStatus = await getAppPermissionsStatus()
    setAppPermissions(nextStatus)
    if (res.needsPermission) {
      toast.error('Contacts permission is needed to find friends from your phonebook')
      return
    }
    if (res.success) {
      toast.success(
        res.registered_count > 0
          ? `${res.registered_count} contact${res.registered_count > 1 ? 's' : ''} found on ${chatBrandName}!`
          : `Synced ${res.synced_count || 0} phonebook contacts`
      )
    } else {
      toast.error(res.error || 'Could not sync contacts')
    }
  }

  const handleRequestPermissionFromSettings = async (alias) => {
    setRequestingPermAlias(alias)
    const startedAt = Date.now()
    try {
      const updated = await requestSingleAppPermission(alias)
      setAppPermissions(updated)
      if (updated?.[alias] === 'granted') {
        toast.success('Permission granted!')
        if (alias === 'contacts') {
          syncDeviceContacts({ requestPermission: false }).catch(() => {})
        }
      } else if (Date.now() - startedAt < 200) {
        // Android suppressed the popup (permanently denied): take user straight to App Settings.
        toast('Opening Android App Settings to allow this permission…', { icon: '⚙️' })
        await openNativeAppSettings()
      } else {
        toast('Enable the permission in Android Settings to use this feature', { icon: '⚙️' })
      }
    } finally {
      setRequestingPermAlias('')
    }
  }

  const handleEnablePush = async () => {
    const res = await enablePushNotifications()
    if (res?.success) {
      setShowPushPrompt(false)
      toast.success('Notifications enabled for friend requests')
    } else {
      toast.error(res?.error || 'Could not enable notifications')
    }
  }

  const handleLogout = () => {
    chatLogout(true)
    navigate('/chat/login', { replace: true })
    toast.success(`Logged out from ${chatBrandName}`)
  }

  // Parse UTC timestamp reliably across all browsers and Android/iOS WebViews
  const parseUtcDate = (isoString) => {
    if (!isoString) return null
    let str = String(isoString).trim()
    if (!str) return null
    // If SQLite/Turso timestamp arrives as "YYYY-MM-DD HH:MM:SS" without "Z" or timezone
    if (!str.endsWith('Z') && !str.includes('+') && !str.includes('-', 10)) {
      if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(str)) {
        str = str.replace(' ', 'T') + 'Z'
      }
    }
    const d = new Date(str)
    return isNaN(d.getTime()) ? null : d
  }

  // Format timestamp inside active message bubbles: always show exact local device time (e.g. 12:04 pm)
  const formatMessageTime = (isoString) => {
    const d = parseUtcDate(isoString)
    if (!d) return ''
    try {
      return timeFormatter.format(d)
    } catch {
      return ''
    }
  }

  // Format timestamp for conversation list and notification feeds (smart Today / Yesterday / Date)
  const formatTime = (isoString) => {
    const d = parseUtcDate(isoString)
    if (!d) return ''
    try {
      const now = new Date()
      const isToday = d.toDateString() === now.toDateString()
      if (isToday) {
        return timeFormatter.format(d)
      }
      const yesterday = new Date(now)
      yesterday.setDate(now.getDate() - 1)
      if (d.toDateString() === yesterday.toDateString()) {
        return 'Yesterday'
      }
      return shortDateFormatter.format(d)
    } catch {
      return ''
    }
  }

  // Format sticky floating date separator (Today, Yesterday, Mon, Nov 9, 2026)
  const formatMessageDateDivider = (isoString) => {
    const d = parseUtcDate(isoString)
    if (!d) return 'Today'
    try {
      const now = new Date()
      if (d.toDateString() === now.toDateString()) {
        return 'Today'
      }
      const yesterday = new Date(now)
      yesterday.setDate(now.getDate() - 1)
      if (d.toDateString() === yesterday.toDateString()) {
        return 'Yesterday'
      }
      const isSameYear = d.getFullYear() === now.getFullYear()
      return (isSameYear ? dividerDateFormatter : dividerDateWithYearFormatter).format(d)
    } catch {
      return 'Today'
    }
  }

  // Filter & sort conversations in left pane (pinned chats on top + tab filter)
  const filteredConversations = useMemo(() => {
    let list = (conversations || []).filter((c) => {
      if (!conversationFilter.trim()) return true
      const q = conversationFilter.toLowerCase()
      const contactKey = getContactKey(c)
      const customNick = contactCustomData[contactKey]?.nickname
      return (
        (c.contact_name && c.contact_name.toLowerCase().includes(q)) ||
        (customNick && customNick.toLowerCase().includes(q)) ||
        (c.contact_username && c.contact_username.toLowerCase().includes(q)) ||
        (c.last_message && c.last_message.toLowerCase().includes(q))
      )
    })

    if (conversationTabFilter === 'unread') {
      list = list.filter((c) => (c.unread_count || 0) > 0)
    } else if (conversationTabFilter === 'pinned') {
      list = list.filter((c) => pinnedRoomIds.some((id) => sameId(id, c.id)))
    }

    return list.slice().sort((a, b) => {
      const aPinned = pinnedRoomIds.some((id) => sameId(id, a.id))
      const bPinned = pinnedRoomIds.some((id) => sameId(id, b.id))
      if (aPinned && !bPinned) return -1
      if (!aPinned && bPinned) return 1
      return 0
    })
  }, [conversations, conversationFilter, conversationTabFilter, pinnedRoomIds, contactCustomData, getContactKey])

  const unreadConversationsCount = useMemo(() => {
    return (conversations || []).filter((c) => (c.unread_count || 0) > 0).length
  }, [conversations])

  const pinnedConversationsCount = useMemo(() => {
    return (conversations || []).filter((c) => pinnedRoomIds.some((id) => sameId(id, c.id))).length
  }, [conversations, pinnedRoomIds])

  // Helper: Detect whether a message is a valid photo/image attachment
  const isChatImageMessage = useCallback((m) => {
    if (!m || !m.media_url) return false
    if (m.deleted || m.message_type === 'deleted') return false
    if (m._locked || m.message === '🔒 [Encrypted Message]') return false
    return getChatAttachmentKind(m) === 'image'
  }, [])

  // Cluster consecutive image messages from same sender within 60s into Album / Collage clusters
  const groupedMessages = useMemo(() => {
    if (!messages || !messages.length) return []
    const result = []
    let i = 0
    while (i < messages.length) {
      const m = messages[i]
      const isImg = isChatImageMessage(m)

      if (!isImg) {
        result.push({
          type: 'single',
          id: m.id,
          message: m,
          messages: [m],
        })
        i++
        continue
      }

      // Look ahead for consecutive image messages from same sender within 60 seconds
      const album = [m]
      let j = i + 1
      while (j < messages.length) {
        const nextM = messages[j]
        if (!isChatImageMessage(nextM)) break
        const sameSender =
          sameId(nextM.user_id, m.user_id) ||
          (nextM.sender_type === 'user' && nextM.username === m.username)
        if (!sameSender) break

        const tPrev = new Date(messages[j - 1].created_at).getTime()
        const tNext = new Date(nextM.created_at).getTime()
        if (!isNaN(tPrev) && !isNaN(tNext) && Math.abs(tNext - tPrev) > 60 * 1000) {
          break
        }

        album.push(nextM)
        j++
      }

      if (album.length > 1) {
        result.push({
          type: 'album',
          id: `album-${album[0].id}`,
          message: album[0],
          lastMessage: album[album.length - 1],
          messages: album,
        })
        i = j
      } else {
        result.push({
          type: 'single',
          id: m.id,
          message: m,
          messages: [m],
        })
        i++
      }
    }
    return result
  }, [messages, isChatImageMessage])

  // Track which bubbles have already rendered or reconciled from an optimistic
  // send so live sends/receives animate crisply without double-popping or
  // flashing existing history when opening a room / loading older messages.
  const bubbleAnimStateRef = useRef({
    roomId: null,
    hydrated: false,
    seenMsgIds: new Set(),
    maxConfirmedId: 0,
    prevPendingMsgs: [],
    animByItemId: new Map()
  })

  const bubbleAnimById = useMemo(() => {
    const state = bubbleAnimStateRef.current
    const nextMap = new Map()
    const sameRoom = sameId(state.roomId, activeRoomId)
    if (!activeRoomId || !groupedMessages.length) return nextMap

    const activeOptIds = new Set(
      (messages || []).filter((m) => m && typeof m.id === 'number' && m.id < 0).map((m) => m.id)
    )
    const disappearingPending = sameRoom
      ? (state.prevPendingMsgs || []).filter((opt) => !activeOptIds.has(opt.id))
      : []
    const claimedPending = new Set()
    let livePeerBatchIdx = 0

    for (const item of groupedMessages) {
      const m = item.message
      const isUser = Boolean(
        m && (sameId(m.user_id, chatUser?.id) || (m.sender_type === 'user' && m.username === chatUser?.username))
      )
      const isPendingItem = (item.messages || [m]).some((pm) => Boolean(pm?._pending || pm?._uploading))

      // Preserve any committed animation decision so re-renders mid-animation never snap/restart
      if (sameRoom && state.animByItemId.has(item.id)) {
        nextMap.set(item.id, state.animByItemId.get(item.id))
        continue
      }

      if (sameRoom && item.type === 'album' && (item.messages || []).some((pm) => state.seenMsgIds.has(pm.id))) {
        nextMap.set(item.id, { className: '', delayMs: 0 })
        continue
      }

      if (isPendingItem) {
        nextMap.set(item.id, { className: 'animate-bubble-user', delayMs: 0 })
        continue
      }

      if (!sameRoom || !state.hydrated) {
        nextMap.set(item.id, { className: '', delayMs: 0 })
        continue
      }

      const numId = typeof m?.id === 'number' ? m.id : 0
      if (numId > 0 && state.maxConfirmedId > 0 && numId <= state.maxConfirmedId) {
        nextMap.set(item.id, { className: '', delayMs: 0 })
        continue
      }

      // Skip re-animating a sent bubble when its optimistic placeholder swaps for the server row
      if (isUser && numId > 0 && disappearingPending.length > 0) {
        const matchIdx = disappearingPending.findIndex((opt, idx) => {
          if (claimedPending.has(idx)) return false
          const floor = Number(opt._baseMaxId)
          if (Number.isFinite(floor) && numId <= floor) return false
          if ((opt.message_type || 'text') !== (m.message_type || 'text')) return false
          if (opt.media_url && m.media_url) {
            if (opt.media_url === m.media_url) return true
            return String(opt.media_url).startsWith('blob:') && (opt.message || '') === (m.message || '')
          }
          return !opt.media_url && !m.media_url && (opt.message || '') === (m.message || '')
        })
        if (matchIdx !== -1) {
          claimedPending.add(matchIdx)
          nextMap.set(item.id, { className: '', delayMs: 0 })
          continue
        }
      }

      if (isUser) {
        nextMap.set(item.id, { className: 'animate-bubble-user', delayMs: 0 })
      } else {
        const delayMs = Math.min(livePeerBatchIdx * 45, 135)
        livePeerBatchIdx += 1
        nextMap.set(item.id, { className: 'animate-bubble-peer', delayMs })
      }
    }

    return nextMap
  }, [activeRoomId, groupedMessages, messages, chatUser?.id, chatUser?.username])

  useLayoutEffect(() => {
    const state = bubbleAnimStateRef.current
    const roomChanged = !sameId(state.roomId, activeRoomId)
    const nextSeenMsgIds = roomChanged ? new Set() : new Set(state.seenMsgIds)
    const nextAnimByItemId = roomChanged ? new Map() : new Map(state.animByItemId)
    let maxConfirmedId = roomChanged ? 0 : state.maxConfirmedId

    for (const item of groupedMessages) {
      for (const pm of (item.messages || [item.message])) {
        if (pm?.id != null) nextSeenMsgIds.add(pm.id)
        if (typeof pm?.id === 'number' && pm.id > maxConfirmedId) {
          maxConfirmedId = pm.id
        }
      }
      const anim = bubbleAnimById.get(item.id)
      if (anim && !nextAnimByItemId.has(item.id)) {
        nextAnimByItemId.set(item.id, anim)
      }
    }

    const hydrated = (roomChanged ? false : state.hydrated) || groupedMessages.length > 0 || !messagesLoading

    bubbleAnimStateRef.current = {
      roomId: activeRoomId,
      hydrated,
      seenMsgIds: nextSeenMsgIds,
      maxConfirmedId,
      prevPendingMsgs: (messages || []).filter((m) => m && typeof m.id === 'number' && m.id < 0),
      animByItemId: nextAnimByItemId
    }
  }, [activeRoomId, groupedMessages, messages, messagesLoading, bubbleAnimById])

  // All photos in conversation for full Lightbox gallery browsing
  const allChatImages = useMemo(() => {
    return (messages || [])
      .filter((m) => (
        isChatImageMessage(m)
        && Number(m.id) > 0
        && !m._uploading
        && !m._uploadFailed
        && !m._failed
      ))
      .map((m, idx) => ({
        url: resolveMediaUrl(m.media_url),
        id: m.id,
        caption: getMeaningfulMessageText(m),
        sender_name: m.sender_name,
        created_at: m.created_at,
        index: idx,
      }))
  }, [messages, isChatImageMessage])

  // All media items (Photos, Videos, Audio) in conversation for Contact Profile Hub
  const allChatMedia = useMemo(() => {
    return (messages || [])
      .filter((m) => {
        if (!m || !m.media_url || Number(m.id) <= 0 || m._uploading || m._uploadFailed || m._failed || m.deleted || m.message_type === 'deleted' || m._locked) return false
        const kind = getChatAttachmentKind(m)
        return kind !== 'document' && kind !== 'deleted'
      })
      .map((m, idx) => {
        const kind = getChatAttachmentKind(m)
        return {
          url: resolveMediaUrl(m.media_url),
          id: m.id,
          type: kind === 'video' ? 'video' : kind === 'audio' ? 'audio' : 'image',
          caption: getMeaningfulMessageText(m),
          sender_name: m.sender_name,
          created_at: m.created_at,
          index: idx,
        }
      })
  }, [messages])

  // All documents / PDFs in conversation
  const allChatDocs = useMemo(() => {
    return (messages || [])
      .filter((m) => {
        if (!m || !m.media_url || Number(m.id) <= 0 || m._uploading || m._uploadFailed || m._failed || m.deleted || m.message_type === 'deleted' || m._locked) return false
        return getChatAttachmentKind(m) === 'document'
      })
      .map((m) => {
        const fileName = getMediaFileName(m.media_url, 'Document.pdf').replace(/^chat_[a-f0-9]+_/, '')
        return {
          url: resolveMediaUrl(m.media_url),
          id: m.id,
          name: fileName,
          created_at: m.created_at,
          sender_name: m.sender_name,
        }
      })
  }, [messages])

  // All web links shared in conversation
  const allChatLinks = useMemo(() => {
    const urlRegex = /(https?:\/\/[^\s]+)/gi
    const links = []
    ;(messages || []).forEach((m) => {
      if (!m || !m.message || m.deleted || m.message_type === 'deleted' || m._locked) return
      const matches = m.message.match(urlRegex)
      if (matches && matches.length > 0) {
        matches.forEach((rawUrl, uIdx) => {
          let domain = ''
          try {
            const parsed = new URL(rawUrl)
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return
            domain = parsed.hostname.replace(/^www\./, '')
          } catch {
            return
          }
          links.push({
            id: `${m.id}-${uIdx}`,
            url: rawUrl,
            domain,
            messageSnippet: m.message.replace(rawUrl, '').trim(),
            sender_name: m.sender_name,
            created_at: m.created_at,
          })
        })
      }
    })
    return links
  }, [messages])

  // ── IN-CHAT MESSAGE SEARCH SYSTEM (WhatsApp / Telegram Standard) ──
  const chatSearchMatches = useMemo(() => {
    const q = chatSearchQuery.trim().toLowerCase()
    if (!q) return []
    return (messages || [])
      .filter((m) => {
        if (!m || m.deleted || m.message_type === 'deleted' || m._locked) return false
        const text = getMeaningfulMessageText(m).toLowerCase()
        return text.includes(q)
      })
      .map((m) => m.id)
  }, [messages, chatSearchQuery])

  const scrollToMessageId = useCallback((msgId) => {
    if (!msgId) return
    const el = document.getElementById(`chat-msg-${msgId}`)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [])

  const handleNextSearchMatch = useCallback(() => {
    if (chatSearchMatches.length === 0) return
    triggerHaptic('light')
    setChatSearchMatchIndex((prev) => {
      const next = (prev + 1) % chatSearchMatches.length
      scrollToMessageId(chatSearchMatches[next])
      return next
    })
  }, [chatSearchMatches, scrollToMessageId])

  const handlePrevSearchMatch = useCallback(() => {
    if (chatSearchMatches.length === 0) return
    triggerHaptic('light')
    setChatSearchMatchIndex((prev) => {
      const next = (prev - 1 + chatSearchMatches.length) % chatSearchMatches.length
      scrollToMessageId(chatSearchMatches[next])
      return next
    })
  }, [chatSearchMatches, scrollToMessageId])

  useEffect(() => {
    if (isSearchingChat && chatSearchMatches.length > 0) {
      scrollToMessageId(chatSearchMatches[0])
    }
  }, [chatSearchQuery]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setIsSearchingChat(false)
    setChatSearchQuery('')
    setChatSearchMatchIndex(0)
  }, [activeRoomId])

  const friendMoodByUserId = useMemo(() => {
    const map = new Map()
    for (const fm of friendMoods || []) {
      if (fm?.user_id != null) map.set(String(fm.user_id), fm)
    }
    return map
  }, [friendMoods])

  const activeFriendMood = (!activeConversation?.is_group && activeConversation?.other_user?.id != null)
    ? (friendMoodByUserId.get(String(activeConversation.other_user.id)) || null)
    : null

  const handleOpenExternalLink = useCallback((rawUrl, meta = null) => {
    const cleanUrl = String(rawUrl || '').trim()
    if (!/^https?:\/\//i.test(cleanUrl)) return
    triggerHaptic('light')
    if (featureFlags?.privacy_shield === false) {
      openSafeExternalUrl(cleanUrl)
      return
    }
    setPrivacyShieldTarget({
      url: cleanUrl,
      roomId: meta?.roomId || activeRoomId || null,
      senderId: meta?.senderId || null,
      senderName: meta?.senderName || '',
    })
  }, [featureFlags?.privacy_shield, activeRoomId])

  const handleOpenReconnectChat = useCallback(async (suggestion) => {
    if (!suggestion?.room_id) return
    const conv = conversations.find((c) => sameId(c.id, suggestion.room_id))
    if (conv) {
      await selectConversation(conv)
      setMobileView('chat')
      setTimeout(() => textareaRef.current?.focus?.(), 150)
    } else {
      await fetchConversations()
      const refreshed = useChatStore.getState().conversations.find((c) => sameId(c.id, suggestion.room_id))
      if (refreshed) {
        await selectConversation(refreshed)
        setMobileView('chat')
        setTimeout(() => textareaRef.current?.focus?.(), 150)
      }
    }
  }, [conversations, selectConversation, fetchConversations])

  const renderHighlightedMessageText = useCallback((text, query, isCurrentMatch, linkMeta = null) => {
    if (!text) return null
    const segments = splitTextWithUrls(String(text))
    const trimmed = query && query.trim() ? query.trim() : ''
    let searchRegex = null
    if (trimmed) {
      try {
        searchRegex = new RegExp(`(${trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi')
      } catch {
        searchRegex = null
      }
    }

    const renderTextSegment = (chunk, keyPrefix) => {
      if (!searchRegex) return chunk
      const parts = chunk.split(searchRegex)
      return parts.map((part, idx) =>
        searchRegex.test(part) ? (
          <mark
            key={`${keyPrefix}-${idx}`}
            className={`rounded px-1 py-0.2 font-bold transition-all ${
              isCurrentMatch
                ? 'bg-amber-400 text-black shadow-xs ring-2 ring-amber-400'
                : 'bg-yellow-300/40 text-inherit dark:bg-yellow-400/35'
            }`}
          >
            {part}
          </mark>
        ) : (
          part
        )
      )
    }

    return (
      <span className="whitespace-pre-line">
        {segments.map((seg, idx) => {
          if (seg.type === 'url') {
            return (
              <button
                key={`u-${idx}`}
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  handleOpenExternalLink(seg.value, linkMeta)
                }}
                className="inline text-left underline decoration-current/60 underline-offset-2 font-medium break-all cursor-pointer hover:opacity-80"
                title="Checked by Privacy Shield before opening"
              >
                {seg.value}
              </button>
            )
          }
          return <span key={`t-${idx}`}>{renderTextSegment(seg.value, `s-${idx}`)}</span>
        })}
      </span>
    )
  }, [handleOpenExternalLink])

  // Active contact wallpaper derivation (Item 2.7)
  const activeContactWallpaper = getContactWallpaper(activeConversation)
  const activeWallpaperPreset = useMemo(() => {
    return CHAT_WALLPAPER_PRESETS.find((p) => p.id === activeContactWallpaper) || CHAT_WALLPAPER_PRESETS[0]
  }, [activeContactWallpaper])
  const activeWallpaperClass = activeContactWallpaper !== 'default'
    ? (activeWallpaperPreset?.className || '')
    : (showDoodle ? 'chat-wallpaper-doodle' : '')

  return (
    <div
      ref={rootContainerRef}
      style={{
        position: 'fixed',
        top: 'var(--mobile-vv-top, 0px)',
        left: 0,
        right: 0,
        bottom: 'auto',
        width: '100%',
        height: 'var(--mobile-vv-height, 100dvh)',
        maxHeight: 'var(--mobile-vv-height, 100dvh)'
      }}
      className={`fixed left-0 right-0 z-[100] flex flex-col font-sans overflow-hidden transition-colors duration-200 ${
        isLight ? 'bg-[#f6f7f9] text-slate-900' : 'official-chat-dark dark bg-[#090a0c] text-white'
      }`}
    >
      {/* ── TOP APPLICATION HEADER ── */}
      <header className={`ios-safe-header z-30 flex min-h-[58px] sm:min-h-[64px] shrink-0 items-center justify-between gap-2 border-b px-3 sm:px-5 transition-[color,background-color,border-color,transform,opacity] duration-200 select-none ${
        mobileView === 'chat' ? 'max-md:-translate-x-4 max-md:opacity-90 max-md:pointer-events-none' : 'max-md:translate-x-0 max-md:opacity-100'
      } ${
        isLight 
          ? 'border-[#e4e7ec] bg-white text-slate-900' 
          : 'border-white/[0.07] bg-[#0f1114] text-white'
      }`}>
        {/* Left: User Profile & Identity (Clickable to open Profile & Settings) */}
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
          <div 
            onClick={() => setShowProfileDrawer(true)}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                setShowProfileDrawer(true)
              }
            }}
            role="button"
            tabIndex={0}
            aria-label="Open profile and settings"
            className="group flex min-w-0 cursor-pointer select-none items-center gap-2.5"
            title="Open Profile & Settings"
          >
            {/* User Avatar */}
            <div className="relative shrink-0">
              <div className={`h-9 w-9 shrink-0 overflow-hidden rounded-full border transition-transform duration-200 group-hover:scale-[1.03] sm:h-10 sm:w-10 ${
                isLight ? 'border-slate-200 bg-amber-50 text-amber-800' : 'border-white/10 bg-[#1a1d22] text-amber-300'
              }`}>
                <div className="flex h-full w-full items-center justify-center overflow-hidden text-xs font-semibold sm:text-sm">
                  <AvatarImage
                    src={chatUser?.profile_image || chatUser?.avatar}
                    alt={chatUser?.name || chatUser?.username || 'Profile'}
                    className="w-full h-full object-cover rounded-full"
                    fallback={
                      <span>
                        {chatUser?.name?.[0]?.toUpperCase() || chatUser?.username?.[0]?.toUpperCase() || 'U'}
                      </span>
                    }
                  />
                </div>
              </div>
              {/* Subtle online beacon dot on user avatar */}
              <span className="absolute bottom-0 right-0 flex h-2.5 w-2.5 items-center justify-center pointer-events-none">
                <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-[#0f1114] ${
                  ghostSettings?.hide_online_status ? 'bg-indigo-400' : 'bg-emerald-500'
                }`} />
              </span>
            </div>

            {/* User Name & Handle */}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <h1 className={`truncate text-[15px] font-semibold tracking-tight transition-colors group-hover:text-amber-600 dark:group-hover:text-amber-400 ${
                  isLight ? 'text-slate-900' : 'text-white'
                }`}>
                  {chatUser?.name || chatUser?.full_name || chatBrandName}
                </h1>
                <span className={`hidden shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide sm:inline-flex ${
                  isLight ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-amber-500/20 bg-amber-500/10 text-amber-300'
                }`}>
                  <Lock className="h-2.5 w-2.5" />
                  Encrypted
                </span>
              </div>
              <div className="flex items-center gap-1.5 min-w-0">
                <p className={`text-[11px] font-mono truncate group-hover:underline ${
                  isLight ? 'text-slate-500' : 'text-zinc-400'
                }`}>
                  {chatUser?.username ? `@${chatUser.username}` : '@member'}
                </p>
                {featureFlags?.ghost_mode !== false && (
                  ghostSettings?.hide_online_status
                  || ghostSettings?.hide_last_seen
                  || ghostSettings?.hide_read_receipts
                  || ghostSettings?.hide_typing_indicator
                ) && (
                  <span className="inline-flex items-center gap-0.5 rounded-full bg-indigo-500/15 px-1.5 py-0.2 text-[9px] font-bold text-indigo-400 shrink-0">
                    <Ghost className="w-2.5 h-2.5" />
                    <span className="hidden xs:inline">Ghost</span>
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Right (Mobile < sm): Streamlined 4-Icon Classic Action Cluster + Quick Menu */}
        <div className="flex sm:hidden items-center gap-0.5 shrink-0">
          {featureFlags?.mood_connect !== false && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light')
                setMoodModalTab('mine')
                setShowMoodModal(true)
              }}
              title={myMood ? `Mood: ${myMood.label}` : 'Share Mood (Mood Connect)'}
              aria-label="Mood Connect"
              className={`ui-icon-btn h-9 w-9 ${
                myMood
                  ? isLight ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-amber-500/15 text-amber-300 border-amber-500/25'
                  : ''
              }`}
            >
              {myMood ? (
                <span className="text-[17px] leading-none">{myMood.emoji}</span>
              ) : (
                <SmilePlus className="w-[19px] h-[19px] stroke-[1.85]" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light')
              setShowAddFriendModal(true)
              fetchFriendsAndRequests()
            }}
            title="Add Friend & Search Users"
            aria-label="Add friend and search users"
            className="ui-icon-btn relative h-9 w-9"
          >
            <UserPlus className="w-[19px] h-[19px] stroke-[1.85]" />
            {pendingRequestsCount > 0 && (
              <span className="absolute top-1 right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center shadow-xs">
                {pendingRequestsCount > 9 ? '9+' : pendingRequestsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light')
              setShowNotificationsDrawer(true)
              fetchNotifications()
            }}
            title="Chat Notifications"
            aria-label={unreadCount > 0 ? `Chat notifications, ${unreadCount} unread` : 'Chat notifications'}
            className="ui-icon-btn relative h-9 w-9"
          >
            <Bell className="w-[19px] h-[19px] stroke-[1.85]" />
            {unreadCount > 0 && (
              <span className={`absolute top-1 right-1 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] font-black flex items-center justify-center shadow-xs ${
                isLight ? 'bg-amber-500 text-white' : 'bg-[#facc15] text-[#09090b]'
              }`}>
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>

          {/* Mobile Quick Tools & Settings Overflow Menu */}
          <div className="relative" ref={mobileListMenuRef}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                triggerHaptic('light')
                setShowMobileListMenu((prev) => !prev)
              }}
              aria-expanded={showMobileListMenu}
              aria-label="More options"
              title="More options"
              className={`ui-icon-btn relative h-9 w-9 ${
                showMobileListMenu
                  ? isLight ? 'bg-slate-100 text-slate-900' : 'bg-white/10 text-white'
                  : ''
              }`}
            >
              <MoreVertical className="w-[19px] h-[19px] stroke-[1.85]" />
            </button>

            {mobileListMenuPresence.mounted && (
              <div
                onClick={(e) => e.stopPropagation()}
                className={`absolute right-0 top-full mt-2 w-60 rounded-2xl border shadow-2xl p-1.5 z-50 origin-top-right ${popoverMotionClass(mobileListMenuPresence.isClosing)} ${
                  isLight
                    ? 'bg-white/98 backdrop-blur-xl border-slate-200 text-slate-900 shadow-slate-300/60'
                    : 'bg-[#15171c]/98 backdrop-blur-xl border-white/10 text-white shadow-black/90'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowMobileListMenu(false)
                    setShowCreateGroupModal(true)
                    fetchFriendsAndRequests()
                  }}
                  className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                  }`}
                >
                  <Users className="w-4 h-4 text-amber-500 shrink-0 stroke-[1.85]" />
                  <span>New Group</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowMobileListMenu(false)
                    openCallHistory()
                  }}
                  className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                  }`}
                >
                  <History className="w-4 h-4 text-sky-500 shrink-0 stroke-[1.85]" />
                  <span>Call History</span>
                </button>

                {featureFlags?.our_memories !== false && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setShowMobileListMenu(false)
                      setShowMemoriesModal(true)
                    }}
                    className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                      isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Bookmark className="w-4 h-4 text-rose-500 shrink-0 stroke-[1.85]" />
                      <span>Our Memories</span>
                    </span>
                    {Number(memoriesStats?.total_count || 0) > 0 && (
                      <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-full bg-rose-500/15 text-rose-400">
                        {memoriesStats.total_count}
                      </span>
                    )}
                  </button>
                )}

                {featureFlags?.ghost_mode !== false && (() => {
                  const ghostActive = Boolean(
                    ghostSettings?.hide_online_status
                    || ghostSettings?.hide_last_seen
                    || ghostSettings?.hide_read_receipts
                    || ghostSettings?.hide_typing_indicator
                  )
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light')
                        setShowMobileListMenu(false)
                        setShowGhostModal(true)
                      }}
                      className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                        isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <Ghost className="w-4 h-4 text-indigo-400 shrink-0 stroke-[1.85]" />
                        <span>Ghost Mode</span>
                      </span>
                      <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                        ghostActive
                          ? 'bg-indigo-500/20 text-indigo-400'
                          : isLight ? 'bg-slate-100 text-slate-500' : 'bg-white/10 text-zinc-400'
                      }`}>
                        {ghostActive ? 'Active' : 'Off'}
                      </span>
                    </button>
                  )
                })()}

                {featureFlags?.reconnect_mvp !== false && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setShowMobileListMenu(false)
                      setShowReconnectModal(true)
                    }}
                    className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                      isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Sparkles className="w-4 h-4 text-amber-500 shrink-0 stroke-[1.85]" />
                      <span>JDLX Reconnect</span>
                    </span>
                    <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                      reconnectSettings?.enabled
                        ? 'bg-emerald-500/15 text-emerald-500'
                        : isLight ? 'bg-slate-100 text-slate-500' : 'bg-white/10 text-zinc-400'
                    }`}>
                      {reconnectSettings?.enabled ? 'On' : 'Off'}
                    </span>
                  </button>
                )}

                <div className={`my-1 h-px ${isLight ? 'bg-slate-100' : 'bg-white/[0.07]'}`} />

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    toggleChatTheme()
                  }}
                  className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    {chatTheme === 'system'
                      ? <Monitor className="w-4 h-4 text-zinc-400 shrink-0 stroke-[1.85]" />
                      : chatTheme === 'light'
                        ? <Sun className="w-4 h-4 text-amber-500 shrink-0 stroke-[1.85]" />
                        : <Moon className="w-4 h-4 text-amber-400 shrink-0 stroke-[1.85]" />}
                    <span>Appearance</span>
                  </span>
                  <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                    isLight ? 'bg-slate-100 text-slate-600' : 'bg-white/10 text-zinc-300'
                  }`}>
                    {themeLabel}
                  </span>
                </button>

                {!isPwaInstalled && !isCapacitorNative() && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setShowMobileListMenu(false)
                      triggerPwaInstall()
                    }}
                    className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                      isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                    }`}
                  >
                    <Download className="w-4 h-4 text-amber-500 shrink-0 stroke-[1.85]" />
                    <span>Install App</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowMobileListMenu(false)
                    setShowProfileDrawer(true)
                  }}
                  className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                  }`}
                >
                  <Settings className="w-4 h-4 text-amber-500 shrink-0 stroke-[1.85]" />
                  <span>Profile &amp; Settings</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right (Desktop & Tablet sm+): Full Quick Actions */}
        <div className="hidden sm:flex items-center gap-1.5 sm:gap-2 shrink-0">
          {featureFlags?.mood_connect !== false && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light')
                setMoodModalTab('mine')
                setShowMoodModal(true)
              }}
              title={myMood ? `Mood: ${myMood.label}` : 'Share Mood (Mood Connect)'}
              aria-label="Mood Connect"
              className={`ui-btn h-9 min-h-0 gap-1.5 px-2.5 text-xs border transition-colors ${
                myMood
                  ? isLight
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                  : isLight
                    ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    : 'bg-[#18181b] border-white/10 text-zinc-300 hover:bg-white/5'
              }`}
            >
              {myMood ? (
                <span className="text-sm leading-none">{myMood.emoji}</span>
              ) : (
                <SmilePlus className="w-4 h-4 text-amber-500" />
              )}
              <span className="hidden lg:inline text-[11px] font-bold">
                {myMood ? myMood.label : 'Mood'}
              </span>
            </button>
          )}
          {/* Add Friend Button (+👤) */}
          <button type="button"
            onClick={() => {
              setShowAddFriendModal(true)
              fetchFriendsAndRequests()
            }}
            title="Add Friend & Search Users"
            aria-label="Add friend and search users"
            className="ui-btn ui-btn-primary h-9 min-h-0 gap-1.5 px-3 text-xs"
          >
            <UserPlus className="w-4 h-4" />
            <span>Add Friend</span>
            {pendingRequestsCount > 0 && (
              <span className="w-4 h-4 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center">
                {pendingRequestsCount}
              </span>
            )}
          </button>

          {/* New Group Button */}
          <button type="button"
            onClick={() => {
              triggerHaptic('light')
              setShowCreateGroupModal(true)
              fetchFriendsAndRequests()
            }}
            title="Create a group"
            aria-label="Create a group"
            className="ui-icon-btn"
          >
            <Users className="w-5 h-5 stroke-[1.85]" />
          </button>

          {/* Quick Theme Switcher Button */}
          <button type="button"
            onClick={toggleChatTheme}
            title={`Theme: ${themeLabel} — click to change`}
            aria-label={`Theme: ${themeLabel}. Click to change.`}
            className="ui-icon-btn"
          >
            {chatTheme === 'system'
              ? <Monitor className="w-5 h-5 stroke-[1.85]" />
              : chatTheme === 'light'
                ? <Moon className="w-5 h-5 stroke-[1.85]" />
                : <Sun className="w-5 h-5 text-[#facc15] stroke-[1.85]" />}
          </button>

          {/* Install App Button (PWA - hidden in native APK) */}
          {!isPwaInstalled && !isCapacitorNative() && (
            <button type="button"
              onClick={triggerPwaInstall}
              title="Install JDLX Chat App"
              aria-label="Install JDLX Chat App"
              className="ui-btn ui-btn-secondary h-9 min-h-0 gap-1.5 px-2.5 text-xs"
            >
              <Download className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <span className="hidden text-[11px] lg:inline">Install App</span>
            </button>
          )}

          {/* Notifications Bell */}
          <button type="button"
            onClick={() => {
              setShowNotificationsDrawer(true)
              fetchNotifications()
            }}
            title="Chat Notifications"
            aria-label={unreadCount > 0 ? `Chat notifications, ${unreadCount} unread` : 'Chat notifications'}
            className="ui-icon-btn relative"
          >
            <Bell className="w-5 h-5 stroke-[1.85]" />
            {unreadCount > 0 && (
              <span className={`absolute top-1.5 right-1.5 w-4 h-4 rounded-full text-[9px] font-black flex items-center justify-center shadow-sm ${
                isLight ? 'bg-amber-500 text-white' : 'bg-[#facc15] text-[#09090b]'
              }`}>
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* ── MAIN WHATSAPP-STYLE DUAL-PANE BODY ── */}
      <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden relative">
        {/* ══════════════════════════════════════════════════════════════ */}
        {/* LEFT PANE: CONVERSATIONS & CHATS LIST (WhatsApp Sidebar)     */}
        {/* ══════════════════════════════════════════════════════════════ */}
        <aside className={`flex w-full shrink-0 flex-col border-r transition-[color,background-color,border-color,transform,opacity] duration-200 md:w-80 lg:w-96 ${
          isLight ? 'border-[#e4e7ec] bg-white' : 'border-white/[0.07] bg-[#0f1114]'
        } ${mobileView === 'chat' ? 'max-md:-translate-x-4 max-md:opacity-90 max-md:pointer-events-none' : 'max-md:translate-x-0 max-md:opacity-100'}`}>
          {/* Search Contacts / Filter Bar */}
          <div className={`border-b px-3 pt-2.5 pb-2.5 ${isLight ? 'border-[#e4e7ec] bg-white' : 'border-white/[0.07] bg-[#0f1114]'}`}>
            <div className="relative flex items-center">
              <Search className={`pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`} />
              <input
                type="text"
                placeholder="Search chats or friends"
                value={conversationFilter}
                onChange={(e) => setConversationFilter(e.target.value)}
                aria-label="Search chats or friends"
                role="searchbox"
                className={`h-10 w-full rounded-xl border py-0 pl-9 pr-9 text-sm sm:text-xs font-medium transition-colors focus:outline-none ${
                  isLight
                    ? 'border-transparent bg-[#f2f4f7] text-slate-900 placeholder:text-slate-500 hover:bg-[#eef0f4] focus:border-amber-500/50 focus:bg-white'
                    : 'border-transparent bg-[#16191e] text-white placeholder:text-zinc-500 hover:bg-[#1a1e24] focus:border-amber-500/40 focus:bg-[#16191e]'
                }`}
              />
              {conversationFilter && (
                <button
                  type="button"
                  onClick={() => setConversationFilter('')}
                  title="Clear search"
                  aria-label="Clear search"
                  className={`absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full transition-colors ${
                    isLight ? 'text-slate-400 hover:bg-slate-200 hover:text-slate-600' : 'text-zinc-500 hover:bg-white/10 hover:text-zinc-200'
                  }`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Thumb-friendly Filter Tabs (All / Unread / Pinned) */}
            <div className="flex items-center gap-1.5 pt-2.5 select-none overflow-x-auto scrollbar-none touch-scroll">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setConversationTabFilter('all')
                }}
                aria-pressed={conversationTabFilter === 'all'}
                className={`flex min-h-[32px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs sm:text-[11px] font-semibold transition-colors ${
                  conversationTabFilter === 'all'
                    ? isLight
                      ? 'bg-[#101828] text-white shadow-sm'
                      : 'bg-white/[0.12] text-white shadow-sm'
                    : isLight
                      ? 'bg-slate-100/80 text-slate-600 hover:bg-slate-200/70'
                      : 'bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08]'
                }`}
              >
                <span>All</span>
                <span className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold tabular-nums ${
                  conversationTabFilter === 'all'
                    ? isLight ? 'bg-white/20 text-white' : 'bg-white/15 text-white'
                    : isLight ? 'bg-slate-200 text-slate-600' : 'bg-white/[0.08] text-zinc-400'
                }`}>
                  {conversations.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setConversationTabFilter('unread')
                }}
                aria-pressed={conversationTabFilter === 'unread'}
                className={`flex min-h-[32px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs sm:text-[11px] font-semibold transition-colors ${
                  conversationTabFilter === 'unread'
                    ? isLight
                      ? 'bg-[#101828] text-white shadow-sm'
                      : 'bg-white/[0.12] text-white shadow-sm'
                    : isLight
                      ? 'bg-slate-100/80 text-slate-600 hover:bg-slate-200/70'
                      : 'bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08]'
                }`}
              >
                <span>Unread</span>
                {unreadConversationsCount > 0 && (
                  <span className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold tabular-nums ${
                    conversationTabFilter === 'unread'
                      ? isLight ? 'bg-white/20 text-white' : 'bg-white/15 text-white'
                      : 'bg-amber-500 text-white'
                  }`}>
                    {unreadConversationsCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setConversationTabFilter('pinned')
                }}
                aria-pressed={conversationTabFilter === 'pinned'}
                className={`flex min-h-[32px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs sm:text-[11px] font-semibold transition-colors ${
                  conversationTabFilter === 'pinned'
                    ? isLight
                      ? 'bg-[#101828] text-white shadow-sm'
                      : 'bg-white/[0.12] text-white shadow-sm'
                    : isLight
                      ? 'bg-slate-100/80 text-slate-600 hover:bg-slate-200/70'
                      : 'bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08]'
                }`}
              >
                <Pin className="w-3 h-3 shrink-0 fill-current" />
                <span>Pinned</span>
                {pinnedConversationsCount > 0 && (
                  <span className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold tabular-nums ${
                    conversationTabFilter === 'pinned'
                      ? isLight ? 'bg-white/20 text-white' : 'bg-white/15 text-white'
                      : isLight ? 'bg-slate-200 text-slate-600' : 'bg-white/[0.08] text-zinc-400'
                  }`}>
                    {pinnedConversationsCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setConversationTabFilter('friends')
                }}
                aria-pressed={conversationTabFilter === 'friends'}
                className={`flex min-h-[32px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs sm:text-[11px] font-semibold transition-colors ${
                  conversationTabFilter === 'friends'
                    ? isLight
                      ? 'bg-[#101828] text-white shadow-sm'
                      : 'bg-white/[0.12] text-white shadow-sm'
                    : isLight
                      ? 'bg-slate-100/80 text-slate-600 hover:bg-slate-200/70'
                      : 'bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08]'
                }`}
              >
                <Users className="w-3 h-3 shrink-0" />
                <span>Friends</span>
                {friends.length > 0 && (
                  <span className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold tabular-nums ${
                    conversationTabFilter === 'friends'
                      ? isLight ? 'bg-white/20 text-white' : 'bg-white/15 text-white'
                      : isLight ? 'bg-slate-200 text-slate-600' : 'bg-white/[0.08] text-zinc-400'
                  }`}>
                    {friends.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* One-time prompt for OS notifications (friend requests while the
              app is closed). Hidden when permission is already granted/denied. */}
          {showPushPrompt && (
            <div className={`p-3 border-b ${
              isLight ? 'border-slate-200 bg-emerald-50/70' : 'border-white/[0.07] bg-emerald-500/5'
            }`}>
              <div className="flex items-start gap-2">
                <Bell className={`w-4 h-4 shrink-0 mt-0.5 ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`} />
                <div className="min-w-0 flex-1">
                  <p className={`text-[11px] font-bold leading-snug ${
                    isLight ? 'text-emerald-900' : 'text-emerald-200'
                  }`}>
                    Get friend requests even when Chat is closed
                  </p>
                  <button
                    type="button"
                    onClick={handleEnablePush}
                    className="mt-1.5 px-3 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-black active:scale-95 transition-all cursor-pointer"
                  >
                    Enable notifications
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPushPrompt(false)}
                  title="Not now"
                  className={`p-1 rounded-lg shrink-0 ${
                    isLight ? 'text-slate-400 hover:text-slate-600' : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Pending Requests Notification Banner */}
          {pendingRequestsCount > 0 && (
            <div 
              onClick={() => {
                setShowAddFriendModal(true)
                setFriendModalTab('requests')
              }}
              className={`flex cursor-pointer items-center justify-between border-b p-3 transition-colors ${
                isLight 
                  ? 'border-amber-200/70 bg-amber-50/60 text-amber-900 hover:bg-amber-50' 
                  : 'border-amber-500/15 bg-amber-500/[0.06] text-amber-200 hover:bg-amber-500/10'
              }`}
            >
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 shrink-0" />
                <span className="text-xs font-bold">
                  {pendingRequestsCount} friend request{pendingRequestsCount > 1 ? 's' : ''} waiting
                </span>
              </div>
              <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500 text-white">
                View
              </span>
            </div>
          )}

          {/* WhatsApp / Instagram Style 24h Status (Stories) Strip */}
          {featureFlags?.status_stories !== false && (
            <div className={`px-3 py-2.5 border-b ${isLight ? 'border-slate-200 bg-white' : 'border-white/[0.07] bg-[#0f1114]'}`}>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5">
                  <span className={`text-[10.5px] font-black uppercase tracking-wider ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    Status
                  </span>
                  {(() => {
                    const unseenUpdates = (friendStatuses || []).reduce((acc, fb) => acc + (fb.unseen_count || 0), 0)
                    return unseenUpdates > 0 ? (
                      <span className="px-1.5 py-0.2 rounded-full bg-amber-500/15 text-amber-500 text-[9.5px] font-bold tabular-nums">
                        {unseenUpdates} new
                      </span>
                    ) : null
                  })()}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowStatusComposer(true)
                  }}
                  className={`text-[10.5px] font-bold px-2.5 py-1 rounded-full border transition-all active:scale-95 cursor-pointer flex items-center gap-1 ${
                    isLight
                      ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200'
                      : 'bg-amber-500/10 hover:bg-amber-500/20 text-[#facc15] border-amber-500/30'
                  }`}
                >
                  <Plus className="w-3 h-3 stroke-[2.4]" />
                  <span>Add Status</span>
                </button>
              </div>

              <div className="flex items-center gap-2 overflow-x-auto pb-0.5 scrollbar-none overscroll-x-contain touch-scroll">
                {/* My Status Ring */}
                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      if (myStatuses && myStatuses.length > 0) {
                        setStatusViewerState({ bundleIndex: 0, statusIndex: 0 })
                      } else {
                        setShowStatusComposer(true)
                      }
                    }}
                    title={myStatuses?.length > 0 ? `View my status (${myStatuses.length})` : 'Add a 24h status update'}
                    className={`w-[68px] py-1 px-1 rounded-2xl flex flex-col items-center gap-1.5 active:scale-95 transition-all cursor-pointer select-none ${
                      isLight ? 'hover:bg-slate-100/80' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="relative shrink-0">
                      <div
                        className={`rounded-full transition-all ${
                          myStatuses && myStatuses.length > 0
                            ? 'p-[2.5px] bg-gradient-to-tr from-amber-400 via-yellow-500 to-rose-500 shadow-xs'
                            : isLight
                              ? 'p-[1.5px] border border-dashed border-slate-300'
                              : 'p-[1.5px] border border-dashed border-zinc-600'
                        }`}
                      >
                        <div className={`w-11 h-11 rounded-full flex items-center justify-center font-semibold text-sm overflow-hidden border-2 ${
                          isLight
                            ? 'border-white bg-amber-50 text-amber-800'
                            : 'border-[#0f1114] bg-[#1a1d22] text-amber-300'
                        }`}>
                          <AvatarImage
                            src={chatUser?.profile_image || chatUser?.avatar}
                            className="w-full h-full object-cover pointer-events-none"
                            fallback={(chatUser?.name?.[0] || chatUser?.username?.[0] || 'U').toUpperCase()}
                          />
                        </div>
                      </div>
                      <span
                        role="button"
                        tabIndex={0}
                        aria-label="Create new status"
                        onClick={(e) => {
                          e.stopPropagation()
                          triggerHaptic('light')
                          setShowStatusComposer(true)
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            e.stopPropagation()
                            setShowStatusComposer(true)
                          }
                        }}
                        className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-amber-400 text-[#171204] border-2 border-white dark:border-[#0f1114] shadow-xs hover:scale-110 transition-transform"
                        title="Post a new status"
                      >
                        <Plus className="w-3 h-3 stroke-[2.8]" />
                      </span>
                    </div>
                    <span className={`text-[11px] font-semibold truncate w-full text-center leading-tight ${isLight ? 'text-slate-700' : 'text-zinc-200'}`}>
                      {myStatuses?.length > 0 ? `My Status (${myStatuses.length})` : 'My Status'}
                    </span>
                  </button>
                </div>

                {/* Empty Callout Beside My Status When No Friends Posted Yet */}
                {(!myStatuses || myStatuses.length === 0) && (!friendStatuses || friendStatuses.length === 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setShowStatusComposer(true)
                    }}
                    className={`flex-1 min-w-[175px] rounded-2xl border border-dashed px-3 py-2 text-left transition-colors cursor-pointer ${
                      isLight
                        ? 'border-slate-200 bg-slate-50/70 hover:bg-slate-100 text-slate-600'
                        : 'border-white/10 bg-white/[0.02] hover:bg-white/[0.05] text-zinc-400'
                    }`}
                  >
                    <p className={`text-[11.5px] font-bold ${isLight ? 'text-slate-800' : 'text-zinc-200'}`}>
                      Share a 24h Status
                    </p>
                    <p className="text-[10.5px] opacity-75 truncate">
                      Post text, photo or video for friends
                    </p>
                  </button>
                )}

                {/* Friends' Active Status Rings */}
                {(friendStatuses || []).map((fb) => {
                  const hasUnseen = (fb.unseen_count || 0) > 0
                  const displayName =
                    getContactDisplayName({ friend_id: fb.user_id, name: fb.name, username: fb.username }) ||
                    fb.name ||
                    (fb.username ? `@${fb.username}` : 'Friend')

                  return (
                    <div key={fb.user_id} className="relative shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          const bIdx = statusBundles.findIndex((b) => !b.isMe && sameId(b.user_id, fb.user_id))
                          if (bIdx < 0) return
                          const firstUnseen = (fb.statuses || []).findIndex((st) => !st.viewed_by_me)
                          setStatusViewerState({
                            bundleIndex: bIdx,
                            statusIndex: firstUnseen >= 0 ? firstUnseen : 0,
                          })
                        }}
                        title={`View ${displayName}'s status (${fb.total_count})`}
                        className={`w-[68px] py-1 px-1 rounded-2xl flex flex-col items-center gap-1.5 active:scale-95 tap-bounce transition-all cursor-pointer select-none ${
                          isLight ? 'hover:bg-slate-100/80' : 'hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="relative shrink-0">
                          <div
                            className={`rounded-full transition-all ${
                              hasUnseen
                                ? 'p-[2.5px] bg-gradient-to-tr from-amber-400 via-yellow-500 to-rose-500 shadow-xs'
                                : isLight
                                  ? 'p-[2px] bg-slate-300'
                                  : 'p-[2px] bg-white/20'
                            }`}
                          >
                            <div className={`w-11 h-11 rounded-full flex items-center justify-center font-semibold text-sm overflow-hidden border-2 ${
                              isLight
                                ? 'border-white bg-slate-100 text-slate-700'
                                : 'border-[#0f1114] bg-[#1a1d22] text-zinc-200'
                            }`}>
                              <AvatarImage
                                src={fb.avatar}
                                className="w-full h-full object-cover pointer-events-none"
                                fallback={(displayName[0] || 'U').toUpperCase()}
                              />
                            </div>
                          </div>
                          {fb.unseen_count > 1 && (
                            <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-400 text-[#171204] text-[9px] font-black flex items-center justify-center border-2 border-white dark:border-[#0f1114]">
                              {fb.unseen_count}
                            </span>
                          )}
                        </div>
                        <span className={`text-[11px] truncate w-full text-center leading-tight ${
                          hasUnseen
                            ? isLight ? 'font-bold text-slate-900' : 'font-bold text-white'
                            : isLight ? 'font-medium text-slate-500' : 'font-medium text-zinc-400'
                        }`}>
                          {displayName}
                        </span>
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Phonebook Contact Suggestions Strip (Contacts already on JDLX Chat) */}
          {unconnectedContactSuggestions.length > 0 && (
            <div
              onClick={() => {
                triggerHaptic('light')
                setShowAddFriendModal(true)
                setFriendModalTab('contacts')
              }}
              className={`flex cursor-pointer items-center justify-between border-b px-3 py-2.5 transition-colors ${
                isLight
                  ? 'border-emerald-200/70 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-50'
                  : 'border-emerald-500/15 bg-emerald-500/[0.06] text-emerald-200 hover:bg-emerald-500/10'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Phone className="w-3.5 h-3.5 shrink-0 text-emerald-500" />
                <span className="text-[11px] font-bold truncate">
                  {unconnectedContactSuggestions.length} contact{unconnectedContactSuggestions.length > 1 ? 's' : ''} using {chatBrandName}
                </span>
              </div>
              <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-600 text-white shrink-0">
                Connect
              </span>
            </div>
          )}

          {/* JDLX Reconnect Gentle Suggestion Strip (Order 1 MVP) */}
          {featureFlags?.reconnect_mvp !== false && reconnectSuggestions.length > 0 && (
            <ReconnectSuggestionsCard
              suggestions={reconnectSuggestions}
              onOpenChat={handleOpenReconnectChat}
              onOpenSettings={() => setShowReconnectModal(true)}
              isLight={isLight}
            />
          )}

          {/* Conversation Threads Scroll List */}
          <div
            ref={convListRef}
            onScroll={() => {
              if (openSwipeId) setOpenSwipeId(null)
            }}
            className="flex-1 overflow-y-auto divide-y divide-transparent overscroll-y-contain relative pb-24 md:pb-4"
          >
            {/* Pull-to-Refresh Visual Spring Indicator */}
            {(pullY > 0 || isPullRefreshing) && (
              <div
                style={{ height: `${pullY}px` }}
                className="w-full flex items-center justify-center overflow-hidden transition-[height] duration-150 ease-out select-none border-b border-dashed border-amber-500/20"
              >
                <div className={`flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold shadow-xs ${
                  isLight ? 'bg-amber-50 border border-amber-200 text-amber-900' : 'bg-yellow-500/10 border border-yellow-500/30 text-[#facc15]'
                }`}>
                  <RotateCw
                    className={`w-3.5 h-3.5 transition-transform ${isPullRefreshing ? 'animate-spin' : ''}`}
                    style={{ transform: isPullRefreshing ? undefined : `rotate(${pullY * 4.5}deg)` }}
                  />
                  <span className="text-[11px] font-mono">
                    {isPullRefreshing ? 'Refreshing chats…' : pullY >= 52 ? 'Release to refresh' : 'Pull down to sync'}
                  </span>
                </div>
              </div>
            )}
            {conversationTabFilter === 'friends' ? (
              <div>
                {/* Vertical Friends Header Toolbar with Add & 3-Dot Sort/Tools Menu */}
                <div className={`sticky top-0 z-10 px-3.5 py-2.5 border-b flex items-center justify-between ${
                  isLight ? 'bg-white/95 border-slate-200 backdrop-blur-md' : 'bg-[#0f1114]/95 border-white/[0.07] backdrop-blur-md'
                }`}>
                  <div className="flex items-center gap-1.5">
                    <span className={`text-[11px] font-black uppercase tracking-wider ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                      Friends ({filteredSortedFriends.length})
                    </span>
                    {friendsSortMode !== 'online' && (
                      <span className="text-[9.5px] font-mono font-bold px-1.5 py-0.2 rounded-full bg-amber-500/15 text-amber-500">
                        A-Z
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light')
                        setShowAddFriendModal(true)
                        setFriendModalTab('search')
                      }}
                      className={`text-[10.5px] font-bold px-2.5 py-1 rounded-full border transition-all active:scale-95 cursor-pointer flex items-center gap-1 ${
                        isLight
                          ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200'
                          : 'bg-amber-500/10 hover:bg-amber-500/20 text-[#facc15] border-amber-500/30'
                      }`}
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add</span>
                    </button>

                    <div className="relative" ref={friendsMenuRef}>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          triggerHaptic('light')
                          setShowFriendsMenu((prev) => !prev)
                        }}
                        className={`ui-icon-btn h-7 w-7 ${
                          showFriendsMenu
                            ? isLight ? 'bg-amber-100 text-amber-900' : 'bg-yellow-500/20 text-[#facc15]'
                            : ''
                        }`}
                        title="Friends Options & Settings"
                        aria-label="Friends options and settings"
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>

                      {friendsMenuPresence.mounted && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className={`absolute right-0 top-full mt-1.5 w-60 rounded-2xl border shadow-2xl p-1.5 z-40 origin-top-right ${popoverMotionClass(friendsMenuPresence.isClosing)} ${
                            isLight
                              ? 'bg-white/95 backdrop-blur-md border-slate-200 text-slate-900 shadow-slate-300/60'
                              : 'bg-[#151518]/95 backdrop-blur-md border-[#2b2b32] text-white shadow-black/90'
                          }`}
                        >
                          <div className="px-2.5 py-1.5 border-b border-amber-500/15 mb-1 flex items-center justify-between">
                            <span className="text-[10px] font-black uppercase tracking-wider text-amber-500 flex items-center gap-1.5">
                              <Users className="w-3 h-3" />
                              Friends &amp; Chat Tools
                            </span>
                            <span className="text-[9.5px] font-mono opacity-50">{friends.length} friends</span>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light')
                              setShowFriendsMenu(false)
                              setShowAddFriendModal(true)
                              setFriendModalTab('search')
                            }}
                            className={`w-full px-2.5 py-1.5 text-left rounded-xl text-xs font-bold flex items-center gap-2.5 transition-colors cursor-pointer ${
                              isLight ? 'hover:bg-amber-50 text-slate-800' : 'hover:bg-yellow-500/10 text-zinc-200'
                            }`}
                          >
                            <UserPlus className="w-3.5 h-3.5 text-amber-500" />
                            <span>Add New Friend</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light')
                              setShowFriendsMenu(false)
                              setShowAddFriendModal(true)
                              setFriendModalTab('requests')
                            }}
                            className={`w-full px-2.5 py-1.5 text-left rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                              isLight ? 'hover:bg-amber-50 text-slate-800' : 'hover:bg-yellow-500/10 text-zinc-200'
                            }`}
                          >
                            <div className="flex items-center gap-2.5">
                              <Users className="w-3.5 h-3.5 text-amber-500" />
                              <span>Friend Requests</span>
                            </div>
                            {pendingRequestsCount > 0 && (
                              <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-black text-[9px] font-mono font-black">
                                {pendingRequestsCount} new
                              </span>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light')
                              setShowFriendsMenu(false)
                              setDisappearingModalContact(activeConversation)
                              setShowDisappearingModal(true)
                            }}
                            className={`w-full px-2.5 py-1.5 text-left rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                              isLight ? 'hover:bg-amber-50 text-slate-800' : 'hover:bg-yellow-500/10 text-zinc-200'
                            }`}
                          >
                            <div className="flex items-center gap-2.5">
                              <Timer className="w-3.5 h-3.5 text-amber-500" />
                              <span>Auto-Delete Messages</span>
                            </div>
                            <span className="text-[9px] font-mono font-bold px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-400">
                              {currentDisappearingMode === 'off' ? 'Off' : currentDisappearingMode}
                            </span>
                          </button>

                          <div className="pt-1 mt-1 border-t border-amber-500/10 space-y-0.5">
                            <span className="px-2.5 py-1 text-[9px] font-black uppercase tracking-wider opacity-50 block">
                              Sort Friends By
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic('light')
                                setFriendsSortMode('online')
                              }}
                              className={`w-full px-2.5 py-1 text-left rounded-lg text-[11px] font-bold flex items-center justify-between cursor-pointer ${
                                friendsSortMode === 'online'
                                  ? isLight ? 'bg-amber-100 text-amber-900' : 'bg-yellow-500/20 text-[#facc15]'
                                  : isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-white/5 text-zinc-400'
                              }`}
                            >
                              <span className="flex items-center gap-1.5">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                Active / Online First
                              </span>
                              {friendsSortMode === 'online' && <Check className="w-3 h-3 text-amber-500" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic('light')
                                setFriendsSortMode('alphabetical')
                              }}
                              className={`w-full px-2.5 py-1 text-left rounded-lg text-[11px] font-bold flex items-center justify-between cursor-pointer ${
                                friendsSortMode === 'alphabetical'
                                  ? isLight ? 'bg-amber-100 text-amber-900' : 'bg-yellow-500/20 text-[#facc15]'
                                  : isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-white/5 text-zinc-400'
                              }`}
                            >
                              <span>Alphabetical (A - Z)</span>
                              {friendsSortMode === 'alphabetical' && <Check className="w-3 h-3 text-amber-500" />}
                            </button>
                          </div>

                          <div className="pt-1 mt-1 border-t border-amber-500/10 space-y-0.5">
                            {featureFlags?.our_memories !== false && (
                              <button
                                type="button"
                                onClick={() => {
                                  triggerHaptic('light')
                                  setShowFriendsMenu(false)
                                  setShowMemoriesModal(true)
                                }}
                                className={`w-full px-2.5 py-1.5 text-left rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                                  isLight ? 'hover:bg-amber-50 text-slate-800' : 'hover:bg-yellow-500/10 text-zinc-200'
                                }`}
                              >
                                <div className="flex items-center gap-2.5">
                                  <Bookmark className="w-3.5 h-3.5 text-rose-500" />
                                  <span>Our Memories</span>
                                </div>
                                {Number(memoriesStats?.total_count || 0) > 0 && (
                                  <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-400">
                                    {memoriesStats.total_count}
                                  </span>
                                )}
                              </button>
                            )}
                            {featureFlags?.ghost_mode !== false && (() => {
                              const ghostActive = Boolean(
                                ghostSettings?.hide_online_status
                                || ghostSettings?.hide_last_seen
                                || ghostSettings?.hide_read_receipts
                                || ghostSettings?.hide_typing_indicator
                              )
                              return (
                                <button
                                  type="button"
                                  onClick={() => {
                                    triggerHaptic('light')
                                    setShowFriendsMenu(false)
                                    setShowGhostModal(true)
                                  }}
                                  className={`w-full px-2.5 py-1.5 text-left rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                                    isLight ? 'hover:bg-amber-50 text-slate-800' : 'hover:bg-yellow-500/10 text-zinc-200'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5">
                                    <Ghost className="w-3.5 h-3.5 text-indigo-400" />
                                    <span>Ghost Mode</span>
                                  </div>
                                  <span className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded ${
                                    ghostActive
                                      ? 'bg-indigo-500/20 text-indigo-400'
                                      : 'bg-zinc-500/15 text-zinc-400'
                                  }`}>
                                    {ghostActive ? 'Active' : 'Off'}
                                  </span>
                                </button>
                              )
                            })()}
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic('light')
                                setShowFriendsMenu(false)
                                setShowProfileDrawer(true)
                              }}
                              className={`w-full px-2.5 py-1.5 text-left rounded-xl text-xs font-bold flex items-center gap-2.5 transition-colors cursor-pointer ${
                                isLight ? 'hover:bg-amber-50 text-slate-800' : 'hover:bg-yellow-500/10 text-zinc-200'
                              }`}
                            >
                              <Settings className="w-3.5 h-3.5 text-amber-500" />
                              <span>All Chat &amp; App Settings</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Vertical Friend List (Tap to chat, Tap & Hold or 3-Dot for Quick Actions) */}
                {filteredSortedFriends.length === 0 ? (
                  <div className="p-8 text-center space-y-3">
                    <div className={`w-12 h-12 mx-auto rounded-2xl flex items-center justify-center ${
                      isLight ? 'bg-slate-100 text-slate-400' : 'bg-[#18181b] text-zinc-400'
                    }`}>
                      <Users className="w-6 h-6" />
                    </div>
                    <div className="space-y-1">
                      <h4 className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        {conversationFilter.trim() ? `No friends matching "${conversationFilter.trim()}"` : 'No friends yet'}
                      </h4>
                      <p className={`text-xs ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                        {conversationFilter.trim()
                          ? 'Search across all JDLX Chat users to send a friend request.'
                          : 'Add friends by username, phone, or contacts to chat and view statuses.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (conversationFilter.trim()) setGlobalSearchQuery(conversationFilter.trim())
                        setShowAddFriendModal(true)
                        setFriendModalTab('search')
                      }}
                      className={`mt-2 px-4 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95 ${
                        isLight
                          ? 'bg-amber-500 text-white hover:bg-amber-600'
                          : 'bg-[#facc15] text-[#09090b] hover:bg-[#eab308]'
                      }`}
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>{conversationFilter.trim() ? `Find "${conversationFilter.trim()}"` : 'Find Friends'}</span>
                    </button>
                  </div>
                ) : (
                  <div>
                    {filteredSortedFriends.map((fr) => {
                      const friendDisappearing = getDisappearingMode(fr)
                      const isOnline = !ghostSettings?.hide_online_status && Boolean(
                        fr.is_online ||
                        (activeConversation && (sameId(fr.friend_id, activeConversation.other_user?.id) || sameId(fr.friend_id, activeConversation.contact_id)) && isContactOnline)
                      )
                      const friendMood = friendMoodByUserId.get(String(fr.friend_id))
                      const matchedConv = getConversationForFriend(fr)
                      const isSelected = Boolean(matchedConv && sameId(activeRoomId, matchedConv.id))

                      return (
                        <div
                          key={fr.friend_id}
                          onTouchStart={(e) => handleFriendTouchStart(fr, e)}
                          onTouchEnd={(e) => handleFriendTouchEnd(e, fr)}
                          onTouchMove={handleFriendTouchMove}
                          onContextMenu={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            triggerHaptic('medium')
                            setFriendQuickActionsTarget(fr)
                          }}
                          onClick={(e) => {
                            if (isLongPressTriggeredRef.current) {
                              e.preventDefault()
                              e.stopPropagation()
                              return
                            }
                            handleDirectChatStart({ id: fr.friend_id, username: fr.username, name: fr.name })
                          }}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.target !== e.currentTarget) return
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              handleDirectChatStart({ id: fr.friend_id, username: fr.username, name: fr.name })
                            }
                          }}
                          className={`group relative flex cursor-pointer select-none items-center gap-3 border-l-2 px-3.5 py-3 transition-colors sm:p-3.5 after:content-[''] after:absolute after:bottom-0 after:left-[72px] after:right-3.5 after:h-px ${
                            isLight ? 'after:bg-slate-100' : 'after:bg-white/[0.04]'
                          } ${
                            isSelected
                              ? isLight ? 'border-amber-500 bg-amber-50/60' : 'border-amber-400/80 bg-white/[0.045]'
                              : isLight ? 'border-transparent bg-white hover:bg-[#f7f8fa]' : 'border-transparent bg-transparent hover:bg-white/[0.025]'
                          }`}
                        >
                          <div className="relative shrink-0">
                            <div className={`flex h-12 w-12 items-center justify-center overflow-hidden rounded-full border text-sm font-semibold ${
                              isOnline
                                ? isLight ? 'border-emerald-400/70 bg-amber-50 text-amber-800' : 'border-emerald-500/40 bg-[#1a1d22] text-[#facc15]'
                                : isLight ? 'border-slate-200 bg-[#f2f4f7] text-slate-600' : 'border-white/[0.08] bg-[#1a1d22] text-zinc-300'
                            }`}>
                              <AvatarImage
                                src={fr.profile_image}
                                className="h-full w-full object-cover pointer-events-none"
                                fallback={(fr.name?.[0] || fr.username?.[0] || 'U').toUpperCase()}
                              />
                            </div>
                            {isOnline && (
                              <span className="absolute bottom-0 right-0 flex h-3 w-3 items-center justify-center pointer-events-none" title="Online">
                                <span className="relative inline-flex h-3 w-3 rounded-full bg-emerald-500 border-2 border-white dark:border-[#0f1114]" />
                              </span>
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <h4 className={`flex min-w-0 items-center gap-1.5 truncate text-[14.5px] sm:text-[13.5px] font-semibold ${
                                isLight ? 'text-slate-900' : 'text-zinc-100'
                              }`}>
                                <span className="truncate">
                                  {getContactDisplayName(fr) || fr.name || (fr.username ? `@${fr.username}` : 'Friend')}
                                </span>
                                {getContactCustomNickname(fr) && (
                                  <Tag className="w-2.5 h-2.5 text-amber-500 shrink-0 opacity-70" />
                                )}
                                {friendMood && (
                                  <span
                                    className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-500 shrink-0"
                                    title={friendMood.note || friendMood.label}
                                  >
                                    <span>{friendMood.emoji}</span>
                                    <span className="hidden sm:inline">{friendMood.label}</span>
                                  </span>
                                )}
                              </h4>

                              {friendDisappearing !== 'off' && (
                                <span
                                  className="inline-flex items-center gap-0.5 text-[10px] font-mono font-bold text-amber-500 shrink-0"
                                  title={`Auto-delete: ${friendDisappearing}`}
                                >
                                  <Timer className="w-3 h-3" />
                                  <span>{friendDisappearing}</span>
                                </span>
                              )}
                            </div>
                            <p className={`text-[12px] sm:text-[11px] truncate flex items-center gap-1.5 ${
                              isOnline ? 'text-emerald-500 font-semibold' : isLight ? 'text-slate-500' : 'text-zinc-400'
                            }`}>
                              <span>{isOnline ? 'Online' : (fr.username ? `@${fr.username}` : 'Offline')}</span>
                              {isOnline && fr.username && (
                                <span className={`font-mono opacity-75 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                                  • @{fr.username}
                                </span>
                              )}
                            </p>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                triggerHaptic('light')
                                setFriendQuickActionsTarget(fr)
                              }}
                              title={`Friend options for ${fr.name || fr.username}`}
                              aria-label={`Friend options for ${fr.name || fr.username}`}
                              className={`ui-icon-btn h-8 w-8 ${
                                isLight ? 'text-slate-500 hover:text-slate-800' : 'text-zinc-400 hover:text-white'
                              }`}
                            >
                              <MoreVertical className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            ) : ((!conversationsLoaded || conversationsLoading) && conversations.length === 0) ? (
              <div className="p-3 space-y-2" aria-label="Loading chats">
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className={`p-3 sm:p-3.5 rounded-2xl border flex items-center gap-3 chat-shimmer-sweep ${
                      isLight ? 'bg-slate-50/80 border-slate-200' : 'bg-[#18181b]/80 border-white/[0.07]'
                    }`}
                  >
                    <div className={`w-12 h-12 rounded-2xl shrink-0 ${isLight ? 'bg-slate-200' : 'bg-zinc-800'}`} />
                    <div className="flex-1 space-y-2 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <div className={`h-3 rounded-full ${isLight ? 'bg-slate-200' : 'bg-zinc-700/80'} ${i % 2 === 0 ? 'w-28' : 'w-36'}`} />
                        <div className={`h-2.5 rounded-full w-10 ${isLight ? 'bg-slate-100' : 'bg-zinc-800'}`} />
                      </div>
                      <div className={`h-2.5 rounded-full ${isLight ? 'bg-slate-100' : 'bg-zinc-800/80'} ${i === 1 ? 'w-4/5' : 'w-3/5'}`} />
                    </div>
                  </div>
                ))}
              </div>
            ) : filteredConversations.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <div className={`w-12 h-12 mx-auto rounded-2xl flex items-center justify-center ${
                  conversationsError && conversations.length === 0
                    ? 'bg-rose-500/10 text-rose-400'
                    : isLight ? 'bg-slate-100 text-slate-400' : 'bg-[#18181b] text-zinc-400'
                }`}>
                  {conversationsError ? (
                    <AlertCircle className="w-6 h-6" />
                  ) : conversationTabFilter === 'pinned' ? (
                    <Pin className="w-6 h-6 text-amber-500" />
                  ) : (
                    <MessageCircle className="w-6 h-6" />
                  )}
                </div>
                <div className="space-y-1">
                  <h4 className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    {conversationsError && conversations.length === 0
                      ? 'Could not load chats'
                      : conversationFilter.trim() && conversations.length > 0
                        ? `No chats matching "${conversationFilter.trim()}"`
                        : conversationTabFilter === 'unread'
                          ? 'No unread messages'
                          : conversationTabFilter === 'pinned'
                            ? 'No pinned chats'
                            : 'No chats yet'}
                  </h4>
                  <p className={`text-xs ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                    {conversationsError && conversations.length === 0
                      ? conversationsError
                      : conversationFilter.trim() && conversations.length > 0
                        ? 'You can search across all JDLX Chat users to start a new chat.'
                        : conversationTabFilter === 'unread'
                          ? 'You are all caught up on all your conversations!'
                          : conversationTabFilter === 'pinned'
                            ? 'Swipe left on any conversation or tap the pin icon to keep it at the top.'
                            : 'Add a friend by @username or email, then start chatting!'}
                  </p>
                </div>
                {conversationsError && conversations.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      fetchConversations()
                    }}
                    disabled={conversationsLoading}
                    className={`mt-2 px-4 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95 disabled:opacity-60 ${
                      isLight
                        ? 'bg-amber-500 text-white hover:bg-amber-600'
                        : 'bg-[#facc15] text-[#09090b] hover:bg-[#eab308]'
                    }`}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${conversationsLoading ? 'animate-spin' : ''}`} />
                    <span>{conversationsLoading ? 'Retrying…' : 'Retry'}</span>
                  </button>
                ) : conversationTabFilter !== 'all' && !conversationFilter.trim() ? (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setConversationTabFilter('all')
                    }}
                    className={`mt-2 px-4 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95 ${
                      isLight 
                        ? 'bg-amber-500 text-white hover:bg-amber-600' 
                        : 'bg-[#facc15] text-[#09090b] hover:bg-[#eab308]'
                    }`}
                  >
                    <span>View all chats</span>
                  </button>
                ) : conversationFilter.trim() && conversations.length > 0 ? (
                  <button type="button"
                    onClick={() => {
                      setGlobalSearchQuery(conversationFilter.trim())
                      setShowAddFriendModal(true)
                      setFriendModalTab('search')
                    }}
                    className={`mt-2 px-4 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95 ${
                      isLight 
                        ? 'bg-amber-500 text-white hover:bg-amber-600' 
                        : 'bg-[#facc15] text-[#09090b] hover:bg-[#eab308]'
                    }`}
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>Search all users for &ldquo;{conversationFilter.trim()}&rdquo;</span>
                  </button>
                ) : (
                  <button type="button"
                    onClick={() => {
                      setShowAddFriendModal(true)
                      setFriendModalTab('search')
                    }}
                    className={`mt-2 px-4 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95 ${
                      isLight 
                        ? 'bg-amber-500 text-white hover:bg-amber-600' 
                        : 'bg-[#facc15] text-[#09090b] hover:bg-[#eab308]'
                    }`}
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Find Friends</span>
                  </button>
                )}
              </div>
            ) : (
              <>
                {filteredConversations.map((conv) => {
                  const isSelected = sameId(activeRoomId, conv.id)
                  const isOnline = !ghostSettings?.hide_online_status && Boolean(
                    (sameId(activeRoomId, conv.id) && isContactOnline) || 
                    conv.contact_online ||
                    conv.other_user?.is_online ||
                    (friends && friends.some((f) => (sameId(f.friend_id, conv.other_user?.id) || sameId(f.friend_id, conv.contact_id)) && f.is_online))
                  )
                  const roomDraft = drafts[conv.id]?.trim()
                  const hasDraft = Boolean(roomDraft && !isSelected)
                  const isSentByMe = Boolean(chatUser?.id && sameId(conv.last_message_user_id, chatUser.id) && conv.last_message)
                  const isPinned = pinnedRoomIds.some((id) => sameId(id, conv.id))
                  const isPeerTypingThisRoom = !ghostSettings?.hide_typing_indicator && Boolean(sameId(activeRoomId, conv.id) && peerTyping)
                  const friendTarget = getFriendForConversation(conv)

                  return (
                    <SwipeableConversationRow
                      key={conv.id}
                      conv={conv}
                      isPinned={isPinned}
                      isOpen={sameId(openSwipeId, conv.id)}
                      onOpen={(id) => setOpenSwipeId(id)}
                      onClose={() => setOpenSwipeId(null)}
                      onTogglePin={togglePinConversation}
                      onClear={handleSwipeClear}
                      onSelect={handleSelectConversation}
                      onLongPress={friendTarget ? () => setFriendQuickActionsTarget(friendTarget) : null}
                      onContextMenu={friendTarget ? (e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        triggerHaptic('medium')
                        setFriendQuickActionsTarget(friendTarget)
                      } : undefined}
                      isLight={isLight}
                    >
                      <div
                        className={`group relative flex cursor-pointer select-none items-center gap-3 border-l-2 px-3.5 py-3 transition-colors sm:p-3.5 after:content-[''] after:absolute after:bottom-0 after:left-[72px] after:right-3.5 after:h-px ${
                          isLight ? 'after:bg-slate-100' : 'after:bg-white/[0.04]'
                        } ${
                          isSelected
                            ? isLight
                              ? 'border-amber-500 bg-amber-50/60'
                              : 'border-amber-400/80 bg-white/[0.045]'
                            : isLight
                              ? 'border-transparent bg-white hover:bg-[#f7f8fa]'
                              : 'border-transparent bg-transparent hover:bg-white/[0.025]'
                        }`}
                      >
                        {/* Contact Avatar with Live Online Presence Beacon */}
                        <div className="relative shrink-0">
                          <div className={`flex h-12 w-12 items-center justify-center overflow-hidden rounded-full border text-sm font-semibold transition-transform group-hover:scale-[1.02] ${
                            isSelected
                              ? isLight
                                ? 'border-amber-300 bg-amber-100 text-amber-800'
                                : 'border-amber-500/30 bg-amber-500/15 text-amber-200'
                              : isLight
                                ? 'border-slate-200 bg-[#f2f4f7] text-slate-600'
                                : 'border-white/[0.08] bg-[#1a1d22] text-zinc-300'
                          }`}>
                            <AvatarImage
                              src={conv.contact_avatar}
                              className="h-full w-full object-cover"
                              fallback={conv.is_group ? <Users className="w-5 h-5" /> : (getContactDisplayName(conv)?.[0]?.toUpperCase() || 'U')}
                            />
                          </div>
                          {isOnline && (
                            <span className="absolute bottom-0 right-0 flex h-3 w-3 items-center justify-center pointer-events-none" title="Online">
                              <span className="relative inline-flex h-3 w-3 rounded-full bg-emerald-500 border-2 border-white dark:border-[#0f1114]" />
                            </span>
                          )}
                        </div>

                        {/* Chat Details */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between mb-1">
                            <h4 className={`flex min-w-0 items-center gap-1.5 truncate text-[14.5px] sm:text-[13.5px] font-semibold transition-colors ${
                              isLight ? 'text-slate-900' : 'text-zinc-100'
                            }`}>
                              <span className="truncate">{getContactDisplayName(conv)}</span>
                              {getContactCustomNickname(conv) && (
                                <Tag className="w-2.5 h-2.5 text-amber-500 shrink-0 opacity-70" title={`Custom device name (Original: ${conv.contact_name})`} />
                              )}
                              {conv.contact_public_key && (
                                <span title="Text messages are end-to-end encrypted" className="inline-flex items-center text-emerald-500/80 shrink-0">
                                  <Lock className="w-2.5 h-2.5" />
                                </span>
                              )}
                            </h4>

                            <div className="flex items-center gap-1.5 shrink-0 ml-2">
                              {/* Muted Icon */}
                              {isRoomMuted(conv.id) && (
                                <VolumeX className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0" title={`Notifications muted (${getMuteRemainingLabel(conv.id)})`} />
                              )}
                              {/* Pinned Icon */}
                              {isPinned && (
                                <Pin className="w-3 h-3 text-[#facc15] fill-[#facc15] shrink-0" title="Pinned chat" />
                              )}
                              <span className={`text-[11px] sm:text-[10px] font-normal tabular-nums ${
                                conv.unread_count > 0
                                  ? isLight ? 'font-semibold text-amber-700' : 'font-semibold text-amber-400'
                                  : isLight ? 'text-slate-500' : 'text-zinc-400'
                              }`}>
                                {conv.last_message ? formatTime(conv.last_message_at) : ''}
                              </span>
                            </div>
                          </div>

                          {/* Message preview snippet or live typing */}
                          <div className="flex items-center justify-between gap-1.5">
                            {isPeerTypingThisRoom ? (
                              <div className={`flex items-center gap-1.5 h-4 text-[13px] sm:text-xs font-semibold min-w-0 ${
                                isLight ? 'text-amber-600' : 'text-[#facc15]'
                              }`}>
                                <span className="flex items-center gap-0.5 shrink-0 pt-0.5">
                                  <span className={`w-1.5 h-1.5 rounded-full animate-typing-dot-1 ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                                  <span className={`w-1.5 h-1.5 rounded-full animate-typing-dot-2 ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                                  <span className={`w-1.5 h-1.5 rounded-full animate-typing-dot-3 ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                                </span>
                                <span className="truncate tracking-tight text-xs sm:text-[11px]">
                                  {(conv.is_group || conv.room_type === 'group') && peerTypingUser?.name
                                    ? `${peerTypingUser.name.split(' ')[0]} typing…`
                                    : 'typing…'}
                                </span>
                              </div>
                            ) : hasDraft ? (
                              <p className="text-[13px] sm:text-xs truncate font-medium flex items-center gap-1 min-w-0">
                                <span className="text-rose-500 font-bold shrink-0 text-xs sm:text-[11px]">Draft:</span>
                                <span className={`truncate text-[13px] sm:text-xs ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                                  {roomDraft}
                                </span>
                              </p>
                            ) : (
                              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                {/* Sent by me delivery / read receipts */}
                                {isSentByMe && (() => {
                                  const convIsRead = !ghostSettings?.hide_read_receipts && Boolean(conv.last_message_is_read)
                                  const convIsDelivered = !ghostSettings?.hide_online_status && Boolean(conv.peer_online || conv.contact_online || conv.last_msg_is_delivered)
                                  return (
                                    <span className="shrink-0 inline-flex items-center" title={convIsRead ? 'Seen' : (convIsDelivered || conv.last_msg_is_delivered ? 'Delivered' : 'Sent')}>
                                      {convIsRead ? (
                                        <CheckCheck className="w-3.5 h-3.5 text-sky-500 stroke-[2.3]" />
                                      ) : (convIsDelivered || conv.last_msg_is_delivered) ? (
                                        <CheckCheck className={`w-3.5 h-3.5 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`} />
                                      ) : (
                                        <Check className={`w-3.5 h-3.5 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`} />
                                      )}
                                    </span>
                                  )
                                })()}

                                {/* Rich media snippet indicator */}
                                {conv.last_message_type === 'audio' ? (
                                  <span className="inline-flex items-center gap-1 text-[13px] sm:text-xs truncate">
                                    <Mic className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                                    <span className={conv.unread_count > 0 ? (isLight ? 'text-slate-900 font-bold' : 'text-white font-bold') : (isLight ? 'text-slate-600' : 'text-zinc-300')}>
                                      Voice note
                                    </span>
                                  </span>
                                ) : conv.last_message_type === 'image' ? (
                                  <span className="inline-flex items-center gap-1 text-[13px] sm:text-xs truncate">
                                    <Camera className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                                    <span className={conv.unread_count > 0 ? (isLight ? 'text-slate-900 font-bold' : 'text-white font-bold') : (isLight ? 'text-slate-600' : 'text-zinc-300')}>
                                      Photo
                                    </span>
                                  </span>
                                ) : conv.last_message_type === 'document' || (conv.last_message && conv.last_message.toLowerCase().includes('document')) ? (
                                  <span className="inline-flex items-center gap-1 text-[13px] sm:text-xs truncate">
                                    <FileText className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-blue-600' : 'text-blue-400'}`} />
                                    <span className={conv.unread_count > 0 ? (isLight ? 'text-slate-900 font-bold' : 'text-white font-bold') : (isLight ? 'text-slate-600' : 'text-zinc-300')}>
                                      Document
                                    </span>
                                  </span>
                                ) : conv.last_message_type === 'video' ? (
                                  <span className="inline-flex items-center gap-1 text-[13px] sm:text-xs truncate">
                                    <Video className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                                    <span className={conv.unread_count > 0 ? (isLight ? 'text-slate-900 font-bold' : 'text-white font-bold') : (isLight ? 'text-slate-600' : 'text-zinc-300')}>
                                      Video
                                    </span>
                                  </span>
                                ) : conv.last_message_type === 'deleted' ? (
                                  <span className="inline-flex items-center gap-1 text-[13px] sm:text-xs italic opacity-70 truncate">
                                    <Ban className="w-3 h-3 shrink-0" />
                                    <span>This message was deleted</span>
                                  </span>
                                ) : conv.last_message && ATTACHMENT_PLACEHOLDER_CAPTIONS.has(conv.last_message.trim()) ? (
                                  <span className="inline-flex items-center gap-1 text-[13px] sm:text-xs truncate">
                                    <Paperclip className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                                    <span className={conv.unread_count > 0 ? (isLight ? 'text-slate-900 font-bold' : 'text-white font-bold') : (isLight ? 'text-slate-600' : 'text-zinc-300')}>
                                      Attachment
                                    </span>
                                  </span>
                                ) : conv.last_message ? (
                                  <p className={`text-[13px] sm:text-xs truncate font-medium ${
                                    conv.unread_count > 0
                                      ? (isLight ? 'text-slate-900 font-semibold' : 'text-white font-semibold')
                                      : (isLight ? 'text-slate-500' : 'text-zinc-400')
                                  }`}>
                                    {conv.last_message}
                                  </p>
                                ) : (
                                  <p className={`text-[13px] sm:text-xs truncate italic ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                                    No messages yet
                                  </p>
                                )}
                              </div>
                            )}

                            <div className="flex items-center gap-1.5 shrink-0 ml-1">
                              {/* Desktop Hover pin toggle button */}
                              <button
                                type="button"
                                onClick={(e) => togglePinConversation(e, conv.id)}
                                title={isPinned ? 'Unpin chat' : 'Pin chat to top'}
                                className={`hidden md:inline-flex cursor-pointer rounded-lg p-1 opacity-0 transition-all hover:scale-110 focus-visible:opacity-100 group-hover:opacity-100 active:scale-95 ${
                                  isPinned ? 'text-[#facc15]' : isLight ? 'text-slate-400 hover:text-amber-600' : 'text-zinc-500 hover:text-white'
                                }`}
                              >
                                <Pin className={`w-3.5 h-3.5 ${isPinned ? 'fill-[#facc15]' : ''}`} />
                              </button>

                              {/* Unread badge pill */}
                              {conv.unread_count > 0 && (
                                <span className={`flex h-5 min-w-[20px] animate-badge-bounce items-center justify-center rounded-full px-1.5 text-[10.5px] font-bold tabular-nums ${
                                  isLight ? 'bg-amber-500 text-white' : 'bg-amber-400 text-[#171204]'
                                }`}>
                                  {conv.unread_count > 99 ? '99+' : conv.unread_count}
                                </span>
                              )}

                              {/* Friend 3-Dot Quick Actions Trigger */}
                              {friendTarget && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    triggerHaptic('light')
                                    setFriendQuickActionsTarget(friendTarget)
                                  }}
                                  title={`Options for ${getContactDisplayName(conv)}`}
                                  aria-label={`Options for ${getContactDisplayName(conv)}`}
                                  className={`ui-icon-btn h-7 w-7 opacity-75 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity ${
                                    isLight ? 'text-slate-500 hover:text-slate-900' : 'text-zinc-400 hover:text-white'
                                  }`}
                                >
                                  <MoreVertical className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </SwipeableConversationRow>
                  )
                })}
              {conversationFilter.trim() && (
                <div className="p-3 text-center border-t border-dashed mt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setGlobalSearchQuery(conversationFilter.trim())
                      setShowAddFriendModal(true)
                      setFriendModalTab('search')
                    }}
                    className={`w-full py-2 px-3 rounded-xl text-xs font-bold transition-all border flex items-center justify-center gap-1.5 cursor-pointer ${
                      isLight
                        ? 'bg-amber-50 hover:bg-amber-100 border-amber-200 text-amber-900'
                        : 'bg-zinc-900/80 hover:bg-zinc-800 border-zinc-700/60 text-amber-400'
                    }`}
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>Search all users for &ldquo;{conversationFilter.trim()}&rdquo;</span>
                  </button>
                </div>
              )}
            </>
          )}
          </div>

          {/* Floating Action Button (FAB) for Mobile Chat List (WhatsApp / Telegram style New Chat FAB) */}
          <div className="md:hidden fixed right-5 bottom-[max(1.5rem,env(safe-area-inset-bottom,1.5rem))] z-40">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('medium')
                setFriendModalTab('search')
                setShowAddFriendModal(true)
              }}
              title="Start new chat or add friend"
              aria-label="Start new chat or add friend"
              className="tap-bounce relative flex h-14 w-14 animate-fab-spring cursor-pointer items-center justify-center rounded-2xl bg-amber-400 text-[#171204] shadow-xl shadow-amber-500/25 transition-all hover:bg-amber-300 active:scale-95"
            >
              <MessageSquarePlus className="w-6 h-6 stroke-[2]" />
            </button>
          </div>
        </aside>

        {/* ══════════════════════════════════════════════════════════════ */}
        {/* RIGHT PANE: ACTIVE CHAT CONVERSATION VIEW                     */}
        {/* ══════════════════════════════════════════════════════════════ */}
        <main 
          style={{
            touchAction: 'pan-y',
            overscrollBehaviorX: 'none',
            '--mobile-chat-x': edgeSwipeOffset > 0
              ? `${edgeSwipeOffset}px`
              : mobileChatPresence.isClosing
                ? '100%'
                : mobileChatSlideIn
                  ? '0%'
                  : '100%'
          }}
          onTouchStart={handleEdgeTouchStart}
          onTouchMove={handleEdgeTouchMove}
          onTouchEnd={handleEdgeTouchEnd}
          onTouchCancel={handleEdgeTouchEnd}
          className={`relative w-full max-w-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:transition-colors jdlx-privacy-sensitive ${
            isLight ? 'bg-[#f6f7f9]' : 'bg-[#090a0c]'
          } ${
            mobileChatPresence.mounted
              ? `flex mobile-chat-pane max-md:shadow-[-12px_0_32px_rgba(0,0,0,0.45)] ${
                  isEdgeDragging ? 'mobile-chat-dragging' : ''
                } ${mobileChatPresence.isClosing ? 'max-md:pointer-events-none' : ''}`
              : 'hidden md:flex'
          }`}
        >
          {/* Floating Edge Swipe-to-Back Visual Pill (iOS / Android Native standard) */}
          {edgeSwipeOffset > 6 && (
            <div 
              style={{
                left: `${Math.min(edgeSwipeOffset * 0.8, 64)}px`,
                opacity: Math.min(edgeSwipeOffset / 50, 1),
                transform: `translateY(-50%) scale(${Math.min(0.7 + (edgeSwipeOffset / 120) * 0.4, 1.1)})`,
              }}
              className="pointer-events-none absolute top-1/2 z-50 flex h-10 w-10 -translate-x-1/2 items-center justify-center rounded-full bg-amber-400 text-[#171204] shadow-lg shadow-amber-500/20 transition-transform"
            >
              <ArrowLeft className={`w-5 h-5 transition-transform duration-150 ${edgeSwipeOffset >= 60 ? 'scale-125 stroke-[2.5]' : 'stroke-2'}`} />
            </div>
          )}

          {activeConversation ? (
            <>
              {/* Active Chat Header */}
              <div className={`ios-safe-header relative z-20 flex min-h-[58px] sm:min-h-[64px] shrink-0 items-center justify-between border-b px-2.5 sm:px-4 md:px-5 transition-colors select-none ${
                isLight ? 'border-[#e4e7ec] bg-white' : 'border-white/[0.07] bg-[#0f1114]'
              }`}>
                <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1">
                  {/* Mobile Back button to Chat List */}
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setMobileView('list')
                    }}
                    aria-label="Back to chats"
                    className="ui-icon-btn h-9 w-9 md:hidden shrink-0"
                  >
                    <ArrowLeft className="h-[19px] w-[19px] stroke-[2]" />
                  </button>

                  {/* Active Contact Avatar & Name (Clickable Profile) */}
                  <div
                    onClick={() => setShowContactInfoModal(true)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setShowContactInfoModal(true)
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    aria-label="View contact profile and encryption details"
                    className="group flex min-w-0 flex-1 cursor-pointer select-none items-center gap-2.5 transition-all hover:opacity-90 active:scale-[0.99]"
                    title="Click to view contact profile & encryption details"
                  >
                    <div className="relative shrink-0">
                      <div className={`flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center overflow-hidden rounded-full border text-sm font-semibold transition-transform group-hover:scale-[1.03] ${
                        isLight 
                          ? 'border-slate-200 bg-amber-50 text-amber-800' 
                          : 'border-white/10 bg-[#1a1d22] text-amber-300'
                      }`}>
                        {activeConversation?.is_group && !activeConversation.contact_avatar ? (
                          <Users className="w-5 h-5" />
                        ) : (
                          <AvatarImage
                            src={activeConversation.contact_avatar}
                            className="h-full w-full object-cover"
                            fallback={
                              activeConversation?.is_group
                                ? <Users className="w-5 h-5" />
                                : (getContactDisplayName(activeConversation)?.[0]?.toUpperCase() || 'U')
                            }
                          />
                        )}
                      </div>
                      {peerTyping ? (
                        <span className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center pointer-events-none" title="Typing…">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                          <span className="relative inline-flex h-2.5 w-2.5 rounded-full border-2 border-white bg-amber-500 dark:border-[#0f1114]" />
                        </span>
                      ) : !activeConversation?.is_group && isContactOnline ? (
                        <span className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center pointer-events-none" title="Online">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                          <span className="presence-beacon relative inline-flex h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-500 dark:border-[#0f1114]" />
                        </span>
                      ) : null}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
                        <h3 className={`flex min-w-0 items-center gap-1.5 text-[14px] sm:text-[15px] font-semibold tracking-tight ${
                          isLight ? 'text-slate-900' : 'text-white'
                        }`}>
                          <span className="min-w-0 truncate">{getContactDisplayName(activeConversation)}</span>
                          {getContactCustomNickname(activeConversation) && (
                            <span className="hidden sm:inline-block text-[9px] font-mono px-1 py-0.2 rounded bg-amber-500/15 text-amber-500 dark:text-[#facc15] font-bold shrink-0 border border-amber-500/25" title={`Custom device name (Original: ${activeConversation.contact_name})`}>
                              custom
                            </span>
                          )}
                        </h3>
                        <ShieldCheck className={`h-3.5 w-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-amber-400'}`} />
                        {screenSecurity && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              const next = toggleStealthMode()
                              setStealthMode(next)
                              triggerHaptic('selection')
                              toast(
                                next
                                  ? '👁️ Stealth Anti-Screenshot Active: Messages are veiled in frosted blur and reveal only when hovered.'
                                  : '🛡️ Stealth Mode Disabled: Standard screenshot protection active.',
                                {
                                  id: 'stealth-toggle-toast',
                                  icon: next ? '👁️' : '🛡️',
                                  duration: 3500,
                                  style: {
                                    background: '#18181b',
                                    color: '#facc15',
                                    border: '1px solid rgba(250, 204, 21, 0.4)',
                                    fontWeight: '600',
                                    fontSize: '12px'
                                  }
                                }
                              )
                            }}
                            className={`hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider shrink-0 select-none transition-all cursor-pointer ${
                              stealthMode
                                ? 'bg-amber-500/20 text-[#facc15] border border-amber-500/40 shadow-xs'
                                : 'bg-emerald-500/15 text-emerald-500 dark:text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/25'
                            }`}
                            title={stealthMode ? "Stealth Anti-Screenshot Mode Active (Click to disable)" : "Screenshot Protection Active (Click to toggle Stealth Anti-Screenshot Mask)"}
                          >
                            <Lock className="w-2.5 h-2.5" />
                            <span>{stealthMode ? 'Stealth Guard' : 'Protected'}</span>
                          </button>
                        )}
                        {isRoomMuted(activeRoomId) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              triggerHaptic('light')
                              setShowMuteModal(true)
                            }}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-mono font-bold bg-amber-500/15 text-amber-500 dark:text-[#facc15] border border-amber-500/30 hover:bg-amber-500/25 transition-all cursor-pointer shrink-0"
                            title={`Notifications muted (${getMuteRemainingLabel(activeRoomId)}). Click to manage.`}
                          >
                            <VolumeX className="w-3 h-3 shrink-0" />
                            <span className="hidden sm:inline">{getMuteRemainingLabel(activeRoomId)}</span>
                          </button>
                        )}
                        {currentDisappearingMode !== 'off' && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              triggerHaptic('light')
                              setShowDisappearingModal(true)
                            }}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-mono font-bold bg-amber-500/15 text-amber-500 dark:text-[#facc15] border border-amber-500/30 hover:bg-amber-500/25 transition-all cursor-pointer shrink-0"
                            title={`Disappearing messages: ${currentDisappearingMode}`}
                          >
                            <Timer className="w-2.5 h-2.5" />
                            <span>{currentDisappearingMode}</span>
                          </button>
                        )}
                        {featureFlags?.mood_connect !== false && activeFriendMood && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              triggerHaptic('light')
                              setMoodModalTab('friends')
                              setShowMoodModal(true)
                            }}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-bold bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 transition-all cursor-pointer shrink-0"
                            title={activeFriendMood.note ? `${activeFriendMood.label}: ${activeFriendMood.note}` : activeFriendMood.label}
                          >
                            <span>{activeFriendMood.emoji}</span>
                            <span className="hidden sm:inline">{activeFriendMood.label}</span>
                          </button>
                        )}
                      </div>
                      <p className="text-[10.5px] sm:text-[11px] font-medium flex items-center gap-1 sm:gap-1.5">
                        <span className={`font-bold flex items-center gap-1 sm:gap-1.5 ${
                          (peerTyping && !ghostSettings?.hide_typing_indicator)
                            ? 'text-amber-600 dark:text-amber-400'
                            : activeConversation?.is_group
                              ? 'text-amber-600 dark:text-amber-400'
                              : isContactOnline
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : isLight ? 'text-slate-500' : 'text-zinc-400'
                        }`}>
                          {(peerTyping && !ghostSettings?.hide_typing_indicator) ? (
                            <span className="relative flex h-2 w-2 shrink-0 items-center justify-center">
                              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-amber-500" />
                            </span>
                          ) : (
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              activeConversation?.is_group
                                ? 'bg-amber-400'
                                : isContactOnline ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]' : 'bg-zinc-500/50'
                            }`} />
                          )}
                          <span className="truncate">
                            {(peerTyping && !ghostSettings?.hide_typing_indicator)
                              ? ((activeConversation?.is_group || activeConversation?.room_type === 'group') && peerTypingUser?.name
                                ? `${peerTypingUser.name.split(' ')[0]} typing…`
                                : 'typing…')
                              : activeConversation?.is_group
                                ? `${activeConversation?.member_count || 0} members`
                                : isContactOnline
                                  ? 'Online'
                                  : (() => {
                                      const rawLastSeen = !ghostSettings?.hide_last_seen
                                        ? (activeConversation?.contact_last_seen || activeConversation?.other_user?.last_seen_at)
                                        : null
                                      if (!rawLastSeen) return 'Offline'
                                      const dt = new Date(rawLastSeen)
                                      if (Number.isNaN(dt.getTime())) return 'Offline'
                                      const sameDay = dt.toDateString() === new Date().toDateString()
                                      return sameDay ? `Last seen ${timeFormatter.format(dt)}` : `Last seen ${shortDateFormatter.format(dt)}`
                                    })()}
                          </span>
                        </span>
                        <span className={`hidden sm:inline opacity-30 ${isLight ? 'text-slate-400' : 'text-zinc-600'}`}>•</span>
                        <span className="hidden sm:flex items-center gap-1 text-[10px] font-medium text-emerald-600 dark:text-emerald-400 truncate" title="End-to-End Encrypted Messaging">
                          <Lock className="w-2.5 h-2.5 shrink-0" />
                          <span>{activeConversation?.contact_public_key ? 'Text E2EE' : 'Encrypted text'}</span>
                        </span>
                      </p>
                    </div>
                  </div>
                </div>

                {/* Active Chat Header Quick Actions: Voice Call, Video Call, Search, More */}
                <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 ml-1.5 sm:ml-2">
                  {/* Voice Call — direct chats only (the call signaling is 1-to-1) */}
                  {!activeConversation?.is_group && <button
                    type="button"
                    onClick={() => startCall('voice')}
                    title="Start voice call"
                    aria-label="Start voice call"
                    disabled={callStarting || Boolean(activeCall?.state === 'ringing' || activeCall?.state === 'active')}
                    className="ui-icon-btn h-9 w-9"
                  >
                    <Phone className={`w-[18px] h-[18px] sm:w-4 sm:h-4 stroke-[1.85] ${activeCall?.state === 'ringing' || activeCall?.state === 'active' ? 'opacity-50' : 'opacity-100'}`} />
                  </button>}

                  {/* Video Call — direct chats only */}
                  {!activeConversation?.is_group && <button
                    type="button"
                    onClick={() => startCall('video')}
                    title="Start video call"
                    aria-label="Start video call"
                    disabled={callStarting || Boolean(activeCall?.state === 'ringing' || activeCall?.state === 'active')}
                    className="ui-icon-btn h-9 w-9"
                  >
                    <Video className={`w-[18px] h-[18px] sm:w-4 sm:h-4 stroke-[1.85] ${activeCall?.state === 'ringing' || activeCall?.state === 'active' ? 'opacity-50' : 'opacity-100'}`} />
                  </button>}

                  {/* Call history — voice/video only, so direct chats only (mobile accesses via header menu) */}
                  {!activeConversation?.is_group && <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      openCallHistory()
                    }}
                    title="Call history"
                    aria-label="Call history"
                    className="hidden sm:inline-flex ui-icon-btn h-9 w-9"
                  >
                    <History className="w-4 h-4 stroke-[1.85]" />
                  </button>}

                  {/* Search in conversation (mobile accesses via header menu) */}
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setIsSearchingChat((prev) => !prev)
                      if (!isSearchingChat) {
                        setTimeout(() => chatSearchInputRef.current?.focus(), 120)
                      }
                    }}
                    title={isSearchingChat ? "Close search" : "Search in conversation"}
                    aria-label={isSearchingChat ? "Close search" : "Search in conversation"}
                    className={`hidden sm:inline-flex ui-icon-btn h-9 w-9 ${isSearchingChat ? 'bg-amber-500/15 text-amber-500 dark:text-[#facc15]' : ''}`}
                  >
                    <Search className="w-4 h-4 stroke-[1.85]" />
                  </button>

                  {/* Desktop Contact Info & Settings */}
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setShowContactInfoModal(true)
                    }}
                    title="Contact info & settings"
                    aria-label="Contact info & settings"
                    className="hidden sm:inline-flex ui-icon-btn h-9 w-9"
                  >
                    <MoreVertical className="w-4 h-4 stroke-[1.85]" />
                  </button>

                  {/* Mobile Chat Overflow Menu (Contact Info, Search, History, Capsule, Timer, Mute, Wallpaper, Starred) */}
                  <div className="relative sm:hidden" ref={mobileChatMenuRef}>
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light')
                        setShowMobileChatMenu((prev) => !prev)
                      }}
                      title="Conversation options"
                      aria-label="Conversation options"
                      aria-expanded={showMobileChatMenu}
                      className={`ui-icon-btn h-9 w-9 ${
                        showMobileChatMenu
                          ? isLight ? 'bg-slate-100 text-slate-900' : 'bg-white/10 text-white'
                          : ''
                      }`}
                    >
                      <MoreVertical className="w-[18px] h-[18px] stroke-[1.85]" />
                    </button>

                    {mobileChatMenuPresence.mounted && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className={`absolute right-0 top-full mt-2 w-60 rounded-2xl border shadow-2xl p-1.5 z-50 origin-top-right ${popoverMotionClass(mobileChatMenuPresence.isClosing)} ${
                          isLight
                            ? 'bg-white/98 backdrop-blur-xl border-slate-200 text-slate-900 shadow-slate-300/60'
                            : 'bg-[#15171c]/98 backdrop-blur-xl border-white/10 text-white shadow-black/90'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setShowMobileChatMenu(false)
                            setShowContactInfoModal(true)
                          }}
                          className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                            isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                          }`}
                        >
                          <Info className="w-4 h-4 text-amber-500 shrink-0 stroke-[1.85]" />
                          <span>{activeConversation?.is_group ? 'Group Info' : 'Contact Info'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setShowMobileChatMenu(false)
                            setIsSearchingChat((prev) => !prev)
                            if (!isSearchingChat) {
                              setTimeout(() => chatSearchInputRef.current?.focus(), 140)
                            }
                          }}
                          className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                            isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                          }`}
                        >
                          <Search className="w-4 h-4 text-sky-500 shrink-0 stroke-[1.85]" />
                          <span>{isSearchingChat ? 'Close Chat Search' : 'Search in Chat'}</span>
                        </button>

                        {!activeConversation?.is_group && (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light')
                              setShowMobileChatMenu(false)
                              openCallHistory()
                            }}
                            className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                              isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                            }`}
                          >
                            <History className="w-4 h-4 text-indigo-400 shrink-0 stroke-[1.85]" />
                            <span>Call History</span>
                          </button>
                        )}

                        {featureFlags?.secret_capsule !== false && (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light')
                              setShowMobileChatMenu(false)
                              setShowCapsuleModal(true)
                            }}
                            className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                              isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                            }`}
                          >
                            <Lock className="w-4 h-4 text-amber-400 shrink-0 stroke-[1.85]" />
                            <span>Secret Capsule</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setShowMobileChatMenu(false)
                            setShowDisappearingModal(true)
                          }}
                          className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                            isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                          }`}
                        >
                          <span className="flex items-center gap-3">
                            <Timer className="w-4 h-4 text-emerald-500 shrink-0 stroke-[1.85]" />
                            <span>Auto-Delete Timer</span>
                          </span>
                          {currentDisappearingMode !== 'off' && (
                            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-500 dark:text-[#facc15]">
                              {currentDisappearingMode}
                            </span>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setShowMobileChatMenu(false)
                            setShowMuteModal(true)
                          }}
                          className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                            isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                          }`}
                        >
                          <span className="flex items-center gap-3">
                            {isRoomMuted(activeRoomId) ? (
                              <VolumeX className="w-4 h-4 text-amber-500 shrink-0 stroke-[1.85]" />
                            ) : (
                              <BellOff className="w-4 h-4 text-zinc-400 shrink-0 stroke-[1.85]" />
                            )}
                            <span>{isRoomMuted(activeRoomId) ? 'Mute Settings' : 'Mute Notifications'}</span>
                          </span>
                          {isRoomMuted(activeRoomId) && (
                            <span className="text-[10px] font-mono font-bold text-amber-500 dark:text-[#facc15]">
                              {getMuteRemainingLabel(activeRoomId)}
                            </span>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setShowMobileChatMenu(false)
                            setShowWallpaperModal(true)
                          }}
                          className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                            isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                          }`}
                        >
                          <Palette className="w-4 h-4 text-purple-400 shrink-0 stroke-[1.85]" />
                          <span>Chat Wallpaper</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setShowMobileChatMenu(false)
                            setShowStarredModal(true)
                          }}
                          className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                            isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                          }`}
                        >
                          <span className="flex items-center gap-3">
                            <Star className="w-4 h-4 text-yellow-500 shrink-0 stroke-[1.85]" />
                            <span>Starred Messages</span>
                          </span>
                          {activeRoomStarredMessages.length > 0 && (
                            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-500">
                              {activeRoomStarredMessages.length}
                            </span>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* ── IN-CHAT MESSAGE SEARCH BAR (WhatsApp / Telegram Standard) ── */}
              {isSearchingChat && (
                <div className={`z-20 flex animate-in items-center gap-2 border-b px-3 py-2.5 slide-in-from-top-2 duration-150 sm:px-6 ${
                  isLight ? 'border-[#e4e7ec] bg-white text-slate-900' : 'border-white/[0.06] bg-[#111419] text-white'
                }`}>
                  <div className="relative flex-1 flex items-center">
                    <Search className="w-4 h-4 text-amber-500 absolute left-3 pointer-events-none" />
                    <input
                      ref={chatSearchInputRef}
                      type="text"
                      value={chatSearchQuery}
                      onChange={(e) => {
                        setChatSearchQuery(e.target.value)
                        setChatSearchMatchIndex(0)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setIsSearchingChat(false)
                          setChatSearchQuery('')
                        } else if (e.key === 'Enter') {
                          if (e.shiftKey) handlePrevSearchMatch()
                          else handleNextSearchMatch()
                        }
                      }}
                      placeholder={`Search messages with ${getContactDisplayName(activeConversation)}…`}
                      aria-label={`Search messages with ${getContactDisplayName(activeConversation)}`}
                      className={`h-9 w-full rounded-lg border py-0 pl-9 pr-8 text-xs font-medium transition-colors focus:outline-none sm:text-sm ${
                        isLight
                          ? 'border-[#e4e7ec] bg-[#f6f7f9] text-slate-900 focus:border-amber-500/60 focus:bg-white'
                          : 'border-white/[0.07] bg-[#16191e] text-white focus:border-amber-500/40'
                      }`}
                    />
                    {chatSearchQuery && (
                      <button
                        type="button"
                        onClick={() => {
                          setChatSearchQuery('')
                          setChatSearchMatchIndex(0)
                          chatSearchInputRef.current?.focus()
                        }}
                        className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-black/5 hover:text-zinc-600 dark:hover:bg-white/10 dark:hover:text-zinc-200 cursor-pointer"
                        title="Clear search query"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Results Count & Up/Down Match Navigation */}
                  {chatSearchQuery.trim() && (
                    <div className="flex items-center gap-1 shrink-0 font-mono text-xs">
                      <span className={`px-2 py-1 rounded-lg text-[11px] font-bold ${
                        chatSearchMatches.length > 0
                          ? isLight ? 'bg-amber-100 text-amber-900' : 'bg-yellow-500/15 text-[#facc15]'
                          : 'bg-rose-500/10 text-rose-500'
                      }`}>
                        {chatSearchMatches.length > 0 
                          ? `${chatSearchMatchIndex + 1} of ${chatSearchMatches.length}` 
                          : 'No matches'}
                      </span>

                      {chatSearchMatches.length > 1 && (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={handlePrevSearchMatch}
                            className={`p-1.5 rounded-lg border transition-all cursor-pointer ${
                              isLight ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700' : 'bg-[#1e1e24] hover:bg-[#282832] border-[#2c2c34] text-zinc-300'
                            }`}
                            title="Previous match (Shift+Enter)"
                          >
                            <ChevronUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={handleNextSearchMatch}
                            className={`p-1.5 rounded-lg border transition-all cursor-pointer ${
                              isLight ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700' : 'bg-[#1e1e24] hover:bg-[#282832] border-[#2c2c34] text-zinc-300'
                            }`}
                            title="Next match (Enter)"
                          >
                            <ChevronDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Close Search Button */}
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setIsSearchingChat(false)
                      setChatSearchQuery('')
                    }}
                    className={`ui-icon-btn h-9 w-9 border transition-colors ${
                      isLight
                        ? 'border-[#e4e7ec] bg-white text-slate-600'
                        : 'border-white/[0.07] bg-[#16191e] text-zinc-400'
                    }`}
                    title="Close search (Esc)"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Messages Scroll Area with Luxury Starlight Wallpaper */}
              <div 
                ref={messagesContainerRef}
                onScroll={handleMessagesScroll}
                style={{
                  overflowX: 'hidden',
                  touchAction: 'pan-y',
                  overscrollBehaviorX: 'none'
                }}
                className={`relative flex-1 min-h-0 min-w-0 space-y-1.5 overflow-x-hidden overflow-y-auto overscroll-contain px-3 py-4 transition-colors sm:px-6 ${
                  activeWallpaperClass
                } ${
                  !activeWallpaperClass ? (isLight ? 'bg-[#f8f9fb]' : 'bg-[#0b0d10]') : ''
                }`}
              >
                {/* Subtle End-to-End Encrypted Background Watermark */}
                {screenSecurity && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 z-0 overflow-hidden select-none opacity-[0.03] dark:opacity-[0.045] flex flex-wrap gap-x-16 gap-y-12 p-8 font-mono text-[10.5px] font-bold uppercase tracking-widest text-current rotate-[-12deg] scale-125"
                  >
                    {Array.from({ length: 32 }).map((_, i) => (
                      <span key={i} className="whitespace-nowrap">
                        🔒 End-to-End Encrypted
                      </span>
                    ))}
                  </div>
                )}
                {/* WhatsApp-Style End-to-End Encryption Notice (Appears only once messages are loaded) */}
                {!((messagesLoading || (activeRoomId && !sameId(initialRoomFetchedRef.current, activeRoomId))) && (!messages || messages.length === 0)) && (
                  <div className="w-full flex justify-center my-3 px-3 select-none animate-in fade-in duration-300">
                    <div className={`max-w-[92%] sm:max-w-sm rounded-2xl px-3.5 py-2 text-center flex items-center justify-center gap-2 border shadow-xs ${
                      isLight 
                        ? 'bg-amber-50/90 border-amber-200/80 text-amber-900' 
                        : 'bg-[#14171c]/95 border-amber-500/20 text-amber-100/90'
                    }`}>
                      <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <p className="text-[11px] leading-snug font-medium">
                        Messages and calls are end-to-end encrypted. No one outside of this chat, not even JDLX, can read them.
                      </p>
                    </div>
                  </div>
                )}

                {/* Sealed Secret Message Capsule Countdown Strip */}
                {featureFlags?.secret_capsule !== false && (() => {
                  const roomCaps = (capsulesByRoom?.[String(activeRoomId)]?.capsules || []).filter((c) => c.status === 'scheduled')
                  if (!roomCaps.length) return null
                  const nextCap = roomCaps[0]
                  const unlockLabel = nextCap.unlock_at_utc
                    ? new Date(nextCap.unlock_at_utc).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
                    : ''
                  return (
                    <div className="w-full flex justify-center mb-3 px-3 select-none">
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          setShowCapsuleModal(true)
                        }}
                        className={`max-w-sm w-full rounded-2xl px-3.5 py-2 border flex items-center justify-between gap-2.5 cursor-pointer transition-all shadow-xs active:scale-[0.99] ${
                          isLight
                            ? 'bg-amber-50 border-amber-200 text-amber-950 hover:bg-amber-100/70'
                            : 'bg-[#1a1814] border-amber-500/30 text-amber-100 hover:bg-amber-500/10'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Hourglass className="w-3.5 h-3.5 text-[#facc15] shrink-0" />
                          <span className="text-[11px] font-bold truncate">
                            {roomCaps.length} Secret Capsule{roomCaps.length > 1 ? 's' : ''} sealed
                            {unlockLabel ? ` • Unlocks ${unlockLabel}` : ''}
                          </span>
                        </div>
                        <span className="text-[10px] font-black uppercase text-[#facc15] shrink-0">View</span>
                      </button>
                    </div>
                  )
                })()}

                {/* Smart Chat Load pagination banner */}
                {messagesHasMore && (
                  <div className="text-center py-2 animate-in fade-in duration-200">
                    {loadingOlderMessages ? (
                      <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-500/10 border border-yellow-500/30 text-[#facc15] text-[11px] font-mono font-bold shadow-xs animate-pulse">
                        <RotateCw className="w-3.5 h-3.5 animate-spin text-[#facc15]" />
                        <span>Decrypting earlier messages…</span>
                        <span className="flex items-center gap-0.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#facc15] animate-bounce [animation-delay:-0.3s]" />
                          <span className="w-1.5 h-1.5 rounded-full bg-[#facc15] animate-bounce [animation-delay:-0.15s]" />
                          <span className="w-1.5 h-1.5 rounded-full bg-[#facc15] animate-bounce" />
                        </span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={handleSmartLoadOlder}
                        className={`px-3 py-1.5 rounded-xl border text-[11px] font-bold transition-all active:scale-95 cursor-pointer inline-flex items-center gap-1.5 ${
                          isLight
                            ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 shadow-xs'
                            : 'bg-[#18181b] border-white/[0.07] text-zinc-300 hover:bg-[#202026]'
                        }`}
                        title="Scroll up or click to load earlier messages"
                      >
                        <Clock className="w-3.5 h-3.5 opacity-60" />
                        <span>Scroll up or click to load earlier messages</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Messages Bubbles with Sticky Floating Date Separator & Tails */}
                {((messagesLoading || (activeRoomId && !sameId(initialRoomFetchedRef.current, activeRoomId))) && (!messages || messages.length === 0)) ? (
                  <div className="py-6 space-y-4 px-2 sm:px-4 max-w-2xl mx-auto w-full select-none" aria-label="Loading messages">
                    {/* Shimmer Skeleton Bubble 1: Received Left */}
                    <div className="flex items-end gap-2 justify-start animate-fade-in">
                      <div className={`w-7 h-7 rounded-xl shrink-0 chat-shimmer-sweep ${
                        isLight ? 'bg-slate-200' : 'bg-[#202024]'
                      }`} />
                      <div className={`p-3 rounded-2xl rounded-bl-xs w-[68%] sm:w-[52%] space-y-2 border chat-shimmer-sweep ${
                        isLight ? 'bg-white border-slate-200 shadow-xs' : 'bg-[#18181b] border-white/[0.07]'
                      }`}>
                        <div className={`h-2.5 rounded-full w-4/5 ${isLight ? 'bg-slate-200' : 'bg-zinc-700/60'}`} />
                        <div className={`h-2 rounded-full w-2/5 ${isLight ? 'bg-slate-100' : 'bg-zinc-800'}`} />
                      </div>
                    </div>

                    {/* Shimmer Skeleton Bubble 2: Sent Right */}
                    <div className="flex justify-end animate-fade-in">
                      <div className={`p-3 rounded-2xl rounded-br-xs w-[54%] sm:w-[40%] space-y-2 border chat-shimmer-sweep ${
                        isLight 
                          ? 'bg-gradient-to-r from-amber-100 to-amber-200/80 border-amber-300/60 text-amber-900' 
                          : 'bg-gradient-to-r from-yellow-500/20 to-amber-500/15 border-yellow-500/30'
                      }`}>
                        <div className={`h-2.5 rounded-full w-3/4 ${isLight ? 'bg-amber-300/70' : 'bg-yellow-400/30'}`} />
                        <div className={`h-2 rounded-full w-1/3 ml-auto ${isLight ? 'bg-amber-200' : 'bg-yellow-400/20'}`} />
                      </div>
                    </div>

                    {/* Shimmer Skeleton Bubble 3: Photo Attachment Received Left */}
                    <div className="flex items-end gap-2 justify-start animate-fade-in">
                      <div className={`w-7 h-7 rounded-xl shrink-0 chat-shimmer-sweep ${
                        isLight ? 'bg-slate-200' : 'bg-[#202024]'
                      }`} />
                      <div className={`p-2 rounded-2xl rounded-bl-xs w-[65%] sm:w-[48%] space-y-2 border chat-shimmer-sweep ${
                        isLight ? 'bg-white border-slate-200 shadow-xs' : 'bg-[#18181b] border-white/[0.07]'
                      }`}>
                        <div className={`h-32 sm:h-36 rounded-xl flex items-center justify-center ${
                          isLight ? 'bg-slate-100' : 'bg-[#222228]'
                        }`}>
                          <ImageIcon className="w-8 h-8 opacity-20 text-[#facc15]" />
                        </div>
                        <div className={`h-2 rounded-full w-1/2 ${isLight ? 'bg-slate-200' : 'bg-zinc-700/60'}`} />
                      </div>
                    </div>

                    {/* Shimmer Skeleton Bubble 4: Sent Right (Quick Reply) */}
                    <div className="flex justify-end animate-fade-in">
                      <div className={`px-4 py-2.5 rounded-2xl rounded-br-xs w-[40%] sm:w-[30%] border chat-shimmer-sweep ${
                        isLight 
                          ? 'bg-gradient-to-r from-amber-100 to-amber-200/80 border-amber-300/60' 
                          : 'bg-gradient-to-r from-yellow-500/20 to-amber-500/15 border-yellow-500/30'
                      }`}>
                        <div className={`h-2.5 rounded-full w-4/5 ${isLight ? 'bg-amber-300/70' : 'bg-yellow-400/30'}`} />
                      </div>
                    </div>

                    {/* Shimmer Skeleton Bubble 5: Received Left */}
                    <div className="flex items-end gap-2 justify-start animate-fade-in">
                      <div className={`w-7 h-7 rounded-xl shrink-0 chat-shimmer-sweep ${
                        isLight ? 'bg-slate-200' : 'bg-[#202024]'
                      }`} />
                      <div className={`p-3 rounded-2xl rounded-bl-xs w-[45%] sm:w-[35%] space-y-1.5 border chat-shimmer-sweep ${
                        isLight ? 'bg-white border-slate-200 shadow-xs' : 'bg-[#18181b] border-white/[0.07]'
                      }`}>
                        <div className={`h-2.5 rounded-full w-3/4 ${isLight ? 'bg-slate-200' : 'bg-zinc-700/60'}`} />
                      </div>
                    </div>
                  </div>
                ) : (!messages || messages.length === 0) ? (
                  <div className="py-16 text-center space-y-3">
                    <p className={`text-xs ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                      {messagesError || 'No messages here yet. Send a greeting to start chatting!'}
                    </p>
                    {messagesError && (
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          fetchRoomMessages(activeRoomId)
                        }}
                        className={`px-4 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95 ${
                          isLight
                            ? 'bg-amber-500 text-white hover:bg-amber-600'
                            : 'bg-[#facc15] text-[#09090b] hover:bg-[#eab308]'
                        }`}
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Retry</span>
                      </button>
                    )}
                  </div>
                ) : (
                  (groupedMessages || []).map((item, idx) => {
                    const isAlbum = item.type === 'album'
                    const m = item.message
                    const lastMsg = item.lastMessage || m
                    const album = item.messages || [m]
                    const isUser = sameId(m.user_id, chatUser?.id) || (m.sender_type === 'user' && m.username === chatUser?.username)
                    const curDate = parseUtcDate(m.created_at)
                    const curDateStr = curDate ? curDate.toDateString() : ''
                    const prevItem = idx > 0 ? groupedMessages[idx - 1] : null
                    const prevMsg = prevItem ? prevItem.message : null
                    const prevDate = prevMsg ? parseUtcDate(prevMsg.created_at) : null
                    const prevDateStr = prevDate ? prevDate.toDateString() : ''
                    const showDateDivider = idx === 0 || (curDateStr && curDateStr !== prevDateStr)

                    const isSameSenderAsPrev = Boolean(
                      prevMsg &&
                      (sameId(prevMsg.user_id, m.user_id) || (prevMsg.sender_type === 'user' && prevMsg.username === m.username)) &&
                      curDateStr === prevDateStr
                    )
                    const isFirstInGroup = !isSameSenderAsPrev

                    const nextItem = idx < groupedMessages.length - 1 ? groupedMessages[idx + 1] : null
                    const nextMsg = nextItem ? nextItem.message : null
                    const nextDate = nextMsg ? parseUtcDate(nextMsg.created_at) : null
                    const nextDateStr = nextDate ? nextDate.toDateString() : ''
                    const isSameSenderAsNext = Boolean(
                      nextMsg &&
                      (sameId(nextMsg.user_id, m.user_id) || (nextMsg.sender_type === 'user' && nextMsg.username === m.username)) &&
                      curDateStr === nextDateStr
                    )
                    const isLastInGroup = !isSameSenderAsNext

                    const bubbleCorners = isUser
                      ? (isFirstInGroup && isLastInGroup
                          ? 'rounded-2xl rounded-br-none'
                          : isFirstInGroup
                            ? 'rounded-2xl rounded-br-md'
                            : isLastInGroup
                              ? 'rounded-2xl rounded-tr-md rounded-br-none'
                              : 'rounded-2xl rounded-r-md')
                      : (isFirstInGroup && isLastInGroup
                          ? 'rounded-2xl rounded-bl-none'
                          : isFirstInGroup
                            ? 'rounded-2xl rounded-bl-md'
                            : isLastInGroup
                              ? 'rounded-2xl rounded-tl-md rounded-bl-none'
                              : 'rounded-2xl rounded-l-md')

                    const hasMedia = Boolean(m.media_url)
                    const isImage = isChatImageMessage(m)
                    const hasText = Boolean(getMeaningfulMessageText(m))

                    const singleImageIdx = isImage ? allChatImages.findIndex((img) => sameId(img.id, m.id)) : -1

                    const albumImages = isAlbum
                      ? album.map((pm, pIdx) => ({
                          url: resolveMediaUrl(pm.media_url),
                          id: pm.id,
                          caption: getMeaningfulMessageText(pm),
                          sender_name: pm.sender_name,
                          created_at: pm.created_at,
                          index: pIdx,
                        }))
                      : []

                    const albumCaptions = isAlbum
                      ? album
                          .map((pm) => getMeaningfulMessageText(pm).trim())
                          .filter(Boolean)
                      : []
                    const hasAlbumCaptions = albumCaptions.length > 0

                    const albumReactions = (() => {
                      if (!isAlbum) return []
                      const map = {}
                      album.forEach((pm) => {
                        (pm.reactions || []).forEach((r) => {
                          if (!map[r.emoji]) {
                            map[r.emoji] = { emoji: r.emoji, count: 0, mine: false, targetId: pm.id }
                          }
                          map[r.emoji].count += r.count || 1
                          if (r.mine) map[r.emoji].mine = true
                        })
                      })
                      return Object.values(map)
                    })()

                    const renderCellUploadOverlay = (pm) => {
                      if (pm._uploading) {
                        return (
                          <div className="absolute inset-0 bg-black/55 backdrop-blur-[2px] flex flex-col items-center justify-center gap-1 z-10 select-none">
                            <div className="relative w-10 h-10 flex items-center justify-center">
                              <svg className="w-10 h-10 -rotate-90 transform" viewBox="0 0 48 48">
                                <circle cx="24" cy="24" r="20" className="stroke-white/20 fill-none" strokeWidth="3.5" />
                                <circle
                                  cx="24"
                                  cy="24"
                                  r="20"
                                  className="stroke-[#facc15] fill-none transition-all duration-150 ease-out"
                                  strokeWidth="3.5"
                                  strokeDasharray={2 * Math.PI * 20}
                                  strokeDashoffset={2 * Math.PI * 20 * (1 - (pm._uploadProgress || 0) / 100)}
                                  strokeLinecap="round"
                                />
                              </svg>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleCancelUpload(pm.id)
                                }}
                                className="absolute inset-0 flex items-center justify-center text-white/90 hover:text-white transition cursor-pointer"
                                title="Cancel upload"
                              >
                                <X className="w-3.5 h-3.5 drop-shadow" />
                              </button>
                            </div>
                            <span className="text-[10px] font-black text-white tracking-wider drop-shadow-md">
                              {pm._uploadProgress || 0}%
                            </span>
                          </div>
                        )
                      }
                      if (pm._uploadFailed || pm._failed) {
                        return (
                          <div
                            title={pm._failReason || 'Failed to send'}
                            className="absolute inset-0 bg-black/70 backdrop-blur-[2px] flex flex-col items-center justify-center gap-1.5 p-2 text-center z-10 select-none"
                          >
                            <div className="w-8 h-8 rounded-full bg-rose-500/25 border border-rose-400/50 flex items-center justify-center text-rose-300 shadow">
                              <AlertCircle className="w-4 h-4" />
                            </div>
                            <p className="text-[10.5px] font-bold text-white drop-shadow">
                              {pm._uploadFailed ? 'Upload failed' : 'Send failed'}
                            </p>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleRetryAnyMessage(pm)
                                }}
                                className="px-2.5 py-1 rounded-full bg-[#facc15] text-[#09090b] text-[10.5px] font-black flex items-center gap-1 shadow-md hover:bg-yellow-400 active:scale-95 transition cursor-pointer"
                              >
                                <RotateCw className="w-3 h-3" />
                                <span>Retry</span>
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleCancelUpload(pm.id)
                                }}
                                title="Remove failed attachment"
                                className="px-2 py-1 rounded-full bg-white/20 text-white text-[10.5px] font-semibold hover:bg-rose-500/80 active:scale-95 transition cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        )
                      }
                      return null
                    }

                    return (
                      <div
                        key={item.id}
                        id={`chat-msg-${m.id}`}
                        style={{
                          contentVisibility: 'auto',
                          containIntrinsicSize: '64px'
                        }}
                        className={`chat-message-row w-full flex flex-col transition-all duration-300 rounded-2xl ${
                          isSearchingChat && chatSearchQuery.trim() && sameId(m.id, chatSearchMatches[chatSearchMatchIndex])
                            ? 'ring-2 ring-amber-400 bg-amber-400/15 p-1 -m-1 shadow-[0_0_24px_rgba(250,204,21,0.35)]'
                            : isSearchingChat && chatSearchQuery.trim() && chatSearchMatches.some((mid) => sameId(mid, m.id))
                              ? 'ring-1 ring-amber-400/40 bg-amber-400/5'
                              : ''
                        }`}
                      >
                        {/* Floating Glassmorphic Date Separator (WhatsApp / Telegram style) */}
                        {showDateDivider && (
                          <div className="flex justify-center my-3 select-none pointer-events-none">
                            <span className={`rounded-full border px-3 py-1 text-[10.5px] font-medium tracking-wide backdrop-blur-md ${
                              isLight 
                                ? 'border-[#e4e7ec] bg-white/90 text-slate-500 shadow-sm' 
                                : 'border-white/[0.07] bg-[#16181d]/90 text-zinc-400 shadow-sm'
                            }`}>
                              {formatMessageDateDivider(m.created_at)}
                            </span>
                          </div>
                        )}

                        {/* Message Bubble Body with Swipe-to-reply and Double-tap */}
                        {(() => {
                          const bubbleAnim = bubbleAnimById.get(item.id)
                          return (
                            <div
                              style={bubbleAnim?.delayMs ? { animationDelay: `${bubbleAnim.delayMs}ms` } : undefined}
                              className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} max-w-[85%] sm:max-w-[70%] ${
                                isUser ? 'ml-auto' : 'mr-auto'
                              } ${isFirstInGroup ? 'mt-2.5 sm:mt-3' : 'mt-1'} ${isLastInGroup ? 'mb-2' : 'mb-0.5'} ${
                                bubbleAnim?.className || ''
                              }`}
                            >
                              <SwipeableMessageBubble
                            isUser={isUser}
                            m={m}
                            onSwipeReply={handleSwipeReply}
                            onDoubleTap={handleDoubleTapReaction}
                            onLongPress={handleLongPressMessage}
                          >
                            <div
                              id={`msg-${m.id}`}
                              data-message-id={m.id}
                              data-message-bubble="true"
                              onDoubleClick={() => handleDoubleTapReaction(m)}
                              style={{ WebkitTouchCallout: 'none' }}
                              className={`group relative jdlx-stealth-msg ${
                                isAlbum
                                  ? 'p-1 sm:p-1.5 w-[280px] sm:w-[320px] max-w-full'
                                  : (isImage && !hasText)
                                    ? 'p-1 sm:p-1.5 w-[260px] sm:w-[300px] max-w-full'
                                    : 'px-3.5 py-2 sm:px-4 sm:py-2.5 text-[13px] sm:text-[14px]'
                              } break-words leading-relaxed shadow-sm select-none md:select-text ${bubbleCorners} ${
                                isUser
                                  ? 'bg-[var(--bubble-out)] font-medium text-[#201804]'
                                  : isLight
                                    ? 'border border-[#e4e7ec] bg-white text-slate-900'
                                    : 'border border-white/[0.06] bg-[#16181d] text-zinc-100'
                              }`}
                            >
                              {/* Floating Heart Burst on Double-Tap */}
                              {album.some((x) => sameId(floatingHeartId, x.id)) && (
                                <span className="absolute top-1/2 left-1/2 pointer-events-none text-3xl z-30 animate-heart-float select-none">
                                  ❤️
                                </span>
                              )}

                              {/* Authentic Corner Tail Notch */}
                              {isLastInGroup && (
                                isUser ? (
                                  <span className="absolute -right-2 bottom-0 w-2 h-3.5 pointer-events-none select-none z-10" aria-hidden="true">
                                    <svg viewBox="0 0 8 14" className="h-3.5 w-2 fill-[var(--bubble-out-edge)]">
                                      <path d="M0,0 C0,7 3,12 8,14 L0,14 Z" />
                                    </svg>
                                  </span>
                                ) : (
                                  <span className="absolute -left-2 bottom-0 w-2 h-3.5 pointer-events-none select-none z-10" aria-hidden="true">
                                    <svg viewBox="0 0 8 14" className={`h-3.5 w-2 ${isLight ? 'fill-white' : 'fill-[#16181d]'}`}>
                                      <path d="M8,0 C8,7 5,12 0,14 L8,14 Z" />
                                    </svg>
                                  </span>
                                )
                              )}

                              {/* Sender Name ONLY in Group Chats (never in 1-on-1 direct chats) */}
                              {!isUser && isFirstInGroup && activeConversation?.room_type === 'group' && (
                                <p className={`text-[11px] font-bold mb-1 tracking-tight select-none ${isAlbum || (isImage && !hasText) ? 'px-1.5 pt-0.5' : ''} ${
                                  isLight ? 'text-amber-700' : 'text-amber-400'
                                }`}>
                                  {m.sender_name || 'Member'}
                                </p>
                              )}

                              {/* Quoted reply context */}
                              {m.reply_to_id && (() => {
                                const quoted = (messages || []).find((x) => sameId(x.id, m.reply_to_id))
                                return (
                                  <div className={`mb-1.5 px-2.5 py-1.5 rounded-lg border-l-2 text-[11px] ${
                                    isUser
                                      ? 'bg-black/10 border-[#09090b]/50 text-[#09090b]'
                                      : isLight
                                        ? 'bg-slate-50 border-amber-400 text-slate-700'
                                        : 'bg-[#09090b]/80 border-[#facc15] text-zinc-300'
                                  } ${isAlbum || (isImage && !hasText) ? 'mx-1 mt-1 mb-1.5' : ''}`}>
                                    <p className="font-black truncate">
                                      {quoted ? (quoted.sender_name || 'Message') : 'Message'}
                                    </p>
                                    <p className="truncate opacity-80">
                                      {quoted
                                        ? (quoted.deleted || quoted.message_type === 'deleted'
                                          ? 'This message was deleted'
                                          : (getMeaningfulMessageText(quoted) || getMessageMediaFallbackLabel(quoted)))
                                        : 'Original message'}
                                    </p>
                                  </div>
                                )
                              })()}

                              {/* ── MULTI-PHOTO ALBUM / COLLAGE VIEW (Item 2 Standard) ── */}
                              {isAlbum ? (
                                <div className="flex flex-col">
                                  <div className="relative rounded-xl overflow-hidden shadow-xs">
                                    {/* 2 Photos: Side-by-Side 50/50 Split */}
                                    {album.length === 2 && (
                                      <div className="grid grid-cols-2 gap-1 rounded-xl overflow-hidden bg-black/20">
                                        {album.slice(0, 2).map((pm, pIdx) => (
                                          <div key={pm.id} className="relative aspect-square overflow-hidden group/cell bg-zinc-900/60">
                                            <img
                                              src={pm._previewUrl || resolveMediaUrl(pm.media_url)}
                                              alt={`Photo ${pIdx + 1}`}
                                              loading="lazy"
                                              decoding="async"
                                              onClick={() => {
                                                if (pm._uploading || pm._uploadFailed || pm._failed || (typeof pm.id === 'number' && pm.id < 0)) return
                                                openLightbox(resolveMediaUrl(pm.media_url), albumImages, pIdx)
                                              }}
                                              className={`w-full h-full object-cover transition-transform duration-200 ${
                                                pm._uploading ? 'filter brightness-75' : 'cursor-pointer hover:scale-[1.03]'
                                              }`}
                                            />
                                            {renderCellUploadOverlay(pm)}
                                          </div>
                                        ))}
                                      </div>
                                    )}

                                    {/* 3 Photos: 1 Prominent Top Banner + 2 Side-by-Side Below */}
                                    {album.length === 3 && (
                                      <div className="grid grid-cols-2 gap-1 rounded-xl overflow-hidden bg-black/20">
                                        <div className="col-span-2 relative aspect-[16/10] overflow-hidden group/cell bg-zinc-900/60">
                                          <img
                                            src={album[0]._previewUrl || resolveMediaUrl(album[0].media_url)}
                                            alt="Photo 1"
                                            loading="lazy"
                                            decoding="async"
                                            onClick={() => {
                                              if (album[0]._uploading || album[0]._uploadFailed || album[0]._failed || (typeof album[0].id === 'number' && album[0].id < 0)) return
                                              openLightbox(resolveMediaUrl(album[0].media_url), albumImages, 0)
                                            }}
                                            className={`w-full h-full object-cover transition-transform duration-200 ${
                                              album[0]._uploading ? 'filter brightness-75' : 'cursor-pointer hover:scale-[1.03]'
                                            }`}
                                          />
                                          {renderCellUploadOverlay(album[0])}
                                        </div>
                                        {album.slice(1, 3).map((pm, idx) => {
                                          const pIdx = idx + 1
                                          return (
                                            <div key={pm.id} className="col-span-1 relative aspect-square overflow-hidden group/cell bg-zinc-900/60">
                                              <img
                                                src={pm._previewUrl || resolveMediaUrl(pm.media_url)}
                                                alt={`Photo ${pIdx + 1}`}
                                              loading="lazy"
                                              decoding="async"
                                                onClick={() => {
                                                  if (pm._uploading || pm._uploadFailed || pm._failed || (typeof pm.id === 'number' && pm.id < 0)) return
                                                  openLightbox(resolveMediaUrl(pm.media_url), albumImages, pIdx)
                                                }}
                                                className={`w-full h-full object-cover transition-transform duration-200 ${
                                                  pm._uploading ? 'filter brightness-75' : 'cursor-pointer hover:scale-[1.03]'
                                                }`}
                                              />
                                              {renderCellUploadOverlay(pm)}
                                            </div>
                                          )
                                        })}
                                      </div>
                                    )}

                                    {/* 4 Photos: Clean 2x2 Grid Collage */}
                                    {album.length === 4 && (
                                      <div className="grid grid-cols-2 gap-1 rounded-xl overflow-hidden bg-black/20">
                                        {album.slice(0, 4).map((pm, pIdx) => (
                                          <div key={pm.id} className="col-span-1 relative aspect-square overflow-hidden group/cell bg-zinc-900/60">
                                            <img
                                              src={pm._previewUrl || resolveMediaUrl(pm.media_url)}
                                              alt={`Photo ${pIdx + 1}`}
                                              loading="lazy"
                                              decoding="async"
                                              onClick={() => {
                                                if (pm._uploading || pm._uploadFailed || pm._failed || (typeof pm.id === 'number' && pm.id < 0)) return
                                                openLightbox(resolveMediaUrl(pm.media_url), albumImages, pIdx)
                                              }}
                                              className={`w-full h-full object-cover transition-transform duration-200 ${
                                                pm._uploading ? 'filter brightness-75' : 'cursor-pointer hover:scale-[1.03]'
                                              }`}
                                            />
                                            {renderCellUploadOverlay(pm)}
                                          </div>
                                        ))}
                                      </div>
                                    )}

                                    {/* 5+ Photos: 2x2 Grid with Frosted +N Badge on 4th Cell */}
                                    {album.length >= 5 && (
                                      <div className="grid grid-cols-2 gap-1 rounded-xl overflow-hidden bg-black/20">
                                        {album.slice(0, 3).map((pm, pIdx) => (
                                          <div key={pm.id} className="col-span-1 relative aspect-square overflow-hidden group/cell bg-zinc-900/60">
                                            <img
                                              src={pm._previewUrl || resolveMediaUrl(pm.media_url)}
                                              alt={`Photo ${pIdx + 1}`}
                                              loading="lazy"
                                              decoding="async"
                                              onClick={() => {
                                                if (pm._uploading || pm._uploadFailed || pm._failed || (typeof pm.id === 'number' && pm.id < 0)) return
                                                openLightbox(resolveMediaUrl(pm.media_url), albumImages, pIdx)
                                              }}
                                              className={`w-full h-full object-cover transition-transform duration-200 ${
                                                pm._uploading ? 'filter brightness-75' : 'cursor-pointer hover:scale-[1.03]'
                                              }`}
                                            />
                                            {renderCellUploadOverlay(pm)}
                                          </div>
                                        ))}
                                        <div
                                          className="col-span-1 relative aspect-square overflow-hidden group/cell bg-zinc-900/60 cursor-pointer"
                                          onClick={() => {
                                            const pm = album[3]
                                            if (pm._uploading || pm._uploadFailed || pm._failed || (typeof pm.id === 'number' && pm.id < 0)) return
                                            openLightbox(resolveMediaUrl(pm.media_url), albumImages, 3)
                                          }}
                                        >
                                          <img
                                            src={album[3]._previewUrl || resolveMediaUrl(album[3].media_url)}
                                            alt="Photo 4"
                                            loading="lazy"
                                            decoding="async"
                                            className="w-full h-full object-cover filter brightness-[0.55] transition-transform duration-200 hover:scale-[1.03]"
                                          />
                                          <div className="absolute inset-0 bg-black/45 backdrop-blur-[2px] flex flex-col items-center justify-center text-white pointer-events-none">
                                            <span className="text-2xl sm:text-3xl font-black drop-shadow-lg tracking-tight">
                                              +{album.length - 3}
                                            </span>
                                            <span className="text-[10px] font-bold uppercase tracking-wider opacity-90 drop-shadow">
                                              photos
                                            </span>
                                          </div>
                                          {renderCellUploadOverlay(album[3])}
                                        </div>
                                      </div>
                                    )}

                                    {/* Floating Timestamp & Read Status for Album when NO Caption is attached */}
                                    {!hasAlbumCaptions && (
                                      <div className={`absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-md text-white text-[10px] flex items-center gap-1 shadow-md z-10 select-none ${
                                        album.some((pm) => pm._failed || pm._uploadFailed) ? 'pointer-events-auto' : 'pointer-events-none'
                                      }`}>
                                        <span className="tracking-tight">{formatMessageTime(lastMsg.created_at)}</span>
                                        {album.some((pm) => isMessageStarred(pm.id)) && (
                                          <span title="Starred message" className="inline-flex items-center text-amber-400 fill-amber-400">
                                            <Star className="w-2.5 h-2.5 fill-current" />
                                          </span>
                                        )}
                                        {isUser && renderMessageStatusTicks(lastMsg, {
                                          isFloatingDark: true,
                                          isAlbum: true,
                                          albumMessages: album,
                                          onRetry: () => handleRetryAlbum(album)
                                        })}
                                      </div>
                                    )}
                                  </div>

                                  {/* Album Caption(s) if attached */}
                                  {hasAlbumCaptions && (
                                    <div className="px-2 pt-2 pb-0.5 space-y-1">
                                      {albumCaptions.map((cap, cIdx) => (
                                        <p key={cIdx} className="text-[13px] sm:text-[14px] leading-relaxed select-none md:select-text break-words">
                                          {renderHighlightedMessageText(
                                            cap,
                                            isSearchingChat ? chatSearchQuery : '',
                                            sameId(m.id, chatSearchMatches[chatSearchMatchIndex]),
                                            {
                                              roomId: activeRoomId,
                                              senderId: !isUser ? (m.user_id || activeConversation?.other_user?.id || null) : null,
                                              senderName: !isUser ? getContactDisplayName(activeConversation) : ''
                                            }
                                          )}
                                        </p>
                                      ))}
                                    </div>
                                  )}

                                  {/* Combined Reactions for Album */}
                                  {albumReactions.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 px-1.5 pt-1.5 pb-0.5 w-full">
                                      {albumReactions.map((r) => (
                                        <button
                                          key={r.emoji}
                                          type="button"
                                          aria-pressed={Boolean(r.mine)}
                                          aria-label={`${r.mine ? 'Remove' : 'Add'} ${r.emoji} reaction`}
                                          onClick={() => toggleReaction(r.targetId || m.id, r.emoji)}
                                          className={`min-h-[26px] px-2 py-0.5 rounded-full text-[11.5px] inline-flex items-center gap-1 border active:scale-95 transition ${
                                            r.mine
                                              ? 'bg-amber-500/20 border-amber-500/50'
                                              : isUser
                                                ? 'bg-black/10 border-black/20'
                                                : isLight
                                                  ? 'bg-slate-100 border-slate-200'
                                                  : 'bg-[#27272a] border-[#3f3f46]'
                                          }`}
                                        >
                                          <span>{r.emoji}</span>
                                          <span className="font-semibold">{r.count}</span>
                                        </button>
                                      ))}
                                    </div>
                                  )}

                                  {/* Inline Metadata Cluster below Album Caption */}
                                  {hasAlbumCaptions && (
                                    <div
                                      className={`flex items-center justify-end gap-1 text-[10px] select-none ml-auto shrink-0 self-end px-2 pb-1 ${
                                        isUser 
                                          ? 'text-[#09090b]/80 font-semibold' 
                                          : isLight 
                                            ? 'text-slate-500 font-medium' 
                                            : 'text-zinc-400 font-medium'
                                      }`}
                                    >
                                      <span className="tracking-tight">{formatMessageTime(lastMsg.created_at)}</span>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          const rect = e.currentTarget.closest('[data-message-bubble]')?.getBoundingClientRect() || e.currentTarget.getBoundingClientRect()
                                          handleOpenActionMenu(lastMsg, rect)
                                        }}
                                        title="Message actions"
                                        className="hidden md:inline-flex opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity p-0.5 -mr-0.5 cursor-pointer"
                                      >
                                        <MoreVertical className="w-3 h-3" />
                                      </button>
                                      {isUser && renderMessageStatusTicks(lastMsg, {
                                        isFloatingDark: false,
                                        isAlbum: true,
                                        albumMessages: album,
                                        onRetry: () => handleRetryAlbum(album)
                                      })}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                /* ── SINGLE MESSAGE (Photo, Audio, Video, Document, or Text) ── */
                                <>
                                  {/* Voice Note Player */}
                                  {m.media_url && getChatAttachmentKind(m) === 'audio' && (
                                    <VoiceNotePlayer
                                      audioUrl={m._previewUrl || resolveMediaUrl(m.media_url)}
                                      isUser={isUser}
                                      isLight={isLight}
                                      seedId={m.id}
                                    />
                                  )}

                                  {/* Video Player */}
                                  {m.media_url && getChatAttachmentKind(m) === 'video' && (
                                    <video
                                      controls
                                      playsInline
                                      src={m._previewUrl || resolveMediaUrl(m.media_url)}
                                      className="max-h-60 rounded-xl mb-1.5"
                                    />
                                  )}

                                  {/* Document (PDF) Attachment */}
                                  {m.media_url && getChatAttachmentKind(m) === 'document' && (() => {
                                    const isUnsentMedia = Boolean(m._uploading || m._uploadFailed || m._failed || (typeof m.id === 'number' && m.id < 0))
                                    const docUrl = isUnsentMedia ? '#' : sanitizeSafeUrl(resolveMediaUrl(m.media_url))
                                    const docName = m._rawFile?.name || getMediaFileName(m.media_url, 'Document.pdf').replace(/^chat_[a-f0-9]+_/i, '')
                                    return (
                                      <a
                                        href={docUrl}
                                        download={docName}
                                        onClick={(e) => {
                                          e.preventDefault()
                                          if (isUnsentMedia) return
                                          triggerHaptic('light')
                                          handleDownloadMedia(docUrl, docName, 'JDLX_Document')
                                        }}
                                        className={`mb-2 p-2.5 rounded-xl border flex items-center gap-3 transition-all ${
                                          isUser
                                            ? 'bg-black/15 border-black/20 text-[#09090b] hover:bg-black/20'
                                            : isLight
                                              ? 'bg-slate-100 border-slate-200 text-slate-800 hover:bg-slate-200/80'
                                              : 'bg-white/10 border-white/15 text-white hover:bg-white/15'
                                        }`}
                                      >
                                        <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-blue-500/20 text-blue-500 shrink-0 shadow-xs">
                                          <FileText className="w-5 h-5" />
                                        </div>
                                        <div className="min-w-0 flex-1">
                                          <p className="text-xs font-bold truncate">
                                            {docName}
                                          </p>
                                          <span className="text-[10px] opacity-75 font-semibold">
                                            {m._uploading
                                              ? `Uploading PDF… ${m._uploadProgress || 0}%`
                                              : (m._uploadFailed || m._failed)
                                                ? 'PDF send failed'
                                                : 'PDF Document • Tap to download'}
                                          </span>
                                        </div>
                                        <Download className="w-4 h-4 shrink-0 opacity-70" />
                                      </a>
                                    )
                                  })()}

                                  {/* Upload / Failure Controls for Audio, Video, and Document Bubbles */}
                                  {!isImage && m.media_url && (m._uploading || m._uploadFailed || m._failed) && (
                                    <div className="mb-1.5 flex items-center justify-between gap-2 rounded-lg bg-black/15 px-2.5 py-1.5 text-[11px] font-bold">
                                      {m._uploading ? (
                                        <>
                                          <span className="opacity-85">Uploading… {m._uploadProgress || 0}%</span>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation()
                                              handleCancelUpload(m.id)
                                            }}
                                            className="px-2 py-0.5 rounded-full bg-black/20 hover:bg-rose-500 hover:text-white transition cursor-pointer"
                                          >
                                            Cancel
                                          </button>
                                        </>
                                      ) : (
                                        <>
                                          <span className="text-rose-700 dark:text-rose-300 truncate">
                                            {m._uploadFailed ? 'Upload failed' : 'Send failed'}
                                          </span>
                                          <div className="flex items-center gap-1.5 shrink-0">
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation()
                                                handleRetryAnyMessage(m)
                                              }}
                                              className="px-2 py-0.5 rounded-full bg-[#09090b] text-[#facc15] text-[10px] font-black inline-flex items-center gap-1 hover:opacity-90 active:scale-95 transition cursor-pointer"
                                            >
                                              <RotateCw className="w-2.5 h-2.5" />
                                              <span>Retry</span>
                                            </button>
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation()
                                                handleCancelUpload(m.id)
                                              }}
                                              title="Remove"
                                              className="p-1 rounded-full bg-black/15 hover:bg-rose-500 hover:text-white transition cursor-pointer"
                                            >
                                              <Trash2 className="w-3 h-3" />
                                            </button>
                                          </div>
                                        </>
                                      )}
                                    </div>
                                  )}

                                  {/* Single Image Attachment */}
                                  {isImage && (
                                    <div className="relative mb-1 overflow-hidden rounded-xl cursor-pointer group/single select-none">
                                      <img
                                        src={m._previewUrl || resolveMediaUrl(m.media_url)}
                                        alt="Attachment"
                                        loading="lazy"
                                        decoding="async"
                                        onClick={() => {
                                          if (m._uploading || m._uploadFailed || m._failed || (typeof m.id === 'number' && m.id < 0)) return
                                          openLightbox(resolveMediaUrl(m.media_url), allChatImages, singleImageIdx >= 0 ? singleImageIdx : 0)
                                        }}
                                        className={`max-h-72 w-full rounded-xl object-cover transition-all duration-200 ${
                                          m._uploading ? 'filter brightness-75' : 'hover:scale-[1.01]'
                                        }`}
                                      />
                                      {renderCellUploadOverlay(m)}

                                      {/* Floating Timestamp & Read ticks for Single Photo without Caption */}
                                      {!hasText && (
                                        <div className={`absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-md text-white text-[10px] flex items-center gap-1 shadow-md z-10 select-none ${
                                          (m._failed || m._uploadFailed) ? 'pointer-events-auto' : 'pointer-events-none'
                                        }`}>
                                          <span className="tracking-tight">{formatMessageTime(m.created_at)}</span>
                                          {isMessageStarred(m.id) && (
                                            <span title="Starred message" className="inline-flex items-center text-amber-400 fill-amber-400">
                                              <Star className="w-2.5 h-2.5 fill-current" />
                                            </span>
                                          )}
                                          {isUser && renderMessageStatusTicks(m, { isFloatingDark: true, onRetry: handleRetryAnyMessage })}
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  {/* Text Message Content & Inline Metadata Cluster (when text exists) */}
                                  {(!isImage || hasText) && (
                                    <div className="flex flex-wrap items-end justify-between gap-x-2.5 gap-y-0.5 min-w-[80px]">
                                      {m.message_type === 'capsule' && !m.deleted && m.message_type !== 'deleted' && (
                                        <div className={`w-full mb-1`}>
                                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black ${
                                            isUser
                                              ? 'bg-black/15 text-[#09090b]'
                                              : 'bg-[#facc15]/15 text-[#facc15] border border-[#facc15]/30'
                                          }`}>
                                            <Hourglass className="w-3 h-3 shrink-0" />
                                            <span>Secret Capsule Unlocked</span>
                                          </span>
                                        </div>
                                      )}
                                      {m.deleted || m.message_type === 'deleted' ? (
                                        <p className="italic text-[13.5px] opacity-75 inline-flex items-center gap-1.5">
                                          <Ban className="w-3.5 h-3.5 shrink-0" />
                                          <span>This message was deleted</span>
                                        </p>
                                      ) : (m._locked || m.message === '🔒 [Encrypted Message]') ? (
                                        <div className="text-[14px] leading-relaxed break-words flex flex-wrap items-center gap-1.5 py-0.5">
                                          <Lock className={`w-3.5 h-3.5 shrink-0 ${isUser ? 'text-[#09090b]/80' : 'text-amber-500'}`} />
                                          <span className="opacity-85 select-none md:select-text">Encrypted message</span>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation()
                                              if (activeRoomId) fetchRoomMessages(activeRoomId)
                                              fetchConversations()
                                            }}
                                            className={`text-[11px] font-bold underline cursor-pointer px-1 py-0.5 ${
                                              isUser ? 'text-[#09090b] hover:opacity-80' : 'text-amber-500 hover:text-amber-400'
                                            }`}
                                            title="Click to retry decrypting message"
                                          >
                                            Tap to decrypt
                                          </button>
                                        </div>
                                      ) : hasText ? (
                                        <div className="text-[14.5px] sm:text-[14px] leading-[1.45] break-words select-none md:select-text">
                                          {renderHighlightedMessageText(
                                            m.message,
                                            isSearchingChat ? chatSearchQuery : '',
                                            sameId(m.id, chatSearchMatches[chatSearchMatchIndex]),
                                            {
                                              roomId: activeRoomId,
                                              senderId: !isUser ? (m.user_id || activeConversation?.other_user?.id || null) : null,
                                              senderName: !isUser ? getContactDisplayName(activeConversation) : ''
                                            }
                                          )}
                                        </div>
                                      ) : null}

                                      {/* Emoji reactions */}
                                      {Array.isArray(m.reactions) && m.reactions.length > 0 && (
                                        <div className="flex flex-wrap gap-1.5 mt-1 mb-0.5 w-full">
                                          {m.reactions.map((r) => (
                                            <button
                                              key={r.emoji}
                                              type="button"
                                              aria-pressed={Boolean(r.mine)}
                                              aria-label={`${r.mine ? 'Remove' : 'Add'} ${r.emoji} reaction`}
                                              onClick={() => toggleReaction(m.id, r.emoji)}
                                              className={`min-h-[26px] px-2 py-0.5 rounded-full text-[11.5px] inline-flex items-center gap-1 border active:scale-95 transition animate-reaction-pop ${
                                                r.mine
                                                  ? 'bg-amber-500/20 border-amber-500/50'
                                                  : isUser
                                                    ? 'bg-black/10 border-black/20'
                                                    : isLight
                                                      ? 'bg-slate-100 border-slate-200'
                                                      : 'bg-[#27272a] border-[#3f3f46]'
                                              }`}
                                            >
                                              <span>{r.emoji}</span>
                                              <span className="font-semibold">{r.count}</span>
                                            </button>
                                          ))}
                                        </div>
                                      )}

                                      {/* Integrated Inline Time & Read Status Cluster */}
                                      <div
                                        className={`flex items-center justify-end gap-1 text-[10px] select-none ml-auto shrink-0 self-end pb-0.5 ${
                                          isUser 
                                            ? 'text-[#09090b]/80 font-semibold' 
                                            : isLight 
                                              ? 'text-slate-500 font-medium' 
                                              : 'text-zinc-400 font-medium'
                                        }`}
                                      >
                                        {isUser && m._failed && m._failReason && (
                                          <span
                                            className="text-[9px] font-bold text-rose-700/90 truncate max-w-[190px]"
                                            title={m._failReason}
                                          >
                                            {m._failReason}
                                          </span>
                                        )}
                                        <span title="Encrypted message (AES-GCM)" className="inline-flex items-center opacity-60">
                                          <Lock className="w-2.5 h-2.5" />
                                        </span>
                                        <span className="tracking-tight">{formatMessageTime(m.created_at)}</span>
                                        {isMessageStarred(m.id) && (
                                          <span title="Starred message" className="inline-flex items-center text-amber-500 fill-amber-500">
                                            <Star className="w-2.5 h-2.5 fill-current" />
                                          </span>
                                        )}
                                        {currentDisappearingMode !== 'off' && (
                                          <span title={`Expires in ${currentDisappearingMode}`} className="inline-flex items-center ml-0.5">
                                            <Timer className="w-2.5 h-2.5 text-amber-400" />
                                          </span>
                                        )}
                                        {m.edited_at && <span className="opacity-60 text-[9px]">(edited)</span>}
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            const rect = e.currentTarget.closest('[data-message-bubble]')?.getBoundingClientRect() || e.currentTarget.getBoundingClientRect()
                                            handleOpenActionMenu(m, rect)
                                          }}
                                          title="Message actions"
                                          className="hidden md:inline-flex opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity p-0.5 -mr-0.5 cursor-pointer"
                                        >
                                          <MoreVertical className="w-3 h-3" />
                                        </button>
                                        {isUser && renderMessageStatusTicks(m, { isFloatingDark: false, onRetry: handleRetryAnyMessage })}
                                      </div>
                                    </div>
                                  )}
                                </>
                              )}
                              </div>
                            </SwipeableMessageBubble>
                          </div>
                        )
                      })()}
                      </div>
                    )
                  })
                )}

                {/* Modern iMessage/Telegram 3-Dot Wave Typing Indicator */}
                {peerTyping && (
                  <div
                    role="status"
                    aria-live="polite"
                    aria-label={peerTypingUser?.name ? `${peerTypingUser.name} is typing` : 'Typing'}
                    className="flex flex-col items-start mt-1.5 mb-2 animate-typing-bubble select-none"
                  >
                    {(activeConversation?.is_group || activeConversation?.room_type === 'group') && peerTypingUser?.name && (
                      <span className={`mb-1 ml-1 text-[10.5px] font-bold tracking-tight ${
                        isLight ? 'text-amber-700' : 'text-amber-400'
                      }`}>
                        {peerTypingUser.name} is typing
                      </span>
                    )}
                    <div className={`relative flex items-center gap-1.5 rounded-2xl rounded-bl-none border px-4 py-3 shadow-sm ${
                      isLight
                        ? 'border-[#e4e7ec] bg-white text-slate-700'
                        : 'border-white/[0.06] bg-[#16181d] text-zinc-300'
                    }`}>
                      <span className="absolute -left-2 bottom-0 w-2 h-3.5 pointer-events-none select-none z-10" aria-hidden="true">
                        <svg viewBox="0 0 8 14" className={`h-3.5 w-2 ${isLight ? 'fill-white' : 'fill-[#16181d]'}`}>
                          <path d="M8,0 C8,7 5,12 0,14 L8,14 Z" />
                        </svg>
                      </span>
                      <span className={`w-2 h-2 rounded-full animate-typing-dot-1 ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                      <span className={`w-2 h-2 rounded-full animate-typing-dot-2 ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                      <span className={`w-2 h-2 rounded-full animate-typing-dot-3 ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                    </div>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>

              {/* Active Chat Message Input Bar */}
              <footer
                ref={footerRef}
                className={`relative z-20 w-full max-w-full min-w-0 shrink-0 border-t px-2 pt-2 sm:px-3 sm:pt-3 ${
                  isKeyboardOpen ? 'pb-2' : 'pb-[max(0.65rem,env(safe-area-inset-bottom,0px))]'
                } transition-colors ${
                  isLight
                    ? 'border-[#e4e7ec] bg-white'
                    : 'border-white/[0.07] bg-[#0f1114]'
                }`}
              >
                {/* Jump to latest message Floating Action Button (FAB) - dynamically anchored above footer */}
                {showScrollBottomFab && (
                  <button
                    type="button"
                    onClick={handleJumpToBottom}
                    className="absolute bottom-full right-3 z-30 mb-3 flex animate-fab-spring cursor-pointer items-center gap-1.5 rounded-full bg-amber-400 p-2.5 font-semibold text-[#171204] shadow-lg shadow-amber-500/15 transition-all hover:bg-amber-300 active:scale-95"
                    title="Jump to latest message"
                    aria-label="Jump to latest message"
                  >
                    <ChevronDown className="w-5 h-5 stroke-[2.5]" />
                    {unreadBelowCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-[#09090b] text-[#facc15] shadow-xs">
                        {unreadBelowCount}
                      </span>
                    )}
                  </button>
                )}
                {/* ── ATTACHMENT TRAY POPOVER (WhatsApp / Telegram 4-Tile Luxury Drawer) ── */}
                {attachmentTrayPresence.mounted && (
                  <>
                    <div
                      className={`fixed inset-0 z-30 ${attachmentTrayPresence.isClosing ? 'pointer-events-none' : ''}`}
                      onClick={() => setShowAttachmentTray(false)}
                    />
                    <div className={`absolute bottom-full inset-x-2 sm:inset-x-auto sm:left-4 sm:w-[340px] mb-3 p-3.5 sm:p-4 rounded-3xl border shadow-2xl z-40 grid ${featureFlags?.secret_capsule !== false ? 'grid-cols-4' : 'grid-cols-3'} gap-2.5 sm:gap-4 origin-bottom sm:origin-bottom-left backdrop-blur-2xl ${popoverMotionClass(attachmentTrayPresence.isClosing)} ${
                      isLight
                        ? 'bg-white/95 border-slate-200 shadow-slate-300/70'
                        : 'bg-[#18181b]/95 border-white/10 shadow-black/80'
                    }`}>
                      {/* Option 1: Gallery (Photos & Videos) */}
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          pauseBlurShield(8000)
                          if (fileInputRef.current) {
                            fileInputRef.current.accept = 'image/*,video/*'
                            fileInputRef.current.click()
                          }
                          setShowAttachmentTray(false)
                        }}
                        className="flex flex-col items-center gap-1.5 group cursor-pointer active:scale-95 transition-transform"
                      >
                        <span className="w-12 h-12 rounded-2xl flex items-center justify-center bg-gradient-to-tr from-purple-600 to-indigo-500 text-white shadow-lg shadow-purple-500/25 group-hover:scale-105 group-hover:shadow-purple-500/40 transition-all">
                          <ImageIcon className="w-5 h-5" />
                        </span>
                        <span className={`text-[11px] font-bold tracking-tight ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                          Gallery
                        </span>
                      </button>

                      {/* Option 2: Documents (PDF) */}
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          pauseBlurShield(8000)
                          if (fileInputRef.current) {
                            fileInputRef.current.accept = '.pdf,application/pdf'
                            fileInputRef.current.click()
                          }
                          setShowAttachmentTray(false)
                        }}
                        className="flex flex-col items-center gap-1.5 group cursor-pointer active:scale-95 transition-transform"
                      >
                        <span className="w-12 h-12 rounded-2xl flex items-center justify-center bg-gradient-to-tr from-blue-600 to-cyan-500 text-white shadow-lg shadow-blue-500/25 group-hover:scale-105 group-hover:shadow-blue-500/40 transition-all">
                          <FileText className="w-5 h-5" />
                        </span>
                        <span className={`text-[11px] font-bold tracking-tight ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                          Document
                        </span>
                      </button>

                      {/* Option 3: Audio (Music / Clips) */}
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          pauseBlurShield(8000)
                          if (fileInputRef.current) {
                            fileInputRef.current.accept = 'audio/*'
                            fileInputRef.current.click()
                          }
                          setShowAttachmentTray(false)
                        }}
                        className="flex flex-col items-center gap-1.5 group cursor-pointer active:scale-95 transition-transform"
                      >
                        <span className="w-12 h-12 rounded-2xl flex items-center justify-center bg-gradient-to-tr from-emerald-600 to-teal-500 text-white shadow-lg shadow-emerald-500/25 group-hover:scale-105 group-hover:shadow-emerald-500/40 transition-all">
                          <Music className="w-5 h-5" />
                        </span>
                        <span className={`text-[11px] font-bold tracking-tight ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                          Audio
                        </span>
                      </button>

                      {/* Option 4: Secret Message Capsule (Order 2 MVP) */}
                      {featureFlags?.secret_capsule !== false && (
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setShowAttachmentTray(false)
                            setShowCapsuleModal(true)
                          }}
                          className="flex flex-col items-center gap-1.5 group cursor-pointer active:scale-95 transition-transform"
                        >
                          <span className="w-12 h-12 rounded-2xl flex items-center justify-center bg-gradient-to-tr from-amber-500 to-yellow-400 text-[#09090b] shadow-lg shadow-amber-500/25 group-hover:scale-105 group-hover:shadow-amber-500/40 transition-all">
                            <Hourglass className="w-5 h-5" />
                          </span>
                          <span className={`text-[11px] font-bold tracking-tight ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                            Capsule
                          </span>
                        </button>
                      )}
                    </div>
                  </>
                )}

                {/* ── EMOJI PICKER DRAWER / POPOVER ── */}
                {emojiPickerPresence.mounted && (
                  <>
                    <div
                      className={`fixed inset-0 z-30 ${emojiPickerPresence.isClosing ? 'pointer-events-none' : ''}`}
                      onClick={() => setShowEmojiPicker(false)}
                    />
                    <div className={`absolute bottom-full inset-x-2 sm:inset-x-auto sm:left-4 sm:w-[360px] mb-3 p-3 rounded-3xl border shadow-2xl z-40 origin-bottom sm:origin-bottom-left backdrop-blur-2xl ${popoverMotionClass(emojiPickerPresence.isClosing)} ${
                      isLight
                        ? 'bg-white/95 border-slate-200 shadow-slate-300/70'
                        : 'bg-[#18181b]/95 border-white/10 shadow-black/80'
                    }`}>
                      {/* Emoji Header with Category Tabs */}
                      <div className={`flex items-center justify-between pb-2 mb-2 border-b gap-1.5 overflow-x-auto custom-scrollbar touch-scroll ${
                        isLight ? 'border-slate-200/80' : 'border-white/10'
                      }`}>
                        <div className="flex items-center gap-1">
                          {QUICK_EMOJI_CATEGORIES.map((cat, idx) => (
                            <button
                              key={cat.name}
                              type="button"
                              aria-pressed={activeEmojiCategory === idx}
                              onClick={() => setActiveEmojiCategory(idx)}
                              className={`min-h-[30px] px-2.5 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1 select-none shrink-0 ${
                                activeEmojiCategory === idx
                                  ? 'bg-[#facc15] text-[#09090b] shadow-xs'
                                  : isLight
                                    ? 'text-slate-600 hover:bg-slate-100'
                                    : 'text-zinc-400 hover:bg-white/5'
                              }`}
                            >
                              <span>{cat.icon}</span>
                              <span className="hidden sm:inline">{cat.name}</span>
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowEmojiPicker(false)}
                          className={`ui-icon-btn h-7 w-7 shrink-0 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}
                          title="Close"
                          aria-label="Close emoji picker"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Active Category Emoji Grid */}
                      <div className="grid grid-cols-8 gap-1 max-h-48 overflow-y-auto pr-0.5 select-none custom-scrollbar">
                        {QUICK_EMOJI_CATEGORIES[activeEmojiCategory]?.emojis.map((em, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => handleInsertEmoji(em)}
                            className="h-9 w-full flex items-center justify-center text-lg rounded-xl hover:bg-amber-500/15 hover:scale-115 active:scale-90 transition-all cursor-pointer"
                          >
                            {em}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                {replyTo && (
                  <div className={`max-w-4xl mx-auto mb-2 px-3 py-2 rounded-xl flex items-center justify-between gap-2.5 transition-all shadow-md animate-in fade-in slide-in-from-bottom-2 duration-150 overflow-hidden relative border ${
                    isLight
                      ? 'bg-amber-50/95 border-amber-200/80 text-slate-800 shadow-slate-200/50'
                      : 'bg-[#18181b] border-white/5 text-zinc-100 shadow-black/40'
                  }`}>
                    {/* Solid accent bar on left - 100% immune to WebKit asymmetric border distortion */}
                    <div className={`absolute left-0 top-0 bottom-0 w-1 ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                    <div className="flex items-center gap-2.5 min-w-0 flex-1 pl-1">
                      <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        isLight ? 'bg-amber-100 text-amber-800' : 'bg-yellow-500/15 text-[#facc15]'
                      }`}>
                        <Reply className="w-3.5 h-3.5 stroke-[2.2]" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className={`text-[10px] font-black truncate uppercase tracking-wider ${isLight ? 'text-amber-700' : 'text-[#facc15]'}`}>
                          Replying to {replyTo.sender_name || 'Message'}
                        </p>
                        <p className="text-[11px] truncate opacity-90 font-medium">
                          {replyTo.deleted || replyTo.message_type === 'deleted'
                            ? 'This message was deleted'
                            : (getMeaningfulMessageText(replyTo) || getMessageMediaFallbackLabel(replyTo) || 'Message')}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReplyTo(null)}
                      className={`p-1.5 rounded-lg shrink-0 transition-colors cursor-pointer ${
                        isLight ? 'hover:bg-slate-200/70 text-slate-500 hover:text-slate-800' : 'hover:bg-white/10 text-zinc-400 hover:text-white'
                      }`}
                      title="Cancel reply"
                      aria-label="Cancel reply"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {editingId && (
                  <div className={`max-w-4xl mx-auto mb-2 px-3 py-2 rounded-xl flex items-center justify-between gap-2.5 transition-all shadow-md animate-in fade-in slide-in-from-bottom-2 duration-150 overflow-hidden relative border ${
                    isLight
                      ? 'bg-amber-50/95 border-amber-200/80 text-slate-800 shadow-slate-200/50'
                      : 'bg-[#18181b] border-white/5 text-zinc-100 shadow-black/40'
                  }`}>
                    {/* Solid accent bar on left */}
                    <div className={`absolute left-0 top-0 bottom-0 w-1 ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                    <div className="flex items-center gap-2.5 min-w-0 flex-1 pl-1">
                      <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        isLight ? 'bg-amber-100 text-amber-800' : 'bg-yellow-500/15 text-[#facc15]'
                      }`}>
                        <Edit3 className="w-3.5 h-3.5 stroke-[2.2]" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className={`text-[10px] font-black uppercase tracking-wider ${isLight ? 'text-amber-700' : 'text-[#facc15]'}`}>
                          Editing message
                        </p>
                        <p className="text-[11px] truncate opacity-90 font-medium">
                          Press Enter or Send to save changes
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(null)
                        setInputText('')
                        if (textareaRef.current) textareaRef.current.style.height = 'auto'
                      }}
                      className={`p-1.5 rounded-lg shrink-0 transition-colors cursor-pointer ${
                        isLight ? 'hover:bg-slate-200/70 text-slate-500 hover:text-slate-800' : 'hover:bg-white/10 text-zinc-400 hover:text-white'
                      }`}
                      title="Cancel edit"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                {isBlockedConversation && (
                  <div className={`max-w-4xl mx-auto mb-2 px-3 py-2 rounded-xl text-[11px] font-bold text-center border flex items-center justify-center gap-2 ${
                    isLight
                      ? 'bg-rose-50 border-rose-200 text-rose-700'
                      : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                  }`}>
                    <span>
                      {activeConversation?.blocked_by_me
                        ? 'You blocked this user.'
                        : 'You can\'t message this user.'}
                    </span>
                    {activeConversation?.blocked_by_me && (
                      <button
                        type="button"
                        onClick={async () => {
                          const targetId = activeConversation?.other_user?.id
                          if (!targetId) return
                          triggerHaptic('medium')
                          const ok = await unblockUser(targetId)
                          if (ok) toast.success('User unblocked')
                          else toast.error('Could not unblock user')
                        }}
                        className="underline text-amber-500 hover:text-amber-400 font-black cursor-pointer ml-1"
                      >
                        Unblock
                      </button>
                    )}
                  </div>
                )}
                <form onSubmit={handleSendMessage} className="w-full max-w-4xl min-w-0 mx-auto flex items-end gap-1.5 sm:gap-2 relative">
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleMediaSelect}
                    disabled={isBlockedConversation}
                    accept="image/*,audio/*,video/*,.pdf"
                    multiple
                    className="hidden"
                  />
                  <input
                    type="file"
                    ref={addMoreImagesInputRef}
                    onChange={handleAddMoreImages}
                    disabled={isBlockedConversation}
                    accept="image/*"
                    multiple
                    className="hidden"
                  />

                  {/* Center Composer: Voice Review Mode OR Live Recording Bar OR Unified Pill Input Capsule */}
                  {voiceReview ? (
                    <div className={`flex flex-1 min-w-0 animate-in items-center justify-between rounded-[24px] border px-2.5 py-2 transition-all fade-in duration-200 sm:px-3.5 sm:py-2.5 ${
                      isLight ? 'border-amber-300/70 bg-amber-50' : 'border-amber-500/20 bg-[#16191e]'
                    }`}>
                      {/* Hidden audio element for preview */}
                      <audio
                        ref={reviewAudioRef}
                        src={voiceReview.url}
                        preload="auto"
                        onTimeUpdate={() => {
                          if (reviewAudioRef.current) {
                            setVoiceReview((prev) => prev ? { ...prev, currentTime: reviewAudioRef.current.currentTime } : null)
                          }
                        }}
                        onEnded={() => {
                          setVoiceReview((prev) => prev ? { ...prev, isPlaying: false, currentTime: 0 } : null)
                          if (reviewAudioRef.current) reviewAudioRef.current.currentTime = 0
                        }}
                      />

                      {/* Discard Trash Button */}
                      <button
                        type="button"
                        onClick={discardVoiceReview}
                        title="Discard voice note"
                        className="p-1.5 sm:p-2 rounded-xl text-zinc-400 hover:text-rose-500 hover:bg-rose-500/10 active:scale-95 transition cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4 sm:w-4.5 sm:h-4.5 text-rose-500" />
                      </button>

                      {/* Play / Pause Circular Button */}
                      <button
                        type="button"
                        onClick={toggleReviewPlay}
                        title={voiceReview.isPlaying ? 'Pause preview' : 'Play preview'}
                        className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-gradient-to-tr from-[#facc15] to-[#eab308] text-[#09090b] flex items-center justify-center shrink-0 shadow-md active:scale-90 hover:scale-105 transition cursor-pointer ml-1"
                      >
                        {voiceReview.isPlaying ? (
                          <Pause className="w-4 h-4 fill-current" />
                        ) : (
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        )}
                      </button>

                      {/* Scrubbing Track */}
                      <div
                        onClick={handleReviewScrub}
                        className="flex-1 h-6 flex items-center cursor-pointer group py-1 mx-2 min-w-0"
                        title="Click to seek"
                      >
                        <div className={`relative h-1.5 w-full overflow-hidden rounded-full sm:h-2 ${isLight ? 'bg-amber-200/80' : 'bg-white/10'}`}>
                          <div
                            style={{
                              width: `${
                                voiceReview.duration > 0
                                  ? Math.min(100, Math.max(0, (voiceReview.currentTime / voiceReview.duration) * 100))
                                  : 0
                              }%`
                            }}
                            className={`h-full rounded-full transition-all duration-75 ${isLight ? 'bg-amber-600' : 'bg-amber-400'}`}
                          />
                        </div>
                      </div>

                      {/* Current Time / Duration */}
                      <span className={`mr-1.5 shrink-0 select-none text-[11px] font-medium tabular-nums ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                        {formatRecordingDuration(Math.round(voiceReview.isPlaying ? voiceReview.currentTime : (voiceReview.duration || 0)))}
                      </span>

                      {/* Speed Cycle Button */}
                      <button
                        type="button"
                        onClick={cycleReviewSpeed}
                        className={`shrink-0 cursor-pointer rounded-md px-2 py-1 text-[10px] font-semibold tabular-nums transition active:scale-95 ${
                          isLight
                            ? 'bg-amber-500/15 text-amber-800 hover:bg-amber-500/25'
                            : 'bg-white/10 text-amber-300 hover:bg-white/15'
                        }`}
                        title="Playback speed (1x / 1.5x / 2x)"
                      >
                        {reviewPlaybackRate}x
                      </button>
                    </div>
                  ) : isRecording ? (
                    <div className={`flex flex-1 min-w-0 animate-in items-center justify-between gap-1.5 rounded-[24px] border px-3 py-2.5 transition-all fade-in duration-200 sm:px-4 ${
                      isLight ? 'border-rose-200 bg-rose-50' : 'border-rose-500/25 bg-rose-500/[0.08]'
                    }`}>
                      {/* Left: Pulsing Red Recording Indicator & Duration */}
                      <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
                        <span className="relative flex h-3 w-3 sm:h-3.5 sm:w-3.5 shrink-0">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-3 w-3 sm:h-3.5 sm:w-3.5 bg-rose-500 shadow-xs shadow-rose-500/50 animate-mic-recording"></span>
                        </span>
                        <span className="text-xs font-mono font-black text-rose-500 tracking-wider shrink-0">
                          {formatRecordingDuration(recordingDuration)}
                        </span>
                        {/* Dynamic Audio Waves Visualizer */}
                        <div className="hidden sm:flex items-center gap-1 ml-1 h-5">
                          {[40, 85, 55, 100, 70, 45, 90, 60, 35].map((h, i) => (
                            <span
                              key={i}
                              style={{ height: `${h}%`, animationDuration: `${600 + (i % 3) * 200}ms` }}
                              className="w-1 bg-rose-500 rounded-full animate-pulse"
                            />
                          ))}
                        </div>
                      </div>

                      {/* Center: Slide-to-Cancel Guide (When holding touch & not locked) */}
                      {!isVoiceLocked && (
                        <div 
                          style={{
                            transform: `translateX(${voiceSlideX * 0.4}px)`,
                            opacity: Math.max(0.2, 1 - Math.abs(voiceSlideX) / 80)
                          }}
                          className="flex min-w-0 items-center gap-0.5 text-zinc-400 text-xs font-semibold animate-pulse transition-transform"
                        >
                          <ChevronLeft className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                          <span className="truncate text-[11px] sm:text-xs">Slide to cancel</span>
                        </div>
                      )}

                      {/* Right: Stop & Review button + Discard button */}
                      <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
                        <button
                          type="button"
                          onClick={cancelVoiceRecording}
                          title="Discard recording"
                          className="px-2 sm:px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 active:scale-95 text-rose-500 transition-all cursor-pointer flex items-center gap-1 text-xs font-black border border-rose-500/20"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Cancel</span>
                        </button>
                        <button
                          type="button"
                          onClick={stopVoiceRecordingToReview}
                          title="Pause & Review recording"
                          className="px-2 sm:px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 active:scale-95 text-[#facc15] transition-all cursor-pointer flex items-center gap-1 text-[11px] sm:text-xs font-black border border-yellow-500/30"
                        >
                          <Square className="w-3 h-3 sm:w-3.5 sm:h-3.5 fill-current" />
                          <span>Review</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className={`flex flex-1 min-w-0 items-end rounded-[24px] border py-1 pl-1.5 pr-1.5 transition-colors ${
                      isLight
                        ? 'border-slate-200/80 bg-[#f2f4f7] hover:bg-[#eef0f4] focus-within:border-amber-500/45 focus-within:bg-white'
                        : 'border-white/[0.07] bg-[#16191e] hover:border-white/15 focus-within:border-amber-500/35 focus-within:bg-[#171b21]'
                    }`}>
                      {/* Emoji Smile Button */}
                      <button
                        type="button"
                        onClick={() => {
                          setShowEmojiPicker((prev) => !prev)
                          setShowAttachmentTray(false)
                        }}
                        aria-expanded={showEmojiPicker}
                        aria-label="Choose emoji"
                        title="Choose emoji"
                        className={`mb-0.5 flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center self-end rounded-full transition-colors active:scale-95 ${
                          showEmojiPicker
                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                            : isLight
                              ? 'text-slate-500 hover:bg-slate-200/70 hover:text-amber-600'
                              : 'text-zinc-400 hover:bg-white/5 hover:text-amber-300'
                        }`}
                      >
                        <Smile className="w-[19px] h-[19px] stroke-[1.9]" />
                      </button>

                      {/* Auto-expanding Textarea */}
                      <textarea
                        ref={textareaRef}
                        rows={1}
                        cols={1}
                        placeholder={mobileView === 'chat' ? "Message…" : (enterToSend ? "Type a message (Shift+Enter for new line)…" : "Type a message (Enter for new line)…")}
                        value={inputText}
                        enterKeyHint={enterToSend ? "send" : "enter"}
                        onFocus={() => {
                          if (typeof window !== 'undefined') {
                            window.scrollTo(0, 0)
                          }
                          syncVisualViewportRef.current?.()
                          focusViewportTimersRef.current.forEach((id) => clearTimeout(id))
                          focusViewportTimersRef.current = [80, 220, 380].map((delay) =>
                            setTimeout(() => {
                              if (typeof window !== 'undefined') {
                                window.scrollTo(0, 0)
                              }
                              syncVisualViewportRef.current?.()
                              if (mobileView === 'chat') {
                                scrollToBottom(false)
                              }
                            }, delay)
                          )
                        }}
                        onBlur={() => stopTyping(activeRoomId)}
                        onPaste={handlePaste}
                        onChange={(e) => {
                          const val = e.target.value
                          setInputText(val)
                          updateDraft(activeRoomId, val)
                          adjustTextareaHeight()
                          if (val.trim()) sendTyping(activeRoomId)
                          else stopTyping(activeRoomId)
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            if (enterToSend) {
                              e.preventDefault()
                              handleSendMessage(e)
                            }
                          }
                        }}
                        disabled={isBlockedConversation}
                        className={`flex-1 w-full min-w-0 px-2 py-1.5 sm:py-2 bg-transparent border-0 focus:outline-none focus-visible:outline-none focus:ring-0 focus-visible:ring-0 no-focus-outline text-base sm:text-sm font-medium resize-none overflow-x-hidden overflow-y-auto max-h-[120px] leading-relaxed ${
                          isLight ? 'text-slate-900 placeholder:text-slate-400' : 'text-white placeholder:text-zinc-400'
                        }`}
                      />

                      {/* Clear text button */}
                      {inputText && (
                        <button
                          type="button"
                          onClick={() => {
                            stopTyping(activeRoomId)
                            setInputText('')
                            updateDraft(activeRoomId, '')
                            adjustTextareaHeight()
                          }}
                          className={`p-1.5 rounded-full opacity-55 hover:opacity-100 transition-opacity shrink-0 self-end mb-1 cursor-pointer ${
                            isLight ? 'text-slate-500 hover:bg-slate-200/60' : 'text-zinc-400 hover:bg-white/10'
                          }`}
                          title="Clear text"
                          aria-label="Clear message text"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {/* Attachment Button Inside Input Pill */}
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          setShowAttachmentTray((prev) => !prev)
                          setShowEmojiPicker(false)
                        }}
                        disabled={uploadingImage || isRecording || Boolean(voiceReview) || isBlockedConversation}
                        aria-expanded={showAttachmentTray}
                        aria-label={isBlockedConversation ? 'Unblock this user to attach files' : 'Attach photo, video, document or audio'}
                        title={isBlockedConversation ? 'Unblock this user to attach files' : 'Attach photo, video, document or audio'}
                        className={`mb-0.5 flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center self-end rounded-full transition-colors active:scale-95 ${
                          showAttachmentTray
                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                            : isLight
                              ? 'text-slate-500 hover:bg-slate-200/70 hover:text-amber-600'
                              : 'text-zinc-400 hover:bg-white/5 hover:text-amber-300'
                        }`}
                      >
                        {uploadingImage ? (
                          <div className={`w-4 h-4 border-2 border-t-transparent rounded-full animate-spin ${
                            isLight ? 'border-amber-600' : 'border-[#facc15]'
                          }`}></div>
                        ) : (
                          <Paperclip className="w-[18px] h-[18px] stroke-[1.9] -rotate-45" />
                        )}
                      </button>
                    </div>
                  )}

                  {/* Floating Slide-up Lock indicator */}
                  {isRecording && !isVoiceLocked && (
                    <div 
                      style={{
                        transform: `translateY(${Math.min(voiceSlideY * 0.8, 0)}px)`,
                      }}
                      className="absolute bottom-full mb-3 right-1 sm:right-2 z-30 flex flex-col items-center gap-1 animate-bounce pointer-events-none select-none"
                    >
                      <div className="w-9 h-9 rounded-full bg-[#18181b] border border-yellow-500/50 text-[#facc15] flex items-center justify-center shadow-xl shadow-yellow-500/25">
                        <Lock className="w-4 h-4 stroke-[2.2]" />
                      </div>
                      <ChevronUp className="w-4 h-4 text-[#facc15]" />
                    </div>
                  )}

                  {/* Send / Mic / Stop Recording Action Button */}
                  {voiceReview ? (
                    <button
                      type="button"
                      onClick={sendReviewedVoiceNote}
                      title="Send voice note"
                      aria-label="Send voice note"
                      className="flex h-11 w-11 shrink-0 animate-in cursor-pointer items-center justify-center rounded-full bg-amber-400 text-[#171204] shadow-md shadow-amber-500/20 transition-all zoom-in-90 fade-in duration-150 hover:bg-amber-300 active:scale-95"
                    >
                      <Send className="h-[19px] w-[19px] ml-0.5" />
                    </button>
                  ) : isRecording ? (
                    <button
                      type="button"
                      onClick={stopVoiceRecording}
                      title="Send immediately"
                      aria-label="Send voice note immediately"
                      className="flex h-11 w-11 shrink-0 animate-in cursor-pointer items-center justify-center rounded-full bg-emerald-600 text-white shadow-md shadow-emerald-600/25 transition-all zoom-in-90 fade-in duration-150 hover:bg-emerald-500 active:scale-95"
                    >
                      <Send className="w-[19px] h-[19px] ml-0.5" />
                    </button>
                  ) : inputText.trim() ? (
                    <button
                      type="submit"
                      disabled={isBlockedConversation}
                      title="Send message (Enter)"
                      aria-label="Send message"
                      className="flex h-11 w-11 shrink-0 animate-in cursor-pointer items-center justify-center rounded-full bg-amber-400 text-[#171204] shadow-md shadow-amber-500/20 transition-all zoom-in-90 fade-in duration-150 hover:bg-amber-300 active:scale-95"
                    >
                      <Send className="h-[19px] w-[19px] ml-0.5" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={startVoiceRecording}
                      onTouchStart={handleMicTouchStart}
                      onTouchMove={handleMicTouchMove}
                      onTouchEnd={handleMicTouchEnd}
                      onTouchCancel={handleMicTouchEnd}
                      disabled={uploadingImage || isBlockedConversation}
                      title="Record voice note (Hold to speak, slide left to cancel, slide up to lock)"
                      aria-label="Record voice note"
                      className={`flex h-11 w-11 shrink-0 animate-in cursor-pointer items-center justify-center rounded-full border transition-colors zoom-in-90 fade-in duration-150 active:scale-95 ${
                        isLight
                          ? 'border-slate-200/90 bg-white text-slate-600 shadow-xs hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700'
                          : 'border-white/[0.08] bg-[#16191e] text-zinc-300 hover:border-amber-500/30 hover:text-amber-300'
                      }`}
                    >
                      <Mic className="w-5 h-5 stroke-[1.9]" />
                    </button>
                  )}
                </form>
              </footer>
            </>
          ) : (!conversationsLoaded ? (
            <div className={`flex flex-1 flex-col items-center justify-center p-6 text-center ${
              isLight ? 'bg-[#f8f9fb]' : 'bg-[#0b0d10]'
            }`}>
              <div className={`h-8 w-8 animate-spin rounded-full border-2 border-t-transparent ${
                isLight ? 'border-slate-300 border-t-amber-600' : 'border-white/15 border-t-amber-400'
              }`} />
              <p className={`mt-3 text-xs font-medium ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                Loading your chats…
              </p>
            </div>
          ) : (
            /* Empty State Hero on Desktop / Wide screens (WhatsApp Web style) */
            <div className={`flex flex-1 select-none flex-col items-center justify-center p-6 text-center ${
              isLight ? 'bg-[#f8f9fb]' : 'bg-[#0b0d10]'
            }`}>
              <div className={`mb-5 flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl border p-1.5 ${
                isLight 
                  ? 'border-[#e4e7ec] bg-white shadow-sm' 
                  : 'border-white/[0.07] bg-[#14171b]'
              }`}>
                <img
                  src="/logo192.png"
                  alt={chatBrandName || "JDLX Chat"}
                  className="h-full w-full rounded-xl object-contain"
                />
              </div>
              <h2 className={`mb-2 text-xl font-semibold tracking-tight sm:text-2xl ${
                isLight ? 'text-slate-900' : 'text-white'
              }`}>
                {chatBrandName}
              </h2>
              <p className={`mb-6 max-w-sm text-[13px] leading-relaxed ${
                isLight ? 'text-slate-600' : 'text-zinc-400'
              }`}>
                Select a conversation to continue, or start a new private chat with a friend.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddFriendModal(true)
                    setFriendModalTab('search')
                  }}
                  className="ui-btn ui-btn-primary text-xs"
                >
                  <UserPlus className="h-4 w-4" />
                  <span>Add friend by @username</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddFriendModal(true)
                    setFriendModalTab('invite')
                  }}
                  className="ui-btn ui-btn-secondary text-xs"
                >
                  <Share2 className="h-4 w-4" />
                  <span>Invite friends</span>
                </button>
              </div>
              <div className={`mt-8 flex items-center gap-1.5 text-[11px] font-medium ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>
                <Lock className="h-3.5 w-3.5" />
                <span>Encrypted private messaging</span>
              </div>
            </div>
          ))}
        </main>
      </div>

      {/* ── ADD FRIEND & GLOBAL SEARCH MODAL (WhatsApp User Discovery) ── */}
      {addFriendModalPresence.mounted && (
        <div 
          onClick={() => {
            setShowAddFriendModal(false)
            setGlobalSearchQuery('')
            setGlobalSearchResults([])
          }}
          className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4 ${backdropMotionClass(addFriendModalPresence.isClosing)}`}
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            ref={addFriendDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Add friend"
            tabIndex={-1}
            className={`w-full max-w-md rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b p-5 sm:p-6 shadow-2xl flex flex-col space-y-4 max-h-[88dvh] overflow-hidden pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 ${sheetModalMotionClass(addFriendModalPresence.isClosing, 'sm')} ${
              isLight ? 'border-slate-200 bg-white text-slate-900' : 'border-white/[0.07] bg-[#0f1114] text-[#f4f4f5]'
            }`}
          >
            <SheetGrabHandle onDismiss={() => {
              setShowAddFriendModal(false)
              setGlobalSearchQuery('')
              setGlobalSearchResults([])
            }} />

            {/* Modal Header */}
            <div className={`flex items-center justify-between pb-3 border-b ${
              isLight ? 'border-slate-200' : 'border-white/[0.07]'
            }`}>
              <div className="flex items-center gap-2">
                <UserPlus className={`w-5 h-5 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                <h3 className={`font-semibold text-sm ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  Add Friends &amp; Connect
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setShowAddFriendModal(false)
                  setGlobalSearchQuery('')
                  setGlobalSearchResults([])
                }}
                aria-label="Close add friend dialog"
                className="ui-icon-btn h-9 w-9"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Segmented Tab Bar */}
            <div
              role="tablist"
              aria-label="Add friend options"
              className={`grid grid-cols-4 gap-1 rounded-lg p-1 text-xs font-medium ${
                isLight ? 'bg-slate-100 text-slate-600' : 'bg-white/[0.05] text-zinc-400'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setFriendModalTab('search')
                }}
                role="tab"
                aria-selected={friendModalTab === 'search'}
                className={`cursor-pointer rounded-md py-1.5 transition-all ${
                  friendModalTab === 'search'
                    ? isLight ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'bg-white/[0.1] font-semibold text-white'
                    : 'hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Find
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setFriendModalTab('contacts')
                }}
                role="tab"
                aria-selected={friendModalTab === 'contacts'}
                className={`relative cursor-pointer rounded-md py-1.5 transition-all ${
                  friendModalTab === 'contacts'
                    ? isLight ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'bg-white/[0.1] font-semibold text-white'
                    : 'hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <span>Contacts</span>
                {unconnectedContactSuggestions.length > 0 && (
                  <span className="ml-1 px-1.5 py-0.2 rounded-full text-[9px] bg-emerald-500 text-white font-black">
                    {unconnectedContactSuggestions.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setFriendModalTab('requests')
                }}
                role="tab"
                aria-selected={friendModalTab === 'requests'}
                className={`relative cursor-pointer rounded-md py-1.5 transition-all ${
                  friendModalTab === 'requests'
                    ? isLight ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'bg-white/[0.1] font-semibold text-white'
                    : 'hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <span>Requests</span>
                {pendingRequestsCount > 0 && (
                  <span className="ml-1 px-1.5 py-0.2 rounded-full text-[9px] bg-rose-500 text-white font-black">
                    {pendingRequestsCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setFriendModalTab('invite')
                }}
                role="tab"
                aria-selected={friendModalTab === 'invite'}
                className={`cursor-pointer rounded-md py-1.5 transition-all ${
                  friendModalTab === 'invite'
                    ? isLight ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'bg-white/[0.1] font-semibold text-white'
                    : 'hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Invite
              </button>
            </div>

            {/* TAB 1: GLOBAL USER SEARCH */}
            {friendModalTab === 'search' && (
              <div className="flex-1 flex flex-col min-h-0 space-y-3">
                <form onSubmit={handleGlobalSearch} className="flex items-center gap-2">
                  <div className="relative flex-1 flex items-center">
                    <span className={`pointer-events-none absolute inset-y-0 left-3.5 flex select-none items-center text-xs font-semibold ${
                      isLight ? 'text-amber-700' : 'text-amber-400'
                    }`}>@</span>
                    <input
                      type="text"
                      placeholder="Search @username, name, email or 10-digit number..."
                      value={globalSearchQuery}
                      onChange={(e) => setGlobalSearchQuery(e.target.value)}
                      aria-label="Search people by username, name, email or phone"
                      className="ui-input pl-8 pr-9 text-xs"
                    />
                    {searchingGlobal ? (
                      <Loader2 className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-amber-500" />
                    ) : globalSearchQuery ? (
                      <button
                        type="button"
                        onClick={() => {
                          setGlobalSearchQuery('')
                          setGlobalSearchResults([])
                        }}
                        title="Clear search"
                        className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-black/10 hover:text-zinc-600 dark:hover:bg-white/10 dark:hover:text-zinc-200 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    ) : null}
                  </div>
                  <button
                    type="submit"
                    disabled={searchingGlobal || !globalSearchQuery.trim()}
                    className="ui-btn ui-btn-primary h-11 shrink-0 px-4 text-xs"
                  >
                    {searchingGlobal ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Searching</span>
                      </>
                    ) : (
                      'Search'
                    )}
                  </button>
                </form>

                {/* Results list */}
                <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-1 max-h-[50dvh] sm:max-h-72">
                  {searchingGlobal && globalSearchResults.length === 0 ? (
                    <div className="py-8 text-center space-y-2">
                      <Loader2 className="w-6 h-6 animate-spin mx-auto text-amber-500" />
                      <p className={`text-xs ${isLight ? 'text-slate-400' : 'text-[#71717a]'}`}>
                        Searching for users matching &ldquo;{globalSearchQuery}&rdquo;...
                      </p>
                    </div>
                  ) : globalSearchResults.length === 0 ? (
                    isSearchingOwnPhone ? (
                      <div className={`p-4 rounded-2xl border text-center space-y-1.5 ${
                        isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                      }`}>
                        <div className={`text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          {formatIndianPhoneDisplay(searchedPhoneCandidate)}
                        </div>
                        <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          This is your own registered mobile number (@{chatUser?.username}).
                        </p>
                      </div>
                    ) : searchedPhoneCandidate ? (
                      <div className={`p-3.5 rounded-2xl border space-y-3 ${
                        isLight ? 'bg-amber-50/70 border-amber-200' : 'bg-yellow-500/[0.06] border-yellow-500/20'
                      }`}>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                              isLight ? 'bg-amber-100 text-amber-700' : 'bg-yellow-500/20 text-[#facc15]'
                            }`}>
                              <Phone className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className={`text-xs font-black truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                {formatIndianPhoneDisplay(searchedPhoneCandidate)}
                              </div>
                              <div className={`text-[10px] font-medium ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                                Not registered on {chatBrandName} yet
                              </div>
                            </div>
                          </div>
                          <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider shrink-0 ${
                            isLight ? 'bg-amber-200/70 text-amber-900' : 'bg-yellow-500/20 text-[#facc15]'
                          }`}>
                            Invite
                          </span>
                        </div>
                        <p className={`text-[11px] leading-snug ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                          Invite this friend via SMS or WhatsApp so they can join with their mobile number and connect with you directly.
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => handleInvitePhoneViaSms(searchedPhoneCandidate)}
                            className={`py-2 px-3 rounded-xl border font-black text-[11px] flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all ${
                              isLight
                                ? 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50'
                                : 'bg-[#18181b] border-white/15 text-white hover:bg-[#27272a]'
                            }`}
                          >
                            <MessageSquare className="w-3.5 h-3.5 text-amber-500" />
                            <span>Invite by SMS</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleInvitePhoneViaWhatsapp(searchedPhoneCandidate)}
                            className="py-2 px-3 rounded-xl bg-emerald-600 text-white font-black text-[11px] hover:bg-emerald-700 flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all shadow-sm"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                            <span>WhatsApp</span>
                          </button>
                        </div>
                      </div>
                    ) : !globalSearchQuery.trim() && contactSuggestions && contactSuggestions.length > 0 ? (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between px-0.5">
                          <span className={`text-[10px] font-black uppercase tracking-wider ${
                            isLight ? 'text-slate-500' : 'text-zinc-400'
                          }`}>
                            Contacts Using {chatBrandName}
                          </span>
                          <button
                            type="button"
                            onClick={() => setFriendModalTab('contacts')}
                            className={`text-[10px] font-bold hover:underline cursor-pointer ${
                              isLight ? 'text-amber-700' : 'text-[#facc15]'
                            }`}
                          >
                            See all contacts →
                          </button>
                        </div>
                        {contactSuggestions.slice(0, 5).map((u) => {
                          const isFriend = u.friend_status === 'friends'
                          const isPendingSent = u.friend_status === 'pending_sent'
                          const isPendingRecv = u.friend_status === 'pending_received'
                          const isActionBusy = requestActionLoading === u.id
                          return (
                            <div
                              key={`sugg-preview-${u.id}`}
                              className={`p-2.5 rounded-2xl border flex items-center justify-between gap-2.5 ${
                                isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                <div className={`w-8 h-8 rounded-xl overflow-hidden font-black text-xs flex items-center justify-center shrink-0 border ${
                                  isLight ? 'bg-emerald-100 text-emerald-700 border-emerald-300' : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                                }`}>
                                  <AvatarImage
                                    src={u.profile_image}
                                    className="w-full h-full object-cover rounded-xl"
                                    fallback={(u.contact_name || u.name || 'U')[0].toUpperCase()}
                                  />
                                </div>
                                <div className="min-w-0">
                                  <div className={`text-xs font-bold truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                    {u.contact_name || u.name}
                                  </div>
                                  <div className={`text-[10px] font-mono truncate ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>
                                    @{u.username} · Uses {chatBrandName}
                                  </div>
                                </div>
                              </div>
                              <div className="shrink-0">
                                {isFriend ? (
                                  <button type="button" onClick={() => handleDirectChatStart(u)} className="px-2.5 py-1 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#09090b] text-[10px] font-black cursor-pointer">
                                    Message
                                  </button>
                                ) : isPendingSent ? (
                                  <span className={`px-2 py-1 rounded-xl text-[10px] font-bold border ${isLight ? 'bg-slate-200 text-slate-600 border-slate-300' : 'bg-[#27272a] text-zinc-300 border-[#3f3f46]'}`}>
                                    Sent
                                  </span>
                                ) : isPendingRecv ? (
                                  <button type="button" disabled={requestActionLoading === u.friend_request_id} onClick={() => handleRespondRequest(u.friend_request_id, 'accept')} className="px-2.5 py-1 rounded-xl bg-emerald-500 text-white text-[10px] font-black cursor-pointer">
                                    Accept
                                  </button>
                                ) : (
                                  <button type="button" disabled={isActionBusy} onClick={() => handleSendFriendRequest(u)} className={`px-2.5 py-1 rounded-xl border text-[10px] font-black flex items-center gap-1 cursor-pointer ${isLight ? 'bg-amber-100 text-amber-800 border-amber-300' : 'bg-yellow-500/10 text-[#facc15] border-yellow-500/30'}`}>
                                    <UserPlus className="w-3 h-3" />
                                    <span>{isActionBusy ? '...' : 'Add'}</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="py-8 text-center space-y-2">
                        <p className={`text-xs ${isLight ? 'text-slate-400' : 'text-[#71717a]'}`}>
                          {globalSearchQuery ? 'No users found matching that query.' : 'Type @username, name, or a 10-digit mobile number to find or invite anyone.'}
                        </p>
                        {globalSearchQuery && (
                          <button
                            type="button"
                            onClick={() => setFriendModalTab('invite')}
                            className={`text-xs font-bold underline cursor-pointer ${
                              isLight ? 'text-amber-700' : 'text-[#facc15]'
                            }`}
                          >
                            Invite this friend to {chatBrandName} →
                          </button>
                        )}
                      </div>
                    )
                  ) : (
                    globalSearchResults.map((u) => {
                      const isFriend = u.friend_status === 'friends'
                      const isPendingSent = u.friend_status === 'pending_sent'
                      const isPendingRecv = u.friend_status === 'pending_received'
                      const isActionBusy = requestActionLoading === u.id

                      return (
                        <div
                          key={u.id}
                          className={`p-3 rounded-2xl border flex items-center justify-between gap-3 ${
                            isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div className={`w-9 h-9 rounded-xl overflow-hidden font-black text-xs flex items-center justify-center shrink-0 border ${
                              isLight 
                                ? 'bg-amber-100 text-amber-700 border-amber-300' 
                                : 'bg-yellow-500/20 text-[#facc15] border-yellow-500/30'
                            }`}>
                              <AvatarImage
                                src={u.profile_image}
                                className="w-full h-full object-cover rounded-xl"
                                fallback={u.name?.[0]?.toUpperCase() || 'U'}
                              />
                            </div>
                            <div className="min-w-0">
                              <div className={`text-xs font-bold truncate ${
                                isLight ? 'text-slate-900' : 'text-white'
                              }`}>
                                {u.name}
                              </div>
                              <div className={`text-[10px] font-mono truncate ${
                                isLight ? 'text-amber-700' : 'text-[#facc15]'
                              }`}>
                                @{u.username || `user_${u.id}`}
                              </div>
                            </div>
                          </div>

                          {/* Action Button */}
                          <div className="shrink-0">
                            {isFriend ? (
                              <button type="button"
                                onClick={() => handleDirectChatStart(u)}
                                className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#09090b] text-[11px] font-black cursor-pointer shadow-sm active:scale-95 transition-all"
                              >
                                Message
                              </button>
                            ) : isPendingSent ? (
                              <span className={`px-2.5 py-1 rounded-xl text-[10px] font-bold border ${
                                isLight ? 'bg-slate-200 text-slate-600 border-slate-300' : 'bg-[#27272a] text-zinc-300 border-[#3f3f46]'
                              }`}>
                                Request Sent
                              </span>
                            ) : isPendingRecv ? (
                              <button type="button"
                                disabled={requestActionLoading === u.friend_request_id}
                                onClick={() => handleRespondRequest(u.friend_request_id, 'accept')}
                                className="px-3 py-1.5 rounded-xl bg-emerald-500 text-white text-[11px] font-black cursor-pointer shadow-sm active:scale-95 transition-all disabled:opacity-60 disabled:cursor-wait flex items-center justify-center gap-1 min-w-[64px]"
                              >
                                {requestActionLoading === u.friend_request_id ? (
                                  <>
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                    <span>…</span>
                                  </>
                                ) : 'Accept'}
                              </button>
                            ) : (
                              <button type="button"
                                disabled={isActionBusy}
                                onClick={() => handleSendFriendRequest(u)}
                                className={`px-3 py-1.5 rounded-xl border text-[11px] font-black flex items-center gap-1 cursor-pointer active:scale-95 transition-all ${
                                  isLight 
                                    ? 'bg-amber-100 hover:bg-amber-200 text-amber-800 border-amber-300' 
                                    : 'bg-yellow-500/10 hover:bg-yellow-500/20 text-[#facc15] border-yellow-500/30'
                                }`}
                              >
                                <UserPlus className="w-3 h-3" />
                                <span>{isActionBusy ? '...' : 'Add Friend'}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              </div>
            )}

            {/* TAB 2: CONTACT SUGGESTIONS & PHONEBOOK INVITES */}
            {friendModalTab === 'contacts' && (
              <div className="flex-1 flex flex-col min-h-0 space-y-3">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className={`pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 ${
                      isLight ? 'text-slate-400' : 'text-zinc-500'
                    }`} />
                    <input
                      type="text"
                      placeholder="Filter contacts by name or number..."
                      value={contactsTabFilter}
                      onChange={(e) => setContactsTabFilter(e.target.value)}
                      className="ui-input pl-8 pr-3 text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={contactsSyncing}
                    onClick={() => handleSyncContactsAction({ requestPermission: true })}
                    className="ui-btn ui-btn-primary h-10 shrink-0 px-3 text-xs flex items-center gap-1.5"
                    title="Sync device contacts"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${contactsSyncing ? 'animate-spin' : ''}`} />
                    <span>{isCapacitorNative() ? 'Sync' : isWebContactPickerSupported() ? 'Pick' : 'Refresh'}</span>
                  </button>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-1 max-h-[50dvh] sm:max-h-72">
                  {isCapacitorNative() && contactsPermission !== 'granted' ? (
                    <div className={`p-4 rounded-2xl border text-center space-y-2.5 ${
                      isLight ? 'bg-amber-50/70 border-amber-200' : 'bg-yellow-500/[0.06] border-yellow-500/20'
                    }`}>
                      <Users className={`w-7 h-7 mx-auto ${isLight ? 'text-amber-700' : 'text-[#facc15]'}`} />
                      <div className={`text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        Find friends from your phonebook
                      </div>
                      <p className={`text-[11px] leading-snug ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                        Allow Contacts permission to see which friends are already on {chatBrandName} and invite others via SMS or WhatsApp.
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={contactsSyncing}
                          onClick={() => handleSyncContactsAction({ requestPermission: true })}
                          className="ui-btn ui-btn-primary px-4 py-2 text-xs"
                        >
                          {contactsSyncing ? 'Checking…' : 'Allow Contacts'}
                        </button>
                        {contactsPermission === 'denied' && (
                          <button
                            type="button"
                            onClick={() => openNativeAppSettings()}
                            className="ui-btn ui-btn-secondary px-3 py-2 text-xs"
                          >
                            Open App Settings
                          </button>
                        )}
                      </div>
                    </div>
                  ) : null}

                  {(!filteredContactSuggestions.length && !filteredUnregisteredContacts.length) && (contactsPermission === 'granted' || !isCapacitorNative()) ? (
                    <div className={`p-4 rounded-2xl border text-center space-y-2 ${
                      isLight ? 'bg-slate-50 border-slate-200 text-slate-600' : 'bg-[#18181b] border-white/[0.07] text-zinc-400'
                    }`}>
                      <p className="text-xs font-medium">
                        {contactsTabFilter.trim()
                          ? 'No contacts match that filter.'
                          : isCapacitorNative()
                            ? 'Tap Sync above to scan your phonebook for friends using JDLX Chat.'
                            : isWebContactPickerSupported()
                              ? 'Tap Pick above to check which of your contacts use JDLX Chat.'
                              : 'Sync phonebook contacts automatically in the JDLX Chat Android app, or search any 10-digit number in the Find tab to connect or invite.'}
                      </p>
                    </div>
                  ) : null}

                  {filteredContactSuggestions.length > 0 && (
                    <div className="space-y-1.5">
                      <h4 className={`text-[10px] font-black uppercase tracking-wider px-0.5 ${
                        isLight ? 'text-emerald-700' : 'text-emerald-400'
                      }`}>
                        Using {chatBrandName} ({filteredContactSuggestions.length})
                      </h4>
                      {filteredContactSuggestions.map((u) => {
                        const isFriend = u.friend_status === 'friends'
                        const isPendingSent = u.friend_status === 'pending_sent'
                        const isPendingRecv = u.friend_status === 'pending_received'
                        const isActionBusy = requestActionLoading === u.id
                        return (
                          <div
                            key={`contact-reg-${u.id}`}
                            className={`p-2.5 rounded-2xl border flex items-center justify-between gap-2.5 ${
                              isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <div className="relative shrink-0">
                                <div className={`w-9 h-9 rounded-xl overflow-hidden font-black text-xs flex items-center justify-center border ${
                                  isLight ? 'bg-emerald-100 text-emerald-700 border-emerald-300' : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                                }`}>
                                  <AvatarImage
                                    src={u.profile_image}
                                    className="w-full h-full object-cover rounded-xl"
                                    fallback={(u.contact_name || u.name || 'U')[0].toUpperCase()}
                                  />
                                </div>
                                {u.is_online && (
                                  <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white dark:border-[#18181b]" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className={`text-xs font-bold truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                  {u.contact_name || u.name}
                                </div>
                                <div className={`text-[10px] font-mono truncate ${isLight ? 'text-amber-700' : 'text-[#facc15]'}`}>
                                  @{u.username}
                                  {u.name && u.contact_name && u.name.toLowerCase() !== u.contact_name.toLowerCase() ? ` · ${u.name}` : ''}
                                </div>
                              </div>
                            </div>
                            <div className="shrink-0">
                              {isFriend ? (
                                <button
                                  type="button"
                                  onClick={() => handleDirectChatStart(u)}
                                  className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#09090b] text-[11px] font-black cursor-pointer shadow-sm active:scale-95 transition-all"
                                >
                                  Message
                                </button>
                              ) : isPendingSent ? (
                                <span className={`px-2.5 py-1 rounded-xl text-[10px] font-bold border ${
                                  isLight ? 'bg-slate-200 text-slate-600 border-slate-300' : 'bg-[#27272a] text-zinc-300 border-[#3f3f46]'
                                }`}>
                                  Request Sent
                                </span>
                              ) : isPendingRecv ? (
                                <button
                                  type="button"
                                  disabled={requestActionLoading === u.friend_request_id}
                                  onClick={() => handleRespondRequest(u.friend_request_id, 'accept')}
                                  className="px-3 py-1.5 rounded-xl bg-emerald-500 text-white text-[11px] font-black cursor-pointer shadow-sm active:scale-95 transition-all"
                                >
                                  Accept
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isActionBusy}
                                  onClick={() => handleSendFriendRequest(u)}
                                  className={`px-3 py-1.5 rounded-xl border text-[11px] font-black flex items-center gap-1 cursor-pointer active:scale-95 transition-all ${
                                    isLight
                                      ? 'bg-amber-100 hover:bg-amber-200 text-amber-800 border-amber-300'
                                      : 'bg-yellow-500/10 hover:bg-yellow-500/20 text-[#facc15] border-yellow-500/30'
                                  }`}
                                >
                                  <UserPlus className="w-3 h-3" />
                                  <span>{isActionBusy ? '...' : 'Add Friend'}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}

                  {filteredUnregisteredContacts.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      <h4 className={`text-[10px] font-black uppercase tracking-wider px-0.5 ${
                        isLight ? 'text-slate-500' : 'text-zinc-400'
                      }`}>
                        Invite to {chatBrandName} ({filteredUnregisteredContacts.length})
                      </h4>
                      {filteredUnregisteredContacts.slice(0, 80).map((c) => (
                        <div
                          key={`contact-unreg-${c.phone}`}
                          className={`p-2.5 rounded-2xl border flex items-center justify-between gap-2 ${
                            isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div className={`w-8 h-8 rounded-xl font-bold text-xs flex items-center justify-center shrink-0 ${
                              isLight ? 'bg-slate-200 text-slate-600' : 'bg-white/[0.06] text-zinc-300'
                            }`}>
                              {(c.contact_name || '#')[0].toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <div className={`text-xs font-bold truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                {c.contact_name || formatIndianPhoneDisplay(c.phone)}
                              </div>
                              <div className={`text-[10px] font-mono truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                                {formatIndianPhoneDisplay(c.phone)}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleInvitePhoneViaSms(c.phone, c.contact_name)}
                              title="Invite via SMS"
                              className={`px-2 py-1 rounded-xl border text-[10px] font-black cursor-pointer active:scale-95 transition-all ${
                                isLight
                                  ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                                  : 'bg-[#27272a] border-[#3f3f46] text-zinc-200 hover:bg-[#3f3f46]'
                              }`}
                            >
                              SMS
                            </button>
                            <button
                              type="button"
                              onClick={() => handleInvitePhoneViaWhatsapp(c.phone, c.contact_name)}
                              title="Invite via WhatsApp"
                              className="px-2 py-1 rounded-xl bg-emerald-600 text-white text-[10px] font-black hover:bg-emerald-700 cursor-pointer active:scale-95 transition-all"
                            >
                              WhatsApp
                            </button>
                          </div>
                        </div>
                      ))}
                      {filteredUnregisteredContacts.length > 80 && (
                        <p className={`text-[10px] text-center py-1 ${isLight ? 'text-slate-500' : 'text-zinc-500'}`}>
                          Showing 80 of {filteredUnregisteredContacts.length} — use search above to find anyone
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: FRIEND REQUESTS */}
            {friendModalTab === 'requests' && (
              <div className="flex-1 min-h-0 overflow-y-auto space-y-3 max-h-[52dvh] sm:max-h-72 pr-1">
                <div>
                  <h4 className={`text-xs font-black uppercase tracking-wider mb-2 ${
                    isLight ? 'text-slate-900' : 'text-white'
                  }`}>
                    Incoming Requests ({incomingRequests.length})
                  </h4>
                  {(!incomingRequests || incomingRequests.length === 0) ? (
                    <div className={`p-4 rounded-2xl border text-center text-xs ${
                      isLight ? 'bg-slate-50 border-slate-200 text-slate-500' : 'bg-[#18181b] border-white/[0.07] text-zinc-400'
                    }`}>
                      No incoming friend requests.
                    </div>
                  ) : (
                    (incomingRequests || []).map((req) => (
                      <div
                        key={req.request_id}
                        className={`p-3 rounded-2xl border flex items-center justify-between gap-3 mb-2 ${
                          isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div className={`w-9 h-9 rounded-xl font-black text-xs flex items-center justify-center shrink-0 border ${
                            isLight ? 'bg-amber-100 text-amber-700 border-amber-300' : 'bg-yellow-500/20 text-[#facc15] border-yellow-500/30'
                          }`}>
                            {req.name?.[0]?.toUpperCase() || 'U'}
                          </div>
                          <div className="min-w-0">
                            <div className={`text-xs font-bold truncate ${
                              isLight ? 'text-slate-900' : 'text-white'
                            }`}>
                              {req.name}
                            </div>
                            <div className={`text-[10px] font-mono truncate ${isLight ? 'text-amber-700' : 'text-[#facc15]'}`}>
                              @{req.username}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button type="button"
                            disabled={requestActionLoading === req.request_id}
                            onClick={() => handleRespondRequest(req.request_id, 'accept')}
                            className="px-2.5 py-1.5 rounded-xl bg-emerald-500 text-white text-[11px] font-black active:scale-95 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-wait flex items-center justify-center gap-1 min-w-[64px]"
                          >
                            {requestActionLoading === req.request_id ? (
                              <>
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>Accepting…</span>
                              </>
                            ) : 'Accept'}
                          </button>
                          <button type="button"
                            disabled={requestActionLoading === req.request_id}
                            onClick={() => handleRespondRequest(req.request_id, 'decline')}
                            className={`px-2 py-1.5 rounded-xl border text-[11px] font-medium active:scale-95 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-wait ${
                              isLight ? 'bg-white border-slate-200 text-slate-600' : 'bg-[#27272a] border-[#3f3f46] text-zinc-300 hover:text-white'
                            }`}
                          >
                            {requestActionLoading === req.request_id ? '…' : 'Decline'}
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {outgoingRequests && outgoingRequests.length > 0 && (
                  <div>
                    <h4 className={`text-xs font-black uppercase tracking-wider mb-2 ${
                      isLight ? 'text-slate-900' : 'text-white'
                    }`}>
                      Sent Requests ({outgoingRequests.length})
                    </h4>
                    {(outgoingRequests || []).map((req) => (
                      <div
                        key={req.request_id}
                        className={`p-2.5 rounded-2xl border flex items-center justify-between gap-2 mb-1.5 ${
                          isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                        }`}
                      >
                        <div className={`text-xs font-bold truncate ${
                          isLight ? 'text-slate-900' : 'text-white'
                        }`}>
                          @{req.username}
                        </div>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          isLight ? 'bg-slate-200 text-slate-600' : 'bg-[#27272a] text-zinc-300'
                        }`}>
                          Pending
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {friends && friends.length > 0 && (
                  <div className={`pt-2 border-t ${isLight ? 'border-slate-200' : 'border-white/[0.07]'}`}>
                    <h4 className={`text-xs font-black uppercase tracking-wider mb-2 ${
                      isLight ? 'text-slate-900' : 'text-white'
                    }`}>
                      Connected Friends ({friends.length})
                    </h4>
                    {(friends || []).map((fr) => (
                      <div
                        key={fr.friend_id}
                        className={`p-2.5 rounded-2xl border flex items-center justify-between gap-2 mb-1.5 ${
                          isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                        }`}
                      >
                        <div className={`text-xs font-bold truncate ${
                          isLight ? 'text-slate-900' : 'text-white'
                        }`}>
                          @{fr.username || fr.name}
                        </div>
                        <button type="button"
                          onClick={() => handleDirectChatStart({ id: fr.friend_id, username: fr.username, name: fr.name })}
                          className="px-2.5 py-1 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#09090b] text-[10px] font-black cursor-pointer shadow-sm active:scale-95 transition-all"
                        >
                          Message
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: INVITE FRIENDS TO OFFICIAL CHAT */}
            {friendModalTab === 'invite' && (
              <div className="space-y-3.5">
                <div className={`p-4 rounded-2xl border text-center space-y-2 ${
                  isLight ? 'bg-amber-50/70 border-amber-300' : 'bg-yellow-500/10 border-yellow-500/20'
                }`}>
                  <Share2 className={`w-8 h-8 mx-auto ${isLight ? 'text-amber-700' : 'text-[#facc15]'}`} />
                  <h4 className={`text-sm font-black ${
                    isLight ? 'text-slate-900' : 'text-white'
                  }`}>
                    Invite Friends to {chatBrandName}
                  </h4>
                  <p className={`text-xs ${isLight ? 'text-slate-600' : 'text-zinc-200'}`}>
                    Share your personal chat link. When friends open it, they can immediately find your handle and start chatting over encrypted messages.
                  </p>
                </div>

                {/* Invite Link Display Box */}
                <div className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 font-mono text-xs ${
                  isLight ? 'bg-slate-50 border-slate-200 text-slate-800' : 'bg-[#18181b] border-white/[0.07] text-white'
                }`}>
                  <span className="truncate">
                    {inviteInfo?.invite_url || `${window.location.origin}/chat/login?ref=@${chatUser?.username || 'member'}`}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyInviteLink}
                    title="Copy invite link"
                    aria-label="Copy invite link"
                    className={`shrink-0 cursor-pointer rounded-lg border p-1.5 transition-all active:scale-95 ${
                      isLight ? 'border-slate-200 bg-white text-amber-700 hover:bg-slate-100' : 'border-[#3f3f46] bg-[#27272a] text-[#facc15] hover:bg-[#3f3f46]'
                    }`}
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <button type="button"
                    onClick={handleShareInviteSms}
                    className={`w-full py-2.5 px-2.5 rounded-xl border font-black text-xs active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm ${
                      isLight
                        ? 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50'
                        : 'bg-[#18181b] border-white/15 text-white hover:bg-[#27272a]'
                    }`}
                  >
                    <MessageSquare className="w-3.5 h-3.5 text-amber-500" />
                    <span>SMS</span>
                  </button>
                  <button type="button"
                    onClick={handleShareInviteWhatsapp}
                    className="w-full py-2.5 px-2.5 rounded-xl bg-emerald-600 text-white font-black text-xs hover:bg-emerald-700 active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>WhatsApp</span>
                  </button>
                  <button type="button"
                    onClick={handleCopyInviteLink}
                    className="w-full py-2.5 px-2.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#09090b] font-black text-xs hover:brightness-105 active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Link</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── LUXURY EDITABLE PROFILE & COMPREHENSIVE SETTINGS HUB ── */}
      {profileDrawerPresence.mounted && (
        <div 
          onClick={() => setShowProfileDrawer(false)}
          className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-md p-0 sm:p-4 ${backdropMotionClass(profileDrawerPresence.isClosing)}`}
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            ref={profileDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="My profile"
            tabIndex={-1}
            className={`w-full max-w-lg rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b shadow-2xl relative overflow-hidden transition-colors flex flex-col max-h-[90dvh] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${sheetModalMotionClass(profileDrawerPresence.isClosing, 'sm')} jdlx-privacy-sensitive ${
              isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-[#0f1114] border-white/[0.07] text-white'
            }`}
          >
            <SheetGrabHandle onDismiss={() => setShowProfileDrawer(false)} />

            {/* Header */}
            <div className={`flex items-center justify-between p-4 sm:p-5 border-b shrink-0 ${
              isLight ? 'border-slate-200 bg-slate-50/70' : 'border-white/[0.07] bg-[#16161a]'
            }`}>
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-2xl flex items-center justify-center font-black ${
                  isLight ? 'bg-amber-100 text-amber-800' : 'bg-yellow-500/15 text-[#facc15]'
                }`}>
                  <User className="w-5 h-5" />
                </div>
                <div>
                  <h3 className={`font-semibold text-sm sm:text-base flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    <span>Profile &amp; Settings</span>
                    <span className="px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-gradient-to-r from-amber-500 to-yellow-500 text-black">
                      JDLX
                    </span>
                    {screenSecurity && (
                      <span className="px-1.5 py-0.5 rounded-full text-[8.5px] font-bold uppercase tracking-wider bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 flex items-center gap-1">
                        <Lock className="w-2.5 h-2.5" />
                        <span>Secured</span>
                      </span>
                    )}
                  </h3>
                  <p className={`text-[11px] font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    Customize your profile, preferences &amp; security
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setProfileTab(profileTab === 'profile' ? 'settings' : 'profile')
                  }}
                  className={`p-2 rounded-xl transition-colors cursor-pointer ${
                    profileTab === 'profile'
                      ? isLight ? 'bg-slate-200 text-slate-500' : 'hover:bg-[#27272a] text-zinc-400 hover:text-white'
                      : isLight ? 'bg-amber-100 text-amber-800' : 'bg-yellow-500/20 text-[#facc15]'
                  }`}
                  title={profileTab === 'profile' ? 'Open Settings' : 'Back to Profile'}
                >
                  <Settings className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowProfileDrawer(false)
                  }}
                  className={`p-2 rounded-xl transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-200 text-slate-500' : 'hover:bg-[#27272a] text-zinc-400 hover:text-white'
                  }`}
                  title="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Segmented Tab Bar */}
            <div className={`flex items-center px-4 pt-3 pb-2 gap-2 border-b shrink-0 ${
              isLight ? 'border-slate-200 bg-slate-100/60' : 'border-white/[0.07] bg-[#141418]'
            }`}>
              {[
                { id: 'profile', label: 'Profile', shortLabel: 'Profile', Icon: User },
                { id: 'settings', label: 'Settings', shortLabel: 'Settings', Icon: Settings },
                { id: 'security', label: 'Security & Data', shortLabel: 'Security', Icon: ShieldCheck }
              ].map(({ id, label, shortLabel, Icon }) => {
                const active = profileTab === id
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setProfileTab(id)
                    }}
                    className={`flex-1 py-2 px-1.5 sm:px-2.5 rounded-xl text-xs font-black flex items-center justify-center gap-1 sm:gap-1.5 transition-all cursor-pointer min-w-0 ${
                      active
                        ? isLight
                          ? 'bg-white text-slate-900 shadow-sm border border-slate-200/80'
                          : 'bg-gradient-to-r from-[#facc15] to-[#eab308] text-black shadow-md shadow-yellow-500/20'
                        : isLight
                          ? 'text-slate-500 hover:text-slate-900 hover:bg-slate-200/60'
                          : 'text-zinc-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate hidden sm:inline">{label}</span>
                    <span className="truncate sm:hidden">{shortLabel || label}</span>
                  </button>
                )
              })}
            </div>

            {/* Scrollable Tab Body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 custom-scrollbar">
              {/* TAB 1: EDIT PROFILE */}
              {profileTab === 'profile' && (
                <form onSubmit={handleSaveProfile} className="space-y-4">
                  {/* Avatar Upload Area */}
                  <div className="flex flex-col items-center justify-center text-center">
                    <input
                      type="file"
                      ref={avatarFileInputRef}
                      onChange={handleAvatarSelect}
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="hidden"
                    />
                    <div
                      className="relative group cursor-pointer"
                      onClick={() => {
                        if (chatUser?.profile_image) {
                          triggerHaptic('light')
                          openLightbox(
                            resolveMediaUrl(chatUser.profile_image),
                            [{
                              url: resolveMediaUrl(chatUser.profile_image),
                              id: 'my-avatar',
                              caption: '',
                              sender_name: chatUser?.name || 'My Profile',
                              subtitle: chatUser?.username ? `@${chatUser.username}` : '',
                              title: 'Profile Photo',
                              is_avatar: true
                            }]
                          )
                        } else {
                          pauseBlurShield(8000)
                          avatarFileInputRef.current?.click()
                        }
                      }}
                      title={chatUser?.profile_image ? "Click to view full photo" : "Click to upload photo"}
                    >
                      <div className={`w-24 h-24 rounded-3xl overflow-hidden flex items-center justify-center font-black text-3xl border-2 transition-all shadow-xl ${
                        isLight
                          ? 'bg-amber-100 text-amber-800 border-amber-300 ring-4 ring-amber-100/60'
                          : 'bg-gradient-to-br from-yellow-500/20 to-amber-600/20 text-[#facc15] border-[#facc15]/50 ring-4 ring-yellow-500/10'
                      }`}>
                        {isUploadingAvatar ? (
                          <Loader2 className="w-8 h-8 animate-spin text-[#facc15]" />
                        ) : (
                          <AvatarImage
                            src={chatUser?.profile_image}
                            alt={chatUser?.name || 'User'}
                            loading="eager"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 jdlx-protected-image"
                            fallback={<span>{chatUser?.name?.[0]?.toUpperCase() || 'U'}</span>}
                            {...protectedMediaProps}
                          />
                        )}
                      </div>
                      <div 
                        onClick={(e) => {
                          e.stopPropagation()
                          pauseBlurShield(8000)
                          avatarFileInputRef.current?.click()
                        }}
                        className="absolute -bottom-1 -right-1 p-2 rounded-xl bg-gradient-to-tr from-[#facc15] to-[#eab308] text-black shadow-lg shadow-yellow-500/30 group-hover:scale-110 active:scale-95 transition-all"
                        title="Upload new photo"
                      >
                        <Camera className="w-4 h-4" />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        pauseBlurShield(8000)
                        avatarFileInputRef.current?.click()
                      }}
                      disabled={isUploadingAvatar}
                      className={`mt-2.5 text-xs font-black inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        isLight ? 'text-amber-700 hover:text-amber-800' : 'text-[#facc15] hover:underline'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{isUploadingAvatar ? 'Uploading new photo...' : 'Change Profile Photo'}</span>
                    </button>
                    <p className={`text-[10px] mt-0.5 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                      Supports JPG, PNG or WebP up to 15MB
                    </p>
                  </div>

                  {/* Prominent Settings Button inside Profile Page */}
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light')
                        setProfileTab('settings')
                      }}
                      className={`w-full p-3.5 rounded-2xl border flex items-center justify-between transition-all cursor-pointer group active:scale-[0.99] ${
                        isLight
                          ? 'bg-gradient-to-r from-amber-50 to-amber-100/60 hover:from-amber-100 hover:to-amber-200/70 border-amber-200 text-slate-900 shadow-xs'
                          : 'bg-gradient-to-r from-[#18181b] to-[#202025] hover:from-[#202025] hover:to-[#27272a] border-[#facc15]/30 hover:border-[#facc15]/60 text-white shadow-md shadow-yellow-500/5'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-black transition-transform group-hover:rotate-45 duration-300 ${
                          isLight ? 'bg-amber-500 text-white shadow-md shadow-amber-500/20' : 'bg-gradient-to-tr from-[#facc15] to-[#eab308] text-black shadow-md shadow-yellow-500/20'
                        }`}>
                          <Settings className="w-5 h-5" />
                        </div>
                        <div className="text-left">
                          <div className="text-xs font-black flex items-center gap-1.5">
                            <span>App Settings</span>
                            <span className="px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-yellow-500/20 text-[#facc15] border border-yellow-500/30">
                              All Settings
                            </span>
                          </div>
                          <div className={`text-[10.5px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            Themes, notifications, sounds, wallpaper &amp; security
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 text-xs font-bold text-amber-600 dark:text-[#facc15]">
                        <span>Open</span>
                        <ChevronRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                      </div>
                    </button>
                  </div>

                  {/* Display Name */}
                  <div className="space-y-1.5">
                    <label className={`block text-xs font-black uppercase tracking-wider ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                      Display Name <span className="text-amber-500">*</span>
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                        <User className="w-4 h-4" />
                      </div>
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        placeholder="Your full name"
                        maxLength={80}
                        required
                        className={`w-full pl-10 pr-4 py-2.5 rounded-2xl border text-sm font-medium transition-all outline-none ${
                          isLight
                            ? 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20'
                            : 'bg-[#18181b] border-white/[0.07] text-white focus:border-[#facc15] focus:ring-2 focus:ring-yellow-500/20'
                        }`}
                      />
                    </div>
                  </div>

                  {/* Username */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className={`block text-xs font-black uppercase tracking-wider ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                        Username (@handle)
                      </label>
                      <span className={`text-[10px] font-medium ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                        Alphanumeric &amp; underscores
                      </span>
                    </div>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-amber-500 font-bold">
                        @
                      </div>
                      <input
                        type="text"
                        value={editUsername}
                        onChange={(e) => {
                          const raw = e.target.value
                          const cleaned = raw.toLowerCase().replace(/[^a-z0-9_]/g, '')
                          setEditUsername(cleaned)
                          if (cleaned !== raw.toLowerCase()) {
                            setUsernameError('Only lowercase letters, numbers and underscores are allowed')
                          } else {
                            setUsernameError('')
                          }
                        }}
                        placeholder="your_handle"
                        maxLength={30}
                        className={`w-full pl-8 pr-4 py-2.5 rounded-2xl border text-sm font-mono font-bold transition-all outline-none ${
                          isLight
                            ? 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20'
                            : 'bg-[#18181b] border-white/[0.07] text-white focus:border-[#facc15] focus:ring-2 focus:ring-yellow-500/20'
                        }`}
                      />
                      {usernameError && (
                        <p className={`text-[10px] font-medium mt-0.5 text-rose-500 ${isLight ? '' : 'dark:text-rose-400'}`}>
                          {usernameError}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* About / Bio (WhatsApp style) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className={`block text-xs font-black uppercase tracking-wider ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                        About / Bio Status
                      </label>
                      <span className={`text-[10px] font-mono ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                        {editBio.length}/200
                      </span>
                    </div>
                    <textarea
                      value={editBio}
                      onChange={(e) => setEditBio(e.target.value)}
                      placeholder="Hey there! I am using JDLX Chat"
                      maxLength={200}
                      rows={2}
                      className={`w-full px-3.5 py-2.5 rounded-2xl border text-xs sm:text-sm font-medium transition-all outline-none resize-none ${
                        isLight
                          ? 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20'
                          : 'bg-[#18181b] border-white/[0.07] text-white focus:border-[#facc15] focus:ring-2 focus:ring-yellow-500/20'
                      }`}
                    />

                    {/* Quick status presets */}
                    <div className="pt-1">
                      <span className={`block text-[10px] font-bold uppercase tracking-wider mb-1.5 ${isLight ? 'text-slate-400' : 'text-zinc-400'}`}>
                        Quick Presets (Tap to apply)
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          '🌟 Available',
                          '⚡ Busy',
                          '💼 At work',
                          '🔒 Encrypted & Offline',
                          '🚀 Building greatness',
                          '💤 Sleeping'
                        ].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            aria-pressed={editBio === preset}
                            onClick={() => setEditBio(preset)}
                            className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${
                              editBio === preset
                                ? isLight
                                  ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                  : 'bg-yellow-500/20 text-[#facc15] border border-yellow-500/40'
                                : isLight
                                  ? 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                                  : 'bg-[#1e1e24] hover:bg-[#27272a] text-zinc-300'
                            }`}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Gender Selector */}
                  <div className="space-y-1.5">
                    <label className={`block text-xs font-black uppercase tracking-wider ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                      Gender
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {[
                        { id: 'male', label: 'Male', emoji: '👨' },
                        { id: 'female', label: 'Female', emoji: '👩' },
                        { id: 'other', label: 'Other', emoji: '🌈' },
                        { id: 'prefer_not_to_say', label: 'Private', emoji: '🔒' }
                      ].map(({ id, label, emoji }) => {
                        const selected = editGender === id
                        return (
                          <button
                            key={id}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => setEditGender(id)}
                            className={`p-2 rounded-xl border text-xs font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                              selected
                                ? isLight
                                  ? 'bg-amber-50 border-amber-500 text-amber-900 shadow-sm'
                                  : 'bg-yellow-500/20 border-[#facc15] text-[#facc15] shadow-md shadow-yellow-500/10'
                                : isLight
                                  ? 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                                  : 'bg-[#18181b] border-white/[0.07] text-zinc-400 hover:bg-[#202025]'
                            }`}
                          >
                            <span>{emoji}</span>
                            <span>{label}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* Verified Contact Badges (Read-only security info) */}
                  <div className={`p-3 rounded-2xl border space-y-2 ${
                    isLight ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-[#18181b] border-white/[0.07] text-zinc-300'
                  }`}>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="flex items-center gap-1.5 font-bold">
                        <Phone className="w-3.5 h-3.5 text-amber-500" />
                        <span>Registered Mobile</span>
                      </span>
                      <span className="font-mono font-bold">
                        {chatUser?.phone ? `+91 ${chatUser.phone}` : 'Not linked'}
                      </span>
                    </div>
                    {chatUser?.email && (
                      <div className="flex items-center justify-between text-[11px] pt-1.5 border-t border-inherit">
                        <span className="flex items-center gap-1.5 font-bold">
                          <Mail className="w-3.5 h-3.5 text-amber-500" />
                          <span>Google / Email</span>
                        </span>
                        <span className="truncate max-w-[200px] font-mono">
                          {chatUser.email}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between text-[11px] pt-1.5 border-t border-inherit">
                      <span className="flex items-center gap-1.5 font-bold">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                        <span>Security Level</span>
                      </span>
                      <span className="text-emerald-500 font-black">Verified Member</span>
                    </div>
                  </div>

                  {/* Save Button */}
                  <button
                    type="submit"
                    disabled={isSavingProfile}
                    className="w-full py-3 rounded-2xl bg-gradient-to-r from-[#facc15] via-[#eab308] to-[#ca8a04] text-[#09090b] font-black text-xs hover:brightness-105 active:scale-[0.98] transition-all cursor-pointer shadow-lg shadow-yellow-500/20 flex items-center justify-center gap-2"
                  >
                    {isSavingProfile ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Saving Changes...</span>
                      </>
                    ) : (
                      <>
                        <Check className="w-4 h-4 stroke-[3]" />
                        <span>Save Profile Changes</span>
                      </>
                    )}
                  </button>
                </form>
              )}

              {/* TAB 2: COMPREHENSIVE SETTINGS HUB */}
              {(profileTab === 'settings') && (
                <div className="space-y-5 animate-in fade-in duration-150">
                  {/* 1. Appearance Theme Selector */}
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-1.5">
                      <Palette className={`w-4 h-4 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                      <h4 className={`text-xs font-black uppercase tracking-wider ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        Color Theme &amp; Appearance
                      </h4>
                    </div>

                    <div className="space-y-2">
                      {[
                        {
                          id: 'system',
                          label: 'System Match',
                          description: `Follow your OS appearance (currently ${resolvedChatTheme === 'dark' ? 'Dark' : 'Light'})`,
                          Icon: Monitor
                        },
                        { id: 'light', label: 'Light Luxe', description: 'Bright Gold & Crisp Slate', Icon: Sun },
                        { id: 'dark', label: 'Obsidian Dark', description: 'Matte Black & Electric Yellow', Icon: Moon }
                      ].map(({ id, label, description, Icon }) => {
                        const selected = chatTheme === id
                        return (
                          <button
                            key={id}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => {
                              triggerHaptic('light')
                              setChatTheme(id)
                            }}
                            className={`w-full p-3 rounded-2xl border flex items-center gap-3 text-left transition-all cursor-pointer ${
                              selected
                                ? isLight
                                  ? 'border-amber-500 bg-amber-50/70 shadow-sm'
                                  : 'border-[#facc15] bg-[#18181b] shadow-lg shadow-yellow-500/10'
                                : isLight
                                  ? 'border-slate-200 bg-white hover:border-slate-300'
                                  : 'border-white/[0.07] bg-[#18181b] hover:border-[#3f3f46]'
                            }`}
                          >
                            <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                              selected
                                ? isLight ? 'bg-amber-100 text-amber-700' : 'bg-yellow-500/15 text-[#facc15]'
                                : isLight ? 'bg-slate-100 text-slate-500' : 'bg-[#27272a] text-zinc-400'
                            }`}>
                              <Icon className="w-4 h-4" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className={`block text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                {label}
                              </span>
                              <span className={`block text-[10px] font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                                {description}
                              </span>
                            </span>
                            {selected && <CheckCircle2 className={`w-4 h-4 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* 2. Chat Controls & Behaviors */}
                  <div className="space-y-3 pt-2 border-t border-inherit">
                    <div className="flex items-center gap-1.5">
                      <Sliders className={`w-4 h-4 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                      <h4 className={`text-xs font-black uppercase tracking-wider ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        Chat Controls &amp; Behaviors
                      </h4>
                    </div>

                    {/* Enter to Send Toggle */}
                    <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                      isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                    }`}>
                      <div className="min-w-0">
                        <div className={`text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          Press Enter to Send
                        </div>
                        <div className={`text-[10px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          {enterToSend ? 'Enter sends message • Shift+Enter inserts newline' : 'Enter creates new line • Send button dispatches'}
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={enterToSend}
                        aria-label="Press Enter to send"
                        onClick={() => handleToggleEnterToSend(!enterToSend)}
                        className={`relative h-6 w-12 shrink-0 cursor-pointer rounded-full transition-colors ${
                          enterToSend ? 'bg-amber-400' : 'bg-zinc-700'
                        }`}
                      >
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-black transition-transform ${
                          enterToSend ? 'translate-x-6' : 'translate-x-0'
                        }`} />
                      </button>
                    </div>

                    {/* Chat Sound Effects */}
                    <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                      isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                    }`}>
                      <div className="min-w-0">
                        <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          {chatSounds ? <Volume2 className="w-3.5 h-3.5 text-amber-500" /> : <VolumeX className="w-3.5 h-3.5 text-slate-400" />}
                          <span>Sound Effects</span>
                        </div>
                        <div className={`text-[10px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          Chimes for messages, plus the call ringtone &amp; connect tones
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={chatSounds}
                        aria-label="Chat sound effects"
                        onClick={() => handleToggleChatSounds(!chatSounds)}
                        className={`relative h-6 w-12 shrink-0 cursor-pointer rounded-full transition-colors ${
                          chatSounds ? 'bg-amber-400' : 'bg-zinc-700'
                        }`}
                      >
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-black transition-transform ${
                          chatSounds ? 'translate-x-6' : 'translate-x-0'
                        }`} />
                      </button>
                    </div>

                    {/* Wallpaper Doodle Toggle */}
                    <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                      isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                    }`}>
                      <div className="min-w-0">
                        <div className={`text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          Chat Wallpaper Doodle
                        </div>
                        <div className={`text-[10px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          Subtle textured geometric doodle pattern behind message bubbles
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={showDoodle}
                        aria-label="Chat wallpaper doodle"
                        onClick={() => handleToggleDoodle(!showDoodle)}
                        className={`relative h-6 w-12 shrink-0 cursor-pointer rounded-full transition-colors ${
                          showDoodle ? 'bg-amber-400' : 'bg-zinc-700'
                        }`}
                      >
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-black transition-transform ${
                          showDoodle ? 'translate-x-6' : 'translate-x-0'
                        }`} />
                      </button>
                    </div>

                    {/* Chat Wallpaper Customizer */}
                    <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                      isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                    }`}>
                      <div className="min-w-0">
                        <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          <Palette className="w-3.5 h-3.5 text-amber-500" />
                          <span>Chat Wallpapers</span>
                        </div>
                        <div className={`text-[10px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          {activeConversation ? `Active Chat: ${activeWallpaperPreset?.name || 'Default'}` : 'Customize background presets per conversation'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (activeConversation) {
                            setShowProfileDrawer(false)
                            setShowWallpaperModal(true)
                          } else {
                            toast('Open any chat conversation to customize its wallpaper', { icon: '🎨' })
                          }
                        }}
                        className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black cursor-pointer active:scale-95 transition-all shadow-sm shrink-0"
                      >
                        {activeConversation ? 'Change' : 'Open'}
                      </button>
                    </div>
                  </div>

                  {/* 3. Push Notifications & Innovation Controls */}
                  <div className="space-y-3 pt-2 border-t border-inherit">
                    <div className="flex items-center gap-1.5">
                      <Bell className={`w-4 h-4 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                      <h4 className={`text-xs font-black uppercase tracking-wider ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        Notifications &amp; Alerts
                      </h4>
                    </div>

                    {featureFlags?.mood_connect !== false && (
                      <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                        isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                      }`}>
                        <div className="min-w-0">
                          <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            <HeartHandshake className="w-3.5 h-3.5 text-amber-500" />
                            <span>Mood Connect</span>
                          </div>
                          <div className={`text-[10px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            {myMood ? `Active: ${myMood.emoji} ${myMood.label}` : 'Share your current mood or preference manually'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setShowProfileDrawer(false)
                            setMoodModalTab('mine')
                            setShowMoodModal(true)
                          }}
                          className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black cursor-pointer active:scale-95 transition-all shadow-sm shrink-0"
                        >
                          {myMood ? 'Edit' : 'Set Mood'}
                        </button>
                      </div>
                    )}

                    {featureFlags?.reconnect_mvp !== false && (
                      <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                        isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                      }`}>
                        <div className="min-w-0">
                          <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                            <span>JDLX Reconnect</span>
                          </div>
                          <div className={`text-[10px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            {reconnectSettings?.enabled ? 'Gentle reminders active • quiet hours enabled' : 'Opt-in gentle nudges for quiet friend chats'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setShowProfileDrawer(false)
                            setShowReconnectModal(true)
                          }}
                          className={`px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer active:scale-95 transition-all shrink-0 ${
                            reconnectSettings?.enabled
                              ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                              : 'bg-gradient-to-r from-[#facc15] to-[#eab308] text-black shadow-sm'
                          }`}
                        >
                          {reconnectSettings?.enabled ? 'Manage' : 'Enable'}
                        </button>
                      </div>
                    )}

                    {featureFlags?.our_memories !== false && (
                      <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                        isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                      }`}>
                        <div className="min-w-0">
                          <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            <Bookmark className="w-3.5 h-3.5 text-rose-500" />
                            <span>Our Memories</span>
                          </div>
                          <div className={`text-[10px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            {Number(memoriesStats?.total_count || 0) > 0
                              ? `${memoriesStats.total_count} private E2EE saved memory item(s)`
                              : 'Save cherished chat messages in a private E2EE timeline'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setShowProfileDrawer(false)
                            setShowMemoriesModal(true)
                          }}
                          className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black cursor-pointer active:scale-95 transition-all shadow-sm shrink-0"
                        >
                          Open
                        </button>
                      </div>
                    )}

                    {featureFlags?.secret_capsule !== false && activeRoomId && (
                      <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                        isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                      }`}>
                        <div className="min-w-0">
                          <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            <Hourglass className="w-3.5 h-3.5 text-amber-500" />
                            <span>Secret Capsules</span>
                          </div>
                          <div className={`text-[10px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            Schedule an E2EE text surprise for {getContactDisplayName(activeConversation) || 'this chat'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setShowProfileDrawer(false)
                            setShowCapsuleModal(true)
                          }}
                          className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black cursor-pointer active:scale-95 transition-all shadow-sm shrink-0"
                        >
                          Schedule
                        </button>
                      </div>
                    )}

                    <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                      isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                    }`}>
                      <div className="min-w-0">
                        <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          <Bell className="w-3.5 h-3.5 text-amber-500" />
                          <span>Push Notifications</span>
                        </div>
                        <div className={`text-[10px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          Receive instant alerts on your lock screen when offline
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await enablePushNotifications()
                          if (res.success) toast.success('Push notifications enabled!')
                          else toast.error(res.error || 'Notifications permission denied')
                        }}
                        className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black cursor-pointer active:scale-95 transition-all shadow-sm shrink-0"
                      >
                        Enable
                      </button>
                    </div>

                    {isCapacitorNative() && (
                      <div className={`p-3.5 rounded-2xl border space-y-2.5 ${
                        isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                      }`}>
                        <div className="flex items-center justify-between gap-2">
                          <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                            <span>App Permissions</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => openNativeAppSettings()}
                            className={`text-[10px] font-bold hover:underline cursor-pointer ${
                              isLight ? 'text-amber-700' : 'text-[#facc15]'
                            }`}
                          >
                            Android Settings
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {[
                            { alias: 'contacts', label: 'Contacts' },
                            { alias: 'microphone', label: 'Microphone' },
                            { alias: 'camera', label: 'Camera' },
                            { alias: 'notifications', label: 'Alerts' }
                          ].map((item) => {
                            const granted = appPermissions?.[item.alias] === 'granted'
                            const busy = requestingPermAlias === item.alias
                            return (
                              <button
                                key={item.alias}
                                type="button"
                                disabled={granted || busy}
                                onClick={() => handleRequestPermissionFromSettings(item.alias)}
                                className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold flex items-center justify-between gap-1.5 transition-all ${
                                  granted
                                    ? isLight
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800 cursor-default'
                                      : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300 cursor-default'
                                    : isLight
                                      ? 'bg-white border-amber-300 text-amber-800 hover:bg-amber-50 cursor-pointer'
                                      : 'bg-[#27272a] border-yellow-500/30 text-[#facc15] hover:bg-yellow-500/10 cursor-pointer'
                                }`}
                              >
                                <span className="truncate">{item.label}</span>
                                <span className="text-[9px] font-black uppercase shrink-0">
                                  {busy ? '…' : granted ? 'OK' : 'Allow'}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 4. App Installation (PWA) */}
                  {!isPwaInstalled && !isCapacitorNative() && (
                    <div className="space-y-3 pt-2 border-t border-inherit">
                      <div className="flex items-center gap-1.5">
                        <Download className={`w-4 h-4 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                        <h4 className={`text-xs font-black uppercase tracking-wider ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          App Installation
                        </h4>
                      </div>

                      <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                        isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                      }`}>
                        <div className="min-w-0">
                          <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            <Download className="w-3.5 h-3.5 text-amber-500" />
                            <span>Install JDLX App</span>
                          </div>
                          <div className={`text-[10px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            Install JDLX Chat on your phone or desktop home screen
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            triggerPwaInstall()
                          }}
                          className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black cursor-pointer active:scale-95 transition-all shadow-sm shrink-0"
                        >
                          Install
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 5. Active Chat Actions (If user has an active chat open) */}
                  {activeRoomId && activeConversation && (
                    <div className="space-y-3 pt-2 border-t border-inherit">
                      <div className="flex items-center gap-1.5">
                        <Sparkles className={`w-4 h-4 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                        <h4 className={`text-xs font-black uppercase tracking-wider ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          Active Chat: {getContactDisplayName(activeConversation)}
                        </h4>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {/* Pin Active Chat */}
                        <button
                          type="button"
                          onClick={(e) => {
                            togglePinConversation(e, activeRoomId)
                          }}
                          className={`p-3 rounded-2xl border flex items-center gap-2.5 text-left transition-all cursor-pointer ${
                            isLight ? 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-800' : 'bg-[#18181b] border-white/[0.07] hover:bg-[#202025] text-zinc-300'
                          }`}
                        >
                          <Pin className={`w-4 h-4 shrink-0 ${pinnedRoomIds.includes(activeRoomId) ? 'text-[#facc15] fill-[#facc15]' : 'text-amber-500'}`} />
                          <div className="min-w-0">
                            <div className="text-xs font-black">{pinnedRoomIds.includes(activeRoomId) ? 'Unpin Conversation' : 'Pin to Top'}</div>
                            <div className="text-[10px] text-zinc-400 truncate">{pinnedRoomIds.includes(activeRoomId) ? 'Pinned chat' : 'Keep at top'}</div>
                          </div>
                        </button>

                        {/* Clear Active Chat */}
                        <button
                          type="button"
                          onClick={() => {
                            requestConfirm({
                              title: 'Clear conversation?',
                              message: 'Clear all messages in this conversation? This cannot be undone.',
                              confirmLabel: 'Clear',
                              destructive: true,
                              onConfirm: async () => {
                                const cleared = await clearChatHistory(activeRoomId)
                                if (cleared) toast.success('Conversation cleared')
                                else toast.error('Could not clear this conversation')
                              },
                            })
                          }}
                          className={`p-3 rounded-2xl border flex items-center gap-2.5 text-left transition-all cursor-pointer ${
                            isLight ? 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-800' : 'bg-[#18181b] border-white/[0.07] hover:bg-[#202025] text-zinc-300'
                          }`}
                        >
                          <RotateCcw className="w-4 h-4 text-amber-500 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-black">Clear Messages</div>
                            <div className="text-[10px] text-zinc-400 truncate">Delete chat history</div>
                          </div>
                        </button>

                        {/* Block / Unblock Contact */}
                        {activeConversation?.other_user?.id && (
                          <button
                            type="button"
                            onClick={async () => {
                              const targetId = activeConversation.other_user.id
                              const wasBlocked = Boolean(activeConversation.blocked_by_me)
                              triggerHaptic('medium')
                              const ok = wasBlocked ? await unblockUser(targetId) : await blockUser(targetId)
                              if (ok) toast.success(wasBlocked ? 'User unblocked' : 'User blocked')
                              else toast.error(wasBlocked ? 'Could not block user' : 'Could not block user')
                            }}
                            className={`p-3 rounded-2xl border flex items-center gap-2.5 text-left transition-all cursor-pointer ${
                              isLight ? 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-800' : 'bg-[#18181b] border-white/[0.07] hover:bg-[#202025] text-zinc-300'
                            }`}
                          >
                            <Ban className="w-4 h-4 text-rose-500 shrink-0" />
                            <div className="min-w-0">
                              <div className="text-xs font-black">{activeConversation.blocked_by_me ? 'Unblock User' : 'Block User'}</div>
                              <div className="text-[10px] text-zinc-400 truncate">{activeConversation.blocked_by_me ? 'Restore messaging' : 'Block messages'}</div>
                            </div>
                          </button>
                        )}

                        {/* Report User */}
                        {activeConversation?.other_user?.id && (
                          <button
                            type="button"
                            onClick={() => {
                              setShowProfileDrawer(false)
                              setShowReportModal(true)
                            }}
                            className={`p-3 rounded-2xl border flex items-center gap-2.5 text-left transition-all cursor-pointer ${
                              isLight ? 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-800' : 'bg-[#18181b] border-white/[0.07] hover:bg-[#202025] text-zinc-300'
                            }`}
                          >
                            <Flag className="w-4 h-4 text-rose-500 shrink-0" />
                            <div className="min-w-0">
                              <div className="text-xs font-black">Report User</div>
                              <div className="text-[10px] text-zinc-400 truncate">Flag abuse or spam</div>
                            </div>
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* 6. Security, Encryption & Recovery PIN Shortcut */}
                  <div className="space-y-3 pt-2 border-t border-inherit">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-emerald-500" />
                        <h4 className={`text-xs font-black uppercase tracking-wider ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          Security &amp; Encryption
                        </h4>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          setProfileTab('security')
                        }}
                        className="text-[10px] font-black text-amber-500 hover:underline cursor-pointer"
                      >
                        View Full Details →
                      </button>
                    </div>

                    <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                      isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                    }`}>
                      <div className="min-w-0">
                        <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                          <Key className="w-3.5 h-3.5 text-amber-500" />
                          <span>Encrypted Key Recovery PIN</span>
                        </div>
                        <div className={`text-[10px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          Restore your encrypted chats securely on any device
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setShowProfileDrawer(false)
                          openRecoverySetup()
                        }}
                        className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black cursor-pointer active:scale-95 transition-all shadow-sm shrink-0"
                      >
                        Set PIN
                      </button>
                    </div>
                  </div>

                  {/* 7. Storage & Maintenance */}
                  <div className="space-y-3 pt-2 border-t border-inherit">
                    <div className="flex items-center gap-1.5">
                      <Database className="w-4 h-4 text-blue-500" />
                      <h4 className={`text-xs font-black uppercase tracking-wider ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        Storage &amp; Data
                      </h4>
                    </div>

                    <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                      isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                    }`}>
                      <div>
                        <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          <span>Clear App Cache</span>
                        </div>
                        <div className={`text-[10px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          Free up device storage and refresh chat media cache
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleClearCache}
                        className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer shrink-0 active:scale-95 ${
                          isLight
                            ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                            : 'bg-[#27272a] border-[#3f3f46] text-zinc-300 hover:text-white'
                        }`}
                      >
                        Clear Cache
                      </button>
                    </div>
                  </div>

                  {/* 8. Sign Out Section */}
                  <div className="pt-2 border-t border-inherit">
                    <button
                      type="button"
                      onClick={() => {
                        requestConfirm({
                          title: 'Log out?',
                          message: 'Are you sure you want to log out of JDLX Chat?',
                          confirmLabel: 'Log out',
                          destructive: true,
                          icon: 'logout',
                          onConfirm: () => {
                            chatLogout(true)
                            setShowProfileDrawer(false)
                          },
                        })
                      }}
                      className="w-full py-2.5 rounded-2xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 text-xs font-black flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-98"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Log Out of JDLX Chat</span>
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 3: SECURITY & DATA */}
              {profileTab === 'security' && (
                <div className="space-y-4">
                  {/* E2EE Security Status */}
                  <div className={`p-4 rounded-2xl border ${
                    isLight ? 'bg-amber-50/60 border-amber-200 text-slate-800' : 'bg-yellow-500/10 border-yellow-500/20 text-zinc-200'
                  }`}>
                    <div className="flex items-center gap-2 mb-1.5">
                      <Lock className="w-4 h-4 text-amber-500" />
                      <span className="font-black text-xs uppercase tracking-wider text-amber-500">
                        End-to-End Encrypted Text Active
                      </span>
                    </div>
                    <p className="text-[11px] leading-relaxed">
                      Your text messages are end-to-end encrypted on this device via browser WebCrypto ECDH P-256 and AES-256-GCM. Photos, voice notes, videos and files are uploaded to the chat server but are not end-to-end encrypted yet.
                    </p>
                  </div>

                  {/* Ghost Mode (Order 4 / Task 7 — Online, Last Seen, Read Receipts, Typing) */}
                  {featureFlags?.ghost_mode !== false && (() => {
                    const hiddenCount = [
                      ghostSettings?.hide_online_status,
                      ghostSettings?.hide_last_seen,
                      ghostSettings?.hide_read_receipts,
                      ghostSettings?.hide_typing_indicator,
                    ].filter(Boolean).length
                    return (
                      <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 transition-all ${
                        isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                      }`}>
                        <div className="min-w-0 flex-1">
                          <div className={`text-xs font-black uppercase tracking-wider flex items-center gap-1.5 ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                            <Ghost className="w-3.5 h-3.5 text-indigo-400" />
                            <span>Ghost Mode</span>
                            <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold uppercase tracking-wider ${
                              hiddenCount > 0
                                ? 'bg-indigo-500/20 text-indigo-400 border border-indigo-500/30'
                                : 'bg-zinc-700/40 text-zinc-400 border border-zinc-600/30'
                            }`}>
                              {hiddenCount > 0 ? `${hiddenCount}/4 Hidden` : 'Visible'}
                            </span>
                          </div>
                          <p className={`text-[10.5px] font-medium mt-1 leading-relaxed ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            Control Online status, Last Seen, Read Receipts, and Typing indicators across all devices with reciprocal visibility rules.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setShowProfileDrawer(false)
                            setShowGhostModal(true)
                          }}
                          className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black cursor-pointer active:scale-95 transition-all shadow-sm shrink-0"
                        >
                          Manage
                        </button>
                      </div>
                    )
                  })()}

                  {/* Screenshot Protection & Screen Security */}
                  <div className={`p-3.5 rounded-2xl border transition-all ${
                    isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                  }`}>
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className={`text-xs font-black uppercase tracking-wider flex items-center gap-1.5 ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                          <ShieldCheck className="w-3.5 h-3.5 text-amber-500" />
                          <span>Screenshot &amp; Screen Security</span>
                          <span className={`text-[9px] px-1.5 py-0.2 rounded-full font-bold uppercase tracking-wider ${
                            screenSecurity 
                              ? 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/30' 
                              : 'bg-zinc-700/50 text-zinc-400 border border-zinc-600/30'
                          }`}>
                            {screenSecurity ? 'Active' : 'Disabled'}
                          </span>
                        </div>
                        <p className={`text-[10.5px] font-medium mt-1 leading-relaxed ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          Restricts screenshots, screen recordings, and recent app switcher previews on chats, profile pages, and profile photos.
                        </p>
                        {isCapacitorNative() ? (
                          <p className="text-[9.5px] font-bold text-amber-500/90 mt-1 flex items-center gap-1">
                            <span>• Hardware security active (Android FLAG_SECURE)</span>
                          </p>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setAppOnlyNoticeTitle('Hardware Screen Capture Protection')}
                            className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-bold text-amber-500 hover:underline cursor-pointer"
                          >
                            <Smartphone className="w-3 h-3" />
                            <span>Hardware OS Screen Shield (Android App Only)</span>
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={screenSecurity}
                        aria-label="Screen capture protection"
                        onClick={() => handleToggleScreenSecurity(!screenSecurity)}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#0f1114] ${
                          screenSecurity ? 'bg-amber-500' : isLight ? 'bg-slate-300' : 'bg-zinc-700'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                            screenSecurity ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {/* Stealth Anti-Screenshot Mask Sub-setting (Desktop & Mobile) */}
                    {screenSecurity && (
                      <div className={`mt-3 pt-3 border-t flex items-center justify-between gap-3 ${
                        isLight ? 'border-slate-200/80' : 'border-white/[0.08]'
                      }`}>
                        <div className="min-w-0 flex-1">
                          <div className={`text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 ${isLight ? 'text-slate-700' : 'text-zinc-200'}`}>
                            <Lock className="w-3 h-3 text-amber-500" />
                            <span>Stealth Anti-Screenshot Mask</span>
                            <span className="text-[8.5px] px-1.5 py-0.2 rounded-full font-bold uppercase tracking-wider bg-amber-500/15 text-amber-500 border border-amber-500/30">
                              Desktop
                            </span>
                          </div>
                          <p className={`text-[10px] font-medium mt-0.5 leading-snug ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            Veils message bubbles with a frosted blur. Only the hovered message is revealed, preventing full-screen captures.
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={stealthMode}
                          aria-label="Stealth Anti-Screenshot Mask"
                          onClick={() => {
                            const next = toggleStealthMode()
                            setStealthMode(next)
                            triggerHaptic('light')
                            toast(next ? '👁️ Stealth Anti-Screenshot Mask Enabled' : 'Stealth Mask Disabled', {
                              icon: next ? '👁️' : '🛡️',
                              duration: 2500,
                              style: { background: '#18181b', color: '#facc15', border: '1px solid rgba(250, 204, 21, 0.4)', fontSize: '12px' }
                            })
                          }}
                          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                            stealthMode ? 'bg-amber-500' : isLight ? 'bg-slate-300' : 'bg-zinc-700'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                              stealthMode ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Public Key Fingerprint */}
                  <div className={`p-3.5 rounded-2xl border space-y-2 ${
                    isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                  }`}>
                    <div className="flex items-center justify-between">
                      <span className={`text-xs font-black uppercase tracking-wider flex items-center gap-1.5 ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                        <Key className="w-3.5 h-3.5 text-amber-500" />
                        <span>Device Identity Fingerprint</span>
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyPublicKey}
                        className={`text-[10px] font-black flex items-center gap-1 px-2 py-0.5 rounded-lg border transition-all cursor-pointer ${
                          isLight
                            ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                            : 'bg-[#27272a] border-[#3f3f46] text-zinc-300 hover:text-white'
                        }`}
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
                      </button>
                    </div>
                    <div className={`p-2.5 rounded-xl font-mono text-[10px] break-all leading-normal select-all ${
                      isLight ? 'bg-white text-slate-600 border border-slate-200' : 'bg-black/40 text-amber-400/90 border border-white/5'
                    }`}>
                      {(identityPublicKey || chatUser?.public_key)
                        ? `${String(identityPublicKey || chatUser.public_key).slice(0, 48)}...${String(identityPublicKey || chatUser.public_key).slice(-32)}`
                        : 'ECDH P-256 active on this browser session'}
                    </div>
                  </div>

                  {/* Encrypted Recovery Backup */}
                  <div className={`p-3.5 rounded-2xl border ${
                    isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                  }`}>
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className={`text-xs font-black uppercase tracking-wider flex items-center gap-1.5 ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                          <Key className="w-3.5 h-3.5 text-amber-500" />
                          <span>Recovery PIN</span>
                        </div>
                        <div className={`text-[10px] font-medium mt-0.5 leading-relaxed ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          Encrypt this device's key so you can restore chats on a new phone. The PIN never leaves this device.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setShowProfileDrawer(false)
                          openRecoverySetup()
                        }}
                        className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black cursor-pointer active:scale-95 transition-all shadow-sm shrink-0"
                      >
                        Set PIN
                      </button>
                    </div>
                  </div>

                  {/* Connected Friends Overview */}
                  <div className={`p-3.5 rounded-2xl border ${
                    isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                  }`}>
                    <div className="flex items-center justify-between mb-2">
                      <div className={`text-xs font-black uppercase tracking-wider flex items-center gap-1.5 ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                        <Users className="w-3.5 h-3.5 text-amber-500" />
                        <span>Direct Chat Contacts ({friends.length})</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setShowProfileDrawer(false)
                          setShowAddFriendModal(true)
                          setFriendModalTab('search')
                        }}
                        className="text-[10px] font-black text-amber-500 hover:underline cursor-pointer"
                      >
                        + Add Friends
                      </button>
                    </div>
                    {friends.length > 0 ? (
                      <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1 custom-scrollbar">
                        {friends.slice(0, 5).map((fr) => (
                          <div
                            key={fr.friend_id}
                            className={`p-2 rounded-xl flex items-center justify-between text-xs border ${
                              isLight ? 'bg-white border-slate-200' : 'bg-[#0f1114] border-white/[0.07]'
                            }`}
                          >
                            <span className="font-bold truncate">@{fr.username || fr.name}</span>
                            <button
                              type="button"
                              onClick={() => {
                                setShowProfileDrawer(false)
                                handleDirectChatStart({ id: fr.friend_id, username: fr.username, name: fr.name })
                              }}
                              className="px-2 py-0.5 rounded-lg bg-yellow-500/20 text-[#facc15] text-[10px] font-black cursor-pointer hover:bg-yellow-500/30"
                            >
                              Message
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className={`text-[11px] ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                        No friends added yet. Share your invite link or search usernames to connect!
                      </p>
                    )}
                  </div>

                  {/* Cache & Maintenance */}
                  <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                    isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                  }`}>
                    <div>
                      <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        <Database className="w-3.5 h-3.5 text-blue-500" />
                        <span>Clear App &amp; Media Cache</span>
                      </div>
                      <div className={`text-[10px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                        Free up device storage &amp; refresh cached service worker bundles
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleClearCache}
                      className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer shrink-0 active:scale-95 ${
                        isLight
                          ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                          : 'bg-[#27272a] border-[#3f3f46] text-zinc-300 hover:text-white'
                      }`}
                    >
                      Clear Cache
                    </button>
                  </div>

                  {/* Sign Out Section */}
                  <div className="pt-2 border-t border-inherit">
                    <button
                      type="button"
                      onClick={() => {
                        requestConfirm({
                          title: 'Log out?',
                          message: 'Are you sure you want to log out of JDLX Chat?',
                          confirmLabel: 'Log out',
                          destructive: true,
                          icon: 'logout',
                          onConfirm: () => {
                            chatLogout(true)
                            setShowProfileDrawer(false)
                          },
                        })
                      }}
                      className="w-full py-2.5 rounded-2xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 text-xs font-black flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-98"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Log Out of JDLX Chat</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Bottom Action Bar */}
            <div className={`p-4 border-t shrink-0 flex items-center justify-between ${
              isLight ? 'border-slate-200 bg-slate-50/70' : 'border-white/[0.07] bg-[#16161a]'
            }`}>
              <span className={`text-[10px] font-medium flex items-center gap-1 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                <span>Protected by JDLX Security Engine</span>
              </span>
              <button
                type="button"
                onClick={() => setShowProfileDrawer(false)}
                className="px-5 py-2 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black font-black text-xs hover:brightness-105 active:scale-95 transition-all cursor-pointer shadow-sm"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── NOTIFICATIONS DRAWER ── */}
      {notificationsDrawerPresence.mounted && (
        <div 
          onClick={() => setShowNotificationsDrawer(false)}
          className={`fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end bg-black/60 backdrop-blur-sm ${backdropMotionClass(notificationsDrawerPresence.isClosing)}`}
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            ref={notificationsDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Notifications"
            tabIndex={-1}
            className={`w-full sm:max-w-sm max-h-[85dvh] sm:max-h-full rounded-t-[24px] sm:rounded-none border-t sm:border-t-0 sm:border-l flex flex-col shadow-2xl ${drawerMotionClass(notificationsDrawerPresence.isClosing, 'sm')} transition-colors pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
              isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-[#0f1114] border-white/[0.07] text-white'
            }`}
          >
            <SheetGrabHandle onDismiss={() => setShowNotificationsDrawer(false)} />

            <div className={`p-4 border-b flex items-center justify-between ${
              isLight ? 'border-slate-200' : 'border-white/[0.07]'
            }`}>
              <div className="flex items-center gap-2">
                <Bell className={`w-5 h-5 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                <h3 className={`font-semibold text-sm ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  Chat Notifications
                </h3>
                {notifications && notifications.filter(n => !n.is_read).length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500 text-white">
                    {notifications.filter(n => !n.is_read).length} new
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setShowNotificationsDrawer(false)
                }}
                title="Close notifications"
                aria-label="Close notifications"
                className={`cursor-pointer rounded-xl p-1.5 transition-colors ${
                  isLight ? 'text-slate-500 hover:bg-slate-100' : 'text-zinc-400 hover:bg-[#18181b] hover:text-white'
                }`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {(!notifications || notifications.length === 0) ? (
                <div className={`py-12 text-center text-xs ${isLight ? 'text-slate-400' : 'text-zinc-400'}`}>
                  <Bell className="w-8 h-8 mx-auto mb-2 opacity-30" />
                  No chat notifications yet.
                </div>
              ) : (
                notifications.map((n) => {
                  const isUnread = !n.is_read
                  const lowerTitle = (n.title || '').toLowerCase()
                  const lowerMsg = (n.message || '').toLowerCase()
                  const isFriendReq = lowerTitle.includes('friend request') || lowerMsg.includes('friend request')
                  const isContactSugg = lowerTitle.includes('contact on jdlx') || lowerMsg.includes('using jdlx chat') || lowerMsg.includes('now on jdlx chat')
                  const isMsg = Boolean(n.room_id || lowerTitle.includes('message') || lowerTitle.includes('reply'))

                  return (
                    <div
                      key={n.id}
                      onClick={() => handleNotificationClick(n)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          handleNotificationClick(n)
                        }
                      }}
                      role="button"
                      tabIndex={0}
                      aria-label={`${n.is_read ? '' : 'Unread: '}${n.title}. ${n.message || ''}`.trim()}
                      className={`group relative p-3.5 rounded-2xl border transition-all duration-150 cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 active:scale-[0.99] dark:focus-visible:ring-offset-[#0f1114] ${
                        isUnread
                          ? isLight
                            ? 'border-amber-300 bg-amber-50/80 shadow-xs hover:bg-amber-100/70 hover:border-amber-400'
                            : 'border-yellow-500/40 bg-yellow-500/10 hover:bg-yellow-500/15 hover:border-yellow-500/60'
                          : isLight
                            ? 'border-slate-200 bg-slate-50/70 hover:bg-slate-100/80 opacity-80 hover:opacity-100'
                            : 'border-white/[0.07] bg-[#18181b]/70 hover:bg-[#18181b] opacity-75 hover:opacity-100'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        {/* Type Icon Badge */}
                        <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                          (isFriendReq || isContactSugg)
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : isMsg
                              ? isLight ? 'bg-amber-500/15 text-amber-600' : 'bg-yellow-500/15 text-yellow-400'
                              : isLight ? 'bg-slate-200 text-slate-700' : 'bg-zinc-800 text-zinc-300'
                        }`}>
                          {isFriendReq ? (
                            <UserPlus className="w-4 h-4" />
                          ) : isContactSugg ? (
                            <Users className="w-4 h-4" />
                          ) : isMsg ? (
                            <MessageCircle className="w-4 h-4" />
                          ) : (
                            <Bell className="w-4 h-4" />
                          )}
                        </div>

                        {/* Content */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-1 mb-0.5">
                            <span className={`text-xs font-black truncate ${
                              isLight ? 'text-slate-900' : 'text-white'
                            }`}>
                              {n.title}
                            </span>
                            <span className={`text-[10px] shrink-0 font-medium ${
                              isLight ? 'text-slate-400' : 'text-zinc-500'
                            }`}>
                              {formatTime(n.created_at)}
                            </span>
                          </div>

                          <p className={`text-xs leading-relaxed line-clamp-2 ${
                            isLight ? 'text-slate-600' : 'text-zinc-300'
                          }`}>
                            {n.message}
                          </p>

                          {/* Action hints & Delete action */}
                          <div className="mt-2 flex items-center justify-between pt-1 border-t border-black/5 dark:border-white/5">
                            <span className={`text-[10px] font-bold inline-flex items-center gap-1 ${
                              isLight ? 'text-amber-700' : 'text-[#facc15]'
                            }`}>
                              {n.room_id ? 'Open chat' : isFriendReq ? 'View friend requests' : isContactSugg ? 'View contact suggestions' : 'View'}
                              <ChevronRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
                            </span>

                            <div className="flex items-center gap-1">
                              {isUnread && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    markNotificationRead(n.id)
                                  }}
                                  title="Mark as read"
                                  className={`p-1 rounded-lg text-[10px] font-semibold transition-colors cursor-pointer ${
                                    isLight
                                      ? 'hover:bg-slate-200 text-slate-500'
                                      : 'hover:bg-zinc-700 text-zinc-400 hover:text-zinc-200'
                                  }`}
                                >
                                  <Check className="w-3 h-3" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  deleteNotification(n.id)
                                }}
                                title="Dismiss notification"
                                className={`p-1 rounded-lg text-[10px] transition-colors cursor-pointer ${
                                  isLight
                                    ? 'hover:bg-rose-100 text-slate-400 hover:text-rose-600'
                                    : 'hover:bg-rose-950/40 text-zinc-500 hover:text-rose-400'
                                }`}
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            {notifications && notifications.length > 0 && (
              <div className={`p-3 border-t flex items-center justify-between text-center ${
                isLight ? 'border-slate-200 bg-slate-50/50' : 'border-white/[0.07] bg-[#0e0e11]'
              }`}>
                <span className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  {notifications.length} notification{notifications.length > 1 ? 's' : ''}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    await markAllNotificationsRead()
                    toast.success('Marked all as read')
                  }}
                  className={`text-xs font-bold hover:underline cursor-pointer ${
                    isLight ? 'text-amber-700' : 'text-[#facc15]'
                  }`}
                >
                  Mark all as read
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── FLOATING MESSAGE ACTIONS POPUP (WhatsApp Style Floating Popover) ── */}
      {actionMenuPresence.mounted && ((actionMessage, actionMessageAnchor) => {
        if (!actionMessage) return null
        const isUnsentOptimistic = typeof actionMessage.id === 'number' && actionMessage.id < 0
        const isUser = sameId(actionMessage.user_id, chatUser?.id) || (actionMessage.sender_type === 'user' && actionMessage.username === chatUser?.username)
        const vw = typeof window !== 'undefined' ? window.innerWidth : 380
        const vh = typeof window !== 'undefined' ? window.innerHeight : 700

        // Calculate positioning relative to anchored message bubble
        const anchor = actionMessageAnchor
        const hasAnchor = Boolean(anchor && anchor.top !== undefined && anchor.bottom !== undefined)

        // Safe screen bounds (status header & dynamic footer height)
        const headerSafeTop = 64
        const footerSafeBottom = footerRef.current?.offsetHeight ? footerRef.current.offsetHeight + 10 : 76

        const bubbleTop = hasAnchor ? Math.max(headerSafeTop, anchor.top) : vh / 2
        const bubbleBottom = hasAnchor ? Math.min(vh - footerSafeBottom, anchor.bottom) : vh / 2
        const spaceAbove = bubbleTop - headerSafeTop
        const spaceBelow = vh - footerSafeBottom - bubbleBottom

        // Decide placement: If at least 210px space above or spaceAbove > spaceBelow, place above!
        const placeAbove = spaceAbove >= 210 || spaceAbove > spaceBelow

        // Floating Horizontal Alignment:
        // Sent messages align to right; received messages align to left
        const alignRight = isUser
        const horizontalStyle = alignRight
          ? {
              right: hasAnchor ? `${Math.max(12, Math.min(vw - anchor.right, vw - 240))}px` : '16px',
              left: 'auto',
            }
          : {
              left: hasAnchor ? `${Math.max(12, Math.min(anchor.left, vw - 240))}px` : '16px',
              right: 'auto',
            }

        const emojiHorizontalStyle = alignRight
          ? {
              right: hasAnchor ? `${Math.max(12, Math.min(vw - anchor.right, vw - 315))}px` : '16px',
              left: 'auto',
            }
          : {
              left: hasAnchor ? `${Math.max(12, Math.min(anchor.left, vw - 315))}px` : '16px',
              right: 'auto',
            }

        return (
          <div
            onClick={handleCloseActionMenu}
            className={`fixed inset-0 z-50 bg-black/60 backdrop-blur-[2.5px] select-none overflow-hidden touch-none ${backdropMotionClass(actionMenuPresence.isClosing)}`}
          >
            {/* 1. Floating Quick Emoji Pill (only for confirmed messages) */}
            {!isUnsentOptimistic && (
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: 'fixed',
                  ...(placeAbove
                    ? { bottom: `${Math.max(footerSafeBottom + 60, vh - bubbleTop + 8)}px` }
                    : { top: `${Math.max(headerSafeTop + 8, bubbleBottom + 8)}px` }
                  ),
                  ...emojiHorizontalStyle,
                }}
                className={`z-50 max-w-[calc(100vw-24px)] overflow-x-auto scrollbar-none p-1 sm:p-1.5 rounded-full border shadow-2xl backdrop-blur-2xl flex items-center gap-0.5 sm:gap-1 ${popoverMotionClass(actionMenuPresence.isClosing)} origin-center ${
                  isLight 
                    ? 'bg-white/95 border-slate-200/90 shadow-slate-400/30 text-slate-800' 
                    : 'bg-[#1e1e24]/95 border-[#32323a] shadow-black/90 text-white'
                }`}
              >
                {['❤️', '👍', '🔥', '😂', '😮', '😢', '🙏'].map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={async () => {
                      triggerHaptic('medium')
                      await toggleReaction(actionMessage.id, emoji)
                      handleCloseActionMenu()
                    }}
                    className="w-9 h-9 sm:w-10 sm:h-10 shrink-0 rounded-full flex items-center justify-center text-xl sm:text-2xl hover:scale-130 active:scale-95 transition-all duration-150 cursor-pointer hover:bg-amber-500/15"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}

            {/* 2. Floating Contextual Action Menu */}
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                position: 'fixed',
                ...(placeAbove
                  ? (spaceBelow >= 170
                      ? { top: `${Math.min(vh - footerSafeBottom - 170, bubbleBottom + 8)}px` }
                      : { bottom: `${Math.max(footerSafeBottom + 120, vh - bubbleTop + 62)}px` }
                    )
                  : { top: `${Math.max(headerSafeTop + 60, bubbleBottom + 58)}px` }
                ),
                ...horizontalStyle,
              }}
              className={`z-50 w-52 sm:w-56 max-h-[calc(100dvh-140px)] overflow-y-auto p-1.5 rounded-2xl border shadow-2xl backdrop-blur-2xl transition-colors ${popoverMotionClass(actionMenuPresence.isClosing)} space-y-0.5 custom-scrollbar ${
                isLight 
                  ? 'bg-white/95 border-slate-200/90 text-slate-800 shadow-slate-400/40' 
                  : 'bg-[#18181d]/95 border-[#2c2c34] text-white shadow-black/90'
              }`}
            >
              {/* Retry Failed Local Message */}
              {isUnsentOptimistic && (actionMessage._uploadFailed || actionMessage._failed) && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('medium')
                    const targetMsg = actionMessage
                    handleCloseActionMenu()
                    handleRetryAnyMessage(targetMsg)
                  }}
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-amber-50 text-amber-700' : 'hover:bg-amber-500/15 text-[#facc15]'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <RotateCw className="w-4 h-4 shrink-0" />
                    <span>Retry Send</span>
                  </div>
                </button>
              )}

              {/* Action 1: Reply */}
              {!isUnsentOptimistic && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setReplyTo(actionMessage)
                    handleCloseActionMenu()
                    if (textareaRef.current) textareaRef.current.focus()
                  }}
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#25252e] text-zinc-100'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Reply className="w-4 h-4 text-amber-500 shrink-0" />
                    <span>Reply</span>
                  </div>
                </button>
              )}

              {/* Action 2: Copy Text */}
              {Boolean(getMeaningfulMessageText(actionMessage)) && !actionMessage._locked && (
                <button
                  type="button"
                  onClick={async () => {
                    triggerHaptic('light')
                    const copied = await copyTextToClipboard(getMeaningfulMessageText(actionMessage))
                    if (copied) toast.success('Text copied to clipboard')
                    else toast.error('Could not copy text')
                    handleCloseActionMenu()
                  }}
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#25252e] text-zinc-100'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Copy className="w-4 h-4 text-sky-400 shrink-0" />
                    <span>Copy Text</span>
                  </div>
                </button>
              )}

              {/* Action 3: Edit Message (Own text messages only) */}
              {!isUnsentOptimistic && sameId(actionMessage.user_id, chatUser?.id) && !actionMessage.deleted && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setEditingId(actionMessage.id)
                    setInputText(getMeaningfulMessageText(actionMessage))
                    handleCloseActionMenu()
                    if (textareaRef.current) {
                      textareaRef.current.focus()
                      adjustTextareaHeight()
                    }
                  }}
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#25252e] text-zinc-100'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Edit3 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>Edit Message</span>
                  </div>
                </button>
              )}

              {/* Action 4: Star / Unstar Message (Item 2.8) */}
              {!isUnsentOptimistic && !actionMessage.deleted && actionMessage.message_type !== 'deleted' && (
                <button
                  type="button"
                  onClick={() => {
                    toggleStarMessage(actionMessage)
                    handleCloseActionMenu()
                  }}
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#25252e] text-zinc-100'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Star className={`w-4 h-4 shrink-0 ${isMessageStarred(actionMessage.id) ? 'text-amber-400 fill-amber-400' : 'text-amber-500'}`} />
                    <span>{isMessageStarred(actionMessage.id) ? 'Unstar Message' : 'Star Message'}</span>
                  </div>
                  {isMessageStarred(actionMessage.id) && (
                    <span className="text-[10px] font-mono text-amber-500 font-bold">Starred</span>
                  )}
                </button>
              )}

              {/* Action 4b: Save / Unsave to Our Memories (Order 2 MVP — private per-user E2EE save) */}
              {!isUnsentOptimistic && featureFlags?.our_memories !== false && !actionMessage.deleted && actionMessage.message_type !== 'deleted' && !actionMessage._locked && Number(actionMessage.id) > 0 && (() => {
                const isSavedMem = (savedMemoryMessageIds || []).some((sid) => sameId(sid, actionMessage.id))
                return (
                  <button
                    type="button"
                    onClick={async () => {
                      const targetMsg = actionMessage
                      handleCloseActionMenu()
                      if (isSavedMem) {
                        const ok = await unsaveMemoryByMessage(targetMsg.id)
                        if (ok) toast.success('Removed from Our Memories')
                        else toast.error('Could not remove memory')
                      } else {
                        const res = await saveMemory({
                          message: targetMsg,
                          roomId: activeRoomId,
                          roomTitle: getContactDisplayName(activeConversation) || 'Chat',
                          label: targetMsg.media_url ? 'photo' : 'moment',
                        })
                        if (res?.success) {
                          toast.success(res.alreadySaved ? 'Already saved in Our Memories' : 'Saved privately to Our Memories')
                        } else {
                          toast.error(res?.error || 'Could not save to Memories')
                        }
                      }
                    }}
                    className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                      isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#25252e] text-zinc-100'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Bookmark className={`w-4 h-4 shrink-0 ${isSavedMem ? 'text-rose-500 fill-rose-500' : 'text-rose-500'}`} />
                      <span>{isSavedMem ? 'Saved in Memories' : 'Save to Memories'}</span>
                    </div>
                    {isSavedMem && (
                      <span className="text-[10px] font-mono text-rose-500 font-bold">Private</span>
                    )}
                  </button>
                )
              })()}

              {/* Divider */}
              <div className={`h-px my-1 ${isLight ? 'bg-slate-100' : 'bg-white/5'}`} />

              {/* Action 4: Delete for me / Remove unsent message */}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('medium')
                  const targetId = actionMessage.id
                  handleCloseActionMenu()
                  if (isUnsentOptimistic) {
                    handleCancelUpload(targetId)
                    return
                  }
                  deleteMessage(targetId, 'me').then((ok) => {
                    if (ok) toast.success('Deleted for you')
                    else toast.error('Could not delete message')
                  })
                }}
                className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                  isUnsentOptimistic
                    ? 'text-rose-500 hover:bg-rose-500/10'
                    : isLight ? 'hover:bg-slate-100 text-slate-700' : 'hover:bg-[#25252e] text-zinc-300'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Trash2 className={`w-4 h-4 shrink-0 ${isUnsentOptimistic ? 'text-rose-500' : 'opacity-60'}`} />
                  <span>{isUnsentOptimistic ? 'Delete message' : 'Delete for me'}</span>
                </div>
              </button>

              {/* Action 5: Delete for everyone (Confirmed own messages only) */}
              {!isUnsentOptimistic && sameId(actionMessage.user_id, chatUser?.id) && !actionMessage.deleted && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('medium')
                    const targetId = actionMessage.id
                    handleCloseActionMenu()
                    requestConfirm({
                      title: 'Delete for everyone?',
                      message: 'This message will be permanently deleted for all participants in this chat.',
                      confirmLabel: 'Delete for everyone',
                      destructive: true,
                      icon: 'trash',
                      onConfirm: async () => {
                        const ok = await deleteMessage(targetId, 'everyone')
                        if (ok) toast.success('Deleted for everyone')
                        else toast.error('Could not delete message')
                      }
                    })
                  }}
                  className="w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <Trash2 className="w-4 h-4 text-rose-500 shrink-0" />
                    <span>Delete for everyone</span>
                  </div>
                </button>
              )}
            </div>
          </div>
        )
      })(actionMenuPresence.data?.msg || actionMessage, actionMenuPresence.data?.anchor || actionMessageAnchor)}

      {/* ── REPORT USER MODAL ── */}
      {reportModalPresence.mounted && (
        <div
          onClick={() => setShowReportModal(false)}
          className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4 backdrop-blur-sm ${backdropMotionClass(reportModalPresence.isClosing)}`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            ref={reportDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Report user"
            tabIndex={-1}
            className={`w-full max-w-sm rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b p-5 sm:p-6 space-y-4 ${sheetModalMotionClass(reportModalPresence.isClosing, 'sm')} pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 ${
              isLight ? 'bg-white border-slate-200' : 'bg-[#121214] border-white/[0.07]'
            }`}
          >
            <SheetGrabHandle onDismiss={() => setShowReportModal(false)} />

            <div className="flex items-center justify-between">
              <h3 className={`text-sm font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                Report @{activeConversation?.contact_username || 'user'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setShowReportModal(false)
                }}
                title="Close report dialog"
                aria-label="Close report dialog"
                className={`rounded-lg p-1 ${isLight ? 'hover:bg-slate-100' : 'hover:bg-[#27272a]'}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <select
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              aria-label="Reason for reporting"
              className={`w-full px-3 py-2.5 rounded-xl border text-xs font-bold ${
                isLight
                  ? 'bg-slate-50 border-slate-200 text-slate-900'
                  : 'bg-[#18181b] border-white/[0.07] text-white'
              }`}
            >
              <option value="spam">Spam</option>
              <option value="harassment">Harassment / abuse</option>
              <option value="scam">Scam / fraud</option>
              <option value="impersonation">Impersonation</option>
              <option value="other">Other</option>
            </select>

            <textarea
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="What happened? (optional)"
              className={`w-full px-3 py-2.5 rounded-xl border text-xs font-medium resize-none ${
                isLight
                  ? 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400'
                  : 'bg-[#18181b] border-white/[0.07] text-white placeholder:text-zinc-500'
              }`}
            />

            <button type="button"
              onClick={submitReport}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#09090b] text-xs font-black active:scale-95 transition-all"
            >
              Submit report
            </button>
            <p className={`text-[10px] text-center ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
              Reports are reviewed by the JDLX team. Blocking works instantly.
            </p>
          </div>
        </div>
      )}

      {/* ── PRE-SEND IMAGE PREVIEW & CAPTION MODAL (WhatsApp / Telegram Standard) ── */}
      {imageSendPresence.mounted && ((imageSendModal) => {
        if (!imageSendModal?.items?.length) return null
        const activeItem = imageSendModal.items[imageSendModal.activeIndex] || imageSendModal.items[0]
        return (
          <div
            className={`fixed inset-0 z-[60] bg-black/95 flex flex-col justify-between text-white backdrop-blur-2xl select-none overflow-hidden ${
              imageSendPresence.isClosing ? 'animate-viewer-backdrop-exit pointer-events-none' : 'animate-viewer-backdrop'
            }`}
            role="dialog"
            aria-modal="true"
            aria-label="Media preview and caption"
            ref={imageSendDialogRef}
            tabIndex={-1}
          >
            {/* Top Toolbar */}
            <div className={`w-full flex items-center justify-between px-3 sm:px-6 py-3 border-b border-white/10 bg-black/40 backdrop-blur-md z-10 ${
              imageSendPresence.isClosing ? 'animate-viewer-header-exit' : 'animate-viewer-header'
            }`}>
              <button
                type="button"
                onClick={handleCloseImageSendModal}
                className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white flex items-center justify-center transition border border-white/15 backdrop-blur-md cursor-pointer shrink-0 shadow-md"
                title="Back / Discard"
                aria-label="Back"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>

              {/* Center Details */}
              <div className="flex flex-col items-center max-w-[50%] truncate text-center">
                <span className="text-xs sm:text-sm font-bold text-white truncate">
                  {activeConversation?.name || 'Send Photo'}
                </span>
                <span className="text-[10px] text-zinc-400 font-mono flex items-center gap-1.5 truncate">
                  {activeItem.width && activeItem.height ? `${activeItem.width}×${activeItem.height}` : ''}
                  {activeItem.size ? ` • ${(activeItem.size / (1024 * 1024)).toFixed(1)}MB` : ''}
                  <span className="text-[#facc15] font-semibold"> • HD Preview</span>
                </span>
              </div>

              {/* Right Tools: Rotate 90° & Top-Right Close Button */}
              <div className="flex items-center gap-2 shrink-0">
                {activeItem.rotation !== 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setImageSendModal((prev) => {
                        if (!prev || !prev.items[prev.activeIndex]) return prev
                        const next = [...prev.items]
                        next[prev.activeIndex] = { ...next[prev.activeIndex], rotation: 0 }
                        return { ...prev, items: next }
                      })
                    }}
                    title="Reset rotation"
                    className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-zinc-300 hover:text-white flex items-center justify-center transition border border-white/10 backdrop-blur-md cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleRotateActiveImage}
                  className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white hover:text-[#facc15] flex items-center justify-center transition border border-white/10 backdrop-blur-md cursor-pointer"
                  title="Rotate 90° (R)"
                >
                  <RotateCw className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>
                <button
                  type="button"
                  onClick={handleCloseImageSendModal}
                  className="w-10 h-10 rounded-full bg-white/10 hover:bg-rose-500/80 active:scale-95 text-white flex items-center justify-center transition border border-white/15 backdrop-blur-md cursor-pointer shadow-md hover:rotate-90"
                  title="Close (Esc)"
                  aria-label="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Center Active Image Preview Viewport with Smooth Pop-In */}
            <div className="flex-1 flex items-center justify-center p-4 relative overflow-hidden">
              <img
                key={activeItem.id || activeItem.url}
                src={activeItem.url}
                alt="Selected"
                style={{
                  transform: `rotate(${activeItem.rotation}deg)`,
                  transition: 'transform 0.2s cubic-bezier(0.16, 1, 0.3, 1)'
                }}
                className={`max-h-[55vh] sm:max-h-[62vh] max-w-[92vw] sm:max-w-[80vw] object-contain rounded-2xl shadow-2xl drop-shadow-2xl ${
                  imageSendPresence.isClosing ? 'animate-viewer-image-exit' : 'animate-viewer-image'
                }`}
              />
            </div>

            {/* Bottom Controls Area */}
            <div className={`w-full bg-gradient-to-t from-black via-black/80 to-transparent pt-3 pb-3 sm:pb-6 z-10 flex flex-col gap-2.5 ${
              imageSendPresence.isClosing ? 'animate-viewer-footer-exit' : 'animate-viewer-footer'
            }`}>
              {/* Thumbnail Strip (if multiple photos, or add more) */}
              <div className="flex items-center justify-center gap-2 px-4 overflow-x-auto max-w-xl mx-auto scrollbar-none py-1">
                {imageSendModal.items.map((item, idx) => (
                  <div
                    key={item.id}
                    onClick={() => setImageSendModal((prev) => ({ ...prev, activeIndex: idx }))}
                    className={`relative w-12 h-12 rounded-xl overflow-hidden cursor-pointer shrink-0 transition-all ${
                      idx === imageSendModal.activeIndex
                        ? 'ring-2 ring-[#facc15] scale-105 opacity-100 shadow-md shadow-yellow-500/20'
                        : 'opacity-50 hover:opacity-85'
                    }`}
                  >
                    <img
                      src={item.url}
                      alt=""
                      style={{ transform: `rotate(${item.rotation}deg)` }}
                      className="w-full h-full object-cover"
                    />
                    {imageSendModal.items.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleRemovePreviewImage(idx)
                        }}
                        className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/85 text-white flex items-center justify-center hover:bg-rose-500 transition cursor-pointer"
                        title="Remove"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    pauseBlurShield(8000)
                    addMoreImagesInputRef.current?.click()
                  }}
                  className="w-12 h-12 rounded-xl border border-dashed border-white/25 hover:border-yellow-400/60 hover:bg-white/5 text-zinc-400 hover:text-[#facc15] flex flex-col items-center justify-center gap-0.5 shrink-0 transition cursor-pointer disabled:opacity-30"
                  title="Add more photos"
                >
                  <Plus className="w-4 h-4" />
                  <span className="text-[9px] font-bold">Add</span>
                </button>
              </div>

              {/* Quick Emoji Strip */}
              {imageSendModal.showEmoji && (
                <div className="w-full max-w-2xl mx-auto px-4 pb-1 flex items-center justify-center gap-2 overflow-x-auto scrollbar-none animate-in fade-in slide-in-from-bottom-2">
                  {['❤️', '😂', '👍', '🔥', '😍', '🙏', '🎉', '💯', '👏', '🥳', '✨', '🚀'].map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => handleCaptionChange((activeItem.caption || '') + em)}
                      className="text-xl p-1 hover:scale-125 active:scale-95 transition-transform cursor-pointer"
                    >
                      {em}
                    </button>
                  ))}
                </div>
              )}

              {/* Caption Input Capsule + Send Button */}
              <div className="w-full max-w-2xl mx-auto px-4 flex items-center gap-2.5">
                <div className="flex-1 flex items-center gap-2 bg-[#18181b]/95 border border-white/15 rounded-full px-3.5 py-2 shadow-2xl focus-within:border-yellow-500/40 focus-within:ring-1 focus-within:ring-yellow-500/15 transition-all">
                  <button
                    type="button"
                    onClick={() => setImageSendModal((prev) => ({ ...prev, showEmoji: !prev.showEmoji }))}
                    className={`p-1 rounded-full transition shrink-0 cursor-pointer ${
                      imageSendModal.showEmoji ? 'text-[#facc15]' : 'text-zinc-400 hover:text-white'
                    }`}
                    title="Add emojis"
                  >
                    <Smile className="w-5 h-5" />
                  </button>
                  <input
                    type="text"
                    placeholder="Add a caption..."
                    value={activeItem.caption || ''}
                    onChange={(e) => handleCaptionChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        handleConfirmSendImages()
                      }
                    }}
                    autoFocus
                    maxLength={1000}
                    className="flex-1 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none focus-visible:outline-none focus:ring-0 focus-visible:ring-0 no-focus-outline"
                  />
                  {activeItem.caption && (
                    <button
                      type="button"
                      onClick={() => handleCaptionChange('')}
                      className="p-1 rounded-full text-zinc-500 hover:text-white transition cursor-pointer"
                      title="Clear caption"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Floating Yellow Send Button */}
                <button
                  type="button"
                  onClick={handleConfirmSendImages}
                  className="w-12 h-12 rounded-full bg-gradient-to-tr from-[#facc15] to-[#eab308] text-[#09090b] flex items-center justify-center shadow-lg shadow-yellow-500/30 hover:scale-105 active:scale-95 transition-all shrink-0 cursor-pointer disabled:opacity-50"
                  title="Send photo"
                >
                  <Send className="w-5 h-5 ml-0.5" />
                </button>
              </div>
            </div>
          </div>
        )
      })(imageSendModal?.items?.length ? imageSendModal : imageSendPresence.data)}

      {/* ── IMAGE FULL PREVIEW LIGHTBOX (MINIMALISTIC, LUXURY, SMOOTH ANIMATION) ── */}
      {selectedPreviewImage && (() => {
        const currentPreview = previewImages[previewIndex]
        const isAvatarPreview = Boolean(
          currentPreview?.is_avatar ||
          currentPreview?.id === 'avatar' ||
          currentPreview?.id === 'contact-avatar' ||
          currentPreview?.id === 'my-avatar' ||
          currentPreview?.title === 'Profile Photo' ||
          currentPreview?.url === resolveMediaUrl(activeConversation?.contact_avatar) ||
          (chatUser?.profile_image && currentPreview?.url === resolveMediaUrl(chatUser.profile_image))
        )

        return (
          <div
            onClick={handleClosePreview}
            className={`fixed inset-0 z-50 flex flex-col justify-between bg-black/95 backdrop-blur-2xl select-none overflow-hidden jdlx-privacy-sensitive ${
              isClosingPreview ? 'animate-viewer-backdrop-exit' : 'animate-viewer-backdrop'
            }`}
            role="dialog"
            aria-modal="true"
            aria-label="Photo viewer"
            ref={lightboxDialogRef}
            tabIndex={-1}
          >
            {/* Top Minimalist Header Bar */}
            <div
              onClick={(e) => e.stopPropagation()}
              className={`w-full px-3 sm:px-6 pt-[max(0.75rem,env(safe-area-inset-top,0px))] pb-3 sm:py-4 flex items-center justify-between z-30 bg-gradient-to-b from-black/85 via-black/40 to-transparent ${
                isClosingPreview ? 'animate-viewer-header-exit' : 'animate-viewer-header'
              }`}
            >
              {/* Left: Photo Info & Counter */}
              <div className="flex items-center gap-3 min-w-0">
                <div className="min-w-0 flex flex-col">
                  <div className="flex items-center gap-2">
                    <span className="text-white text-sm sm:text-base font-bold truncate">
                      {isAvatarPreview ? 'Profile Photo' : (previewImages[previewIndex]?.title || (previewImages.length > 1
                        ? `${previewIndex + 1} of ${previewImages.length}`
                        : 'Photo'))}
                    </span>
                    <div className="w-1.5 h-1.5 rounded-full bg-[#facc15] shrink-0" />
                    <span className="text-zinc-400 text-xs font-medium truncate">
                      {previewImages[previewIndex]?.sender_name || 'JDLX Chat'}
                    </span>
                    {isAvatarPreview && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-yellow-500/15 border border-yellow-500/30 text-[#facc15] flex items-center gap-1 shrink-0">
                        <Lock className="w-2.5 h-2.5" />
                        <span>Protected</span>
                      </span>
                    )}
                  </div>
                  {previewImages[previewIndex] && (
                    <p className="text-[11px] text-zinc-400 font-medium truncate">
                      {previewImages[previewIndex].subtitle || (
                        previewImages[previewIndex].created_at
                          ? `${previewImages[previewIndex].sender_name ? `${previewImages[previewIndex].sender_name} • ` : ''}${formatMessageTime(previewImages[previewIndex].created_at)}`
                          : (previewImages[previewIndex].sender_name ? `${previewImages[previewIndex].sender_name}` : '')
                      )}
                    </p>
                  )}
                </div>
              </div>

              {/* Right: Minimal Action Buttons & Dedicated Top-Right Cross Button */}
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                {isAvatarPreview && (
                  <div className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-yellow-500/10 border border-yellow-500/25 text-[#facc15] text-[11px] font-bold select-none mr-1">
                    <Lock className="w-3 h-3 text-amber-500 shrink-0" />
                    <span>Screenshots &amp; Downloads Disabled</span>
                  </div>
                )}

                {/* Desktop Zoom Controls (Hidden on mobile to keep header ultra-clean) */}
                <div className="hidden md:flex items-center gap-1 bg-white/5 border border-white/10 rounded-full px-2 py-1 backdrop-blur-md mr-1">
                  <button
                    type="button"
                    onClick={() => setPreviewZoom((z) => {
                      const next = Math.max(1, +(z - 0.5).toFixed(1))
                      if (next === 1) setPanOffset({ x: 0, y: 0 })
                      return next
                    })}
                    disabled={previewZoom <= 1}
                    title="Zoom out (-)"
                    className="p-1 rounded-full text-zinc-300 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewZoom(1)
                      setPanOffset({ x: 0, y: 0 })
                    }}
                    title="Reset zoom (0)"
                    className="px-1.5 text-[11px] font-mono font-bold text-[#facc15] cursor-pointer"
                  >
                    {Math.round(previewZoom * 100)}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewZoom((z) => Math.min(3.5, +(z + 0.5).toFixed(1)))}
                    disabled={previewZoom >= 3.5}
                    title="Zoom in (+)"
                    className="p-1 rounded-full text-zinc-300 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                </div>

                {/* Rotate 90° */}
                <button
                  type="button"
                  onClick={() => setPreviewRotation((r) => (r + 90) % 360)}
                  title="Rotate 90° (R)"
                  className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white/90 hover:text-[#facc15] flex items-center justify-center transition border border-white/10 backdrop-blur-md cursor-pointer"
                >
                  <RotateCw className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>

                {/* For standard images, show Copy, Share, and Download */}
                {!isAvatarPreview && (
                  <>
                    {/* Copy Image */}
                    <button
                      type="button"
                      onClick={() => handleCopyMedia(selectedPreviewImage)}
                      title="Copy Image (C)"
                      className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white/90 hover:text-[#facc15] flex items-center justify-center transition border border-white/10 backdrop-blur-md cursor-pointer"
                    >
                      <Copy className="w-4 h-4 sm:w-5 sm:h-5" />
                    </button>

                    {/* Native Web Share */}
                    {typeof navigator !== 'undefined' && navigator.share && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.share({
                              title: 'JDLX Chat Photo',
                              url: selectedPreviewImage,
                            })
                          } catch {}
                        }}
                        title="Share photo"
                        className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white/90 hover:text-[#facc15] flex items-center justify-center transition border border-white/10 backdrop-blur-md cursor-pointer"
                      >
                        <Share2 className="w-4 h-4 sm:w-5 sm:h-5" />
                      </button>
                    )}

                    {/* Download Media */}
                    <button
                      type="button"
                      disabled={downloadingPreview}
                      onClick={() => handleDownloadMedia(selectedPreviewImage)}
                      title="Download photo (D)"
                      aria-label="Download photo"
                      className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white/90 hover:text-[#facc15] flex items-center justify-center transition border border-white/10 backdrop-blur-md cursor-pointer disabled:opacity-60 disabled:cursor-wait"
                    >
                      {downloadingPreview ? (
                        <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin" />
                      ) : (
                        <Download className="w-4 h-4 sm:w-5 sm:h-5" />
                      )}
                    </button>
                  </>
                )}

                {/* Fullscreen (Desktop only) */}
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  title={isFullscreen ? "Exit Fullscreen (F)" : "Enter Fullscreen (F)"}
                  className="hidden sm:flex w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white/90 hover:text-[#facc15] items-center justify-center transition border border-white/10 backdrop-blur-md cursor-pointer"
                >
                  {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>

                {/* Dedicated Top-Right Cross Button (The ONLY close button) */}
                <button
                  type="button"
                  onClick={handleClosePreview}
                  className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/15 hover:bg-rose-500/90 active:scale-95 text-white flex items-center justify-center transition-all duration-200 border border-white/20 backdrop-blur-md shadow-xl ml-1 cursor-pointer hover:rotate-90 group"
                  title="Close viewer (Esc)"
                  aria-label="Close"
                >
                  <X className="w-5 h-5 sm:w-6 sm:h-6 transition-transform group-hover:scale-110" />
                </button>
              </div>
            </div>

          {/* Centered Image Canvas with Smooth Scale-In Animation & Navigation Arrows */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex-1 w-full flex items-center justify-center overflow-hidden p-2 sm:p-4 my-auto relative"
          >
            {/* Multi-Image Previous / Next Floating Arrows */}
            {previewImages.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    handlePrevPreview()
                  }}
                  className="absolute left-2 sm:left-6 top-1/2 -translate-y-1/2 z-30 w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-black/60 hover:bg-black/85 text-white/90 hover:text-white border border-white/15 backdrop-blur-md flex items-center justify-center transition-all hover:scale-110 active:scale-95 cursor-pointer shadow-2xl"
                  title="Previous photo (Left Arrow)"
                >
                  <ChevronLeft className="w-6 h-6" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    handleNextPreview()
                  }}
                  className="absolute right-2 sm:right-6 top-1/2 -translate-y-1/2 z-30 w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-black/60 hover:bg-black/85 text-white/90 hover:text-white border border-white/15 backdrop-blur-md flex items-center justify-center transition-all hover:scale-110 active:scale-95 cursor-pointer shadow-2xl"
                  title="Next photo (Right Arrow)"
                >
                  <ChevronRight className="w-6 h-6" />
                </button>
              </>
            )}

            {(() => {
              const currentPreview = previewImages[previewIndex]
              const isAvatarPreview = Boolean(
                currentPreview?.is_avatar ||
                currentPreview?.id === 'avatar' ||
                currentPreview?.id === 'contact-avatar' ||
                currentPreview?.id === 'my-avatar' ||
                currentPreview?.title === 'Profile Photo' ||
                currentPreview?.url === resolveMediaUrl(activeConversation?.contact_avatar) ||
                (chatUser?.profile_image && currentPreview?.url === resolveMediaUrl(chatUser.profile_image))
              )

              return (
                <div
                  className={`relative flex items-center justify-center max-w-full max-h-full ${
                    isClosingPreview ? 'animate-viewer-image-exit' : 'animate-viewer-image'
                  }`}
                >
                  {/* Luxury Ambient Halo Glow behind Profile Photos */}
                  {isAvatarPreview && (
                    <div className="absolute -inset-6 sm:-inset-12 rounded-[50px] bg-gradient-to-tr from-[#facc15]/30 via-amber-500/20 to-yellow-600/10 blur-3xl pointer-events-none -z-10 animate-ambient-glow" />
                  )}

                  {previewImageFailed ? (
                    <div className={
                      isAvatarPreview
                        ? "w-[min(88vw,420px)] h-[min(88vw,420px)] sm:w-[min(80vw,520px)] sm:h-[min(80vw,520px)] max-h-[75vh] sm:max-h-[80vh] aspect-square rounded-[36px] sm:rounded-[44px] bg-[#16181d] text-amber-300 flex flex-col items-center justify-center gap-3 shadow-2xl border-2 sm:border-4 border-yellow-500/30 ring-4 sm:ring-8 ring-black/60 select-none"
                        : "px-8 py-12 rounded-2xl bg-[#16181d] text-zinc-400 flex flex-col items-center justify-center gap-2 border border-white/10 shadow-2xl"
                    }>
                      <span className="text-5xl font-black">
                        {(currentPreview?.sender_name?.[0] || 'U').toUpperCase()}
                      </span>
                      <span className="text-xs font-medium text-zinc-400">
                        {isAvatarPreview ? 'Profile photo unavailable' : 'Image unavailable'}
                      </span>
                    </div>
                  ) : (
                    <img
                      key={selectedPreviewImage}
                      src={selectedPreviewImage}
                      alt={isAvatarPreview ? "Profile Photo" : "Enlarged Attachment"}
                      referrerPolicy="no-referrer"
                      onError={() => {
                        const proxyFallback = getUploadProxyFallbackUrl(selectedPreviewImage)
                        if (proxyFallback && proxyFallback !== selectedPreviewImage) {
                          setSelectedPreviewImage(proxyFallback)
                          return
                        }
                        setPreviewImageFailed(true)
                      }}
                      style={{
                        transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${previewZoom}) rotate(${previewRotation}deg)`,
                        cursor: previewZoom > 1 ? 'grab' : 'zoom-in'
                      }}
                    onPointerDown={(e) => {
                      if (previewZoom > 1) {
                        isPanningRef.current = true
                        panStartRef.current = { x: e.clientX - panOffset.x, y: e.clientY - panOffset.y }
                        try { e.currentTarget.setPointerCapture(e.pointerId) } catch {}
                      }
                    }}
                    onPointerMove={(e) => {
                      if (isPanningRef.current && previewZoom > 1) {
                        setPanOffset({
                          x: e.clientX - panStartRef.current.x,
                          y: e.clientY - panStartRef.current.y
                        })
                      }
                    }}
                    onPointerUp={(e) => {
                      isPanningRef.current = false
                      try { e.currentTarget.releasePointerCapture(e.pointerId) } catch {}
                    }}
                    onPointerCancel={(e) => {
                      isPanningRef.current = false
                      try { e.currentTarget.releasePointerCapture(e.pointerId) } catch {}
                    }}
                    onDoubleClick={() => {
                      if (previewZoom > 1) {
                        setPreviewZoom(1)
                        setPanOffset({ x: 0, y: 0 })
                      } else {
                        setPreviewZoom(2)
                      }
                    }}
                    onTouchStart={(e) => {
                      if (e.touches.length === 1 && previewZoom === 1) {
                        swipeTouchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }
                      }
                      if (e.touches.length === 2) {
                        const dist = Math.hypot(
                          e.touches[0].clientX - e.touches[1].clientX,
                          e.touches[0].clientY - e.touches[1].clientY
                        )
                        touchDistRef.current = dist
                      }
                    }}
                    onTouchMove={(e) => {
                      if (e.touches.length === 2 && touchDistRef.current) {
                        const dist = Math.hypot(
                          e.touches[0].clientX - e.touches[1].clientX,
                          e.touches[0].clientY - e.touches[1].clientY
                        )
                        const diff = dist - touchDistRef.current
                        if (Math.abs(diff) > 8) {
                          setPreviewZoom((z) => {
                            const next = Math.max(1, Math.min(3.5, +(z + (diff > 0 ? 0.08 : -0.08)).toFixed(2)))
                            if (next === 1) setPanOffset({ x: 0, y: 0 })
                            return next
                          })
                          touchDistRef.current = dist
                        }
                      }
                    }}
                    onTouchEnd={(e) => {
                      touchDistRef.current = null
                      if (e.changedTouches.length === 1 && previewZoom === 1) {
                        const diffX = e.changedTouches[0].clientX - swipeTouchStartRef.current.x
                        const diffY = e.changedTouches[0].clientY - swipeTouchStartRef.current.y
                        // Swipe down to dismiss gesture (Telegram / WhatsApp standard)
                        if (diffY > 70 && Math.abs(diffY) > Math.abs(diffX) * 1.5) {
                          handleClosePreview()
                          return
                        }
                        // Swipe left / right navigation
                        if (Math.abs(diffX) > 40 && Math.abs(diffX) > Math.abs(diffY) * 1.5) {
                          if (diffX < 0) {
                            handleNextPreview()
                          } else {
                            handlePrevPreview()
                          }
                        }
                      }
                    }}
                    className={
                      isAvatarPreview
                        ? "w-[min(88vw,420px)] h-[min(88vw,420px)] sm:w-[min(80vw,520px)] sm:h-[min(80vw,520px)] max-h-[75vh] sm:max-h-[80vh] aspect-square rounded-[36px] sm:rounded-[44px] object-cover shadow-2xl border-2 sm:border-4 border-yellow-500/30 ring-4 sm:ring-8 ring-black/60 transition-transform duration-75 select-none touch-none jdlx-protected-image"
                        : "max-h-[78vh] sm:max-h-[82vh] max-w-[92vw] min-w-[min(88vw,340px)] sm:min-w-[min(70vw,480px)] w-auto h-auto rounded-2xl object-contain shadow-2xl border border-white/10 transition-transform duration-75 select-none touch-none"
                    }
                    {...(isAvatarPreview ? protectedMediaProps : {})}
                  />
                  )}
                  {isAvatarPreview && (
                    <div 
                      className="absolute inset-0 z-20 pointer-events-auto cursor-default rounded-[36px] sm:rounded-[44px]"
                      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); return false; }}
                      onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); return false; }}
                    />
                  )}
                </div>
              )
            })()}
          </div>

          {/* Caption Bar (if present on the photo) */}
          {previewImages[previewIndex]?.caption && (
            <div
              onClick={(e) => e.stopPropagation()}
              className={`max-w-xl mx-auto px-4 py-2 my-1 rounded-2xl bg-black/75 border border-white/10 backdrop-blur-md text-white text-xs sm:text-sm text-center shadow-xl select-text z-20 ${
                isClosingPreview ? 'animate-viewer-footer-exit' : 'animate-viewer-footer'
              }`}
            >
              {previewImages[previewIndex].caption}
            </div>
          )}

          {/* Bottom Thumbnail Filmstrip Carousel (when browsing multiple photos) */}
          {previewImages.length > 1 && (
            <div
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-xl mx-auto flex items-center justify-center gap-2 px-3 py-2 overflow-x-auto scrollbar-none z-20 my-1 ${
                isClosingPreview ? 'animate-viewer-footer-exit' : 'animate-viewer-footer'
              }`}
            >
              {previewImages.map((pImg, pIdx) => (
                <div
                  key={pImg.id || pIdx}
                  onClick={() => handleJumpToPreview(pIdx)}
                  className={`relative w-11 h-11 sm:w-12 sm:h-12 rounded-xl overflow-hidden cursor-pointer shrink-0 transition-all ${
                    pIdx === previewIndex
                      ? 'ring-2 ring-[#facc15] scale-105 opacity-100 shadow-lg shadow-yellow-500/30'
                      : 'opacity-40 hover:opacity-85'
                  }`}
                >
                  <img
                    src={pImg.url}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                </div>
              ))}
            </div>
          )}

          {/* Bottom Hint */}
          <div className={`text-[11px] text-zinc-400 select-none px-3 pt-0.5 pb-[max(0.65rem,env(safe-area-inset-bottom,0px))] font-medium text-center ${
            isClosingPreview ? 'animate-viewer-footer-exit' : 'animate-viewer-footer'
          }`}>
            {isAvatarPreview 
              ? '🔒 Profile Photo Protected: Screenshots & downloads are disabled • Esc to close'
              : `${previewImages.length > 1 ? 'Use ← / → arrows or swipe to browse • ' : ''}Double-click to zoom • F for fullscreen • D to download • C to copy • Esc to close`}
          </div>
        </div>
      )})()}

      {/* ── GROUP INFO SHEET (members, rename, add/remove, leave) ── */}
      {contactInfoPresence.mounted && (activeConversation || contactInfoPresence.data)?.is_group && ((activeConversation) => (
        <div
          onClick={() => setShowContactInfoModal(false)}
          className={`fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs ${backdropMotionClass(contactInfoPresence.isClosing)} md:items-center md:bg-black/50 md:p-4`}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Group info"
            onClick={(e) => e.stopPropagation()}
            ref={contactDialogRef}
            tabIndex={-1}
            className={`flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[24px] border-t shadow-2xl ${sheetModalMotionClass(contactInfoPresence.isClosing, 'md')} md:rounded-2xl md:border ${isLight ? 'border-slate-200 bg-white text-slate-900' : 'border-white/[0.07] bg-[#0f1114] text-white'}`}
          >
            <SheetGrabHandle onDismiss={() => setShowContactInfoModal(false)} />
            <div className={`flex shrink-0 items-center justify-between border-b px-4 py-3 ${isLight ? 'border-slate-200' : 'border-white/[0.07]'}`}>
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-amber-500" />
                <h3 className="text-sm font-bold">Group Info</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowContactInfoModal(false)}
                aria-label="Close group info"
                className="ui-icon-btn h-8 w-8"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="custom-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))]">
              <div className="flex flex-col items-center gap-2 text-center">
                <div className="relative">
                  <div className={`flex h-20 w-20 items-center justify-center overflow-hidden rounded-3xl border text-2xl font-black ${isLight ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-amber-500/25 bg-amber-500/10 text-amber-300'}`}>
                    <AvatarImage
                      src={groupDetails?.avatar || activeConversation.contact_avatar}
                      className="h-full w-full object-cover"
                      fallback={<Users className="h-8 w-8" />}
                    />
                    {isUploadingGroupAvatar && (
                      <span className="absolute inset-0 flex items-center justify-center bg-black/50">
                        <Loader2 className="h-6 w-6 animate-spin text-white" />
                      </span>
                    )}
                  </div>
                  {activeGroupIsAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light')
                        groupAvatarInputRef.current?.click()
                      }}
                      disabled={isUploadingGroupAvatar}
                      className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-amber-500 text-black shadow-md transition-all active:scale-95 disabled:opacity-60 dark:border-[#0f1114]"
                      title="Change group picture"
                      aria-label="Change group picture"
                    >
                      <Camera className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <input
                    ref={groupAvatarInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleGroupAvatarChange}
                  />
                </div>
                {isEditingGroupName ? (
                  <div className="flex w-full items-center gap-1.5">
                    <input
                      type="text"
                      value={groupNameDraft}
                      onChange={(e) => setGroupNameDraft(e.target.value)}
                      maxLength={80}
                      autoFocus
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); handleRenameGroup() }
                        if (e.key === 'Escape') setIsEditingGroupName(false)
                      }}
                      className={`w-full rounded-xl border px-3 py-2 text-sm font-bold focus:outline-hidden focus:ring-2 ${isLight ? 'border-amber-300 bg-white text-slate-900 focus:ring-amber-400' : 'border-yellow-500/40 bg-[#18181b] text-zinc-100 focus:ring-yellow-500/30'}`}
                    />
                    <button
                      type="button"
                      onClick={handleRenameGroup}
                      disabled={groupActionBusy}
                      className="shrink-0 rounded-xl bg-amber-500 p-2 text-black disabled:opacity-60"
                      aria-label="Save group name"
                    >
                      <Check className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEditingGroupName(false)}
                      className={`shrink-0 rounded-xl border p-2 ${isLight ? 'border-slate-300 bg-slate-100 text-slate-700' : 'border-zinc-700 bg-zinc-800 text-zinc-300'}`}
                      aria-label="Cancel rename"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-center gap-2">
                    <h3 className="text-lg font-black tracking-tight">{activeConversation.contact_name || 'Group'}</h3>
                    {activeGroupIsAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setGroupNameDraft(activeConversation.contact_name || '')
                          setIsEditingGroupName(true)
                        }}
                        className={`rounded-lg border p-1.5 ${isLight ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-yellow-500/30 bg-yellow-500/10 text-[#facc15]'}`}
                        title="Rename group"
                        aria-label="Rename group"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
                <p className={`text-xs font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  {activeGroupMemberCount} member{activeGroupMemberCount === 1 ? '' : 's'}
                  {activeGroupIsAdmin ? ' · You are an admin' : ''}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {activeGroupIsAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setAddGroupMemberIds([])
                      setShowAddGroupMembers(true)
                      fetchFriendsAndRequests()
                    }}
                    className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold transition-all active:scale-95 ${isLight ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100' : 'border-amber-500/25 bg-amber-500/10 text-amber-300 hover:bg-amber-500/15'}`}
                  >
                    <UserPlus className="h-4 w-4" />
                    Add members
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleLeaveGroup}
                  disabled={groupActionBusy}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold text-rose-500 transition-all active:scale-95 disabled:opacity-60 ${isLight ? 'border-rose-200 bg-rose-50 hover:bg-rose-100' : 'border-rose-500/25 bg-rose-500/10 hover:bg-rose-500/15'} ${activeGroupIsAdmin ? '' : 'col-span-2'}`}
                >
                  <LogOut className="h-4 w-4" />
                  Leave group
                </button>
              </div>

              <div>
                <div className={`mb-1.5 flex items-center justify-between text-[11px] font-black uppercase tracking-wider ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  <span>Members</span>
                  {groupDetailsLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                </div>
                <div className={`divide-y overflow-hidden rounded-2xl border ${isLight ? 'divide-slate-100 border-slate-200' : 'divide-white/[0.05] border-white/[0.07]'}`}>
                  {activeGroupMembers.length === 0 && groupDetailsLoading ? (
                    <div className={`px-3 py-4 text-center text-xs ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>Loading members…</div>
                  ) : activeGroupMembers.length === 0 ? (
                    <div className={`px-3 py-4 text-center text-xs ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>No members loaded.</div>
                  ) : activeGroupMembers.map((member) => {
                    const memberId = member.id
                    const isMe = sameId(memberId, chatUser?.id)
                    const isCreator = sameId(memberId, groupDetails?.creator_id)
                    const canRemove = activeGroupIsAdmin && !isMe && !isCreator
                    return (
                      <div key={memberId} className="flex items-center gap-2.5 px-3 py-2.5">
                        <div className={`flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl border text-xs font-bold ${isLight ? 'border-slate-200 bg-amber-50 text-amber-800' : 'border-white/10 bg-[#1a1d22] text-amber-300'}`}>
                          <AvatarImage
                            src={member.profile_image}
                            className="h-full w-full object-cover"
                            fallback={(member.name || member.username || 'U')[0]?.toUpperCase()}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className={`truncate text-xs font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            {member.name || member.username || 'Member'}{isMe ? ' (you)' : ''}
                          </p>
                          {member.username && (
                            <p className={`truncate text-[10px] font-mono ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>@{member.username}</p>
                          )}
                        </div>
                        {(isCreator || member.role === 'admin') && (
                          <span className="shrink-0 rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-amber-600 dark:text-amber-400">
                            {isCreator ? 'Creator' : 'Admin'}
                          </span>
                        )}
                        {activeGroupIsAdmin && !isMe && !isCreator && (
                          <button
                            type="button"
                            onClick={() => handleToggleGroupMemberRole(member)}
                            disabled={groupActionBusy}
                            className={`shrink-0 rounded-lg p-1.5 transition-all active:scale-95 disabled:opacity-60 ${(member.role || 'member') === 'admin' ? 'text-amber-600 hover:bg-amber-500/10 dark:text-amber-400' : (isLight ? 'text-slate-500 hover:bg-slate-100' : 'text-zinc-400 hover:bg-white/10')}`}
                            title={(member.role || 'member') === 'admin' ? 'Remove admin rights' : 'Make admin'}
                            aria-label={(member.role || 'member') === 'admin' ? 'Remove admin rights' : 'Make admin'}
                          >
                            {(member.role || 'member') === 'admin' ? (
                              <ShieldAlert className="h-4 w-4" />
                            ) : (
                              <ShieldCheck className="h-4 w-4" />
                            )}
                          </button>
                        )}
                        {canRemove && (
                          <button
                            type="button"
                            onClick={() => handleRemoveGroupMember(member)}
                            disabled={groupActionBusy}
                            className="shrink-0 rounded-lg p-1.5 text-rose-500 transition-all hover:bg-rose-500/10 active:scale-95 disabled:opacity-60"
                            title={`Remove ${member.name || member.username || 'member'}`}
                            aria-label={`Remove ${member.name || member.username || 'member'}`}
                          >
                            <X className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      ))(activeConversation || contactInfoPresence.data)}

      {/* ── ADD GROUP MEMBERS SHEET ── */}
      {addGroupMembersPresence.mounted && (activeConversation || addGroupMembersPresence.data)?.is_group && (
        <div
          onClick={() => setShowAddGroupMembers(false)}
          className={`fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs ${backdropMotionClass(addGroupMembersPresence.isClosing)} md:items-center md:bg-black/50 md:p-4`}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Add group members"
            onClick={(e) => e.stopPropagation()}
            ref={addGroupMembersDialogRef}
            tabIndex={-1}
            className={`flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[24px] border p-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] md:pb-4 shadow-2xl ${sheetModalMotionClass(addGroupMembersPresence.isClosing, 'md')} md:rounded-2xl ${isLight ? 'border-slate-200 bg-white text-slate-900' : 'border-white/[0.07] bg-[#0f1114] text-white'}`}
          >
            <SheetGrabHandle onDismiss={() => setShowAddGroupMembers(false)} />
            <div className={`mb-3 flex items-center justify-between border-b pb-2 ${isLight ? 'border-slate-200' : 'border-white/[0.07]'}`}>
              <h3 className="flex items-center gap-2 text-sm font-bold"><UserPlus className="h-4 w-4 text-amber-500" /> Add members</h3>
              <button type="button" onClick={() => setShowAddGroupMembers(false)} aria-label="Close add members" className="ui-icon-btn h-8 w-8"><X className="h-4 w-4" /></button>
            </div>
            <div className="custom-scrollbar min-h-0 flex-1 space-y-1.5 overflow-y-auto py-1">
              {addableGroupFriends.length === 0 ? (
                <p className={`px-2 py-6 text-center text-xs ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>All your friends are already in this group.</p>
              ) : addableGroupFriends.map((friend) => {
                const id = Number(friend.friend_id ?? friend.id)
                const selected = addGroupMemberIds.includes(id)
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setAddGroupMemberIds((prev) => (selected ? prev.filter((x) => x !== id) : [...prev, id]))}
                    className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${selected ? (isLight ? 'border-amber-300 bg-amber-50' : 'border-amber-500/40 bg-amber-500/10') : (isLight ? 'border-slate-200 bg-white hover:bg-slate-50' : 'border-white/[0.07] bg-[#14161a] hover:bg-white/[0.04]')}`}
                  >
                    <div className={`flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border text-xs font-bold ${isLight ? 'border-slate-200 bg-slate-100 text-slate-700' : 'border-white/10 bg-[#1a1d22] text-zinc-200'}`}>
                      <AvatarImage
                        src={friend.profile_image}
                        className="h-full w-full object-cover"
                        fallback={(friend.name || friend.username || 'U')[0]?.toUpperCase()}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold">{friend.name || friend.username || 'Friend'}</p>
                      {friend.username && <p className={`truncate text-[10px] font-mono ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>@{friend.username}</p>}
                    </div>
                    <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${selected ? 'border-amber-500 bg-amber-500 text-black' : isLight ? 'border-slate-300' : 'border-zinc-600'}`}>
                      {selected && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className={`mt-3 flex items-center justify-end gap-2 border-t pt-3 ${isLight ? 'border-slate-200' : 'border-white/[0.07]'}`}>
              <button type="button" onClick={() => setShowAddGroupMembers(false)} className={`rounded-xl px-3 py-2 text-xs font-bold ${isLight ? 'bg-slate-100 text-slate-700' : 'bg-white/[0.06] text-zinc-300'}`}>Cancel</button>
              <button
                type="button"
                onClick={handleAddGroupMembers}
                disabled={groupActionBusy || !addGroupMemberIds.length}
                className="rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-black disabled:opacity-60"
              >
                {groupActionBusy ? 'Adding…' : `Add ${addGroupMemberIds.length || ''}`.trim()}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── CREATE GROUP SHEET ── */}
      {createGroupPresence.mounted && (
        <div
          onClick={() => setShowCreateGroupModal(false)}
          className={`fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs ${backdropMotionClass(createGroupPresence.isClosing)} md:items-center md:bg-black/50 md:p-4`}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Create group"
            onClick={(e) => e.stopPropagation()}
            ref={createGroupDialogRef}
            tabIndex={-1}
            className={`flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[24px] border p-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] md:pb-4 shadow-2xl ${sheetModalMotionClass(createGroupPresence.isClosing, 'md')} md:rounded-2xl ${isLight ? 'border-slate-200 bg-white text-slate-900' : 'border-white/[0.07] bg-[#0f1114] text-white'}`}
          >
            <SheetGrabHandle onDismiss={() => setShowCreateGroupModal(false)} />
            <div className={`mb-3 flex items-center justify-between border-b pb-2 ${isLight ? 'border-slate-200' : 'border-white/[0.07]'}`}>
              <h3 className="flex items-center gap-2 text-sm font-bold"><Users className="h-4 w-4 text-amber-500" /> New group</h3>
              <button type="button" onClick={() => setShowCreateGroupModal(false)} aria-label="Close create group" className="ui-icon-btn h-8 w-8"><X className="h-4 w-4" /></button>
            </div>
            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="Group name"
              maxLength={80}
              className={`mb-3 w-full rounded-xl border px-3 py-2.5 text-sm font-semibold focus:outline-hidden focus:ring-2 ${isLight ? 'border-slate-200 bg-slate-50 text-slate-900 focus:ring-amber-400' : 'border-white/10 bg-[#18181b] text-zinc-100 focus:ring-yellow-500/30'}`}
            />
            <div className={`mb-1.5 text-[11px] font-black uppercase tracking-wider ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              Add friends · {newGroupMemberIds.length} selected
            </div>
            <div className="custom-scrollbar min-h-0 flex-1 space-y-1.5 overflow-y-auto py-1">
              {(friends || []).length === 0 ? (
                <p className={`px-2 py-6 text-center text-xs ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>Add friends first, then create a group with them.</p>
              ) : friends.map((friend) => {
                const id = Number(friend.friend_id ?? friend.id)
                const selected = newGroupMemberIds.includes(id)
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => toggleNewGroupMember(id)}
                    className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${selected ? (isLight ? 'border-amber-300 bg-amber-50' : 'border-amber-500/40 bg-amber-500/10') : (isLight ? 'border-slate-200 bg-white hover:bg-slate-50' : 'border-white/[0.07] bg-[#14161a] hover:bg-white/[0.04]')}`}
                  >
                    <div className={`flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border text-xs font-bold ${isLight ? 'border-slate-200 bg-slate-100 text-slate-700' : 'border-white/10 bg-[#1a1d22] text-zinc-200'}`}>
                      <AvatarImage
                        src={friend.profile_image}
                        className="h-full w-full object-cover"
                        fallback={(friend.name || friend.username || 'U')[0]?.toUpperCase()}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold">{friend.name || friend.username || 'Friend'}</p>
                      {friend.username && <p className={`truncate text-[10px] font-mono ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>@{friend.username}</p>}
                    </div>
                    <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${selected ? 'border-amber-500 bg-amber-500 text-black' : isLight ? 'border-slate-300' : 'border-zinc-600'}`}>
                      {selected && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className={`mt-3 flex items-center justify-end gap-2 border-t pt-3 ${isLight ? 'border-slate-200' : 'border-white/[0.07]'}`}>
              <button type="button" onClick={() => setShowCreateGroupModal(false)} className={`rounded-xl px-3 py-2 text-xs font-bold ${isLight ? 'bg-slate-100 text-slate-700' : 'bg-white/[0.06] text-zinc-300'}`}>Cancel</button>
              <button
                type="button"
                onClick={handleCreateGroup}
                disabled={creatingGroup || newGroupName.trim().length < 2 || !newGroupMemberIds.length}
                className="rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-black disabled:opacity-60"
              >
                {creatingGroup ? 'Creating…' : 'Create group'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── CONTACT PROFILE & SECURITY MODAL (Telegram / WhatsApp Luxury Standard) ── */}
      {contactInfoPresence.mounted && (activeConversation || contactInfoPresence.data) && !(activeConversation || contactInfoPresence.data)?.is_group && ((activeConversation) => (
        <div
          onClick={() => setShowContactInfoModal(false)}
          className={`fixed inset-0 bg-black/70 md:bg-black/40 backdrop-blur-xs z-50 flex items-end md:items-stretch justify-center md:justify-end p-0 ${backdropMotionClass(contactInfoPresence.isClosing)}`}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Contact profile"
            onClick={(e) => e.stopPropagation()}
            ref={contactDialogRef}
            tabIndex={-1}
            className={`w-full max-w-md md:max-w-[420px] lg:max-w-[450px] md:h-full max-h-[92dvh] md:max-h-full rounded-t-[24px] md:rounded-none md:rounded-l-3xl border-t md:border-t-0 md:border-l shadow-2xl overflow-hidden ${drawerMotionClass(contactInfoPresence.isClosing, 'md')} flex flex-col jdlx-privacy-sensitive ${
              isLight ? 'bg-white border-slate-200 text-slate-900 shadow-slate-400/30' : 'bg-[#0f1114] border-white/[0.07] text-white shadow-black/90'
            }`}
          >
            {/* Top Sheet Grab Handle & Header */}
            <div className="relative pt-3 pb-2 px-5 sm:px-6 bg-gradient-to-b from-amber-500/10 via-yellow-500/5 to-transparent shrink-0">
              <SheetGrabHandle onDismiss={() => setShowContactInfoModal(false)} />
              <div className="flex items-center justify-between mt-1">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-black uppercase tracking-wider text-amber-500 flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5" />
                    Contact Info
                  </span>
                  {screenSecurity && (
                    <span className="px-1.5 py-0.2 rounded-full text-[8.5px] font-bold uppercase tracking-wider bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 flex items-center gap-1">
                      <Lock className="w-2.5 h-2.5" />
                      <span>Protected</span>
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      const el = document.getElementById('contact-chat-settings-section')
                      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    }}
                    className={`p-1.5 rounded-full border transition-all cursor-pointer ${
                      isLight 
                        ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200' 
                        : 'bg-[#1a1a20] hover:bg-[#25252c] text-zinc-300 border-[#2f2f38]'
                    }`}
                    title="Friend & Chat Settings"
                    aria-label="Friend and chat settings"
                  >
                    <Settings className="w-4 h-4 text-amber-500" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setShowContactInfoModal(false)
                    }}
                    className={`p-1.5 rounded-full border transition-all cursor-pointer ${
                      isLight 
                        ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200' 
                        : 'bg-[#1a1a20] hover:bg-[#25252c] text-zinc-300 border-[#2f2f38]'
                    }`}
                    title="Close (Esc)"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* Scrollable Content */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-6 py-2 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] sm:pb-6 space-y-4 custom-scrollbar">
              {/* Avatar & Contact Details (Item 3.3: Luxury Avatar & Ambient Glow) */}
              <div className="flex flex-col items-center text-center pt-2 pb-1">
                <div 
                  onClick={() => {
                    if (activeConversation.contact_avatar) {
                      triggerHaptic('light')
                      openLightbox(
                        resolveMediaUrl(activeConversation.contact_avatar),
                        [{
                          url: resolveMediaUrl(activeConversation.contact_avatar),
                          id: 'contact-avatar',
                          caption: '',
                          sender_name: getContactDisplayName(activeConversation),
                          subtitle: activeConversation.contact_username ? `@${activeConversation.contact_username}` : '',
                          title: 'Profile Photo',
                          is_avatar: true
                        }]
                      )
                    }
                  }}
                  className={`relative group cursor-pointer ${activeConversation.contact_avatar ? 'hover:scale-[1.03] active:scale-95' : ''} transition-all duration-300`}
                  title={activeConversation.contact_avatar ? "Click to view full photo" : ""}
                >
                  {/* Multi-layered Ambient Glow Aura */}
                  <div 
                    className={`absolute -inset-3 sm:-inset-4 rounded-[42px] blur-2xl pointer-events-none -z-10 animate-ambient-glow transition-all duration-700 ${
                      peerTyping
                        ? 'bg-gradient-to-tr from-amber-500/40 via-yellow-400/40 to-amber-600/30'
                        : isContactOnline
                          ? 'bg-gradient-to-tr from-emerald-500/35 via-yellow-400/30 to-amber-500/25'
                          : isLight
                            ? 'bg-gradient-to-tr from-amber-400/20 to-yellow-300/25'
                            : 'bg-gradient-to-tr from-yellow-500/15 via-amber-500/10 to-transparent'
                    }`} 
                  />

                  {/* Luxury Squircle Bezel with Gold Gradient Rim */}
                  <div className={`p-1 rounded-[34px] bg-gradient-to-tr transition-all duration-300 shadow-2xl ${
                    peerTyping
                      ? 'from-amber-400 via-yellow-400 to-amber-600 shadow-amber-500/20'
                      : isContactOnline
                        ? 'from-[#facc15] via-emerald-400/70 to-[#eab308] shadow-emerald-500/15'
                        : isLight
                          ? 'from-amber-200 via-amber-300 to-amber-400 shadow-amber-500/20'
                          : 'from-yellow-500/40 via-amber-500/20 to-[#27272a] shadow-yellow-500/15'
                  }`}>
                    <div className={`w-24 h-24 sm:w-28 sm:h-28 rounded-[30px] flex items-center justify-center font-black text-3xl border overflow-hidden relative shadow-inner ${
                      isLight 
                        ? 'bg-gradient-to-tr from-amber-100 to-amber-200 text-amber-800 border-white/80' 
                        : 'bg-gradient-to-tr from-[#1a1a20] to-[#121215] text-[#facc15] border-white/10'
                    }`}>
                      <AvatarImage
                        src={activeConversation.contact_avatar}
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105 jdlx-protected-image"
                        fallback={getContactDisplayName(activeConversation)?.[0]?.toUpperCase() || 'U'}
                        {...protectedMediaProps}
                      />
                    </div>
                  </div>

                  {/* Online / Typing Glowing Pulse Beacon Badge */}
                  {peerTyping ? (
                    <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center pointer-events-none z-10" title="Typing a message…">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                      <span className="relative inline-flex h-5 w-5 rounded-full bg-amber-500 border-2 border-white dark:border-[#121215] shadow-md items-center justify-center text-black">
                        <PenLine className="w-2.5 h-2.5 stroke-[2.5]" />
                      </span>
                    </span>
                  ) : isContactOnline ? (
                    <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center pointer-events-none z-10" title="Online now">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex h-4.5 w-4.5 rounded-full bg-emerald-500 border-2 border-white dark:border-[#121215] shadow-md presence-beacon ring-2 ring-emerald-500/30" />
                    </span>
                  ) : null}

                  {/* Hover Fullscreen Overlay Hint */}
                  {activeConversation.contact_avatar && (
                    <span className="absolute inset-1 rounded-[30px] bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white text-xs font-bold transition-opacity backdrop-blur-[1px]">
                      <Maximize2 className="w-6 h-6 text-white drop-shadow-md transition-transform duration-200 group-hover:scale-110" />
                    </span>
                  )}
                </div>

                <div className="mt-3.5 space-y-1.5 w-full">
                  {/* Custom Nickname Editor / Display (Item 2.5) */}
                  {isEditingNickname ? (
                    <div className="flex items-center justify-center gap-1.5 px-2 max-w-sm mx-auto">
                      <div className="relative flex-1">
                        <input
                          type="text"
                          value={nicknameDraft}
                          onChange={(e) => setNicknameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              triggerHaptic('light')
                              saveContactCustomData(activeConversation, { nickname: nicknameDraft.trim() })
                              setIsEditingNickname(false)
                              toast.success(nicknameDraft.trim() ? 'Custom name saved on this device!' : 'Name reset to original')
                            } else if (e.key === 'Escape') {
                              setIsEditingNickname(false)
                              setNicknameDraft(getContactCustomNickname(activeConversation))
                            }
                          }}
                          placeholder={`Custom name for ${activeConversation.contact_name || 'friend'}…`}
                          autoFocus
                          maxLength={32}
                          className={`w-full px-3 py-1.5 text-xs sm:text-sm font-bold rounded-xl border focus:outline-hidden focus:ring-2 transition-all ${
                            isLight
                              ? 'bg-white border-amber-300 text-slate-900 focus:ring-amber-400'
                              : 'bg-[#18181b] border-yellow-500/40 text-zinc-100 focus:ring-yellow-500/30'
                          }`}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          saveContactCustomData(activeConversation, { nickname: nicknameDraft.trim() })
                          setIsEditingNickname(false)
                          toast.success(nicknameDraft.trim() ? 'Custom name saved on this device!' : 'Name reset to original')
                        }}
                        className="p-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold transition cursor-pointer shadow-xs shrink-0"
                        title="Save custom name"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          setIsEditingNickname(false)
                          setNicknameDraft(getContactCustomNickname(activeConversation))
                        }}
                        className={`p-1.5 rounded-xl border transition cursor-pointer shrink-0 ${
                          isLight ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700' : 'bg-zinc-800 hover:bg-zinc-700 border-zinc-700 text-zinc-300'
                        }`}
                        title="Cancel"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center">
                      <div className="flex items-center justify-center gap-2">
                        <h3 
                          onClick={() => {
                            triggerHaptic('light')
                            setNicknameDraft(getContactCustomNickname(activeConversation) || activeConversation.contact_name || '')
                            setIsEditingNickname(true)
                          }}
                          className="text-lg sm:text-xl font-black tracking-tight cursor-pointer hover:opacity-85 transition-opacity"
                          title="Click to edit name on this device"
                        >
                          {getContactDisplayName(activeConversation)}
                        </h3>
                        {activeVerificationState === 'changed' ? (
                          <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0" title="Security Key Changed — Re-verify" />
                        ) : activeVerificationState === 'verified' ? (
                          <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0" title="Security Code Verified" />
                        ) : (
                          <ShieldCheck className={`w-5 h-5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} title="Verified JDLX Contact" />
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setNicknameDraft(getContactCustomNickname(activeConversation) || activeConversation.contact_name || '')
                            setIsEditingNickname(true)
                          }}
                          className={`p-1.5 rounded-xl border transition-all cursor-pointer shadow-xs active:scale-95 ${
                            isLight 
                              ? 'bg-amber-50 hover:bg-amber-100 border-amber-200 text-amber-800' 
                              : 'bg-yellow-500/10 hover:bg-yellow-500/20 border-yellow-500/30 text-[#facc15]'
                          }`}
                          title={getContactCustomNickname(activeConversation) ? "Edit custom nickname" : "Set custom name on this device"}
                          aria-label="Edit contact name"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* If custom nickname is set, show original contact name below */}
                      {getContactCustomNickname(activeConversation) && (
                        <div className="flex items-center gap-1 pt-0.5 text-[11px] font-semibold opacity-65">
                          <Tag className="w-3 h-3 text-amber-500" />
                          <span>Original: {activeConversation.contact_name}</span>
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light')
                              saveContactCustomData(activeConversation, { nickname: '' })
                              setNicknameDraft('')
                              toast.success('Nickname reset to original name')
                            }}
                            className="text-[10px] text-rose-500 hover:underline ml-1 cursor-pointer font-bold"
                            title="Reset to original name"
                          >
                            (Reset)
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Copyable @username pill with micro-interaction (Item 3.3) */}
                  <div>
                    <button
                      type="button"
                      onClick={async () => {
                        triggerHaptic('light')
                        const username = activeConversation.contact_username
                        if (!username) {
                          toast.error('This contact has no username set')
                          return
                        }
                        const handle = `@${username}`
                        const copied = await copyTextToClipboard(handle)
                        if (copied) {
                          setCopiedUsername(true)
                          toast.success('Username copied to clipboard!')
                          setTimeout(() => setCopiedUsername(false), 2000)
                        } else {
                          toast.error('Could not copy username')
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.2 rounded-full text-xs font-mono font-bold border transition-all duration-200 active:scale-95 cursor-pointer shadow-xs ${
                        copiedUsername
                          ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/40 ring-2 ring-emerald-400/20'
                          : isLight 
                            ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100' 
                            : 'bg-yellow-500/10 text-[#facc15] border-yellow-500/30 hover:bg-yellow-500/20'
                      }`}
                      title="Click to copy handle"
                    >
                      {activeConversation.contact_username ? (
                        <>
                          <span>@{activeConversation.contact_username}</span>
                          {copiedUsername ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-500 animate-in zoom-in duration-200" />
                              <span className="text-[10px] font-sans font-black text-emerald-500 tracking-tight">Copied!</span>
                            </>
                          ) : (
                            <Copy className="w-3 h-3 opacity-60" />
                          )}
                        </>
                      ) : (
                        <span className="text-rose-400">No username</span>
                      )}
                    </button>
                  </div>

                  {/* Live Status Indicator Badge (Item 3.3) */}
                  <div className="flex items-center justify-center pt-0.5">
                    <div className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold border transition-all shadow-xs ${
                      peerTyping
                        ? 'bg-amber-500/15 text-amber-500 border-amber-500/30 ring-2 ring-amber-400/20 animate-pulse'
                        : isContactOnline
                          ? isLight
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 shadow-emerald-500/5'
                            : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30 shadow-emerald-500/10'
                          : isLight
                            ? 'bg-slate-100 text-slate-500 border-slate-200'
                            : 'bg-[#18181b] text-zinc-400 border-white/[0.07]'
                    }`}>
                      <span className="relative flex h-2 w-2 shrink-0">
                        {isContactOnline && !peerTyping && (
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                        )}
                        {peerTyping && (
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                        )}
                        <span className={`relative inline-flex rounded-full h-2 w-2 ${
                          peerTyping ? 'bg-amber-400' : isContactOnline ? 'bg-emerald-500' : 'bg-zinc-400 opacity-60'
                        }`} />
                      </span>
                      <span className="tracking-tight">
                        {peerTyping ? 'typing a message…' : (isContactOnline ? 'Active now' : 'Offline')}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Quick Action Tiles (Telegram & WhatsApp Style: Audio, Video, Search, Mute) */}
              <div className="grid grid-cols-4 gap-2 sm:gap-2.5 pt-1">
                {/* 1. Voice Call */}
                <button
                  type="button"
                  onClick={() => {
                    setShowContactInfoModal(false)
                    startCall('voice')
                  }}
                  disabled={callStarting || Boolean(activeCall?.state === 'ringing' || activeCall?.state === 'active')}
                  className={`p-2.5 sm:p-3 rounded-2xl border flex flex-col items-center gap-1.5 transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-95 cursor-pointer group shadow-xs ${
                    isLight 
                      ? 'bg-slate-50/90 hover:bg-slate-100/90 border-slate-200/90 text-slate-800 hover:shadow-md' 
                      : 'bg-[#16161a] hover:bg-[#1e1e24] border-[#26262c] hover:border-[#383842] text-zinc-200 hover:shadow-black/40'
                  }`}
                  title="Voice call"
                >
                  <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-amber-500/15 text-amber-500 dark:text-[#facc15] border border-amber-500/25 group-hover:border-amber-400/50 flex items-center justify-center shadow-xs transition-transform duration-200 group-hover:scale-105">
                    <Phone className="w-5 h-5" />
                  </div>
                  <div className="flex flex-col items-center leading-tight">
                    <span className="text-[11px] font-bold">Audio</span>
                    <span className="text-[9px] font-medium opacity-50">Call</span>
                  </div>
                </button>

                {/* 2. Video Call */}
                <button
                  type="button"
                  onClick={() => {
                    setShowContactInfoModal(false)
                    startCall('video')
                  }}
                  disabled={callStarting || Boolean(activeCall?.state === 'ringing' || activeCall?.state === 'active')}
                  className={`p-2.5 sm:p-3 rounded-2xl border flex flex-col items-center gap-1.5 transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-95 cursor-pointer group shadow-xs ${
                    isLight 
                      ? 'bg-slate-50/90 hover:bg-slate-100/90 border-slate-200/90 text-slate-800 hover:shadow-md' 
                      : 'bg-[#16161a] hover:bg-[#1e1e24] border-[#26262c] hover:border-[#383842] text-zinc-200 hover:shadow-black/40'
                  }`}
                  title="Video call"
                >
                  <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-amber-500/15 text-amber-500 dark:text-[#facc15] border border-amber-500/25 group-hover:border-amber-400/50 flex items-center justify-center shadow-xs transition-transform duration-200 group-hover:scale-105">
                    <Video className="w-5 h-5" />
                  </div>
                  <div className="flex flex-col items-center leading-tight">
                    <span className="text-[11px] font-bold">Video</span>
                    <span className="text-[9px] font-medium opacity-50">Call</span>
                  </div>
                </button>

                {/* 3. Search in Conversation */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowContactInfoModal(false)
                    setIsSearchingChat(true)
                    setTimeout(() => chatSearchInputRef.current?.focus(), 120)
                  }}
                  className={`p-2.5 sm:p-3 rounded-2xl border flex flex-col items-center gap-1.5 transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-95 cursor-pointer group shadow-xs ${
                    isLight 
                      ? 'bg-slate-50/90 hover:bg-slate-100/90 border-slate-200/90 text-slate-800 hover:shadow-md' 
                      : 'bg-[#16161a] hover:bg-[#1e1e24] border-[#26262c] hover:border-[#383842] text-zinc-200 hover:shadow-black/40'
                  }`}
                  title="Search in conversation"
                >
                  <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-amber-500/15 text-amber-500 dark:text-[#facc15] border border-amber-500/25 group-hover:border-amber-400/50 flex items-center justify-center shadow-xs transition-transform duration-200 group-hover:scale-105">
                    <Search className="w-5 h-5" />
                  </div>
                  <div className="flex flex-col items-center leading-tight">
                    <span className="text-[11px] font-bold">Search</span>
                    <span className="text-[9px] font-medium opacity-50">Chat</span>
                  </div>
                </button>

                {/* 4. Mute Notifications */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowMuteModal(true)
                  }}
                  className={`p-2.5 sm:p-3 rounded-2xl border flex flex-col items-center gap-1.5 transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-95 cursor-pointer group shadow-xs ${
                    isRoomMuted(activeRoomId)
                      ? isLight
                        ? 'bg-amber-50/90 hover:bg-amber-100/90 border-amber-300 text-amber-900 hover:shadow-md shadow-amber-500/5'
                        : 'bg-yellow-500/10 hover:bg-yellow-500/20 border-yellow-500/35 text-amber-300 hover:shadow-black/40 shadow-yellow-500/10'
                      : isLight 
                        ? 'bg-slate-50/90 hover:bg-slate-100/90 border-slate-200/90 text-slate-800 hover:shadow-md' 
                        : 'bg-[#16161a] hover:bg-[#1e1e24] border-[#26262c] hover:border-[#383842] text-zinc-200 hover:shadow-black/40'
                  }`}
                  title={isRoomMuted(activeRoomId) ? `Muted (${getMuteRemainingLabel(activeRoomId)}) - Tap to change or unmute` : "Mute Notifications"}
                >
                  <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-2xl flex items-center justify-center shadow-xs transition-transform duration-200 group-hover:scale-105 border ${
                    isRoomMuted(activeRoomId)
                      ? 'bg-amber-500/20 text-[#facc15] border-yellow-500/40 ring-1 ring-yellow-500/30'
                      : 'bg-emerald-500/15 text-emerald-500 border-emerald-500/25 group-hover:border-emerald-400/50'
                  }`}>
                    {isRoomMuted(activeRoomId) ? (
                      <VolumeX className="w-5 h-5 text-amber-500 dark:text-[#facc15]" />
                    ) : (
                      <Volume2 className="w-5 h-5 text-emerald-500" />
                    )}
                  </div>
                  <div className="flex flex-col items-center leading-tight">
                    <span className="text-[11px] font-bold">
                      {isRoomMuted(activeRoomId) ? 'Muted' : 'Mute'}
                    </span>
                    <span className={`text-[9px] font-bold font-mono px-1 rounded-full ${
                      isRoomMuted(activeRoomId) 
                        ? 'bg-amber-500/20 text-[#facc15]' 
                        : 'text-emerald-500 opacity-80'
                    }`}>
                      {isRoomMuted(activeRoomId) ? getMuteRemainingLabel(activeRoomId) : 'Alerts'}
                    </span>
                  </div>
                </button>
              </div>

              {/* Secondary Action Tiles: Starred Messages & Share Contact */}
              <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                {/* Starred Messages */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowStarredModal(true)
                  }}
                  className={`p-2.5 sm:p-3 rounded-2xl border flex items-center justify-center gap-3 transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-95 cursor-pointer group shadow-xs ${
                    activeRoomStarredMessages.length > 0
                      ? isLight
                        ? 'bg-amber-50/90 hover:bg-amber-100/90 border-amber-300 text-amber-900 hover:shadow-md'
                        : 'bg-yellow-500/10 hover:bg-yellow-500/20 border-yellow-500/35 text-amber-300 hover:shadow-black/40 shadow-yellow-500/10'
                      : isLight 
                        ? 'bg-slate-50/90 hover:bg-slate-100/90 border-slate-200/90 text-slate-800 hover:shadow-md' 
                        : 'bg-[#16161a] hover:bg-[#1e1e24] border-[#26262c] hover:border-[#383842] text-zinc-200 hover:shadow-black/40'
                  }`}
                  title={activeRoomStarredMessages.length > 0 ? `${activeRoomStarredMessages.length} Starred Messages` : "Starred Messages"}
                >
                  <div className="relative">
                    <div className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shadow-xs transition-transform duration-200 group-hover:scale-105 border ${
                      activeRoomStarredMessages.length > 0
                        ? 'bg-yellow-500/20 text-[#facc15] border-yellow-500/40'
                        : 'bg-amber-500/15 text-amber-500 border-amber-500/25 group-hover:border-amber-400/50'
                    }`}>
                      <Star className={`w-4 h-4 sm:w-5 sm:h-5 ${activeRoomStarredMessages.length > 0 ? 'text-amber-400 fill-amber-400' : 'text-amber-500'}`} />
                    </div>
                    {activeRoomStarredMessages.length > 0 && (
                      <span className="absolute -top-1 -right-1 px-1.5 py-0.2 min-w-[16px] text-[9px] font-mono font-black rounded-full bg-amber-500 text-black leading-none flex items-center justify-center shadow-xs">
                        {activeRoomStarredMessages.length}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-col items-start leading-tight">
                    <span className="text-[11px] font-bold">Starred Messages</span>
                    <span className="text-[9px] font-mono opacity-60">
                      {activeRoomStarredMessages.length > 0 ? `${activeRoomStarredMessages.length} saved` : 'Saved in this chat'}
                    </span>
                  </div>
                </button>

                {/* Share Contact Card */}
                <button
                  type="button"
                  onClick={handleShareContact}
                  className={`p-2.5 sm:p-3 rounded-2xl border flex items-center justify-center gap-3 transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-95 cursor-pointer group shadow-xs ${
                    sharedContactCard
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                      : isLight 
                        ? 'bg-slate-50/90 hover:bg-slate-100/90 border-slate-200/90 text-slate-800 hover:shadow-md' 
                        : 'bg-[#16161a] hover:bg-[#1e1e24] border-[#26262c] hover:border-[#383842] text-zinc-200 hover:shadow-black/40'
                  }`}
                  title="Share contact card / link"
                >
                  <div className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shadow-xs transition-transform duration-200 group-hover:scale-105 border ${
                    sharedContactCard
                      ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40 ring-1 ring-emerald-400/30'
                      : 'bg-sky-500/15 text-sky-400 border-sky-500/25 group-hover:border-sky-400/50'
                  }`}>
                    {sharedContactCard ? (
                      <Check className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-400 animate-in zoom-in duration-200" />
                    ) : (
                      <Share2 className="w-4 h-4 sm:w-5 sm:h-5 text-sky-400" />
                    )}
                  </div>
                  <div className="flex flex-col items-start leading-tight">
                    <span className="text-[11px] font-bold">
                      {sharedContactCard ? 'Shared!' : 'Share Contact'}
                    </span>
                    <span className={`text-[9px] font-medium ${sharedContactCard ? 'text-emerald-400 font-bold' : 'opacity-50'}`}>
                      {sharedContactCard ? 'Copied to clipboard' : 'Send contact link'}
                    </span>
                  </div>
                </button>
              </div>

              {/* About / Bio Status Card */}
              <div className={`p-4 rounded-2xl border space-y-1.5 ${
                isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
              }`}>
                <span className="text-[10px] font-black uppercase tracking-wider text-amber-500 block">
                  About &amp; Status
                </span>
                <p className="text-xs font-medium leading-relaxed">
                  {activeConversation.contact_bio || activeConversation.other_user?.bio || "Hey there! I am using JDLX Chat"}
                </p>
              </div>

              {/* ── PRIVATE CONTACT NOTE CARD (Item 2.5: Only You Can See This) ── */}
              <div className={`p-3.5 rounded-2xl border space-y-2 transition-all shadow-xs ${
                isLight 
                  ? 'bg-amber-50/50 border-amber-200 text-amber-950' 
                  : 'bg-[#18181b] border-white/[0.07] text-zinc-200'
              }`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <StickyNote className="w-3.5 h-3.5 text-amber-500" />
                    <span className="text-[10px] font-black uppercase tracking-wider text-amber-500">
                      Private Note
                    </span>
                    <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded-full border flex items-center gap-0.5 ${
                      isLight ? 'bg-amber-100 text-amber-800 border-amber-200' : 'bg-yellow-500/10 text-[#facc15] border-yellow-500/25'
                    }`}>
                      <Lock className="w-2.5 h-2.5" />
                      Only you
                    </span>
                  </div>

                  {!isEditingNote && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light')
                        setNoteDraft(getContactPrivateNote(activeConversation))
                        setIsEditingNote(true)
                      }}
                      className={`text-[11px] font-bold px-2 py-0.5 rounded-lg flex items-center gap-1 transition cursor-pointer ${
                        isLight 
                          ? 'hover:bg-amber-100 text-amber-800' 
                          : 'hover:bg-yellow-500/20 text-[#facc15]'
                      }`}
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>{getContactPrivateNote(activeConversation) ? 'Edit' : 'Add Note'}</span>
                    </button>
                  )}
                </div>

                {isEditingNote ? (
                  <div className="space-y-2 pt-0.5">
                    <textarea
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      placeholder="Add private notes (e.g. Senior dev, met at meetup, birthday Nov 20, prefers calls)..."
                      rows={3}
                      maxLength={500}
                      autoFocus
                      className={`w-full p-2.5 rounded-xl text-xs font-medium border resize-none focus:outline-hidden focus:ring-2 transition-all leading-relaxed ${
                        isLight
                          ? 'bg-white border-amber-300 text-slate-900 focus:ring-amber-400 placeholder:text-slate-400'
                          : 'bg-[#121214] border-yellow-500/30 text-zinc-100 focus:ring-yellow-500/30 placeholder:text-zinc-500'
                      }`}
                    />
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-mono opacity-50">
                        {noteDraft.length} / 500
                      </span>
                      <div className="flex items-center gap-1.5">
                        {getContactPrivateNote(activeConversation) && (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('medium')
                              saveContactCustomData(activeConversation, { note: '' })
                              setNoteDraft('')
                              setIsEditingNote(false)
                              toast.success('Private note deleted')
                            }}
                            className="px-2 py-1 rounded-lg text-xs font-bold text-rose-500 hover:bg-rose-500/10 transition cursor-pointer"
                          >
                            Delete
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setIsEditingNote(false)
                            setNoteDraft(getContactPrivateNote(activeConversation))
                          }}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                            isLight ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700' : 'bg-zinc-800 hover:bg-zinc-700 border-zinc-700 text-zinc-300'
                          }`}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            saveContactCustomData(activeConversation, { note: noteDraft.trim() })
                            setIsEditingNote(false)
                            toast.success(noteDraft.trim() ? 'Private note saved!' : 'Private note cleared')
                          }}
                          className="px-3 py-1 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-600 text-black transition cursor-pointer shadow-xs"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div>
                    {getContactPrivateNote(activeConversation) ? (
                      <div className="space-y-1">
                        <p className="text-xs leading-relaxed whitespace-pre-wrap font-medium">
                          {getContactPrivateNote(activeConversation)}
                        </p>
                        {contactCustomData[getContactKey(activeConversation)]?.updatedAt && (
                          <span className="text-[9.5px] font-mono opacity-40 block">
                            Last edited {formatTime(contactCustomData[getContactKey(activeConversation)].updatedAt)}
                          </span>
                        )}
                      </div>
                    ) : (
                      <p 
                        onClick={() => {
                          triggerHaptic('light')
                          setNoteDraft('')
                          setIsEditingNote(true)
                        }}
                        className="text-xs italic opacity-50 cursor-pointer hover:opacity-80 transition py-0.5"
                      >
                        Tap to add a private note or reminder about this person…
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* ── DEDICATED FRIEND & CHAT SETTINGS HUB ── */}
              <div id="contact-chat-settings-section" className="space-y-3 pt-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[10px] font-black uppercase tracking-wider text-amber-500 flex items-center gap-1.5">
                    <Sliders className="w-3.5 h-3.5" />
                    Friend &amp; Chat Settings
                  </span>
                  <span className="text-[9.5px] font-mono opacity-50">Saved for this friend</span>
                </div>

                {/* ── DISAPPEARING MESSAGES CARD (Timers) ── */}
                <div 
                  className={`p-3.5 rounded-2xl border transition-all shadow-xs space-y-2.5 ${
                    currentDisappearingMode !== 'off'
                      ? isLight 
                        ? 'bg-amber-50/90 border-amber-300 text-amber-950 shadow-amber-500/10' 
                        : 'bg-yellow-500/10 border-yellow-500/30 text-amber-200 shadow-yellow-500/10'
                      : isLight
                        ? 'bg-slate-50 border-slate-200 text-slate-800'
                        : 'bg-[#18181b] border-white/[0.07] text-zinc-200'
                  }`}
                >
                  <div 
                    onClick={() => {
                      triggerHaptic('light')
                      setDisappearingModalContact(activeConversation)
                      setShowDisappearingModal(true)
                    }}
                    className="flex items-center justify-between gap-3 cursor-pointer group"
                    title="Configure disappearing messages timer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                        currentDisappearingMode !== 'off'
                          ? 'bg-yellow-500/20 text-[#facc15] border-yellow-500/40'
                          : isLight ? 'bg-slate-200/80 text-slate-600 border-slate-300' : 'bg-white/10 text-zinc-400 border-white/10'
                      }`}>
                        <Timer className="w-4.5 h-4.5" />
                      </div>
                      <div className="min-w-0">
                        <span className="text-xs font-bold block truncate">
                          Auto-Delete Messages
                        </span>
                        <span className="text-[11px] opacity-70 block truncate">
                          {currentDisappearingMode === 'off'
                            ? 'Off (Messages kept indefinitely)'
                            : `Expires in ${currentDisappearingMode}`}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                        currentDisappearingMode !== 'off'
                          ? 'bg-yellow-500/20 text-[#facc15] border-yellow-500/30'
                          : 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20'
                      }`}>
                        {currentDisappearingMode === 'off' ? 'Off' : currentDisappearingMode}
                      </span>
                      <ChevronRight className="w-4 h-4 opacity-50 group-hover:translate-x-0.5 transition-transform" />
                    </div>
                  </div>

                  {/* 4 One-Tap Direct Selectors */}
                  <div className="grid grid-cols-4 gap-1.5 pt-1 border-t border-amber-500/10">
                    {[
                      { id: 'off', label: 'Off', Icon: CircleOff },
                      { id: '5m', label: '5 Min', Icon: Timer },
                      { id: '1h', label: '1 Hour', Icon: Clock },
                      { id: '24h', label: '24 Hours', Icon: Hourglass },
                    ].map((chip) => {
                      const isCur = currentDisappearingMode === chip.id
                      const ChipIcon = chip.Icon
                      return (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setRoomDisappearingMode(activeConversation, chip.id)
                          }}
                          className={`py-1.5 px-1 rounded-xl text-[10.5px] font-bold flex flex-col items-center justify-center gap-1 border transition-all cursor-pointer ${
                            isCur
                              ? isLight
                                ? 'bg-amber-100 border-amber-400 text-amber-950 font-black shadow-xs ring-1 ring-amber-400/40'
                                : 'bg-yellow-500/25 border-yellow-500/60 text-[#facc15] font-black shadow-xs ring-1 ring-yellow-500/40'
                              : isLight
                                ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700'
                                : 'bg-[#141417] hover:bg-[#1f1f24] border-[#2b2b32] text-zinc-300'
                          }`}
                        >
                          <ChipIcon className="w-3.5 h-3.5 shrink-0 stroke-[2]" />
                          <span className="truncate w-full text-center leading-tight">{chip.label}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* ── CHAT WALLPAPER & THEME CARD (Item 2.7) ── */}
                <div 
                  onClick={() => {
                    triggerHaptic('light')
                    setShowWallpaperModal(true)
                  }}
                  className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer hover:scale-[1.01] active:scale-[0.99] transition-all shadow-xs ${
                    getContactWallpaper(activeConversation) !== 'default'
                      ? isLight 
                        ? 'bg-amber-50/90 border-amber-300 text-amber-950 shadow-amber-500/10' 
                        : 'bg-yellow-500/10 border-yellow-500/30 text-amber-200 shadow-yellow-500/10'
                      : isLight
                        ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
                        : 'bg-[#18181b] hover:bg-[#202026] border-white/[0.07] text-zinc-200'
                  }`}
                  title="Change chat wallpaper & theme"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                      getContactWallpaper(activeConversation) !== 'default'
                        ? 'bg-amber-500/20 text-[#facc15] border-yellow-500/40 shadow-xs'
                        : isLight ? 'bg-slate-200/80 text-slate-600 border-slate-300' : 'bg-white/10 text-zinc-400 border-white/10'
                    }`}>
                      <Palette className="w-4.5 h-4.5 text-amber-500" />
                    </div>
                    <div className="min-w-0">
                      <span className="text-xs font-bold block truncate">
                        Chat Wallpaper &amp; Theme
                      </span>
                      <span className="text-[11px] opacity-70 block truncate">
                        {CHAT_WALLPAPER_PRESETS.find((p) => p.id === getContactWallpaper(activeConversation))?.label || 'Default Theme'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                      getContactWallpaper(activeConversation) !== 'default'
                        ? 'bg-yellow-500/20 text-[#facc15] border-yellow-500/30'
                        : 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20'
                    }`}>
                      {CHAT_WALLPAPER_PRESETS.find((p) => p.id === getContactWallpaper(activeConversation))?.label || 'Default'}
                    </span>
                    <ChevronRight className="w-4 h-4 opacity-50" />
                  </div>
                </div>

                {/* ── NOTIFICATIONS & MUTE CARD ── */}
                <div 
                  onClick={() => {
                    triggerHaptic('light')
                    setShowMuteModal(true)
                  }}
                  className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer hover:scale-[1.01] active:scale-[0.99] transition-all shadow-xs ${
                    isRoomMuted(activeRoomId)
                      ? isLight 
                        ? 'bg-amber-50/90 border-amber-300 text-amber-950 shadow-amber-500/10' 
                        : 'bg-yellow-500/10 border-yellow-500/30 text-amber-200 shadow-yellow-500/10'
                      : isLight
                        ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
                        : 'bg-[#18181b] hover:bg-[#202026] border-white/[0.07] text-zinc-200'
                  }`}
                  title="Configure notification sounds & mute"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                      isRoomMuted(activeRoomId)
                        ? 'bg-amber-500/20 text-[#facc15] border-yellow-500/40 ring-1 ring-yellow-500/30'
                        : 'bg-emerald-500/15 text-emerald-500 border-emerald-500/25'
                    }`}>
                      {isRoomMuted(activeRoomId) ? (
                        <VolumeX className="w-4.5 h-4.5 text-amber-500 dark:text-[#facc15]" />
                      ) : (
                        <Volume2 className="w-4.5 h-4.5 text-emerald-500" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <span className="text-xs font-bold block truncate">
                        Notifications &amp; Sound Alerts
                      </span>
                      <span className="text-[11px] opacity-70 block truncate">
                        {isRoomMuted(activeRoomId) ? `Muted until ${getMuteRemainingLabel(activeRoomId)}` : 'Alerts enabled with sound'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                      isRoomMuted(activeRoomId)
                        ? 'bg-amber-500/20 text-[#facc15] border-yellow-500/30'
                        : 'bg-emerald-500/15 text-emerald-500 border-emerald-500/25'
                    }`}>
                      {isRoomMuted(activeRoomId) ? getMuteRemainingLabel(activeRoomId) : 'Unmuted'}
                    </span>
                    <ChevronRight className="w-4 h-4 opacity-50" />
                  </div>
                </div>

                {/* ── STARRED / SAVED MESSAGES CARD (Item 2.8) ── */}
                <div 
                  onClick={() => {
                    triggerHaptic('light')
                    setShowStarredModal(true)
                  }}
                  className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer hover:scale-[1.01] active:scale-[0.99] transition-all shadow-xs ${
                    activeRoomStarredMessages.length > 0
                      ? isLight 
                        ? 'bg-amber-50/90 border-amber-300 text-amber-950 shadow-amber-500/10' 
                        : 'bg-yellow-500/10 border-yellow-500/30 text-amber-200 shadow-yellow-500/10'
                      : isLight
                        ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
                        : 'bg-[#18181b] hover:bg-[#202026] border-white/[0.07] text-zinc-200'
                  }`}
                  title="View starred / saved messages"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                      activeRoomStarredMessages.length > 0
                        ? 'bg-amber-500/20 text-[#facc15] border-yellow-500/40 shadow-xs'
                        : isLight ? 'bg-slate-200/80 text-slate-600 border-slate-300' : 'bg-white/10 text-zinc-400 border-white/10'
                    }`}>
                      <Star className={`w-4.5 h-4.5 ${activeRoomStarredMessages.length > 0 ? 'text-amber-400 fill-amber-400' : 'text-amber-500'}`} />
                    </div>
                    <div className="min-w-0">
                      <span className="text-xs font-bold block truncate">
                        Starred Messages
                      </span>
                      <span className="text-[11px] opacity-70 block truncate">
                        {activeRoomStarredMessages.length === 0 
                          ? 'No starred messages' 
                          : `${activeRoomStarredMessages.length} saved message${activeRoomStarredMessages.length === 1 ? '' : 's'}`}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {activeRoomStarredMessages.length > 0 && (
                      <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                        isLight 
                          ? 'bg-amber-100 text-amber-800 border-amber-300' 
                          : 'bg-yellow-500/20 text-[#facc15] border-yellow-500/30'
                      }`}>
                        {activeRoomStarredMessages.length}
                      </span>
                    )}
                    <ChevronRight className="w-4 h-4 opacity-50" />
                  </div>
                </div>
              </div>

              {/* ── SHARED MEDIA, DOCS & LINKS TABBED HUB (Item 2.1) ── */}
              <div 
                id="contact-shared-media-section"
                className={`rounded-2xl border overflow-hidden transition-all shadow-xs ${
                  isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                }`}
              >
                {/* Header Title with Dynamic Total Count Badge */}
                <div className={`px-4 py-3 flex items-center justify-between border-b ${
                  isLight ? 'border-slate-200/80 bg-white/50' : 'border-white/[0.07]/80 bg-[#141416]/50'
                }`}>
                  <span className="text-[10.5px] font-black uppercase tracking-wider text-amber-500 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" />
                    Media, Links &amp; Docs
                  </span>
                  <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full ${
                    isLight ? 'bg-amber-100 text-amber-800 border border-amber-200' : 'bg-yellow-500/10 text-[#facc15] border border-yellow-500/25'
                  }`}>
                    {allChatMedia.length + allChatDocs.length + allChatLinks.length} items
                  </span>
                </div>

                {/* 3 Segmented Pill Tabs */}
                <div className={`p-1.5 grid grid-cols-3 gap-1 border-b ${
                  isLight ? 'border-slate-200/80 bg-slate-100/60' : 'border-white/[0.07]/80 bg-[#121214]'
                }`}>
                  {/* Media Tab */}
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setContactMediaTab('media')
                    }}
                    className={`py-1.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer select-none ${
                      contactMediaTab === 'media'
                        ? isLight 
                          ? 'bg-white text-amber-800 shadow-xs border border-slate-200' 
                          : 'bg-yellow-500/15 text-[#facc15] border border-yellow-500/30 shadow-xs shadow-yellow-500/10'
                        : isLight
                          ? 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
                          : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/5'
                    }`}
                  >
                    <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                    <span>Media</span>
                    <span className="text-[10px] opacity-75 font-mono">({allChatMedia.length})</span>
                  </button>

                  {/* Docs Tab */}
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setContactMediaTab('docs')
                    }}
                    className={`py-1.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer select-none ${
                      contactMediaTab === 'docs'
                        ? isLight 
                          ? 'bg-white text-amber-800 shadow-xs border border-slate-200' 
                          : 'bg-yellow-500/15 text-[#facc15] border border-yellow-500/30 shadow-xs shadow-yellow-500/10'
                        : isLight
                          ? 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
                          : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/5'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <span>Docs</span>
                    <span className="text-[10px] opacity-75 font-mono">({allChatDocs.length})</span>
                  </button>

                  {/* Links Tab */}
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setContactMediaTab('links')
                    }}
                    className={`py-1.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer select-none ${
                      contactMediaTab === 'links'
                        ? isLight 
                          ? 'bg-white text-amber-800 shadow-xs border border-slate-200' 
                          : 'bg-yellow-500/15 text-[#facc15] border border-yellow-500/30 shadow-xs shadow-yellow-500/10'
                        : isLight
                          ? 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
                          : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/5'
                    }`}
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span>Links</span>
                    <span className="text-[10px] opacity-75 font-mono">({allChatLinks.length})</span>
                  </button>
                </div>

                {/* ── Tab 1 Content: Media (Photos & Videos) ── */}
                {contactMediaTab === 'media' && (
                  <div className="p-3">
                    {allChatMedia.length > 0 ? (
                      <div className="grid grid-cols-4 gap-2 max-h-56 overflow-y-auto pr-1 custom-scrollbar">
                        {allChatMedia.map((mItem, mIdx) => {
                          const imgIdx = allChatImages.findIndex((img) => sameId(img.id, mItem.id))
                          return (
                            <div
                              key={mItem.id || mIdx}
                              onClick={() => {
                                triggerHaptic('light')
                                if (mItem.type === 'image' || imgIdx >= 0) {
                                  setShowContactInfoModal(false)
                                  openLightbox(mItem.url, allChatImages, imgIdx >= 0 ? imgIdx : 0)
                                } else if (mItem.type === 'video') {
                                  const safeUrl = sanitizeSafeUrl(mItem.url)
                                  if (safeUrl !== '#') window.open(safeUrl, '_blank', 'noopener,noreferrer')
                                }
                              }}
                              className="group/item relative aspect-square rounded-xl overflow-hidden border border-white/10 cursor-pointer hover:scale-105 active:scale-95 transition-all shadow-xs bg-black/20"
                              title={mItem.caption || (mItem.type === 'video' ? 'Click to open video' : 'Click to view photo')}
                            >
                              {mItem.type === 'video' ? (
                                <div className="w-full h-full flex items-center justify-center bg-zinc-900 text-white relative">
                                  <Video className="w-6 h-6 text-amber-400 opacity-80" />
                                  <span className="absolute bottom-1 right-1 p-0.5 rounded bg-black/70 text-[9px] font-bold text-white flex items-center gap-0.5">
                                    <Play className="w-2.5 h-2.5 fill-white" />
                                  </span>
                                </div>
                              ) : mItem.type === 'audio' ? (
                                <div className="w-full h-full flex items-center justify-center bg-amber-500/15 text-amber-500">
                                  <Music className="w-6 h-6" />
                                </div>
                              ) : (
                                <img
                                  src={mItem.url}
                                  alt=""
                                  className="w-full h-full object-cover group-hover/item:brightness-110 transition-all"
                                  loading="lazy"
                                />
                              )}
                              <div className="absolute inset-0 bg-black/30 opacity-0 group-hover/item:opacity-100 transition-opacity flex items-center justify-center">
                                <Maximize2 className="w-4 h-4 text-white drop-shadow" />
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="py-6 flex flex-col items-center justify-center text-center gap-2">
                        <div className={`w-10 h-10 rounded-2xl flex items-center justify-center ${
                          isLight ? 'bg-amber-100 text-amber-700' : 'bg-yellow-500/10 text-yellow-500'
                        }`}>
                          <ImageIcon className="w-5 h-5 opacity-80" />
                        </div>
                        <p className="text-xs font-semibold opacity-60">No photos or videos shared yet</p>
                      </div>
                    )}
                  </div>
                )}

                {/* ── Tab 2 Content: Docs (PDFs & Documents) ── */}
                {contactMediaTab === 'docs' && (
                  <div className="p-3">
                    {allChatDocs.length > 0 ? (
                      <div className="space-y-2 max-h-56 overflow-y-auto pr-1 custom-scrollbar">
                        {allChatDocs.map((doc, dIdx) => (
                          <div
                            key={doc.id || dIdx}
                            className={`p-2.5 rounded-xl border flex items-center justify-between gap-2.5 transition-all ${
                              isLight 
                                ? 'bg-white hover:bg-slate-100 border-slate-200' 
                                : 'bg-[#141417] hover:bg-[#1c1c21] border-white/[0.07]'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <div className="w-9 h-9 rounded-xl flex items-center justify-center bg-blue-500/15 text-blue-500 shrink-0 border border-blue-500/20">
                                <FileText className="w-4.5 h-4.5" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-bold truncate leading-tight" title={doc.name}>
                                  {doc.name}
                                </p>
                                <span className="text-[10px] opacity-60 font-mono">
                                  {doc.created_at ? formatTime(doc.created_at) : 'Document'}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={async () => {
                                  triggerHaptic('light')
                                  const copied = await copyTextToClipboard(doc.url)
                                  if (copied) toast.success('Document link copied!')
                                  else toast.error('Could not copy document link')
                                }}
                                className="p-1.5 rounded-lg opacity-60 hover:opacity-100 hover:bg-white/10 transition cursor-pointer"
                                title="Copy link"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <a
                                href={sanitizeSafeUrl(doc.url)}
                                download={doc.name}
                                onClick={(e) => {
                                  e.preventDefault()
                                  triggerHaptic('light')
                                  handleDownloadMedia(sanitizeSafeUrl(doc.url), doc.name, 'JDLX_Document')
                                }}
                                className="p-1.5 rounded-lg bg-blue-500/15 text-blue-500 hover:bg-blue-500/25 transition cursor-pointer"
                                title="Download Document"
                                aria-label={`Download ${doc.name}`}
                              >
                                <Download className="w-3.5 h-3.5" />
                              </a>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="py-6 flex flex-col items-center justify-center text-center gap-2">
                        <div className={`w-10 h-10 rounded-2xl flex items-center justify-center ${
                          isLight ? 'bg-blue-100 text-blue-700' : 'bg-blue-500/10 text-blue-400'
                        }`}>
                          <FileText className="w-5 h-5 opacity-80" />
                        </div>
                        <p className="text-xs font-semibold opacity-60">No documents or files shared yet</p>
                      </div>
                    )}
                  </div>
                )}

                {/* ── Tab 3 Content: Links (Web URLs) ── */}
                {contactMediaTab === 'links' && (
                  <div className="p-3">
                    {allChatLinks.length > 0 ? (
                      <div className="space-y-2 max-h-56 overflow-y-auto pr-1 custom-scrollbar">
                        {allChatLinks.map((linkItem, lIdx) => (
                          <div
                            key={linkItem.id || lIdx}
                            className={`p-2.5 rounded-xl border flex items-center justify-between gap-2.5 transition-all ${
                              isLight 
                                ? 'bg-white hover:bg-slate-100 border-slate-200' 
                                : 'bg-[#141417] hover:bg-[#1c1c21] border-white/[0.07]'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <div className="w-9 h-9 rounded-xl flex items-center justify-center bg-emerald-500/15 text-emerald-500 shrink-0 border border-emerald-500/20">
                                <ExternalLink className="w-4 h-4" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span className={`text-[10px] font-black uppercase px-1.5 py-0.2 rounded font-mono ${
                                    isLight ? 'bg-emerald-100 text-emerald-800' : 'bg-emerald-500/15 text-emerald-400'
                                  }`}>
                                    {linkItem.domain}
                                  </span>
                                  {linkItem.created_at && (
                                    <span className="text-[10px] opacity-50 font-mono">
                                      {formatTime(linkItem.created_at)}
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-blue-400 truncate hover:underline pt-0.5" title={linkItem.url}>
                                  {linkItem.url}
                                </p>
                                {linkItem.messageSnippet && (
                                  <p className="text-[11px] opacity-70 truncate italic">
                                    "{linkItem.messageSnippet}"
                                  </p>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={async () => {
                                  triggerHaptic('light')
                                  const copied = await copyTextToClipboard(linkItem.url)
                                  if (copied) toast.success('Link copied to clipboard!')
                                  else toast.error('Could not copy link')
                                }}
                                className="p-1.5 rounded-lg opacity-60 hover:opacity-100 hover:bg-white/10 transition cursor-pointer"
                                title="Copy URL"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  handleOpenExternalLink(linkItem.url, {
                                    roomId: activeRoomId,
                                    senderId: activeConversation?.other_user?.id || null,
                                    senderName: getContactDisplayName(activeConversation)
                                  })
                                }}
                                className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/25 transition cursor-pointer"
                                title="Check link with Privacy Shield & open"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="py-6 flex flex-col items-center justify-center text-center gap-2">
                        <div className={`w-10 h-10 rounded-2xl flex items-center justify-center ${
                          isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/10 text-emerald-400'
                        }`}>
                          <ExternalLink className="w-5 h-5 opacity-80" />
                        </div>
                        <p className="text-xs font-semibold opacity-60">No links shared in this conversation</p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Encryption & Security Verification Card */}
              <div className={`p-4 rounded-2xl border space-y-3 ${
                isLight 
                  ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950' 
                  : 'bg-emerald-950/20 border-emerald-500/30 text-emerald-100'
              }`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-black text-xs text-emerald-500">
                    <Lock className="w-4 h-4 shrink-0" />
                    <span>End-to-End Encrypted (ECDH v2)</span>
                  </div>
                  <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full border ${
                    activeVerificationState === 'changed'
                      ? 'bg-rose-500 text-white border-rose-600 shadow-xs'
                      : activeVerificationState === 'verified'
                        ? 'bg-emerald-500 text-white border-emerald-600 shadow-xs'
                        : 'bg-emerald-500/20 text-emerald-500 border-emerald-500/30'
                  }`}>
                    {activeVerificationState === 'changed'
                      ? 'Key Changed!'
                      : activeVerificationState === 'verified'
                        ? 'Verified ✓'
                        : 'ECDH Active'}
                  </span>
                </div>
                {activeVerificationState === 'changed' ? (
                  <p className="text-[11px] leading-relaxed font-semibold text-rose-500">
                    Warning: this contact&apos;s security key changed since you verified them (new device or reinstall). Compare their safety number before sharing sensitive information.
                  </p>
                ) : (
                  <p className="text-[11px] leading-relaxed opacity-85">
                    Messages in this conversation are cryptographically secured with client-side ECDH keys. Nobody outside this chat, not even JDLX servers, can read your text messages.
                  </p>
                )}

                {/* Safety Number Fingerprint (Signal/WhatsApp standard - Clickable) */}
                <div 
                  onClick={() => {
                    triggerHaptic('light')
                    setShowSafetyVerificationModal(true)
                  }}
                  className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 font-mono text-[11px] cursor-pointer hover:scale-[1.01] active:scale-[0.99] transition-all ${
                    isLight 
                      ? 'bg-white/80 hover:bg-white border-emerald-200 text-emerald-900 shadow-xs' 
                      : 'bg-[#101014]/80 hover:bg-[#15151a] border-emerald-500/20 text-emerald-300'
                  }`}
                  title="Click to view full security code & QR"
                >
                  <div className="min-w-0">
                    <span className="text-[9px] uppercase tracking-wider block font-bold text-emerald-600 dark:text-emerald-400">
                      Safety Key Fingerprint (Tap to verify)
                    </span>
                    <span className="tracking-widest font-black text-xs">
                      {formatSafetyFingerprint(activeConversation.id, activeConversation.contact_public_key)}
                    </span>
                  </div>
                  <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                </div>

                {/* Direct Button to open QR & 60-digit Verification Modal */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowSafetyVerificationModal(true)
                  }}
                  className={`w-full py-2 px-3 rounded-xl border text-xs font-bold flex items-center justify-between transition-all active:scale-95 cursor-pointer shadow-xs ${
                    activeVerificationState === 'changed'
                      ? 'bg-rose-600 hover:bg-rose-700 text-white border-rose-700 shadow-rose-500/20'
                      : activeVerificationState === 'verified'
                        ? 'bg-emerald-500 hover:bg-emerald-600 text-white border-emerald-600 shadow-emerald-500/20'
                        : isLight
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700 shadow-emerald-600/15'
                          : 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border-emerald-500/40'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <QrCode className="w-4 h-4" />
                    <span>
                      {activeVerificationState === 'changed'
                        ? 'Key Changed — Re-verify Now'
                        : activeVerificationState === 'verified'
                          ? 'Security Code Verified (View QR)'
                          : 'Verify Security Code & QR'}
                    </span>
                  </div>
                  <ChevronRight className="w-3.5 h-3.5 opacity-70" />
                </button>
              </div>

              {/* Chat Management & Safety (Destructive Actions) */}
              <div className={`rounded-2xl border divide-y overflow-hidden ${
                isLight ? 'bg-slate-50 border-slate-200 divide-slate-200' : 'bg-[#18181b] border-white/[0.07] divide-[#27272a]'
              }`}>
                {/* Clear Conversation */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('medium')
                    requestConfirm({
                      title: 'Clear conversation?',
                      message: `Clear all messages in chat with ${getContactDisplayName(activeConversation)}? This cannot be undone.`,
                      confirmLabel: 'Clear',
                      destructive: true,
                      icon: 'trash',
                      onConfirm: async () => {
                        const ok = await clearChatHistory(activeRoomId)
                        if (ok) {
                          setShowContactInfoModal(false)
                          toast.success('Conversation cleared')
                        } else {
                          toast.error('Could not clear conversation')
                        }
                      },
                    })
                  }}
                  className={`w-full px-4 py-3 text-left text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#202026] text-zinc-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Trash2 className="w-4 h-4 text-amber-500" />
                    <span>Clear Chat History</span>
                  </div>
                  <ChevronRight className="w-4 h-4 opacity-40" />
                </button>

                {/* Block / Unblock Contact */}
                {activeConversation?.other_user?.id && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = activeConversation.other_user.id
                      const wasBlocked = Boolean(activeConversation.blocked_by_me)
                      const contactName = getContactDisplayName(activeConversation)
                      triggerHaptic('medium')

                      if (!wasBlocked) {
                        requestConfirm({
                          title: `Block ${contactName}?`,
                          message: 'Blocked contacts will no longer be able to send you messages or make calls. You can unblock them at any time.',
                          confirmLabel: 'Block',
                          destructive: true,
                          icon: 'ban',
                          onConfirm: async () => {
                            setShowContactInfoModal(false)
                            triggerHaptic('medium')
                            const ok = await blockUser(targetId)
                            if (ok) toast.success(`${contactName} blocked`)
                            else toast.error('Could not block contact')
                          }
                        })
                      } else {
                        requestConfirm({
                          title: `Unblock ${contactName}?`,
                          message: 'This contact will be able to send you messages and calls again.',
                          confirmLabel: 'Unblock',
                          destructive: false,
                          icon: 'check',
                          onConfirm: async () => {
                            setShowContactInfoModal(false)
                            triggerHaptic('medium')
                            const ok = await unblockUser(targetId)
                            if (ok) toast.success(`${contactName} unblocked`)
                            else toast.error('Could not unblock contact')
                          }
                        })
                      }
                    }}
                    className={`w-full px-4 py-3 text-left text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                      activeConversation.blocked_by_me
                        ? isLight ? 'hover:bg-emerald-50 text-emerald-600' : 'hover:bg-emerald-950/20 text-emerald-400'
                        : isLight ? 'hover:bg-rose-50 text-rose-600' : 'hover:bg-rose-950/20 text-rose-400'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Ban className="w-4 h-4" />
                      <span>{activeConversation.blocked_by_me ? 'Unblock Contact' : 'Block Contact'}</span>
                    </div>
                    <ChevronRight className="w-4 h-4 opacity-40" />
                  </button>
                )}

                {/* Report Contact */}
                {activeConversation?.other_user?.id && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setShowContactInfoModal(false)
                      setShowReportModal(true)
                    }}
                    className={`w-full px-4 py-3 text-left text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                      isLight ? 'hover:bg-amber-50 text-amber-700' : 'hover:bg-amber-950/20 text-amber-400'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Flag className="w-4 h-4" />
                      <span>Report Contact</span>
                    </div>
                    <ChevronRight className="w-4 h-4 opacity-40" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      ))(activeConversation || contactInfoPresence.data)}

      {/* ── INTERACTIVE E2EE SAFETY CODE & QR VERIFICATION MODAL (Item 2.3) ── */}
      {safetyModalPresence.mounted && (activeConversation || safetyModalPresence.data) && ((activeConversation) => (
        <div
          onClick={() => setShowSafetyVerificationModal(false)}
          className={`fixed inset-0 bg-black/85 backdrop-blur-xl z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4 ${backdropMotionClass(safetyModalPresence.isClosing)}`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            ref={safetyDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Safety number verification"
            tabIndex={-1}
            className={`w-full max-w-md rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b shadow-2xl overflow-hidden ${sheetModalMotionClass(safetyModalPresence.isClosing, 'sm')} max-h-[92dvh] flex flex-col pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
              isLight ? 'bg-white border-slate-200 text-slate-900 shadow-slate-300/50' : 'bg-[#0f1114] border-white/[0.07] text-white shadow-black/90'
            }`}
          >
            {/* Top Sheet Grab Handle & Header */}
            <div className="relative pt-3 pb-2 px-5 sm:px-6 bg-gradient-to-b from-emerald-500/15 via-emerald-500/5 to-transparent shrink-0">
              <SheetGrabHandle onDismiss={() => setShowSafetyVerificationModal(false)} />
              <div className="flex items-center justify-between mt-1">
                <span className="text-[11px] font-black uppercase tracking-wider text-emerald-500 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" />
                  Verify Security Code
                </span>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowSafetyVerificationModal(false)
                  }}
                  className={`p-1.5 rounded-full border transition-all cursor-pointer ${
                    isLight 
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200' 
                      : 'bg-[#1a1a20] hover:bg-[#25252c] text-zinc-300 border-[#2f2f38]'
                  }`}
                  title="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Scrollable Content */}
            <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-4 space-y-4 custom-scrollbar text-center">
              <div className="space-y-1">
                <h3 className="text-base sm:text-lg font-black tracking-tight flex items-center justify-center gap-1.5">
                  <span>{getContactDisplayName(activeConversation)}</span>
                  <ShieldCheck className={`w-4.5 h-4.5 ${
                    activeVerificationState === 'changed'
                      ? 'text-rose-500'
                      : activeVerificationState === 'verified'
                        ? 'text-emerald-500'
                        : 'text-zinc-400'
                  }`} />
                </h3>
                <p className="text-xs text-zinc-400 max-w-xs mx-auto leading-relaxed">
                  {activeConversation.contact_username
                    ? `Messages and files with @${activeConversation.contact_username} are cryptographically secured with client-side ECDH keys.`
                    : 'Messages and files with this contact are cryptographically secured with client-side ECDH keys.'}
                </p>
              </div>

              {/* QR Code Container */}
              <div className="flex flex-col items-center justify-center py-1">
                <div className="relative p-3 rounded-2xl bg-white border-2 border-emerald-500/40 shadow-xl shadow-emerald-500/10 flex items-center justify-center">
                  {qrCodeDataUrl ? (
                    <img
                      src={qrCodeDataUrl}
                      alt="E2EE Verification QR Code"
                      className="w-44 h-44 sm:w-48 sm:h-48 object-contain"
                    />
                  ) : (
                    <div className="w-44 h-44 sm:w-48 sm:h-48 flex items-center justify-center">
                      <RotateCw className="w-8 h-8 animate-spin text-emerald-500" />
                    </div>
                  )}
                  {/* Center Lock Badge */}
                  <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <div className="w-9 h-9 rounded-xl bg-white shadow-lg border-2 border-emerald-500 flex items-center justify-center text-emerald-600">
                      <Lock className="w-4.5 h-4.5 fill-emerald-500/20" />
                    </div>
                  </div>
                </div>
                <span className="text-[10.5px] text-zinc-400 font-mono mt-2">
                  Scan code with another device to verify
                </span>
              </div>

              {/* 60-Digit Safety Number Grid */}
              <div className={`p-3.5 rounded-2xl border space-y-2 text-left ${
                isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181c] border-white/[0.07]'
              }`}>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wider text-emerald-500 font-mono">
                    60-Digit Safety Number
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      triggerHaptic('light')
                      const copied = await copyTextToClipboard(safetyNumberBlocks.join('  '))
                      if (copied) toast.success('60-digit safety number copied!')
                      else toast.error('Could not copy safety number')
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-500 hover:text-amber-400 cursor-pointer"
                    title="Copy all digits"
                  >
                    <Copy className="w-3 h-3" />
                    <span>Copy All</span>
                  </button>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 font-mono text-center">
                  {safetyNumberBlocks.length > 0 ? (
                    safetyNumberBlocks.map((block, bIdx) => (
                      <div
                        key={bIdx}
                        className={`py-1.5 px-1 rounded-lg text-xs sm:text-sm font-black tracking-widest border select-all ${
                          isLight 
                            ? 'bg-white border-slate-200 text-slate-800' 
                            : 'bg-[#0f1114] border-[#292930] text-emerald-400'
                        }`}
                      >
                        {block}
                      </div>
                    ))
                  ) : (
                    <div className="col-span-3 py-2 text-center text-xs opacity-50">
                      Generating safety key digits…
                    </div>
                  )}
                </div>
              </div>

              {/* Verification Status & Toggle Action */}
              <div className="pt-1 pb-2 space-y-2.5">
                {activeVerificationState === 'changed' && (
                  <div className={`p-3 rounded-xl border text-xs font-semibold text-left ${
                    isLight ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-rose-950/30 border-rose-500/30 text-rose-300'
                  }`}>
                    This contact&apos;s encryption key changed after your previous verification. Compare the 60-digit code above before pinning the new key.
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => toggleContactVerification(activeConversation.id)}
                  className={`w-full py-3 px-4 rounded-2xl font-black text-xs sm:text-sm flex items-center justify-center gap-2 transition-all active:scale-95 cursor-pointer shadow-md ${
                    activeVerificationState === 'changed'
                      ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-rose-500/25'
                      : activeVerificationState === 'verified'
                        ? 'bg-emerald-500 hover:bg-emerald-600 text-white shadow-emerald-500/25'
                        : isLight
                          ? 'bg-slate-900 hover:bg-slate-800 text-white'
                          : 'bg-[#facc15] hover:bg-[#eab308] text-black shadow-yellow-500/20'
                  }`}
                >
                  <ShieldCheck className="w-4.5 h-4.5" />
                  <span>
                    {activeVerificationState === 'changed'
                      ? 'Re-verify & Pin New Security Code'
                      : activeVerificationState === 'verified'
                        ? 'Verified Contact ✓ (Tap to unmark)'
                        : 'Mark as Verified'}
                  </span>
                </button>

                <p className="text-[11px] text-zinc-400 leading-relaxed max-w-sm mx-auto">
                  To verify that messages are protected from interception or impersonation, compare the 60-digit number above with {getContactDisplayName(activeConversation)}.
                </p>
              </div>
            </div>
          </div>
        </div>
      ))(activeConversation || safetyModalPresence.data)}

      {/* ── DISAPPEARING MESSAGES SELECTOR MODAL (Telegram / WhatsApp Standard) ── */}
      {disappearingModalPresence.mounted && (disappearingModalContact || activeConversation || disappearingModalPresence.data) && (() => {
        const targetContact = disappearingModalContact || activeConversation || disappearingModalPresence.data
        const currentMode = getDisappearingMode(targetContact)

        return (
          <div
            onClick={() => setShowDisappearingModal(false)}
            className={`fixed inset-0 bg-black/85 backdrop-blur-xl z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4 ${backdropMotionClass(disappearingModalPresence.isClosing)}`}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              ref={disappearingDialogRef}
              role="dialog"
              aria-modal="true"
              aria-label="Disappearing messages"
              tabIndex={-1}
              className={`w-full max-w-md rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b shadow-2xl overflow-hidden ${sheetModalMotionClass(disappearingModalPresence.isClosing, 'sm')} max-h-[92dvh] flex flex-col pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
                isLight ? 'bg-white border-slate-200 text-slate-900 shadow-slate-300/50' : 'bg-[#0f1114] border-white/[0.07] text-white shadow-black/90'
              }`}
            >
              {/* Modal Header */}
              <div className="relative pt-3 pb-2 px-5 sm:px-6 bg-gradient-to-b from-amber-500/15 via-yellow-500/5 to-transparent shrink-0">
                <SheetGrabHandle onDismiss={() => setShowDisappearingModal(false)} />
                <div className="flex items-center justify-between mt-1">
                  <span className="text-[11px] font-black uppercase tracking-wider text-amber-500 flex items-center gap-1.5">
                    <Timer className="w-4 h-4" />
                    Disappearing Messages
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setShowDisappearingModal(false)
                    }}
                    className={`p-1.5 rounded-full border transition-all cursor-pointer ${
                      isLight 
                        ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200' 
                        : 'bg-[#1a1a20] hover:bg-[#25252c] text-zinc-300 border-[#2f2f38]'
                    }`}
                    title="Close"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Content & Options */}
              <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-4 space-y-4 custom-scrollbar">
                {/* Hero explanation */}
                <div className="space-y-1 text-center">
                  <div className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center bg-amber-500/15 text-amber-400 border border-amber-500/30">
                    <Timer className="w-6 h-6" />
                  </div>
                  <h3 className="text-base font-black tracking-tight pt-1">
                    Message Privacy &amp; Auto-Delete
                  </h3>
                  <p className="text-xs text-zinc-400 leading-relaxed max-w-xs mx-auto">
                    Set messages in your chat with <span className="font-bold text-amber-400">{getContactDisplayName(targetContact)}</span> to automatically vanish.
                  </p>
                </div>

                {/* Radio Options List */}
                <div className="space-y-2">
                  {DISAPPEARING_OPTIONS.map((opt) => {
                    const isSelected = currentMode === opt.id
                    return (
                      <div
                        key={opt.id}
                        onClick={() => {
                          setRoomDisappearingMode(targetContact, opt.id)
                          setTimeout(() => setShowDisappearingModal(false), 200)
                        }}
                        className={`p-3 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer transition-all active:scale-[0.98] ${
                          isSelected
                            ? isLight 
                              ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-400/40 text-amber-950 shadow-xs' 
                              : 'bg-yellow-500/15 border-yellow-500/60 ring-2 ring-yellow-500/30 text-white shadow-xs'
                            : isLight
                              ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
                              : 'bg-[#18181b] hover:bg-[#202026] border-white/[0.07] text-zinc-200'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${
                            isSelected
                              ? 'bg-amber-500 text-black border-amber-400'
                              : 'bg-black/10 dark:bg-white/10 text-zinc-400 border-transparent'
                          }`}>
                            {opt.id === 'off' ? (
                              <X className="w-4 h-4" />
                            ) : (
                              <Timer className="w-4 h-4" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold leading-tight flex items-center gap-1.5">
                              <span>{opt.label}</span>
                            </p>
                            <p className="text-[11px] opacity-70 leading-tight pt-0.5">
                              {opt.subtitle}
                            </p>
                          </div>
                        </div>

                        {/* Radio Circle */}
                        <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-all ${
                          isSelected
                            ? 'border-amber-400 bg-amber-400'
                            : 'border-zinc-500/40 bg-transparent'
                        }`}>
                          {isSelected && <div className="w-2 h-2 rounded-full bg-black" />}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>
        )
      })()}

      {/* ── FRIEND QUICK ACTIONS & SETTINGS SHEET (Mobile Tap & Hold / Desktop 3-Dot) ── */}
      {friendQuickPresence.mounted && ((friendQuickActionsTarget) => {
        if (!friendQuickActionsTarget) return null
        return (
        <div
          onClick={() => setFriendQuickActionsTarget(null)}
          className={`fixed inset-0 bg-black/75 md:bg-black/50 backdrop-blur-xs z-[75] flex items-end sm:items-center justify-center p-0 sm:p-4 ${backdropMotionClass(friendQuickPresence.isClosing)}`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={`Settings for ${friendQuickActionsTarget.name || friendQuickActionsTarget.username}`}
            tabIndex={-1}
            className={`w-full max-w-md rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b shadow-2xl overflow-hidden ${sheetModalMotionClass(friendQuickPresence.isClosing, 'sm')} max-h-[92dvh] flex flex-col pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
              isLight ? 'bg-white border-slate-200 text-slate-900 shadow-slate-300/50' : 'bg-[#0f1114] border-white/[0.07] text-white shadow-black/90'
            }`}
          >
            {/* Grab Handle & Header */}
            <div className="relative pt-3 pb-2 px-5 sm:px-6 bg-gradient-to-b from-amber-500/15 via-yellow-500/5 to-transparent shrink-0">
              <SheetGrabHandle onDismiss={() => setFriendQuickActionsTarget(null)} />
              <div className="flex items-center justify-between mt-1">
                <span className="text-[11px] font-black uppercase tracking-wider text-amber-500 flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5" />
                  Friend Settings
                </span>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setFriendQuickActionsTarget(null)
                  }}
                  className={`p-1.5 rounded-full border transition-all cursor-pointer ${
                    isLight 
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200' 
                      : 'bg-[#1a1a20] hover:bg-[#25252c] text-zinc-300 border-[#2f2f38]'
                  }`}
                  title="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Friend Profile Summary Card */}
            <div className="p-4 sm:p-5 flex items-center gap-3.5 border-b border-amber-500/10">
              <div className="relative shrink-0">
                <div className={`w-14 h-14 rounded-2xl flex items-center justify-center font-black text-lg border overflow-hidden ${
                  isLight ? 'bg-amber-100 text-amber-800 border-amber-200' : 'bg-yellow-500/15 text-[#facc15] border-yellow-500/30'
                }`}>
                  <AvatarImage
                    src={friendQuickActionsTarget.profile_image}
                    className="w-full h-full object-cover"
                    fallback={(friendQuickActionsTarget.name?.[0] || friendQuickActionsTarget.username?.[0] || 'U').toUpperCase()}
                  />
                </div>
                {friendQuickActionsTarget.is_online ? (
                  <span className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500 border-2 border-white dark:border-[#121215]" />
                  </span>
                ) : null}
              </div>

              <div className="min-w-0 flex-1">
                <h4 className="text-base font-black tracking-tight truncate">
                  {getContactDisplayName(friendQuickActionsTarget) || friendQuickActionsTarget.name || `@${friendQuickActionsTarget.username}`}
                </h4>
                <p className="text-xs font-mono opacity-65 truncate">
                  @{friendQuickActionsTarget.username}
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <span className={`text-[10px] font-bold px-2 py-0.2 rounded-full border ${
                    friendQuickActionsTarget.is_online 
                      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' 
                      : 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20'
                  }`}>
                    {friendQuickActionsTarget.is_online ? 'Active now' : 'Offline'}
                  </span>
                  <span className={`text-[10px] font-mono font-bold px-2 py-0.2 rounded-full border ${
                    getDisappearingMode(friendQuickActionsTarget) !== 'off'
                      ? 'bg-yellow-500/15 text-[#facc15] border-yellow-500/25'
                      : 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20'
                  }`}>
                    {getDisappearingMode(friendQuickActionsTarget) === 'off'
                      ? 'Auto-delete: Off'
                      : `Expires ${getDisappearingMode(friendQuickActionsTarget)}`}
                  </span>
                </div>
              </div>
            </div>

            {/* Scrollable Actions List */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 custom-scrollbar">
              {/* Primary Direct Chat Button */}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('medium')
                  const target = friendQuickActionsTarget
                  setFriendQuickActionsTarget(null)
                  handleDirectChatStart({
                    id: target.friend_id,
                    username: target.username,
                    name: target.name
                  })
                }}
                className="w-full py-2.5 px-4 rounded-2xl bg-amber-500 hover:bg-amber-600 active:scale-[0.98] text-black font-black text-xs flex items-center justify-center gap-2 shadow-md cursor-pointer transition-all"
              >
                <MessageSquare className="w-4 h-4" />
                <span>Open Direct Conversation</span>
              </button>

              {/* ── Auto-Delete / Disappearing Messages Quick Picker for this Friend ── */}
              <div className={`p-3.5 rounded-2xl border space-y-2.5 ${
                isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
              }`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-400 flex items-center justify-center">
                      <Timer className="w-4 h-4" />
                    </div>
                    <div>
                      <span className="text-xs font-bold block">Auto-Delete Messages</span>
                      <span className="text-[10px] opacity-60 block">Vanishing messages for this friend</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setDisappearingModalContact(friendQuickActionsTarget)
                      setShowDisappearingModal(true)
                    }}
                    className="text-[11px] font-bold text-amber-500 hover:underline cursor-pointer"
                  >
                    More timers →
                  </button>
                </div>

                {/* 4 Quick Chips */}
                <div className="grid grid-cols-4 gap-1.5 pt-1">
                  {[
                    { id: 'off', label: 'Off', Icon: CircleOff },
                    { id: '5m', label: '5 Min', Icon: Timer },
                    { id: '1h', label: '1 Hour', Icon: Clock },
                    { id: '24h', label: '24 Hours', Icon: Hourglass },
                  ].map((chip) => {
                    const isCur = getDisappearingMode(friendQuickActionsTarget) === chip.id
                    const ChipIcon = chip.Icon
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => {
                          setRoomDisappearingMode(friendQuickActionsTarget, chip.id)
                        }}
                        className={`py-1.5 px-1 rounded-xl text-[11px] font-bold flex flex-col items-center justify-center gap-1 border transition-all cursor-pointer ${
                          isCur
                            ? isLight
                              ? 'bg-amber-100 border-amber-400 text-amber-950 font-black shadow-xs ring-1 ring-amber-400/40'
                              : 'bg-yellow-500/25 border-yellow-500/60 text-[#facc15] font-black shadow-xs ring-1 ring-yellow-500/40'
                            : isLight
                              ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700'
                              : 'bg-[#0f1114] hover:bg-[#1f1f24] border-[#2b2b32] text-zinc-300'
                        }`}
                      >
                        <ChipIcon className="w-3.5 h-3.5 shrink-0 stroke-[2]" />
                        <span className="truncate w-full text-center leading-tight">{chip.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Action List Grid */}
              <div className={`rounded-2xl border divide-y overflow-hidden ${
                isLight ? 'bg-slate-50 border-slate-200 divide-slate-200' : 'bg-[#18181b] border-white/[0.07] divide-[#27272a]'
              }`}>
                {/* View Full Profile */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    const target = friendQuickActionsTarget
                    const matchingConv = getConversationForFriend(target)
                    setFriendQuickActionsTarget(null)
                    if (matchingConv) {
                      handleSelectConversation(matchingConv)
                    } else {
                      handleDirectChatStart({
                        id: target.friend_id,
                        username: target.username,
                        name: target.name
                      })
                    }
                    setTimeout(() => setShowContactInfoModal(true), 150)
                  }}
                  className={`w-full px-3.5 py-2.5 text-left text-xs font-bold flex items-center justify-between cursor-pointer transition-colors ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#202026] text-zinc-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <User className="w-4 h-4 text-amber-500" />
                    <span>View Contact Profile &amp; Bio</span>
                  </div>
                  <ChevronRight className="w-4 h-4 opacity-40" />
                </button>

                {/* Edit Device Nickname */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    const target = friendQuickActionsTarget
                    const matchingConv = getConversationForFriend(target)
                    setFriendQuickActionsTarget(null)
                    if (matchingConv) {
                      handleSelectConversation(matchingConv)
                    } else {
                      handleDirectChatStart({
                        id: target.friend_id,
                        username: target.username,
                        name: target.name
                      })
                    }
                    setTimeout(() => {
                      setNicknameDraft(getContactCustomNickname(target) || target.name || '')
                      setIsEditingNickname(true)
                      setShowContactInfoModal(true)
                    }, 150)
                  }}
                  className={`w-full px-3.5 py-2.5 text-left text-xs font-bold flex items-center justify-between cursor-pointer transition-colors ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#202026] text-zinc-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Edit3 className="w-4 h-4 text-amber-500" />
                    <span>Edit Custom Name on this Device</span>
                  </div>
                  <span className="text-[10px] font-mono opacity-50 truncate max-w-[100px]">
                    {getContactCustomNickname(friendQuickActionsTarget) || 'Default'}
                  </span>
                </button>

                {/* Chat Wallpaper & Theme */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    const target = friendQuickActionsTarget
                    const matchingConv = getConversationForFriend(target)
                    setFriendQuickActionsTarget(null)
                    if (matchingConv) {
                      handleSelectConversation(matchingConv)
                    } else {
                      handleDirectChatStart({
                        id: target.friend_id,
                        username: target.username,
                        name: target.name
                      })
                    }
                    setTimeout(() => setShowWallpaperModal(true), 150)
                  }}
                  className={`w-full px-3.5 py-2.5 text-left text-xs font-bold flex items-center justify-between cursor-pointer transition-colors ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#202026] text-zinc-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Palette className="w-4 h-4 text-amber-500" />
                    <span>Chat Wallpaper &amp; Theme</span>
                  </div>
                  <ChevronRight className="w-4 h-4 opacity-40" />
                </button>

                {/* Mute Notifications */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    const target = friendQuickActionsTarget
                    const matchingConv = getConversationForFriend(target)
                    setFriendQuickActionsTarget(null)
                    if (matchingConv) {
                      handleSelectConversation(matchingConv)
                    } else {
                      handleDirectChatStart({
                        id: target.friend_id,
                        username: target.username,
                        name: target.name
                      })
                    }
                    setTimeout(() => setShowMuteModal(true), 150)
                  }}
                  className={`w-full px-3.5 py-2.5 text-left text-xs font-bold flex items-center justify-between cursor-pointer transition-colors ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#202026] text-zinc-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <VolumeX className="w-4 h-4 text-amber-500 dark:text-[#facc15]" />
                    <span>Mute Chat Notifications</span>
                  </div>
                  <ChevronRight className="w-4 h-4 opacity-40" />
                </button>

                {/* E2EE Safety Number & QR Verification */}
                <button
                  type="button"
                  onClick={async () => {
                    triggerHaptic('light')
                    const target = friendQuickActionsTarget
                    const matchingConv = getConversationForFriend(target)
                    setFriendQuickActionsTarget(null)
                    if (matchingConv) {
                      handleSelectConversation(matchingConv)
                      setTimeout(() => setShowSafetyVerificationModal(true), 120)
                    } else if (target) {
                      await handleDirectChatStart({
                        id: target.friend_id,
                        username: target.username,
                        name: target.name
                      })
                      if (useChatStore.getState().activeConversation) {
                        setShowSafetyVerificationModal(true)
                      }
                    }
                  }}
                  className={`w-full px-3.5 py-2.5 text-left text-xs font-bold flex items-center justify-between cursor-pointer transition-colors ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#202026] text-zinc-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-500" />
                    <span>Verify Security Code &amp; QR</span>
                  </div>
                  <ChevronRight className="w-4 h-4 opacity-40" />
                </button>
              </div>
            </div>
          </div>
        </div>
        )
      })(friendQuickActionsTarget || friendQuickPresence.data)}

      {/* ── MUTE NOTIFICATIONS DURATION SELECTOR MODAL (WhatsApp / Telegram Standard - Item 2.6) ── */}
      {muteModalPresence.mounted && (activeConversation || muteModalPresence.data) && ((activeConversation) => (
        <div
          onClick={() => setShowMuteModal(false)}
          className={`fixed inset-0 bg-black/85 backdrop-blur-xl z-[85] flex items-end sm:items-center justify-center p-0 sm:p-4 ${backdropMotionClass(muteModalPresence.isClosing)}`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Mute notifications"
            className={`w-full max-w-md rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b shadow-2xl overflow-hidden ${sheetModalMotionClass(muteModalPresence.isClosing, 'sm')} max-h-[92dvh] flex flex-col pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
              isLight ? 'bg-white border-slate-200 text-slate-900 shadow-slate-300/50' : 'bg-[#0f1114] border-white/[0.07] text-white shadow-black/90'
            }`}
          >
            {/* Modal Header */}
            <div className="relative pt-3 pb-2 px-5 sm:px-6 bg-gradient-to-b from-amber-500/15 via-amber-500/5 to-transparent shrink-0">
              <SheetGrabHandle onDismiss={() => setShowMuteModal(false)} />
              <div className="flex items-center justify-between mt-1">
                <span className="text-[11px] font-black uppercase tracking-wider text-amber-500 dark:text-[#facc15] flex items-center gap-1.5">
                  <BellOff className="w-4 h-4" />
                  Mute Notifications
                </span>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowMuteModal(false)
                  }}
                  className={`p-1.5 rounded-full border transition-all cursor-pointer ${
                    isLight 
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200' 
                      : 'bg-[#1a1a20] hover:bg-[#25252c] text-zinc-300 border-[#2f2f38]'
                  }`}
                  title="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Content & Options */}
            <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-4 space-y-4 custom-scrollbar">
              {/* Hero explanation */}
              <div className="space-y-1 text-center">
                <div className={`w-12 h-12 rounded-2xl mx-auto flex items-center justify-center border ${
                  isRoomMuted(activeRoomId)
                    ? 'bg-amber-500/15 text-amber-500 dark:text-[#facc15] border-amber-500/30 shadow-xs'
                    : isLight ? 'bg-slate-100 text-slate-700 border-slate-200' : 'bg-white/10 text-zinc-300 border-white/10'
                }`}>
                  <VolumeX className="w-6 h-6" />
                </div>
                <h3 className="text-base font-black tracking-tight pt-1">
                  Mute Chat Notifications
                </h3>
                <p className="text-xs text-zinc-400 leading-relaxed max-w-xs mx-auto">
                  Silence sound alerts for messages from <span className="font-bold text-amber-400">{getContactDisplayName(activeConversation)}</span>. Other participants won't see that you muted them.
                </p>
              </div>

              {/* If Currently Muted: Active Status & Instant Unmute Tile */}
              {isRoomMuted(activeRoomId) && (
                <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                  isLight 
                    ? 'bg-amber-50/80 border-amber-200 text-amber-950' 
                    : 'bg-yellow-500/10 border-yellow-500/30 text-amber-200'
                }`}>
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-[#facc15] flex items-center justify-center shrink-0">
                      <BellOff className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">Currently Muted</p>
                      <p className="text-[11px] opacity-75 truncate font-mono">
                        {getMuteRemainingLabel(activeRoomId)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      unmuteRoom(activeRoomId)
                      setTimeout(() => setShowMuteModal(false), 150)
                    }}
                    className="px-3 py-1.5 rounded-xl text-xs font-black bg-emerald-500 hover:bg-emerald-600 text-white transition active:scale-95 cursor-pointer shadow-xs shrink-0 flex items-center gap-1"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>Unmute</span>
                  </button>
                </div>
              )}

              {/* Duration Options */}
              <div className="space-y-2">
                <p className="text-[10.5px] font-black uppercase tracking-wider opacity-60">
                  {isRoomMuted(activeRoomId) ? 'Change Duration' : 'Choose Duration'}
                </p>
                {MUTE_DURATIONS.map((opt) => {
                  const currentMuteEntry = mutedRooms[activeRoomId]
                  const isCurrentActive = isRoomMuted(activeRoomId) && currentMuteEntry?.durationId === opt.id
                  const isSelected = selectedMuteDuration === opt.id

                  return (
                    <div
                      key={opt.id}
                      onClick={() => {
                        triggerHaptic('light')
                        setSelectedMuteDuration(opt.id)
                      }}
                      className={`p-3 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer transition-all active:scale-[0.98] ${
                        isSelected
                          ? isLight 
                            ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-400/30 text-amber-950 shadow-xs' 
                            : 'bg-yellow-500/15 border-yellow-500/60 ring-2 ring-yellow-500/30 text-white shadow-xs'
                          : isLight
                            ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
                            : 'bg-[#18181b] hover:bg-[#202026] border-white/[0.07] text-zinc-200'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border transition-colors ${
                          isSelected
                            ? 'bg-amber-500 text-black border-amber-400 font-bold shadow-xs'
                            : 'bg-black/10 dark:bg-white/10 text-zinc-400 border-transparent'
                        }`}>
                          {opt.id === '8h' ? (
                            <Clock className="w-4 h-4" />
                          ) : opt.id === '1w' ? (
                            <Calendar className="w-4 h-4" />
                          ) : (
                            <VolumeX className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold leading-tight flex items-center gap-1.5">
                            <span>{opt.label}</span>
                            {isCurrentActive && (
                              <span className="text-[9px] font-black uppercase px-1.5 py-0.2 rounded bg-amber-500/20 text-[#facc15] border border-yellow-500/30 font-mono">
                                Active
                              </span>
                            )}
                          </p>
                          <p className="text-[11px] opacity-70 leading-tight pt-0.5">
                            {opt.subtitle}
                          </p>
                        </div>
                      </div>

                      {/* Radio Circle */}
                      <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-all ${
                        isSelected
                          ? 'border-[#facc15] bg-[#facc15]'
                          : 'border-zinc-500/40 bg-transparent'
                      }`}>
                        {isSelected && <div className="w-2 h-2 rounded-full bg-black" />}
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Action Buttons Row */}
              <div className="pt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowMuteModal(false)}
                  className={`flex-1 py-2.5 px-4 rounded-xl text-xs font-bold border transition cursor-pointer ${
                    isLight 
                      ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700' 
                      : 'bg-zinc-800 hover:bg-zinc-700 border-zinc-700 text-zinc-300'
                  }`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    muteRoomWithDuration(activeRoomId, selectedMuteDuration)
                    setShowMuteModal(false)
                  }}
                  className="flex-1 py-2.5 px-4 rounded-xl text-xs font-black bg-amber-500 hover:bg-amber-600 text-black transition active:scale-95 cursor-pointer shadow-md shadow-amber-500/20 flex items-center justify-center gap-1.5"
                >
                  <BellOff className="w-4 h-4" />
                  <span>{isRoomMuted(activeRoomId) ? 'Update Mute' : 'Mute Notifications'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ))(activeConversation || muteModalPresence.data)}

      {/* ── CHAT WALLPAPER & THEME PICKER MODAL (Item 2.7) ── */}
      {wallpaperModalPresence.mounted && (activeConversation || wallpaperModalPresence.data) && ((activeConversation) => (
        <div
          onClick={() => setShowWallpaperModal(false)}
          className={`fixed inset-0 bg-black/85 backdrop-blur-xl z-[85] flex items-end sm:items-center justify-center p-0 sm:p-4 ${backdropMotionClass(wallpaperModalPresence.isClosing)}`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Chat wallpaper"
            className={`w-full max-w-md rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b shadow-2xl overflow-hidden ${sheetModalMotionClass(wallpaperModalPresence.isClosing, 'sm')} max-h-[92dvh] flex flex-col pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
              isLight ? 'bg-white border-slate-200 text-slate-900 shadow-slate-300/50' : 'bg-[#0f1114] border-white/[0.07] text-white shadow-black/90'
            }`}
          >
            {/* Modal Header */}
            <div className="relative pt-3 pb-2 px-5 sm:px-6 bg-gradient-to-b from-amber-500/15 via-yellow-500/5 to-transparent shrink-0">
              <SheetGrabHandle onDismiss={() => setShowWallpaperModal(false)} />
              <div className="flex items-center justify-between mt-1">
                <span className="text-[11px] font-black uppercase tracking-wider text-amber-500 flex items-center gap-1.5">
                  <Palette className="w-4 h-4" />
                  Chat Wallpaper &amp; Theme
                </span>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowWallpaperModal(false)
                  }}
                  className={`p-1.5 rounded-full border transition-all cursor-pointer ${
                    isLight 
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200' 
                      : 'bg-[#1a1a20] hover:bg-[#25252c] text-zinc-300 border-[#2f2f38]'
                  }`}
                  title="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Content & Options */}
            <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-4 space-y-4 custom-scrollbar">
              {/* Hero explanation */}
              <div className="space-y-1 text-center">
                <div className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center bg-amber-500/15 text-amber-400 border border-amber-500/30">
                  <Palette className="w-6 h-6" />
                </div>
                <h3 className="text-base font-black tracking-tight pt-1">
                  Wallpaper for {getContactDisplayName(activeConversation)}
                </h3>
                <p className="text-xs text-zinc-400 leading-relaxed max-w-xs mx-auto">
                  Customize the chat background for this conversation. Only you see this wallpaper.
                </p>
              </div>

              {/* Wallpaper Grid */}
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                {CHAT_WALLPAPER_PRESETS.map((preset) => {
                  const currentWallpaper = getContactWallpaper(activeConversation)
                  const isSelected = currentWallpaper === preset.id

                  return (
                    <div
                      key={preset.id}
                      onClick={() => {
                        setContactWallpaper(activeConversation, preset.id)
                      }}
                      className={`p-3 rounded-2xl border flex flex-col justify-between gap-2.5 cursor-pointer transition-all active:scale-[0.97] group relative overflow-hidden ${
                        isSelected
                          ? isLight
                            ? 'border-amber-500 ring-2 ring-amber-400/40 bg-amber-50 shadow-xs'
                            : 'border-yellow-500 ring-2 ring-yellow-500/30 bg-yellow-500/10 shadow-xs'
                          : isLight
                            ? 'bg-slate-50 hover:bg-slate-100 border-slate-200'
                            : 'bg-[#18181b] hover:bg-[#222228] border-white/[0.07]'
                      }`}
                    >
                      {/* Swatch Preview Bar */}
                      <div className={`h-14 rounded-xl border border-white/10 overflow-hidden relative flex items-center justify-center p-2 ${preset.previewClass} ${preset.className}`}>
                        {/* Sample Mini Bubble */}
                        <div className="px-2.5 py-1 rounded-lg bg-amber-500 text-black text-[10px] font-bold shadow-xs">
                          Hello 👋
                        </div>
                        {isSelected && (
                          <div className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-emerald-500 text-white flex items-center justify-center shadow-xs">
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </div>
                        )}
                      </div>

                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate leading-tight flex items-center justify-between">
                          <span>{preset.label}</span>
                          {isSelected && (
                            <span className="text-[9px] font-bold text-amber-500">Active</span>
                          )}
                        </p>
                        <p className="text-[10.5px] opacity-60 truncate leading-tight pt-0.5">
                          {preset.subtitle}
                        </p>
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Bottom Actions */}
              <div className="pt-2 flex items-center gap-2">
                {getContactWallpaper(activeConversation) !== 'default' && (
                  <button
                    type="button"
                    onClick={() => {
                      setContactWallpaper(activeConversation, 'default')
                      toast.success('Reset to default wallpaper')
                    }}
                    className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition cursor-pointer text-rose-500 hover:bg-rose-500/10 ${
                      isLight ? 'border-rose-200' : 'border-rose-500/30'
                    }`}
                  >
                    Reset
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowWallpaperModal(false)}
                  className="flex-1 py-2.5 px-4 rounded-xl text-xs font-black bg-amber-500 hover:bg-amber-600 text-black transition active:scale-95 cursor-pointer shadow-md shadow-yellow-500/20 flex items-center justify-center gap-1.5"
                >
                  <Check className="w-4 h-4" />
                  <span>Done</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ))(activeConversation || wallpaperModalPresence.data)}

      {/* ── STARRED / SAVED MESSAGES HUB MODAL (Item 2.8) ── */}
      {starredModalPresence.mounted && (
        <div
          role="presentation"
          onClick={() => setShowStarredModal(false)}
          className={`fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 ${backdropMotionClass(starredModalPresence.isClosing)}`}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Starred Messages"
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-lg max-h-[85dvh] rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b flex flex-col shadow-2xl ${sheetModalMotionClass(starredModalPresence.isClosing, 'sm')} overflow-hidden pb-[max(1rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
              isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-[#0f1114] border-white/[0.07] text-white'
            }`}
          >
            <SheetGrabHandle onDismiss={() => setShowStarredModal(false)} />

            {/* Modal Header */}
            <div className={`p-4 sm:p-5 border-b flex items-center justify-between shrink-0 ${
              isLight ? 'border-slate-100 bg-slate-50/50' : 'border-[#202026] bg-[#16161a]/60'
            }`}>
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-[#facc15] border border-amber-500/30 flex items-center justify-center shadow-xs">
                  <Star className="w-5 h-5 fill-amber-400 text-amber-400" />
                </div>
                <div>
                  <h3 className="text-base font-black tracking-tight flex items-center gap-2">
                    <span>Starred Messages</span>
                    <span className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded-full ${
                      isLight ? 'bg-amber-100 text-amber-800' : 'bg-yellow-500/10 text-[#facc15] border border-yellow-500/25'
                    }`}>
                      {activeRoomStarredMessages.length}
                    </span>
                  </h3>
                  <p className="text-xs text-zinc-400">
                    Saved messages in chat with {getContactDisplayName(activeConversation)}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowStarredModal(false)}
                className={`p-2 rounded-xl transition cursor-pointer ${
                  isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-white/10 text-zinc-400'
                }`}
                title="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Content / List */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 custom-scrollbar">
              {activeRoomStarredMessages.length === 0 ? (
                <div className="py-12 px-4 text-center space-y-3">
                  <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-500 flex items-center justify-center mx-auto">
                    <Star className="w-7 h-7 stroke-[1.8]" />
                  </div>
                  <div>
                    <h4 className="text-sm font-black">No starred messages yet</h4>
                    <p className="text-xs text-zinc-400 max-w-xs mx-auto pt-1">
                      Star important messages, photos, links, or notes to easily find them here anytime.
                    </p>
                  </div>
                  <p className="text-[11px] text-amber-500/80 font-medium">
                    Tip: Hover over or tap any message in chat and select "Star Message".
                  </p>
                </div>
              ) : (
                activeRoomStarredMessages.map((sMsg) => {
                  const isMine = sameId(sMsg.user_id, chatUser?.id)
                  const senderName = isMine ? 'You' : (sMsg.sender_name || getContactDisplayName(activeConversation))
                  const starredText = getMeaningfulMessageText(sMsg)

                  return (
                    <div
                      key={sMsg.id}
                      className={`p-3.5 rounded-2xl border transition-all space-y-2.5 group ${
                        isLight 
                          ? 'bg-slate-50 hover:bg-slate-100/80 border-slate-200' 
                          : 'bg-[#18181b] hover:bg-[#1e1e24] border-white/[0.07]'
                      }`}
                    >
                      {/* Message meta */}
                      <div className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <span className={`font-bold ${isMine ? 'text-amber-500' : 'text-emerald-500'}`}>
                            {senderName}
                          </span>
                          <span className="text-[10px] opacity-60">
                            {formatMessageTime(sMsg.created_at)}
                          </span>
                        </div>

                        {/* Top action: Unstar */}
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            toggleStarMessage(sMsg)
                          }}
                          className={`p-1.5 rounded-lg text-amber-400 hover:text-rose-400 transition cursor-pointer ${
                            isLight ? 'hover:bg-slate-200' : 'hover:bg-white/10'
                          }`}
                          title="Unstar message"
                        >
                          <Star className="w-4 h-4 fill-amber-400 hover:fill-none" />
                        </button>
                      </div>

                      {/* Content Preview */}
                      {sMsg.media_url ? (
                        <div className="space-y-2">
                          <div className="rounded-xl overflow-hidden max-h-48 border border-black/10 bg-black/20 flex items-center justify-center">
                            <img
                              src={resolveMediaUrl(sMsg.media_url)}
                              alt="Starred media"
                              className="max-h-48 w-full object-cover rounded-xl"
                            />
                          </div>
                          {starredText && (
                            <p className="text-xs leading-relaxed break-words line-clamp-3 select-text">
                              {starredText}
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs leading-relaxed break-words line-clamp-4 select-text">
                          {starredText || <span className="italic opacity-60">Empty message</span>}
                        </p>
                      )}

                      {/* Bottom Quick Actions: Jump to chat & Copy text */}
                      <div className="flex items-center justify-between pt-1 border-t border-black/5 dark:border-white/5">
                        <span className="text-[10px] opacity-50">
                          {sMsg.starredAt ? `Starred ${new Date(sMsg.starredAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : ''}
                        </span>

                        <div className="flex items-center gap-2">
                          {starredText && (
                            <button
                              type="button"
                              onClick={async () => {
                                triggerHaptic('light')
                                const ok = await copyTextToClipboard(starredText)
                                if (ok) toast.success('Text copied')
                              }}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition flex items-center gap-1 cursor-pointer ${
                                isLight 
                                  ? 'border-slate-300 hover:bg-slate-200 text-slate-700' 
                                  : 'border-zinc-700 hover:bg-white/10 text-zinc-300'
                              }`}
                            >
                              <Copy className="w-3 h-3" />
                              <span>Copy</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light')
                              setShowStarredModal(false)
                              setShowContactInfoModal(false)
                              setTimeout(() => {
                                const targetEl = document.getElementById(`msg-${sMsg.id}`)
                                if (targetEl) {
                                  targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' })
                                  targetEl.classList.add('ring-4', 'ring-amber-400', 'ring-offset-2')
                                  setTimeout(() => {
                                    targetEl.classList.remove('ring-4', 'ring-amber-400', 'ring-offset-2')
                                  }, 2200)
                                } else {
                                  toast.info('Message is further up in history')
                                }
                              }, 180)
                            }}
                            className="px-3 py-1 rounded-lg text-[11px] font-bold bg-amber-500 hover:bg-amber-600 text-black transition flex items-center gap-1 cursor-pointer shadow-xs active:scale-95"
                          >
                            <span>Go to message</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            {/* Modal Footer */}
            {activeRoomStarredMessages.length > 0 && (
              <div className={`p-3 border-t text-center shrink-0 ${
                isLight ? 'border-slate-100 bg-slate-50/50' : 'border-[#202026] bg-[#16161a]/60'
              }`}>
                <p className="text-[11px] text-zinc-400">
                  Starred messages are private to your device &amp; session.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── DRAG & DROP LUXURY VIEWPORT DROPZONE OVERLAY (Item 4) ── */}
      {dragOverlayPresence.mounted && (activeConversation || dragOverlayPresence.data) && (
        <div className={`fixed inset-0 z-50 bg-black/60 backdrop-blur-md flex flex-col items-center justify-center p-6 select-none pointer-events-none ${backdropMotionClass(dragOverlayPresence.isClosing)}`}>
          <div className={`w-full max-w-md border-2 border-dashed border-[#facc15] bg-[#18181b]/95 rounded-3xl p-8 flex flex-col items-center justify-center gap-4 text-center shadow-2xl shadow-yellow-500/25 ${modalMotionClass(dragOverlayPresence.isClosing)}`}>
            <div className="w-20 h-20 rounded-3xl bg-yellow-400/10 border border-yellow-400/30 flex items-center justify-center text-[#facc15] animate-bounce">
              <Upload className="w-10 h-10 stroke-[2.2]" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-lg font-black text-white tracking-tight">
                Drop photos to send
              </h3>
              <p className="text-xs text-zinc-400 font-medium max-w-xs">
                Drop your image here to preview, crop, add captions, and send to{' '}
                <span className="text-[#facc15] font-bold">
                  {getContactDisplayName(activeConversation || dragOverlayPresence.data) || 'chat'}
                </span>
              </p>
            </div>
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-[11px] text-zinc-300 font-mono">
              <ImageIcon className="w-3.5 h-3.5 text-[#facc15]" />
              <span>Supports JPG, PNG, WEBP, GIF, PDF</span>
            </div>
          </div>
        </div>
      )}

      {/* ── PWA & APK INSTALL MODAL ── */}
      {pwaInstallPresence.mounted && (
        <div
          onClick={() => setShowPwaInstallModal(false)}
          className={`fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 ${backdropMotionClass(pwaInstallPresence.isClosing)}`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            ref={pwaDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Install app"
            tabIndex={-1}
            className={`w-full max-w-sm rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b shadow-2xl p-5 sm:p-6 space-y-4 ${sheetModalMotionClass(pwaInstallPresence.isClosing, 'sm')} pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 ${
              isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-[#0f1114] border-white/[0.07] text-white'
            }`}
          >
            <SheetGrabHandle onDismiss={() => setShowPwaInstallModal(false)} />

            <div className="flex items-center justify-between pb-1 border-b border-inherit">
              <span className="text-xs font-black uppercase tracking-wider text-[#facc15]">Install App</span>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setShowPwaInstallModal(false)
                }}
                title="Close install dialog"
                aria-label="Close install dialog"
                className="rounded-xl p-1 opacity-60 transition hover:opacity-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-center space-y-2">
              <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-tr from-[#facc15] to-[#eab308] p-0.5 flex items-center justify-center text-[#09090b] shadow-lg shadow-yellow-500/20 font-black text-2xl overflow-hidden">
                <div className="w-full h-full rounded-[14px] bg-[#09090b] flex items-center justify-center overflow-hidden">
                  <img src="/logo192.png" alt="JDLX Chat" className="w-full h-full object-contain rounded-[14px]" />
                </div>
              </div>
              <div>
                <h3 className="text-base font-black">Get JDLX Chat App</h3>
                <p className={`text-xs ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                  Install for the fastest experience, instant push alerts, and direct home screen access.
                </p>
              </div>
            </div>

            {deferredPrompt ? (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await deferredPrompt.prompt()
                    const choice = await deferredPrompt.userChoice
                    if (choice?.outcome === 'accepted') {
                      setDeferredPrompt(null)
                      setIsPwaInstalled(true)
                      setShowPwaInstallModal(false)
                    }
                  } catch {
                    /* fallback */
                  }
                }}
                className="w-full py-3 rounded-2xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#09090b] font-black text-xs shadow-md shadow-yellow-500/20 active:scale-98 transition flex items-center justify-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Install JDLX Chat Now</span>
              </button>
            ) : /iphone|ipad|ipod/i.test(navigator?.userAgent || '') ? (
              <div className={`p-3.5 rounded-2xl border text-xs space-y-2 text-left ${
                isLight ? 'bg-amber-50/70 border-amber-200 text-amber-900' : 'bg-yellow-500/10 border-yellow-500/30 text-zinc-200'
              }`}>
                <p className="font-bold">To install on iOS Safari:</p>
                <ol className="list-decimal list-inside space-y-1 text-[11px] opacity-90">
                  <li>Tap the <strong>Share</strong> button (⎋) at bottom of Safari</li>
                  <li>Scroll down and tap <strong>Add to Home Screen</strong> (⊞)</li>
                  <li>Tap <strong>Add</strong> at top-right to launch standalone</li>
                </ol>
              </div>
            ) : (
              <div className="space-y-2">
                <a
                  href="/downloads/official-chat.apk"
                  download="official-chat.apk"
                  className="w-full py-3 rounded-2xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#09090b] font-black text-xs shadow-md shadow-yellow-500/20 active:scale-98 transition flex items-center justify-center gap-2 cursor-pointer text-center"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Android APK</span>
                </a>
                <p className="text-[10px] text-center opacity-60">
                  Or tap browser menu (⋮) &gt; "Add to Home screen" / "Install app"
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── POLISHED CONFIRMATION DIALOG (Item 3.5: Luxury Animated Action Sheet) ── */}
      {confirmDialogPresence.mounted && ((confirmDialog) => {
        if (!confirmDialog) return null
        return (
        <div
          role="presentation"
          onClick={() => setConfirmDialog(null)}
          className={`fixed inset-0 z-[70] bg-black/75 backdrop-blur-md flex items-center justify-center p-4 ${backdropMotionClass(confirmDialogPresence.isClosing)}`}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-dialog-title"
            aria-describedby="confirm-dialog-message"
            ref={confirmDialogRef}
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-sm rounded-[28px] border p-5 sm:p-6 space-y-5 shadow-2xl ${modalMotionClass(confirmDialogPresence.isClosing)} origin-center relative overflow-hidden ${
              isLight 
                ? 'bg-white/95 border-slate-200 text-slate-900 shadow-slate-900/15' 
                : 'bg-[#141418]/95 border-[#282830] text-white shadow-black/90'
            }`}
          >
            {/* Ambient Backlight Glow */}
            <div className={`absolute -top-12 -left-12 w-36 h-36 rounded-full blur-3xl pointer-events-none -z-10 ${
              confirmDialog.destructive 
                ? 'bg-rose-500/25' 
                : 'bg-amber-500/25'
            }`} />

            {/* Top Close Button (for desktop/mouse users) */}
            <button
              type="button"
              onClick={() => setConfirmDialog(null)}
              className={`absolute top-4 right-4 p-1.5 rounded-xl transition cursor-pointer ${
                isLight ? 'hover:bg-slate-100 text-slate-500' : 'hover:bg-white/10 text-zinc-400'
              }`}
              title="Cancel (Esc)"
            >
              <X className="w-4 h-4" />
            </button>

            {/* Icon & Title Cluster */}
            <div className="flex items-start gap-3.5">
              <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border shadow-xs ${
                confirmDialog.destructive
                  ? 'bg-rose-500/15 text-rose-500 border-rose-500/30 shadow-rose-500/10'
                  : 'bg-amber-500/15 text-amber-500 dark:text-[#facc15] border-amber-500/30 shadow-yellow-500/10'
              }`}>
                {confirmDialog.icon === 'ban' ? (
                  <Ban className="w-6 h-6 stroke-[2.2]" />
                ) : confirmDialog.icon === 'logout' ? (
                  <LogOut className="w-6 h-6 stroke-[2.2]" />
                ) : confirmDialog.icon === 'check' ? (
                  <Check className="w-6 h-6 stroke-[2.4]" />
                ) : confirmDialog.destructive ? (
                  <Trash2 className="w-6 h-6 stroke-[2.2]" />
                ) : (
                  <AlertTriangle className="w-6 h-6 stroke-[2.2]" />
                )}
              </div>

              <div className="space-y-1 pt-0.5 min-w-0 pr-6">
                <h3 id="confirm-dialog-title" className="text-base font-black tracking-tight leading-snug">
                  {confirmDialog.title || 'Are you sure?'}
                </h3>
                <p id="confirm-dialog-message" className={`text-xs leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                  {confirmDialog.message}
                </p>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                autoFocus
                onClick={() => setConfirmDialog(null)}
                className={`flex-1 py-2.5 px-4 rounded-xl text-xs font-bold border transition-all active:scale-95 cursor-pointer text-center ${
                  isLight 
                    ? 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700' 
                    : 'bg-[#1e1e24] hover:bg-[#282832] border-[#2c2c36] text-zinc-300'
                }`}
              >
                {confirmDialog.cancelLabel || 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = confirmDialog.onConfirm
                  setConfirmDialog(null)
                  if (action) {
                    Promise.resolve().then(action).catch((err) => {
                      console.warn('Confirm action failed:', err)
                      toast.error('Something went wrong. Please try again.')
                    })
                  }
                }}
                className={`flex-1 py-2.5 px-4 rounded-xl text-xs font-black transition-all active:scale-95 cursor-pointer flex items-center justify-center gap-1.5 shadow-md ${
                  confirmDialog.destructive 
                    ? 'bg-gradient-to-r from-rose-600 to-rose-700 hover:from-rose-500 hover:to-rose-600 text-white shadow-rose-600/25' 
                    : 'bg-gradient-to-r from-[#facc15] to-[#eab308] hover:from-amber-400 hover:to-amber-500 text-black shadow-yellow-500/25'
                }`}
              >
                <span>{confirmDialog.confirmLabel || 'Confirm'}</span>
              </button>
            </div>
          </div>
        </div>
        )
      })(confirmDialog || confirmDialogPresence.data)}

      {/* ── DESKTOP PRIVACY SHIELD OVERLAY (ACTIVATES ON PRINT-SCREEN, SNIPPING TOOL & DESKTOP WINDOW BLUR) ── */}
      {showShield && (
        <div
          onClick={dismissShield}
          role="alert"
          aria-live="assertive"
          className="fixed inset-0 z-[999999] flex flex-col items-center justify-center p-6 text-center select-none bg-[#090a0c]/98 backdrop-blur-2xl animate-in fade-in duration-75 cursor-pointer"
        >
          <div className="relative mb-5 flex items-center justify-center">
            <div className="absolute -inset-4 rounded-full bg-gradient-to-tr from-amber-500/30 to-yellow-400/20 blur-xl animate-pulse" />
            <div className="relative w-20 h-20 rounded-3xl bg-amber-500/15 border-2 border-yellow-500/40 text-[#facc15] flex items-center justify-center shadow-2xl shadow-yellow-500/20">
              <ShieldAlert className="w-10 h-10" />
            </div>
          </div>
          
          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-yellow-500/15 border border-yellow-500/30 text-[#facc15] text-[11px] font-black uppercase tracking-wider mb-3">
            <Lock className="w-3.5 h-3.5" />
            <span>Screenshot &amp; Screen Capture Restricted</span>
          </div>

          <h2 className="text-xl sm:text-2xl font-black text-white max-w-md tracking-tight">
            JDLX Privacy Shield Active
          </h2>

          <p className="text-xs sm:text-sm text-zinc-400 max-w-sm mt-2 leading-relaxed">
            This chat, profile and media are protected. Screen capture, snipping tool, and unauthorized recordings are blocked to safeguard privacy.
          </p>

          <div className="mt-6 flex items-center gap-2 px-4 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-zinc-300 font-medium hover:bg-white/10 transition">
            <span>Click anywhere to resume</span>
          </div>
        </div>
      )}

      {/* ── INCOMING CALL MODAL / ACTIVE CALL SCREEN ── */}
      <IncomingCallModal />
      <CallScreen />
      {/* Post-call summary + the call history sheet they can open from */}
      <CallEndedScreen />
      <CallHistorySheet />

      {/* ── INNOVATION ORDER 1 MODALS (MOOD, RECONNECT, PRIVACY SHIELD, APP-ONLY FALLBACK) ── */}
      <MoodConnectModal
        open={showMoodModal}
        initialTab={moodModalTab}
        onClose={() => setShowMoodModal(false)}
        isLight={isLight}
      />
      <ReconnectModal
        open={showReconnectModal}
        onClose={() => setShowReconnectModal(false)}
        onOpenAppOnlyNotice={(title) => setAppOnlyNoticeTitle(title || 'JDLX Chat App Feature')}
        isLight={isLight}
      />
      <PrivacyShieldModal
        url={privacyShieldTarget?.url || ''}
        roomId={privacyShieldTarget?.roomId || null}
        senderId={privacyShieldTarget?.senderId || null}
        senderName={privacyShieldTarget?.senderName || ''}
        onClose={() => setPrivacyShieldTarget(null)}
        isLight={isLight}
      />
      {/* ── INNOVATION ORDER 2 MODALS (CAPSULES, OUR MEMORIES) ── */}
      <CapsuleComposerModal
        open={showCapsuleModal}
        onClose={() => setShowCapsuleModal(false)}
        roomId={activeRoomId}
        roomTitle={getContactDisplayName(activeConversation) || 'Chat'}
        onOpenAppOnlyNotice={(title) => setAppOnlyNoticeTitle(title || 'JDLX Chat App Feature')}
        isLight={isLight}
      />
      <MemoriesModal
        open={showMemoriesModal}
        onClose={() => setShowMemoriesModal(false)}
        activeRoomId={activeRoomId}
        onOpenAppOnlyNotice={(title) => setAppOnlyNoticeTitle(title || 'JDLX Chat App Feature')}
        isLight={isLight}
      />
      <GhostModeModal
        open={showGhostModal}
        onClose={() => setShowGhostModal(false)}
        onOpenAppOnlyNotice={(title) => setAppOnlyNoticeTitle(title || 'JDLX Chat App Feature')}
        isLight={isLight}
      />
      <StatusComposerModal
        open={showStatusComposer}
        onClose={() => setShowStatusComposer(false)}
        isLight={isLight}
      />
      <StatusViewerModal
        open={Boolean(statusViewerState && statusBundles.length > 0)}
        bundles={statusBundles}
        initialBundleIndex={statusViewerState?.bundleIndex || 0}
        initialStatusIndex={statusViewerState?.statusIndex || 0}
        onClose={() => setStatusViewerState(null)}
        onOpenComposer={() => setShowStatusComposer(true)}
        onReplyToStatus={handleReplyToStatus}
      />
      <AppOnlyFeatureNotice
        open={Boolean(appOnlyNoticeTitle)}
        featureTitle={appOnlyNoticeTitle || 'Android App Feature'}
        onClose={() => setAppOnlyNoticeTitle('')}
        isLight={isLight}
      />
    </div>
  )
}
