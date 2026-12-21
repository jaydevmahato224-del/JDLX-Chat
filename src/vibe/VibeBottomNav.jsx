import { memo, useCallback, useState } from 'react'
import { AudioWaveform, ChevronDown, MessageCircle } from 'lucide-react'
import { useAnimatedPresence } from '../hooks/useAnimatedPresence'
import { VIBE_MOTION_MS } from './vibeNavHelpers'
import './vibe.css'

/**
 * Floating, collapsible two-destination navigation shared by JDLX Chat (/chat)
 * and JDLX Vibe (/vibe). Phase 1B adds compositor-only transitions, a sliding
 * active-tab indicator, press feedback, and safe collapse/expand choreography.
 */
function VibeBottomNav({
  activeRoute = 'chat',
  collapsed = false,
  isLight = false,
  adSpacerPx = 0,
  onSelectChats,
  onSelectVibe,
  onToggleCollapsed,
}) {
  const theme = isLight ? 'light' : 'dark'
  const isVibe = activeRoute === 'vibe'
  const safeSpacer = Number.isFinite(adSpacerPx) && adSpacerPx > 0 ? Math.round(adSpacerPx) : 0

  // Flip synchronously inside the toggle handler so the very first collapse or
  // expand animates immediately, while initial mount and reopen after keyboard
  // or call dismissal remain crisp and static.
  const [hasToggled, setHasToggled] = useState(false)
  const handleToggle = useCallback(() => {
    setHasToggled(true)
    onToggleCollapsed?.()
  }, [onToggleCollapsed])

  const expandedPresence = useAnimatedPresence(!collapsed, VIBE_MOTION_MS.navCollapse)

  return (
    <div
      className="jdlx-vibe-nav-anchor"
      data-route={isVibe ? 'vibe' : 'chat'}
      data-collapsed={collapsed ? 'true' : 'false'}
      style={safeSpacer ? { '--vibe-ad-spacer': `${safeSpacer}px` } : undefined}
    >
      <div className="jdlx-vibe-nav-slot">
        {expandedPresence.mounted && (
          <nav
            id={collapsed ? undefined : 'jdlx-vibe-primary-nav'}
            aria-label={expandedPresence.isClosing ? undefined : 'Primary navigation'}
            aria-hidden={expandedPresence.isClosing || undefined}
            inert={expandedPresence.isClosing}
            className="jdlx-vibe-nav jdlx-vibe-nav-bar"
            data-theme={theme}
            data-active-tab={isVibe ? 'vibe' : 'chat'}
            data-collapsed="false"
            data-state={expandedPresence.isClosing ? 'closing' : 'open'}
            data-animated={hasToggled ? 'true' : 'false'}
          >
            <div className="jdlx-vibe-nav-tabs" data-active-tab={isVibe ? 'vibe' : 'chat'}>
              <span className="jdlx-vibe-nav-indicator" aria-hidden="true" />
              <button
                type="button"
                className="jdlx-vibe-nav-tab"
                data-active={isVibe ? 'false' : 'true'}
                aria-current={isVibe ? undefined : 'page'}
                onClick={onSelectChats}
              >
                <MessageCircle size={17} strokeWidth={isVibe ? 1.85 : 2.15} aria-hidden="true" />
                <span>Chats</span>
              </button>

              <button
                type="button"
                className="jdlx-vibe-nav-tab"
                data-active={isVibe ? 'true' : 'false'}
                aria-current={isVibe ? 'page' : undefined}
                onClick={onSelectVibe}
              >
                <AudioWaveform size={17} strokeWidth={isVibe ? 2.15 : 1.85} aria-hidden="true" />
                <span>Vibe</span>
              </button>
            </div>

            <span className="jdlx-vibe-nav-divider" aria-hidden="true" />

            <button
              type="button"
              className="jdlx-vibe-nav-handle"
              aria-expanded="true"
              aria-controls="jdlx-vibe-primary-nav"
              aria-label="Hide navigation"
              title="Hide navigation"
              onClick={handleToggle}
            >
              <span className="jdlx-vibe-nav-chevron" data-dir="down" aria-hidden="true">
                <ChevronDown size={16} strokeWidth={2} />
              </span>
            </button>
          </nav>
        )}

        {collapsed && (
          <nav
            id="jdlx-vibe-primary-nav"
            aria-label="Primary navigation"
            className="jdlx-vibe-nav jdlx-vibe-nav-restore"
            data-theme={theme}
            data-active-tab={isVibe ? 'vibe' : 'chat'}
            data-collapsed="true"
            data-state="open"
            data-animated={hasToggled ? 'true' : 'false'}
          >
            <button
              type="button"
              className="jdlx-vibe-nav-handle"
              aria-expanded="false"
              aria-controls="jdlx-vibe-primary-nav"
              aria-label="Show navigation"
              title="Show navigation"
              onClick={handleToggle}
            >
              {isVibe ? (
                <AudioWaveform size={16} strokeWidth={2} aria-hidden="true" />
              ) : (
                <MessageCircle size={16} strokeWidth={2} aria-hidden="true" />
              )}
              <span className="jdlx-vibe-nav-chevron" data-dir="up" aria-hidden="true">
                <ChevronDown size={16} strokeWidth={2} />
              </span>
            </button>
          </nav>
        )}
      </div>
    </div>
  )
}

export default memo(VibeBottomNav)
