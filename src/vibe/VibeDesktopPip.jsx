import { createPortal } from 'react-dom'
import { Music2, Pause, PictureInPicture2, Play, RotateCcw, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react'
import { DESKTOP_PIP_EVENT, supportsDesktopPip } from './desktopPip'
import { useVibePlayerState, vibePlayer } from './useVibePlayerStore'

export function DesktopPipButton({ className = 'jdlx-yt-btn', label = false, returning = false }) {
  if (typeof window === 'undefined' || !supportsDesktopPip(window)) return null
  return (
    <button type="button" className={className} aria-label={returning ? 'Return video to this tab' : 'Picture-in-picture'}
      title={returning ? 'Return video to this tab' : 'Picture-in-picture · Keep Vibe above other tabs'}
      onClick={() => window.dispatchEvent(new Event(DESKTOP_PIP_EVENT))}>
      <PictureInPicture2 size={16} aria-hidden="true" />
      {returning ? 'Return to tab' : label && 'PiP'}
    </button>
  )
}

// The PiP document has no application stylesheet. Keep it independent of
// chat themes, overlays and navigation, including during route switches.
const pipCss = `
  :root { color-scheme:dark; font: 13px system-ui,sans-serif; color:#fafafa; background:#101115 }
  body { display:flex; flex-direction:column; height:100dvh; margin:0 }
  .video { display:grid; grid-template:minmax(0,1fr)/minmax(0,1fr); place-items:center; flex:1; min-width:200px; min-height:200px; background:black }
  .video[hidden] { display:none }
  iframe { width:100%; height:100%; min-height:200px; border:0 }
  .controls { display:flex; align-items:center; padding:10px 12px; gap:5px; background:#14151a }
  .meta { flex:1; min-width:0; padding-inline:4px }
  strong, small { display:block; text-overflow:ellipsis; overflow:hidden; white-space:nowrap }
  small { color:#b7b9c2; margin-top:3px }
  button { display:grid; place-items:center; background:none; color:inherit; border:0;
    border-radius:50%; width:32px; height:32px; cursor:pointer; flex:none }
  button:hover { background:#ffffff1c }
  button:disabled { color:#666; cursor:default }
  .play { width:40px; height:40px; background:#ffda49; color:#171204 }
  .play:hover { background:#ffe474 }
  .audio { margin:auto 0; color:#ffda49; display:flex; align-items:center; justify-content:center; gap:6px; padding:9px }
  @media(max-width:330px) { .controls { flex-wrap:wrap; justify-content:center } .meta { flex-basis:100%; text-align:center } }
`

export function DesktopPipContent({ session }) {
  const { currentTrack, currentIndex, queue, status, streamMuted, mutedByAutoplay, error } = useVibePlayerState()
  if (!session || !currentTrack || currentTrack.social) return null
  const busy = ['playing', 'loading', 'buffering'].includes(status)
  const retry = status === 'error'
  const muted = streamMuted || mutedByAutoplay
  return createPortal(<>
    <style>{pipCss}</style>
    {!session.video && <div className="audio"><Music2 size={16} /> JDLX Vibe</div>}
    <div className="controls" onPointerDown={e => e.stopPropagation()}>
      <div className="meta">
        <strong dir="auto" title={currentTrack.title}>{currentTrack.title}</strong>
        <small dir="auto" title={error || undefined}>{error || currentTrack.artist_name || 'JDLX Vibe'}</small>
      </div>
      <button type="button" aria-label="Previous" disabled={currentIndex < 1}
        onClick={() => vibePlayer.playPrevious()}><SkipBack size={16} /></button>
      <button type="button" className="play" aria-label={retry ? 'Retry' : busy ? 'Pause' : 'Play'}
        onClick={() => retry ? vibePlayer.retryCurrent() : vibePlayer.togglePlayPause()}>
        {retry ? <RotateCcw size={17} /> : busy ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
      </button>
      <button type="button" aria-label="Next" disabled={currentIndex + 1 >= queue.length}
        onClick={() => vibePlayer.playNext()}><SkipForward size={16} /></button>
      <button type="button" aria-label={muted ? 'Unmute' : 'Mute'}
        onClick={() => mutedByAutoplay ? vibePlayer.unmuteAutoplay() : vibePlayer.setStreamMuted(!streamMuted)}>
        {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
      </button>
    </div>
  </>, session.controls)
}
