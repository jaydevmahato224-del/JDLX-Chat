import { RotateCw } from 'lucide-react'

export default function MessageRetryButton({ onRetry, label = 'Retry message', compact = false }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation()
        onRetry()
      }}
      className={compact
        ? 'inline-flex h-[22px] shrink-0 cursor-pointer items-center justify-center gap-1 rounded-full bg-zinc-900 px-2 text-[10px] leading-[11px] font-semibold text-white ring-1 ring-white/30 hover:bg-zinc-800 active:scale-95'
        : 'inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-zinc-900 px-3 text-xs font-semibold text-white ring-1 ring-white/30 hover:bg-zinc-800 active:scale-95'}
    >
      <RotateCw className={compact ? 'size-3' : 'size-3.5'} /> Retry
    </button>
  )
}
