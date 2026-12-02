export const STATUS_GRADIENTS = [
  {
    key: 'amber_gold',
    label: 'Gold Dusk',
    className: 'bg-gradient-to-br from-[#3b2905] via-[#1c1607] to-[#09090b] text-amber-100',
    swatchClass: 'bg-gradient-to-br from-amber-500 to-amber-900',
  },
  {
    key: 'obsidian',
    label: 'Obsidian',
    className: 'bg-gradient-to-br from-zinc-800 via-zinc-900 to-black text-white',
    swatchClass: 'bg-gradient-to-br from-zinc-600 to-zinc-950',
  },
  {
    key: 'emerald',
    label: 'Emerald',
    className: 'bg-gradient-to-br from-emerald-700 via-teal-900 to-zinc-950 text-emerald-50',
    swatchClass: 'bg-gradient-to-br from-emerald-500 to-teal-900',
  },
  {
    key: 'indigo',
    label: 'Midnight',
    className: 'bg-gradient-to-br from-indigo-600 via-violet-900 to-slate-950 text-indigo-50',
    swatchClass: 'bg-gradient-to-br from-indigo-500 to-violet-900',
  },
  {
    key: 'sunset',
    label: 'Sunset',
    className: 'bg-gradient-to-br from-orange-600 via-rose-800 to-stone-950 text-orange-50',
    swatchClass: 'bg-gradient-to-br from-orange-500 to-rose-800',
  },
  {
    key: 'crimson',
    label: 'Velvet',
    className: 'bg-gradient-to-br from-rose-700 via-fuchsia-950 to-zinc-950 text-rose-50',
    swatchClass: 'bg-gradient-to-br from-rose-500 to-fuchsia-900',
  },
]

export const STATUS_FONTS = [
  { key: 'sans', label: 'Clean', className: 'font-sans font-bold' },
  { key: 'serif', label: 'Classic', className: 'font-serif font-semibold' },
  { key: 'bold', label: 'Bold', className: 'font-sans font-black tracking-tight' },
  { key: 'mono', label: 'Typewriter', className: 'font-mono font-semibold' },
]

export function getStatusGradientClass(key) {
  return (STATUS_GRADIENTS.find((g) => g.key === key) || STATUS_GRADIENTS[0]).className
}

export function getStatusFontClass(key) {
  return (STATUS_FONTS.find((f) => f.key === key) || STATUS_FONTS[0]).className
}

export function formatStatusRelativeTime(isoString) {
  if (!isoString) return 'Just now'
  try {
    const dt = new Date(isoString)
    if (Number.isNaN(dt.getTime())) return 'Just now'
    const diffSec = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000))
    if (diffSec < 60) return 'Just now'
    const mins = Math.floor(diffSec / 60)
    if (mins < 60) return `${mins}m ago`
    const hrs = Math.floor(mins / 60)
    if (hrs < 24) return `${hrs}h ago`
    return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return 'Just now'
  }
}
