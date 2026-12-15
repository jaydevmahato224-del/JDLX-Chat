import { useStatusUpload } from '../store/statusUpload'

const labels = { preparing: 'Preparing video', uploading: 'Uploading status', posting: 'Posting status', done: 'Status posted' }

export default function StatusUploadRing({ compact = false }) {
  const { phase, progress } = useStatusUpload()
  if (!labels[phase]) return null
  const done = phase === 'done'
  return (
    <span role="progressbar" aria-label={labels[phase]} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={progress} className="pointer-events-none absolute inset-0 grid place-items-center rounded-full bg-black/20">
      <span aria-hidden className={'absolute -inset-[3px] rounded-full border-[3px] shadow-sm ' + (done
        ? 'border-emerald-400' : 'motion-safe:animate-spin border-amber-400 border-t-transparent border-r-amber-200')} />
      <span aria-hidden className={'rounded-full bg-black/50 px-1 py-0.5 font-black tabular-nums leading-none text-white drop-shadow ' + (compact ? 'text-[10px]' : 'text-xs')}>
        {progress}%
      </span>
    </span>
  )
}
