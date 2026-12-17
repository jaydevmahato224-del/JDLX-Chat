import { useLayoutEffect, useRef } from 'react'
import { MoodEmoji } from './MoodArt'
import { moodFlightFrames } from '../utils/moodFlight'

export default function MoodFlight({ flight, target, onFinish }) {
  const sprite = useRef(null)
  const { rect, mood } = flight
  useLayoutEffect(() => {
    const destination = target.current?.getBoundingClientRect()
    const finish = () => onFinish(current => current === flight ? null : current)
    if (!destination?.width || !destination.height || !sprite.current?.animate) {
      finish()
      return
    }
    let animation
    try {
      animation = sprite.current.animate(moodFlightFrames(rect, destination), {
        duration: 820, fill: 'both',
      })
    } catch {
      finish()
      return
    }
    animation.onfinish = finish
    animation.oncancel = finish
    window.addEventListener('resize', finish)
    return () => {
      window.removeEventListener('resize', finish)
      animation.onfinish = animation.oncancel = null
      animation.cancel()
    }
  }, [flight, onFinish, rect, target])

  return (
    <span ref={sprite} aria-hidden="true" className="mood-flight" style={{
      left: rect.left, top: rect.top, width: rect.width, height: rect.height, fontSize: rect.height,
    }}>
      <MoodEmoji mood={mood} />
    </span>
  )
}
