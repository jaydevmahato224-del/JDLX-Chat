import { memo, useLayoutEffect, useRef, useState } from 'react'

function Layer({ background, photo, outgoing = false }) {
  return (
    <div aria-hidden="true" className={`pointer-events-none absolute inset-0 overflow-hidden ${background} ${outgoing ? 'wallpaper-fade-out' : ''}`}>
      {photo && (
        <>
          <img
            alt="" draggable={false} src={photo.image}
            className="size-full select-none object-cover"
            style={{
              objectPosition: `${photo.x}% ${photo.y}%`,
              filter: photo.blur ? 'blur(8px)' : undefined,
              transform: photo.blur ? 'scale(1.1)' : undefined,
              transition: 'filter 180ms ease, transform 180ms ease',
            }}
          />
          <div className="absolute inset-0 bg-black" style={{ opacity: photo.dim / 100 }} />
        </>
      )}
    </div>
  )
}

// The photo stays still while the message list scrolls. Only backgrounds
// crossfade, never the scroll container, message elements or their handlers.
export default memo(function ChatWallpaper({ background, photo }) {
  const previous = useRef(null)
  const [outgoing, setOutgoing] = useState(null)
  const sequence = useRef(0)
  useLayoutEffect(() => {
    const last = previous.current
    previous.current = { background, photo }
    if (!last || (last.background === background && last.photo?.image === photo?.image)) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    setOutgoing({ ...last, key: ++sequence.current })
  }, [background, photo])
  useLayoutEffect(() => {
    if (!outgoing) return
    const timer = setTimeout(() => setOutgoing(null), 320)
    return () => clearTimeout(timer)
  }, [outgoing])
  return (
    <>
      <Layer background={background} photo={photo} />
      {outgoing && <Layer key={outgoing.key} background={outgoing.background} photo={outgoing.photo} outgoing />}
    </>
  )
})
