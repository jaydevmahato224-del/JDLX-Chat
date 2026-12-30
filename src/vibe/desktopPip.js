import { loadYouTubeIframeApi } from './youtubePlayerAdapter.js'

export const DESKTOP_PIP_EVENT = 'jdlx:vibe-desktop-pip'

export function supportsDesktopPip(win) {
  // Check the document API directly. The native Android app owns its PiP.
  return Boolean(typeof win?.documentPictureInPicture?.requestWindow === 'function' &&
    win.top === win && !win.Capacitor?.isNativePlatform?.())
}

// A desktop window is owned by the current solo session. Never copy app or
// chat DOM into it. The controls and the optional authorized video are the
// only content, and all transport still goes through the main controller.
export function bindDesktopPip({ win, player, mountRef, onChange, onError, loadApi = loadYouTubeIframeApi }) {
  if (!supportsDesktopPip(win)) return
  const doc = win.document
  const media = win.navigator.mediaSession
  let disposed = false
  let pending = false
  let active = null
  let registered = false
  const isVideo = track => track?.playback_provider === 'youtube'

  function canOpen() {
    const { currentTrack, status, offline } = player.getState()
    return !disposed && !offline && currentTrack && !currentTrack.social &&
      (!isVideo(currentTrack) || (mountRef.current && player.hasYouTubePlayer())) &&
      (status === 'playing' || status === 'buffering')
  }

  function finish(session, restore) {
    if (!session || active !== session) return
    active = null
    session.popup.removeEventListener('pagehide', session.leave)
    if (session.ready && mountRef.current && isVideo(player.getState().currentTrack)) {
      player.transferYouTubeContainer(session.frame, mountRef.current, { resume: restore, returning: true })
    }
    onChange(null)
    if (!session.popup.closed) session.popup.close()
    update()
  }

  async function open(automatic) {
    if (pending || active || !canOpen() || win.documentPictureInPicture.window) return
    const { currentTrack, queue } = player.getState()
    const video = isVideo(currentTrack)
    pending = true
    let session
    try {
      let popup
      try {
        popup = await win.documentPictureInPicture.requestWindow({
          width: 432, height: video || queue?.some(isVideo) ? 304 : 124,
        })
      } finally {
        pending = false
      }
      if (!canOpen() || currentTrack !== player.getState().currentTrack || popup.closed ||
          (automatic && !doc.hidden && doc.hasFocus())) {
        popup.close()
        return
      }
      session = { popup, automatic }
      active = session
      session.leave = () => finish(session, !doc.hidden)
      popup.addEventListener('pagehide', session.leave)
      const target = popup.document
      target.title = 'JDLX Vibe'
      const frame = target.createElement('div')
      frame.className = 'video'
      session.frame = frame
      frame.hidden = !video
      if (video) frame.textContent = 'Opening video…'
      target.body.append(frame)
      const controls = target.createElement('div')
      target.body.append(controls)
      session.ready = !video
      onChange({ controls, frame, ready: session.ready })
      if (!video) return

      // Prepare the other window before releasing the current iframe. If
      // loading fails or the user pauses in the meantime, keep the original.
      await loadApi({ win: popup, doc: target })
      if (active !== session) return
      if (!canOpen() || currentTrack !== player.getState().currentTrack || popup.closed) return finish(session, false)
      frame.replaceChildren()
      session.ready = player.transferYouTubeContainer(mountRef.current, frame)
      if (!session.ready) return finish(session, false)
      onChange({ controls, frame, ready: true })
    } catch {
      if (session && active !== session) return
      finish(session, true)
      if (!disposed && !automatic) onError()
    }
  }

  const toggle = () => active ? finish(active, !doc.hidden) : open(false)
  const enter = details => open(details?.enterPictureInPictureReason !== 'useraction')
  const visibility = () => {
    if (!doc.hidden) {
      if (active?.automatic) finish(active, true)
      return
    }
    // A recent user gesture can still authorize a switch. Otherwise only
    // the browser's Media Session callback can grant automatic PiP.
    if (win.navigator.userActivation?.isActive) open(true)
  }
  const stop = () => finish(active, false)
  const update = () => {
    // The queue can switch between audio and video without another user
    // gesture. Keep the same window and let the host mount the next video.
    if (active?.ready) {
      const hidden = !isVideo(player.getState().currentTrack)
      if (active.frame.hidden !== hidden) {
        active.frame.hidden = hidden
        // Expand a compact audio-only PiP window when a video starts so the
        // 200px minimum YouTube viewport stays completely visible.
        if (!hidden && (!Number.isFinite(active.popup.innerHeight) || active.popup.innerHeight < 260)) {
          try {
            active.popup.resizeTo?.(
              Math.max(432, Number(active.popup.outerWidth) || 432),
              Math.max(304, Number(active.popup.outerHeight) || 304)
            )
          } catch { /* browser may disallow programmatic resize */ }
        }
      }
    }
    const enable = !disposed && Boolean(active || canOpen())
    if (!media?.setActionHandler || enable === registered) return
    try {
      media.setActionHandler('enterpictureinpicture', enable ? enter : null)
      registered = enable
    } catch { /* older desktop browsers support manual PiP only */ }
  }
  update()
  const unsubscribe = player.subscribe(update)
  win.addEventListener(DESKTOP_PIP_EVENT, toggle)
  win.addEventListener('pagehide', stop)
  doc.addEventListener('visibilitychange', visibility)
  return () => {
    disposed = true
    unsubscribe()
    update()
    win.removeEventListener(DESKTOP_PIP_EVENT, toggle)
    win.removeEventListener('pagehide', stop)
    doc.removeEventListener('visibilitychange', visibility)
    stop()
  }
}
