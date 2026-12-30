import { useEffect, useLayoutEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { bindDesktopPip } from './desktopPip'
import { isCapacitorNative } from '../config'
import { syncNativeVibePip } from '../utils/callNative'
import { useSocial } from './socialStore'
import { vibePlayer } from './useVibePlayerStore'
import { YT_MIN_HEIGHT, YT_MIN_WIDTH } from './youtubeLayout'

// Android needs a source rectangle in physical WebView pixels. Keep the
// transition inside the video so it can't include a neighbouring message.
export function visibleFrame(mount, viewport = window) {
  const { left, top, right, bottom, width, height } = mount.getBoundingClientRect()
  if (width < YT_MIN_WIDTH || height < YT_MIN_HEIGHT || left < 0 || top < 0 ||
      right > viewport.innerWidth || bottom > viewport.innerHeight) return null
  if (!mount.contains(viewport.document.elementFromPoint(left + width / 2, top + height / 2))) return null
  const scale = viewport.devicePixelRatio || 1
  return {
    left: Math.ceil(left * scale), top: Math.ceil(top * scale),
    right: Math.floor(right * scale), bottom: Math.floor(bottom * scale),
  }
}

// Screen-off and losing the visible video window pause playback. Home
// into PiP leaves the activity visible. Shared rooms own their transport.
export function pauseHiddenVibeVideo(player = vibePlayer, social = useSocial) {
  const { currentTrack, status } = player.getState()
  if (!social.getState().room && currentTrack?.playback_provider === 'youtube' &&
      ['playing', 'loading', 'buffering'].includes(status)) {
    player.pause()
    return true
  }
  return false
}

export function useVibePictureInPicture(mountRef, playing, mode) {
  const menuOpen = useSocial(s => Boolean(s.panel))
  useLayoutEffect(() => {
    if (!isCapacitorNative() || !playing || menuOpen) return
    const mount = mountRef.current
    if (!mount) return
    const root = document.documentElement
    let previous = null
    let timer
    const update = () => {
      if (root.hasAttribute('data-vibe-pip')) return
      const rect = visibleFrame(mount)
      if (rect?.left === previous?.left && rect?.right === previous?.right &&
          rect?.top === previous?.top && rect?.bottom === previous?.bottom) return
      previous = rect
      syncNativeVibePip(rect)
    }
    const schedule = () => {
      clearTimeout(timer)
      timer = setTimeout(update, 100)
    }
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null
    observer?.observe(mount)
    const changes = new MutationObserver(schedule)
    changes.observe(root, { attributes: true, attributeFilter: ['data-vibe-pip'] })
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    window.addEventListener('pointerup', schedule)
    const host = mount.closest('.jdlx-yt-host')
    host?.addEventListener('transitionend', schedule)
    update()
    // Recheck once after the slide-in and the adaptive video chrome settle.
    const settled = setTimeout(update, 500)
    return () => {
      clearTimeout(settled)
      clearTimeout(timer)
      observer?.disconnect()
      changes.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('pointerup', schedule)
      host?.removeEventListener('transitionend', schedule)
      if (previous) syncNativeVibePip(null)
    }
  }, [mountRef, playing, menuOpen, mode])

  useEffect(() => {
    if (!isCapacitorNative()) return
    const pauseHiddenVideo = () => {
      pauseHiddenVibeVideo()
    }
    window.addEventListener('jdlx:vibe-video-hidden', pauseHiddenVideo)
    return () => window.removeEventListener('jdlx:vibe-video-hidden', pauseHiddenVideo)
  }, [])
}

export function useDesktopVibePip(mountRef, enabled, video) {
  const [session, setSession] = useState(null)
  useLayoutEffect(() => {
    if (!enabled) return
    return bindDesktopPip({
      win: window, player: vibePlayer, mountRef, onChange: setSession,
      onManual: () => toast('Automatic PiP was blocked. Click PiP before switching tabs.', { id: 'vibe-pip-switch' }),
      onError: () => toast.error('Could not open the player. Check pop-up or PiP permissions and try again.'),
    })
  }, [mountRef, enabled])
  return enabled && session ? { ...session, video, moved: video && session.ready } : null
}
