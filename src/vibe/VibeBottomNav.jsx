import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { AudioWaveform, ChevronRight, ListMusic, MessageCircle } from 'lucide-react'
import { createNavAutoHide } from './vibeNavHelpers'
import { requestOpenVibePlaylists, subscribeVibePlaylistsState } from './vibePlaylists'
import './vibe.css'

const EXPAND_DRAG_PX = 24
const SWITCH_DRAG_PX = 56
const IDLE_COLLAPSE_MS = 5000

const TABS = Object.freeze({
  chat: { id: 'chat', label: 'Chats', Icon: MessageCircle },
  vibe: { id: 'vibe', label: 'Vibe', Icon: AudioWaveform },
})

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
  const alwaysExpanded = !isVibe
  const [hidden, setHidden] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const isExpanded = alwaysExpanded || expanded
  const [dragOffset, setDragOffset] = useState(0)
  const [hovered, setHovered] = useState(false)
  const [playlistsOpen, setPlaylistsOpen] = useState(false)
  const navRef = useRef(null)
  const dragRef = useRef(null)
  const suppressClickRef = useRef(false)
  const idleTimerRef = useRef(null)
  const drawerId = useId()
  const safeSpacer = Number.isFinite(adSpacerPx) && adSpacerPx > 0 ? Math.round(adSpacerPx) : 0

  const currentTab = isVibe ? TABS.vibe : TABS.chat
  const otherTab = isVibe ? TABS.chat : TABS.vibe
  const CurrentIcon = currentTab.Icon
  const OtherIcon = otherTab.Icon

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current) {
      clearTimeout(idleTimerRef.current)
      idleTimerRef.current = null
    }
  }, [])

  const scheduleCollapse = useCallback(() => {
    clearIdleTimer()
    idleTimerRef.current = setTimeout(() => {
      idleTimerRef.current = null
      setExpanded(false)
    }, IDLE_COLLAPSE_MS)
  }, [clearIdleTimer])

  const switchTo = useCallback((target) => {
    clearIdleTimer()
    setExpanded(false)
    setDragOffset(0)
    if (target === 'vibe') {
      if (!isVibe) onSelectVibe?.()
    } else if (isVibe) {
      onSelectChats?.()
    }
  }, [clearIdleTimer, isVibe, onSelectChats, onSelectVibe])

  // Keep visibility local to the bar. The workspace and player don't need
  // to re-render on scroll, and the catalogue can mount lazily.
  useLayoutEffect(() => {
    if (!scrollHandlerRef) return
    setHidden(false)
    const controller = createNavAutoHide((nextHidden) => {
      setHidden(nextHidden)
      if (nextHidden) setExpanded(false)
    }, isVibe ? 0 : chatListRef?.current?.scrollTop)
    scrollHandlerRef.current = controller
    return () => {
      controller.dispose()
      scrollHandlerRef.current = null
    }
  }, [isVibe, scrollHandlerRef, chatListRef])

  // Always collapse back to just the current section when route changes.
  useEffect(() => {
    clearIdleTimer()
    setExpanded(false)
    setDragOffset(0)
    if (!isVibe) setPlaylistsOpen(false)
  }, [activeRoute, isVibe, clearIdleTimer])

  useEffect(() => {
    if (!isVibe) return undefined
    return subscribeVibePlaylistsState(setPlaylistsOpen)
  }, [isVibe])

  // Auto-collapse on idle when expanded (paused while hovered or focused).
  useEffect(() => {
    if (alwaysExpanded || !expanded || hovered) {
      clearIdleTimer()
      return undefined
    }
    scheduleCollapse()
    return clearIdleTimer
  }, [alwaysExpanded, expanded, hovered, clearIdleTimer, scheduleCollapse])

  // Close the glass drawer on outside tap/click or Escape key.
  useEffect(() => {
    if (alwaysExpanded || !expanded) return undefined
    const onPointerDown = (event) => {
      if (!navRef.current?.contains(event.target)) {
        setExpanded(false)
      }
    }
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setExpanded(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [alwaysExpanded, expanded])

  const onCurrentClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    scrollHandlerRef?.current?.show()
    if (!alwaysExpanded) {
      setExpanded((open) => !open)
    }
  }

  const onOtherClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    switchTo(otherTab.id)
  }

  const onPointerDown = (event) => {
    if (event.button !== undefined && event.button !== 0) return
    suppressClickRef.current = false
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      dx: 0,
      engaged: false,
    }
  }

  const onPointerMove = (event) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.engaged) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
        dragRef.current = null
        return
      }
      if (Math.abs(dx) < 8) return
      drag.engaged = true
      event.currentTarget.setPointerCapture?.(event.pointerId)
    }
    drag.dx = dx
    setDragOffset(Math.max(alwaysExpanded ? 0 : -18, Math.min(28, dx * 0.45)))
  }

  const finishDrag = (event) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    const dx = drag.dx
    setDragOffset(0)
    if (!drag.engaged) return
    suppressClickRef.current = true
    setTimeout(() => { suppressClickRef.current = false }, 0)

    if (!isExpanded) {
      if (dx >= SWITCH_DRAG_PX) {
        switchTo(otherTab.id)
      } else if (dx >= EXPAND_DRAG_PX) {
        scrollHandlerRef?.current?.show()
        setExpanded(true)
      }
    } else if (dx >= EXPAND_DRAG_PX) {
      switchTo(otherTab.id)
    } else if (!alwaysExpanded && dx <= -EXPAND_DRAG_PX) {
      setExpanded(false)
    }
  }

  const navStyle = dragOffset !== 0
    ? { '--dock-drag-x': `${dragOffset.toFixed(1)}px` }
    : undefined

  return (
    <div
      className="jdlx-vibe-nav-anchor"
      data-route={activeRoute}
      style={safeSpacer ? { '--vibe-ad-spacer': `${safeSpacer}px` } : undefined}
    >
      <nav
        ref={navRef}
        id="jdlx-vibe-primary-nav"
        aria-label="Primary navigation"
        className="jdlx-vibe-nav"
        data-theme={isLight ? 'light' : 'dark'}
        data-hidden={hidden}
        data-expanded={isExpanded}
        data-pinned={alwaysExpanded || undefined}
        data-dragging={dragOffset !== 0}
        style={navStyle}
        onFocus={() => scrollHandlerRef?.current?.show()}
        onBlur={(event) => {
          if (!alwaysExpanded && event.relatedTarget && !navRef.current?.contains(event.relatedTarget)) {
            setExpanded(false)
          }
        }}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
      >
        <div className="jdlx-vibe-nav-tabs" data-active-tab={activeRoute}>
          <button
            type="button"
            className="jdlx-vibe-nav-tab jdlx-vibe-nav-current"
            aria-current="page"
            aria-expanded={alwaysExpanded ? undefined : isExpanded}
            aria-controls={alwaysExpanded ? undefined : drawerId}
            aria-label={alwaysExpanded
              ? undefined
              : (isExpanded
                ? `${currentTab.label} (current). Tap to close switcher.`
                : `${currentTab.label} (current). Tap or slide to switch to ${otherTab.label}.`)}
            onClick={onCurrentClick}
          >
            <CurrentIcon size={18} strokeWidth={2.15} aria-hidden="true" />
            <span>{currentTab.label}</span>
            {!alwaysExpanded && (
              <ChevronRight size={14} strokeWidth={2.4} className="jdlx-vibe-nav-chevron" aria-hidden="true" />
            )}
          </button>

          <div
            id={drawerId}
            className="jdlx-vibe-nav-drawer"
            data-open={isExpanded}
            inert={!isExpanded}
          >
            <div className="jdlx-vibe-nav-drawer-inner">
              <button
                type="button"
                className="jdlx-vibe-nav-tab jdlx-vibe-nav-other"
                aria-label={`Switch to ${otherTab.label}`}
                onClick={onOtherClick}
              >
                <OtherIcon size={18} strokeWidth={1.9} aria-hidden="true" />
                <span>{otherTab.label}</span>
              </button>
            </div>
          </div>
        </div>
      </nav>
      {isVibe && (
        <button
          type="button"
          className="jdlx-vibe-playlist-fab"
          data-theme={isLight ? 'light' : 'dark'}
          data-hidden={hidden}
          data-active={playlistsOpen}
          aria-label="Playlists"
          aria-haspopup="dialog"
          aria-expanded={playlistsOpen}
          title="Playlists"
          onClick={() => {
            scrollHandlerRef?.current?.show()
            setExpanded(false)
            requestOpenVibePlaylists()
          }}
        >
          <ListMusic size={21} strokeWidth={2.05} aria-hidden="true" />
        </button>
      )}
    </div>
  )
}

export default memo(VibeBottomNav)
