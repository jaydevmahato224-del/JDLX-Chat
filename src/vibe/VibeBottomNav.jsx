import { memo, useLayoutEffect, useState } from 'react'
import { AudioWaveform, MessageCircle } from 'lucide-react'
import { createNavAutoHide } from './vibeNavHelpers'
import './vibe.css'

function VibeBottomNav({
  activeRoute = 'chat',
  scrollHandlerRef,
  chatListRef,
  isLight = false,
  adSpacerPx = 0,
  onSelectChats,
  onSelectVibe,
}) {
  const isVibe = activeRoute === 'vibe'
  const [hidden, setHidden] = useState(false)
  const safeSpacer = Number.isFinite(adSpacerPx) && adSpacerPx > 0 ? Math.round(adSpacerPx) : 0

  // Keep visibility local to the bar. The workspace and player don't need
  // to re-render on scroll, and the catalogue can mount lazily.
  useLayoutEffect(() => {
    if (!scrollHandlerRef) return
    setHidden(false)
    const controller = createNavAutoHide(setHidden, isVibe ? 0 : chatListRef?.current?.scrollTop)
    scrollHandlerRef.current = controller
    return () => {
      controller.dispose()
      scrollHandlerRef.current = null
    }
  }, [isVibe, scrollHandlerRef, chatListRef])

  return (
    <div
      className="jdlx-vibe-nav-anchor"
      data-route={activeRoute}
      style={safeSpacer ? { '--vibe-ad-spacer': `${safeSpacer}px` } : undefined}
    >
      <nav
        id="jdlx-vibe-primary-nav"
        aria-label="Primary navigation"
        className="jdlx-vibe-nav"
        data-theme={isLight ? 'light' : 'dark'}
        data-hidden={hidden}
        onFocus={() => scrollHandlerRef?.current?.show()}
      >
        <div className="jdlx-vibe-nav-tabs" data-active-tab={activeRoute}>
          <span className="jdlx-vibe-nav-indicator" aria-hidden="true" />
          <button
            type="button"
            className="jdlx-vibe-nav-tab"
            aria-current={isVibe ? undefined : 'page'}
            onClick={onSelectChats}
          >
            <MessageCircle size={18} strokeWidth={isVibe ? 1.85 : 2.15} aria-hidden="true" />
            <span>Chats</span>
          </button>
          <button
            type="button"
            className="jdlx-vibe-nav-tab"
            aria-current={isVibe ? 'page' : undefined}
            onClick={onSelectVibe}
          >
            <AudioWaveform size={18} strokeWidth={isVibe ? 2.15 : 1.85} aria-hidden="true" />
            <span>Vibe</span>
          </button>
        </div>
      </nav>
    </div>
  )
}

export default memo(VibeBottomNav)
