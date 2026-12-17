// Small inline illustrations keep the same expressions on iOS, Android and
// desktop, even on devices without a color emoji font.
import { useId } from 'react'
import { DAILY_MOODS } from '../utils/dailyMood'

// Catalog entries use key, saved and friend moods use mood_key. Keep the
// original glyph for older Mood Connect options without a daily illustration.
export function MoodEmoji({ mood }) {
  const key = mood?.mood_key ?? mood?.key
  if (!DAILY_MOODS.some(item => item.key === key)) return mood?.emoji || null
  return <MoodArt mood={key} />
}

function Coffee({ x, y }) {
  return <g transform={`translate(${x} ${y})`}>
    <circle cx="9" cy="0" r="5" fill="none" stroke="#e5dfdb" strokeWidth="3" />
    <path fill="#fff9f1" d="M-10-6H10Q10 10 4 10H-4Q-10 10-10-6" />
    <path fill="#c6bab2" d="M-10-6H-5Q-5 10 1 10H-4Q-10 10-10-6" />
    <ellipse cy="-6" rx="10" ry="3.2" fill="#5d311b" stroke="white" strokeWidth="1.5" />
    <path d="M-3-11q-5-4-1-8t-1-7" stroke="white" opacity=".5" strokeWidth="2" fill="none" />
  </g>
}

