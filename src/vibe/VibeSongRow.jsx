import { Check, ChevronUp, ListPlus, Loader2, Play, Video } from 'lucide-react'
import { TrackMenu } from './MusicCard'
import VibeArtwork from './VibeArtwork'
import { formatDisplayArtist, formatDurationMs } from './vibeHelpers'

export default function VibeSongRow({
  track, rank, current, playing, busy, room, roomBusy, queued, onQueue, onPlay, historyEntry,
}) {
  const video = track.playback_provider === 'youtube'
  const action = room ? 'Details for' : playing || busy ? 'Open player for' : 'Play'
  return (
    <li className="vh-song" data-current={current}>
      <button className="vh-song-main" type="button" onClick={() => onPlay(track)}
        aria-label={`${action} ${track.title} by ${formatDisplayArtist(track.artist_name)}${video ? ' (video)' : ''}`}>
        {rank && <span className="vh-rank">{String(rank).padStart(2, '0')}</span>}
        <span className="vh-thumb">
          <VibeArtwork size="mini" src={track.cover_url} title={track.title} active={playing} />
          {!room && <span className="vh-thumb-play">
            {busy ? <Loader2 className="jdlx-vibe-spin" size={17} /> : playing
              ? <ChevronUp size={18} /> : <Play size={16} fill="currentColor" />}
          </span>}
        </span>
        <span className="vh-song-info">
          <strong dir="auto" title={track.title}>{track.title}</strong>
          <small dir="auto">{video && <Video size={14} aria-label="Video" />}{formatDisplayArtist(track.artist_name)}</small>
        </span>
        {track.duration_ms > 0 && <span className="vh-runtime">{formatDurationMs(track.duration_ms)}</span>}
      </button>
      {onQueue && <button type="button" className="jdlx-vibe-icon-btn" disabled={queued || roomBusy}
        aria-label={queued ? track.title + ' is in queue' : `Add ${track.title} to ${room ? 'room ' : ''}queue`}
        onClick={() => onQueue(track)}>
        {queued ? <Check size={17} /> : <ListPlus size={19} />}
      </button>}
      <TrackMenu track={track} historyEntry={historyEntry} />
    </li>
  )
}
