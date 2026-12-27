import { MusicCard } from '../vibe/MusicCard'
import { vibePlayer } from '../vibe/useVibePlayerStore'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Pause,
  Play,
  Plus,
  Send,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { getChatPhotoCandidates } from '../config'
import AvatarImage from './AvatarImage'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { useAnimatedPresence } from '../hooks/useAnimatedPresence'
import { useChatStore } from '../store/useChatStore'
import { triggerHaptic } from '../utils/haptics'
import {
  formatStatusRelativeTime,
  getStatusFontClass,
  getStatusGradientClass,
} from '../utils/statusThemes'

const STORY_DURATION_MS = 5500
const EXIT_DURATION_MS = 260

/**
 * Immersive full-screen WhatsApp/Instagram-style 24h status viewer supporting
 * segmented progress bars, tap/swipe navigation, view receipts, delete, and DM reply.
 */
export default function StatusViewerModal({
  open = false,
  bundles = [], // Array of { user_id, name, username, avatar, isMe, statuses: [...] }
  initialBundleIndex = 0,
  initialStatusIndex = 0,
  onClose,
  onOpenComposer,
  onReplyToStatus,
}) {
  const markStatusViewed = useChatStore((s) => s.markStatusViewed)
  const deleteStatus = useChatStore((s) => s.deleteStatus)

  const dialogRef = useDialogA11y(open, onClose, '[data-status-stage]')

  const [bundleIdx, setBundleIdx] = useState(initialBundleIndex)
  const [statusIdx, setStatusIdx] = useState(initialStatusIndex)
  const [progress, setProgress] = useState(0) // 0..100
  const [songPlaying, setSongPlaying] = useState(false)
  const [paused, setPaused] = useState(false)
  const [holding, setHolding] = useState(false)
  const [muted, setMuted] = useState(false)
  const [showViewersSheet, setShowViewersSheet] = useState(false)
  const [replyText, setReplyText] = useState('')
  const [sendingReply, setSendingReply] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [videoAttempt, setVideoAttempt] = useState(null)

  const videoRef = useRef(null)
  const touchStartRef = useRef(null)
  const viewedIdsRef = useRef(new Set())

  // Retain the last slide for the exit only. Timers, receipts, keyboard
  // navigation and sound all follow the real open state.
  const bundle = bundles[bundleIdx]
  const slide = bundle?.statuses?.[statusIdx]
  const presence = useAnimatedPresence(open && slide ? { bundle, slide } : null, EXIT_DURATION_MS)
  const currentBundle = open ? bundle : presence.data?.bundle
  const currentStatus = open ? slide : presence.data?.slide

  useEffect(() => {
    if (!open) {
      if (presence.mounted) return
      setShowViewersSheet(false)
      setVideoAttempt(null)
      setMuted(false)
      setReplyText('')
      setPaused(false)
      setHolding(false)
      setProgress(0)
      return
    }
    const safeBundle = Math.max(0, Math.min(initialBundleIndex, Math.max(0, bundles.length - 1)))
    const targetBundle = bundles[safeBundle]
    const safeStatus = targetBundle?.statuses?.length
      ? Math.max(0, Math.min(initialStatusIndex, targetBundle.statuses.length - 1))
      : 0
    setBundleIdx(safeBundle)
    setStatusIdx(safeStatus)
    setProgress(0)
    setShowViewersSheet(false)
    setReplyText('')
  }, [open, initialBundleIndex, initialStatusIndex, presence.mounted])

  const goNext = useCallback(() => {
    if (!open) return
    if (!currentBundle) {
      onClose?.()
      return
    }
    if (statusIdx + 1 < currentBundle.statuses.length) {
      setStatusIdx(statusIdx + 1)
      setProgress(0)
      return
    }
    if (bundleIdx + 1 < bundles.length) {
      const nextB = bundles[bundleIdx + 1]
      const firstUnseen = nextB?.statuses?.findIndex((st) => !st.viewed_by_me)
      setBundleIdx(bundleIdx + 1)
      setStatusIdx(firstUnseen >= 0 ? firstUnseen : 0)
      setProgress(0)
      return
    }
    onClose?.()
  }, [open, bundleIdx, statusIdx, bundles, currentBundle, onClose])

  const goPrev = useCallback(() => {
    if (!currentBundle) return
    if (statusIdx > 0) {
      setStatusIdx(statusIdx - 1)
      setProgress(0)
      return
    }
    if (bundleIdx > 0) {
      const prevB = bundles[bundleIdx - 1]
      setBundleIdx(bundleIdx - 1)
      setStatusIdx(Math.max(0, (prevB?.statuses?.length || 1) - 1))
      setProgress(0)
      return
    }
    setProgress(0)
  }, [bundleIdx, statusIdx, bundles, currentBundle])

  // Record view when viewing a friend's status slide
  useEffect(() => {
    if (!open || !currentBundle || !currentStatus || currentBundle.isMe) return
    const key = String(currentStatus.id)
    if (!currentStatus.viewed_by_me && !viewedIdsRef.current.has(key)) {
      viewedIdsRef.current.add(key)
      markStatusViewed(currentStatus.id)
    }
  }, [open, currentBundle, currentStatus, markStatusViewed])

  // Auto-advance timer for text/image statuses
  const songClose = useRef(onClose)
  songClose.current = onClose
  const songId = currentStatus?.music_track_id
  const statusId = currentStatus?.id
  const minutesLeft = songId ? Math.max(1, Math.ceil((Date.parse(currentStatus.expires_at) - Date.now()) / 60000)) : 0
  useEffect(() => {
    if (!open || !songId) return
    const expiry = Date.parse(currentStatus.expires_at) - Date.now()
    const timer = setTimeout(() => songClose.current?.(), Math.max(expiry, 0))
    return () => {
      clearTimeout(timer)
      vibePlayer.closeStatus(statusId)
    }
  }, [open, songId, statusId, currentStatus?.expires_at])
  const isEffectivelyPaused = songPlaying || paused || holding || showViewersSheet || deleting || sendingReply
  useEffect(() => {
    if (!open || !currentStatus) return undefined
    if (currentStatus.status_type === 'video') return undefined
    if (isEffectivelyPaused) return undefined

    let rafId = null
    let lastTick = performance.now()
    const tick = (now) => {
      const delta = now - lastTick
      lastTick = now
      setProgress((prev) => {
        const next = prev + (delta / STORY_DURATION_MS) * 100
        if (next >= 100) {
          queueMicrotask(goNext)
          return 100
        }
        return next
      })
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => {
      if (rafId) cancelAnimationFrame(rafId)
    }
  }, [open, currentStatus?.id, currentStatus?.status_type, isEffectivelyPaused, goNext])

  // Keep the signed upload and proxy attempts local to this slide, even when
  // a view receipt updates the bundle or the same video is posted twice.
  const statusType = currentStatus?.status_type
  const mediaUrl = currentStatus?.media_url
  const video = useMemo(() => statusType === 'video'
    ? { id: statusId, sources: getChatPhotoCandidates(mediaUrl) }
    : null, [statusType, statusId, mediaUrl])
  const sourceIndex = videoAttempt?.video === video ? videoAttempt.index : 0
  const videoSrc = video?.sources[sourceIndex]
  const videoFailed = video && !videoSrc

  // A browser can block audible autoplay even after tapping into a story.
  // Only fall back for that policy failure, and expose the real mute state.
  useEffect(() => {
    const vid = videoRef.current
    if (!vid || !videoSrc) return
    if (!open || isEffectivelyPaused) {
      vid.pause()
      return
    }
    let active = true
    vid.play().catch(async (err) => {
      // Source errors are handled by onError. Pausing here would also
      // prevent the next source (or the next slide) from playing.
      if (!active || vid !== videoRef.current || vid.error || err.name === 'AbortError') return
      if (err.name === 'NotAllowedError' && !vid.muted) {
        vid.muted = true
        setMuted(true)
        try { await vid.play(); return } catch {}
      }
      if (active && vid === videoRef.current && !vid.error) setPaused(true)
    })
    return () => {
      active = false
      vid.pause()
    }
  }, [open, isEffectivelyPaused, statusId, videoSrc])

  function toggleVideoSound() {
    const vid = videoRef.current
    if (!vid) return
    vid.muted = !vid.muted
    setMuted(vid.muted)
    // Keep play inside the tap so mobile autoplay restrictions are satisfied.
    if (!vid.muted && !isEffectivelyPaused) vid.play().catch((err) => {
      if (vid === videoRef.current && !vid.error && err.name !== 'AbortError') setPaused(true)
    })
  }

  // Keyboard navigation
  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = (e) => {
      const tag = document.activeElement?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'A') return
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        goNext()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        goPrev()
      } else if (e.key === ' ') {
        e.preventDefault()
        setPaused((p) => !p)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, goNext, goPrev])

  const viewersList = useMemo(
    () => (Array.isArray(currentStatus?.viewers) ? currentStatus.viewers : []),
    [currentStatus]
  )

  if (!presence.mounted || !currentBundle || !currentStatus) return null

  const handleDeleteCurrent = async () => {
    if (deleting || !currentBundle.isMe) return
    setDeleting(true)
    const deletedId = currentStatus.id
    const ok = await deleteStatus(deletedId)
    setDeleting(false)
    if (!ok) {
      toast.error('Could not delete status')
      return
    }
    triggerHaptic('medium')
    toast.success('Status deleted')
    if (currentBundle.statuses.length <= 1) {
      onClose?.()
    } else if (statusIdx >= currentBundle.statuses.length - 1) {
      setStatusIdx(Math.max(0, statusIdx - 1))
      setProgress(0)
    } else {
      setProgress(0)
    }
  }

  const handleSendReply = async (e) => {
    e.preventDefault()
    const clean = replyText.trim()
    if (!clean || sendingReply || currentBundle.isMe) return
    setSendingReply(true)
    try {
      const ok = await onReplyToStatus?.({
        user: currentBundle,
        status: currentStatus,
        replyText: clean,
      })
      if (ok !== false) {
        setReplyText('')
        toast.success(`Reply sent to ${currentBundle.name || `@${currentBundle.username}`}`)
      }
    } finally {
      setSendingReply(false)
    }
  }

  const authorTitle = currentBundle.isMe
    ? 'My Status'
    : currentBundle.name || (currentBundle.username ? `@${currentBundle.username}` : 'Friend')

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={`${authorTitle} status viewer`}
      tabIndex={-1}
      inert={presence.isClosing}
      style={{ '--status-exit-duration': `${EXIT_DURATION_MS}ms` }}
      className={`fixed inset-0 z-[160] flex items-center justify-center bg-black text-white select-none overflow-hidden ${presence.isClosing ? 'status-viewer-exit pointer-events-none' : ''}`}
    >
      <div
        className="relative flex h-full w-full max-w-md sm:max-h-[90dvh] sm:rounded-3xl sm:border sm:border-white/15 flex-col overflow-hidden bg-[#09090b] shadow-2xl"
        onTouchStart={(e) => {
          if (e.touches.length !== 1 || showViewersSheet) {
            touchStartRef.current = null
            return
          }
          // Skip swipe-to-close/next when starting inside a scrollable container
          // that has scrollable content (e.g., long text status or viewers sheet).
          let node = e.target
          while (node && node !== e.currentTarget) {
            if (node.scrollHeight > node.clientHeight + 2 && node.scrollTop > 0) {
              touchStartRef.current = null
              return
            }
            node = node.parentElement
          }
          touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }
        }}
        onTouchEnd={(e) => {
          if (showViewersSheet) {
            touchStartRef.current = null
            return
          }
          const start = touchStartRef.current
          touchStartRef.current = null
          if (!start || e.changedTouches.length !== 1) return
          const dx = e.changedTouches[0].clientX - start.x
          const dy = e.changedTouches[0].clientY - start.y
          if (dy > 90 && Math.abs(dy) > Math.abs(dx)) {
            onClose?.()
          } else if (dx < -60 && Math.abs(dx) > Math.abs(dy)) {
            goNext()
          } else if (dx > 60 && Math.abs(dx) > Math.abs(dy)) {
            goPrev()
          }
        }}
      >
        {/* Background Media / Text Canvas */}
        <div
          data-status-stage
          tabIndex={-1}
          className={`no-focus-outline relative flex-1 flex items-center justify-center overflow-hidden pt-[76px] ${
            currentStatus.status_type !== 'text' && currentStatus.text_content ? 'pb-[92px]' : 'pb-4'
          } ${
            currentStatus.status_type === 'text'
              ? getStatusGradientClass(currentStatus.bg_gradient)
              : 'bg-black'
          }`}
          onPointerDown={() => setHolding(true)}
          onPointerUp={() => setHolding(false)}
          onPointerCancel={() => setHolding(false)}
          onPointerLeave={() => setHolding(false)}
        >
          {currentStatus.status_type === 'image' && (
            <AvatarImage
              src={currentStatus.media_url}
              alt="Status"
              loading="eager"
              className="max-h-full w-full object-contain pointer-events-none"
              fallback={<div className="px-6 py-4 text-xs text-zinc-400">Image unavailable</div>}
            />
          )}

          {video && (
            videoFailed ? (
              <div className="flex flex-col items-center gap-2 px-6 py-4 text-center text-xs text-zinc-300">
                <span role="status">Video unavailable</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setProgress(0)
                    setPaused(false)
                    setVideoAttempt(null)
                  }}
                  className="relative z-20 min-h-11 rounded-xl bg-white/15 px-5 text-xs font-semibold text-white hover:bg-white/25 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            ) : (
              <video
                ref={videoRef}
                key={`${video.id}:${sourceIndex}`}
                src={videoSrc}
                playsInline
                muted={muted}
                onTimeUpdate={() => {
                  if (!open) return
                  const v = videoRef.current
                  if (v && v.duration > 0) {
                    setProgress(Math.min(100, (v.currentTime / v.duration) * 100))
                  }
                }}
                onError={(e) => {
                  if (!open || e.currentTarget !== videoRef.current) return
                  setProgress(0)
                  setVideoAttempt({ video, index: sourceIndex + 1 })
                }}
                onEnded={goNext}
                className="max-h-full w-full object-contain"
              />
            )
          )}

          {songId && (
            <div className="vs-story" onPointerDown={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()}>
              <MusicCard key={statusId} id={songId} use="status" subject={statusId}
                label={'JDLX Vibe · ' + (minutesLeft >= 60 ? Math.floor(minutesLeft / 60) + 'h ' : '') +
                  (minutesLeft % 60 ? minutesLeft % 60 + 'm ' : '') + 'left'}
                onPlaying={setSongPlaying} />
              {currentStatus.text_content !== '♫ JDLX Vibe' && <p>{currentStatus.text_content}</p>}
            </div>
          )}
          {!songId && currentStatus.status_type === 'text' && (
            <div className="px-7 py-10 text-center max-h-full overflow-y-auto">
              <p
                className={`text-xl sm:text-2xl leading-relaxed whitespace-pre-wrap break-words ${getStatusFontClass(
                  currentStatus.font_style
                )}`}
              >
                {currentStatus.text_content}
              </p>
            </div>
          )}

          {/* Left / Right Tap Navigation Zones */}
          <button
            type="button"
            aria-label="Previous status"
            onClick={(e) => {
              e.stopPropagation()
              goPrev()
            }}
            className="absolute inset-y-16 left-0 w-[30%] z-10 cursor-pointer bg-transparent"
          />
          <button
            type="button"
            aria-label="Next status"
            onClick={(e) => {
              e.stopPropagation()
              goNext()
            }}
            className="absolute inset-y-16 right-0 w-[70%] z-10 cursor-pointer bg-transparent"
          />

          {/* Top Gradient Scrim + Progress + Author Bar */}
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/80 via-black/40 to-transparent pt-[max(0.75rem,env(safe-area-inset-top,0px))] px-3 pb-6"
          >
            {/* Segmented Progress Bars */}
            <div className="flex items-center gap-1 mb-2.5">
              {currentBundle.statuses.map((st, idx) => {
                const pct = idx < statusIdx ? 100 : idx > statusIdx ? 0 : progress
                return (
                  <div
                    key={st.id}
                    className="h-[3px] flex-1 rounded-full bg-white/25 overflow-hidden"
                  >
                    <div
                      className="h-full bg-amber-400 transition-none"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )
              })}
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-full overflow-hidden border border-white/25 bg-[#1a1d22] flex items-center justify-center font-bold text-xs text-amber-300 shrink-0">
                  <AvatarImage
                    src={currentBundle.avatar}
                    loading="eager"
                    className="w-full h-full object-cover"
                    fallback={(authorTitle[0] || 'U').toUpperCase()}
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold truncate">{authorTitle}</p>
                  <p className="text-[10.5px] text-white/70">
                    {formatStatusRelativeTime(currentStatus.created_at)}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {videoSrc && (
                  <button
                    type="button"
                    onClick={toggleVideoSound}
                    aria-label={muted ? 'Unmute video' : 'Mute video'}
                    className={`w-9 h-9 rounded-full flex items-center justify-center cursor-pointer ${muted ? 'bg-amber-400 text-black' : 'bg-black/40 hover:bg-black/60'}`}
                  >
                    {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                )}
                {!videoFailed && (
                  <button
                    type="button"
                    onClick={() => setPaused((p) => !p)}
                    aria-label={paused ? 'Resume' : 'Pause'}
                    className="w-8 h-8 rounded-full bg-black/40 hover:bg-black/60 flex items-center justify-center cursor-pointer"
                  >
                    {paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                  </button>
                )}
                {currentBundle.isMe && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onClose?.()
                        onOpenComposer?.()
                      }}
                      title="Add another status"
                      aria-label="Add another status"
                      className="w-8 h-8 rounded-full bg-amber-500 text-black hover:bg-amber-400 flex items-center justify-center cursor-pointer"
                    >
                      <Plus className="w-4 h-4 stroke-[2.5]" />
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={handleDeleteCurrent}
                      title="Delete status"
                      aria-label="Delete status"
                      className="w-8 h-8 rounded-full bg-rose-500/20 hover:bg-rose-500/35 text-rose-300 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close status viewer"
                  className="w-8 h-8 rounded-full bg-black/40 hover:bg-black/60 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Caption Overlay for Image / Video Statuses — sits in the reserved
              bottom padding zone above the footer, not glued onto the media */}
          {currentStatus.status_type !== 'text' && currentStatus.text_content && (
            <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/85 via-black/50 to-transparent px-5 pt-10 pb-5 text-center pointer-events-none">
              <p className="text-sm font-medium text-white drop-shadow-sm whitespace-pre-wrap break-words">
                {currentStatus.text_content}
              </p>
            </div>
          )}

          {/* Desktop Left/Right Arrows */}
          {(bundleIdx > 0 || statusIdx > 0) && (
            <button
              type="button"
              onClick={goPrev}
              aria-label="Previous"
              className="hidden sm:flex absolute left-2 top-1/2 -translate-y-1/2 z-20 w-8 h-8 rounded-full bg-black/50 hover:bg-black/80 items-center justify-center cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}
          {(bundleIdx < bundles.length - 1 || statusIdx < currentBundle.statuses.length - 1) && (
            <button
              type="button"
              onClick={goNext}
              aria-label="Next"
              className="hidden sm:flex absolute right-2 top-1/2 -translate-y-1/2 z-20 w-8 h-8 rounded-full bg-black/50 hover:bg-black/80 items-center justify-center cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Bottom Footer: Seen by (own) OR Reply input (friend) */}
        <div className="shrink-0 bg-black/95 border-t border-white/10 px-3 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]">
          {currentBundle.isMe ? (
            <div className="flex items-center justify-center">
              <button
                type="button"
                onClick={() => setShowViewersSheet((v) => !v)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 text-xs font-bold cursor-pointer transition"
              >
                <Eye className="w-4 h-4 text-amber-400" />
                <span>Seen by {viewersList.length}</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleSendReply} className="flex items-center gap-2">
              <input
                type="text"
                value={replyText}
                onFocus={() => setPaused(true)}
                onBlur={() => setPaused(false)}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder={`Reply to ${authorTitle}…`}
                className="flex-1 min-w-0 rounded-full border border-white/15 bg-white/10 px-4 py-2 text-xs text-white placeholder:text-zinc-400 focus:outline-none focus:border-amber-400"
              />
              <button
                type="submit"
                disabled={!replyText.trim() || sendingReply}
                aria-label="Send status reply"
                className="h-9 w-9 rounded-full bg-amber-400 text-[#171204] flex items-center justify-center shrink-0 disabled:opacity-45 cursor-pointer active:scale-95 transition"
              >
                <Send className="w-4 h-4 ml-0.5" />
              </button>
            </form>
          )}
        </div>

        {/* Viewers Bottom Sheet for Own Status */}
        {currentBundle.isMe && showViewersSheet && (
          <div
            onClick={() => setShowViewersSheet(false)}
            className="absolute inset-0 z-30 bg-black/60 flex items-end"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-h-[60%] rounded-t-[24px] bg-[#15171c] border-t border-white/10 flex flex-col overflow-hidden pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]"
            >
              <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
                <span className="text-xs font-bold flex items-center gap-1.5">
                  <Eye className="w-4 h-4 text-amber-400" />
                  Viewed by {viewersList.length}
                </span>
                <button
                  type="button"
                  onClick={() => setShowViewersSheet(false)}
                  aria-label="Close viewers"
                  className="ui-icon-btn h-7 w-7 text-zinc-400"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {viewersList.length === 0 ? (
                  <p className="text-center text-xs text-zinc-400 py-6">No views yet</p>
                ) : (
                  viewersList.map((viewer) => (
                    <div
                      key={viewer.user_id}
                      className="flex items-center justify-between gap-3 px-2 py-1.5 rounded-xl bg-white/[0.03]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-full overflow-hidden bg-[#1e2128] flex items-center justify-center text-xs font-bold text-amber-300 shrink-0">
                          <AvatarImage
                            src={viewer.avatar}
                            className="w-full h-full object-cover"
                            fallback={(viewer.name?.[0] || viewer.username?.[0] || 'U').toUpperCase()}
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold truncate">
                            {viewer.name || `@${viewer.username}`}
                          </p>
                          {viewer.username && (
                            <p className="text-[10.5px] font-mono text-zinc-400 truncate">
                              @{viewer.username}
                            </p>
                          )}
                        </div>
                      </div>
                      <span className="text-[10.5px] text-zinc-400 shrink-0">
                        {formatStatusRelativeTime(viewer.viewed_at)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