export default function MoodArt({ mood }) {
  const id = useId()
  const fill = key => `url(#${id}-${key})`
  const fresh = mood === 'fresh', sleepy = mood === 'sleepy', chilling = mood === 'chilling'
  const vibe = mood === 'vibing', busy = mood === 'busy', fire = mood === 'energetic'
  return (
    <svg viewBox="0 0 160 96" aria-hidden="true" className="mood-art" data-mood-art={mood}>
      <defs>
        <radialGradient id={`${id}-skin`} cx=".47" cy=".26" r=".8">
          <stop stopColor="#fffec0" /><stop offset=".36" stopColor="#ffdb43" />
          <stop offset=".75" stopColor="#ffae13" /><stop offset="1" stopColor={vibe ? '#fb7098' : '#e77709'} />
        </radialGradient>
        <linearGradient id={`${id}-lens`} x2="0" y2="1">
          <stop stopColor="#99978d" /><stop offset=".28" stopColor="#494846" />
          <stop offset=".48" stopColor="#18181a" /><stop offset="1" stopColor="#313033" />
        </linearGradient>
        <linearGradient id={`${id}-metal`}>
          <stop stopColor="#77738b" /><stop offset=".35" stopColor="#ebe7fe" />
          <stop offset="1" stopColor="#9598ac" />
        </linearGradient>
        <linearGradient id={`${id}-neon`}>
          <stop stopColor="#fa7bc8" /><stop offset=".5" stopColor="#9784ff" /><stop offset="1" stopColor="#61ffff" />
        </linearGradient>
        <linearGradient id={`${id}-flame`} x2="0" y2="1">
          <stop stopColor="#ff4831" /><stop offset=".45" stopColor="#ff8624" /><stop offset="1" stopColor="#ffdf3f" />
        </linearGradient>
      </defs>
      {fresh && [[30, 70, 1], [41, 82, .56], [122, 12, .55], [134, 24, 1]].map(([x, y, size]) =>
        <path key={x} transform={`translate(${x} ${y}) scale(${size})`} fill="#ffdf67" d="M0-13Q1-1 10 0Q1 1 0 13Q-1 1-10 0Q-1-1 0-13" />
      )}
      {vibe && <>
        <g stroke={fill('neon')} strokeWidth="2.2" strokeLinecap="round">
          <path d="M4 54h.2m4-2v4m4-8v12m4-15v18m4-32v46m4-35v24m4-18v12m4-10v8M128 50v8m4-11v14m4-18v22m4-30v38m4-26v14m4-17v20m4-12v4m4-2h.2" />
        </g>
        <path d="M40 57V46a40 40 0 0 1 80 0v11" stroke={fill('neon')} strokeWidth="8" fill="none" />
        <path d="M48 26Q79-10 112 26" stroke="#302941" strokeWidth="6" strokeLinecap="round" fill="none" />
        <path fill="#ff83a2" d="M34 22l-1-14q10 6 9 12l-6-5 1 9c-1 7-12 6-9 1q1-4 6-3" />
        <path fill="#c598ff" d="M125 13V4l12-3v13c-1 6-9 5-7 1q1-3 5-2V6l-8 2v6c0 5-9 6-7 1q1-3 5-2" />
        <path fill="#5be4fc" d="M115 87l2-12q7 6 6 11l-5-5-1 9c-1 5-10 5-8 0q1-4 6-3" />
      </>}
      {fire && <>
        <path fill={fill('flame')} stroke="#fb5623" strokeWidth="3" d="M80 90C52 90 34 65 50 33Q54 47 59 42C55 27 78 20 67 2Q100 18 94 40Q105 38 104 23C126 48 119 89 80 90Z" />
        <path fill="#ffce36" d="M69 53Q61 42 80 21L91 53Z" />
        {[false, true].map(right => <path key={String(right)} transform={right ? 'translate(160 0) scale(-1 1)' : ''} fill="#ffe473" d="M26 10l12 20-9-2 12 13-24-18 11 2zm-5 39 18 11-10 1 16 22-24-25 8-1z" />)}
      </>}
      <g transform={fire ? 'translate(80 62) scale(.77)' : vibe ? 'translate(80 54) scale(.91)' : 'translate(80 50)'}>
        <circle r="35" fill={fill('skin')} />
        <ellipse cy="-24" rx="16" ry="7" fill="#ffffee" opacity=".24" />
        {[-1, 1].map(sign => (
          <g key={sign} transform={`scale(${sign} 1)`}>
            <ellipse cx="23" cy="8" rx="7" ry="4" fill="#ff6857" opacity=".27" />
            {fresh || chilling ? <g transform={chilling ? 'translate(0 -13) scale(.9)' : ''}>
              <path fill={fill('lens')} stroke="#242324" strokeWidth="3" d="M2-10Q18-16 34-12L31 2Q30 8 23 8H15Q6 8 2-10Z" />
              <path d="M0-9h6M30-10h6" stroke="#242324" strokeWidth="5" />
              <path d="M9-8q9-3 19-1" stroke="white" opacity=".45" strokeWidth="2" fill="none" />
            </g> : <path d={fire ? 'M6-16Q15-26 23-20' : 'M9-16Q15-21 22-16'} fill="none" stroke="#7e410b" strokeWidth="3.2" strokeLinecap="round" />}
            {(chilling || vibe || sleepy) && <path fill="#64330a" d="M6-2Q15 5 24-3Q17 11 8 4Z" />}
            {(fire || busy) && <ellipse cx="14" cy="-5" rx="4" ry="7" fill="#4a2611" />}
            {busy && <path d="M0-9H4Q16-14 30-10L28 2Q25 10 15 8Q4 8 4-9" fill="none" stroke="#342524" strokeWidth="4" />}
            {vibe && <>
              <rect x="29" y="-13" width="13" height="31" rx="6" fill="#312640" stroke={sign === 1 ? '#81faff' : '#ff92dc'} strokeWidth="2" />
              <rect x="37" y="-11" width="8" height="27" rx="4" fill={fill('metal')} />
            </>}
          </g>
        ))}
        {sleepy ? <ellipse cy="16" rx="7" ry="9" fill="#6b320c" /> : fire ? <>
          <path d="M-20 6Q0 12 20 6C16 33-16 33-20 6Z" fill="#6b2c0c" />
          <path d="M-17 9Q0 14 17 9L14 15Q0 19-14 15Z" fill="white" />
        </> : <path d="M-16 11Q0 22 16 11Q1 31-16 11" fill="#733808" />}
      </g>
      {chilling && <>
        <Coffee x={45} y={78} />
        <path d="M105 84q-11-4-6-17l2-18q1-7 7-3l1 15 10-14q6-3 6 4l-10 17q7 12-3 16Z" fill={fill('skin')} stroke="#f79814" strokeWidth="2" />
        <path d="M100 69q11-1 11 6M110 65l7 5" stroke="#df8114" strokeWidth="2" fill="none" />
      </>}
      {sleepy && <>
        <path d="M35 40Q47-12 95 14l12 9Q72 20 49 38l-5-7Z" fill="#5884d8" />
        <path d="M46 36Q71 13 104 22" stroke="#e1eefb" strokeWidth="10" strokeLinecap="round" fill="none" />
        <circle cx="35" cy="42" r="7" fill="#e1eefb" />
        <path d="M59 13h5v5h-5zm17-5h4v4h-4z" fill="#ffe599" />
        <path d="M113 30h10l-10 11h10m4-27h13l-13 13h13" stroke="#76aef7" strokeWidth="4" fill="none" />
        <Coffee x={112} y={74} />
      </>}
      {busy && <>
        <circle cx="126" cy="24" r="13" stroke="#9299a8" strokeWidth="2" fill="#ecf6ff" />
        <path d="M126 15v10l5 5" stroke="#676a7c" strokeWidth="2" fill="none" />
        <Coffee x={31} y={77} />
        <path fill={fill('metal')} d="M45 51q0-4 4-4h62q4 0 4 4l-4 36H49Z" />
        <path d="M43 88h74" stroke="#727387" strokeWidth="4" strokeLinecap="round" />
        <circle cx="80" cy="67" r="4" fill="#f1effc" />
      </>}
    </svg>
  )
}
