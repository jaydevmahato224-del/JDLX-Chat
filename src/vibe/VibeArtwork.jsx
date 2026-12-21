import { memo, useState } from 'react'
import { Music2 } from 'lucide-react'

/**
 * Lightweight lazy artwork thumbnail with crisp Yellow/Black fallback monogram.
 */
function VibeArtwork({ src, title = '', size = 'card', active = false }) {
  const [failedSrc, setFailedSrc] = useState(null)
  const showImage = Boolean(src && failedSrc !== src)

  return (
    <div
      className={`jdlx-vibe-art jdlx-vibe-art--${size}`}
      data-active={active ? 'true' : 'false'}
      aria-hidden="true"
    >
      {showImage ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="jdlx-vibe-art-img"
          onError={() => setFailedSrc(src)}
        />
      ) : (
        <span className="jdlx-vibe-art-fallback" title={title}>
          <Music2 size={size === 'hero' ? 40 : size === 'mini' ? 18 : 22} strokeWidth={2} />
        </span>
      )}
    </div>
  )
}

export default memo(VibeArtwork)
