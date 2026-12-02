import { memo, useEffect, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'

const VoiceNotePlayer = memo(function VoiceNotePlayer({ audioUrl, isUser, isLight, seedId }) {
  const [isPlaying, setIsPlaying] = useState(false)
  const [duration, setDuration] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [isScrubbing, setIsScrubbing] = useState(false)
  const [scrubPercent, setScrubPercent] = useState(null)
  const audioRef = useRef(null)
  const waveformRef = useRef(null)

  const bars = useRef(null)
  if (!bars.current) {
    let hash = 0
    const str = String(seedId || audioUrl || 'jdlx-audio')
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash) + str.charCodeAt(i)
      hash |= 0
    }
    const generated = []
    const barCount = 32
    for (let i = 0; i < barCount; i++) {
      const wave1 = Math.sin(hash * 0.1 + i * 0.45)
      const wave2 = Math.sin(hash * 0.05 + i * 0.9) * 0.5
      const wave3 = Math.cos(i * 1.618) * 0.25
      const normalized = Math.abs(wave1 + wave2 + wave3) / 1.75
      const height = Math.round(Math.max(18, Math.min(100, normalized * 100)))
      generated.push(height)
    }
    bars.current = generated
  }

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return

    const handleLoadedMetadata = () => {
      if (audio.duration && !isNaN(audio.duration) && isFinite(audio.duration)) {
        setDuration(audio.duration)
      } else if (!isFinite(audio.duration) || audio.duration === Infinity) {
        audio.currentTime = 1e101
        audio.ontimeupdate = () => {
          audio.ontimeupdate = null
          if (isFinite(audio.duration)) {
            setDuration(audio.duration)
          }
          audio.currentTime = 0
        }
      }
    }

    const handleTimeUpdate = () => {
      if (!isScrubbing) {
        setCurrentTime(audio.currentTime)
      }
    }

    const handleEnded = () => {
      setIsPlaying(false)
      setCurrentTime(0)
      audio.currentTime = 0
    }

    audio.addEventListener('loadedmetadata', handleLoadedMetadata)
    audio.addEventListener('timeupdate', handleTimeUpdate)
    audio.addEventListener('ended', handleEnded)

    return () => {
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata)
      audio.removeEventListener('timeupdate', handleTimeUpdate)
      audio.removeEventListener('ended', handleEnded)
    }
  }, [audioUrl, isScrubbing])

  const togglePlay = () => {
    const audio = audioRef.current
    if (!audio) return
    if (isPlaying) {
      audio.pause()
      setIsPlaying(false)
    } else {
      audio.play().then(() => {
        setIsPlaying(true)
      }).catch((e) => {
        console.warn('Playback error:', e)
      })
    }
  }

  const cycleSpeed = (e) => {
    e.stopPropagation()
    const rates = [1, 1.5, 2]
    const nextIdx = (rates.indexOf(playbackRate) + 1) % rates.length
    const nextRate = rates[nextIdx]
    setPlaybackRate(nextRate)
    if (audioRef.current) {
      audioRef.current.playbackRate = nextRate
    }
  }

  const updateScrub = (e) => {
    if (!waveformRef.current || !audioRef.current) return
    const rect = waveformRef.current.getBoundingClientRect()
    const clickX = e.clientX - rect.left
    const percent = Math.max(0, Math.min(1, clickX / rect.width))
    setScrubPercent(percent)
    const total = duration || audioRef.current.duration || 0
    const targetTime = percent * total
    if (!isNaN(targetTime) && isFinite(targetTime)) {
      audioRef.current.currentTime = targetTime
      setCurrentTime(targetTime)
    }
  }

  const handlePointerDown = (e) => {
    setIsScrubbing(true)
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {}
    updateScrub(e)
  }

  const handlePointerMove = (e) => {
    if (isScrubbing) {
      updateScrub(e)
    }
  }

  const handlePointerUp = (e) => {
    if (isScrubbing) {
      setIsScrubbing(false)
      setScrubPercent(null)
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {}
    }
  }

  const formatSeconds = (sec) => {
    if (!sec || isNaN(sec) || !isFinite(sec)) return '0:00'
    const mins = Math.floor(sec / 60)
    const secs = Math.floor(sec % 60)
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`
  }

  const activePercent = isScrubbing && scrubPercent !== null
    ? scrubPercent
    : (duration > 0 ? currentTime / duration : 0)

  return (
    <div className="w-64 sm:w-72 max-w-full my-1.5 select-none">
      <audio ref={audioRef} src={audioUrl} preload="metadata" />

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={togglePlay}
          className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 shadow-lg active:scale-90 hover:scale-105 transition-all cursor-pointer ${
            isUser
              ? 'bg-[#09090b] text-[#facc15] hover:bg-[#18181b] shadow-black/20'
              : isLight
                ? 'bg-gradient-to-tr from-amber-500 to-amber-600 text-white shadow-amber-500/25 hover:brightness-105'
                : 'bg-gradient-to-tr from-[#facc15] to-[#eab308] text-[#09090b] shadow-yellow-500/20 hover:brightness-105'
          }`}
          title={isPlaying ? 'Pause voice note' : 'Play voice note'}
          aria-label={isPlaying ? 'Pause voice note' : 'Play voice note'}
        >
          {isPlaying ? (
            <Pause className="w-4 h-4 fill-current" />
          ) : (
            <Play className="w-4 h-4 fill-current ml-0.5" />
          )}
        </button>

        <div className="flex-1 flex flex-col justify-center min-w-0">
          <div
            ref={waveformRef}
            onTouchStart={(e) => e.stopPropagation()}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="flex items-center gap-[2.5px] h-7 cursor-pointer py-1 group touch-none"
            title="Drag or click to seek"
          >
            {bars.current.map((height, i) => {
              const barPercent = (i + 0.5) / bars.current.length
              const isPlayed = barPercent <= activePercent
              const isHead = isPlaying && Math.abs(barPercent - activePercent) <= (1.2 / bars.current.length)

              return (
                <div
                  key={i}
                  style={{ height: `${height}%` }}
                  className={`flex-1 rounded-full transition-all duration-100 min-w-[2px] ${
                    isPlayed
                      ? isUser
                        ? 'bg-[#09090b] shadow-xs'
                        : isLight
                          ? 'bg-amber-600 shadow-xs'
                          : 'bg-[#facc15] shadow-xs'
                      : isUser
                        ? 'bg-black/20 group-hover:bg-black/35'
                        : isLight
                          ? 'bg-slate-300 group-hover:bg-slate-400'
                          : 'bg-zinc-700/80 group-hover:bg-zinc-600'
                  } ${isHead ? 'scale-y-125 brightness-125' : isPlaying && isPlayed ? 'brightness-110' : ''}`}
                />
              )
            })}
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono leading-none mt-1">
            <span className={
              isUser
                ? 'text-[#09090b]/80 font-bold'
                : isLight
                  ? 'text-slate-600 font-semibold'
                  : 'text-zinc-400 font-semibold'
            }>
              {isPlaying || isScrubbing
                ? formatSeconds(currentTime)
                : (duration > 0 ? formatSeconds(duration) : 'Voice note')}
            </span>

            <button
              type="button"
              onTouchStart={(e) => e.stopPropagation()}
              onClick={cycleSpeed}
              title="Change playback speed"
              className={`px-2 py-0.5 rounded-full text-[10px] font-black transition-all active:scale-95 cursor-pointer shadow-xs ${
                playbackRate > 1
                  ? isUser
                    ? 'bg-black text-[#facc15]'
                    : 'bg-[#facc15] text-[#09090b]'
                  : isUser
                    ? 'bg-black/15 text-[#09090b] hover:bg-black/25'
                    : isLight
                      ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      : 'bg-[#27272a] text-zinc-300 hover:bg-[#3f3f46]'
              }`}
            >
              {playbackRate}x
            </button>
          </div>
        </div>
      </div>
    </div>
  )
})

export default VoiceNotePlayer
