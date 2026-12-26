import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertCircle,
  ArrowLeft,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Minimize2,
  RotateCcw,
  RotateCw,
  Send,
  Star,
  Trash2,
  Video,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { chatMediaSource } from '../config'
import { useDecryptedMediaUrl } from '../hooks/useDecryptedMediaUrl'
import { evictEncryptedMedia } from '../utils/encryptedMedia'
import { useChatStore } from '../store/useChatStore'
import { getChatAttachmentKind, getMeaningfulMessageText } from '../utils/chatUiHelpers'
import {
  VIEWER_MAX_ZOOM,
  VIEWER_MIN_ZOOM,
  advanceVisualRotation,
  clampPanOffset,
  clampZoom,
  classifySwipeGesture,
  computeDismissDragVisuals,
  computeFocalZoomPan,
  computeLightboxViewportBox,
  computePinchZoom,
  computeStageMediaBounds,
  computeTapZoomTarget,
  computeWheelZoom,
  getRotatedMediaSize,
} from '../utils/imageViewerHelpers'
import { protectedMediaProps, useScreenProtection } from '../utils/screenProtection'
import MessageRetryButton from './MessageRetryButton'

/**
 * Unified WhatsApp-style circled "1" icon for View Once across send toggles,
 * chat bubbles, opened placeholders, and the fullscreen viewer.
 * - Default (unopened / off): clean dashed outer ring with "1" in the center.
 * - `active`: solid filled ring with bold contrast "1" (send toggle ON).
 * - `opened`: muted empty dashed ring (no "1", clearly consumed/opened).
 */
export function ViewOnceIcon({
  size = 20,
  active = false,
  opened = false,
  className = '',
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      {active ? (
        <circle cx="12" cy="12" r="10" fill="currentColor" />
      ) : (
        <>
          {/* Left solid arc + right dashed arc (classic View Once ring) */}
          <path
            d="M12 2.75A9.25 9.25 0 0 0 12 21.25"
            stroke="currentColor"
            strokeWidth={opened ? '1.7' : '1.9'}
            strokeLinecap="round"
          />
          <path
            d="M12 2.75A9.25 9.25 0 0 1 12 21.25"
            stroke="currentColor"
            strokeWidth={opened ? '1.7' : '1.9'}
            strokeLinecap="round"
            strokeDasharray="2.6 3.2"
          />
        </>
      )}
      {!opened && (
        <text
          x="12"
          y="15.8"
          textAnchor="middle"
          fill={active ? 'var(--vo-active-fg, #09090b)' : 'currentColor'}
          fontSize="11.5"
          fontWeight="700"
          fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
        >
          1
        </text>
      )}
    </svg>
  )
}

/**
 * Compact opaque WhatsApp-style bubble card for an unopened View Once photo/video.
 * Never renders the secret <img>/<video> inside the chat list (zero silhouette
 * leak, zero pre-open media download, zero DevTools URL scraping before open).
 */
