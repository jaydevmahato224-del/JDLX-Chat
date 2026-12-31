import { MusicMessage } from '../vibe/MusicCard'
import { musicReference } from '../vibe/socialCore'
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Ban,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileArchive,
  FileText,
  Hourglass,
  Image as ImageIcon,
  ImageOff,
  Info,
  Lock,
  Minimize2,
  MoreVertical,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneMissed,
  PhoneOff,
  PhoneOutgoing,
  RotateCcw,
  ShieldAlert,
  Star,
  Timer,
  Trash2,
  Video,
  X,
} from 'lucide-react'
import { chatMediaSource, resolveMediaUrl } from '../config'
import { triggerHaptic } from '../utils/haptics'
import { sameId } from '../utils/ids'
import { isOwnChatMessage, sameChatSender } from '../utils/messageSender'
import { buildCallPresentation } from '../utils/callTimelineHelpers'
import {
  animateReactionTap,
  formatMessageDateDivider,
  formatMessageTime,
  getChatAttachmentKind,
  isChatImageMessage,
  getMeaningfulMessageText,
  getMessageMediaFallbackLabel,
  sanitizeSafeUrl,
} from '../utils/chatUiHelpers'
import { parseLocationMessage } from '../utils/locationHelpers'
import LocationMessageCard from './LocationMessageCard'
import { ViewOnceBubble, ViewOnceOpenedBubble } from './ViewOnce'
import SwipeableMessageBubble from './SwipeableMessageBubble'
import { useDecryptedMediaUrl } from '../hooks/useDecryptedMediaUrl'
import { EncryptedChatVideo } from './EncryptedMedia'
import MessageRetryButton from './MessageRetryButton'
import VoiceNotePlayer from './VoiceNotePlayer'
import RetryableChatImage from './RetryableChatImage'

/**
 * Chat photos are served by the backend with a signed `?m=` token, and the
 * browser never retries a failed <img>. A single transient failure (a rolling
 * deploy, a 502, a weak mobile connection) or an aged-out signature used to
 * leave the photo permanently broken — users saw images disappear on their own.
 * The shared retry component tries the media through the unsigned and
 * DB-backed proxy URLs, gives the whole chain one delayed retry, then we offer
 * a manual reload.
 */
