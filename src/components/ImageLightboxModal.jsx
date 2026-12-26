import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Forward,
  ImageOff,
  Loader2,
  Lock,
  Maximize2,
  MessageSquare,
  Minimize2,
  MoreVertical,
  RotateCcw,
  RotateCw,
  Share2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { getAvatarCandidates, getChatPhotoCandidates, resolveMediaUrl } from '../config'
import { useDecryptedMediaUrl } from '../hooks/useDecryptedMediaUrl'
import {
  getOrDecryptMediaBlob,
  getOrDecryptMediaUrl,
  isEncryptedMediaMessage,
} from '../utils/encryptedMedia'
import { isOwnChatMessage } from '../utils/messageSender'
import {
  describeMediaFailure,
  probeMediaUrlAvailability,
} from '../utils/mediaAvailability'
import { formatMessageDateDivider, formatMessageTime } from '../utils/chatUiHelpers'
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
import { protectedMediaProps } from '../utils/screenProtection'
import RetryableChatImage from './RetryableChatImage'
import { EncryptedMediaImage } from './EncryptedMedia'

function formatViewerTimestamp(isoString) {
  if (!isoString) return ''
  const datePart = formatMessageDateDivider(isoString)
  const timePart = formatMessageTime(isoString)
  if (datePart && timePart) return `${datePart} • ${timePart}`
  return timePart || datePart || ''
}

function LightboxActionButton({
  onClick,
  disabled = false,
  title,
  ariaLabel,
  active = false,
  accent = false,
  isLight = false,
  iconOnly = false,
  children,
  label,
  className = '',
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel || label || title}
      className={`group flex items-center justify-center gap-1.5 ${
        iconOnly ? 'w-9 h-9 rounded-full' : 'px-3 py-1.5 rounded-full text-xs font-semibold'
      } transition-[color,background-color,border-color,transform] duration-150 cursor-pointer active:scale-95 disabled:opacity-50 disabled:cursor-wait shrink-0 backdrop-blur-xl ${
        active
          ? isLight
            ? 'bg-emerald-500/15 text-emerald-700 border border-emerald-500/35'
            : 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/35'
          : accent
            ? isLight
              ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 border border-amber-500/35 shadow-sm'
              : 'bg-[#facc15]/15 hover:bg-[#facc15]/25 text-[#facc15] border border-[#facc15]/30 shadow-sm'
            : isLight
              ? 'bg-white/80 hover:bg-white text-slate-800 border border-slate-200/90 shadow-sm'
              : 'bg-zinc-900/75 hover:bg-white/15 text-zinc-100 border border-white/15 shadow-sm'
      } ${className}`}
    >
      {children}
      {!iconOnly && label && <span className="leading-none tracking-tight">{label}</span>}
    </button>
  )
}

