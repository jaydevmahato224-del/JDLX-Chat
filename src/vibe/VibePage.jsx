import { memo } from 'react'
import { AudioWaveform, Headphones } from 'lucide-react'
import './vibe.css'

/**
 * JDLX Vibe — Phase 1 independent empty-state foundation.
 * Lazy-loaded from the authenticated workspace shell so chat startup stays
 * lean and future music modules remain strictly isolated from chat logic.
 */
function VibePage({ isLight = false, closing = false }) {
  const theme = isLight ? 'light' : 'dark'

  return (
    <section
      className="jdlx-vibe-page"
      data-theme={theme}
      data-state={closing ? 'closing' : 'open'}
      aria-labelledby="jdlx-vibe-heading"
      aria-hidden={closing || undefined}
      inert={closing}
    >
      <header className="jdlx-vibe-header">
        <div className="jdlx-vibe-brand">
          <div className="jdlx-vibe-brand-mark" aria-hidden="true">
            <AudioWaveform size={20} strokeWidth={2.1} />
          </div>
          <div>
            <h1 id="jdlx-vibe-heading" className="jdlx-vibe-title">
              JDLX Vibe
            </h1>
            <p className="jdlx-vibe-subtitle">Music space</p>
          </div>
        </div>
      </header>

      <main className="jdlx-vibe-main">
        <div className="jdlx-vibe-empty" role="status" aria-live="polite">
          <div className="jdlx-vibe-empty-icon" aria-hidden="true">
            <Headphones size={28} strokeWidth={1.85} />
          </div>
          <h2 className="jdlx-vibe-empty-heading">
            Your music space is coming soon
          </h2>
          <p className="jdlx-vibe-empty-copy">
            JDLX Vibe is getting ready inside JDLX Chat. You can return to your chats anytime.
          </p>
        </div>
      </main>
    </section>
  )
}

export default memo(VibePage)
