import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, Loader2, RotateCcw, Send, Star, Trash2, Video, Image as ImageIcon, X } from 'lucide-react'
import { chatMediaSource } from '../config'
import { useChatStore } from '../store/useChatStore'
import { getMeaningfulMessageText } from '../utils/chatUiHelpers'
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
export function ViewOnceViewer({
  message,
  isUser = false,
  senderLabel = '',
  timeLabel = '',
  closeRef,
  onDismiss,
}) {
  useScreenProtection('view_once', Boolean(message))

  const mediaUrl = useMemo(() => (message ? chatMediaSource(message) : ''), [message])
  const isVideo = message?.message_type === 'video'
  const caption = message ? getMeaningfulMessageText(message) : ''
  const [mediaState, setMediaState] = useState(() => (mediaUrl ? 'loading' : 'error'))
  const [retryKey, setRetryKey] = useState(0)
  const mediaStateRef = useRef(mediaState)
  const closedRef = useRef(false)

  useEffect(() => {
    mediaStateRef.current = mediaState
  }, [mediaState])

  useEffect(() => {
    closedRef.current = false
    setMediaState(mediaUrl ? 'loading' : 'error')
    setRetryKey(0)
  }, [message?.id, mediaUrl])

  const handleClose = useCallback(() => {
    if (!message || closedRef.current) return
    closedRef.current = true
    const shouldConsume = !isUser && Number(message.id) > 0 && mediaStateRef.current === 'ready'
    if (shouldConsume) {
      useChatStore.getState().consumeViewOnceMessage(message.room_id, message.id).catch(() => {})
    }
    onDismiss?.()
  }, [message, isUser, onDismiss])

  useEffect(() => {
    if (closeRef) closeRef.current = handleClose
    return () => {
      if (closeRef && closeRef.current === handleClose) closeRef.current = null
    }
  }, [closeRef, handleClose])

  useEffect(() => {
    if (!message) return undefined
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      handleClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [message, handleClose])

  if (!message) return null

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isVideo ? 'View once video' : 'View once photo'}
      onClick={handleClose}
      className="fixed inset-0 z-[125] flex select-none flex-col bg-black jdlx-privacy-sensitive"
    >
      {/* Top translucent header bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 flex items-center justify-between gap-3 bg-gradient-to-b from-black/80 via-black/40 to-transparent px-4 pb-4 pt-[max(0.85rem,env(safe-area-inset-top,0px))]"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/12 px-2 py-0.5 text-[11px] font-semibold text-white">
              <ViewOnceIcon size={13} />
              <span>View once</span>
            </span>
            {senderLabel && (
              <span className="truncate text-sm font-semibold text-white">{senderLabel}</span>
            )}
          </div>
          {timeLabel && (
            <p className="mt-0.5 text-[11px] text-white/65">{timeLabel}</p>
          )}
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={handleClose}
          className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/12 text-white transition-colors hover:bg-white/20 active:scale-95"
        >
          <X className="h-[18px] w-[18px]" />
        </button>
      </div>

      {/* Media viewport — tapping empty black space around media closes cleanly */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-3 py-2">
        {mediaState === 'loading' && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2.5 text-white/80">
            <Loader2 className="h-7 w-7 animate-spin" />
            <span className="text-xs font-medium">Opening…</span>
          </div>
        )}

        {mediaState === 'error' ? (
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-w-xs flex-col items-center gap-3 rounded-2xl border border-white/10 bg-[#14161a]/95 px-6 py-5 text-center"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/[0.08] text-zinc-200">
              <AlertCircle className="h-5 w-5" />
            </span>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-white">Couldn&apos;t load this {isVideo ? 'video' : 'photo'}</p>
              <p className="text-xs text-zinc-400">
                {mediaUrl
                  ? 'Check your connection and retry. It won’t be marked viewed until it opens.'
                  : 'This view-once media is no longer available.'}
              </p>
            </div>
            <div className="flex items-center gap-2 pt-1">
              {mediaUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setMediaState('loading')
                    setRetryKey((k) => k + 1)
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-amber-400 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-300"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Retry</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleClose}
                className="cursor-pointer rounded-full bg-white/10 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/20"
              >
                Close
              </button>
            </div>
          </div>
        ) : isVideo ? (
          <video
            key={`vo-video-${message.id}-${retryKey}`}
            src={mediaUrl}
            controls
            autoPlay
            playsInline
            controlsList="nodownload noplaybackrate"
            disablePictureInPicture
            onClick={(e) => e.stopPropagation()}
            onLoadedData={() => setMediaState('ready')}
            onError={() => setMediaState('error')}
            className={`max-h-full max-w-full rounded-xl transition-opacity duration-200 ${
              mediaState === 'ready' ? 'opacity-100' : 'opacity-0'
            }`}
            {...protectedMediaProps}
          />
        ) : (
          <img
            key={`vo-img-${message.id}-${retryKey}`}
            src={mediaUrl}
            alt=""
            onClick={(e) => e.stopPropagation()}
            onLoad={() => setMediaState('ready')}
            onError={() => setMediaState('error')}
            className={`max-h-full max-w-full rounded-xl object-contain transition-opacity duration-200 ${
              mediaState === 'ready' ? 'opacity-100' : 'opacity-0'
            }`}
            {...protectedMediaProps}
          />
        )}
      </div>

      {/* Bottom caption + clear disappearance hint */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 flex flex-col items-center gap-2 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom,0px))]"
      >
        {caption && (
          <p className="max-w-lg break-words rounded-2xl bg-black/60 px-3.5 py-2 text-center text-sm text-white/95 backdrop-blur-sm">
            {caption}
          </p>
        )}
        <p className="text-[11px] font-medium text-white/55">
          {isUser
            ? 'Preview only · Disappears after recipient closes it'
            : mediaState === 'ready'
              ? `This ${isVideo ? 'video' : 'photo'} disappears when you close it`
              : `View once ${isVideo ? 'video' : 'photo'}`}
        </p>
      </div>
    </div>,
    document.body,
  )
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
      className="fixed inset-0 z-[60] flex flex-col bg-black"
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

      <div className="flex min-h-0 flex-1 items-center justify-center px-3 py-2">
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
          <div className={`flex flex-1 items-center gap-1.5 rounded-full border py-1.5 pl-4 pr-2 ${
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
              className="flex-1 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
            />
            {caption && (
              <button
                type="button"
                aria-label="Clear caption"
                onClick={() => onChange?.({ caption: '' })}
                className="cursor-pointer rounded-full p-1 text-zinc-400 hover:text-white"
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