function LightboxThumbnail({ item, index, total, isActive, isCompactHeight, isLight, retryVersion = 0, onSelect }) {
  const [failedState, setFailedState] = useState(null)
  const isFailed = !item?.url || (failedState?.url === item.url && failedState?.retryVersion === retryVersion)
  return (
    <button
      type="button"
      data-lightbox-thumb-idx={index}
      onClick={() => onSelect(index)}
      aria-label={`View photo ${index + 1} of ${total}`}
      aria-current={isActive ? 'true' : undefined}
      className={`relative ${
        isCompactHeight ? 'w-9 h-9 rounded-lg' : 'w-11 h-11 sm:w-12 sm:h-12 rounded-xl'
      } overflow-hidden cursor-pointer shrink-0 transition-all duration-150 ${
        isLight ? 'bg-slate-200/85' : 'bg-zinc-800/85'
      } ${
        isActive
          ? isLight
            ? 'ring-2 ring-[#eab308] scale-105 opacity-100 shadow-lg shadow-amber-500/25'
            : 'ring-2 ring-[#facc15] scale-105 opacity-100 shadow-lg shadow-yellow-500/25'
          : 'opacity-55 hover:opacity-90 hover:scale-[1.02]'
      }`}
    >
      {isFailed ? (
        <span className={`w-full h-full flex items-center justify-center ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
          <ImageOff className="w-4 h-4" />
        </span>
      ) : (
        <EncryptedMediaImage
          message={item.message}
          fallbackSrc={item.url}
          alt=""
          externalRetryTick={retryVersion}
          onFailed={() => setFailedState({ url: item.url, retryVersion })}
          className="w-full h-full object-cover"
        />
      )}
    </button>
  )
}

function ImageLightboxContent({
  selectedPreviewImage,
  setSelectedPreviewImage,
  previewImages,
  previewIndex,
  isClosingPreview,
  lightboxDialogRef,
  activeConversation,
  chatUser,
  previewZoom,
  setPreviewZoom,
  panOffset,
  setPanOffset,
  previewRotation,
  setPreviewRotation,
  downloadingPreview,
  isFullscreen,
  toggleFullscreen,
  previewImageFailed,
  setPreviewImageFailed,
  isPanningRef,
  panStartRef,
  swipeTouchStartRef,
  touchDistRef,
  handleClosePreview,
  handleNextPreview,
  handlePrevPreview,
  handleJumpToPreview,
  handleCopyMedia,
  handleDownloadMedia,
  onForwardPreviewImage,
  onRequestResendMedia,
  onCheckLocalArchive,
  isLight = false,
}) {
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

  const [chromeHidden, setChromeHidden] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const [loadedSrc, setLoadedSrc] = useState(null)
  const [naturalDims, setNaturalDims] = useState(null)
  const [copiedNotice, setCopiedNotice] = useState(false)
  const [expandedCaptionKey, setExpandedCaptionKey] = useState(null)
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 })
  const [isDraggingStage, setIsDraggingStage] = useState(false)
  const [isPinching, setIsPinching] = useState(false)
  const [isWheeling, setIsWheeling] = useState(false)
  const [isSmoothTransforming, setIsSmoothTransforming] = useState(false)
  const [retrySeed, setRetrySeed] = useState(0)
  const [thumbRetryVersions, setThumbRetryVersions] = useState({})
  const [recoveredLocal, setRecoveredLocal] = useState({ key: '', url: '', failed: false })
  const [availabilityState, setAvailabilityState] = useState({ key: '', checking: false, code: '' })
  const recoveredUrlRef = useRef('')
  const checkLocalArchiveRef = useRef(onCheckLocalArchive)
  checkLocalArchiveRef.current = onCheckLocalArchive
  const [hasEntered, setHasEntered] = useState(false)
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

  // Keep cumulative angle smooth across 270 -> 0 wrap without backwards snap,
  // and detect gallery navigation direction even when triggered via keyboard.
  const [rotationTracker, setRotationTracker] = useState({
    src: selectedPreviewImage,
    lastProp: previewRotation,
    visual: previewRotation,
  })
  if (rotationTracker.src !== selectedPreviewImage) {
    setRotationTracker({
      src: selectedPreviewImage,
      lastProp: previewRotation,
      visual: previewRotation,
    })
  } else if (rotationTracker.lastProp !== previewRotation) {
    setRotationTracker({
      src: selectedPreviewImage,
      lastProp: previewRotation,
      visual: advanceVisualRotation(rotationTracker.visual, previewRotation),
    })
  }

  const [indexTracker, setIndexTracker] = useState({
    idx: previewIndex,
    dir: 'none',
  })
  if (indexTracker.idx !== previewIndex) {
    const len = previewImages.length
    let dir = 'next'
    if (len > 1) {
      if (indexTracker.idx === len - 1 && previewIndex === 0) dir = 'next'
      else if (indexTracker.idx === 0 && previewIndex === len - 1) dir = 'prev'
      else dir = previewIndex > indexTracker.idx ? 'next' : 'prev'
    }
    setIndexTracker({ idx: previewIndex, dir })
  }

  const stageRef = useRef(null)
  const imageWrapRef = useRef(null)
  const imgElementRef = useRef(null)
  const filmstripRef = useRef(null)
  const activePointersRef = useRef(new Map())
  const gestureStartRef = useRef(null)
  const lastTapRef = useRef({ time: 0, x: 0, y: 0 })
  const tapTimerRef = useRef(null)
  const copiedTimerRef = useRef(null)
  const smoothTimerRef = useRef(null)
  const wheelTimerRef = useRef(null)
  const suppressClickRef = useRef(false)
  const recentPinchUntilRef = useRef(0)
  const pinchStateRef = useRef(null)
  const encMedia = useDecryptedMediaUrl(
    isAvatarPreview ? null : (currentPreview?.message || null),
    selectedPreviewImage,
    { enabled: !isAvatarPreview && Boolean(currentPreview?.message), externalRetryTick: retrySeed }
  )
  const availabilityKey = `${previewIndex}:${currentPreview?.id || ''}:${currentPreview?.url || ''}:${retrySeed}`
  const hasRecoveredLocal = Boolean(
    !isAvatarPreview &&
    recoveredLocal.key === availabilityKey &&
    recoveredLocal.url &&
    !recoveredLocal.failed
  )
  const displaySrc = hasRecoveredLocal
    ? recoveredLocal.url
    : (!isAvatarPreview && encMedia.encrypted ? encMedia.url : selectedPreviewImage)
  const rawImageFailed = previewImageFailed || (!isAvatarPreview && encMedia.encrypted && (encMedia.status === 'error' || encMedia.status === 'locked'))
  const effectiveImageFailed = hasRecoveredLocal ? false : rawImageFailed
  const isDecryptLocked = !isAvatarPreview && !hasRecoveredLocal && encMedia.encrypted && encMedia.status === 'locked'
  const isDecryptLoading = !isAvatarPreview && !hasRecoveredLocal && encMedia.encrypted && encMedia.status === 'loading'
  const isOwnPreviewMessage = isOwnChatMessage(currentPreview?.message, chatUser?.id, chatUser?.username)
  const previewMessageSender = currentPreview?.sender_name
    || (!activeConversation?.is_group ? (activeConversation?.contact_name || activeConversation?.other_user?.name || '') : '')
  const resolvedFailureCode = isDecryptLocked
    ? 'locked'
    : (availabilityState.key === availabilityKey && availabilityState.code)
      ? availabilityState.code
      : (!isAvatarPreview && encMedia.encrypted && encMedia.errorCode ? encMedia.errorCode : (currentPreview?.error_code || ''))
  const isCheckingAvailability = Boolean(
    effectiveImageFailed &&
    !isAvatarPreview &&
    !isDecryptLocked &&
    availabilityState.key === availabilityKey &&
    availabilityState.checking
  )
  const failureInfo = describeMediaFailure({
    code: resolvedFailureCode,
    isOwn: isOwnPreviewMessage,
    senderName: previewMessageSender,
    isAvatar: isAvatarPreview,
    isOnline: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  })
  const canUseMediaActions = !effectiveImageFailed && Boolean(displaySrc)

  const zoomRef = useRef(previewZoom)
  const panRef = useRef(panOffset)
  const rotationRef = useRef(previewRotation)
  const failedRef = useRef(effectiveImageFailed)
  const viewportBoxRef = useRef(viewportBox)
  zoomRef.current = previewZoom
  panRef.current = panOffset
  rotationRef.current = previewRotation
  failedRef.current = effectiveImageFailed
  viewportBoxRef.current = viewportBox

  const hasPrev = previewImages.length > 1 && previewIndex > 0
  const hasNext = previewImages.length > 1 && previewIndex < previewImages.length - 1
  const resolvedPreviewUrl = currentPreview?.remote_url && currentPreview.remote_url !== selectedPreviewImage
    ? currentPreview.remote_url
    : currentPreview?.url && currentPreview.url !== selectedPreviewImage
      ? currentPreview.url
      : ''

  const isImageLoaded = Boolean(displaySrc && loadedSrc === displaySrc)
  const captionText = currentPreview?.caption ? String(currentPreview.caption).trim() : ''
  const captionKey = `${previewIndex}:${currentPreview?.id || selectedPreviewImage}`
  const isCaptionExpanded = expandedCaptionKey === captionKey
  const isLongCaption = captionText.length > 110 || captionText.includes('\n')
  const hasActiveTransform = previewZoom > 1.01 || ((Number(previewRotation) || 0) % 360 !== 0)
  const effectiveChromeHidden = chromeHidden && !effectiveImageFailed && !isClosingPreview && previewZoom <= 1.01
  const mediaBounds = useMemo(
    () => (stageSize
      ? computeStageMediaBounds({
          stageWidth: stageSize.w,
          stageHeight: stageSize.h,
          rotation: previewRotation,
          isAvatar: isAvatarPreview,
        })
      : null),
    [stageSize, previewRotation, isAvatarPreview]
  )

  const dismissVisuals = useMemo(
    () => (previewZoom <= 1.01 && Math.abs(dragOffset.y) > 0 ? computeDismissDragVisuals(dragOffset.y) : { scale: 1, backdropOpacity: 1 }),
    [previewZoom, dragOffset.y]
  )

  const senderDisplay = currentPreview?.sender_name || (isAvatarPreview ? 'Profile Photo' : 'JDLX Chat')
  const senderInitial = (senderDisplay.trim()[0] || 'J').toUpperCase()
  const timeOrSubtitle = currentPreview?.subtitle
    || (currentPreview?.created_at ? formatViewerTimestamp(currentPreview.created_at) : '')
    || (isAvatarPreview ? 'Profile Photo' : 'Shared Photo')
  const resolutionBadge = !isAvatarPreview && naturalDims?.src === displaySrc && naturalDims.w > 0
    ? `${naturalDims.w}×${naturalDims.h}`
    : ''

  // Cleanup transient timers and any recovered local blob URL on unmount.
  useEffect(() => () => {
    if (tapTimerRef.current) clearTimeout(tapTimerRef.current)
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    if (smoothTimerRef.current) clearTimeout(smoothTimerRef.current)
    if (wheelTimerRef.current) clearTimeout(wheelTimerRef.current)
    if (recoveredUrlRef.current) {
      try { URL.revokeObjectURL(recoveredUrlRef.current) } catch { /* ignore */ }
      recoveredUrlRef.current = ''
    }
  }, [])

  // Real device + server availability check when a photo fails to load:
  // 1. Check local encrypted archive on this device (recover immediately if found).
  // 2. For plaintext URLs (where <img> onError hides HTTP status), probe HEAD / Range GET.
  useEffect(() => {
    if (isAvatarPreview || isDecryptLocked || !rawImageFailed || hasRecoveredLocal) return undefined
    let cancelled = false

    const remoteCandidates = (() => {
      const seeds = [
        currentPreview?.remote_url,
        currentPreview?.message?.media_url ? resolveMediaUrl(currentPreview.message.media_url) : '',
        currentPreview?.url,
        selectedPreviewImage,
      ].filter(Boolean)
      const list = []
      const seen = new Set()
      for (const seed of seeds) {
        for (const c of getChatPhotoCandidates(seed)) {
          if (c && !seen.has(c)) {
            seen.add(c)
            list.push(c)
          }
        }
      }
      return list
    })()

    setAvailabilityState({ key: availabilityKey, checking: true, code: '' })

    ;(async () => {
      const checkArchive = checkLocalArchiveRef.current
      if (typeof checkArchive === 'function' && currentPreview?.message) {
        try {
          const blob = await checkArchive(currentPreview.message)
          if (cancelled) return
          if (blob && blob.size > 0 && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
            if (recoveredUrlRef.current) {
              try { URL.revokeObjectURL(recoveredUrlRef.current) } catch { /* ignore */ }
            }
            const nextUrl = URL.createObjectURL(blob)
            recoveredUrlRef.current = nextUrl
            setRecoveredLocal({ key: availabilityKey, url: nextUrl, failed: false })
            setPreviewImageFailed(false)
            setAvailabilityState({ key: availabilityKey, checking: false, code: '' })
            return
          }
        } catch {
          /* local archive copy unavailable — continue with server check */
        }
      }
      if (cancelled) return
      if (encMedia.encrypted && encMedia.errorCode) {
        setAvailabilityState({ key: availabilityKey, checking: false, code: encMedia.errorCode })
        return
      }
      const probe = await probeMediaUrlAvailability(remoteCandidates)
      if (cancelled) return
      setAvailabilityState({ key: availabilityKey, checking: false, code: probe.code || 'network' })
    })()

    return () => {
      cancelled = true
    }
  }, [
    availabilityKey,
    currentPreview?.message,
    currentPreview?.remote_url,
    currentPreview?.url,
    encMedia.encrypted,
    encMedia.errorCode,
    hasRecoveredLocal,
    isAvatarPreview,
    isDecryptLocked,
    rawImageFailed,
    selectedPreviewImage,
    setPreviewImageFailed,
  ])

  // Clear entrance animation fill classes once entry finishes so tap-to-hide chrome transitions smoothly.
  useEffect(() => {
    const enterTimer = setTimeout(() => setHasEntered(true), 280)
    return () => clearTimeout(enterTimer)
  }, [])

  // Keep viewer pinned to the live visualViewport when mobile keyboard or browser zoom/pan shifts it.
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

  // Measure the live media stage box so photos always fit cleanly between header and footer.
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

  // Auto-center active thumbnail inside the horizontal filmstrip without scrolling ancestors.
  useEffect(() => {
    const strip = filmstripRef.current
    if (!strip || previewImages.length <= 1) return
    const activeThumb = strip.querySelector(`[data-lightbox-thumb-idx="${previewIndex}"]`)
    if (!activeThumb) return
    const targetLeft = Math.max(0, activeThumb.offsetLeft - (strip.clientWidth - activeThumb.offsetWidth) / 2)
    if (typeof strip.scrollTo === 'function') {
      strip.scrollTo({ left: targetLeft, behavior: 'smooth' })
    } else {
      strip.scrollLeft = targetLeft
    }
  }, [previewIndex, previewImages.length])

  // Silently preload adjacent gallery photos for instant swiping.
  useEffect(() => {
    if (isAvatarPreview || previewImages.length <= 1 || typeof window === 'undefined') return undefined
    const neighbors = [
      previewImages[(previewIndex + 1) % previewImages.length],
      previewImages[(previewIndex - 1 + previewImages.length) % previewImages.length],
    ].filter((item) => item?.url && item.url !== selectedPreviewImage)

    const preloaded = []
    neighbors.forEach((item) => {
      if (isEncryptedMediaMessage(item.message)) {
        if (item.message?._encMedia?.keyB64) {
          getOrDecryptMediaUrl(item.message, getChatPhotoCandidates(item.message.media_url), {
            roomId: item.message.room_id,
          }).catch(() => {})
        }
        return
      }
      const img = new window.Image()
      img.referrerPolicy = 'no-referrer'
      img.src = item.url
      preloaded.push(img)
    })
    return () => {
      preloaded.forEach((img) => { img.src = '' })
    }
  }, [isAvatarPreview, previewImages, previewIndex, selectedPreviewImage])

  const triggerSmoothTransform = useCallback(() => {
    setIsSmoothTransforming(true)
    if (smoothTimerRef.current) clearTimeout(smoothTimerRef.current)
    smoothTimerRef.current = setTimeout(() => setIsSmoothTransforming(false), 240)
  }, [])

  // Un-transformed CSS layout dimensions avoid transition distortion and
  // rotated bounding-box inflation when clamping pan limits.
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
    setPreviewZoom((prev) => {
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
  }, [getBaseMediaSize, setPanOffset, setPreviewZoom, triggerSmoothTransform])

  const resetAllTransforms = useCallback(() => {
    triggerSmoothTransform()
    setPreviewZoom(VIEWER_MIN_ZOOM)
    setPanOffset({ x: 0, y: 0 })
    setPreviewRotation(0)
  }, [setPanOffset, setPreviewRotation, setPreviewZoom, triggerSmoothTransform])

  const handleCopyWithFeedback = useCallback(async () => {
    if (!canUseMediaActions) return
    const ok = await handleCopyMedia(displaySrc || selectedPreviewImage, currentPreview?.message || null)
    if (!ok) return
    setCopiedNotice(true)
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    copiedTimerRef.current = setTimeout(() => setCopiedNotice(false), 1600)
  }, [canUseMediaActions, handleCopyMedia, displaySrc, selectedPreviewImage, currentPreview?.message])

  const handleRetryFailedImage = useCallback(() => {
    const fallbackRemote = currentPreview?.remote_url
      || (currentPreview?.message?.media_url ? resolveMediaUrl(currentPreview.message.media_url) : '')
    const originalUrl = fallbackRemote || currentPreview?.url || selectedPreviewImage
    if (recoveredUrlRef.current) {
      try { URL.revokeObjectURL(recoveredUrlRef.current) } catch { /* ignore */ }
      recoveredUrlRef.current = ''
    }
    setRecoveredLocal({ key: '', url: '', failed: false })
    setAvailabilityState({ key: '', checking: false, code: '' })
    setPreviewImageFailed(false)
    setLoadedSrc(null)
    setRetrySeed((s) => s + 1)
    setThumbRetryVersions((prev) => ({ ...prev, [previewIndex]: (prev[previewIndex] || 0) + 1 }))
    if (!isAvatarPreview && encMedia.encrypted) {
      encMedia.retry()
      return
    }
    if (originalUrl) {
      setSelectedPreviewImage(originalUrl)
    }
  }, [
    currentPreview?.message?.media_url,
    currentPreview?.remote_url,
    currentPreview?.url,
    encMedia,
    isAvatarPreview,
    previewIndex,
    selectedPreviewImage,
    setPreviewImageFailed,
    setSelectedPreviewImage,
  ])

  // Attach non-passive wheel and touch listeners directly on the stage so:
  // 1. Trackpad/mouse wheel zooms smoothly toward the cursor without dropped micro-events.
  // 2. Two-finger pinch prevents browser viewport zoom hijack, scales around the
  //    pinch midpoint, supports simultaneous two-finger panning, and clamps bounds live.
  useEffect(() => {
    const el = stageRef.current
    if (!el) return undefined

    const getCenter = () => {
      const rect = el.getBoundingClientRect()
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      }
    }

    const onWheel = (e) => {
      if (failedRef.current) return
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
        setPreviewZoom(VIEWER_MIN_ZOOM)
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
      setPreviewZoom(nextZoom)
      setPanOffset(nextPan)
    }

    const onTouchStart = (e) => {
      if (e.target instanceof Element && e.target.closest('button')) return
      if (e.touches.length === 1 && zoomRef.current <= 1.01) {
        swipeTouchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, active: true }
      } else if (e.touches.length === 2) {
        if (failedRef.current) return
        e.preventDefault()
        swipeTouchStartRef.current = { x: 0, y: 0, active: false }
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
        const dist = Math.max(1, Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY))
        const midX = (t0.clientX + t1.clientX) / 2
        const midY = (t0.clientY + t1.clientY) / 2
        touchDistRef.current = dist
        pinchStateRef.current = {
          prevDist: dist,
          prevMidX: midX,
          prevMidY: midY,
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
        const panDeltaX = midX - ps.prevMidX
        const panDeltaY = midY - ps.prevMidY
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
          panDeltaX,
          panDeltaY,
          mediaWidth: base.width,
          mediaHeight: base.height,
          viewportWidth: vp.width || window.innerWidth,
          viewportHeight: vp.height || window.innerHeight,
          rotation: rotationRef.current,
        })
        ps.prevDist = dist
        ps.prevMidX = midX
        ps.prevMidY = midY
        touchDistRef.current = dist
        zoomRef.current = nextZoom
        panRef.current = nextPan
        setPreviewZoom(nextZoom)
        setPanOffset(nextPan)
      }
    }

    const onTouchEnd = (e) => {
      if (e.touches.length < 2 && pinchStateRef.current) {
        pinchStateRef.current = null
        touchDistRef.current = null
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
          setPreviewZoom(VIEWER_MIN_ZOOM)
          setPanOffset({ x: 0, y: 0 })
        } else if (e.touches.length === 1) {
          // Seamlessly hand off remaining finger to 1-finger panning.
          const rem = e.touches[0]
          isPanningRef.current = true
          setIsDraggingStage(true)
          panStartRef.current = {
            x: rem.clientX - panRef.current.x,
            y: rem.clientY - panRef.current.y,
          }
        }
      }
      if (e.touches.length === 0) {
        swipeTouchStartRef.current = { x: 0, y: 0, active: false }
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
  }, [
    getBaseMediaSize,
    isPanningRef,
    panStartRef,
    setPanOffset,
    setPreviewZoom,
    swipeTouchStartRef,
    touchDistRef,
    triggerSmoothTransform,
  ])

  const handleStagePointerDown = useCallback((e) => {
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

    if (previewZoom > 1.01) {
      isPanningRef.current = true
      setIsDraggingStage(true)
      setIsSmoothTransforming(false)
      panStartRef.current = { x: e.clientX - panOffset.x, y: e.clientY - panOffset.y }
    } else {
      setIsDraggingStage(false)
    }

    try { e.currentTarget.setPointerCapture(e.pointerId) } catch {}
  }, [isPanningRef, panOffset.x, panOffset.y, panStartRef, previewZoom])

  const handleStagePointerMove = useCallback((e) => {
    if (!activePointersRef.current.has(e.pointerId)) return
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

    if (zoomRef.current <= 1.01 && !failedRef.current && performance.now() >= recentPinchUntilRef.current) {
      setIsDraggingStage(true)
      if (!start.axis) {
        start.axis = Math.abs(dy) > Math.abs(dx) * 1.15 ? 'y' : 'x'
      }
      if (start.axis === 'y') {
        setDragOffset({ x: 0, y: dy < 0 ? dy * 0.25 : dy })
      } else {
        const resistance = previewImages.length > 1 ? 1 : 0.25
        setDragOffset({ x: dx * resistance, y: 0 })
      }
    }
  }, [getBaseMediaSize, isPanningRef, panStartRef, previewImages.length, setPanOffset])

  const finishStagePointer = useCallback((e, isCancel = false) => {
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
      setMoreMenuOpen(false)
      const dt = Math.max(16, performance.now() - start.time)
      const dx = e.clientX - start.x
      const dy = e.clientY - start.y

      if (!wasPanning && zoomRef.current <= 1.01 && !failedRef.current) {
        const action = classifySwipeGesture({
          dx: start.axis === 'y' ? 0 : dx,
          dy: start.axis === 'x' ? 0 : dy,
          velocityX: dx / dt,
          velocityY: dy / dt,
          canBrowse: previewImages.length > 1,
        })

        setDragOffset({ x: 0, y: 0 })
        if (action === 'dismiss') {
          handleClosePreview()
        } else if (action === 'next') {
          handleNextPreview()
        } else if (action === 'prev') {
          handlePrevPreview()
        }
      } else {
        setDragOffset({ x: 0, y: 0 })
      }

      setTimeout(() => { suppressClickRef.current = false }, 80)
      return
    }

    // Clean single tap / click (no drag movement)
    if (suppressClickRef.current || e.button > 0) return

    if (moreMenuOpen) {
      setMoreMenuOpen(false)
      return
    }

    if (!start.insideImage) {
      // Tapping empty canvas outside the photo closes the viewer.
      handleClosePreview()
      return
    }

    if (failedRef.current) return

    const now = performance.now()
    const prevTap = lastTapRef.current
    if (now - prevTap.time < 260 && Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) < 30) {
      // Double tap / double click: toggle smart zoom anchored to stage center.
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
  }, [
    applyZoom,
    getBaseMediaSize,
    handleClosePreview,
    handleNextPreview,
    handlePrevPreview,
    isPanningRef,
    moreMenuOpen,
    previewImages.length,
  ])

  const isDirectGesture = isDraggingStage || isPinching || isWheeling
  const imageTransformStyle = {
    transform: previewZoom > 1.01
      ? `translate3d(${panOffset.x}px, ${panOffset.y}px, 0) scale(${previewZoom}) rotate(${rotationTracker.visual}deg)`
      : `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0) scale(${dismissVisuals.scale}) rotate(${rotationTracker.visual}deg)`,
    transition: isDirectGesture
      ? 'none'
      : isSmoothTransforming
        ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'
        : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
    willChange: isDirectGesture || hasActiveTransform ? 'transform' : undefined,
    cursor: previewImageFailed
      ? 'default'
      : previewZoom > 1.01
        ? (isDraggingStage ? 'grabbing' : 'grab')
        : 'zoom-in',
  }

  const slideAnimationClass = indexTracker.dir === 'next'
    ? 'animate-viewer-slide-next'
    : indexTracker.dir === 'prev'
      ? 'animate-viewer-slide-prev'
      : ''

  const imgInlineStyle = mediaBounds
    ? isAvatarPreview
      ? {
          ...imageTransformStyle,
          width: `${mediaBounds.width}px`,
          height: `${mediaBounds.height}px`,
          maxWidth: `${mediaBounds.maxWidth}px`,
          maxHeight: `${mediaBounds.maxHeight}px`,
        }
      : {
          ...imageTransformStyle,
          maxWidth: `${mediaBounds.maxWidth}px`,
          maxHeight: `${mediaBounds.maxHeight}px`,
        }
    : imageTransformStyle

  const backdropBaseRgb = isLight ? '248, 250, 252' : '5, 5, 8'
  const backdropAlpha = (isLight ? 0.98 : 0.98) * dismissVisuals.backdropOpacity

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

  const showFloatingNavArrows = (hasPrev || hasNext) && previewZoom <= 1.01 && !effectiveImageFailed && !effectiveChromeHidden
  const showBottomDock = Boolean(captionText) || previewImages.length > 1 || !isAvatarPreview

  return (
    <div
      onClick={(e) => {
        if (moreMenuOpen) {
          setMoreMenuOpen(false)
          return
        }
        if (e.target === e.currentTarget && !suppressClickRef.current) {
          handleClosePreview()
        }
      }}
      style={rootViewportStyle}
      className={`fixed inset-0 z-[55] select-none overflow-hidden touch-none jdlx-privacy-sensitive ${
        isLight ? 'text-slate-900' : 'text-white'
      } ${
        isClosingPreview ? 'animate-viewer-backdrop-exit pointer-events-none' : 'animate-viewer-backdrop'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label="Photo viewer"
      ref={lightboxDialogRef}
      tabIndex={-1}
    >
      {/* Subtle Studio Radial Glow */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 transition-opacity duration-300 ${
          isLight
            ? isAvatarPreview
              ? 'bg-[radial-gradient(circle_at_center,rgba(250,204,21,0.14)_0%,rgba(248,250,252,0)_60%)]'
              : 'bg-[radial-gradient(circle_at_center,rgba(15,23,42,0.03)_0%,rgba(248,250,252,0)_65%)]'
            : isAvatarPreview
              ? 'bg-[radial-gradient(circle_at_center,rgba(250,204,21,0.10)_0%,rgba(9,9,11,0)_58%)]'
              : 'bg-[radial-gradient(circle_at_center,rgba(255,255,255,0.04)_0%,rgba(9,9,11,0)_62%)]'
        }`}
      />

      {/* Full-Screen Edge-to-Edge Media Stage */}
      <div
        ref={stageRef}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={(e) => finishStagePointer(e, false)}
        onPointerCancel={(e) => finishStagePointer(e, true)}
        className="relative w-full h-full flex items-center justify-center overflow-hidden px-0 py-0 sm:px-16 sm:py-16 touch-none"
      >
        {/* Directional Gallery Arrows — visible only when that direction exists & UI needs them */}
        {hasPrev && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              handlePrevPreview()
            }}
            aria-label="Previous photo"
            title="Previous photo (Left Arrow)"
            className={`absolute left-[max(0.5rem,env(safe-area-inset-left,0px))] sm:left-[max(1.25rem,env(safe-area-inset-left,0px))] top-1/2 -translate-y-1/2 z-30 w-9 h-9 sm:w-11 sm:h-11 rounded-full flex items-center justify-center transition-all duration-200 hover:scale-105 active:scale-95 cursor-pointer ${glassCircleClass} ${
              isLight ? 'hover:text-amber-700' : 'hover:text-[#facc15]'
            } ${
              showFloatingNavArrows ? 'opacity-95' : 'opacity-0 pointer-events-none scale-90'
            }`}
          >
            <ChevronLeft className="w-5 h-5 sm:w-6 sm:h-6" />
          </button>
        )}
        {hasNext && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              handleNextPreview()
            }}
            aria-label="Next photo"
            title="Next photo (Right Arrow)"
            className={`absolute right-[max(0.5rem,env(safe-area-inset-right,0px))] sm:right-[max(1.25rem,env(safe-area-inset-right,0px))] top-1/2 -translate-y-1/2 z-30 w-9 h-9 sm:w-11 sm:h-11 rounded-full flex items-center justify-center transition-all duration-200 hover:scale-105 active:scale-95 cursor-pointer ${glassCircleClass} ${
              isLight ? 'hover:text-amber-700' : 'hover:text-[#facc15]'
            } ${
              showFloatingNavArrows ? 'opacity-95' : 'opacity-0 pointer-events-none scale-90'
            }`}
          >
            <ChevronRight className="w-5 h-5 sm:w-6 sm:h-6" />
          </button>
        )}

        {/* Image Wrapper */}
        <div
          ref={imageWrapRef}
          className={`relative flex items-center justify-center max-w-full max-h-full ${
            isClosingPreview
              ? 'animate-viewer-image-exit'
              : !hasEntered
                ? 'animate-viewer-image'
                : ''
          }`}
        >
          {isAvatarPreview && (
            <div className="absolute -inset-6 sm:-inset-12 rounded-[50px] bg-gradient-to-tr from-[#facc15]/25 via-amber-500/15 to-yellow-600/10 blur-3xl pointer-events-none -z-10 animate-ambient-glow" />
          )}

          {/* Subtle Loading Pill while fetching high-res image */}
          {!isImageLoaded && !effectiveImageFailed && (
            <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
              <div
                className={`px-4 py-2.5 rounded-full border backdrop-blur-xl flex items-center gap-2 text-xs font-medium shadow-2xl whitespace-nowrap shrink-0 ${
                  isLight
                    ? 'bg-white/90 border-slate-200 text-slate-700'
                    : 'bg-zinc-900/80 border-white/10 text-zinc-300'
                }`}
              >
                <Loader2 className={`w-4 h-4 animate-spin shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                <span>{isDecryptLoading ? 'Decrypting photo…' : 'Loading photo…'}</span>
              </div>
            </div>
          )}

          {effectiveImageFailed ? (
            <div
              style={
                isAvatarPreview && mediaBounds
                  ? {
                      width: `${mediaBounds.width}px`,
                      height: `${mediaBounds.height}px`,
                      maxWidth: `${mediaBounds.maxWidth}px`,
                      maxHeight: `${mediaBounds.maxHeight}px`,
                    }
                  : undefined
              }
              className={
                isAvatarPreview
                  ? `w-[min(80%,390px)] max-w-full max-h-full aspect-square rounded-[32px] sm:rounded-[44px] flex flex-col items-center justify-center gap-3 shadow-2xl border-2 select-none px-5 text-center ${
                      isLight
                        ? 'bg-white text-amber-700 border-amber-400/50 ring-4 sm:ring-8 ring-slate-200/70'
                        : 'bg-[#14151a] text-amber-300 border-[#facc15]/30 ring-4 sm:ring-8 ring-black/60'
                    }`
                  : `px-6 py-7 sm:px-8 sm:py-9 rounded-3xl flex flex-col items-center justify-center gap-3.5 border shadow-2xl backdrop-blur-xl max-w-[min(22rem,92vw)] max-h-full overflow-y-auto text-center ${
                      isLight
                        ? 'bg-white/95 text-slate-700 border-slate-200'
                        : 'bg-[#14151a]/95 text-zinc-300 border-white/12'
                    }`
              }
            >
              {isAvatarPreview ? (
                <span className={`text-5xl font-black ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`}>{senderInitial}</span>
              ) : (
                <div
                  className={`w-13 h-13 rounded-2xl border flex items-center justify-center shrink-0 ${
                    failureInfo.kind === 'unavailable_on_device' || failureInfo.kind === 'decrypt_failed'
                      ? (isLight ? 'bg-amber-50 border-amber-200 text-amber-600' : 'bg-[#facc15]/10 border-[#facc15]/25 text-[#facc15]')
                      : (isLight ? 'bg-slate-100 border-slate-200 text-slate-500' : 'bg-white/5 border-white/10 text-zinc-400')
                  }`}
                >
                  {isCheckingAvailability ? (
                    <Loader2 className={`w-6 h-6 animate-spin ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                  ) : isDecryptLocked ? (
                    <Lock className="w-6 h-6" />
                  ) : (
                    <ImageOff className="w-6 h-6" />
                  )}
                </div>
              )}
              <div className="space-y-1.5">
                <p className={`text-[15px] font-bold leading-snug ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  {isCheckingAvailability ? 'Checking image availability…' : failureInfo.title}
                </p>
                <p className={`text-xs leading-relaxed ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  {isCheckingAvailability
                    ? 'Checking your device storage and server copy.'
                    : failureInfo.message}
                </p>
                {!isCheckingAvailability && failureInfo.detail ? (
                  <p className={`pt-0.5 text-[10.5px] font-semibold tracking-wide ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                    {failureInfo.detail}
                  </p>
                ) : null}
              </div>
              {!isAvatarPreview && !isDecryptLocked && !isCheckingAvailability && (
                <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                  {failureInfo.canRequestResend && onRequestResendMedia && currentPreview?.message && (
                    <button
                      type="button"
                      onClick={() => onRequestResendMedia(currentPreview.message, previewMessageSender)}
                      className="px-4 py-2 rounded-full bg-[#facc15] hover:bg-yellow-300 text-[#09090b] text-xs font-bold flex items-center gap-1.5 transition active:scale-95 cursor-pointer shadow-lg shrink-0"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>{previewMessageSender ? `Ask ${previewMessageSender} to resend` : 'Ask sender to resend'}</span>
                    </button>
                  )}
                  {failureInfo.canRetry && (
                    <button
                      type="button"
                      onClick={handleRetryFailedImage}
                      className={`px-4 py-2 rounded-full text-xs font-bold flex items-center gap-1.5 transition active:scale-95 cursor-pointer shrink-0 ${
                        failureInfo.canRequestResend && onRequestResendMedia && currentPreview?.message
                          ? (isLight
                            ? 'bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200'
                            : 'bg-white/[0.08] hover:bg-white/[0.14] text-zinc-100 border border-white/12')
                          : 'bg-[#facc15] hover:bg-yellow-300 text-[#09090b] shadow-lg'
                      }`}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{failureInfo.retryLabel || 'Try again'}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : !displaySrc ? null : (
            <div key={selectedPreviewImage} className={`flex items-center justify-center ${slideAnimationClass}`}>
              <img
                ref={imgElementRef}
                key={`${displaySrc}:${retrySeed}`}
                src={displaySrc}
                alt={isAvatarPreview ? 'Profile Photo' : 'Enlarged Attachment'}
                draggable={false}
                onDragStart={(e) => e.preventDefault()}
                referrerPolicy="no-referrer"
                onLoad={(e) => {
                  setLoadedSrc(displaySrc)
                  setNaturalDims({
                    src: displaySrc,
                    w: e.currentTarget.naturalWidth || 0,
                    h: e.currentTarget.naturalHeight || 0,
                  })
                }}
                onError={() => {
                  if (hasRecoveredLocal) {
                    setRecoveredLocal({ key: availabilityKey, url: '', failed: true })
                    setPreviewImageFailed(true)
                    return
                  }
                  if (!isAvatarPreview && encMedia.encrypted) {
                    setPreviewImageFailed(true)
                    return
                  }
                  const seeds = isAvatarPreview
                    ? [currentPreview?.url || selectedPreviewImage]
                    : [
                        currentPreview?.url,
                        currentPreview?.remote_url,
                        currentPreview?.message?.media_url ? resolveMediaUrl(currentPreview.message.media_url) : '',
                      ].filter(Boolean)
                  const candidates = []
                  const seen = new Set()
                  for (const seed of seeds) {
                    const expanded = isAvatarPreview ? getAvatarCandidates(seed) : getChatPhotoCandidates(seed)
                    for (const url of expanded) {
                      if (url && !seen.has(url)) {
                        seen.add(url)
                        candidates.push(url)
                      }
                    }
                  }
                  const currentIdx = candidates.indexOf(selectedPreviewImage)
                  const nextCandidate = currentIdx >= 0
                    ? candidates[currentIdx + 1]
                    : candidates.find((url) => url !== selectedPreviewImage)
                  if (nextCandidate && nextCandidate !== selectedPreviewImage) {
                    setSelectedPreviewImage(nextCandidate)
                    return
                  }
                  setPreviewImageFailed(true)
                }}
                style={imgInlineStyle}
                className={
                  isAvatarPreview
                    ? `w-[min(82%,420px)] max-w-full max-h-full aspect-square rounded-[32px] sm:rounded-[44px] object-cover border-2 sm:border-4 select-none touch-none jdlx-protected-image transition-opacity duration-200 ${
                        isLight
                          ? 'shadow-[0_24px_80px_rgba(15,23,42,0.20)] border-amber-400/50 ring-4 sm:ring-8 ring-white/80'
                          : 'shadow-[0_24px_80px_rgba(0,0,0,0.8)] border-[#facc15]/30 ring-4 sm:ring-8 ring-black/60'
                      } ${isImageLoaded ? 'opacity-100' : 'opacity-0'}`
                    : `max-w-full max-h-full w-auto h-auto rounded-none sm:rounded-2xl object-contain select-none touch-none transition-opacity duration-200 ${
                        isLight
                          ? 'sm:shadow-[0_24px_80px_rgba(15,23,42,0.18)] sm:ring-1 sm:ring-slate-900/10'
                          : 'sm:shadow-[0_24px_80px_rgba(0,0,0,0.85)] sm:ring-1 sm:ring-white/10'
                      } ${isImageLoaded ? 'opacity-100' : 'opacity-0'}`
                }
                {...(isAvatarPreview ? protectedMediaProps : {})}
              />
            </div>
          )}

          {/* Protective anti-context-menu / drag shield on profile photos */}
          {isAvatarPreview && !previewImageFailed && (
            <div
              className="absolute inset-0 z-20 pointer-events-auto rounded-[32px] sm:rounded-[44px]"
              style={{
                WebkitTouchCallout: 'none',
                cursor: imageTransformStyle.cursor,
              }}
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); return false }}
              onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); return false }}
            />
          )}
        </div>
      </div>

      {/* Floating WhatsApp-Style Top Header Overlay (all action options at top over image) */}
      <header
        onClick={(e) => e.stopPropagation()}
        className={`absolute top-0 inset-x-0 z-30 w-full pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] sm:pl-[max(1.5rem,env(safe-area-inset-left,0px))] sm:pr-[max(1.5rem,env(safe-area-inset-right,0px))] ${
          viewportBox.isCompactHeight
            ? 'pt-[max(0.45rem,env(safe-area-inset-top,0px))] pb-3'
            : 'pt-[max(0.75rem,env(safe-area-inset-top,0px))] pb-6'
        } flex items-center justify-between gap-2 transition-[opacity,transform] duration-200 ${
          isLight
            ? 'bg-gradient-to-b from-white/95 via-white/75 to-transparent'
            : 'bg-gradient-to-b from-black/85 via-black/45 to-transparent'
        } ${
          isClosingPreview
            ? 'animate-viewer-header-exit'
            : !hasEntered
              ? 'animate-viewer-header'
              : ''
        } ${
          effectiveChromeHidden ? 'opacity-0 -translate-y-4 pointer-events-none' : 'opacity-100 translate-y-0'
        }`}
      >
        {/* Left: Back (mobile) + Sender Chip + Name/Timestamp */}
        <div className="flex flex-1 items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={handleClosePreview}
            className={`sm:hidden w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition active:scale-95 cursor-pointer ${glassCircleClass}`}
            title="Close viewer (Esc)"
            aria-label="Close"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <div
            className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full sm:rounded-2xl flex items-center justify-center shrink-0 border shadow-md font-black text-sm ${
              isLight
                ? 'bg-white/90 border-amber-400/50 text-amber-700'
                : isAvatarPreview
                  ? 'bg-[#facc15]/15 border-[#facc15]/35 text-[#facc15]'
                  : 'bg-zinc-900/75 border-white/15 text-[#facc15]'
            }`}
          >
            {isAvatarPreview ? <Lock className="w-4 h-4" /> : senderInitial}
          </div>

          <div className="min-w-0 flex-1 flex flex-col">
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              <span className={`text-[13px] sm:text-[15px] font-bold tracking-tight truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                {senderDisplay}
              </span>
              {isAvatarPreview && (
                <span
                  className={`px-1.5 sm:px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] font-bold uppercase tracking-wider inline-flex items-center gap-1 shrink-0 border ${
                    isLight
                      ? 'bg-amber-100/90 border-amber-300 text-amber-800'
                      : 'bg-[#facc15]/15 border-[#facc15]/30 text-[#facc15]'
                  }`}
                >
                  <Lock className="w-2.5 h-2.5" />
                  <span>Protected</span>
                </span>
              )}
              {!isAvatarPreview && previewImages.length > 1 && (
                <span
                  className={`px-1.5 sm:px-2 py-0.5 rounded-full text-[10px] sm:text-[10.5px] font-mono font-bold tabular-nums border shrink-0 ${
                    isLight
                      ? 'bg-white/85 border-slate-200 text-slate-700'
                      : 'bg-white/12 border-white/15 text-zinc-200'
                  }`}
                >
                  {previewIndex + 1} / {previewImages.length}
                </span>
              )}
            </div>
            <p className={`text-[11px] sm:text-xs font-medium truncate ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
              {timeOrSubtitle}
              {resolutionBadge ? (
                <span className={`hidden sm:inline font-mono ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>{` • ${resolutionBadge}`}</span>
              ) : null}
            </p>
          </div>
        </div>

        {/* Right: Top Floating Actions (WhatsApp Mobile + Desktop Toolbar) */}
        <div className="flex items-center gap-1.5 shrink-0 relative">
          {hasActiveTransform && (
            <button
              type="button"
              onClick={resetAllTransforms}
              title="Reset zoom and rotation (0)"
              aria-label="Reset view"
              className={`h-9 px-2.5 rounded-full text-[11px] font-mono font-bold flex items-center gap-1 transition active:scale-95 cursor-pointer backdrop-blur-xl border ${
                isLight
                  ? 'bg-amber-100/95 hover:bg-amber-200 border-amber-400/50 text-amber-900 shadow-sm'
                  : 'bg-[#facc15]/15 hover:bg-[#facc15]/25 border-[#facc15]/35 text-[#facc15] shadow-lg'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{previewZoom > 1.01 ? `${Math.round(previewZoom * 100)}%` : `${previewRotation}°`}</span>
            </button>
          )}

          {/* Mobile quick floating actions (Forward, Download/Save, More menu) */}
          <div className="flex md:hidden items-center gap-1.5">
            {isAvatarPreview ? (
              <LightboxActionButton
                iconOnly
                isLight={isLight}
                onClick={() => setPreviewRotation((r) => (r + 90) % 360)}
                disabled={effectiveImageFailed}
                title="Rotate 90° (R)"
                ariaLabel="Rotate 90 degrees"
              >
                <RotateCw className="w-[18px] h-[18px]" />
              </LightboxActionButton>
            ) : (
              <>
                {onForwardPreviewImage && (
                  <LightboxActionButton
                    iconOnly
                    accent
                    isLight={isLight}
                    disabled={!canUseMediaActions}
                    onClick={() => {
                      setMoreMenuOpen(false)
                      onForwardPreviewImage()
                    }}
                    title="Forward photo"
                    ariaLabel="Forward photo"
                  >
                    <Forward className="w-[18px] h-[18px]" />
                  </LightboxActionButton>
                )}

                <LightboxActionButton
                  iconOnly
                  isLight={isLight}
                  disabled={downloadingPreview || !canUseMediaActions}
                  onClick={() => {
                    setMoreMenuOpen(false)
                    handleDownloadMedia(
                      displaySrc || selectedPreviewImage,
                      currentPreview?.message?._encMedia?.name || '',
                      'JDLX_Photo',
                      resolvedPreviewUrl,
                      currentPreview?.message || null
                    )
                  }}
                  title="Save photo (D)"
                  ariaLabel="Download photo"
                >
                  {downloadingPreview ? (
                    <Loader2 className={`w-[18px] h-[18px] animate-spin ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                  ) : (
                    <Download className="w-[18px] h-[18px]" />
                  )}
                </LightboxActionButton>

                <LightboxActionButton
                  iconOnly
                  isLight={isLight}
                  active={moreMenuOpen}
                  onClick={() => setMoreMenuOpen((open) => !open)}
                  title="More options"
                  ariaLabel="More photo options"
                >
                  <MoreVertical className="w-[18px] h-[18px]" />
                </LightboxActionButton>
              </>
            )}
          </div>

          {/* Mobile Overflow Glass Menu floating below top-right */}
          {moreMenuOpen && !isAvatarPreview && (
            <div
              role="menu"
              aria-label="Photo options"
              className={`md:hidden absolute right-0 top-11 w-48 rounded-2xl border p-1.5 shadow-2xl backdrop-blur-2xl z-40 flex flex-col gap-0.5 ${
                isLight
                  ? 'bg-white/95 border-slate-200 text-slate-800'
                  : 'bg-zinc-900/95 border-white/15 text-zinc-100'
              }`}
            >
              <button
                type="button"
                role="menuitem"
                disabled={effectiveImageFailed}
                onClick={() => {
                  setMoreMenuOpen(false)
                  applyZoom(previewZoom > 1.01 ? VIEWER_MIN_ZOOM : 2)
                }}
                className={`w-full px-3 py-2.5 rounded-xl text-left text-xs font-semibold flex items-center gap-2.5 cursor-pointer disabled:opacity-50 ${
                  isLight ? 'hover:bg-slate-100' : 'hover:bg-white/10'
                }`}
              >
                {previewZoom > 1.01 ? <ZoomOut className="w-4 h-4 text-amber-500" /> : <ZoomIn className="w-4 h-4 text-amber-500" />}
                <span>{previewZoom > 1.01 ? 'Reset zoom (1×)' : 'Zoom in (2×)'}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={effectiveImageFailed}
                onClick={() => {
                  setMoreMenuOpen(false)
                  setPreviewRotation((r) => (r + 90) % 360)
                }}
                className={`w-full px-3 py-2.5 rounded-xl text-left text-xs font-semibold flex items-center gap-2.5 cursor-pointer disabled:opacity-50 ${
                  isLight ? 'hover:bg-slate-100' : 'hover:bg-white/10'
                }`}
              >
                <RotateCw className="w-4 h-4 text-amber-500" />
                <span>Rotate 90°</span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={!canUseMediaActions}
                onClick={() => {
                  setMoreMenuOpen(false)
                  handleCopyWithFeedback()
                }}
                className={`w-full px-3 py-2.5 rounded-xl text-left text-xs font-semibold flex items-center gap-2.5 cursor-pointer disabled:opacity-50 ${
                  isLight ? 'hover:bg-slate-100' : 'hover:bg-white/10'
                }`}
              >
                {copiedNotice ? (
                  <Check className="w-4 h-4 text-emerald-500" />
                ) : (
                  <Copy className="w-4 h-4 text-amber-500" />
                )}
                <span>{copiedNotice ? 'Copied!' : 'Copy photo'}</span>
              </button>

              {typeof navigator !== 'undefined' && navigator.share && (
                <button
                  type="button"
                  role="menuitem"
                  disabled={!canUseMediaActions}
                  onClick={async () => {
                    setMoreMenuOpen(false)
                    try {
                      if (currentPreview?.message && isEncryptedMediaMessage(currentPreview.message)) {
                        const blob = await getOrDecryptMediaBlob(
                          currentPreview.message,
                          getChatPhotoCandidates(currentPreview.message.media_url),
                          { roomId: currentPreview.message.room_id }
                        )
                        const file = new File(
                          [blob],
                          currentPreview.message._encMedia?.name || 'JDLX_Photo.jpg',
                          { type: blob.type || 'image/jpeg' }
                        )
                        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
                          await navigator.share({ title: 'JDLX Chat Photo', files: [file] })
                        }
                      } else {
                        const shareUrl = /^https?:/i.test(selectedPreviewImage || '')
                          ? selectedPreviewImage
                          : (/^https?:/i.test(currentPreview?.remote_url || '') ? currentPreview.remote_url : '')
                        if (!shareUrl) {
                          toast.error('Sharing this local photo is not supported on this device')
                          return
                        }
                        await navigator.share({
                          title: 'JDLX Chat Photo',
                          url: shareUrl,
                        })
                      }
                    } catch (err) {
                      if (err?.name !== 'AbortError') toast.error('Could not share this photo')
                    }
                  }}
                  className={`w-full px-3 py-2.5 rounded-xl text-left text-xs font-semibold flex items-center gap-2.5 cursor-pointer disabled:opacity-50 ${
                    isLight ? 'hover:bg-slate-100' : 'hover:bg-white/10'
                  }`}
                >
                  <Share2 className="w-4 h-4 text-amber-500" />
                  <span>Share photo</span>
                </button>
              )}
            </div>
          )}

          {/* Desktop Top Floating Action Dock (Zoom + Rotate + Copy + Forward + Share + Save) */}
          <div className="hidden md:flex items-center gap-1.5">
            {isAvatarPreview && (
              <div
                className={`hidden lg:flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-[11px] font-bold select-none ${
                  isLight
                    ? 'bg-amber-50/90 border-amber-300 text-amber-800'
                    : 'bg-[#facc15]/10 border-[#facc15]/25 text-[#facc15]'
                }`}
              >
                <Lock className="w-3 h-3 shrink-0" />
                <span>Screenshots &amp; Downloads Disabled</span>
              </div>
            )}

            <div
              className={`flex items-center gap-0.5 border rounded-full p-1 backdrop-blur-xl shadow-lg ${
                isLight ? 'bg-white/85 border-slate-200/90' : 'bg-zinc-900/75 border-white/15'
              }`}
            >
              <button
                type="button"
                onClick={() => applyZoom((z) => +(z - 0.5).toFixed(2))}
                disabled={previewZoom <= 1.01 || effectiveImageFailed}
                title="Zoom out (-)"
                aria-label="Zoom out"
                className={`w-7 h-7 rounded-full disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center transition cursor-pointer ${
                  isLight ? 'text-slate-700 hover:bg-slate-100' : 'text-zinc-300 hover:text-white hover:bg-white/10'
                }`}
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyZoom(VIEWER_MIN_ZOOM, { x: 0, y: 0 })}
                title="Reset zoom (0)"
                className={`px-2 text-[11px] font-mono font-bold tabular-nums transition cursor-pointer ${
                  isLight ? 'text-amber-700 hover:text-amber-600' : 'text-[#facc15] hover:text-yellow-300'
                }`}
              >
                {Math.round(previewZoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => applyZoom((z) => +(z + 0.5).toFixed(2))}
                disabled={previewZoom >= VIEWER_MAX_ZOOM || effectiveImageFailed}
                title="Zoom in (+)"
                aria-label="Zoom in"
                className={`w-7 h-7 rounded-full disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center transition cursor-pointer ${
                  isLight ? 'text-slate-700 hover:bg-slate-100' : 'text-zinc-300 hover:text-white hover:bg-white/10'
                }`}
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            <LightboxActionButton
              isLight={isLight}
              onClick={() => setPreviewRotation((r) => (r + 90) % 360)}
              disabled={effectiveImageFailed}
              title="Rotate 90° (R)"
              label="Rotate"
            >
              <RotateCw className="w-4 h-4" />
            </LightboxActionButton>

            {!isAvatarPreview && (
              <>
                <LightboxActionButton
                  isLight={isLight}
                  disabled={!canUseMediaActions}
                  onClick={handleCopyWithFeedback}
                  active={copiedNotice}
                  title="Copy image (C)"
                  label={copiedNotice ? 'Copied' : 'Copy'}
                >
                  {copiedNotice ? (
                    <Check className={`w-4 h-4 ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`} />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </LightboxActionButton>

                {onForwardPreviewImage && (
                  <LightboxActionButton
                    isLight={isLight}
                    disabled={!canUseMediaActions}
                    onClick={() => onForwardPreviewImage()}
                    accent
                    title="Forward photo"
                    label="Forward"
                  >
                    <Forward className="w-4 h-4" />
                  </LightboxActionButton>
                )}

                {typeof navigator !== 'undefined' && navigator.share && (
                  <LightboxActionButton
                    isLight={isLight}
                    disabled={!canUseMediaActions}
                    onClick={async () => {
                      try {
                        if (currentPreview?.message && isEncryptedMediaMessage(currentPreview.message)) {
                          const blob = await getOrDecryptMediaBlob(
                            currentPreview.message,
                            getChatPhotoCandidates(currentPreview.message.media_url),
                            { roomId: currentPreview.message.room_id }
                          )
                          const file = new File(
                            [blob],
                            currentPreview.message._encMedia?.name || 'JDLX_Photo.jpg',
                            { type: blob.type || 'image/jpeg' }
                          )
                          if (!navigator.canShare || navigator.canShare({ files: [file] })) {
                            await navigator.share({ title: 'JDLX Chat Photo', files: [file] })
                          }
                        } else {
                          const shareUrl = /^https?:/i.test(selectedPreviewImage || '')
                            ? selectedPreviewImage
                            : (/^https?:/i.test(currentPreview?.remote_url || '') ? currentPreview.remote_url : '')
                          if (!shareUrl) {
                            toast.error('Sharing this local photo is not supported on this device')
                            return
                          }
                          await navigator.share({
                            title: 'JDLX Chat Photo',
                            url: shareUrl,
                          })
                        }
                      } catch (err) {
                        if (err?.name !== 'AbortError') toast.error('Could not share this photo')
                      }
                    }}
                    title="Share photo"
                    label="Share"
                  >
                    <Share2 className="w-4 h-4" />
                  </LightboxActionButton>
                )}

                <LightboxActionButton
                  isLight={isLight}
                  disabled={downloadingPreview || !canUseMediaActions}
                  onClick={() => handleDownloadMedia(
                    displaySrc || selectedPreviewImage,
                    currentPreview?.message?._encMedia?.name || '',
                    'JDLX_Photo',
                    resolvedPreviewUrl,
                    currentPreview?.message || null
                  )}
                  title="Save photo (D)"
                  ariaLabel="Download photo"
                  label={downloadingPreview ? 'Saving…' : 'Save'}
                >
                  {downloadingPreview ? (
                    <Loader2 className={`w-4 h-4 animate-spin ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                </LightboxActionButton>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? 'Exit Fullscreen (F)' : 'Enter Fullscreen (F)'}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            className={`hidden sm:flex w-9 h-9 rounded-full items-center justify-center transition cursor-pointer active:scale-95 ${glassCircleClass} ${
              isLight ? 'hover:text-amber-700' : 'hover:text-[#facc15]'
            }`}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={handleClosePreview}
            className={`hidden sm:flex w-9 h-9 rounded-full items-center justify-center transition-all duration-200 active:scale-95 cursor-pointer group ${glassCircleClass} ${
              isLight ? 'hover:bg-rose-500 hover:text-white hover:border-rose-500' : 'hover:bg-rose-500/90'
            }`}
            title="Close viewer (Esc)"
            aria-label="Close"
          >
            <X className="w-5 h-5 transition-transform duration-200 group-hover:scale-110" />
          </button>
        </div>
      </header>

      {/* Bottom Floating Thumbnail Strip & Caption Overlay (floats cleanly over bottom of image) */}
      {showBottomDock && (
        <footer
          onClick={(e) => e.stopPropagation()}
          className={`absolute bottom-0 inset-x-0 z-30 w-full pointer-events-none pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] sm:pl-[max(1.5rem,env(safe-area-inset-left,0px))] sm:pr-[max(1.5rem,env(safe-area-inset-right,0px))] ${
            viewportBox.isCompactHeight
              ? 'pt-4 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] gap-1.5'
              : 'pt-6 pb-[max(0.95rem,env(safe-area-inset-bottom,0px))] sm:pb-[max(1.15rem,env(safe-area-inset-bottom,0px))] gap-2'
          } ${
            captionText || previewImages.length > 1
              ? isLight
                ? 'bg-gradient-to-t from-white/90 via-white/55 to-transparent'
                : 'bg-gradient-to-t from-black/80 via-black/40 to-transparent'
              : ''
          } flex flex-col items-center transition-[opacity,transform] duration-200 ${
            isClosingPreview
              ? 'animate-viewer-footer-exit'
              : !hasEntered
                ? 'animate-viewer-footer'
                : ''
          } ${
            effectiveChromeHidden ? 'opacity-0 translate-y-4' : 'opacity-100 translate-y-0'
          }`}
        >
          {/* Expandable Caption Pill */}
          {captionText && (
            <div
              className={`pointer-events-auto w-full max-w-xl px-3.5 sm:px-4 py-1.5 sm:py-2 rounded-2xl border backdrop-blur-xl text-xs sm:text-sm text-center shadow-xl select-text ${
                isLight
                  ? 'bg-white/90 border-slate-200/90 text-slate-900'
                  : 'bg-zinc-900/80 border-white/15 text-white'
              }`}
            >
              <p
                className={`whitespace-pre-wrap break-words leading-relaxed touch-pan-y ${
                  isCaptionExpanded
                    ? `${viewportBox.isCompactHeight ? 'max-h-16' : 'max-h-28 sm:max-h-32'} overflow-y-auto custom-scrollbar`
                    : viewportBox.isCompactHeight
                      ? 'line-clamp-1'
                      : 'line-clamp-2'
                }`}
              >
                {captionText}
              </p>
              {isLongCaption && (
                <button
                  type="button"
                  onClick={() => setExpandedCaptionKey(isCaptionExpanded ? null : captionKey)}
                  className={`mt-1 text-[11px] font-bold cursor-pointer ${
                    isLight ? 'text-amber-700 hover:text-amber-600' : 'text-[#facc15] hover:text-yellow-300'
                  }`}
                >
                  {isCaptionExpanded ? 'Show less' : 'Read more'}
                </button>
              )}
            </div>
          )}

          {/* Floating Scrollable Thumbnail Filmstrip over the photo */}
          {previewImages.length > 1 && (
            <div
              ref={filmstripRef}
              className={`pointer-events-auto w-fit max-w-full mx-auto flex items-center gap-1.5 sm:gap-2 px-2 sm:px-2.5 py-1.5 overflow-x-auto scrollbar-none touch-pan-x rounded-2xl border backdrop-blur-xl shadow-xl ${
                isLight
                  ? 'bg-white/85 border-slate-200/90'
                  : 'bg-zinc-900/70 border-white/15'
              }`}
            >
              {previewImages.map((pImg, pIdx) => (
                <LightboxThumbnail
                  key={pImg.id || pIdx}
                  item={pImg}
                  index={pIdx}
                  total={previewImages.length}
                  isActive={pIdx === previewIndex}
                  isCompactHeight={viewportBox.isCompactHeight}
                  isLight={isLight}
                  retryVersion={thumbRetryVersions[pIdx] || 0}
                  onSelect={handleJumpToPreview}
                />
              ))}
            </div>
          )}

          {/* Desktop Keyboard Shortcut Keycap Hints */}
          {!isAvatarPreview && (
            <div
              className={`pointer-events-auto ${viewportBox.isCompactHeight ? 'hidden' : 'hidden md:flex'} items-center justify-center flex-wrap gap-x-3 gap-y-1 px-3 py-1 rounded-full border backdrop-blur-md text-[10.5px] select-none ${
                isLight
                  ? 'bg-white/80 border-slate-200/80 text-slate-600'
                  : 'bg-zinc-900/60 border-white/10 text-zinc-300'
              }`}
            >
              {previewImages.length > 1 && (
                <span className="inline-flex items-center gap-1">
                  <kbd className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${isLight ? 'bg-slate-100 border-slate-200 text-slate-700' : 'bg-white/10 border-white/15 text-zinc-200'}`}>←</kbd>
                  <kbd className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${isLight ? 'bg-slate-100 border-slate-200 text-slate-700' : 'bg-white/10 border-white/15 text-zinc-200'}`}>→</kbd>
                  <span>Browse</span>
                </span>
              )}
              <span className="inline-flex items-center gap-1">
                <kbd className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${isLight ? 'bg-slate-100 border-slate-200 text-slate-700' : 'bg-white/10 border-white/15 text-zinc-200'}`}>Scroll</kbd>
                <span>or</span>
                <kbd className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${isLight ? 'bg-slate-100 border-slate-200 text-slate-700' : 'bg-white/10 border-white/15 text-zinc-200'}`}>Dbl-click</kbd>
                <span>Zoom</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${isLight ? 'bg-slate-100 border-slate-200 text-slate-700' : 'bg-white/10 border-white/15 text-zinc-200'}`}>R</kbd>
                <span>Rotate</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${isLight ? 'bg-slate-100 border-slate-200 text-slate-700' : 'bg-white/10 border-white/15 text-zinc-200'}`}>F</kbd>
                <span>Fullscreen</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${isLight ? 'bg-slate-100 border-slate-200 text-slate-700' : 'bg-white/10 border-white/15 text-zinc-200'}`}>D</kbd>
                <span>Save</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${isLight ? 'bg-slate-100 border-slate-200 text-slate-700' : 'bg-white/10 border-white/15 text-zinc-200'}`}>C</kbd>
                <span>Copy</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${isLight ? 'bg-slate-100 border-slate-200 text-slate-700' : 'bg-white/10 border-white/15 text-zinc-200'}`}>Esc</kbd>
                <span>Close</span>
              </span>
            </div>
          )}
        </footer>
      )}
    </div>
  )
}

const ImageLightboxModal = memo(function ImageLightboxModal(props) {
  if (!props.selectedPreviewImage) return null
  return <ImageLightboxContent {...props} />
})

export default ImageLightboxModal
