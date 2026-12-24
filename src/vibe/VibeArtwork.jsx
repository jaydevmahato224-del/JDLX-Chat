import { memo, useState } from 'react'
import { Music2 } from 'lucide-react'
import { sleeveIndex } from './catalogue'

/**
 * Reuse the same artwork when a cover is missing or cannot be loaded.
 */
function VibeArtwork({ src, title = '', size = 'card', active = false }) {
  const [failedSrc, setFailedSrc] = useState(null)
  const showImage = Boolean(src && failedSrc !== src)

  return (
    <span
      className={`jdlx-vibe-art jdlx-vibe-art--${size}`}
      data-active={active ? 'true' : 'false'}
      aria-hidden="true"
    >
      {showImage ? (
        <img
          src={src}
          alt=""
          loading={size === 'spot' || size === 'hero' ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          className="jdlx-vibe-art-img"
          onError={() => setFailedSrc(src)}
        />
      ) : (
        <span className="jdlx-vibe-art-fallback" data-sleeve={sleeveIndex(title)} title={title}>
          <Music2 size={size === 'hero' ? 40 : size === 'mini' ? 18 : 22} strokeWidth={2} />
        </span>
      )}
    </span>
  )
}

export default memo(VibeArtwork)