export function ViewOnceBubble({
  message,
  kind,
  isUser,
  isLight,
  hasText,
  isMessageStarredFlag,
  renderMessageStatusTicks,
  onOpen,
  onCancelUpload,
  onRetryAnyMessage,
  formatMessageTime,
}) {
  const isVideo = kind === 'video'
  const isUploading = Boolean(message._uploading)
  const isFailed = Boolean(message._uploadFailed || message._failed)
  const isUnsent = isUploading || isFailed || (typeof message.id === 'number' && message.id < 0)
  const label = isVideo ? 'Video' : 'Photo'

  let subtitle = isUser ? 'Tap to preview' : 'Tap to view'
  if (isUploading) subtitle = `Uploading… ${message._uploadProgress || 0}%`
  else if (isFailed) subtitle = message._uploadFailed ? 'Upload failed' : 'Send failed'
  else if (typeof message.id === 'number' && message.id < 0) subtitle = 'Sending…'

  const surfaceClass = isUser
    ? 'bg-black/[0.08] border-black/10 text-[#09090b] hover:bg-black/[0.12]'
    : isLight
      ? 'bg-slate-100/90 border-slate-200/90 text-slate-900 hover:bg-slate-200/75'
      : 'bg-white/[0.06] border-white/[0.09] text-zinc-100 hover:bg-white/[0.1]'

  const badgeClass = isUser
    ? 'bg-[#09090b]/12 text-[#09090b]'
    : isLight
      ? 'bg-white text-teal-700 border border-slate-200/80'
      : 'bg-white/[0.08] text-teal-300'

  const metaColorClass = isUser
    ? 'text-[#09090b]/70'
    : isLight
      ? 'text-slate-500'
      : 'text-zinc-400'

  return (
    <div className={hasText ? 'mb-1.5' : ''}>
      <button
        type="button"
        disabled={isUnsent}
        aria-disabled={isUnsent}
        aria-label={isUnsent ? `${label} view once (${subtitle})` : `${label} view once — ${subtitle}`}
        onClick={(e) => {
          e.stopPropagation()
          if (isUnsent) return
          onOpen?.(message)
        }}
        className={`flex w-full min-w-[210px] sm:min-w-[232px] items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${surfaceClass} ${
          isUnsent ? 'cursor-default' : 'cursor-pointer active:scale-[0.985]'
        }`}
      >
        <span className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${badgeClass}`}>
          {isUploading ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            <ViewOnceIcon size={22} />
          )}
        </span>

        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[13px] font-semibold leading-tight">
            {isVideo ? (
              <Video className="h-3.5 w-3.5 shrink-0 opacity-75" />
            ) : (
              <ImageIcon className="h-3.5 w-3.5 shrink-0 opacity-75" />
            )}
            <span className="truncate">{label}</span>
          </span>
          <span className={`mt-0.5 block truncate text-[11px] font-medium ${metaColorClass}`}>
            {subtitle}
          </span>
        </span>

        {!hasText && !isFailed && !isUploading && (
          <span className={`flex shrink-0 items-center gap-1 self-end text-[10px] select-none ${metaColorClass}`}>
            <span className="tracking-tight">{formatMessageTime(message.created_at)}</span>
            {isMessageStarredFlag && (
              <span title="Starred message" className="inline-flex items-center text-amber-500">
                <Star className="h-2.5 w-2.5 fill-current" />
              </span>
            )}
            {isUser && renderMessageStatusTicks(message, { isFloatingDark: false })}
          </span>
        )}
      </button>

      {isUploading && (
        <div className="mt-1.5 flex items-center justify-between gap-2 px-1">
          <div className={`h-1 flex-1 overflow-hidden rounded-full ${isUser ? 'bg-black/15' : 'bg-white/15'}`}>
            <div
              style={{ width: `${Math.min(100, Math.max(4, Number(message._uploadProgress) || 0))}%` }}
              className={`h-full rounded-full transition-[width] duration-200 ${isUser ? 'bg-[#09090b]/70' : 'bg-amber-400'}`}
            />
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onCancelUpload?.(message.id)
            }}
            className={`cursor-pointer rounded-full px-2 py-0.5 text-[10px] font-semibold transition-colors ${
              isUser
                ? 'bg-black/12 text-[#09090b] hover:bg-rose-500 hover:text-white'
                : 'bg-white/10 text-zinc-200 hover:bg-rose-500 hover:text-white'
            }`}
          >
            Cancel
          </button>
        </div>
      )}

      {isFailed && (
        <div className="mt-1.5 flex items-center justify-end gap-1.5 px-1">
          <MessageRetryButton onRetry={() => onRetryAnyMessage?.(message)} label="Retry attachment" />
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onCancelUpload?.(message.id)
            }}
            title="Remove"
            aria-label="Remove failed attachment"
            className={`cursor-pointer rounded-full p-1 transition-colors ${
              isUser
                ? 'bg-black/12 text-[#09090b] hover:bg-rose-500 hover:text-white'
                : 'bg-white/10 text-zinc-200 hover:bg-rose-500 hover:text-white'
            }`}
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * Compact WhatsApp-style placeholder once a View Once photo/video has been
 * opened and burned.
 */
export function ViewOnceOpenedBubble({
  message,
  kind,
  isUser,
  isLight,
  hasText,
  renderMessageStatusTicks,
  formatMessageTime,
}) {
  const isVideo = kind === 'video'
  const metaColorClass = isUser
    ? 'text-[#09090b]/65'
    : isLight
      ? 'text-slate-500'
      : 'text-zinc-400'

  return (
    <div
      className={`flex min-w-[180px] items-center gap-2.5 rounded-xl border px-3 py-2 ${hasText ? 'mb-1.5' : ''} ${
        isUser
          ? 'border-black/10 bg-black/[0.06] text-[#09090b]/80'
          : isLight
            ? 'border-slate-200/80 bg-slate-100/75 text-slate-600'
            : 'border-white/[0.08] bg-white/[0.04] text-zinc-400'
      }`}
    >
      <ViewOnceIcon size={18} opened className="shrink-0 opacity-75" />
      <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium italic">
        {isUser ? 'Viewed' : (isVideo ? 'Opened video' : 'Opened photo')}
      </span>
      {!hasText && (
        <span className={`flex shrink-0 items-center gap-1 self-end text-[10px] select-none ${metaColorClass}`}>
          <span className="tracking-tight">{formatMessageTime(message.created_at)}</span>
          {isUser && renderMessageStatusTicks(message, { isFloatingDark: false })}
        </span>
      )}
    </div>
  )
}

/**
 * Fullscreen View Once viewer.
 * - Enables screen protection (FLAG_SECURE on native APK + web shield).
 * - Blocks context menu, drag-save, download controls, and Picture-in-Picture.
 * - Handles Escape, backdrop click outside media, and Android Back via `closeRef`.
 * - ONLY burns/consumes the message on close if the media actually loaded, so a
 *   network error or blank frame never permanently destroys unseen media.
 */
function ViewOnceViewerContent({
  message,
  isUser = false,
  isLight = false,
  senderLabel = '',
  timeLabel = '',
  closeRef,
  onDismiss,
}) {
  useScreenProtection('view_once', true)

  const rawMediaUrl = useMemo(() => (message ? chatMediaSource(message) : ''), [message])
  const encMedia = useDecryptedMediaUrl(message, rawMediaUrl)
  const mediaUrl = encMedia.encrypted ? encMedia.url : rawMediaUrl
  const isVideo = getChatAttachmentKind(message) === 'video'
  const caption = message ? getMeaningfulMessageText(message) : ''
  const isLongCaption = caption.length > 110 || caption.includes('\n')
  const displaySender = senderLabel || (isUser ? 'You' : 'Contact')
  const senderInitial = (displaySender.trim()[0] || 'J').toUpperCase()

  const [mediaState, setMediaState] = useState(() => (rawMediaUrl ? 'loading' : 'error'))
  const effectiveMediaState = encMedia.encrypted && encMedia.status !== 'ready'
    ? (encMedia.status === 'loading' ? 'loading' : 'error')
    : mediaState
  const isDecryptLocked = encMedia.encrypted && encMedia.status === 'locked'
  const [retryKey, setRetryKey] = useState(0)
  const [naturalDims, setNaturalDims] = useState(null)
  const [chromeHidden, setChromeHidden] = useState(false)
  const [captionExpanded, setCaptionExpanded] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [hasEntered, setHasEntered] = useState(false)
  const [zoom, setZoom] = useState(VIEWER_MIN_ZOOM)
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 })
  const [rotation, setRotation] = useState(0)
  const [visualRotation, setVisualRotation] = useState(0)
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 })
  const [isDraggingStage, setIsDraggingStage] = useState(false)
  const [isPinching, setIsPinching] = useState(false)
  const [isWheeling, setIsWheeling] = useState(false)
  const [isSmoothTransforming, setIsSmoothTransforming] = useState(false)
  const [stageSize, setStageSize] = useState(null)
  const [viewportBox, setViewportBox] = useState(() => (
    typeof window !== 'undefined'
      ? computeLightboxViewportBox({
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          visualViewport: window.visualViewport,
        })
      : { useVisualBox: false, left: 0, top: 0, width: 0, height: 0, isCompactHeight: false }
  ))

  const rootRef = useRef(null)
  const stageRef = useRef(null)
  const imageWrapRef = useRef(null)
  const imgElementRef = useRef(null)
  const mediaStateRef = useRef(mediaState)
  const closedRef = useRef(false)
  const consumeDispatchedRef = useRef(false)
  const activePointersRef = useRef(new Map())
  const gestureStartRef = useRef(null)
  const isPanningRef = useRef(false)
  const panStartRef = useRef({ x: 0, y: 0 })
  const pinchStateRef = useRef(null)
  const recentPinchUntilRef = useRef(0)
  const lastTapRef = useRef({ time: 0, x: 0, y: 0 })
  const tapTimerRef = useRef(null)
  const smoothTimerRef = useRef(null)
  const wheelTimerRef = useRef(null)
  const suppressClickRef = useRef(false)

  const zoomRef = useRef(zoom)
  const panRef = useRef(panOffset)
  const rotationRef = useRef(rotation)
  const viewportBoxRef = useRef(viewportBox)
  const mediaFailedRef = useRef(effectiveMediaState === 'error')
  mediaStateRef.current = effectiveMediaState
  zoomRef.current = zoom
  panRef.current = panOffset
  rotationRef.current = rotation
  viewportBoxRef.current = viewportBox
  mediaFailedRef.current = effectiveMediaState === 'error'

  useEffect(() => {
    const enterTimer = setTimeout(() => setHasEntered(true), 280)
    return () => {
      clearTimeout(enterTimer)
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current)
      if (smoothTimerRef.current) clearTimeout(smoothTimerRef.current)
      if (wheelTimerRef.current) clearTimeout(wheelTimerRef.current)
    }
  }, [])

  useEffect(() => {
    closedRef.current = false
    consumeDispatchedRef.current = false
    setMediaState(rawMediaUrl ? 'loading' : 'error')
    setRetryKey(0)
    setNaturalDims(null)
    setZoom(VIEWER_MIN_ZOOM)
    setPanOffset({ x: 0, y: 0 })
    setRotation(0)
    setVisualRotation(0)
    setDragOffset({ x: 0, y: 0 })
    setChromeHidden(false)
    setCaptionExpanded(false)
  }, [message?.id, rawMediaUrl])

  // Track visualViewport for mobile pinch/keyboard/orientation stability.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const syncViewport = () => {
      const next = computeLightboxViewportBox({
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        visualViewport: window.visualViewport,
      })
      setViewportBox((prev) => (
        prev.useVisualBox === next.useVisualBox &&
        prev.left === next.left &&
        prev.top === next.top &&
        prev.width === next.width &&
        prev.height === next.height &&
        prev.isCompactHeight === next.isCompactHeight
          ? prev
          : next
      ))
    }
    syncViewport()
    const vv = window.visualViewport
    if (vv) {
      vv.addEventListener('resize', syncViewport, { passive: true })
      vv.addEventListener('scroll', syncViewport, { passive: true })
    }
    window.addEventListener('resize', syncViewport, { passive: true })
    window.addEventListener('orientationchange', syncViewport)
    return () => {
      if (vv) {
        vv.removeEventListener('resize', syncViewport)
        vv.removeEventListener('scroll', syncViewport)
      }
      window.removeEventListener('resize', syncViewport)
      window.removeEventListener('orientationchange', syncViewport)
    }
  }, [])

  // Measure live stage area so photos fit cleanly between floating chrome.
  useLayoutEffect(() => {
    const el = stageRef.current
    if (!el || typeof window === 'undefined') return undefined
    const measureStage = () => {
      const style = window.getComputedStyle(el)
      const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0)
      const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0)
      const nextW = Math.max(0, Math.floor(el.clientWidth - padX - 2))
      const nextH = Math.max(0, Math.floor(el.clientHeight - padY - 2))
      setStageSize((prev) => (prev && prev.w === nextW && prev.h === nextH ? prev : { w: nextW, h: nextH }))
    }
    measureStage()
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measureStage)
      observer.observe(el)
      return () => observer.disconnect()
    }
    window.addEventListener('resize', measureStage, { passive: true })
    return () => window.removeEventListener('resize', measureStage)
  }, [viewportBox.isCompactHeight])

  // Track browser fullscreen state changes.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [])

  const triggerServerConsume = useCallback(() => {
    if (!message || isUser || Number(message.id) <= 0 || consumeDispatchedRef.current) return
    consumeDispatchedRef.current = true
    useChatStore.getState().consumeViewOnceMessage(message.room_id, message.id).catch(() => {})
  }, [message, isUser])

  const markLocalConsumeOnView = useCallback(() => {
    if (!message || isUser || Number(message.id) <= 0) return
    useChatStore.getState().markViewOnceConsumedLocally?.(message.room_id, message.id)
  }, [message, isUser])

  // Flush consume if the user kills/refreshes the tab while viewing a plaintext video.
  useEffect(() => {
    if (isUser || !message || Number(message.id) <= 0 || typeof window === 'undefined') return undefined
    const onPageHide = () => {
      if (mediaStateRef.current === 'ready') triggerServerConsume()
    }
    window.addEventListener('pagehide', onPageHide)
    return () => window.removeEventListener('pagehide', onPageHide)
  }, [isUser, message, triggerServerConsume])

  const handleClose = useCallback(() => {
    if (!message || closedRef.current) return
    closedRef.current = true
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {})
    }
    if (!isUser && Number(message.id) > 0 && mediaStateRef.current === 'ready') {
      triggerServerConsume()
    }
    if (!isUser && message.media_url && message._encMedia?.keyB64) {
      evictEncryptedMedia(message.media_url, message._encMedia.keyB64)
    }
    onDismiss?.()
  }, [message, isUser, onDismiss, triggerServerConsume])

  useEffect(() => {
    if (closeRef) closeRef.current = handleClose
    return () => {
      if (closeRef && closeRef.current === handleClose) closeRef.current = null
    }
  }, [closeRef, handleClose])

  const triggerSmoothTransform = useCallback(() => {
    setIsSmoothTransforming(true)
    if (smoothTimerRef.current) clearTimeout(smoothTimerRef.current)
    smoothTimerRef.current = setTimeout(() => setIsSmoothTransforming(false), 240)
  }, [])

  const getBaseMediaSize = useCallback(() => {
    const el = imgElementRef.current
    if (!el) return { width: 0, height: 0 }
    if (el.offsetWidth > 0 && el.offsetHeight > 0) {
      return { width: el.offsetWidth, height: el.offsetHeight }
    }
    const rect = el.getBoundingClientRect()
    const z = Math.max(1, zoomRef.current || 1)
    return { width: rect.width / z, height: rect.height / z }
  }, [])

  const applyZoom = useCallback((nextZoomOrUpdater, nextPan = null) => {
    triggerSmoothTransform()
    setZoom((prev) => {
      const raw = typeof nextZoomOrUpdater === 'function' ? nextZoomOrUpdater(prev) : nextZoomOrUpdater
      const clamped = clampZoom(raw)
      zoomRef.current = clamped
      if (clamped <= 1.01) {
        const zero = { x: 0, y: 0 }
        panRef.current = zero
        setPanOffset(zero)
        return VIEWER_MIN_ZOOM
      }
      if (nextPan) {
        panRef.current = nextPan
        setPanOffset(nextPan)
      } else {
        const base = getBaseMediaSize()
        const rotated = getRotatedMediaSize(base.width, base.height, rotationRef.current)
        const vp = viewportBoxRef.current
        setPanOffset((currPan) => {
          const clampedPan = clampPanOffset(currPan, {
            zoom: clamped,
            mediaWidth: rotated.width,
            mediaHeight: rotated.height,
            viewportWidth: vp.width || (typeof window !== 'undefined' ? window.innerWidth : 0),
            viewportHeight: vp.height || (typeof window !== 'undefined' ? window.innerHeight : 0),
          })
          panRef.current = clampedPan
          return clampedPan
        })
      }
      return clamped
    })
  }, [getBaseMediaSize, triggerSmoothTransform])

  const rotateBy90 = useCallback(() => {
    triggerSmoothTransform()
    setRotation((prev) => {
      const next = (prev + 90) % 360
      rotationRef.current = next
      setVisualRotation((v) => advanceVisualRotation(v, next))
      if (zoomRef.current > 1.01) {
        const base = getBaseMediaSize()
        const rotated = getRotatedMediaSize(base.width, base.height, next)
        const vp = viewportBoxRef.current
        setPanOffset((currPan) => {
          const clampedPan = clampPanOffset(currPan, {
            zoom: zoomRef.current,
            mediaWidth: rotated.width,
            mediaHeight: rotated.height,
            viewportWidth: vp.width || (typeof window !== 'undefined' ? window.innerWidth : 0),
            viewportHeight: vp.height || (typeof window !== 'undefined' ? window.innerHeight : 0),
          })
          panRef.current = clampedPan
          return clampedPan
        })
      }
      return next
    })
  }, [getBaseMediaSize, triggerSmoothTransform])

  const resetAllTransforms = useCallback(() => {
    triggerSmoothTransform()
    zoomRef.current = VIEWER_MIN_ZOOM
    panRef.current = { x: 0, y: 0 }
    rotationRef.current = 0
    setZoom(VIEWER_MIN_ZOOM)
    setPanOffset({ x: 0, y: 0 })
    setRotation(0)
    setVisualRotation((v) => advanceVisualRotation(v, 0))
  }, [triggerSmoothTransform])

  const toggleFullscreen = useCallback(() => {
    if (typeof document === 'undefined') return
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {})
    } else if (rootRef.current?.requestFullscreen) {
      rootRef.current.requestFullscreen().catch(() => {})
    }
  }, [])

  // Keyboard shortcuts matching ImageLightboxModal (Escape, R, F, +, -, 0).
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        handleClose()
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const key = e.key.toLowerCase()
      if (key === 'f') {
        e.preventDefault()
        toggleFullscreen()
        return
      }
      if (isVideo || mediaFailedRef.current) return
      if (key === 'r') {
        e.preventDefault()
        rotateBy90()
      } else if (key === '+' || key === '=') {
        e.preventDefault()
        applyZoom((z) => +(z + 0.5).toFixed(2))
      } else if (key === '-' || key === '_') {
        e.preventDefault()
        applyZoom((z) => +(z - 0.5).toFixed(2))
      } else if (key === '0') {
        e.preventDefault()
        resetAllTransforms()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [applyZoom, handleClose, isVideo, resetAllTransforms, rotateBy90, toggleFullscreen])

  // Non-passive wheel and 2-finger pinch listeners for smooth 60fps zooming.
  useEffect(() => {
    const el = stageRef.current
    if (!el || isVideo) return undefined

    const getCenter = () => {
      const rect = el.getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    }

    const onWheel = (e) => {
      if (mediaFailedRef.current) return
      e.preventDefault()
      const currZoom = zoomRef.current
      const nextZoom = computeWheelZoom(currZoom, e.deltaY, e.deltaMode)
      if (Math.abs(nextZoom - currZoom) < 0.001 && nextZoom > VIEWER_MIN_ZOOM) return

      setIsSmoothTransforming(false)
      setIsWheeling(true)
      if (wheelTimerRef.current) clearTimeout(wheelTimerRef.current)
      wheelTimerRef.current = setTimeout(() => setIsWheeling(false), 140)

      if (nextZoom <= 1.01) {
        zoomRef.current = VIEWER_MIN_ZOOM
        panRef.current = { x: 0, y: 0 }
        setZoom(VIEWER_MIN_ZOOM)
        setPanOffset({ x: 0, y: 0 })
        return
      }

      const center = getCenter()
      const base = getBaseMediaSize()
      const vp = viewportBoxRef.current
      const nextPan = computeFocalZoomPan({
        focalX: e.clientX,
        focalY: e.clientY,
        centerX: center.x,
        centerY: center.y,
        currentZoom: currZoom,
        nextZoom,
        currentPan: panRef.current,
        mediaWidth: base.width,
        mediaHeight: base.height,
        viewportWidth: vp.width || window.innerWidth,
        viewportHeight: vp.height || window.innerHeight,
        rotation: rotationRef.current,
      })
      zoomRef.current = nextZoom
      panRef.current = nextPan
      setZoom(nextZoom)
      setPanOffset(nextPan)
    }

    const onTouchStart = (e) => {
      if (e.target instanceof Element && e.target.closest('button')) return
      if (e.touches.length === 2) {
        if (mediaFailedRef.current) return
        e.preventDefault()
        isPanningRef.current = false
        gestureStartRef.current = null
        setIsDraggingStage(false)
        setIsSmoothTransforming(false)
        setIsPinching(true)
        setDragOffset({ x: 0, y: 0 })
        if (tapTimerRef.current) {
          clearTimeout(tapTimerRef.current)
          tapTimerRef.current = null
        }
        const t0 = e.touches[0]
        const t1 = e.touches[1]
        pinchStateRef.current = {
          prevDist: Math.max(1, Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY)),
          prevMidX: (t0.clientX + t1.clientX) / 2,
          prevMidY: (t0.clientY + t1.clientY) / 2,
        }
        suppressClickRef.current = true
      }
    }

    const onTouchMove = (e) => {
      if (e.touches.length === 2 && pinchStateRef.current) {
        e.preventDefault()
        const t0 = e.touches[0]
        const t1 = e.touches[1]
        const dist = Math.max(1, Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY))
        const midX = (t0.clientX + t1.clientX) / 2
        const midY = (t0.clientY + t1.clientY) / 2
        const ps = pinchStateRef.current
        const currZoom = zoomRef.current
        const nextZoom = computePinchZoom(currZoom, ps.prevDist, dist, VIEWER_MIN_ZOOM, VIEWER_MAX_ZOOM)
        const center = getCenter()
        const base = getBaseMediaSize()
        const vp = viewportBoxRef.current
        const nextPan = computeFocalZoomPan({
          focalX: midX,
          focalY: midY,
          centerX: center.x,
          centerY: center.y,
          currentZoom: currZoom,
          nextZoom,
          currentPan: panRef.current,
          panDeltaX: midX - ps.prevMidX,
          panDeltaY: midY - ps.prevMidY,
          mediaWidth: base.width,
          mediaHeight: base.height,
          viewportWidth: vp.width || window.innerWidth,
          viewportHeight: vp.height || window.innerHeight,
          rotation: rotationRef.current,
        })
        ps.prevDist = dist
        ps.prevMidX = midX
        ps.prevMidY = midY
        zoomRef.current = nextZoom
        panRef.current = nextPan
        setZoom(nextZoom)
        setPanOffset(nextPan)
      }
    }

    const onTouchEnd = (e) => {
      if (e.touches.length < 2 && pinchStateRef.current) {
        pinchStateRef.current = null
        setIsPinching(false)
        recentPinchUntilRef.current = performance.now() + 260
        suppressClickRef.current = true
        setTimeout(() => {
          if (!pinchStateRef.current) suppressClickRef.current = false
        }, 120)

        if (zoomRef.current <= 1.04) {
          triggerSmoothTransform()
          zoomRef.current = VIEWER_MIN_ZOOM
          panRef.current = { x: 0, y: 0 }
          setZoom(VIEWER_MIN_ZOOM)
          setPanOffset({ x: 0, y: 0 })
        } else if (e.touches.length === 1) {
          const rem = e.touches[0]
          isPanningRef.current = true
          setIsDraggingStage(true)
          panStartRef.current = {
            x: rem.clientX - panRef.current.x,
            y: rem.clientY - panRef.current.y,
          }
        }
      }
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('touchstart', onTouchStart, { passive: false })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', onTouchEnd, { passive: true })
    el.addEventListener('touchcancel', onTouchEnd, { passive: true })
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [getBaseMediaSize, isVideo, triggerSmoothTransform])

  const handleStagePointerDown = useCallback((e) => {
    if (isVideo) return
    if (e.target instanceof Element && e.target.closest('button')) return
    if (e.pointerType === 'mouse' && e.button !== 0) return

    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (activePointersRef.current.size >= 2) {
      isPanningRef.current = false
      gestureStartRef.current = null
      setIsDraggingStage(false)
      setDragOffset({ x: 0, y: 0 })
      if (tapTimerRef.current) {
        clearTimeout(tapTimerRef.current)
        tapTimerRef.current = null
      }
      return
    }

    const insideImage = Boolean(imageWrapRef.current && imageWrapRef.current.contains(e.target))
    gestureStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      time: performance.now(),
      moved: false,
      axis: null,
      insideImage,
    }

    if (zoomRef.current > 1.01) {
      isPanningRef.current = true
      setIsDraggingStage(true)
      setIsSmoothTransforming(false)
      panStartRef.current = { x: e.clientX - panRef.current.x, y: e.clientY - panRef.current.y }
    } else {
      setIsDraggingStage(false)
    }

    try { e.currentTarget.setPointerCapture(e.pointerId) } catch {}
  }, [isVideo])

  const handleStagePointerMove = useCallback((e) => {
    if (isVideo || !activePointersRef.current.has(e.pointerId)) return
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pinchStateRef.current || activePointersRef.current.size >= 2) return

    const start = gestureStartRef.current
    if (!start) return

    const dx = e.clientX - start.x
    const dy = e.clientY - start.y
    if (!start.moved && Math.hypot(dx, dy) > 6) {
      start.moved = true
      suppressClickRef.current = true
      if (tapTimerRef.current) {
        clearTimeout(tapTimerRef.current)
        tapTimerRef.current = null
      }
    }
    if (!start.moved) return

    if (zoomRef.current > 1.01 && isPanningRef.current) {
      const base = getBaseMediaSize()
      const rotated = getRotatedMediaSize(base.width, base.height, rotationRef.current)
      const vp = viewportBoxRef.current
      const clamped = clampPanOffset(
        { x: e.clientX - panStartRef.current.x, y: e.clientY - panStartRef.current.y },
        {
          zoom: zoomRef.current,
          mediaWidth: rotated.width,
          mediaHeight: rotated.height,
          viewportWidth: vp.width || (typeof window !== 'undefined' ? window.innerWidth : 0),
          viewportHeight: vp.height || (typeof window !== 'undefined' ? window.innerHeight : 0),
        }
      )
      panRef.current = clamped
      setPanOffset(clamped)
      return
    }

    if (zoomRef.current <= 1.01 && !mediaFailedRef.current && performance.now() >= recentPinchUntilRef.current) {
      setIsDraggingStage(true)
      if (!start.axis) {
        start.axis = Math.abs(dy) > Math.abs(dx) * 1.15 ? 'y' : 'x'
      }
      if (start.axis === 'y') {
        setDragOffset({ x: 0, y: dy < 0 ? dy * 0.25 : dy })
      } else {
        setDragOffset({ x: dx * 0.25, y: 0 })
      }
    }
  }, [getBaseMediaSize, isVideo])

  const finishStagePointer = useCallback((e, isCancel = false) => {
    if (isVideo) return
    activePointersRef.current.delete(e.pointerId)
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch {}

    if (pinchStateRef.current) {
      setIsDraggingStage(false)
      return
    }

    const wasPanning = isPanningRef.current
    isPanningRef.current = false
    setIsDraggingStage(false)

    const start = gestureStartRef.current
    if (activePointersRef.current.size === 0) {
      gestureStartRef.current = null
    }

    if (isCancel || !start || performance.now() < recentPinchUntilRef.current) {
      setDragOffset({ x: 0, y: 0 })
      return
    }

    if (start.moved) {
      const dt = Math.max(16, performance.now() - start.time)
      const dx = e.clientX - start.x
      const dy = e.clientY - start.y
      setDragOffset({ x: 0, y: 0 })

      if (!wasPanning && zoomRef.current <= 1.01 && !mediaFailedRef.current) {
        const action = classifySwipeGesture({
          dx: start.axis === 'y' ? 0 : dx,
          dy: start.axis === 'x' ? 0 : dy,
          velocityX: dx / dt,
          velocityY: dy / dt,
          canBrowse: false,
        })
        if (action === 'dismiss') {
          handleClose()
        }
      }

      setTimeout(() => { suppressClickRef.current = false }, 80)
      return
    }

    if (suppressClickRef.current || e.button > 0) return

    if (!start.insideImage) {
      handleClose()
      return
    }

    if (mediaFailedRef.current) return

    const now = performance.now()
    const prevTap = lastTapRef.current
    if (now - prevTap.time < 260 && Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) < 30) {
      if (tapTimerRef.current) {
        clearTimeout(tapTimerRef.current)
        tapTimerRef.current = null
      }
      lastTapRef.current = { time: 0, x: 0, y: 0 }
      const base = getBaseMediaSize()
      const stageRect = stageRef.current?.getBoundingClientRect() || imgElementRef.current?.getBoundingClientRect()
      const vp = viewportBoxRef.current
      const target = computeTapZoomTarget({
        clientX: e.clientX,
        clientY: e.clientY,
        rect: stageRect,
        currentZoom: zoomRef.current,
        viewportWidth: vp.width || (typeof window !== 'undefined' ? window.innerWidth : 0),
        viewportHeight: vp.height || (typeof window !== 'undefined' ? window.innerHeight : 0),
        mediaWidth: base.width,
        mediaHeight: base.height,
        rotation: rotationRef.current,
      })
      applyZoom(target.zoom, target.panOffset)
    } else {
      lastTapRef.current = { time: now, x: e.clientX, y: e.clientY }
      if (zoomRef.current <= 1.01) {
        if (tapTimerRef.current) clearTimeout(tapTimerRef.current)
        tapTimerRef.current = setTimeout(() => {
          setChromeHidden((prev) => !prev)
          tapTimerRef.current = null
        }, 235)
      }
    }
  }, [applyZoom, getBaseMediaSize, handleClose, isVideo])

  const hasActiveTransform = !isVideo && (zoom > 1.01 || (rotation % 360 !== 0))
  const effectiveChromeHidden = !isVideo && chromeHidden && mediaState === 'ready' && zoom <= 1.01
  const dismissVisuals = useMemo(
    () => (!isVideo && zoom <= 1.01 && Math.abs(dragOffset.y) > 0
      ? computeDismissDragVisuals(dragOffset.y)
      : { scale: 1, backdropOpacity: 1 }),
    [isVideo, zoom, dragOffset.y]
  )
  const mediaBounds = useMemo(
    () => (stageSize && !isVideo
      ? computeStageMediaBounds({
          stageWidth: stageSize.w,
          stageHeight: stageSize.h,
          rotation,
          isAvatar: false,
        })
      : null),
    [stageSize, isVideo, rotation]
  )

  const isDirectGesture = isDraggingStage || isPinching || isWheeling
  const imageTransformStyle = {
    transform: zoom > 1.01
      ? `translate3d(${panOffset.x}px, ${panOffset.y}px, 0) scale(${zoom}) rotate(${visualRotation}deg)`
      : `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0) scale(${dismissVisuals.scale}) rotate(${visualRotation}deg)`,
    transition: isDirectGesture
      ? 'none'
      : isSmoothTransforming
        ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'
        : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
    willChange: isDirectGesture || hasActiveTransform ? 'transform' : undefined,
    cursor: effectiveMediaState === 'error'
      ? 'default'
      : zoom > 1.01
        ? (isDraggingStage ? 'grabbing' : 'grab')
        : 'zoom-in',
  }

  const imgInlineStyle = mediaBounds
    ? {
        ...imageTransformStyle,
        maxWidth: `${mediaBounds.maxWidth}px`,
        maxHeight: `${mediaBounds.maxHeight}px`,
      }
    : imageTransformStyle

  const backdropBaseRgb = isLight ? '248, 250, 252' : '5, 5, 8'
  const backdropAlpha = 0.98 * dismissVisuals.backdropOpacity
  const rootViewportStyle = viewportBox.useVisualBox
    ? {
        backgroundColor: `rgba(${backdropBaseRgb}, ${backdropAlpha})`,
        left: `${viewportBox.left}px`,
        top: `${viewportBox.top}px`,
        width: `${viewportBox.width}px`,
        height: `${viewportBox.height}px`,
        right: 'auto',
        bottom: 'auto',
      }
    : {
        backgroundColor: `rgba(${backdropBaseRgb}, ${backdropAlpha})`,
      }

  const glassCircleClass = isLight
    ? 'bg-white/85 hover:bg-white text-slate-800 border border-slate-200/90 shadow-lg backdrop-blur-xl'
    : 'bg-zinc-900/75 hover:bg-white/15 text-white border border-white/15 shadow-xl backdrop-blur-xl'

  const resolutionBadge = !isVideo && naturalDims?.src === mediaUrl && naturalDims.w > 0
    ? `${naturalDims.w}×${naturalDims.h}`
    : ''

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={isVideo ? 'View once video' : 'View once photo'}
      onClick={(e) => {
        if (e.target === e.currentTarget && !suppressClickRef.current) {
          handleClose()
        }
      }}
      style={rootViewportStyle}
      className={`fixed inset-0 z-[125] select-none overflow-hidden touch-none jdlx-privacy-sensitive animate-viewer-backdrop ${
        isLight ? 'text-slate-900' : 'text-white'
      }`}
    >
      {/* Subtle Studio Radial Glow matching ImageLightboxModal */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 transition-opacity duration-300 ${
          isLight
            ? 'bg-[radial-gradient(circle_at_center,rgba(15,23,42,0.03)_0%,rgba(248,250,252,0)_65%)]'
            : 'bg-[radial-gradient(circle_at_center,rgba(255,255,255,0.04)_0%,rgba(9,9,11,0)_62%)]'
        }`}
      />

      {/* Full-Screen Edge-to-Edge Media Stage */}
      <div
        ref={stageRef}
        onClick={isVideo ? handleClose : undefined}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={(e) => finishStagePointer(e, false)}
        onPointerCancel={(e) => finishStagePointer(e, true)}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); return false }}
        className="relative flex h-full w-full items-center justify-center overflow-hidden px-0 py-0 touch-none sm:px-16 sm:py-16"
      >
        <div
          ref={imageWrapRef}
          className={`relative flex max-h-full max-w-full items-center justify-center ${
            !hasEntered ? 'animate-viewer-image' : ''
          }`}
        >
          {/* Loading Glass Pill */}
          {effectiveMediaState === 'loading' && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
              <div
                className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-4 py-2.5 text-xs font-medium shadow-2xl backdrop-blur-xl ${
                  isLight
                    ? 'border-slate-200 bg-white/90 text-slate-700'
                    : 'border-white/10 bg-zinc-900/80 text-zinc-300'
                }`}
              >
                <Loader2 className={`h-4 w-4 shrink-0 animate-spin ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                <span>{encMedia.encrypted && encMedia.status === 'loading' ? `Decrypting ${isVideo ? 'video' : 'photo'}…` : `Loading ${isVideo ? 'video' : 'photo'}…`}</span>
              </div>
            </div>
          )}

          {effectiveMediaState === 'error' ? (
            <div
              onClick={(e) => e.stopPropagation()}
              className={`flex max-h-full max-w-[min(20rem,100%)] flex-col items-center justify-center gap-3 overflow-y-auto rounded-3xl border px-5 py-6 text-center shadow-2xl backdrop-blur-xl sm:px-8 sm:py-10 ${
                isLight
                  ? 'border-slate-200 bg-white/95 text-slate-700'
                  : 'border-white/12 bg-[#14151a]/95 text-zinc-300'
              }`}
            >
              <div
                className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border ${
                  isLight ? 'border-slate-200 bg-slate-100 text-slate-500' : 'border-white/10 bg-white/5 text-zinc-400'
                }`}
              >
                <AlertCircle className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <p className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  {isDecryptLocked ? 'Encryption key required' : `Could not load ${isVideo ? 'video' : 'image'}`}
                </p>
                <p className={`text-xs ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  {isDecryptLocked
                    ? 'Unlock your encryption key to view this media. It won’t be marked viewed until it opens.'
                    : rawMediaUrl
                      ? 'Check your connection and try again. It won’t be marked viewed until it opens.'
                      : 'This view-once media is no longer available.'}
                </p>
              </div>
              <div className="mt-1 flex items-center gap-2">
                {rawMediaUrl && !isDecryptLocked && (
                  <button
                    type="button"
                    onClick={() => {
                      setMediaState('loading')
                      if (encMedia.encrypted) encMedia.retry()
                      setRetryKey((k) => k + 1)
                    }}
                    className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-[#facc15] px-4 py-2 text-xs font-bold text-[#09090b] shadow-lg transition hover:bg-yellow-300 active:scale-95"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Try again</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleClose}
                  className={`flex shrink-0 cursor-pointer items-center rounded-full border px-4 py-2 text-xs font-semibold transition active:scale-95 ${
                    isLight
                      ? 'border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200'
                      : 'border-white/15 bg-white/10 text-white hover:bg-white/20'
                  }`}
                >
                  Close
                </button>
              </div>
            </div>
          ) : !mediaUrl ? null : isVideo ? (
            <video
              key={`vo-video-${message.id}-${retryKey}`}
              src={mediaUrl}
              controls
              autoPlay
              playsInline
              controlsList="nodownload noplaybackrate"
              disablePictureInPicture
              onClick={(e) => e.stopPropagation()}
              onLoadedData={() => {
                setMediaState('ready')
                // Encrypted videos are fully buffered in memory as a blob URL, so
                // burn server-side immediately on first rendered frame. For legacy
                // streamed plaintext videos, lock locally right away and burn
                // on canPlayThrough/close/pagehide so byte-range seeking never breaks.
                if (encMedia.encrypted) triggerServerConsume()
                else markLocalConsumeOnView()
              }}
              onCanPlayThrough={() => {
                if (!encMedia.encrypted) triggerServerConsume()
              }}
              onError={() => setMediaState('error')}
              className={`max-h-full max-w-full rounded-none transition-opacity duration-200 sm:rounded-2xl ${
                isLight
                  ? 'sm:shadow-[0_24px_80px_rgba(15,23,42,0.18)] sm:ring-1 sm:ring-slate-900/10'
                  : 'sm:shadow-[0_24px_80px_rgba(0,0,0,0.85)] sm:ring-1 sm:ring-white/10'
              } ${mediaState === 'ready' ? 'opacity-100' : 'opacity-0'}`}
              {...protectedMediaProps}
            />
          ) : (
            <img
              ref={imgElementRef}
              key={`vo-img-${message.id}-${retryKey}`}
              src={mediaUrl}
              alt="View once photo"
              referrerPolicy="no-referrer"
              onLoad={(e) => {
                setMediaState('ready')
                // Photo bytes are fully decoded in memory now: burn on the server
                // immediately so a second tab, reload, or crash can never reopen it.
                triggerServerConsume()
                setNaturalDims({
                  src: mediaUrl,
                  w: e.currentTarget.naturalWidth || 0,
                  h: e.currentTarget.naturalHeight || 0,
                })
              }}
              onError={() => setMediaState('error')}
              style={imgInlineStyle}
              className={`h-auto w-auto max-h-full max-w-full select-none rounded-none object-contain transition-opacity duration-200 touch-none jdlx-protected-image sm:rounded-2xl ${
                isLight
                  ? 'sm:shadow-[0_24px_80px_rgba(15,23,42,0.18)] sm:ring-1 sm:ring-slate-900/10'
                  : 'sm:shadow-[0_24px_80px_rgba(0,0,0,0.85)] sm:ring-1 sm:ring-white/10'
              } ${mediaState === 'ready' ? 'opacity-100' : 'opacity-0'}`}
              {...protectedMediaProps}
            />
          )}
        </div>
      </div>

      {/* Floating Glass Top Header (matching ImageLightboxModal — zero Download/Copy/Forward/Share) */}
      <header
        onClick={(e) => e.stopPropagation()}
        className={`absolute inset-x-0 top-0 z-30 flex w-full items-center justify-between gap-2 pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] transition-[opacity,transform] duration-200 sm:pl-[max(1.5rem,env(safe-area-inset-left,0px))] sm:pr-[max(1.5rem,env(safe-area-inset-right,0px))] ${
          viewportBox.isCompactHeight
            ? 'pt-[max(0.45rem,env(safe-area-inset-top,0px))] pb-3'
            : 'pt-[max(0.75rem,env(safe-area-inset-top,0px))] pb-6'
        } ${
          isLight
            ? 'bg-gradient-to-b from-white/95 via-white/75 to-transparent'
            : 'bg-gradient-to-b from-black/85 via-black/45 to-transparent'
        } ${!hasEntered ? 'animate-viewer-header' : ''} ${
          effectiveChromeHidden ? 'pointer-events-none -translate-y-4 opacity-0' : 'translate-y-0 opacity-100'
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={handleClose}
            className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition active:scale-95 sm:hidden ${glassCircleClass}`}
            title="Close viewer (Esc)"
            aria-label="Close"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>

          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-sm font-black shadow-md sm:h-10 sm:w-10 sm:rounded-2xl ${
              isLight
                ? 'border-amber-400/50 bg-white/90 text-amber-700'
                : 'border-[#facc15]/35 bg-[#facc15]/15 text-[#facc15]'
            }`}
          >
            {senderInitial}
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
              <span className={`truncate text-[13px] font-bold tracking-tight sm:text-[15px] ${isLight ? 'text-slate-900' : 'text-white'}`}>
                {displaySender}
              </span>
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-tight ${
                  isLight
                    ? 'border-amber-300 bg-amber-100/90 text-amber-800'
                    : 'border-[#facc15]/30 bg-[#facc15]/15 text-[#facc15]'
                }`}
              >
                <ViewOnceIcon size={12} />
                <span>View once</span>
              </span>
            </div>
            {(timeLabel || resolutionBadge) && (
              <p className={`truncate text-[11px] font-medium sm:text-xs ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                {timeLabel || (isVideo ? 'View once video' : 'View once photo')}
                {resolutionBadge ? (
                  <span className={`hidden font-mono sm:inline ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>{` • ${resolutionBadge}`}</span>
                ) : null}
              </p>
            )}
          </div>
        </div>

        <div className="relative flex shrink-0 items-center gap-1.5">
          {hasActiveTransform && (
            <button
              type="button"
              onClick={resetAllTransforms}
              title="Reset zoom and rotation (0)"
              aria-label="Reset view"
              className={`flex h-9 cursor-pointer items-center gap-1 rounded-full border px-2.5 font-mono text-[11px] font-bold backdrop-blur-xl transition active:scale-95 ${
                isLight
                  ? 'border-amber-400/50 bg-amber-100/95 text-amber-900 shadow-sm hover:bg-amber-200'
                  : 'border-[#facc15]/35 bg-[#facc15]/15 text-[#facc15] shadow-lg hover:bg-[#facc15]/25'
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{zoom > 1.01 ? `${Math.round(zoom * 100)}%` : `${rotation}°`}</span>
            </button>
          )}

          {/* Mobile quick rotate button (photo only) */}
          {!isVideo && (
            <button
              type="button"
              onClick={rotateBy90}
              disabled={effectiveMediaState === 'error'}
              title="Rotate 90° (R)"
              aria-label="Rotate 90 degrees"
              className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-full transition active:scale-95 disabled:opacity-50 md:hidden ${glassCircleClass}`}
            >
              <RotateCw className="h-[18px] w-[18px]" />
            </button>
          )}

          {/* Desktop Zoom + Rotate Controls */}
          {!isVideo && (
            <div className="hidden items-center gap-1.5 md:flex">
              <div
                className={`flex items-center gap-0.5 rounded-full border p-1 shadow-lg backdrop-blur-xl ${
                  isLight ? 'border-slate-200/90 bg-white/85' : 'border-white/15 bg-zinc-900/75'
                }`}
              >
                <button
                  type="button"
                  onClick={() => applyZoom((z) => +(z - 0.5).toFixed(2))}
                  disabled={zoom <= 1.01 || effectiveMediaState === 'error'}
                  title="Zoom out (-)"
                  aria-label="Zoom out"
                  className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition disabled:cursor-not-allowed disabled:opacity-30 ${
                    isLight ? 'text-slate-700 hover:bg-slate-100' : 'text-zinc-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => applyZoom(VIEWER_MIN_ZOOM, { x: 0, y: 0 })}
                  title="Reset zoom (0)"
                  className={`cursor-pointer px-2 font-mono text-[11px] font-bold tabular-nums transition ${
                    isLight ? 'text-amber-700 hover:text-amber-600' : 'text-[#facc15] hover:text-yellow-300'
                  }`}
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => applyZoom((z) => +(z + 0.5).toFixed(2))}
                  disabled={zoom >= VIEWER_MAX_ZOOM || effectiveMediaState === 'error'}
                  title="Zoom in (+)"
                  aria-label="Zoom in"
                  className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition disabled:cursor-not-allowed disabled:opacity-30 ${
                    isLight ? 'text-slate-700 hover:bg-slate-100' : 'text-zinc-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={rotateBy90}
                disabled={effectiveMediaState === 'error'}
                title="Rotate 90° (R)"
                aria-label="Rotate"
                className={`flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold backdrop-blur-xl transition active:scale-95 disabled:opacity-50 ${
                  isLight
                    ? 'border-slate-200/90 bg-white/80 text-slate-800 shadow-sm hover:bg-white'
                    : 'border-white/15 bg-zinc-900/75 text-zinc-100 shadow-sm hover:bg-white/15'
                }`}
              >
                <RotateCw className="h-4 w-4" />
                <span>Rotate</span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? 'Exit Fullscreen (F)' : 'Enter Fullscreen (F)'}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            className={`hidden h-9 w-9 cursor-pointer items-center justify-center rounded-full transition active:scale-95 sm:flex ${glassCircleClass} ${
              isLight ? 'hover:text-amber-700' : 'hover:text-[#facc15]'
            }`}
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={handleClose}
            className={`group hidden h-9 w-9 cursor-pointer items-center justify-center rounded-full transition-all duration-200 active:scale-95 sm:flex ${glassCircleClass} ${
              isLight ? 'hover:border-rose-500 hover:bg-rose-500 hover:text-white' : 'hover:bg-rose-500/90'
            }`}
            title="Close viewer (Esc)"
            aria-label="Close"
          >
            <X className="h-5 w-5 transition-transform duration-200 group-hover:scale-110" />
          </button>
        </div>
      </header>

      {/* Bottom Floating Caption & Status Dock */}
      <footer
        onClick={(e) => e.stopPropagation()}
        className={`pointer-events-none absolute inset-x-0 bottom-0 z-30 flex w-full flex-col items-center pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] transition-[opacity,transform] duration-200 sm:pl-[max(1.5rem,env(safe-area-inset-left,0px))] sm:pr-[max(1.5rem,env(safe-area-inset-right,0px))] ${
          viewportBox.isCompactHeight
            ? 'gap-1.5 pt-4 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))]'
            : 'gap-2 pt-6 pb-[max(0.95rem,env(safe-area-inset-bottom,0px))] sm:pb-[max(1.15rem,env(safe-area-inset-bottom,0px))]'
        } ${
          isLight
            ? 'bg-gradient-to-t from-white/90 via-white/55 to-transparent'
            : 'bg-gradient-to-t from-black/80 via-black/40 to-transparent'
        } ${!hasEntered ? 'animate-viewer-footer' : ''} ${
          effectiveChromeHidden ? 'translate-y-4 opacity-0' : 'translate-y-0 opacity-100'
        }`}
      >
        {caption && (
          <div
            className={`pointer-events-auto w-full max-w-xl rounded-2xl border px-3.5 py-1.5 text-center text-xs shadow-xl backdrop-blur-xl select-text sm:px-4 sm:py-2 sm:text-sm ${
              isLight
                ? 'border-slate-200/90 bg-white/90 text-slate-900'
                : 'border-white/15 bg-zinc-900/80 text-white'
            }`}
          >
            <p
              className={`whitespace-pre-wrap break-words leading-relaxed touch-pan-y ${
                captionExpanded
                  ? `${viewportBox.isCompactHeight ? 'max-h-16' : 'max-h-28 sm:max-h-32'} overflow-y-auto custom-scrollbar`
                  : viewportBox.isCompactHeight
                    ? 'line-clamp-1'
                    : 'line-clamp-2'
              }`}
            >
              {caption}
            </p>
            {isLongCaption && (
              <button
                type="button"
                onClick={() => setCaptionExpanded((prev) => !prev)}
                className={`mt-1 cursor-pointer text-[11px] font-bold ${
                  isLight ? 'text-amber-700 hover:text-amber-600' : 'text-[#facc15] hover:text-yellow-300'
                }`}
              >
                {captionExpanded ? 'Show less' : 'Read more'}
              </button>
            )}
          </div>
        )}

        <div
          className={`pointer-events-auto inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium backdrop-blur-md ${
            isLight
              ? 'border-slate-200/80 bg-white/80 text-slate-600'
              : 'border-white/10 bg-zinc-900/65 text-zinc-300'
          }`}
        >
          <ViewOnceIcon size={12} className={isLight ? 'text-amber-600' : 'text-[#facc15]'} />
          <span>
            {isUser
              ? 'Preview only · Disappears after recipient closes it'
              : mediaState === 'ready'
                ? `Disappears when you close this ${isVideo ? 'video' : 'photo'}`
                : `View once ${isVideo ? 'video' : 'photo'}`}
          </span>
        </div>

        {!isVideo && (
          <div
            className={`pointer-events-auto ${viewportBox.isCompactHeight ? 'hidden' : 'hidden md:flex'} flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-full border px-3 py-1 text-[10.5px] backdrop-blur-md select-none ${
              isLight
                ? 'border-slate-200/80 bg-white/80 text-slate-600'
                : 'border-white/10 bg-zinc-900/60 text-zinc-300'
            }`}
          >
            <span className="inline-flex items-center gap-1">
              <kbd className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${isLight ? 'border-slate-200 bg-slate-100 text-slate-700' : 'border-white/15 bg-white/10 text-zinc-200'}`}>Scroll</kbd>
              <span>or</span>
              <kbd className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${isLight ? 'border-slate-200 bg-slate-100 text-slate-700' : 'border-white/15 bg-white/10 text-zinc-200'}`}>Dbl-click</kbd>
              <span>Zoom</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${isLight ? 'border-slate-200 bg-slate-100 text-slate-700' : 'border-white/15 bg-white/10 text-zinc-200'}`}>R</kbd>
              <span>Rotate</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${isLight ? 'border-slate-200 bg-slate-100 text-slate-700' : 'border-white/15 bg-white/10 text-zinc-200'}`}>F</kbd>
              <span>Fullscreen</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${isLight ? 'border-slate-200 bg-slate-100 text-slate-700' : 'border-white/15 bg-white/10 text-zinc-200'}`}>Esc</kbd>
              <span>Close</span>
            </span>
          </div>
        )}
      </footer>
    </div>,
    document.body,
  )
}

export function ViewOnceViewer(props) {
  const msg = props.message
  const openedIdRef = useRef(null)
  if (!msg) {
    openedIdRef.current = null
    return null
  }
  const isSameOpenSession = openedIdRef.current !== null && String(openedIdRef.current) === String(msg.id)
  if (!isSameOpenSession) {
    if (!props.isUser && (msg.view_once_consumed_at || useChatStore.getState().isViewOnceConsumed?.(msg.id))) {
      return null
    }
    openedIdRef.current = msg.id
  }
  return <ViewOnceViewerContent {...props} />
}

/**
 * WhatsApp-style single-video send preview with a caption input and View Once
 * toggle. Replaces the old confirm dialog where Cancel/X/Escape accidentally
 * sent the video normally.
 */
export function VideoSendPreviewSheet({
  modal,
  isLight = false,
  onChange,
  onCancel,
  onSend,
}) {
  const file = modal?.file || null
  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file])

  useEffect(() => {
    if (!previewUrl) return undefined
    return () => URL.revokeObjectURL(previewUrl)
  }, [previewUrl])

  useEffect(() => {
    if (!modal || !file) return undefined
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      onCancel?.()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [modal, file, onCancel])

  if (!modal || !file) return null

  const viewOnce = Boolean(modal.viewOnce)
  const caption = modal.caption || ''

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Preview video"
      className="fixed inset-0 z-[60] flex flex-col bg-black animate-viewer-backdrop"
    >
      <div className="flex shrink-0 items-center justify-between px-4 pb-3 pt-[max(0.85rem,env(safe-area-inset-top,0px))]">
        <button
          type="button"
          onClick={onCancel}
          aria-label="Cancel video"
          className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 active:scale-95"
        >
          <X className="h-5 w-5" />
        </button>
        <span className="max-w-[65%] truncate text-xs font-medium text-white/75">
          {file.name || 'Video'}
        </span>
        <span className="h-10 w-10 shrink-0" aria-hidden="true" />
      </div>

      <div className="flex min-h-0 flex-1 items-center justify-center px-3 py-2 animate-viewer-image">
        <video
          src={previewUrl}
          controls
          playsInline
          className="max-h-full max-w-full rounded-xl bg-black"
        />
      </div>

      <div className="shrink-0 space-y-2.5 bg-gradient-to-t from-black/95 via-black/80 to-transparent px-3 pt-3 pb-[max(0.85rem,env(safe-area-inset-bottom,0px))]">
        {viewOnce && (
          <div className="flex justify-center">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/12 px-3 py-1 text-[11px] font-medium text-amber-300">
              <ViewOnceIcon size={13} />
              <span>Video disappears after being opened once</span>
            </span>
          </div>
        )}
        <div className="mx-auto flex w-full max-w-lg items-center gap-2">
          <div className={`flex flex-1 min-w-0 items-center gap-1.5 rounded-full border py-1.5 pl-4 pr-2 ${
            isLight
              ? 'border-white/15 bg-zinc-900/95 text-white'
              : 'border-white/12 bg-[#16191e] text-white'
          }`}>
            <input
              type="text"
              placeholder="Add a caption…"
              value={caption}
              maxLength={1000}
              onChange={(e) => onChange?.({ caption: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  onSend?.()
                }
              }}
              className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
            />
            {caption && (
              <button
                type="button"
                aria-label="Clear caption"
                onClick={() => onChange?.({ caption: '' })}
                className="shrink-0 cursor-pointer rounded-full p-1 text-zinc-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onChange?.({ viewOnce: !viewOnce })}
              aria-pressed={viewOnce}
              aria-label={viewOnce ? 'Turn off view once' : 'Send as view once'}
              title={viewOnce ? 'View once on — video disappears after viewing' : 'View once off — tap to send as view once'}
              style={viewOnce ? { '--vo-active-fg': '#09090b' } : undefined}
              className={`flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors active:scale-95 ${
                viewOnce
                  ? 'bg-amber-400 text-[#09090b]'
                  : 'text-zinc-400 hover:bg-white/10 hover:text-white'
              }`}
            >
              <ViewOnceIcon size={19} active={viewOnce} />
            </button>
          </div>
          <button
            type="button"
            onClick={onSend}
            aria-label="Send video"
            title="Send video"
            className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-amber-400 text-[#09090b] transition-colors hover:bg-amber-300 active:scale-95"
          >
            <Send className="ml-0.5 h-[19px] w-[19px]" />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
