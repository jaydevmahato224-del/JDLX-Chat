import { useEffect, useRef, useState } from 'react'
import { Crop, Pause, Play, RotateCcw, Scissors } from 'lucide-react'
import { formatClipTime, moveClip, statusCrop, STATUS_VIDEO_MAX_SECONDS, STATUS_VIDEO_TARGET_BYTES } from '../utils/statusVideo'
import { probeVideoDurationSeconds } from '../utils/videoTrimCompress'
import { formatMediaByteSize } from '../utils/imageCompression'

const ratios = [[0, 'Original'], [9 / 16, '9:16'], [1, '1:1'], [16 / 9, '16:9']]

function Filmstrip({ src, duration }) {
  const canvas = useRef(null)
  useEffect(() => {
    const ctx = canvas.current.getContext('2d')
    if (!ctx) return
    const v = document.createElement('video')
    let i = 0
    v.muted = true
    v.playsInline = true
    v.preload = 'auto'
    const seek = () => { v.currentTime = duration * (i + 0.5) / 8 }
    v.onloadedmetadata = seek
    v.onseeked = () => {
      const side = Math.min(v.videoWidth, v.videoHeight)
      if (!side) return
      ctx.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, i * 96, 0, 96, 96)
      if (++i < 8) seek()
      else v.removeAttribute('src')
    }
    v.src = src
    return () => {
      v.onloadedmetadata = v.onseeked = null
      v.removeAttribute('src')
      v.load()
    }
  }, [src, duration])
  return <canvas ref={canvas} width={768} height={96} aria-hidden className="absolute inset-0 w-full h-full bg-zinc-700" />
}

