import { memo } from 'react'
import { Loader2, Lock, RotateCcw, VideoOff } from 'lucide-react'
import { useDecryptedMediaUrl } from '../hooks/useDecryptedMediaUrl'
import RetryableChatImage from './RetryableChatImage'

/**
 * Renders an inline encrypted-or-plaintext chat photo via a render function or
 * RetryableChatImage, keeping zero overhead for legacy plaintext photos while
 * preventing raw `.enc` ciphertext from ever being passed to `<img>`.
 */
export const EncryptedMediaImage = memo(function EncryptedMediaImage({
  message,
  fallbackSrc = '',
  alt = '',
  className = '',
  onFailed,
  loading = 'lazy',
  decoding = 'async',
  externalRetryTick = 0,
  ...rest
}) {
  const media = useDecryptedMediaUrl(message, fallbackSrc, { externalRetryTick })

  if (media.encrypted && media.status === 'loading') {
    return (
      <div className="w-full h-full flex items-center justify-center bg-black/20">
        <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
      </div>
    )
  }

  if (media.encrypted && media.status === 'locked') {
    return (
      <div className="w-full h-full flex items-center justify-center bg-black/25 text-zinc-300" title="Encryption key required">
        <Lock className="w-4 h-4 opacity-80" />
      </div>
    )
  }

  if (media.encrypted && media.status === 'error') {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          media.retry()
        }}
        className="w-full h-full flex flex-col items-center justify-center gap-1 bg-black/25 text-zinc-200 cursor-pointer"
        title="Tap to retry decrypting"
      >
        <RotateCcw className="w-4 h-4 opacity-80" />
      </button>
    )
  }

  if (!media.url) return null

  return (
    <RetryableChatImage
      src={media.url}
      alt={alt}
      className={className}
      loading={loading}
      decoding={decoding}
      onFailed={onFailed}
      {...rest}
    />
  )
})

/**
 * Inline video bubble wrapper that decrypts E2EE `.enc` videos before feeding
 * a `blob:` URL into `<video>`. Plaintext videos render directly with zero overhead.
 */
export const EncryptedChatVideo = memo(function EncryptedChatVideo({
  message,
  fallbackSrc = '',
  className = 'max-w-full h-auto max-h-60 rounded-xl mb-1.5',
  isUser = false,
  isLight = false,
}) {
  const media = useDecryptedMediaUrl(message, fallbackSrc)

  const surfaceClass = isUser
    ? 'bg-black/[0.08] border-black/15 text-[#09090b]'
    : isLight
      ? 'bg-slate-100 border-slate-200 text-slate-700'
      : 'bg-white/[0.07] border-white/10 text-zinc-200'

  if (!media.encrypted) {
    return (
      <video
        controls
        playsInline
        src={media.url || fallbackSrc}
        className={className}
      />
    )
  }

  if (media.status === 'loading') {
    return (
      <div className={`aspect-video w-[min(240px,70vw)] rounded-xl border mb-1.5 flex flex-col items-center justify-center gap-2 ${surfaceClass}`}>
        <Loader2 className="w-5 h-5 animate-spin opacity-80" />
        <span className="text-[11px] font-semibold opacity-80">Decrypting video…</span>
      </div>
    )
  }

  if (media.status === 'locked') {
    return (
      <div className={`aspect-video w-[min(240px,70vw)] rounded-xl border mb-1.5 flex flex-col items-center justify-center gap-1.5 px-3 text-center ${surfaceClass}`}>
        <Lock className="w-5 h-5 opacity-80" />
        <span className="text-[11px] font-semibold">Encrypted video</span>
        <span className="text-[10px] opacity-75">Unlock your encryption key to view</span>
      </div>
    )
  }

  if (media.status === 'error' || !media.url) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          media.retry()
        }}
        className={`aspect-video w-[min(240px,70vw)] rounded-xl border mb-1.5 flex flex-col items-center justify-center gap-1.5 px-3 text-center cursor-pointer transition-[transform,opacity] duration-150 active:scale-[0.98] ${surfaceClass}`}
      >
        <VideoOff className="w-5 h-5 opacity-80" />
        <span className="text-[11px] font-semibold">Video couldn&apos;t load</span>
        <span className="text-[10px] opacity-75 flex items-center gap-1">
          <RotateCcw className="w-3 h-3" /> Tap to retry
        </span>
      </button>
    )
  }

  return (
    <video
      controls
      playsInline
      src={media.url}
      className={className}
    />
  )
})
