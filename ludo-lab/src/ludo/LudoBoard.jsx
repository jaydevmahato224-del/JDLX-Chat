import { memo, useEffect, useMemo, useRef } from 'react'
import {
  HEX_OUTER_TRACK,
  HEX_SAFE_INDICES,
  HEX_SECTORS,
  HEX_START_COLOR_BY_INDEX,
  HOME_STEP,
  OUTER_TRACK,
  PLAYER_COLORS,
  PLAYER_ORDER,
  SAFE_TRACK_INDICES,
  START_INDEX_BY_COLOR,
  boardModeForCount,
  getStackOffset,
  getTokenCenter,
  getTokenStackKey,
} from './ludoBoard'

function starPath(cx, cy, outerR, innerR) {
  let d = ''
  for (let i = 0; i < 5; i += 1) {
    const outerAngle = (Math.PI * 2 * i) / 5 - Math.PI / 2
    const innerAngle = outerAngle + Math.PI / 5
    const ox = cx + Math.cos(outerAngle) * outerR
    const oy = cy + Math.sin(outerAngle) * outerR
    const ix = cx + Math.cos(innerAngle) * innerR
    const iy = cy + Math.sin(innerAngle) * innerR
    d += `${i === 0 ? 'M' : 'L'}${ox.toFixed(3)},${oy.toFixed(3)}L${ix.toFixed(3)},${iy.toFixed(3)}`
  }
  return `${d}Z`
}

function entryArrow(cx, cy, deg, color, scale = 1) {
  const s = scale
  return (
    <path
      d={`M ${cx} ${cy - 0.24 * s} L ${cx + 0.2 * s} ${cy + 0.14 * s} L ${cx} ${cy + 0.04 * s} L ${cx - 0.2 * s} ${cy + 0.14 * s} Z`}
      fill={color}
      opacity="0.92"
      transform={`rotate(${deg} ${cx} ${cy})`}
    />
  )
}

/**
 * Dual-layout vector Ludo board:
 * - `classic4` (2-4 players): crisp 15x15 classic Indian Ludo square board.
 * - `hex6` (5-6 players): symmetric 6-arm hexagonal star board.
 */
