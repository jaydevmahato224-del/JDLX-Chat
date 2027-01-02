import { useEffect, useRef, useState } from 'react'
import { Clock3, Compass, Flame, Headphones, History, House, Infinity as InfinityIcon, Loader2, Play, Search, Trash2, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { registerNativeBackHandler } from '../utils/nativeBackHandler'
import VibeArtwork from './VibeArtwork'
import { clearVibePlays, removeVibeSearch, saveVibeSearch } from './vibeHistory'

const sections = [
  ['home', 'Home', House],
  ['explore', 'Explore', Compass],
  ['audio', 'Audio', Headphones],
  ['recent', 'Recently played', Clock3],
  ['most', 'Most played', Flame],
]

export function LibraryNav({ section, select, youtubeOnly }) {
  return <nav className="vd-library-nav" aria-label="Music library">
    {sections.filter(([id]) => !youtubeOnly || id !== 'audio').map(([id, label, Icon]) => (
      <button key={id} type="button" aria-pressed={section === id}
        onClick={event => {
          select(id)
          event.currentTarget.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
        }}>
        <Icon size={17} aria-hidden="true" />{label}
      </button>
    ))}
  </nav>
}

export function SearchBox({ uid, input, query, search, enabled, searching, searches, ready, recall }) {
  const ref = useRef(null)
  const wrapRef = useRef(null)
  const pointerDownInside = useRef(false)
  const [open, setOpen] = useState(false)
  const pending = useRef('')
  const visible = open && enabled

  // A settled result, an explicit submission or choosing a result commits the
  // search. Never store every keystroke, or reinsert a deleted entry on render.
  useEffect(() => {
    if (!ready || !enabled || !query || input.trim() !== query || pending.current !== query) return
    const timer = setTimeout(() => {
      if (pending.current === query) {
        pending.current = ''
        saveVibeSearch(uid, query)
      }
    }, 1250)
    return () => clearTimeout(timer)
  }, [enabled, ready, uid, query, input])

  useEffect(() => {
    if (!enabled) {
      setOpen(false)
      return
    }
    const focusSearch = event => {
      if (event.key !== '/' || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented ||
          event.target.closest?.('input,textarea,select,[contenteditable=true]') ||
          document.querySelector('[role="dialog"][aria-modal="true"]')) return
      event.preventDefault()
      ref.current?.focus()
    }
    window.addEventListener('keydown', focusSearch)
    return () => window.removeEventListener('keydown', focusSearch)
  }, [enabled])

  useEffect(() => {
    if (!visible) {
      pointerDownInside.current = false
      return
    }
    let resetTimer = null
    const close = () => { setOpen(false); return true }
    const escape = e => {
      if (e.key === 'Escape') {
        e.preventDefault()
        close()
      }
    }
    const onPointerDown = event => {
      if (!wrapRef.current?.contains(event.target)) setOpen(false)
    }
    const onPointerEnd = () => {
      if (resetTimer) clearTimeout(resetTimer)
      resetTimer = setTimeout(() => {
        resetTimer = null
        pointerDownInside.current = false
      }, 0)
    }
    const onFocusIn = event => {
      if (!wrapRef.current?.contains(event.target)) setOpen(false)
    }
    window.addEventListener('keydown', escape)
    window.addEventListener('pointerup', onPointerEnd, true)
    window.addEventListener('pointercancel', onPointerEnd, true)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('focusin', onFocusIn, true)
    const unsubscribe = registerNativeBackHandler(close)
    return () => {
      if (resetTimer) clearTimeout(resetTimer)
      window.removeEventListener('keydown', escape)
      window.removeEventListener('pointerup', onPointerEnd, true)
      window.removeEventListener('pointercancel', onPointerEnd, true)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('focusin', onFocusIn, true)
      unsubscribe()
    }
  }, [visible])

  const remove = term => {
    pending.current = ''
    if (!removeVibeSearch(uid, term)) toast.error('Could not update search history on this device.')
  }
  const change = text => {
    pending.current = text.trim()
    search(text)
    setOpen(!text && searches.length > 0)
  }
  const commit = () => {
    if (pending.current && pending.current === input.trim()) {
      saveVibeSearch(uid, pending.current)
      pending.current = ''
    }
  }
  const openFromInput = () => {
    if (!input && searches.length) setOpen(true)
  }
  return <div className="vd-search-wrap" ref={wrapRef} data-open={visible}
    onPointerDownCapture={() => { if (visible) pointerDownInside.current = true }}>
    <div className="vd-search" data-active={Boolean(input)}
      onClick={event => {
        if (!event.target.closest?.('button')) ref.current?.focus()
      }}>
      {searching
        ? <Loader2 size={17} className="jdlx-vibe-spin vd-search-spin" aria-hidden="true" />
        : <Search size={17} aria-hidden="true" />}
      <input type="search" value={input} ref={ref} maxLength={80} autoComplete="off"
        onChange={event => change(event.target.value)} placeholder="Songs, artists or moods"
        onClick={openFromInput}
        onFocus={openFromInput}
        onBlur={event => {
          if (ready && query === input.trim()) commit()
          if (!pointerDownInside.current && !wrapRef.current?.contains(event.relatedTarget)) {
            setOpen(false)
          }
        }}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            commit()
            setOpen(false)
            ref.current.blur()
          }
        }}
        aria-label="Search music tracks, artists or tags" />
      {input ? <button type="button" onClick={() => { change(''); ref.current?.focus() }} aria-label="Clear search">
        <X size={16} /></button> : <kbd aria-hidden="true">/</kbd>}
      <button type="button" className="vd-search-toggle" title="Search history" aria-label="Search history"
        aria-expanded={visible} onClick={() => setOpen(value => !value)}>
        <History size={18} aria-hidden="true" />
      </button>
    </div>
    {visible && <section className="vd-search-log" aria-label="Search history">
      <div className="vd-log-title">
        <strong>Search history</strong>
        {searches.length > 0 && <button type="button" onClick={() => remove()} aria-label="Clear search history">Clear all</button>}
        <button type="button" aria-label="Close search history" onClick={() => setOpen(false)}><X size={17} /></button>
      </div>
      {searches.length ? <div className="vd-terms">
        {searches.map(term => <div className="vd-term" key={term}>
          <button type="button" onClick={() => {
            pending.current = ''
            saveVibeSearch(uid, term)
            recall(term)
            setOpen(false)
          }} aria-label={'Search again for ' + term} title={term}>
            <Clock3 size={14} aria-hidden="true" /><span dir="auto">{term}</span>
          </button>
          <button type="button" aria-label={'Remove search ' + term} onClick={() => remove(term)}><X size={14} /></button>
        </div>)}
      </div> : <p>Your recent searches will appear here on this device.</p>}
    </section>}
  </div>
}

