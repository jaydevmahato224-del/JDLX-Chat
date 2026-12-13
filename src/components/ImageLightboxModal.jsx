import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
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
  Minimize2,
  RotateCcw,
  RotateCw,
  Share2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { getAvatarCandidates, getChatPhotoCandidates, resolveMediaUrl } from '../config'
import { formatMessageDateDivider, formatMessageTime } from '../utils/chatUiHelpers'
import {
  VIEWER_MAX_ZOOM,
  VIEWER_MIN_ZOOM,
  advanceVisualRotation,
  clampPanOffset,
  clampZoom,
  classifySwipeGesture,
  computeDismissDragVisuals,
  computeLightboxViewportBox,
  computePinchZoom,
  computeStageMediaBounds,
  computeTapZoomTarget,
} from '../utils/imageViewerHelpers'
import { protectedMediaProps } from '../utils/screenProtection'
import RetryableChatImage from './RetryableChatImage'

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
      className={`group flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 min-w-[40px] sm:min-w-0 px-1.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl sm:rounded-full text-[10px] sm:text-xs font-semibold transition-[color,background-color,border-color,transform] duration-150 cursor-pointer active:scale-95 disabled:opacity-50 disabled:cursor-wait shrink-0 ${
        active
          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/35'
          : accent
            ? 'bg-[#facc15]/15 hover:bg-[#facc15]/25 text-[#facc15] border border-[#facc15]/30'
            : 'text-zinc-200 hover:text-white hover:bg-white/12 border border-transparent'
      } ${className}`}
    >
      {children}
      {label && <span className="leading-none tracking-tight">{label}</span>}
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
  const [loadedSrc, setLoadedSrc] = useState(null)
  const [naturalDims, setNaturalDims] = useState(null)
  const [copiedNotice, setCopiedNotice] = useState(false)
  const [expandedCaptionKey, setExpandedCaptionKey] = useState(null)
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 })
  const [isDraggingStage, setIsDraggingStage] = useState(false)
  const [isSmoothTransforming, setIsSmoothTransforming] = useState(false)
  const [retrySeed, setRetrySeed] = useState(0)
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
  const suppressClickRef = useRef(false)
  const pinchStateRef = useRef(null)

  const isImageLoaded = loadedSrc === selectedPreviewImage
  const captionText = currentPreview?.caption ? String(currentPreview.caption).trim() : ''
  const captionKey = `${previewIndex}:${currentPreview?.id || selectedPreviewImage}`
  const isCaptionExpanded = expandedCaptionKey === captionKey
  const isLongCaption = captionText.length > 110 || captionText.includes('\n')
  const hasActiveTransform = previewZoom > 1.01 || ((Number(previewRotation) || 0) % 360 !== 0)
  const effectiveChromeHidden = chromeHidden && !previewImageFailed && !isClosingPreview && previewZoom <= 1.01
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
  const resolutionBadge = !isAvatarPreview && naturalDims?.src === selectedPreviewImage && naturalDims.w > 0
    ? `${naturalDims.w}×${naturalDims.h}`
    : ''

  // Cleanup transient timers on unmount.
  useEffect(() => () => {
    if (tapTimerRef.current) clearTimeout(tapTimerRef.current)
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    if (smoothTimerRef.current) clearTimeout(smoothTimerRef.current)
  }, [])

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
      previewImages[(previewIndex + 1) % previewImages.length]?.url,
      previewImages[(previewIndex - 1 + previewImages.length) % previewImages.length]?.url,
    ].filter((u) => u && u !== selectedPreviewImage)

    const preloaded = neighbors.map((url) => {
      const img = new window.Image()
      img.referrerPolicy = 'no-referrer'
      img.src = url
      return img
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

  const applyZoom = useCallback((nextZoomOrUpdater, nextPan = null) => {
    triggerSmoothTransform()
    setPreviewZoom((prev) => {
      const raw = typeof nextZoomOrUpdater === 'function' ? nextZoomOrUpdater(prev) : nextZoomOrUpdater
      const clamped = clampZoom(raw)
      if (clamped <= 1.01) {
        setPanOffset({ x: 0, y: 0 })
        return VIEWER_MIN_ZOOM
      }
      if (nextPan) {
        setPanOffset(nextPan)
      } else {
        const rect = imgElementRef.current?.getBoundingClientRect()
        setPanOffset((currPan) =>
          clampPanOffset(currPan, {
            zoom: clamped,
            mediaWidth: rect ? rect.width / Math.max(1, prev) : 0,
            mediaHeight: rect ? rect.height / Math.max(1, prev) : 0,
            viewportWidth: viewportBox.width || (typeof window !== 'undefined' ? window.innerWidth : 0),
            viewportHeight: viewportBox.height || (typeof window !== 'undefined' ? window.innerHeight : 0),
          })
        )
      }
      return clamped
    })
  }, [setPanOffset, setPreviewZoom, triggerSmoothTransform, viewportBox.height, viewportBox.width])

  const resetAllTransforms = useCallback(() => {
    triggerSmoothTransform()
    setPreviewZoom(VIEWER_MIN_ZOOM)
    setPanOffset({ x: 0, y: 0 })
    setPreviewRotation(0)
  }, [setPanOffset, setPreviewRotation, setPreviewZoom, triggerSmoothTransform])

  const handleCopyWithFeedback = useCallback(() => {
    handleCopyMedia(selectedPreviewImage)
    setCopiedNotice(true)
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    copiedTimerRef.current = setTimeout(() => setCopiedNotice(false), 1600)
  }, [handleCopyMedia, selectedPreviewImage])

  const handleRetryFailedImage = useCallback(() => {
    const originalUrl = currentPreview?.url || selectedPreviewImage
    setPreviewImageFailed(false)
    setLoadedSrc(null)
    setRetrySeed((s) => s + 1)
    if (originalUrl) {
      setSelectedPreviewImage(originalUrl)
    }
  }, [currentPreview?.url, selectedPreviewImage, setPreviewImageFailed, setSelectedPreviewImage])

  // Attach non-passive wheel listener on the stage so mouse-wheel zoom prevents
  // unwanted background scrolling without passive-listener warnings.
  useEffect(() => {
    const el = stageRef.current
    if (!el) return undefined
    const onWheel = (e) => {
      if (previewImageFailed) return
      e.preventDefault()
      const delta = -e.deltaY * 0.0022
      if (Math.abs(delta) < 0.01) return
      setIsSmoothTransforming(false)
      setPreviewZoom((prev) => {
        const next = clampZoom(prev + delta)
        if (next <= 1.01) {
          setPanOffset({ x: 0, y: 0 })
          return VIEWER_MIN_ZOOM
        }
        const rect = imgElementRef.current?.getBoundingClientRect()
        setPanOffset((currPan) =>
          clampPanOffset(currPan, {
            zoom: next,
            mediaWidth: rect ? rect.width / Math.max(1, prev) : 0,
            mediaHeight: rect ? rect.height / Math.max(1, prev) : 0,
            viewportWidth: viewportBox.width || window.innerWidth,
            viewportHeight: viewportBox.height || window.innerHeight,
          })
        )
        return next
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [previewImageFailed, setPanOffset, setPreviewZoom, viewportBox.height, viewportBox.width])

  const handleStageTouchStart = useCallback((e) => {
    if (e.target instanceof Element && e.target.closest('button')) return
    if (e.touches.length === 1 && previewZoom <= 1.01) {
      swipeTouchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, active: true }
    } else if (e.touches.length === 2) {
      swipeTouchStartRef.current = { x: 0, y: 0, active: false }
      isPanningRef.current = false
      gestureStartRef.current = null
      setIsDraggingStage(false)
      setDragOffset({ x: 0, y: 0 })
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      )
      touchDistRef.current = dist
      pinchStateRef.current = { startDist: dist, startZoom: previewZoom }
    }
  }, [isPanningRef, previewZoom, swipeTouchStartRef, touchDistRef])

  const handleStageTouchMove = useCallback((e) => {
    if (e.touches.length === 2 && pinchStateRef.current) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      )
      const nextZoom = computePinchZoom(
        pinchStateRef.current.startZoom,
        pinchStateRef.current.startDist,
        dist,
        VIEWER_MIN_ZOOM,
        VIEWER_MAX_ZOOM
      )
      touchDistRef.current = dist
      suppressClickRef.current = true
      setIsSmoothTransforming(false)
      setPreviewZoom(nextZoom)
      if (nextZoom <= 1.01) {
        setPanOffset({ x: 0, y: 0 })
      }
    }
  }, [setPanOffset, setPreviewZoom, touchDistRef])

  const handleStageTouchEnd = useCallback((e) => {
    if (e.touches.length < 2) {
      if (pinchStateRef.current) {
        suppressClickRef.current = true
        setTimeout(() => { suppressClickRef.current = false }, 80)
      }
      pinchStateRef.current = null
      touchDistRef.current = null
    }
    if (e.touches.length === 0) {
      swipeTouchStartRef.current = { x: 0, y: 0, active: false }
    }
  }, [swipeTouchStartRef, touchDistRef])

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
    if (activePointersRef.current.size >= 2) return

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

    if (previewZoom > 1.01 && isPanningRef.current) {
      const rect = imgElementRef.current?.getBoundingClientRect()
      const clamped = clampPanOffset(
        { x: e.clientX - panStartRef.current.x, y: e.clientY - panStartRef.current.y },
        {
          zoom: previewZoom,
          mediaWidth: rect ? rect.width / Math.max(1, previewZoom) : 0,
          mediaHeight: rect ? rect.height / Math.max(1, previewZoom) : 0,
          viewportWidth: viewportBox.width || (typeof window !== 'undefined' ? window.innerWidth : 0),
          viewportHeight: viewportBox.height || (typeof window !== 'undefined' ? window.innerHeight : 0),
        }
      )
      setPanOffset(clamped)
      return
    }

    if (previewZoom <= 1.01 && !previewImageFailed) {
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
  }, [isPanningRef, panStartRef, previewImageFailed, previewImages.length, previewZoom, setPanOffset, viewportBox.height, viewportBox.width])

  const finishStagePointer = useCallback((e, isCancel = false) => {
    activePointersRef.current.delete(e.pointerId)
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch {}

    const wasPanning = isPanningRef.current
    isPanningRef.current = false
    setIsDraggingStage(false)

    const start = gestureStartRef.current
    if (activePointersRef.current.size === 0) {
      gestureStartRef.current = null
    }

    if (isCancel || !start) {
      setDragOffset({ x: 0, y: 0 })
      return
    }

    if (start.moved) {
      const dt = Math.max(16, performance.now() - start.time)
      const dx = e.clientX - start.x
      const dy = e.clientY - start.y

      if (!wasPanning && previewZoom <= 1.01 && !previewImageFailed) {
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

    if (!start.insideImage) {
      // Tapping empty dark canvas outside the photo closes the viewer.
      handleClosePreview()
      return
    }

    if (previewImageFailed) return

    const now = performance.now()
    const prevTap = lastTapRef.current
    if (now - prevTap.time < 260 && Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) < 30) {
      // Double tap / double click: toggle smart centered zoom.
      if (tapTimerRef.current) {
        clearTimeout(tapTimerRef.current)
        tapTimerRef.current = null
      }
      lastTapRef.current = { time: 0, x: 0, y: 0 }
      const target = computeTapZoomTarget({
        clientX: e.clientX,
        clientY: e.clientY,
        rect: imgElementRef.current?.getBoundingClientRect(),
        currentZoom: previewZoom,
        viewportWidth: viewportBox.width || (typeof window !== 'undefined' ? window.innerWidth : 0),
        viewportHeight: viewportBox.height || (typeof window !== 'undefined' ? window.innerHeight : 0),
      })
      applyZoom(target.zoom, target.panOffset)
    } else {
      lastTapRef.current = { time: now, x: e.clientX, y: e.clientY }
      if (previewZoom <= 1.01) {
        if (tapTimerRef.current) clearTimeout(tapTimerRef.current)
        tapTimerRef.current = setTimeout(() => {
          setChromeHidden((prev) => !prev)
          tapTimerRef.current = null
        }, 235)
      }
    }
  }, [
    applyZoom,
    handleClosePreview,
    handleNextPreview,
    handlePrevPreview,
    isPanningRef,
    previewImageFailed,
    previewImages.length,
    previewZoom,
    viewportBox.height,
    viewportBox.width,
  ])

  const imageTransformStyle = {
    transform: previewZoom > 1.01
      ? `translate3d(${panOffset.x}px, ${panOffset.y}px, 0) scale(${previewZoom}) rotate(${rotationTracker.visual}deg)`
      : `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0) scale(${dismissVisuals.scale}) rotate(${rotationTracker.visual}deg)`,
    transition: isDraggingStage
      ? 'none'
      : isSmoothTransforming
        ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'
        : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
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

  const rootViewportStyle = viewportBox.useVisualBox
    ? {
        backgroundColor: `rgba(5, 5, 8, ${0.96 * dismissVisuals.backdropOpacity})`,
        left: `${viewportBox.left}px`,
        top: `${viewportBox.top}px`,
        width: `${viewportBox.width}px`,
        height: `${viewportBox.height}px`,
        right: 'auto',
        bottom: 'auto',
      }
    : {
        backgroundColor: `rgba(5, 5, 8, ${0.96 * dismissVisuals.backdropOpacity})`,
      }

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && !suppressClickRef.current) {
          handleClosePreview()
        }
      }}
      style={rootViewportStyle}
      className={`fixed inset-0 z-[55] flex flex-col justify-between backdrop-blur-2xl select-none overflow-hidden touch-none jdlx-privacy-sensitive ${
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
          isAvatarPreview
            ? 'bg-[radial-gradient(circle_at_center,rgba(250,204,21,0.10)_0%,rgba(9,9,11,0)_58%)]'
            : 'bg-[radial-gradient(circle_at_center,rgba(255,255,255,0.04)_0%,rgba(9,9,11,0)_62%)]'
        }`}
      />

      {/* Top Glass Header */}
      <header
        onClick={(e) => e.stopPropagation()}
        className={`relative z-30 w-full shrink-0 pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] sm:pl-[max(1.5rem,env(safe-area-inset-left,0px))] sm:pr-[max(1.5rem,env(safe-area-inset-right,0px))] ${
          viewportBox.isCompactHeight
            ? 'pt-[max(0.5rem,env(safe-area-inset-top,0px))] pb-1.5'
            : 'pt-[max(0.75rem,env(safe-area-inset-top,0px))] pb-2.5 sm:pb-3'
        } flex items-center justify-between gap-2 bg-gradient-to-b from-black/85 via-black/45 to-transparent transition-[opacity,transform] duration-200 ${
          isClosingPreview
            ? 'animate-viewer-header-exit'
            : !hasEntered
              ? 'animate-viewer-header'
              : ''
        } ${
          effectiveChromeHidden ? 'opacity-0 -translate-y-4 pointer-events-none' : 'opacity-100 translate-y-0'
        }`}
      >
        {/* Left: Sender Avatar Chip + Info */}
        <div className="flex flex-1 items-center gap-2 sm:gap-3 min-w-0">
          <div
            className={`w-9 h-9 sm:w-10 sm:h-10 rounded-2xl flex items-center justify-center shrink-0 border shadow-lg font-black text-sm ${
              isAvatarPreview
                ? 'bg-[#facc15]/15 border-[#facc15]/35 text-[#facc15]'
                : 'bg-white/10 border-white/15 text-[#facc15]'
            }`}
          >
            {isAvatarPreview ? <Lock className="w-4 h-4" /> : senderInitial}
          </div>

          <div className="min-w-0 flex-1 flex flex-col">
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              <span className="text-white text-[13px] sm:text-[15px] font-bold tracking-tight truncate">
                {senderDisplay}
              </span>
              {isAvatarPreview && (
                <span className="px-1.5 sm:px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] font-bold uppercase tracking-wider bg-[#facc15]/15 border border-[#facc15]/30 text-[#facc15] inline-flex items-center gap-1 shrink-0">
                  <Lock className="w-2.5 h-2.5" />
                  <span>Protected</span>
                </span>
              )}
              {!isAvatarPreview && previewImages.length > 1 && (
                <span className="px-1.5 sm:px-2 py-0.5 rounded-full text-[10px] sm:text-[10.5px] font-mono font-bold tabular-nums bg-white/10 border border-white/12 text-zinc-200 shrink-0">
                  {previewIndex + 1} / {previewImages.length}
                </span>
              )}
            </div>
            <p className="text-[11px] sm:text-xs text-zinc-400 font-medium truncate">
              {timeOrSubtitle}
              {resolutionBadge ? (
                <span className="hidden sm:inline text-zinc-500 font-mono">{` • ${resolutionBadge}`}</span>
              ) : null}
            </p>
          </div>
        </div>

        {/* Right: Contextual Reset, Desktop Zoom Pill, Fullscreen & Close */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {isAvatarPreview && (
            <div className="hidden lg:flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#facc15]/10 border border-[#facc15]/25 text-[#facc15] text-[11px] font-bold select-none mr-0.5">
              <Lock className="w-3 h-3 shrink-0" />
              <span>Screenshots &amp; Downloads Disabled</span>
            </div>
          )}

          {hasActiveTransform && (
            <button
              type="button"
              onClick={resetAllTransforms}
              title="Reset zoom and rotation (0)"
              aria-label="Reset view"
              className="h-8 sm:h-9 px-2 sm:px-3 rounded-full bg-[#facc15]/15 hover:bg-[#facc15]/25 border border-[#facc15]/35 text-[#facc15] text-[10.5px] sm:text-[11px] font-mono font-bold flex items-center gap-1 sm:gap-1.5 transition active:scale-95 cursor-pointer backdrop-blur-md"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{previewZoom > 1.01 ? `${Math.round(previewZoom * 100)}%` : `${previewRotation}°`}</span>
            </button>
          )}

          {/* Desktop Zoom Stepper */}
          <div className="hidden md:flex items-center gap-0.5 bg-zinc-900/75 border border-white/12 rounded-full p-1 backdrop-blur-xl shadow-lg">
            <button
              type="button"
              onClick={() => applyZoom((z) => +(z - 0.5).toFixed(2))}
              disabled={previewZoom <= 1.01 || previewImageFailed}
              title="Zoom out (-)"
              aria-label="Zoom out"
              className="w-7 h-7 rounded-full text-zinc-300 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center transition cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => applyZoom(VIEWER_MIN_ZOOM, { x: 0, y: 0 })}
              title="Reset zoom (0)"
              className="px-2 text-[11px] font-mono font-bold tabular-nums text-[#facc15] hover:text-yellow-300 transition cursor-pointer"
            >
              {Math.round(previewZoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => applyZoom((z) => +(z + 0.5).toFixed(2))}
              disabled={previewZoom >= VIEWER_MAX_ZOOM || previewImageFailed}
              title="Zoom in (+)"
              aria-label="Zoom in"
              className="w-7 h-7 rounded-full text-zinc-300 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center transition cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? 'Exit Fullscreen (F)' : 'Enter Fullscreen (F)'}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            className="hidden sm:flex w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-zinc-900/75 hover:bg-white/15 active:scale-95 text-white/90 hover:text-[#facc15] items-center justify-center transition border border-white/12 backdrop-blur-xl cursor-pointer shadow-lg"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={handleClosePreview}
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/12 hover:bg-rose-500/90 active:scale-95 text-white flex items-center justify-center transition-all duration-200 border border-white/20 backdrop-blur-xl shadow-xl cursor-pointer group"
            title="Close viewer (Esc)"
            aria-label="Close"
          >
            <X className="w-5 h-5 transition-transform duration-200 group-hover:scale-110" />
          </button>
        </div>
      </header>

      {/* Main Centered Media Stage */}
      <div
        ref={stageRef}
        onTouchStart={handleStageTouchStart}
        onTouchMove={handleStageTouchMove}
        onTouchEnd={handleStageTouchEnd}
        onTouchCancel={handleStageTouchEnd}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={(e) => finishStagePointer(e, false)}
        onPointerCancel={(e) => finishStagePointer(e, true)}
        className={`relative flex-1 min-h-0 min-w-0 w-full flex items-center justify-center overflow-hidden px-3 sm:px-20 ${
          viewportBox.isCompactHeight ? 'py-1' : 'py-1.5 sm:py-2'
        } touch-none`}
      >
        {/* Previous / Next Gallery Buttons */}
        {previewImages.length > 1 && previewZoom <= 1.01 && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                handlePrevPreview()
              }}
              aria-label="Previous photo"
              title="Previous photo (Left Arrow)"
              className={`absolute left-[max(0.5rem,env(safe-area-inset-left,0px))] sm:left-[max(1.25rem,env(safe-area-inset-left,0px))] top-1/2 -translate-y-1/2 z-30 w-8 h-8 sm:w-11 sm:h-11 rounded-full bg-zinc-900/70 hover:bg-zinc-800/95 text-white/90 hover:text-[#facc15] border border-white/15 backdrop-blur-xl flex items-center justify-center transition-all duration-200 hover:scale-105 active:scale-95 cursor-pointer shadow-2xl ${
                effectiveChromeHidden ? 'opacity-0 pointer-events-none scale-90' : 'opacity-100'
              }`}
            >
              <ChevronLeft className="w-4 h-4 sm:w-6 sm:h-6" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                handleNextPreview()
              }}
              aria-label="Next photo"
              title="Next photo (Right Arrow)"
              className={`absolute right-[max(0.5rem,env(safe-area-inset-right,0px))] sm:right-[max(1.25rem,env(safe-area-inset-right,0px))] top-1/2 -translate-y-1/2 z-30 w-8 h-8 sm:w-11 sm:h-11 rounded-full bg-zinc-900/70 hover:bg-zinc-800/95 text-white/90 hover:text-[#facc15] border border-white/15 backdrop-blur-xl flex items-center justify-center transition-all duration-200 hover:scale-105 active:scale-95 cursor-pointer shadow-2xl ${
                effectiveChromeHidden ? 'opacity-0 pointer-events-none scale-90' : 'opacity-100'
              }`}
            >
              <ChevronRight className="w-4 h-4 sm:w-6 sm:h-6" />
            </button>
          </>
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
          {!isImageLoaded && !previewImageFailed && (
            <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
              <div className="px-4 py-2.5 rounded-full bg-zinc-900/80 border border-white/10 backdrop-blur-xl flex items-center gap-2 text-xs font-medium text-zinc-300 shadow-2xl whitespace-nowrap shrink-0">
                <Loader2 className="w-4 h-4 animate-spin text-[#facc15] shrink-0" />
                <span>Loading photo…</span>
              </div>
            </div>
          )}

          {previewImageFailed ? (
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
                  ? 'w-[min(80%,390px)] max-w-full max-h-full aspect-square rounded-[32px] sm:rounded-[44px] bg-[#14151a] text-amber-300 flex flex-col items-center justify-center gap-3 shadow-2xl border-2 border-[#facc15]/30 ring-4 sm:ring-8 ring-black/60 select-none px-5 text-center'
                  : 'px-5 py-6 sm:px-8 sm:py-10 rounded-3xl bg-[#14151a]/95 text-zinc-300 flex flex-col items-center justify-center gap-3 border border-white/12 shadow-2xl backdrop-blur-xl max-w-[min(20rem,100%)] max-h-full overflow-y-auto text-center'
              }
            >
              {isAvatarPreview ? (
                <span className="text-5xl font-black text-[#facc15]">{senderInitial}</span>
              ) : (
                <div className="w-12 h-12 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-zinc-400 shrink-0">
                  <ImageOff className="w-6 h-6" />
                </div>
              )}
              <div className="space-y-1">
                <p className="text-sm font-bold text-white">
                  {isAvatarPreview ? 'Profile photo unavailable' : 'Could not load image'}
                </p>
                <p className="text-xs text-zinc-400">
                  {isAvatarPreview ? 'This photo cannot be displayed right now.' : 'Check your connection and try loading again.'}
                </p>
              </div>
              {!isAvatarPreview && (
                <button
                  type="button"
                  onClick={handleRetryFailedImage}
                  className="mt-1 px-4 py-2 rounded-full bg-[#facc15] hover:bg-yellow-300 text-[#09090b] text-xs font-bold flex items-center gap-1.5 transition active:scale-95 cursor-pointer shadow-lg shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Try again</span>
                </button>
              )}
            </div>
          ) : (
            <div key={selectedPreviewImage} className={`flex items-center justify-center ${slideAnimationClass}`}>
              <img
                ref={imgElementRef}
                key={`${selectedPreviewImage}:${retrySeed}`}
                src={selectedPreviewImage}
                alt={isAvatarPreview ? 'Profile Photo' : 'Enlarged Attachment'}
                referrerPolicy="no-referrer"
                onLoad={(e) => {
                  setLoadedSrc(selectedPreviewImage)
                  setNaturalDims({
                    src: selectedPreviewImage,
                    w: e.currentTarget.naturalWidth || 0,
                    h: e.currentTarget.naturalHeight || 0,
                  })
                }}
                onError={() => {
                  const source = currentPreview?.url || selectedPreviewImage
                  const candidates = isAvatarPreview
                    ? getAvatarCandidates(source)
                    : getChatPhotoCandidates(source)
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
                    ? `w-[min(80%,420px)] max-w-full max-h-full aspect-square rounded-[32px] sm:rounded-[44px] object-cover shadow-[0_24px_80px_rgba(0,0,0,0.8)] border-2 sm:border-4 border-[#facc15]/30 ring-4 sm:ring-8 ring-black/60 select-none touch-none jdlx-protected-image transition-opacity duration-200 ${
                        isImageLoaded ? 'opacity-100' : 'opacity-0'
                      }`
                    : `max-w-full max-h-full w-auto h-auto rounded-2xl object-contain shadow-[0_24px_80px_rgba(0,0,0,0.85)] ring-1 ring-white/10 select-none touch-none transition-opacity duration-200 ${
                        isImageLoaded ? 'opacity-100' : 'opacity-0'
                      }`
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

      {/* Bottom Ergonomic Floating Dock */}
      <footer
        onClick={(e) => e.stopPropagation()}
        className={`relative z-30 w-full shrink-0 pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] sm:pl-[max(1.5rem,env(safe-area-inset-left,0px))] sm:pr-[max(1.5rem,env(safe-area-inset-right,0px))] ${
          viewportBox.isCompactHeight
            ? 'pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] gap-1.5'
            : 'pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] gap-2'
        } bg-gradient-to-t from-black/95 via-black/75 to-transparent flex flex-col items-center transition-[opacity,transform] duration-200 ${
          isClosingPreview
            ? 'animate-viewer-footer-exit'
            : !hasEntered
              ? 'animate-viewer-footer'
              : ''
        } ${
          effectiveChromeHidden ? 'opacity-0 translate-y-4 pointer-events-none' : 'opacity-100 translate-y-0'
        }`}
      >
        {/* Expandable Caption Pill */}
        {captionText && (
          <div className="w-full max-w-xl px-3 sm:px-4 py-1.5 sm:py-2 rounded-2xl bg-zinc-900/80 border border-white/12 backdrop-blur-xl text-white text-xs sm:text-sm text-center shadow-xl select-text">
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
                className="mt-1 text-[11px] font-bold text-[#facc15] hover:text-yellow-300 cursor-pointer"
              >
                {isCaptionExpanded ? 'Show less' : 'Read more'}
              </button>
            )}
          </div>
        )}

        {/* Scrollable Thumbnail Filmstrip */}
        {previewImages.length > 1 && (
          <div
            ref={filmstripRef}
            className="w-fit max-w-full mx-auto flex items-center gap-1.5 sm:gap-2 px-2 sm:px-2.5 py-1 sm:py-1.5 overflow-x-auto scrollbar-none touch-pan-x rounded-2xl bg-zinc-900/65 border border-white/10 backdrop-blur-xl shadow-lg"
          >
            {previewImages.map((pImg, pIdx) => {
              const isActiveThumb = pIdx === previewIndex
              return (
                <button
                  type="button"
                  key={pImg.id || pIdx}
                  data-lightbox-thumb-idx={pIdx}
                  onClick={() => handleJumpToPreview(pIdx)}
                  aria-label={`View photo ${pIdx + 1} of ${previewImages.length}`}
                  aria-current={isActiveThumb ? 'true' : undefined}
                  className={`relative ${
                    viewportBox.isCompactHeight ? 'w-8 h-8 rounded-lg' : 'w-10 h-10 sm:w-12 sm:h-12 rounded-xl'
                  } overflow-hidden cursor-pointer shrink-0 transition-all duration-150 ${
                    isActiveThumb
                      ? 'ring-2 ring-[#facc15] scale-105 opacity-100 shadow-lg shadow-yellow-500/25'
                      : 'opacity-45 hover:opacity-85 hover:scale-[1.02]'
                  }`}
                >
                  <RetryableChatImage src={pImg.url} alt="" className="w-full h-full object-cover" />
                </button>
              )
            })}
          </div>
        )}

        {/* Floating Frosted Action Dock */}
        <div className="w-fit max-w-full flex items-center justify-center gap-0.5 sm:gap-1 px-1.5 sm:px-2 py-1 sm:py-1.5 rounded-2xl sm:rounded-full bg-zinc-900/80 border border-white/12 backdrop-blur-2xl shadow-2xl overflow-x-auto scrollbar-none touch-pan-x">
          {/* Mobile quick Zoom toggle (desktop uses top stepper) */}
          <LightboxActionButton
            onClick={() => applyZoom(previewZoom > 1.01 ? VIEWER_MIN_ZOOM : 2)}
            disabled={previewImageFailed}
            title={previewZoom > 1.01 ? 'Reset zoom' : 'Zoom 2×'}
            label={previewZoom > 1.01 ? '1×' : 'Zoom'}
            className="md:hidden"
          >
            {previewZoom > 1.01 ? <ZoomOut className="w-[18px] h-[18px]" /> : <ZoomIn className="w-[18px] h-[18px]" />}
          </LightboxActionButton>

          <LightboxActionButton
            onClick={() => setPreviewRotation((r) => (r + 90) % 360)}
            disabled={previewImageFailed}
            title="Rotate 90° (R)"
            label="Rotate"
          >
            <RotateCw className="w-[18px] h-[18px] sm:w-4 sm:h-4" />
          </LightboxActionButton>

          {isAvatarPreview ? (
            <div className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-[10px] sm:text-[11px] font-semibold text-amber-300/90 min-w-0">
              <Lock className="w-3.5 h-3.5 text-[#facc15] shrink-0" />
              <span className="truncate">Protected • Downloads Disabled</span>
            </div>
          ) : (
            <>
              <LightboxActionButton
                onClick={handleCopyWithFeedback}
                active={copiedNotice}
                title="Copy image (C)"
                label={copiedNotice ? 'Copied' : 'Copy'}
              >
                {copiedNotice ? (
                  <Check className="w-[18px] h-[18px] sm:w-4 sm:h-4 text-emerald-300" />
                ) : (
                  <Copy className="w-[18px] h-[18px] sm:w-4 sm:h-4" />
                )}
              </LightboxActionButton>

              {onForwardPreviewImage && (
                <LightboxActionButton
                  onClick={() => onForwardPreviewImage()}
                  accent
                  title="Forward photo"
                  label="Forward"
                >
                  <Forward className="w-[18px] h-[18px] sm:w-4 sm:h-4" />
                </LightboxActionButton>
              )}

              {typeof navigator !== 'undefined' && navigator.share && (
                <LightboxActionButton
                  onClick={async () => {
                    try {
                      await navigator.share({
                        title: 'JDLX Chat Photo',
                        url: selectedPreviewImage,
                      })
                    } catch {}
                  }}
                  title="Share photo"
                  label="Share"
                >
                  <Share2 className="w-[18px] h-[18px] sm:w-4 sm:h-4" />
                </LightboxActionButton>
              )}

              <LightboxActionButton
                disabled={downloadingPreview}
                onClick={() => handleDownloadMedia(selectedPreviewImage)}
                title="Save photo (D)"
                ariaLabel="Download photo"
                label={downloadingPreview ? 'Saving…' : 'Save'}
              >
                {downloadingPreview ? (
                  <Loader2 className="w-[18px] h-[18px] sm:w-4 sm:h-4 animate-spin text-[#facc15]" />
                ) : (
                  <Download className="w-[18px] h-[18px] sm:w-4 sm:h-4" />
                )}
              </LightboxActionButton>
            </>
          )}
        </div>

        {/* Desktop Keyboard Shortcut Keycap Hints */}
        {!isAvatarPreview && (
          <div className={`${viewportBox.isCompactHeight ? 'hidden' : 'hidden md:flex'} items-center justify-center flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-zinc-400 select-none`}>
            {previewImages.length > 1 && (
              <span className="inline-flex items-center gap-1">
                <kbd className="px-1.5 py-0.5 rounded bg-white/8 border border-white/12 text-zinc-300 font-mono text-[10px]">←</kbd>
                <kbd className="px-1.5 py-0.5 rounded bg-white/8 border border-white/12 text-zinc-300 font-mono text-[10px]">→</kbd>
                <span>Browse</span>
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-white/8 border border-white/12 text-zinc-300 font-mono text-[10px]">Scroll</kbd>
              <span>or</span>
              <kbd className="px-1.5 py-0.5 rounded bg-white/8 border border-white/12 text-zinc-300 font-mono text-[10px]">Dbl-click</kbd>
              <span>Zoom</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-white/8 border border-white/12 text-zinc-300 font-mono text-[10px]">R</kbd>
              <span>Rotate</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-white/8 border border-white/12 text-zinc-300 font-mono text-[10px]">F</kbd>
              <span>Fullscreen</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-white/8 border border-white/12 text-zinc-300 font-mono text-[10px]">D</kbd>
              <span>Save</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-white/8 border border-white/12 text-zinc-300 font-mono text-[10px]">C</kbd>
              <span>Copy</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-white/8 border border-white/12 text-zinc-300 font-mono text-[10px]">Esc</kbd>
              <span>Close</span>
            </span>
          </div>
        )}
      </footer>
    </div>
  )
}

const ImageLightboxModal = memo(function ImageLightboxModal(props) {
  if (!props.selectedPreviewImage) return null
  return <ImageLightboxContent {...props} />
})

export default ImageLightboxModal
