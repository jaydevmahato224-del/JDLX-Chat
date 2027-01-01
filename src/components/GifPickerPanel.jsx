import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Search, Upload, X } from 'lucide-react'
import toast from 'react-hot-toast'
import {
  GIF_MOOD_CHIPS,
  fetchChatGifAsFile,
  readRecentGifs,
  saveRecentGif,
  searchChatGifs,
} from '../utils/gifHelpers'

const GifPickerPanel = memo(function GifPickerPanel({
  chatToken,
  userId,
  isLight = false,
  disabled = false,
  onSendGifFile,
  onPickDeviceGif,
}) {
  const [query, setQuery] = useState('')
  const [activeChip, setActiveChip] = useState('trending')
  const [items, setItems] = useState([])
  const [recentItems, setRecentItems] = useState(() => readRecentGifs(userId))
  const [configured, setConfigured] = useState(true)
  const [provider, setProvider] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [sendingId, setSendingId] = useState(null)
  const fileInputRef = useRef(null)
  const abortRef = useRef(null)

  useEffect(() => {
    setRecentItems(readRecentGifs(userId))
  }, [userId])

  const loadGifs = useCallback(async (searchText) => {
    if (abortRef.current) abortRef.current.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setLoading(true)
    setError('')
    try {
      const data = await searchChatGifs({
        query: searchText,
        limit: 24,
        token: chatToken,
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      setConfigured(Boolean(data?.configured))
      setProvider(data?.provider || null)
      setItems(Array.isArray(data?.items) ? data.items : [])
      if (data?.error) setError(data.error)
    } catch (err) {
      if (controller.signal.aborted || err?.name === 'AbortError') return
      setError(err?.message || 'GIF search is unavailable right now.')
      setItems([])
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [chatToken])

  useEffect(() => {
    if (activeChip === 'recent' && !query.trim()) {
      setRecentItems(readRecentGifs(userId))
      return undefined
    }
    const effectiveQuery = query.trim() || (GIF_MOOD_CHIPS.find((c) => c.id === activeChip)?.query || '')
    const timer = setTimeout(() => {
      loadGifs(effectiveQuery)
    }, query.trim() ? 320 : 40)
    return () => {
      clearTimeout(timer)
      if (abortRef.current) abortRef.current.abort()
    }
  }, [query, activeChip, loadGifs, userId])

  const handleSelectGif = async (item) => {
    if (disabled || sendingId) return
    setSendingId(item.id)
    try {
      const gifFile = await fetchChatGifAsFile(item, chatToken)
      saveRecentGif(userId, item)
      setRecentItems(readRecentGifs(userId))
      await onSendGifFile?.(gifFile, item)
    } catch (err) {
      toast.error(err?.message || 'Could not send GIF')
    } finally {
      setSendingId(null)
    }
  }

  const handleDeviceFileChange = (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.type !== 'image/gif' && !file.name.toLowerCase().endsWith('.gif')) {
      toast.error('Please choose an animated .gif file')
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error('GIF size must be 10 MB or smaller')
      return
    }
    onPickDeviceGif?.(file)
  }

  const showingRecent = activeChip === 'recent' && !query.trim()
  const displayItems = showingRecent ? recentItems : items

  return (
    <div className="space-y-2.5">
      {/* Search + Upload GIF from device */}
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1 min-w-0">
          <Search className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none ${isLight ? 'text-slate-400' : 'text-zinc-500'}`} />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              if (e.target.value.trim() && activeChip === 'recent') setActiveChip('trending')
            }}
            placeholder="Search animated GIFs…"
            aria-label="Search animated GIFs"
            className={`w-full h-9 rounded-xl border pl-8 pr-7 text-xs font-medium focus:outline-none transition-colors ${
              isLight
                ? 'bg-slate-100 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-amber-500'
                : 'bg-[#0f1114] border-white/10 text-zinc-100 placeholder:text-zinc-500 focus:border-amber-400/60'
            }`}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear GIF search"
              className={`absolute right-2 top-1/2 -translate-y-1/2 p-0.5 cursor-pointer ${isLight ? 'text-slate-400 hover:text-slate-700' : 'text-zinc-500 hover:text-white'}`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/gif,.gif"
          onChange={handleDeviceFileChange}
          className="hidden"
        />
        <button
          type="button"
          disabled={disabled}
          onClick={() => fileInputRef.current?.click()}
          title="Send GIF from your device"
          aria-label="Send GIF from your device"
          className={`h-9 shrink-0 inline-flex items-center gap-1 rounded-xl border px-2.5 text-[11px] font-bold transition cursor-pointer disabled:opacity-50 ${
            isLight
              ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
              : 'border-amber-400/35 bg-amber-400/15 text-amber-300 hover:bg-amber-400/25'
          }`}
        >
          <Upload className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Device</span>
        </button>
      </div>

      {/* Category chips */}
      <div className="flex items-center gap-1 overflow-x-auto custom-scrollbar pb-0.5 touch-scroll">
        {GIF_MOOD_CHIPS.map((chip) => {
          const active = !query.trim() && activeChip === chip.id
          return (
            <button
              key={chip.id}
              type="button"
              onClick={() => {
                setQuery('')
                setActiveChip(chip.id)
              }}
              className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer ${
                active
                  ? 'bg-[#facc15] text-[#09090b] shadow-xs'
                  : isLight
                    ? 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    : 'bg-white/[0.06] text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.1]'
              }`}
            >
              {chip.label}
            </button>
          )
        })}
      </div>

      {/* Content Grid */}
      <div className="max-h-56 overflow-y-auto custom-scrollbar pr-0.5">
        {!showingRecent && loading ? (
          <div className="grid grid-cols-2 gap-1.5">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className={`h-24 rounded-xl animate-pulse ${isLight ? 'bg-slate-200/80' : 'bg-white/[0.07]'}`}
              />
            ))}
          </div>
        ) : !showingRecent && !configured ? (
          <div className={`rounded-2xl border p-4 text-center space-y-2.5 ${
            isLight ? 'border-slate-200 bg-slate-50 text-slate-700' : 'border-white/10 bg-[#101216] text-zinc-300'
          }`}>
            <p className="text-xs font-bold">Live GIF search needs a provider key</p>
            <p className={`text-[11px] leading-relaxed ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              You can send any animated <strong>.gif</strong> straight from your phone or computer right now.
            </p>
            <button
              type="button"
              disabled={disabled}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#facc15] px-3.5 py-2 text-xs font-black text-[#09090b] hover:bg-amber-300 cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              Choose GIF from device
            </button>
          </div>
        ) : displayItems.length === 0 ? (
          <div className={`rounded-2xl border py-6 px-4 text-center space-y-2 ${
            isLight ? 'border-slate-200 bg-slate-50 text-slate-500' : 'border-white/10 bg-[#101216] text-zinc-400'
          }`}>
            <p className="text-xs font-bold">
              {showingRecent ? 'No recent GIFs yet' : (error || 'No GIFs found for this search')}
            </p>
            <p className="text-[11px]">
              {showingRecent ? 'GIFs you send will appear here for quick access.' : 'Try another keyword or upload a GIF from your device.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            {displayItems.map((item) => {
              const isSending = sendingId === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={disabled || Boolean(sendingId)}
                  onClick={() => handleSelectGif(item)}
                  aria-label={`Send GIF ${item.title}`}
                  className={`relative h-24 rounded-xl overflow-hidden border transition cursor-pointer group focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    isLight ? 'border-slate-200 bg-slate-100' : 'border-white/10 bg-zinc-900'
                  } ${isSending ? 'opacity-80' : 'hover:border-amber-400/70 active:scale-[0.98]'}`}
                >
                  <img
                    src={item.preview_url || item.url}
                    alt={item.title || 'Animated GIF'}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                  />
                  {isSending && (
                    <span className="absolute inset-0 flex items-center justify-center bg-black/55">
                      <Loader2 className="w-5 h-5 animate-spin text-[#facc15]" />
                    </span>
                  )}
                  <span className="absolute bottom-1 left-1 rounded px-1.5 py-0.5 bg-black/65 text-[9px] font-black tracking-wide text-white uppercase">
                    GIF
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Provider Attribution */}
      {!showingRecent && provider && displayItems.length > 0 && (
        <p className={`text-right text-[10px] font-semibold ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
          Powered by {provider === 'giphy' ? 'GIPHY' : 'Tenor'}
        </p>
      )}
    </div>
  )
})

export default GifPickerPanel