const ChatPhoto = memo(function ChatPhoto({
  src,
  message = null,
  alt,
  className = '',
  onClick,
  variant = 'album',
  isUser = false,
  isLight = false,
  hideReloadOverlay = false,
  ...rest
}) {
  const [reloadToken, setReloadToken] = useState(0)
  const [photoState, setPhotoState] = useState({ src: '', token: 0, status: 'loading' })
  const encMedia = useDecryptedMediaUrl(message, src)
  const resolvedSrc = encMedia.encrypted ? encMedia.url : src

  const activeStatus = encMedia.encrypted && encMedia.status !== 'ready'
    ? encMedia.status
    : !resolvedSrc
      ? 'failed'
      : (photoState.src === resolvedSrc && photoState.token === reloadToken ? photoState.status : 'loading')
  const isLoaded = activeStatus === 'loaded'
  const isFailed = activeStatus === 'failed' || activeStatus === 'error'
  const isLocked = activeStatus === 'locked'
  const isDecrypting = encMedia.encrypted && activeStatus === 'loading' && !resolvedSrc
  const isSingle = variant === 'single'

  const triggerReload = useCallback((event) => {
    event?.stopPropagation?.()
    if (encMedia.encrypted) {
      encMedia.retry()
      return
    }
    if (!resolvedSrc) return
    const nextToken = reloadToken + 1
    setReloadToken(nextToken)
    setPhotoState({ src: resolvedSrc, token: nextToken, status: 'loading' })
  }, [encMedia, reloadToken, resolvedSrc])

  const placeholderSurfaceClass = isUser
    ? 'bg-black/[0.08] border-black/15 text-[#09090b]'
    : isLight
      ? 'bg-slate-100/95 border-slate-200 text-slate-700'
      : 'bg-white/[0.07] border-white/10 text-zinc-200'

  const badgeSurfaceClass = isUser
    ? 'bg-[#09090b]/12 text-[#09090b]'
    : isLight
      ? 'bg-white border border-slate-200 text-amber-600'
      : 'bg-white/10 border border-white/10 text-amber-400'

  if (isLocked) {
    return (
      <div
        className={`w-full h-full ${isSingle ? 'rounded-xl border px-2 pb-5' : ''} flex flex-col items-center justify-center gap-1 text-center ${placeholderSurfaceClass}`}
      >
        <span className={`${isSingle ? 'w-11 h-11 rounded-2xl' : 'w-9 h-9 rounded-xl'} flex items-center justify-center shadow-xs ${badgeSurfaceClass}`}>
          <Lock className={isSingle ? 'h-5 w-5' : 'h-4 w-4'} />
        </span>
        {isSingle && (
          <span className="block text-xs font-bold leading-tight">Encrypted photo</span>
        )}
      </div>
    )
  }

  if (isFailed) {
    const canRetry = Boolean(resolvedSrc || (encMedia.encrypted && message?._encMedia?.keyB64))
    if (hideReloadOverlay) {
      return isSingle ? (
        <div
          className={`w-full h-full rounded-xl border ${placeholderSurfaceClass}`}
          aria-hidden="true"
        />
      ) : (
        <div className={`w-full h-full ${placeholderSurfaceClass}`} aria-hidden="true" />
      )
    }

    if (isSingle) {
      const isMissingOnDevice = encMedia.errorCode === 'not_found' || encMedia.errorCode === 'invalid_payload'
      return (
        <button
          type="button"
          onClick={canRetry ? triggerReload : undefined}
          className={`w-full h-full rounded-xl border flex flex-col items-center justify-center gap-1 px-2 pb-5 text-center transition active:scale-[0.99] ${
            canRetry ? 'cursor-pointer hover:brightness-95' : 'cursor-default'
          } ${placeholderSurfaceClass}`}
        >
          <span className={`w-11 h-11 rounded-2xl flex items-center justify-center shadow-xs ${badgeSurfaceClass}`}>
            <ImageOff className="h-5 w-5" />
          </span>
          <span className="space-y-1">
            <span className="block text-xs font-bold leading-tight">
              {isMissingOnDevice ? 'Unavailable on device' : <>Photo didn&apos;t load</>}
            </span>
            {isMissingOnDevice && !isUser && (
              <span className="block text-[10px] opacity-75 leading-tight">
                Not found on device or server
              </span>
            )}
            {canRetry && (
              <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold ${
                isUser
                  ? 'bg-[#09090b]/12 text-[#09090b]'
                  : isLight
                    ? 'bg-white border border-slate-200 text-slate-700'
                    : 'bg-white/10 text-zinc-200'
              }`}>
                <RotateCcw className="h-3 w-3" />
                <span>{isMissingOnDevice ? 'Check again' : 'Tap to reload'}</span>
              </span>
            )}
          </span>
        </button>
      )
    }

    const isMissingCell = encMedia.errorCode === 'not_found' || encMedia.errorCode === 'invalid_payload'
    return (
      <button
        type="button"
        onClick={(resolvedSrc || (encMedia.encrypted && message?._encMedia?.keyB64)) ? triggerReload : undefined}
        className={`absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 px-2 text-center transition ${
          (resolvedSrc || (encMedia.encrypted && message?._encMedia?.keyB64)) ? 'cursor-pointer' : 'cursor-default'
        } ${
          isLight
            ? 'bg-slate-100/95 text-slate-700 hover:bg-slate-200/90'
            : 'bg-[#0b0d10]/90 text-zinc-200 hover:bg-[#12151a]'
        }`}
      >
        <span className={`w-9 h-9 rounded-xl flex items-center justify-center ${
          isLight ? 'bg-white border border-slate-200 text-amber-600' : 'bg-white/10 text-amber-400'
        }`}>
          <ImageOff className="h-4 w-4" />
        </span>
        <span className="text-[11px] font-bold leading-tight">
          {isMissingCell
            ? 'Unavailable'
            : (resolvedSrc || (encMedia.encrypted && message?._encMedia?.keyB64)) ? 'Tap to reload' : 'Unavailable'}
        </span>
      </button>
    )
  }

  return (
    <div
      className="relative w-full h-full"
    >
      {(!isLoaded || isDecrypting) && (
        <div
          aria-hidden="true"
          className={`absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-xl animate-pulse ${
            isUser
              ? 'bg-black/[0.08] text-[#09090b]/60'
              : isLight
                ? 'bg-slate-200/80 text-slate-500'
                : 'bg-zinc-800/85 text-zinc-400'
          }`}
        >
          <ImageIcon className="h-6 w-6 opacity-70" />
          {isSingle && <span className="text-[10.5px] font-semibold opacity-75">{isDecrypting ? 'Decrypting photo…' : 'Loading photo…'}</span>}
        </div>
      )}
      {!isDecrypting && resolvedSrc && (
        <RetryableChatImage
          {...rest}
          src={resolvedSrc}
          alt={alt}
          className={`${className} transition-opacity duration-200 ${isLoaded ? 'opacity-100' : 'opacity-0'}`}
          onClick={onClick}
          reloadToken={reloadToken}
          onLoad={() => setPhotoState({ src: resolvedSrc, token: reloadToken, status: 'loaded' })}
          onFailed={() => setPhotoState({ src: resolvedSrc, token: reloadToken, status: 'failed' })}
        />
      )}
    </div>
  )
})

function CellUploadOverlay({ pm, onRetryAnyMessage, onCompressAndRetry, onCancelUpload, compact = false, reserveTimestampSpace = false }) {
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
              onCancelUpload(pm.id)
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
    // Album cells are ~120px squares, so the failed overlay must stay compact
    // there: inline icon+title, stacked single-line actions, and (where the
    // floating timestamp pill sits) a reserved bottom strip. Handlers and
    // _failReason are unchanged; single photos keep the roomier layout.
    const hideHintForTimestamp = compact && reserveTimestampSpace
    return (
      <div
        title={pm._failReason || 'Failed to send'}
        className={`absolute inset-0 bg-black/70 backdrop-blur-[2px] flex flex-col items-center justify-center text-center z-10 select-none ${
          reserveTimestampSpace
            ? 'px-1.5 pt-1.5 pb-7'
            : compact
              ? 'p-1.5'
              : 'p-2'
        } ${compact ? 'gap-1' : 'gap-1.5'}`}
      >
        <div className="flex min-w-0 max-w-full items-center justify-center gap-1">
          <div className={`${compact ? 'w-5 h-5' : 'w-7 h-7'} shrink-0 rounded-full bg-rose-500/25 border border-rose-400/50 flex items-center justify-center text-rose-300 shadow`}>
            <AlertCircle className={compact ? 'w-3 h-3' : 'w-4 h-4'} />
          </div>
          <p className={`${compact ? 'text-[11px] leading-[14px]' : 'text-xs leading-4'} font-bold whitespace-nowrap text-white drop-shadow`}>
            {pm._uploadFailed ? 'Upload failed' : 'Send failed'}
          </p>
        </div>
        {pm._canCompressRetry && !hideHintForTimestamp && (
          <p className={`${compact ? 'text-[9px] leading-[11px] max-w-[170px]' : 'text-[9.5px] leading-tight max-w-[180px]'} text-amber-200/95 line-clamp-2 drop-shadow`}>
            Large image — compress to send faster
          </p>
        )}
        <div className={`flex flex-col items-center justify-center ${compact ? 'gap-1' : 'gap-1.5'} mt-0.5 max-w-full`}>
          {pm._canCompressRetry && typeof onCompressAndRetry === 'function' && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onCompressAndRetry(pm)
              }}
              title={pm._failReason || 'Compress photo and retry upload'}
              className={compact
                ? 'inline-flex max-w-full items-center gap-[3px] whitespace-nowrap px-1.5 py-[3px] rounded-full bg-amber-400 text-black text-[9px] leading-[11px] font-extrabold shadow hover:bg-amber-300 active:scale-95 transition cursor-pointer'
                : 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-400 text-black text-[10px] font-extrabold shadow hover:bg-amber-300 active:scale-95 transition cursor-pointer'}
            >
              <Minimize2 className={`${compact ? 'w-2.5 h-2.5' : 'w-3 h-3'} shrink-0`} />
              <span className="min-w-0 truncate">Compress &amp; Retry</span>
            </button>
          )}
          <div className="flex items-center justify-center gap-1.5">
            <MessageRetryButton compact={compact} onRetry={() => onRetryAnyMessage(pm)} label="Retry attachment" />
            <button
              type="button"
              aria-label="Remove failed attachment"
              onClick={(e) => {
                e.stopPropagation()
                onCancelUpload(pm.id)
              }}
              title="Remove failed attachment"
              className={compact
                ? 'inline-flex w-[22px] h-[22px] shrink-0 items-center justify-center rounded-full bg-white/20 text-white hover:bg-rose-500/80 active:scale-95 transition cursor-pointer'
                : 'px-2 py-1 rounded-full bg-white/20 text-white text-[10.5px] font-semibold hover:bg-rose-500/80 active:scale-95 transition cursor-pointer'}
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>
    )
  }

  return null
}

const EMPTY_CALL = Object.freeze({})
const CallTimelineCard = memo(function CallTimelineCard({
  item,
  showDateDivider,
  isFirstInGroup,
  isUser,
  bubbleAnim,
  isLight,
  onCallBack,
}) {
  const [expanded, setExpanded] = useState(false)
  const rawItem = item?.message || item || {}
  const call = rawItem._call || item?._call || EMPTY_CALL
  const pres = useMemo(() => buildCallPresentation(call), [call])
  const footerSummary = pres.timelineSummary || formatMessageTime(rawItem.created_at) || ''

  const badgeToneClass =
    pres.tone === 'missed'
      ? (isLight ? 'bg-rose-100 text-rose-600' : 'bg-rose-500/15 text-rose-400')
      : pres.tone === 'completed'
        ? (isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/15 text-emerald-400')
        : pres.tone === 'live'
          ? (isLight ? 'bg-amber-200 text-amber-800 animate-pulse' : 'bg-amber-400/20 text-amber-300 animate-pulse')
          : (isLight ? 'bg-slate-200/80 text-slate-600' : 'bg-zinc-800 text-zinc-300')

  const statusPillClass =
    pres.tone === 'missed'
      ? (isLight ? 'bg-rose-100/90 text-rose-700 border-rose-200' : 'bg-rose-500/15 text-rose-300 border-rose-500/25')
      : pres.tone === 'completed'
        ? (isLight ? 'bg-emerald-100/90 text-emerald-700 border-emerald-200' : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25')
        : pres.tone === 'live'
          ? (isLight ? 'bg-amber-100 text-amber-800 border-amber-300' : 'bg-amber-400/15 text-amber-300 border-amber-400/25')
          : (isLight ? 'bg-slate-100 text-slate-600 border-slate-200' : 'bg-white/[0.06] text-zinc-300 border-white/[0.08]')

  const cardSurfaceClass =
    pres.tone === 'missed'
      ? (isLight
          ? 'bg-rose-50/90 border-rose-200/90 text-slate-900 hover:bg-rose-50'
          : 'bg-[#1a1215] border-rose-500/25 text-zinc-100 hover:bg-[#1f1519]')
      : pres.tone === 'completed'
        ? (isLight
            ? 'bg-emerald-50/60 border-emerald-200/90 text-slate-900 hover:bg-emerald-50/90'
            : 'bg-[#101915] border-emerald-500/25 text-zinc-100 hover:bg-[#14201a]')
        : isUser
          ? (isLight
              ? 'bg-amber-50/95 border-amber-300/80 text-slate-900 hover:bg-amber-100/70'
              : 'bg-[#19160e] border-amber-400/25 text-zinc-100 hover:bg-[#201c12]')
          : (isLight
              ? 'bg-white border-[#e4e7ec] text-slate-900 hover:bg-slate-50/80'
              : 'bg-[#16181d] border-white/[0.08] text-zinc-100 hover:bg-[#1b1e25]')

  const dividerColor = isLight ? 'border-black/10' : 'border-white/[0.08]'
  const mutedColor = isLight ? 'text-slate-500' : 'text-zinc-400'

  const renderCallIcon = () => {
    if (pres.outcome === 'missed' || pres.outcome === 'declined' || pres.outcome === 'no_answer') {
      return <PhoneMissed className="w-4 h-4" />
    }
    if (pres.outcome === 'cancelled') {
      return <PhoneOff className="w-4 h-4" />
    }
    if (pres.isVideo) {
      return <Video className="w-4 h-4" />
    }
    if (pres.tone === 'live') {
      return <PhoneCall className="w-4 h-4" />
    }
    return pres.isOutgoing ? <PhoneOutgoing className="w-4 h-4" /> : <PhoneIncoming className="w-4 h-4" />
  }

  return (
    <div
      id={`chat-msg-${rawItem.id || item.id}`}
      className="chat-message-row w-full flex flex-col transition-colors duration-200 rounded-2xl"
    >
      {showDateDivider && (
        <div className="flex justify-center my-3 select-none pointer-events-none">
          <span className={`rounded-full border px-3 py-1 text-[10.5px] font-medium tracking-wide backdrop-blur-md ${
            isLight
              ? 'border-[#e4e7ec] bg-white/90 text-slate-500 shadow-sm'
              : 'border-white/[0.07] bg-[#16181d]/90 text-zinc-400 shadow-sm'
          }`}>
            {formatMessageDateDivider(rawItem.created_at)}
          </span>
        </div>
      )}

      <div
        style={bubbleAnim?.delayMs ? { animationDelay: `${bubbleAnim.delayMs}ms` } : undefined}
        className={`flex flex-col min-w-0 ${isUser ? 'items-end' : 'items-start'} max-w-[88%] sm:max-w-[72%] ${
          isUser ? 'ml-auto' : 'mr-auto'
        } ${showDateDivider ? 'mt-0' : isFirstInGroup ? 'mt-3 sm:mt-3.5' : 'mt-1'} ${
          bubbleAnim?.className || ''
        }`}
      >
        <div
          role="button"
          tabIndex={0}
          onClick={() => {
            triggerHaptic('light')
            setExpanded((prev) => !prev)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              setExpanded((prev) => !prev)
            }
          }}
          aria-expanded={expanded}
          aria-label={`${pres.title}, ${pres.subtitle}${pres.timelineSummary ? `, ${pres.timelineSummary}` : ''}`}
          className={`w-full min-w-[min(238px,100%)] sm:min-w-[270px] max-w-full sm:max-w-[325px] rounded-2xl border px-3 py-2.5 shadow-sm select-none cursor-pointer transition-colors ${cardSurfaceClass}`}
        >
          <div className="flex items-center gap-2.5">
            <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${badgeToneClass}`}>
              {renderCallIcon()}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1">
                <p className="text-[13px] font-bold leading-tight truncate">
                  {pres.title}
                </p>
                {pres.isOutgoing ? (
                  <ArrowUpRight className={`w-3.5 h-3.5 shrink-0 ${
                    pres.tone === 'missed'
                      ? 'text-rose-500'
                      : pres.tone === 'completed'
                        ? 'text-emerald-500'
                        : mutedColor
                  }`} />
                ) : (
                  <ArrowDownLeft className={`w-3.5 h-3.5 shrink-0 ${
                    pres.tone === 'missed'
                      ? 'text-rose-500'
                      : pres.tone === 'completed'
                        ? 'text-emerald-500'
                        : mutedColor
                  }`} />
                )}
              </div>
              <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                <p className={`text-[11.5px] font-semibold truncate ${
                  pres.tone === 'missed'
                    ? (isLight ? 'text-rose-600' : 'text-rose-400')
                    : pres.tone === 'completed'
                      ? (isLight ? 'text-emerald-700' : 'text-emerald-400')
                      : mutedColor
                }`}>
                  {pres.subtitle}
                </p>
                {pres.statusBadge && pres.statusBadge !== pres.subtitle && (
                  <span className={`shrink-0 rounded-full border px-1.5 py-0.2 text-[9.5px] font-bold tracking-wide ${statusPillClass}`}>
                    {pres.statusBadge}
                  </span>
                )}
              </div>
            </div>

            {typeof onCallBack === 'function' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  triggerHaptic('light')
                  onCallBack(pres.isVideo ? 'video' : 'voice')
                }}
                title={pres.isVideo ? 'Video call back' : 'Voice call back'}
                aria-label={pres.isVideo ? 'Video call back' : 'Voice call back'}
                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition active:scale-95 cursor-pointer ${
                  isLight
                    ? 'bg-slate-100 hover:bg-amber-100 text-slate-700 hover:text-amber-800'
                    : 'bg-white/[0.07] hover:bg-[#facc15]/20 text-zinc-200 hover:text-[#facc15]'
                }`}
              >
                {pres.isVideo ? <Video className="w-3.5 h-3.5" /> : <Phone className="w-3.5 h-3.5" />}
              </button>
            )}
          </div>

          {footerSummary && (
            <div className={`mt-2 pt-1.5 border-t flex items-center justify-between gap-2 text-[10.5px] font-medium ${dividerColor} ${mutedColor}`}>
              <span className="inline-flex items-center gap-1 min-w-0 truncate">
                <Clock className="w-3 h-3 shrink-0 opacity-80" />
                <span className="truncate">{footerSummary}</span>
              </span>
              <span className="inline-flex items-center gap-0.5 shrink-0 opacity-75">
                {expanded ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </span>
            </div>
          )}

          {expanded && (
            <div className={`mt-2 pt-2 border-t grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px] ${dividerColor}`}>
              <span className={mutedColor}>{pres.isOutgoing ? 'Dialed at' : 'Incoming at'}</span>
              <span className="text-right font-semibold tabular-nums">{pres.startedExactLabel || '—'}</span>

              {pres.answeredExactLabel && (
                <>
                  <span className={mutedColor}>Connected at</span>
                  <span className="text-right font-semibold tabular-nums">
                    {pres.answeredExactLabel}
                    {pres.ringDelayLabel ? ` (${pres.ringDelayLabel} ring)` : ''}
                  </span>
                </>
              )}

              {pres.endedExactLabel && (
                <>
                  <span className={mutedColor}>Disconnected</span>
                  <span className="text-right font-semibold tabular-nums">{pres.endedExactLabel}</span>
                </>
              )}

              <span className={mutedColor}>Call status</span>
              <span className="text-right font-semibold">
                {pres.statusLabel}
                {pres.durationLabel ? ` · ${pres.durationLabel}` : ''}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
})

const ChatMessageRow = memo(function ChatMessageRow({
  item,
  showDateDivider,
  isFirstInGroup,
  isLastInGroup,
  isUser,
  bubbleCorners,
  bubbleAnim,
  quotedMessage,
  singleImageIdx,
  allChatImages,
  isCurrentSearchMatch,
  isAnySearchMatch,
  activeSearchQuery,
  hasFloatingHeart,
  isMessageStarredFlag,
  hasStarredInAlbum,
  disappearingMode,
  activeRoomId,
  isGroupRoom,
  memberTag,
  contactDisplayName,
  otherUserId,
  isLight,
  renderMessageStatusTicks,
  renderHighlightedMessageText,
  openLightbox,
  onOpenViewOnce,
  handleDownloadMedia,
  handleOpenActionMenu,
  handleCancelUpload,
  handleRetryAnyMessage,
  handleCompressAndRetryUpload,
  handleRetryAlbum,
  handleSwipeReply,
  handleDoubleTapReaction,
  handleLongPressMessage,
  toggleReaction,
  onJumpToQuote,
  onRetryDecryptRoom,
  onCallBack,
  keysSyncing = false,
  expandedMessageIds,
  onToggleMessageExpanded,
}) {
  const isAlbum = item.type === 'album'
  const m = item.message
  const lastMsg = item.lastMessage || m
  const album = useMemo(() => item.messages || [m], [item.messages, m])

  // These hooks must run on every render. They used to sit below the
  // call-event early return, so an instance that switched between a call
  // event and a normal message changed hook order (React error / lost memo).
  const albumImages = useMemo(() => {
    if (!isAlbum) return []
    return album.map((pm, pIdx) => ({
      url: chatMediaSource(pm),
      remote_url: pm._localMediaUrl && pm.media_url ? resolveMediaUrl(pm.media_url) : undefined,
      id: pm.id,
      caption: getMeaningfulMessageText(pm),
      sender_name: pm.sender_name,
      created_at: pm.created_at,
      index: pIdx,
      message: pm,
    }))
  }, [isAlbum, album])

  const albumCaptions = useMemo(() => {
    if (!isAlbum) return []
    return album.map((pm) => getMeaningfulMessageText(pm).trim()).filter(Boolean)
  }, [isAlbum, album])
  const hasAlbumCaptions = albumCaptions.length > 0

  const albumReactions = useMemo(() => {
    if (!isAlbum) return []
    const map = {}
    album.forEach((pm) => {
      ;(pm.reactions || []).forEach((r) => {
        if (!map[r.emoji]) {
          map[r.emoji] = { emoji: r.emoji, count: 0, mine: false, targetId: pm.id }
        }
        map[r.emoji].count += r.count || 1
        if (r.mine) {
          map[r.emoji].mine = true
          map[r.emoji].targetId = pm.id
        }
      })
    })
    return Object.values(map)
  }, [isAlbum, album])

  if (m._isNotice) {
    return (
      <div className={`chat-message-row flex flex-col items-center text-center ${showDateDivider ? 'mt-0' : 'mt-3 sm:mt-3.5'}`} data-room-notice="">
        {showDateDivider && (
          <div className="flex justify-center my-3 select-none pointer-events-none">
            <span className="rounded-full bg-zinc-800/80 px-3 py-1 text-[10px] text-white">{formatMessageDateDivider(m.created_at)}</span>
          </div>
        )}
        <div className={'inline-flex max-w-[88%] items-center gap-2 rounded-2xl border px-3 py-2 shadow-sm backdrop-blur-md ' +
          (isLight ? 'border-amber-200/60 bg-white/95 text-slate-700' : 'border-white/10 bg-zinc-900/95 text-zinc-200')}>
          {m.local ? <Lock className="h-3.5 w-3.5 shrink-0 text-amber-500" /> : <Info className="h-4 w-4 shrink-0 text-amber-500" />}
          <span className="text-[11px] font-semibold leading-4">{m.notice}
            {m.local && <span className="block text-[10px] font-normal opacity-70">Only on this device</span>}
          </span>
          <time className="shrink-0 text-[9px] tabular-nums opacity-65" dateTime={m.created_at}>{formatMessageTime(m.created_at)}</time>
        </div>
      </div>
    )
  }

  if (m && (m._isCallEvent || m.message_type === 'call')) {
    return (
      <CallTimelineCard
        item={item}
        showDateDivider={showDateDivider}
        isFirstInGroup={isFirstInGroup}
        isLastInGroup={isLastInGroup}
        isUser={isUser}
        bubbleAnim={bubbleAnim}
        isLight={isLight}
        onCallBack={onCallBack}
      />
    )
  }

  const isImage = isChatImageMessage(m)
  const isViewOnce = Boolean(m.view_once) && !m.deleted && m.message_type !== 'deleted'
  const isViewOnceConsumed = isViewOnce && Boolean(m.view_once_consumed_at)
  const isViewOnceUnopened = isViewOnce && !m.view_once_consumed_at
  const viewOnceKind = getChatAttachmentKind(m) === 'video' ? 'video' : 'image'
  const hasText = Boolean(getMeaningfulMessageText(m))
  const music = hasText && !m._unencryptedWarning && !m.media_url && m.message_type === 'text' && musicReference(m.message)
  // Location/live-location bubbles render the map card instead of the raw
  // JSON payload. Locked or undecryptable copies parse to null and keep
  // their existing lock/placeholder rendering below.
  const locationPayload = parseLocationMessage(m)

  return (
    <div
      id={`chat-msg-${m.id}`}
      className={`chat-message-row w-full flex flex-col transition-colors duration-200 rounded-2xl ${
        isCurrentSearchMatch
          ? 'ring-2 ring-amber-400 bg-amber-400/15 p-1 -m-1 shadow-[0_0_24px_rgba(250,204,21,0.35)]'
          : isAnySearchMatch
            ? 'ring-1 ring-amber-400/40 bg-amber-400/5'
            : ''
      }`}
    >
      {/* Date Divider */}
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

      <div
        style={bubbleAnim?.delayMs ? { animationDelay: `${bubbleAnim.delayMs}ms` } : undefined}
        className={`flex flex-col min-w-0 ${isUser ? 'items-end' : 'items-start'} max-w-[85%] sm:max-w-[70%] ${
          isUser ? 'ml-auto' : 'mr-auto'
        } ${showDateDivider ? 'mt-0' : isFirstInGroup ? 'mt-3 sm:mt-3.5' : 'mt-1'} ${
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
            onDoubleClick={(event) => {
              if (!event.target.closest('button, a, input')) handleDoubleTapReaction(m)
            }}
            style={{ WebkitTouchCallout: 'none' }}
            className={`group relative min-w-0 max-w-full jdlx-stealth-msg ${
              isAlbum
                ? 'p-1 w-[min(252px,72vw)] sm:w-[276px] max-w-full'
                : isImage
                  ? 'p-1 w-[min(240px,70vw)] sm:w-[264px] max-w-full'
                  : 'px-3.5 py-2 sm:px-4 sm:py-2.5 text-[13px] sm:text-[14px]'
            } break-words leading-relaxed shadow-sm select-none md:select-text ${bubbleCorners} ${
              isUser
                ? 'bg-[var(--bubble-out)] font-medium text-[#201804]'
                : isLight
                  ? 'border border-[#e4e7ec] bg-white text-slate-900'
                  : 'border border-white/[0.06] bg-[#16181d] text-zinc-100'
            }`}
          >
            {hasFloatingHeart && (
              <span className="absolute top-1/2 left-1/2 pointer-events-none text-3xl z-30 animate-heart-float select-none">
                ❤️
              </span>
            )}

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

            {!isUser && isFirstInGroup && isGroupRoom && (
              <p className={`text-[11px] font-bold mb-1 tracking-tight select-none ${isAlbum || (isImage && !hasText) ? 'px-1.5 pt-0.5' : ''} ${
                isLight ? 'text-amber-700' : 'text-amber-400'
              }`}>
                {m.sender_name || 'Member'}
                {memberTag && <span className="ml-2 break-all text-[10px] font-medium opacity-75">· {memberTag}</span>}
              </p>
            )}

            {Boolean(m.reply_to_id) && (
              <button type="button"
                aria-label="Go to original message"
                onClick={(event) => {
                  event.stopPropagation()
                  onJumpToQuote(m.reply_to_id, m.id)
                }}
                className={`block w-full max-w-full cursor-pointer text-left focus-visible:outline-2 mb-1.5 px-2.5 py-1.5 rounded-lg border-l-2 text-[11px] ${
                isUser
                  ? 'bg-black/10 border-[#09090b]/50 text-[#09090b]'
                  : isLight
                    ? 'bg-slate-50 border-amber-400 text-slate-700'
                    : 'bg-[#09090b]/80 border-[#facc15] text-zinc-300'
              } ${isAlbum || (isImage && !hasText) ? 'mx-1 mt-1 mb-1.5' : ''}`}>
                <span className="block font-black truncate">
                  {quotedMessage ? (quotedMessage.sender_name || 'Message') : 'Message'}
                </span>
                <span className="block truncate opacity-80">
                  {quotedMessage
                    ? (quotedMessage.deleted || quotedMessage.message_type === 'deleted'
                      ? 'This message was deleted'
                      : (getMeaningfulMessageText(quotedMessage) || getMessageMediaFallbackLabel(quotedMessage)))
                    : 'Original message'}
                </span>
              </button>
            )}

            {isAlbum ? (
              <div className="flex flex-col">
                <div className="relative rounded-xl overflow-hidden shadow-xs">
                  {album.length === 2 && (
                    <div className="grid grid-cols-2 gap-1 rounded-xl overflow-hidden bg-black/20">
                      {album.slice(0, 2).map((pm, pIdx) => (
                        <div key={pm.id} className={`relative aspect-square overflow-hidden group/cell ${isLight ? 'bg-slate-200/60' : 'bg-zinc-900/60'}`}>
                          <ChatPhoto
                            src={pm._previewUrl || chatMediaSource(pm)}
                            message={pm}
                            alt={`Photo ${pIdx + 1}`}
                            variant="album"
                            isUser={isUser}
                            isLight={isLight}
                            hideReloadOverlay={Boolean(pm._uploading || pm._uploadFailed || pm._failed)}
                            loading="lazy"
                            decoding="async"
                            onClick={() => {
                              if (pm._uploading || pm._uploadFailed || pm._failed || (typeof pm.id === 'number' && pm.id < 0)) return
                              openLightbox(chatMediaSource(pm), albumImages, pIdx)
                            }}
                            className={`w-full h-full object-cover transition-transform duration-200 ${
                              pm._uploading ? 'filter brightness-75' : 'cursor-pointer hover:scale-[1.03]'
                            }`}
                          />
                          <CellUploadOverlay pm={pm} compact reserveTimestampSpace={pIdx === 1} onRetryAnyMessage={handleRetryAnyMessage} onCompressAndRetry={handleCompressAndRetryUpload} onCancelUpload={handleCancelUpload} />
                        </div>
                      ))}
                    </div>
                  )}

                  {album.length === 3 && (
                    <div className="grid grid-cols-2 gap-1 rounded-xl overflow-hidden bg-black/20">
                      <div className={`col-span-2 relative aspect-[2/1] overflow-hidden group/cell ${isLight ? 'bg-slate-200/60' : 'bg-zinc-900/60'}`}>
                        <ChatPhoto
                          src={album[0]._previewUrl || chatMediaSource(album[0])}
                          message={album[0]}
                          alt="Photo 1"
                          variant="album"
                          isUser={isUser}
                          isLight={isLight}
                          hideReloadOverlay={Boolean(album[0]._uploading || album[0]._uploadFailed || album[0]._failed)}
                          loading="lazy"
                          decoding="async"
                          onClick={() => {
                            if (album[0]._uploading || album[0]._uploadFailed || album[0]._failed || (typeof album[0].id === 'number' && album[0].id < 0)) return
                            openLightbox(chatMediaSource(album[0]), albumImages, 0)
                          }}
                          className={`w-full h-full object-cover transition-transform duration-200 ${
                            album[0]._uploading ? 'filter brightness-75' : 'cursor-pointer hover:scale-[1.03]'
                          }`}
                        />
                        <CellUploadOverlay pm={album[0]} compact onRetryAnyMessage={handleRetryAnyMessage} onCompressAndRetry={handleCompressAndRetryUpload} onCancelUpload={handleCancelUpload} />
                      </div>
                      {album.slice(1, 3).map((pm, idx) => {
                        const pIdx = idx + 1
                        return (
                          <div key={pm.id} className={`col-span-1 relative aspect-square overflow-hidden group/cell ${isLight ? 'bg-slate-200/60' : 'bg-zinc-900/60'}`}>
                            <ChatPhoto
                              src={pm._previewUrl || chatMediaSource(pm)}
                              message={pm}
                              alt={`Photo ${pIdx + 1}`}
                              variant="album"
                              isUser={isUser}
                              isLight={isLight}
                              hideReloadOverlay={Boolean(pm._uploading || pm._uploadFailed || pm._failed)}
                              loading="lazy"
                              decoding="async"
                              onClick={() => {
                                if (pm._uploading || pm._uploadFailed || pm._failed || (typeof pm.id === 'number' && pm.id < 0)) return
                                openLightbox(chatMediaSource(pm), albumImages, pIdx)
                              }}
                              className={`w-full h-full object-cover transition-transform duration-200 ${
                                pm._uploading ? 'filter brightness-75' : 'cursor-pointer hover:scale-[1.03]'
                              }`}
                            />
                            <CellUploadOverlay pm={pm} compact reserveTimestampSpace={pIdx === 2} onRetryAnyMessage={handleRetryAnyMessage} onCompressAndRetry={handleCompressAndRetryUpload} onCancelUpload={handleCancelUpload} />
                          </div>
                        )
                      })}
                    </div>
                  )}

                  {album.length === 4 && (
                    <div className="grid grid-cols-2 gap-1 rounded-xl overflow-hidden bg-black/20">
                      {album.slice(0, 4).map((pm, pIdx) => (
                        <div key={pm.id} className={`col-span-1 relative aspect-square overflow-hidden group/cell ${isLight ? 'bg-slate-200/60' : 'bg-zinc-900/60'}`}>
                          <ChatPhoto
                            src={pm._previewUrl || chatMediaSource(pm)}
                            message={pm}
                            alt={`Photo ${pIdx + 1}`}
                            variant="album"
                            isUser={isUser}
                            isLight={isLight}
                            hideReloadOverlay={Boolean(pm._uploading || pm._uploadFailed || pm._failed)}
                            loading="lazy"
                            decoding="async"
                            onClick={() => {
                              if (pm._uploading || pm._uploadFailed || pm._failed || (typeof pm.id === 'number' && pm.id < 0)) return
                              openLightbox(chatMediaSource(pm), albumImages, pIdx)
                            }}
                            className={`w-full h-full object-cover transition-transform duration-200 ${
                              pm._uploading ? 'filter brightness-75' : 'cursor-pointer hover:scale-[1.03]'
                            }`}
                          />
                          <CellUploadOverlay pm={pm} compact reserveTimestampSpace={pIdx === 3} onRetryAnyMessage={handleRetryAnyMessage} onCompressAndRetry={handleCompressAndRetryUpload} onCancelUpload={handleCancelUpload} />
                        </div>
                      ))}
                    </div>
                  )}

                  {album.length >= 5 && (
                    <div className="grid grid-cols-2 gap-1 rounded-xl overflow-hidden bg-black/20">
                      {album.slice(0, 3).map((pm, pIdx) => (
                        <div key={pm.id} className={`col-span-1 relative aspect-square overflow-hidden group/cell ${isLight ? 'bg-slate-200/60' : 'bg-zinc-900/60'}`}>
                          <ChatPhoto
                            src={pm._previewUrl || chatMediaSource(pm)}
                            message={pm}
                            alt={`Photo ${pIdx + 1}`}
                            variant="album"
                            isUser={isUser}
                            isLight={isLight}
                            hideReloadOverlay={Boolean(pm._uploading || pm._uploadFailed || pm._failed)}
                            loading="lazy"
                            decoding="async"
                            onClick={() => {
                              if (pm._uploading || pm._uploadFailed || pm._failed || (typeof pm.id === 'number' && pm.id < 0)) return
                              openLightbox(chatMediaSource(pm), albumImages, pIdx)
                            }}
                            className={`w-full h-full object-cover transition-transform duration-200 ${
                              pm._uploading ? 'filter brightness-75' : 'cursor-pointer hover:scale-[1.03]'
                            }`}
                          />
                          <CellUploadOverlay pm={pm} compact onRetryAnyMessage={handleRetryAnyMessage} onCompressAndRetry={handleCompressAndRetryUpload} onCancelUpload={handleCancelUpload} />
                        </div>
                      ))}
                      <div
                        className="col-span-1 relative aspect-square overflow-hidden group/cell bg-zinc-900/60 cursor-pointer"
                        onClick={() => {
                          const pm = album[3]
                          if (pm._uploading || pm._uploadFailed || pm._failed || (typeof pm.id === 'number' && pm.id < 0)) return
                          openLightbox(chatMediaSource(pm), albumImages, 3)
                        }}
                      >
                        <ChatPhoto
                          src={album[3]._previewUrl || chatMediaSource(album[3])}
                          message={album[3]}
                          alt="Photo 4"
                          variant="album"
                          isUser={isUser}
                          isLight={isLight}
                          hideReloadOverlay={Boolean(album[3]._uploading || album[3]._uploadFailed || album[3]._failed)}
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
                        <CellUploadOverlay pm={album[3]} compact reserveTimestampSpace onRetryAnyMessage={handleRetryAnyMessage} onCompressAndRetry={handleCompressAndRetryUpload} onCancelUpload={handleCancelUpload} />
                      </div>
                    </div>
                  )}

                  {!hasAlbumCaptions && (
                    <div className={`absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-md text-white text-[10px] flex items-center gap-1 shadow-md z-10 select-none ${
                      album.some((pm) => pm._failed || pm._uploadFailed) ? 'pointer-events-auto' : 'pointer-events-none'
                    }`}>
                      <span className="tracking-tight">{formatMessageTime(lastMsg.created_at)}</span>
                      {hasStarredInAlbum && (
                        <span title="Starred message" className="inline-flex items-center text-amber-400 fill-amber-400">
                          <Star className="w-2.5 h-2.5 fill-current" />
                        </span>
                      )}
                      {isUser && renderMessageStatusTicks(lastMsg, {
                        isFloatingDark: true,
                        isAlbum: true,
                        albumMessages: album,
                        onRetry: () => handleRetryAlbum(album),
                      })}
                    </div>
                  )}
                </div>

                {hasAlbumCaptions && (
                  <div className="px-2 pt-2 pb-0.5 space-y-1">
                    {albumCaptions.map((cap, cIdx) => (
                      <p key={cIdx} className="text-[13px] sm:text-[14px] leading-relaxed select-none md:select-text break-words">
                        <CollapsibleMessageText
                          text={typeof cap === 'string' ? cap : String(cap || '')}
                          expanded={expandedMessageIds.has(`cap-${m.id}-${cIdx}`)}
                          onToggle={() => onToggleMessageExpanded(`cap-${m.id}-${cIdx}`)}
                          buttonClassName={isUser ? 'text-[#171204]/70 hover:text-[#171204]' : isLight ? 'text-amber-700 hover:text-amber-800' : 'text-amber-400 hover:text-amber-300'}
                        >
                          {renderHighlightedMessageText(
                            cap,
                            activeSearchQuery,
                            isCurrentSearchMatch,
                            {
                              roomId: activeRoomId,
                              senderId: !isUser ? (m.user_id || otherUserId || null) : null,
                              senderName: !isUser ? (isGroupRoom ? (m.sender_name || contactDisplayName) : contactDisplayName) : '',
                            }
                          )}
                        </CollapsibleMessageText>
                      </p>
                    ))}
                  </div>
                )}

                {albumReactions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 px-1.5 pt-1.5 pb-0.5 w-full">
                    {albumReactions.map((r) => (
                      <button
                        key={r.emoji}
                        type="button"
                        aria-pressed={Boolean(r.mine)}
                        aria-label={`${r.mine ? 'Remove' : 'Add'} ${r.emoji} reaction`}
                        onClick={(event) => {
                          animateReactionTap(event.currentTarget)
                          toggleReaction(r.targetId || m.id, r.emoji)
                        }}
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
                      onRetry: () => handleRetryAlbum(album),
                    })}
                  </div>
                )}
              </div>
            ) : (
              <>
                {!isViewOnce && m.media_url && getChatAttachmentKind(m) === 'audio' && (
                  <VoiceNotePlayer
                    audioUrl={m._previewUrl || chatMediaSource(m)}
                    isUser={isUser}
                    isLight={isLight}
                    seedId={m.id}
                  />
                )}

                {!isViewOnce && m.media_url && getChatAttachmentKind(m) === 'video' && (
                  <EncryptedChatVideo
                    message={m}
                    fallbackSrc={m._previewUrl || chatMediaSource(m)}
                    isUser={isUser}
                    isLight={isLight}
                    className="max-w-full h-auto max-h-60 rounded-xl mb-1.5"
                  />
                )}

                {!isViewOnce && m.media_url && getChatAttachmentKind(m) === 'document' && (() => {
                  const isUnsentMedia = Boolean(m._uploading || m._uploadFailed || m._failed || (typeof m.id === 'number' && m.id < 0))
                  const docUrl = isUnsentMedia ? '#' : sanitizeSafeUrl(chatMediaSource(m))
                  const docPath = String(m.media_url).split('#')[0].split('?')[0]
                  const rawFileName = docPath.slice(docPath.lastIndexOf('/') + 1) || 'Document'
                  const docName = m._rawFile?.name || rawFileName.replace(/^chat_[a-f0-9]+_/i, '')
                  const isZipDoc = /\.zip$/i.test(docName) || /\.zip$/i.test(docPath)
                  const isPdfDoc = /\.pdf$/i.test(docName) || /\.pdf$/i.test(docPath)
                  const docTypeLabel = isZipDoc ? 'ZIP' : isPdfDoc ? 'PDF' : 'Document'
                  const docSubtitle = m._uploading
                    ? `Uploading ${docTypeLabel}… ${m._uploadProgress || 0}%`
                    : (m._uploadFailed || m._failed)
                      ? `${docTypeLabel} send failed`
                      : isZipDoc
                        ? 'ZIP Archive • Tap to download'
                        : isPdfDoc
                          ? 'PDF Document • Tap to download'
                          : 'Document • Tap to download'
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
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-xs ${
                        isZipDoc
                          ? isUser
                            ? 'bg-black/15 text-[#09090b]'
                            : 'bg-amber-500/20 text-amber-500'
                          : 'bg-blue-500/20 text-blue-500'
                      }`}>
                        {isZipDoc ? <FileArchive className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold truncate">{docName}</p>
                        <span className="text-[10px] opacity-75 font-semibold">
                          {docSubtitle}
                        </span>
                      </div>
                      <Download className="w-4 h-4 shrink-0 opacity-70" />
                    </a>
                  )
                })()}

                {!isImage && !isViewOnce && m.media_url && (m._uploading || m._uploadFailed || m._failed) && (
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
                        <span className={`${isUser ? 'text-rose-950' : 'text-rose-700 dark:text-rose-300'} min-w-0 truncate`}>
                          {m._uploadFailed ? 'Upload failed' : 'Send failed'}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <MessageRetryButton onRetry={() => handleRetryAnyMessage(m)} label="Retry attachment" />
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

                {isImage && !isViewOnce && (
                  <div className={`relative w-full aspect-[5/4] overflow-hidden rounded-xl cursor-pointer group/single select-none ${isLight ? 'bg-slate-200/70' : 'bg-black/30'} ${hasText ? 'mb-2' : ''}`}>
                    <ChatPhoto
                      src={m._previewUrl || chatMediaSource(m)}
                      message={m}
                      alt="Attachment"
                      variant="single"
                      isUser={isUser}
                      isLight={isLight}
                      hideReloadOverlay={Boolean(m._uploading || m._uploadFailed || m._failed)}
                      loading="lazy"
                      decoding="async"
                      onClick={() => {
                        if (m._uploading || m._uploadFailed || m._failed || (typeof m.id === 'number' && m.id < 0)) return
                        openLightbox(chatMediaSource(m), allChatImages, singleImageIdx >= 0 ? singleImageIdx : 0)
                      }}
                      className={`block w-full h-full rounded-xl object-cover object-center transition-[filter] duration-200 ${
                        m._uploading ? 'filter brightness-75' : ''
                      }`}
                    />
                    <CellUploadOverlay pm={m} reserveTimestampSpace={!hasText} onRetryAnyMessage={handleRetryAnyMessage} onCompressAndRetry={handleCompressAndRetryUpload} onCancelUpload={handleCancelUpload} />

                    {!hasText && (
                      <div className={`absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-md text-white text-[10px] flex items-center gap-1 shadow-md z-10 select-none ${
                        (m._failed || m._uploadFailed) ? 'pointer-events-auto' : 'pointer-events-none'
                      }`}>
                        <span className="tracking-tight">{formatMessageTime(m.created_at)}</span>
                        {isMessageStarredFlag && (
                          <span title="Starred message" className="inline-flex items-center text-amber-400 fill-amber-400">
                            <Star className="w-2.5 h-2.5 fill-current" />
                          </span>
                        )}
                        {isUser && renderMessageStatusTicks(m, { isFloatingDark: true })}
                      </div>
                    )}
                  </div>
                )}

                {isViewOnceUnopened && (
                  <ViewOnceBubble
                    message={m}
                    kind={viewOnceKind}
                    isUser={isUser}
                    isLight={isLight}
                    hasText={hasText}
                    isMessageStarredFlag={isMessageStarredFlag}
                    renderMessageStatusTicks={renderMessageStatusTicks}
                    onOpen={onOpenViewOnce}
                    onCancelUpload={handleCancelUpload}
                    onRetryAnyMessage={handleRetryAnyMessage}
                    formatMessageTime={formatMessageTime}
                  />
                )}

                {isViewOnceConsumed && (
                  <ViewOnceOpenedBubble
                    message={m}
                    kind={viewOnceKind}
                    isUser={isUser}
                    isLight={isLight}
                    hasText={hasText}
                    renderMessageStatusTicks={renderMessageStatusTicks}
                    formatMessageTime={formatMessageTime}
                  />
                )}

                {locationPayload && (
                  <LocationMessageCard
                    message={m}
                    payload={locationPayload}
                    isUser={isUser}
                    isLight={isLight}
                  />
                )}

                {((!isImage && !(isViewOnce && !m._failReason)) || hasText) && (() => {
                  const hasFailReason = Boolean(isUser && m._failed && m._failReason)
                  return (
                  <div className={`${
                    hasFailReason
                      ? 'flex flex-col items-stretch gap-1'
                      : 'flex flex-wrap items-end justify-between gap-x-2.5 gap-y-0.5'
                  } min-w-[min(80px,100%)] max-w-full ${isImage ? 'px-1.5 pt-1 pb-0.5' : ''}`}>
                    {m.message_type === 'capsule' && !m.deleted && m.message_type !== 'deleted' && (
                      <div className="w-full mb-1">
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
                    ) : m._archiveUnavailable ? (
                      <p className="italic text-[13.5px] opacity-75">History unavailable on this device</p>
                    ) : m._downgraded ? (
                      <div className={`text-[13px] leading-relaxed break-words flex flex-wrap items-center gap-1.5 py-0.5 ${
                        isUser ? 'text-rose-900 font-semibold' : 'text-rose-500 font-semibold'
                      }`}>
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                        <span className="select-none md:select-text">Downgraded (v1) message blocked</span>
                      </div>
                    ) : (m._locked || m.message === '🔒 [Encrypted Message]') ? (
                      <div className="text-[14px] leading-relaxed break-words flex flex-wrap items-center gap-1.5 py-0.5">
                        {m._e2eeTampered ? (
                          <ShieldAlert className={`w-3.5 h-3.5 shrink-0 ${isUser ? 'text-rose-900' : 'text-rose-500'}`} />
                        ) : (
                          <Lock className={`w-3.5 h-3.5 shrink-0 ${isUser ? 'text-[#09090b]/80' : 'text-amber-500'}`} />
                        )}
                        <span className="opacity-85 select-none md:select-text">
                          {m._e2eeTampered ? 'Unverified encrypted message' : 'Encrypted message'}
                        </span>
                        {keysSyncing && !m._e2eeTampered ? (
                          <span className={`text-[11px] font-bold px-1 py-0.5 animate-pulse ${
                            isUser ? 'text-[#09090b]/70' : 'text-amber-500/80'
                          }`}>
                            Decrypting…
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              onRetryDecryptRoom?.()
                            }}
                            className={`text-[11px] font-bold underline cursor-pointer px-1 py-0.5 ${
                              isUser ? 'text-[#09090b] hover:opacity-80' : 'text-amber-500 hover:text-amber-400'
                            }`}
                            title="Click to retry decrypting message"
                          >
                            Tap to decrypt
                          </button>
                        )}
                      </div>
                    ) : music ? (
                      <MusicMessage reference={music} light={isLight} roomId={activeRoomId} />
                    ) : hasText ? (
                      <div className="text-[15px] leading-[1.5] min-w-0 max-w-full break-words [overflow-wrap:anywhere] select-none md:select-text">
                        <CollapsibleMessageText
                          text={m.message}
                          expanded={expandedMessageIds.has(String(m.id))}
                          onToggle={() => onToggleMessageExpanded(m.id)}
                          buttonClassName={isUser ? 'text-[#171204]/70 hover:text-[#171204]' : isLight ? 'text-amber-700 hover:text-amber-800' : 'text-amber-400 hover:text-amber-300'}
                        >
                          {renderHighlightedMessageText(
                            m.message,
                            activeSearchQuery,
                            isCurrentSearchMatch,
                            {
                              roomId: activeRoomId,
                              senderId: !isUser ? (m.user_id || otherUserId || null) : null,
                              senderName: !isUser ? (isGroupRoom ? (m.sender_name || contactDisplayName) : contactDisplayName) : '',
                            }
                          )}
                        </CollapsibleMessageText>
                      </div>
                    ) : null}

                    {Array.isArray(m.reactions) && m.reactions.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-1 mb-0.5 w-full">
                        {m.reactions.map((r) => (
                          <button
                            key={r.emoji}
                            type="button"
                            aria-pressed={Boolean(r.mine)}
                            aria-label={`${r.mine ? 'Remove' : 'Add'} ${r.emoji} reaction`}
                            onClick={(event) => {
                              animateReactionTap(event.currentTarget)
                              toggleReaction(m.id, r.emoji)
                            }}
                            className={`animate-reaction-pop min-h-[26px] px-2 py-0.5 rounded-full text-[11.5px] inline-flex items-center gap-1 border active:scale-95 transition ${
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

                    {hasFailReason && (
                      <div
                        data-testid="failed-message-reason"
                        className="w-full min-w-0 mt-0.5 rounded-lg bg-rose-950/10 border border-rose-900/15 px-2 py-1 text-[10px] leading-snug font-semibold text-rose-950 flex items-start gap-1.5 break-words [overflow-wrap:anywhere]"
                        title={m._failReason}
                      >
                        <AlertCircle className="w-3 h-3 text-rose-700 shrink-0 mt-[1px]" />
                        <span className="min-w-0 flex-1">{m._failReason}</span>
                      </div>
                    )}

                    <div
                      className={`flex flex-wrap items-center justify-end gap-1 text-[10px] select-none ml-auto max-w-full min-w-0 self-end pb-0.5 ${
                        isUser
                          ? 'text-[#09090b]/80 font-semibold'
                          : isLight
                            ? 'text-slate-500 font-medium'
                            : 'text-zinc-400 font-medium'
                      }`}
                    >
                      {m._downgraded || m._e2eeTampered ? (
                        <span title="Could not verify message authenticity" className="inline-flex items-center text-rose-500">
                          <ShieldAlert className="w-2.5 h-2.5" />
                        </span>
                      ) : m._unencryptedWarning ? (
                        <span title="Warning: This message was not end-to-end encrypted" className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400 font-bold">
                          <AlertTriangle className="w-2.5 h-2.5" />
                          <span>Not E2EE</span>
                        </span>
                      ) : (
                        <span
                          title={m._e2eeVersion === 'v1' ? 'Room-secret encrypted (legacy/group)' : 'End-to-end encrypted (ECDH v2)'}
                          className="inline-flex items-center opacity-60"
                        >
                          <Lock className="w-2.5 h-2.5" />
                        </span>
                      )}
                      <span className="tracking-tight shrink-0 whitespace-nowrap">{formatMessageTime(m.created_at)}</span>
                      {isMessageStarredFlag && (
                        <span title="Starred message" className="inline-flex items-center text-amber-500 fill-amber-500">
                          <Star className="w-2.5 h-2.5 fill-current" />
                        </span>
                      )}
                      {disappearingMode !== 'off' && (
                        <span title={disappearingMode === 'instant' ? 'Instant auto-delete after viewing' : `Expires in ${disappearingMode}`} className="inline-flex items-center ml-0.5">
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
                      {isUser && renderMessageStatusTicks(m, { isFloatingDark: false, onRetry: m.media_url ? null : handleRetryAnyMessage })}
                    </div>
                  </div>
                  )
                })()}
              </>
            )}
          </div>
        </SwipeableMessageBubble>
      </div>
    </div>
  )
})

/**
 * Smart long-text handling for message bubbles: very long texts render
 * collapsed to ~10 lines with a Read more toggle instead of forcing the
 * reader to scroll through the whole chat for one message. Display-only —
 * the full text remains in the message data (copy/reply/forward/search are
 * unaffected). The toggle stops propagation so bubble tap/long-press/swipe
 * handlers are never triggered by expanding.
 */
const LONG_TEXT_CHAR_THRESHOLD = 700
const LONG_TEXT_LINE_THRESHOLD = 12

function CollapsibleMessageText({ text, expanded, onToggle, buttonClassName = '', children }) {
  const value = typeof text === 'string' ? text : ''
  const lineCount = value ? value.split('\n').length : 0
  const isLong = value.length > LONG_TEXT_CHAR_THRESHOLD || lineCount > LONG_TEXT_LINE_THRESHOLD
  if (!isLong) return children
  // Collapsed span must not also carry `block`: Tailwind emits `.block` after
  // `.line-clamp-[10]`, so display:block would win and silently disable the
  // clamp (Read more/Show less would only flip the label, not the height).
  return (
    <span className="block">
      <span className={expanded ? 'block' : 'line-clamp-[10]'}>{children}</span>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={(e) => {
          e.stopPropagation()
          onToggle()
        }}
        className={`mt-1.5 inline-flex items-center gap-1 text-[12px] font-bold cursor-pointer transition-colors active:scale-95 ${buttonClassName}`}
      >
        {expanded ? (
          <>
            Show less <ChevronUp className="h-3.5 w-3.5" />
          </>
        ) : (
          <>
            Read more <ChevronDown className="h-3.5 w-3.5" />
          </>
        )}
      </button>
    </span>
  )
}

const ChatMessageList = memo(function ChatMessageList({
  groupedMessages,
  windowRange,
  onExpandWindowUp,
  onExpandWindowDown,
  messages,
  allChatImages,
  chatUserId,
  chatUserUsername,
  activeRoomId,
  isGroupRoom,
  groupTags,
  contactDisplayName,
  otherUserId,
  isLight,
  bubbleAnimById,
  isSearchingChat,
  chatSearchQuery,
  chatSearchMatches,
  chatSearchMatchIndex,
  floatingHeartId,
  starredMessageIds,
  disappearingMode,
  renderMessageStatusTicks,
  renderHighlightedMessageText,
  openLightbox,
  onOpenViewOnce,
  handleDownloadMedia,
  handleOpenActionMenu,
  handleCancelUpload,
  handleRetryAnyMessage,
  handleCompressAndRetryUpload,
  handleRetryAlbum,
  handleSwipeReply,
  handleDoubleTapReaction,
  handleLongPressMessage,
  toggleReaction,
  onJumpToQuote,
  onRetryDecryptRoom,
  onCallBack,
  keysSyncing = false,
}) {
  const totalGroups = groupedMessages?.length || 0
  const start = Math.max(0, Math.min(windowRange?.start ?? 0, totalGroups))
  const end = Math.max(start, Math.min(windowRange?.end ?? totalGroups, totalGroups))
  const visibleItems = useMemo(
    () => (groupedMessages || []).slice(start, end),
    [groupedMessages, start, end]
  )

  // Long-message expansion state — reset per room so a message expanded in
  // one conversation never leaks expansion into another.
  const [expandedMessageIds, setExpandedMessageIds] = useState(() => new Set())
  useEffect(() => {
    setExpandedMessageIds(new Set())
  }, [activeRoomId])
  const toggleMessageExpanded = useCallback((id) => {
    setExpandedMessageIds((prev) => {
      const next = new Set(prev)
      const key = String(id)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const messagesByIdMap = useMemo(() => {
    const map = new Map()
    for (const x of messages || []) {
      if (x && x.id != null) map.set(String(x.id), x)
    }
    return map
  }, [messages])

  const imageIndexByIdMap = useMemo(() => {
    const map = new Map()
    ;(allChatImages || []).forEach((img, idx) => {
      if (img && img.id != null) map.set(String(img.id), idx)
    })
    return map
  }, [allChatImages])

  const searchMatchSet = useMemo(
    () => new Set((chatSearchMatches || []).map((id) => String(id))),
    [chatSearchMatches]
  )
  const starredSet = useMemo(
    () => new Set((starredMessageIds || []).map((id) => String(id))),
    [starredMessageIds]
  )

  const activeMatchId = isSearchingChat && chatSearchQuery?.trim()
    ? chatSearchMatches?.[chatSearchMatchIndex]
    : null
  const normalizedQuery = isSearchingChat && chatSearchQuery?.trim() ? chatSearchQuery : ''

  // Stable helper so date parsing is not duplicated across sibling checks
  const parseDateStr = useCallback((isoString) => {
    if (!isoString) return ''
    let str = String(isoString).trim()
    if (!str) return ''
    if (!str.endsWith('Z') && !str.includes('+') && !str.includes('-', 10)) {
      if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(str)) {
        str = str.replace(' ', 'T') + 'Z'
      }
    }
    const d = new Date(str)
    return isNaN(d.getTime()) ? '' : d.toDateString()
  }, [])

  return (
    <>
      {start > 0 && (
        <div className="text-center py-1.5">
          <button
            type="button"
            onClick={onExpandWindowUp}
            className={`px-3 py-1 rounded-xl border text-[11px] font-bold transition-all active:scale-95 cursor-pointer inline-flex items-center gap-1.5 ${
              isLight
                ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 shadow-xs'
                : 'bg-[#18181b] border-white/[0.07] text-zinc-300 hover:bg-[#202026]'
            }`}
          >
            <ChevronUp className="w-3.5 h-3.5 opacity-70" />
            <span>Show earlier rendered messages ({start} above)</span>
          </button>
        </div>
      )}

      {visibleItems.map((item, localIdx) => {
        const idx = start + localIdx
        const m = item.message
        const album = item.messages || [m]
        const isUser = isOwnChatMessage(m, chatUserId, chatUserUsername)
        const curDateStr = parseDateStr(m.created_at)

        const prevItem = idx > 0 ? groupedMessages[idx - 1] : null
        const prevMsg = prevItem ? prevItem.message : null
        const prevDateStr = prevMsg ? parseDateStr(prevMsg.created_at) : ''
        const showDateDivider = idx === 0 || (Boolean(curDateStr) && curDateStr !== prevDateStr)
        const nextItem = idx < totalGroups - 1 ? groupedMessages[idx + 1] : null
        const nextMsg = nextItem ? nextItem.message : null
        const nextDateStr = nextMsg ? parseDateStr(nextMsg.created_at) : ''

        const isCurrentCall = Boolean(m && (m._isCallEvent || m.message_type === 'call'))
        const isPrevCall = Boolean(prevMsg && (prevMsg._isCallEvent || prevMsg.message_type === 'call'))
        const isNextCall = Boolean(nextMsg && (nextMsg._isCallEvent || nextMsg.message_type === 'call'))

        const isFirstInGroup = isCurrentCall || isPrevCall || prevMsg?._isNotice || !(
          sameChatSender(prevMsg, m) &&
          curDateStr === prevDateStr
        )

        const isLastInGroup = isCurrentCall || isNextCall || nextMsg?._isNotice || !(
          sameChatSender(nextMsg, m) &&
          curDateStr === nextDateStr
        )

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

        const quotedMessage = m.reply_to_id ? (messagesByIdMap.get(String(m.reply_to_id)) || null) : null
        const singleImageIdx = m.id != null ? (imageIndexByIdMap.get(String(m.id)) ?? -1) : -1
        const isCurrentSearchMatch = activeMatchId != null && album.some((pm) => sameId(pm.id, activeMatchId))
        const isAnySearchMatch = Boolean(normalizedQuery && album.some((pm) => searchMatchSet.has(String(pm.id))))
        const activeSearchQuery = (isCurrentSearchMatch || isAnySearchMatch) ? normalizedQuery : ''
        const hasFloatingHeart = Boolean(
          floatingHeartId != null && album.some((x) => sameId(floatingHeartId, x.id))
        )
        const isMessageStarredFlag = m.id != null ? starredSet.has(String(m.id)) : false
        const hasStarredInAlbum = item.type === 'album' && album.some((pm) => pm.id != null && starredSet.has(String(pm.id)))

        return (
          <ChatMessageRow
            key={item.id}
            item={item}
            showDateDivider={showDateDivider}
            isFirstInGroup={isFirstInGroup}
            isLastInGroup={isLastInGroup}
            isUser={isUser}
            bubbleCorners={bubbleCorners}
            bubbleAnim={bubbleAnimById.get(item.id)}
            quotedMessage={quotedMessage}
            singleImageIdx={singleImageIdx}
            allChatImages={allChatImages}
            isCurrentSearchMatch={isCurrentSearchMatch}
            isAnySearchMatch={isAnySearchMatch}
            activeSearchQuery={activeSearchQuery}
            hasFloatingHeart={hasFloatingHeart}
            isMessageStarredFlag={isMessageStarredFlag}
            hasStarredInAlbum={hasStarredInAlbum}
            disappearingMode={disappearingMode}
            activeRoomId={activeRoomId}
            isGroupRoom={isGroupRoom}
            memberTag={groupTags?.get(String(m.user_id))}
            contactDisplayName={contactDisplayName}
            otherUserId={otherUserId}
            isLight={isLight}
            renderMessageStatusTicks={renderMessageStatusTicks}
            renderHighlightedMessageText={renderHighlightedMessageText}
            openLightbox={openLightbox}
            onOpenViewOnce={onOpenViewOnce}
            handleDownloadMedia={handleDownloadMedia}
            handleOpenActionMenu={handleOpenActionMenu}
            handleCancelUpload={handleCancelUpload}
            handleRetryAnyMessage={handleRetryAnyMessage}
            handleCompressAndRetryUpload={handleCompressAndRetryUpload}
            handleRetryAlbum={handleRetryAlbum}
            handleSwipeReply={handleSwipeReply}
            handleDoubleTapReaction={handleDoubleTapReaction}
            handleLongPressMessage={handleLongPressMessage}
            toggleReaction={toggleReaction}
            onJumpToQuote={onJumpToQuote}
            onRetryDecryptRoom={onRetryDecryptRoom}
            onCallBack={onCallBack}
            keysSyncing={keysSyncing}
            expandedMessageIds={expandedMessageIds}
            onToggleMessageExpanded={toggleMessageExpanded}
          />
        )
      })}

      {end < totalGroups && (
        <div className="text-center py-2">
          <button
            type="button"
            onClick={onExpandWindowDown}
            className="px-3.5 py-1.5 rounded-full bg-amber-400 text-[#171204] text-[11px] font-bold shadow-xs hover:bg-amber-300 active:scale-95 transition cursor-pointer"
          >
            Jump / load {totalGroups - end} newer messages below
          </button>
        </div>
      )}
    </>
  )
})

export default ChatMessageList