export default function StatusVideoEditor({ src, file, clip, onClip, crop, onCrop, onChangeFile }) {
  const video = useRef(null)
  const drag = useRef(null)
  const pan = useRef(null)
  const [duration, setDuration] = useState(0)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState(false)
  const range = clip || { start: 0, end: duration }
  const rect = statusCrop(size.width, size.height, crop) || { left: 0, top: 0, ...size }
  const ratio = rect.width / rect.height || 1
  const canPan = rect.width < size.width || rect.height < size.height
  const willProcess = clip || crop.ratio || file.size > STATUS_VIDEO_TARGET_BYTES

  useEffect(() => {
    let active = true
    if (!duration) {
      probeVideoDurationSeconds(file).then((seconds) => {
        if (active && seconds > 0) setDuration(seconds)
      })
    }
    return () => { active = false }
  }, [file, duration])

  function seek(value) {
    const v = video.current
    v.pause()
    const t = Math.min(Math.max(0, value), Math.max(0, duration - 0.01))
    v.currentTime = t
    setTime(t)
  }
  function play() {
    const v = video.current
    if (!v.paused) return v.pause()
    if (v.currentTime < range.start || v.currentTime >= range.end - 0.06) seek(range.start)
    v.play().catch((err) => { if (err.name !== 'AbortError') setError(true) })
  }
  function applyTrim(edge, value, initial = range) {
    const next = moveClip(initial, edge, value, duration)
    onClip(next.start === 0 && next.end === duration ? null : next)
    seek(edge === 'end' ? next.end - 0.04 : next.start)
  }
  function timelineMove(e) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const delta = (e.clientX - d.x) / d.width * duration
    if (d.edge === 'seek') {
      seek(Math.max(range.start, Math.min(range.end, d.value + delta)))
    } else if (delta) {
      applyTrim(d.edge, d.value + delta, d.range)
    }
  }
  function timelineDown(e) {
    const bounds = e.currentTarget.getBoundingClientRect()
    const value = (e.clientX - bounds.left) / bounds.width * duration
    const edge = e.target.closest('[data-edge]')?.dataset.edge ||
      (clip && value >= range.start && value <= range.end ? 'move' : 'seek')
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = {
      edge, id: e.pointerId, x: e.clientX, width: bounds.width, range,
      value: edge === 'seek' ? value : edge === 'end' ? range.end : range.start,
    }
    seek(Math.max(range.start, Math.min(range.end, value)))
  }
  function handleKey(e, edge) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    applyTrim(edge, range[edge] + (e.key === 'ArrowRight' ? 0.1 : -0.1))
  }
  function handlePan(e) {
    const p = pan.current
    if (!p || p.id !== e.pointerId || !canPan) return
    const dx = (size.width - rect.width) * e.currentTarget.clientWidth / rect.width
    const dy = (size.height - rect.height) * e.currentTarget.clientHeight / rect.height
    const clamp = (n) => Math.min(1, Math.max(0, n))
    onCrop({ ratio: crop.ratio, x: dx ? clamp(p.x - (e.clientX - p.left) / dx) : 0.5,
      y: dy ? clamp(p.y - (e.clientY - p.top) / dy) : 0.5 })
  }

  return (
    <div className="space-y-2.5">
      <div className="relative rounded-2xl bg-black flex items-center justify-center overflow-hidden text-white">
        <div
          className={'relative overflow-hidden ' + (canPan ? 'cursor-grab touch-none active:cursor-grabbing' : '')}
          style={{ width: 'min(100%, ' + ratio * 30 + 'dvh, ' + ratio * 300 + 'px)', aspectRatio: ratio }}
          onPointerDown={(e) => {
            if (!canPan) return
            e.currentTarget.setPointerCapture(e.pointerId)
            pan.current = { id: e.pointerId, left: e.clientX, top: e.clientY, ...crop }
          }}
          onPointerMove={handlePan}
          onLostPointerCapture={() => { pan.current = null }}
        >
          <video ref={video} src={src} playsInline preload="auto" className="absolute max-w-none pointer-events-none"
            style={rect.width ? { width: size.width / rect.width * 100 + '%', height: size.height / rect.height * 100 + '%',
              left: -rect.left / rect.width * 100 + '%', top: -rect.top / rect.height * 100 + '%' } : { width: '100%' }}
            onLoadedMetadata={({ currentTarget: v }) => {
              setSize({ width: v.videoWidth, height: v.videoHeight })
              if (Number.isFinite(v.duration)) setDuration(v.duration)
              if (clip) v.currentTime = clip.start
            }}
            onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => setError(true)}
            onTimeUpdate={({ currentTarget: v }) => {
              setTime(v.currentTime)
              if (!v.paused && clip && v.currentTime >= clip.end) seek(clip.start)
            }}
          />
          {canPan && !playing && <div className="absolute inset-0 border border-white/60 grid grid-cols-3 grid-rows-3 pointer-events-none">
            {Array.from({ length: 9 }, (_, i) => <span key={i} className="border-[0.5px] border-white/25" />)}
          </div>}
        </div>
        <button type="button" onClick={onChangeFile} className="absolute top-2 right-2 px-3 py-2 rounded-full text-xs font-bold bg-black/65">Change</button>
        <button type="button" onClick={play} aria-label={playing ? 'Pause preview' : 'Play selected clip'}
          className="absolute bottom-2 left-2 flex items-center gap-2 rounded-full px-3 h-10 bg-black/65 text-xs font-bold tabular-nums">
          {playing ? <Pause size={17} /> : <Play size={17} fill="currentColor" />}
          {formatClipTime(Math.max(0, time - range.start))} / {formatClipTime(range.end - range.start)}
        </button>
      </div>
      {error && <p className="text-xs text-rose-500">Can’t preview this video. Try a different file.</p>}
      <div className="flex items-center justify-between gap-1 text-xs">
        <Crop size={16} className="shrink-0 opacity-65" aria-label="Crop" />
        {ratios.map(([value, label]) => (
          <button key={label} type="button" aria-pressed={crop.ratio === value}
            className={'min-h-9 px-2 sm:px-3 rounded-xl font-bold ' + (crop.ratio === value ? 'bg-amber-400 text-black' : 'bg-zinc-500/10')}
            onClick={() => onCrop({ ratio: value, x: 0.5, y: 0.5 })}>{label}</button>
        ))}
        <button type="button" aria-label="Reset video edits" title="Reset video edits" className="p-2 disabled:opacity-30"
          disabled={!clip && !crop.ratio} onClick={() => { onClip(null); onCrop({ ratio: 0 }); seek(0) }}>
          <RotateCcw size={16} />
        </button>
      </div>
      {canPan && <p className="text-center text-xs opacity-75">Drag the video to reposition it</p>}
      {duration > 1 && <div className="space-y-1.5" role="group" aria-label="Trim status video">
        <div className="flex justify-between items-center gap-2 text-xs font-semibold tabular-nums">
          <span className="flex items-center gap-1.5"><Scissors size={15} />{formatClipTime(range.start)} – {formatClipTime(range.end)}</span>
          {clip ? <button type="button" onClick={() => { onClip(null); seek(0) }} className="px-2 py-1 underline">Use full video</button>
            : duration > STATUS_VIDEO_MAX_SECONDS ? <button type="button" onClick={() => applyTrim('end', STATUS_VIDEO_MAX_SECONDS)} className="px-2 py-1 underline">Select 60s</button>
              : <span className="opacity-70">{formatMediaByteSize(file.size)}</span>}
        </div>
        <div className="px-4">
          <div className="relative h-12 select-none touch-none cursor-ew-resize" onPointerDown={timelineDown}
            onPointerMove={timelineMove} onLostPointerCapture={() => { drag.current = null }}>
            <Filmstrip src={src} duration={duration} />
            <div className="absolute inset-0 overflow-hidden pointer-events-none">
              <div className="absolute inset-y-0 border-y-[3px] border-amber-400 shadow-[0_0_0_100vw_rgba(0,0,0,0.62)]"
                style={{ left: range.start / duration * 100 + '%', right: (1 - range.end / duration) * 100 + '%' }} />
              <span className="absolute inset-y-1 w-0.5 bg-white shadow-[0_0_3px_black]" style={{ left: time / duration * 100 + '%' }} />
            </div>
            {['start','end'].map((edge) => (
              <div key={edge} data-edge={edge} role="slider" aria-label={edge === 'start' ? 'Trim start' : 'Trim end'}
                aria-valuemin={edge === 'start' ? 0 : range.start + 1} aria-valuemax={edge === 'end' ? duration : range.end - 1}
                aria-valuenow={range[edge]} aria-valuetext={formatClipTime(range[edge])} tabIndex={0}
                onKeyDown={(e) => handleKey(e, edge)}
                className={'absolute top-0 h-full flex items-center justify-center w-8 ' + (edge === 'start' ? '-translate-x-3/4' : '-translate-x-1/4')}
                style={{ left: range[edge] / duration * 100 + '%' }}>
                <span className={'grid place-items-center bg-amber-400 w-4 h-full ' + (edge === 'start' ? 'rounded-l-lg' : 'rounded-r-lg')}>
                  <span className="w-1 h-5 rounded-full bg-black/80" />
                </span>
              </div>
            ))}
          </div>
        </div>
        <p className="text-center text-[11px] opacity-75">{clip ? 'Drag the selected clip to move it' : 'Drag the yellow handles to trim'}
          {' · '}{willProcess ? 'Fits within 15 MB' : 'Original quality'}</p>
      </div>}
    </div>
  )
}