export function LibraryBanner({ uid, section, hasHistory, tracks, playAll, explore, loading, error }) {
  const [confirm, setConfirm] = useState(false)
  const recent = section === 'recent'
  const Icon = recent ? Clock3 : Flame
  const empty = !tracks.length && !loading && !error
  const clear = () => {
    if (!clearVibePlays(uid)) toast.error('Could not clear listening history on this device.')
    setConfirm(false)
  }
  useEffect(() => {
    if (confirm) return registerNativeBackHandler(() => { setConfirm(false); return true })
  }, [confirm])
  return <div className="vd-library-banner" data-section={section}>
    <div className="vd-album-stack" aria-hidden="true">
      {tracks.length ? tracks.slice(0, 3).map(track =>
        <VibeArtwork key={track.id} src={track.cover_url} title={track.title} size="mini" />) : <Icon size={30} />}
    </div>
    <div className="vd-library-copy">
      <h2>{recent ? 'Recently played' : 'Most played'}</h2>
      <p>{empty ? (hasHistory ? 'These songs are currently unavailable.' : 'Play a song to start your listening history on this device.')
        : recent ? 'Your latest listens on this device.' : 'The songs you keep coming back to.'}</p>
    </div>
    <div className="vd-library-actions">
      {empty && <button type="button" className="vd-primary" onClick={explore}>Explore music</button>}
      {playAll && tracks.length > 0 &&
        <button type="button" className="vd-primary" onClick={playAll}><Play size={15} fill="currentColor" />Play all</button>}
      {hasHistory && <button type="button" className="vd-spot-icon" aria-expanded={confirm}
        title="Clear listening history" aria-label="Clear listening history" onClick={() => setConfirm(!confirm)}><Trash2 size={16} /></button>}
    </div>
    {confirm && hasHistory && <div className="vd-library-confirm" role="group" aria-label="Confirm history removal">
      <span>Clear listening history and reset Home suggestions on this device?</span>
      <button type="button" onClick={() => setConfirm(false)}>Cancel</button>
      <button type="button" onClick={clear}>Clear history</button>
    </div>}
  </div>
}

export function AudioBanner({ tracks, playAll, explore, loading, error }) {
  const empty = !tracks.length && !loading && !error
  return <div className="vd-library-banner" data-section="audio">
    <div className="vd-album-stack" aria-hidden="true">
      {tracks.length ? tracks.slice(0, 3).map(track =>
        <VibeArtwork key={track.id} src={track.cover_url} title={track.title} size="mini" />) : <Headphones size={30} />}
    </div>
    <div className="vd-library-copy">
      <h2>Audio music</h2>
      <p>{empty
        ? 'No audio-only tracks are published yet. Songs without video will appear here once added.'
        : 'Audio only — no video. Keeps playing in the background and while you chat.'}</p>
    </div>
    <div className="vd-library-actions">
      {empty && <button type="button" className="vd-primary" onClick={explore}>Explore all</button>}
      {playAll && tracks.length > 0 &&
        <button type="button" className="vd-primary" onClick={playAll}><Play size={15} fill="currentColor" />Play all</button>}
    </div>
  </div>
}

export function NonstopBanner({ tracks, playAll, explore, loading, error }) {
  const empty = !tracks.length && !loading && !error
  return <div className="vd-library-banner" data-section="nonstop">
    <div className="vd-album-stack" aria-hidden="true">
      {tracks.length ? tracks.slice(0, 3).map(track =>
        <VibeArtwork key={track.id} src={track.cover_url} title={track.title} size="mini" />) : <InfinityIcon size={32} />}
    </div>
    <div className="vd-library-copy">
      <h2>Nonstop &amp; Mixes</h2>
      <p>{empty
        ? 'No mixes over 15 minutes are published yet. Long jukeboxes and mashups will appear here automatically.'
        : 'Long-form mixes, jukeboxes & mashups over 15 minutes — sit back and enjoy nonstop.'}</p>
    </div>
    <div className="vd-library-actions">
      {empty && <button type="button" className="vd-primary" onClick={explore}>Explore songs</button>}
      {playAll && tracks.length > 0 &&
        <button type="button" className="vd-primary" onClick={playAll}><Play size={15} fill="currentColor" />Play all</button>}
    </div>
  </div>
}
