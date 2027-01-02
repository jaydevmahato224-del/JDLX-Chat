import { acceptsTrack, vibeProviders } from './vibeProviders'
import './social.css'
import './together.css'
import { lazy, Suspense, useEffect, useLayoutEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { useChatStore } from '../store/useChatStore'
import { registerNativeBackHandler } from '../utils/nativeBackHandler'
import { applyPlaybackProviders, closeMusic, monitorRoom, openMusic, resetSocial, suspendRoom, useSocial } from './socialStore'
import { vibePlayer } from './useVibePlayerStore'
import { recordVibePlay } from './vibeHistory'
import { bindVibeDraft } from './vibeDraft'
import { bindAudioPlaybackSession } from './browserPlayback'
import { resolveMusic } from './vibeApi'
import { loadYouTubeIframeApi } from './youtubePlayerAdapter'
import PageLoader from '../components/CircularLoader'

const Sheet = lazy(() => import('./MusicSheet'))
const Composer = lazy(() => import('../components/StatusComposerModal'))

// Keep room subscriptions independent of the catalogue route. The room is
// still active in compact mode. Ordinary chats install no timers or channels.
export default function SocialHost({ suspended, light, activeChat, recording, ...props }) {
  const panel = useSocial(s => s.panel)
  const sid = useSocial(s => s.room?.id)
  const direct = useSocial(s => s.room?.room_id)
  const youtubeEnabled = useChatStore(s => Boolean(s.featureFlags?.music_youtube))
  const providers = useChatStore(s => vibeProviders(s.featureFlags))
  useLayoutEffect(() => {
    applyPlaybackProviders(providers)
  }, [providers])
  useLayoutEffect(() => {
    if (panel?.track && !acceptsTrack(providers, panel.track)) openMusic(null)
  }, [panel, providers])
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden)
  const away = Boolean(direct && String(direct) !== String(activeChat))
  const hardStop = suspended || Boolean(direct && (hidden || recording))
  const uid = useChatStore(s => s.chatUser?.id)
  useEffect(() => bindVibeDraft(uid, vibePlayer), [uid])
  useLayoutEffect(() => {
    if (uid && !suspended && !recording && !sid) return bindAudioPlaybackSession(vibePlayer, navigator.audioSession)
  }, [uid, suspended, recording, sid])
  // Preload YouTube IFrame API whenever YouTube tracks are enabled so clicking
  // a track from chat/MusicSheet starts playing without a cold script fetch.
  useEffect(() => {
    if (suspended || !youtubeEnabled || (typeof navigator !== 'undefined' && navigator.onLine === false)) return
    loadYouTubeIframeApi().catch(() => { /* retried on actual playback */ })
  }, [suspended, youtubeEnabled])
  useEffect(() => {
    if (!sid) return
    return monitorRoom()
  }, [sid])
  useEffect(() => {
    if (!direct) return
    const visibility = () => setHidden(document.hidden)
    visibility()
    document.addEventListener('visibilitychange', visibility)
    return () => document.removeEventListener('visibilitychange', visibility)
  }, [direct])
  useLayoutEffect(() => {
    suspendRoom(hardStop || away, away, !hardStop)
  }, [hardStop, away, uid, direct])
  const outOfScope = panel?.roomId && (recording || String(activeChat) !== String(panel.roomId)) &&
    (panel.together || panel.view === 'together' || panel.view === 'togetherConfirm')
  useLayoutEffect(() => {
    if (outOfScope) openMusic(null)
  }, [outOfScope])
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
      try {
        await resolveMusic(
          track.id,
          track.social,
          undefined,
          track.playback_provider === 'youtube' ? ['youtube'] : undefined
        )
      } catch (err) {
        if (prior === track) {
          if (track.social.use === 'status') vibePlayer.closeStatus(track.social.subject)
          else vibePlayer.stopAndReset()
          toast.error(err.message)
        }
      }
    }
    const watch = state => {
      recordVibePlay(uid, state)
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
  if (!panel || hardStop || outOfScope || (away && ['room','enqueue','change'].includes(panel.view))) return null
  return <Suspense fallback={<PageLoader isDark={!light} label="Opening…" overlay zIndexClass="z-[182]" />}>
    {panel.view === 'status' ? <Composer open isLight={light} initialTrack={panel.track} onClose={() => openMusic(null)} />
      : <Sheet key={panel.view} panel={panel} light={light} activeChat={recording ? null : activeChat} {...props} />}
  </Suspense>
}
