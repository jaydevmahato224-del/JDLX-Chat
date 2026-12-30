import { loadYouTubeIframeApi } from './youtubePlayerAdapter.js'
import { isIOSDevice } from '../utils/iosPlatformHelpers.js'

export const DESKTOP_PIP_EVENT = 'jdlx:vibe-desktop-pip'

export function desktopPlayerMode(win) {
  if (!win || win.top !== win || win.Capacitor?.isNativePlatform?.()) return null
  if (typeof win.documentPictureInPicture?.requestWindow === 'function') return 'pip'
  if (typeof win.open === 'function' && !isIOSDevice(win.navigator) &&
      !win.navigator?.userAgentData?.mobile && !/Android|Mobile/i.test(win.navigator?.userAgent || '')) return 'window'
  return null
}

export function supportsDesktopPip(win) {
  return desktopPlayerMode(win) === 'pip'
}

// A Document PiP window has an about:blank URL. Loading YouTube directly in
// it loses the HTTP Referer required by the embed (player error 153). Give
// the video a real same-origin document without loading any chat UI in it.
function loadVideoHost(frame, origin, signal) {
  return new Promise((resolve, reject) => {
    const fail = () => finish(null)
    const timer = setTimeout(fail, 10000)
    function finish(mount) {
      clearTimeout(timer)
      frame.onload = frame.onerror = null
      signal.removeEventListener('abort', fail)
      if (mount) resolve(mount)
      else reject(new Error('Could not open the Vibe video player.'))
    }
    signal.addEventListener('abort', fail, { once: true })
    frame.onload = () => {
      try {
        const doc = frame.contentDocument
        if (doc?.URL === 'about:blank') return
        finish(doc?.getElementById('vibe-video'))
      } catch { fail() }
    }
    frame.onerror = fail
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'
    frame.title = 'Vibe video'
    frame.src = new URL('/vibe-player.html', origin).href
  })
}

// A desktop window is owned by the current solo session. Never copy app or
// chat DOM into it. The controls and the optional authorized video are the
// only content, and all transport still goes through the main controller.
export function bindDesktopPip({ win, player, mountRef, onChange, onError, onManual, loadApi = loadYouTubeIframeApi }) {
  const mode = desktopPlayerMode(win)
  if (!mode) return
  const doc = win.document
  const media = win.navigator.mediaSession
  let disposed = false
  let pending = false
  let active = null
  let registered = false
  let audioState = null
  let returns = 0
  let needsGesture = null
  let hintShown = false
  const isVideo = track => track?.playback_provider === 'youtube'

  function canOpen(allowPaused = false) {
    const { currentTrack, status, offline } = player.getState()
    return !disposed && !offline && currentTrack && !currentTrack.social &&
      (!isVideo(currentTrack) || (mountRef.current && player.hasYouTubePlayer())) &&
      (status === 'playing' || status === 'buffering' || (allowPaused && status === 'paused'))
  }

  function finish(session, restore) {
    if (!session || active !== session) return
    active = null
    session.request.abort()
    session.popup.removeEventListener('pagehide', session.leave)
    if (session.ready && mountRef.current && isVideo(player.getState().currentTrack)) {
      player.transferYouTubeContainer(session.mount, mountRef.current, { resume: restore, returning: true })
    }
    onChange(null)
    if (!session.popup.closed) session.popup.close()
    update()
  }

  async function open(automatic) {
    const { currentTrack, queue, status } = player.getState()
    const video = isVideo(currentTrack)
    // An already paused video can be opened by hand. Do not override a
    // deliberate pause while a window request is waiting for permission.
    const paused = !automatic && video && status === 'paused'
    if (pending || active || !canOpen(paused) || win.documentPictureInPicture?.window) return
    if (automatic && mode !== 'pip') return
    const started = returns
    pending = true
    let session
    try {
      let popup
      try {
        const height = video || queue?.some(isVideo) ? 304 : 124
        popup = mode === 'pip'
          ? await win.documentPictureInPicture.requestWindow({ width: 432, height })
          : win.open('', '_blank', `popup,width=432,height=${height}`)
        if (!popup) throw new Error('Window blocked')
      } finally {
        pending = false
      }
      if (!canOpen(paused) || currentTrack !== player.getState().currentTrack || popup.closed ||
          (automatic && started !== returns)) {
        popup.close()
        return
      }
      session = { popup, automatic, request: new AbortController() }
      needsGesture = null
      active = session
      session.leave = () => finish(session, !doc.hidden)
      popup.addEventListener('pagehide', session.leave)
      const target = popup.document
      target.title = 'JDLX Vibe'
      const frame = target.createElement('iframe')
      frame.className = 'video'
      session.frame = frame
      frame.hidden = !video
      const mounted = loadVideoHost(frame, win.location.origin, session.request.signal)
      target.body.append(frame)
      const controls = target.createElement('div')
      target.body.append(controls)
      onChange({ controls, frame, ready: false })
      const mount = await mounted
      if (active !== session) return
      session.mount = mount
      if (!video) {
        if (isVideo(player.getState().currentTrack)) return finish(session, true)
        session.ready = true
        onChange({ controls, frame, mount, ready: true })
        return
      }

      // Prepare the other window before releasing the current iframe. If
      // loading fails or the user pauses in the meantime, keep the original.
      const videoDoc = mount.ownerDocument
      await loadApi({ win: videoDoc.defaultView, doc: videoDoc })
      if (active !== session) return
      if (!canOpen(paused) || currentTrack !== player.getState().currentTrack || popup.closed) return finish(session, false)
      mount.replaceChildren()
      session.ready = player.transferYouTubeContainer(mountRef.current, mount)
      if (!session.ready) return finish(session, false)
      onChange({ controls, frame, mount, ready: true })
    } catch (error) {
      if (session && active !== session) return
      finish(session, true)
      if (!disposed && !automatic) onError()
      if (!disposed && automatic && doc.hidden && error?.name === 'NotAllowedError') needsGesture = currentTrack
    }
  }

  const toggle = () => active ? finish(active, !doc.hidden) : open(false)
  const enter = details => open(details?.enterPictureInPictureReason !== 'useraction')
  const visibility = () => {
    if (!doc.hidden) {
      returns++
      if (active?.automatic) finish(active, true)
      if (!hintShown && needsGesture && needsGesture === player.getState().currentTrack) {
        hintShown = true
        onManual?.()
      }
      needsGesture = null
      return
    }
    // Embedded videos may not receive the top-level Media Session event.
    // Let the browser decide whether a tab switch is authorized even after
    // transient activation expires. A rejection leaves the player alone.
    if (isVideo(player.getState().currentTrack) || win.navigator.userActivation?.isActive) open(true)
  }
  const stop = () => finish(active, false)
  const update = () => {
    const { currentTrack, status, offline } = player.getState()
    // Only the HTMLAudioElement is owned by this document. Give the browser
    // its actual transport state and release it when the iframe or a call takes over.
    const audio = !disposed && currentTrack && !currentTrack.social && !isVideo(currentTrack)
    const next = audio && !offline && ['playing', 'buffering'].includes(status) ? 'playing'
      : audio && status === 'paused' ? 'paused' : null
    if (media && audioState !== next) {
      try { media.playbackState = next || 'none' } catch { /* optional Media Session support */ }
      audioState = next
    }
    // The queue can switch between audio and video without another user
    // gesture. Keep the same window and let the host mount the next video.
    if (active?.ready) {
      const hidden = !isVideo(currentTrack)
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
    if (mode !== 'pip' || !media?.setActionHandler || enable === registered) return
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
