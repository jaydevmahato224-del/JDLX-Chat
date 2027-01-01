import { memo } from 'react'

const PIP_LAYOUTS = {
  1: [[50, 50]],
  2: [[28, 28], [72, 72]],
  3: [[28, 28], [50, 50], [72, 72]],
  4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
  6: [[28, 25], [72, 25], [28, 50], [72, 50], [28, 75], [72, 75]],
}

/**
 * Tactile SVG dice with tumbling roll animation, authentic pips, and bonus-6 glow.
 */
const LudoDice = memo(function LudoDice({
  value = 6,
  rolling = false,
  ready = false,
  disabled = false,
  accentColor = '#facc15',
  accentGlow = 'rgba(250, 204, 21, 0.55)',
  onRoll,
  hintText = 'Roll',
}) {
  const face = value >= 1 && value <= 6 ? value : 6
  const pips = PIP_LAYOUTS[face]
  const pipColor = face === 6 ? '#dc2626' : '#111827'

  return (
    <button
      type="button"
      onClick={onRoll}
      disabled={disabled || rolling}
      data-ready={ready && !rolling && !disabled ? 'true' : undefined}
      data-rolling={rolling ? 'true' : undefined}
      data-six={!rolling && value === 6 ? 'true' : undefined}
      aria-label={rolling ? 'Rolling dice' : `Roll dice (last rolled ${face})`}
      className="ludo-dice-btn"
      style={{
        '--d-color': accentColor,
        '--d-glow': accentGlow,
      }}
    >
      <svg
        key={rolling ? 'rolling' : `face-${face}`}
        viewBox="0 0 100 100"
        className={`ludo-dice-svg ${!rolling && value ? 'ludo-dice-pip-pop' : ''}`}
        aria-hidden="true"
      >
        <rect x="6" y="6" width="88" height="88" rx="18" fill="transparent" />
        {pips.map(([cx, cy], idx) => (
          <circle
            key={idx}
            cx={cx}
            cy={cy}
            r={face === 1 ? 11.5 : 8.8}
            fill={pipColor}
          />
        ))}
      </svg>
      {ready && !rolling && !disabled && (
        <span className="ludo-dice-hint">{hintText}</span>
      )}
    </button>
  )
})

export default LudoDice
