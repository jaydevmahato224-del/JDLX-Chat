import './social.css'
import { lazy, Suspense, useEffect } from 'react'
import toast from 'react-hot-toast'
import { useChatStore } from '../store/useChatStore'
import { registerNativeBackHandler } from '../utils/nativeBackHandler'
import { closeMusic, monitorRoom, openMusic, resetSocial, suspendRoom, useSocial } from './socialStore'
import { vibePlayer } from './useVibePlayerStore'
import { resolveMusic } from './vibeApi'

const Sheet = lazy(() => import('./MusicSheet'))
const Composer = lazy(() => import('../components/StatusComposerModal'))

// Keep room subscriptions independent of the catalogue route. The room is
// still active in compact mode. Ordinary chats install no timers or channels.
export default function SocialHost({ suspended, light, ...props }) {
  const panel = useSocial(s => s.panel)
  const sid = useSocial(s => s.room?.id)
  const uid = useChatStore(s => s.chatUser?.id)
  useEffect(() => {
    if (!sid) return
    return monitorRoom()
  }, [sid])
  useEffect(() => { suspendRoom(suspended) }, [suspended, uid])
  useEffect(() => {
    if (!panel || suspended) return
    return registerNativeBackHandler(() => { closeMusic(); return true })
  }, [panel, suspended])
  useEffect(() => {
    let timer
    let prior
    const check = async () => {
      const track = prior
      if (!track) return
      try { await resolveMusic(track.id, track.social) } catch (err) {
        if (prior === track) {
          if (track.social.use === 'status') vibePlayer.closeStatus(track.social.subject)
          else vibePlayer.stopAndReset()
          toast.error(err.message)
        }
      }
    }
    const watch = state => {
      const t = state.currentTrack
      const current = t?.social && t.social.use !== 'listen' && state.status === 'playing' ? t : null
      if (prior === current) return
      prior = current
      clearInterval(timer)
      if (current) timer = setInterval(check, 25000)
    }
    const focus = () => { if (!document.hidden) check() }
    const unsubscribe = vibePlayer.subscribe(watch)
    window.addEventListener('jdlx:chat-session-expired', resetSocial)
    document.addEventListener('visibilitychange', focus)
    return () => {
      prior = null
      clearInterval(timer)
      unsubscribe()
      window.removeEventListener('jdlx:chat-session-expired', resetSocial)
      document.removeEventListener('visibilitychange', focus)
      if (useSocial.getState().room || vibePlayer.getState().currentTrack?.social ||
          useChatStore.getState().chatUser?.id !== uid) resetSocial()
      else openMusic(null)
    }
  }, [uid])
  if (!panel || suspended) return null
  return <Suspense fallback={<div className="vs-loading" role="status">Opening Vibe…</div>}>
    {panel.view === 'status' ? <Composer open isLight={light} initialTrack={panel.track} onClose={() => openMusic(null)} />
      : <Sheet key={panel.view} panel={panel} light={light} {...props} />}
  </Suspense>
}