const LudoBoard = memo(function LudoBoard({
  players = [],
  boardMode = null,
  activeColor = null,
  movableTokenIndices = [],
  canPickToken = false,
  visualSteps = null,
  hoppingKey = null,
  slidingKey = null,
  shaking = false,
  burstEvent = null,
  isLight = false,
  onPickToken,
}) {
  const canvasRef = useRef(null)
  const particlesRef = useRef([])
  const rafRef = useRef(null)

  const resolvedMode = boardMode || boardModeForCount(players.length)
  const isHex = resolvedMode === 'hex6'

  const boardBg = isLight ? '#fffdf8' : '#1b2130'
  const gridStroke = isLight ? 'rgba(15, 23, 42, 0.18)' : 'rgba(255, 255, 255, 0.14)'
  const yardInnerBg = isLight ? '#ffffff' : '#131823'
  const starStroke = isLight ? '#b45309' : '#facc15'

  useEffect(() => {
    if (!burstEvent || !canvasRef.current) return
    const { x, y, color = '#facc15', kind = 'spark', count = 16 } = burstEvent
    const canvas = canvasRef.current
    const rect = canvas.getBoundingClientRect()
    const w = Math.max(1, rect.width)
    const h = Math.max(1, rect.height)
    const ox = (x / 15) * w
    const oy = (y / 15) * h
    const palette = kind === 'confetti'
      ? ['#facc15', '#ef4444', '#22c55e', '#3b82f6', '#a855f7', '#f97316', '#ffffff']
      : [color, '#fde047', '#ffffff']

    const next = []
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4
      const speed = kind === 'capture' ? 95 + Math.random() * 140 : 60 + Math.random() * 110
      next.push({
        x: ox,
        y: oy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (kind === 'confetti' ? 70 : 18),
        gravity: kind === 'confetti' ? 280 : 170,
        size: kind === 'confetti' ? 4 + Math.random() * 4 : 3 + Math.random() * 3,
        color: palette[i % palette.length],
        life: 0,
        maxLife: kind === 'confetti' ? 1.1 + Math.random() * 0.4 : 0.48 + Math.random() * 0.25,
        rot: Math.random() * 360,
        vRot: (Math.random() - 0.5) * 420,
      })
    }
    particlesRef.current = [...particlesRef.current.slice(-40), ...next]

    if (rafRef.current != null) return
    let last = performance.now()
    const tick = (now) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000))
      last = now
      const c = canvasRef.current
      if (!c) { rafRef.current = null; return }
      const r = c.getBoundingClientRect()
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) {
        c.width = Math.round(r.width * dpr)
        c.height = Math.round(r.height * dpr)
      }
      const ctx = c.getContext('2d')
      if (!ctx) { rafRef.current = null; return }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, r.width, r.height)

      const alive = []
      for (const p of particlesRef.current) {
        const life = p.life + dt
        if (life >= p.maxLife) continue
        const drag = Math.exp(-2.4 * dt)
        const vx = p.vx * drag
        const vy = p.vy + (p.gravity ?? 180) * dt
        const nx = p.x + vx * dt
        const ny = p.y + vy * dt
        const alpha = Math.max(0, 1 - life / p.maxLife)
        ctx.save()
        ctx.globalAlpha = alpha
        ctx.translate(nx, ny)
        ctx.rotate((p.rot * Math.PI) / 180)
        ctx.fillStyle = p.color
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.75)
        ctx.restore()
        alive.push({ ...p, x: nx, y: ny, vx, vy, rot: p.rot + p.vRot * dt, life })
      }
      particlesRef.current = alive
      if (alive.length > 0) rafRef.current = requestAnimationFrame(tick)
      else rafRef.current = null
    }
    rafRef.current = requestAnimationFrame(tick)
  }, [burstEvent])

  useEffect(() => () => {
    if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
  }, [])

  const renderedTokens = useMemo(() => {
    const items = []
    const byCell = new Map()
    for (const player of players) {
      for (let tIdx = 0; tIdx < player.tokens.length; tIdx += 1) {
        const tokenKey = `${player.id}-${tIdx}`
        const overrideStep = visualSteps && Object.hasOwn(visualSteps, tokenKey)
          ? visualSteps[tokenKey]
          : player.tokens[tIdx]
        const cellKey = getTokenStackKey(player.color, tIdx, overrideStep, resolvedMode)
        const entry = {
          tokenKey,
          player,
          tokenIndex: tIdx,
          step: overrideStep,
          cellKey,
          movable: canPickToken && player.color === activeColor && movableTokenIndices.includes(tIdx),
        }
        items.push(entry)
        if (!byCell.has(cellKey)) byCell.set(cellKey, [])
        byCell.get(cellKey).push(entry)
      }
    }

    const baseScale = isHex ? 0.78 : 1
    return items.map((item) => {
      const group = byCell.get(item.cellKey) || [item]
      const indexInGroup = group.indexOf(item)
      const offset = getStackOffset(indexInGroup, group.length)
      const center = getTokenCenter(item.player.color, item.tokenIndex, item.step, resolvedMode)
      return {
        ...item,
        x: center.x - 0.5 + offset.dx * baseScale,
        y: center.y - 0.5 + offset.dy * baseScale,
        scale: offset.scale * baseScale,
      }
    })
  }, [players, visualSteps, activeColor, movableTokenIndices, canPickToken, resolvedMode, isHex])

  return (
    <div className="ludo-board-wrap" data-shake={shaking ? 'true' : undefined} data-board={resolvedMode}>
      <div className="ludo-board-inner">
        <svg
          viewBox="0 0 15 15"
          className="ludo-board-svg"
          role="img"
          aria-label={isHex ? '6-player hexagonal Ludo board' : 'Classic Ludo board'}
        >
          <rect x="0" y="0" width="15" height="15" fill={boardBg} />

          {isHex ? (
            <>
              {/* Subtle radial board halo */}
              <circle cx="7.5" cy="7.5" r="7.05" fill={isLight ? '#f4f1e8' : '#141925'} stroke={gridStroke} strokeWidth="0.06" />

              {/* 6 Wedge Yards */}
              {HEX_SECTORS.map((sec) => {
                const cfg = PLAYER_COLORS[sec.color]
                const isActive = activeColor === sec.color
                return (
                  <g key={`hyard-${sec.color}`}>
                    <circle
                      cx={sec.yardCenter.x}
                      cy={sec.yardCenter.y}
                      r={sec.yardRadius + 0.14}
                      fill={cfg.primary}
                      opacity={isActive ? 1 : 0.88}
                    />
                    {isActive && (
                      <circle
                        cx={sec.yardCenter.x}
                        cy={sec.yardCenter.y}
                        r={sec.yardRadius + 0.24}
                        fill="#ffffff"
                        className="ludo-active-yard-pulse"
                      />
                    )}
                    <circle
                      cx={sec.yardCenter.x}
                      cy={sec.yardCenter.y}
                      r={sec.yardRadius - 0.08}
                      fill={yardInnerBg}
                      stroke="rgba(0,0,0,0.1)"
                      strokeWidth="0.05"
                    />
                    {sec.yardSpots.map((sp, sIdx) => (
                      <circle
                        key={sIdx}
                        cx={sp.x}
                        cy={sp.y}
                        r="0.33"
                        fill={cfg.soft}
                        stroke={cfg.primary}
                        strokeWidth="0.06"
                      />
                    ))}
                  </g>
                )
              })}

              {/* 54 Outer Shared Track Cells */}
              {HEX_OUTER_TRACK.map((cell, idx) => {
                const startColor = HEX_START_COLOR_BY_INDEX.get(idx)
                const isStar = HEX_SAFE_INDICES.has(idx) && !startColor
                const fill = startColor
                  ? PLAYER_COLORS[startColor].primary
                  : isLight
                    ? '#fffdf8'
                    : '#222a3c'
                return (
                  <g key={`htrack-${idx}`}>
                    <polygon points={cell.points} fill={fill} stroke={gridStroke} strokeWidth="0.05" />
                    {startColor && (
                      <path d={starPath(cell.x, cell.y, 0.22, 0.1)} fill="rgba(255,255,255,0.5)" />
                    )}
                    {isStar && (
                      <path
                        d={starPath(cell.x, cell.y, 0.24, 0.1)}
                        fill={isLight ? 'rgba(250, 204, 21, 0.3)' : 'rgba(250, 204, 21, 0.25)'}
                        stroke={starStroke}
                        strokeWidth="0.045"
                      />
                    )}
                  </g>
                )
              })}

              {/* 6 Private Home Lanes & Entry Arrows */}
              {HEX_SECTORS.map((sec) => {
                const cfg = PLAYER_COLORS[sec.color]
                return (
                  <g key={`hlane-${sec.color}`}>
                    {sec.homeLane.map((cell, idx) => (
                      <polygon
                        key={idx}
                        points={cell.points}
                        fill={cfg.primary}
                        opacity={0.78 + idx * 0.08}
                        stroke={gridStroke}
                        strokeWidth="0.05"
                      />
                    ))}
                    {entryArrow(sec.arrowCenter.x, sec.arrowCenter.y, sec.arrowCenter.deg, cfg.primary, 0.85)}
                  </g>
                )
              })}

              {/* Center Hexagon Home */}
              <g>
                {HEX_SECTORS.map((sec) => (
                  <polygon
                    key={`htri-${sec.color}`}
                    points={sec.trianglePoints}
                    fill={PLAYER_COLORS[sec.color].primary}
                    stroke={isLight ? '#ffffff' : '#0f141e'}
                    strokeWidth="0.055"
                  />
                ))}
                <circle cx="7.5" cy="7.5" r="0.52" fill="#fef08a" stroke="#b45309" strokeWidth="0.07" />
                <path d={starPath(7.5, 7.5, 0.34, 0.15)} fill="#b45309" />
              </g>
            </>
          ) : (
            <>
              {PLAYER_ORDER.map((colorId) => {
                const cfg = PLAYER_COLORS[colorId]
                const [yx, yy] = cfg.yardOrigin
                const isActiveYard = activeColor === colorId
                return (
                  <g key={`yard-${colorId}`}>
                    <rect x={yx} y={yy} width="6" height="6" fill={cfg.primary} />
                    {isActiveYard && (
                      <rect x={yx + 0.08} y={yy + 0.08} width="5.84" height="5.84" fill="#ffffff" className="ludo-active-yard-pulse" />
                    )}
                    <rect
                      x={yx + 0.92}
                      y={yy + 0.92}
                      width="4.16"
                      height="4.16"
                      rx="0.55"
                      fill={yardInnerBg}
                      stroke="rgba(0,0,0,0.08)"
                      strokeWidth="0.06"
                    />
                    {cfg.yardSpots.map(([sx, sy], sIdx) => (
                      <circle key={sIdx} cx={sx + 0.5} cy={sy + 0.5} r="0.62" fill={cfg.soft} stroke={cfg.primary} strokeWidth="0.075" />
                    ))}
                  </g>
                )
              })}

              {OUTER_TRACK.map(([col, row], idx) => {
                const startColor = START_INDEX_BY_COLOR.get(idx)
                const isStar = SAFE_TRACK_INDICES.has(idx) && !startColor
                const fill = startColor ? PLAYER_COLORS[startColor].primary : isLight ? '#fffdf8' : '#1b2130'
                return (
                  <g key={`track-${idx}`}>
                    <rect x={col} y={row} width="1" height="1" fill={fill} stroke={gridStroke} strokeWidth="0.055" />
                    {startColor && <path d={starPath(col + 0.5, row + 0.5, 0.3, 0.14)} fill="rgba(255,255,255,0.45)" />}
                    {isStar && (
                      <path
                        d={starPath(col + 0.5, row + 0.5, 0.33, 0.14)}
                        fill={isLight ? 'rgba(250, 204, 21, 0.28)' : 'rgba(250, 204, 21, 0.22)'}
                        stroke={starStroke}
                        strokeWidth="0.05"
                      />
                    )}
                  </g>
                )
              })}

              {PLAYER_ORDER.map((colorId) => {
                const cfg = PLAYER_COLORS[colorId]
                const [col, row] = cfg.arrowCell
                const deg = cfg.arrowDir === 'up' ? 0 : cfg.arrowDir === 'right' ? 90 : cfg.arrowDir === 'down' ? 180 : 270
                return (
                  <g key={`lane-${colorId}`}>
                    {cfg.homeLane.map(([lc, lr], idx) => (
                      <rect key={idx} x={lc} y={lr} width="1" height="1" fill={cfg.primary} opacity={0.78 + idx * 0.05} stroke={gridStroke} strokeWidth="0.055" />
                    ))}
                    {entryArrow(col + 0.5, row + 0.5, deg, cfg.primary)}
                  </g>
                )
              })}

              <g>
                <rect x="6" y="6" width="3" height="3" fill={boardBg} stroke={gridStroke} strokeWidth="0.06" />
                {PLAYER_ORDER.map((colorId) => (
                  <polygon
                    key={`tri-${colorId}`}
                    points={PLAYER_COLORS[colorId].trianglePoints}
                    fill={PLAYER_COLORS[colorId].primary}
                    stroke={isLight ? '#ffffff' : '#0f141e'}
                    strokeWidth="0.06"
                  />
                ))}
                <circle cx="7.5" cy="7.5" r="0.46" fill="#fef08a" stroke="#b45309" strokeWidth="0.07" />
                <path d={starPath(7.5, 7.5, 0.32, 0.14)} fill="#b45309" />
              </g>
            </>
          )}
        </svg>

        <div className="ludo-tokens-layer">
          {renderedTokens.map((item) => {
            const cfg = PLAYER_COLORS[item.player.color]
            const isHopping = hoppingKey === item.tokenKey
            const isSliding = slidingKey === item.tokenKey
            return (
              <button
                key={item.tokenKey}
                type="button"
                aria-label={`${item.player.name} token ${item.tokenIndex + 1}${item.movable ? ' — tap to move' : ''}`}
                disabled={!item.movable}
                data-movable={item.movable ? 'true' : undefined}
                data-hopping={isHopping ? 'true' : undefined}
                data-sliding={isSliding ? 'home' : undefined}
                data-finished={item.step === HOME_STEP ? 'true' : undefined}
                onClick={() => item.movable && onPickToken?.(item.tokenIndex)}
                className="ludo-token"
                style={{
                  '--tx': item.x,
                  '--ty': item.y,
                  '--t-scale': item.scale,
                  '--tok-main': cfg.primary,
                  '--tok-light': cfg.light,
                  '--tok-deep': cfg.deep,
                }}
              >
                {item.movable && <span className="ludo-token-ring" aria-hidden="true" />}
                <span className="ludo-token-body">
                  <span className="ludo-token-core" />
                </span>
              </button>
            )
          })}
        </div>

        <canvas ref={canvasRef} className="ludo-fx-canvas" aria-hidden="true" />
      </div>
    </div>
  )
})

export default LudoBoard
