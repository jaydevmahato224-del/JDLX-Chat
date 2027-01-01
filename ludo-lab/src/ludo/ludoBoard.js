/**
 * Exact Ludo board geometry supporting BOTH:
 * - `classic4`: 15x15 classic Indian Ludo square board (2-4 players, 52 track cells)
 * - `hex6`: symmetric 6-arm hexagonal board (5-6 players, 54 track cells)
 *
 * Pure data + coordinate helpers — framework-free so React and Node tests share
 * one single source of truth.
 */

export const BOARD_SIZE = 15
export const TRACK_LENGTH = 52
export const HOME_LANE_LENGTH = 5
export const MAX_OUTER_STEP = 50
export const HOME_STEP = 56
export const TOKENS_PER_PLAYER = 4

export const PLAYER_ORDER = Object.freeze(['red', 'green', 'yellow', 'blue'])
export const HEX_PLAYER_ORDER = Object.freeze(['red', 'green', 'yellow', 'blue', 'purple', 'orange'])

export const PLAYER_COLORS = Object.freeze({
  red: Object.freeze({
    id: 'red',
    name: 'Red',
    startIndex: 0,
    hexStartIndex: 0,
    homeEntryIndex: 50,
    primary: '#ef4444',
    deep: '#991b1b',
    soft: 'rgba(239, 68, 68, 0.16)',
    glow: 'rgba(239, 68, 68, 0.45)',
    light: '#fca5a5',
    badgeBg: '#7f1d1d',
    yardOrigin: Object.freeze([0, 9]),
    yardSpots: Object.freeze([
      Object.freeze([1.5, 10.5]),
      Object.freeze([3.5, 10.5]),
      Object.freeze([1.5, 12.5]),
      Object.freeze([3.5, 12.5]),
    ]),
    homeLane: Object.freeze([
      Object.freeze([7, 13]),
      Object.freeze([7, 12]),
      Object.freeze([7, 11]),
      Object.freeze([7, 10]),
      Object.freeze([7, 9]),
    ]),
    homeFinishSpots: Object.freeze([
      Object.freeze([6.55, 8.15]),
      Object.freeze([7.45, 8.15]),
      Object.freeze([6.75, 7.65]),
      Object.freeze([7.25, 7.65]),
    ]),
    trianglePoints: '6,9 9,9 7.5,7.5',
    arrowCell: Object.freeze([7, 14]),
    arrowDir: 'up',
  }),
  green: Object.freeze({
    id: 'green',
    name: 'Green',
    startIndex: 13,
    hexStartIndex: 9,
    homeEntryIndex: 11,
    primary: '#22c55e',
    deep: '#166534',
    soft: 'rgba(34, 197, 94, 0.16)',
    glow: 'rgba(34, 197, 94, 0.45)',
    light: '#86efac',
    badgeBg: '#14532d',
    yardOrigin: Object.freeze([0, 0]),
    yardSpots: Object.freeze([
      Object.freeze([1.5, 1.5]),
      Object.freeze([3.5, 1.5]),
      Object.freeze([1.5, 3.5]),
      Object.freeze([3.5, 3.5]),
    ]),
    homeLane: Object.freeze([
      Object.freeze([1, 7]),
      Object.freeze([2, 7]),
      Object.freeze([3, 7]),
      Object.freeze([4, 7]),
      Object.freeze([5, 7]),
    ]),
    homeFinishSpots: Object.freeze([
      Object.freeze([5.85, 6.55]),
      Object.freeze([5.85, 7.45]),
      Object.freeze([6.35, 6.75]),
      Object.freeze([6.35, 7.25]),
    ]),
    trianglePoints: '6,6 6,9 7.5,7.5',
    arrowCell: Object.freeze([0, 7]),
    arrowDir: 'right',
  }),
  yellow: Object.freeze({
    id: 'yellow',
    name: 'Yellow',
    startIndex: 26,
    hexStartIndex: 18,
    homeEntryIndex: 24,
    primary: '#facc15',
    deep: '#a16207',
    soft: 'rgba(250, 204, 21, 0.18)',
    glow: 'rgba(250, 204, 21, 0.5)',
    light: '#fef08a',
    badgeBg: '#713f12',
    yardOrigin: Object.freeze([9, 0]),
    yardSpots: Object.freeze([
      Object.freeze([10.5, 1.5]),
      Object.freeze([12.5, 1.5]),
      Object.freeze([10.5, 3.5]),
      Object.freeze([12.5, 3.5]),
    ]),
    homeLane: Object.freeze([
      Object.freeze([7, 1]),
      Object.freeze([7, 2]),
      Object.freeze([7, 3]),
      Object.freeze([7, 4]),
      Object.freeze([7, 5]),
    ]),
    homeFinishSpots: Object.freeze([
      Object.freeze([6.55, 5.85]),
      Object.freeze([7.45, 5.85]),
      Object.freeze([6.75, 6.35]),
      Object.freeze([7.25, 6.35]),
    ]),
    trianglePoints: '6,6 9,6 7.5,7.5',
    arrowCell: Object.freeze([7, 0]),
    arrowDir: 'down',
  }),
  blue: Object.freeze({
    id: 'blue',
    name: 'Blue',
    startIndex: 39,
    hexStartIndex: 27,
    homeEntryIndex: 37,
    primary: '#3b82f6',
    deep: '#1d4ed8',
    soft: 'rgba(59, 130, 246, 0.17)',
    glow: 'rgba(59, 130, 246, 0.45)',
    light: '#93c5fd',
    badgeBg: '#1e3a8a',
    yardOrigin: Object.freeze([9, 9]),
    yardSpots: Object.freeze([
      Object.freeze([10.5, 10.5]),
      Object.freeze([12.5, 10.5]),
      Object.freeze([10.5, 12.5]),
      Object.freeze([12.5, 12.5]),
    ]),
    homeLane: Object.freeze([
      Object.freeze([13, 7]),
      Object.freeze([12, 7]),
      Object.freeze([11, 7]),
      Object.freeze([10, 7]),
      Object.freeze([9, 7]),
    ]),
    homeFinishSpots: Object.freeze([
      Object.freeze([8.15, 6.55]),
      Object.freeze([8.15, 7.45]),
      Object.freeze([7.65, 6.75]),
      Object.freeze([7.65, 7.25]),
    ]),
    trianglePoints: '9,6 9,9 7.5,7.5',
    arrowCell: Object.freeze([14, 7]),
    arrowDir: 'left',
  }),
  purple: Object.freeze({
    id: 'purple',
    name: 'Purple',
    startIndex: 0,
    hexStartIndex: 36,
    primary: '#a855f7',
    deep: '#6b21a8',
    soft: 'rgba(168, 85, 247, 0.18)',
    glow: 'rgba(168, 85, 247, 0.45)',
    light: '#d8b4fe',
    badgeBg: '#581c87',
  }),
  orange: Object.freeze({
    id: 'orange',
    name: 'Orange',
    startIndex: 0,
    hexStartIndex: 45,
    primary: '#f97316',
    deep: '#9a3412',
    soft: 'rgba(249, 115, 22, 0.18)',
    glow: 'rgba(249, 115, 22, 0.45)',
    light: '#fdba74',
    badgeBg: '#7c2d12',
  }),
})

export const OUTER_TRACK = Object.freeze([
  [6, 13], [6, 12], [6, 11], [6, 10], [6, 9],
  [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  [0, 7],
  [0, 6], [1, 6], [2, 6], [3, 6], [4, 6], [5, 6],
  [6, 5], [6, 4], [6, 3], [6, 2], [6, 1], [6, 0],
  [7, 0],
  [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5],
  [9, 6], [10, 6], [11, 6], [12, 6], [13, 6], [14, 6],
  [14, 7],
  [14, 8], [13, 8], [12, 8], [11, 8], [10, 8], [9, 8],
  [8, 9], [8, 10], [8, 11], [8, 12], [8, 13], [8, 14],
  [7, 14], [6, 14],
].map((pair) => Object.freeze(pair)))

export const STAR_SAFE_INDICES = Object.freeze([8, 21, 34, 47])
export const START_SAFE_INDICES = Object.freeze([0, 13, 26, 39])
export const SAFE_TRACK_INDICES = Object.freeze(
  new Set([...START_SAFE_INDICES, ...STAR_SAFE_INDICES])
)

export const START_INDEX_BY_COLOR = Object.freeze(
  new Map(PLAYER_ORDER.map((c) => [PLAYER_COLORS[c].startIndex, c]))
)

// ── Hexagonal 6-player geometry (computed once in 0..15 viewBox space) ──────
const HEX_CX = 7.5
const HEX_CY = 7.5
const HEX_R_INNER = 2.65
const HEX_RADIAL_STEP = 1.05
const HEX_LANE_W = 0.72
const HEX_CELL_HALF_LEN = 0.49
const HEX_CELL_HALF_WID = 0.335
const HEX_HOME_R = 2.02

export const HEX_TRACK_LENGTH = 54
export const HEX_MAX_OUTER_STEP = 52
export const HEX_HOME_LANE_LENGTH = 3
export const HEX_START_SAFE_INDICES = Object.freeze([0, 9, 18, 27, 36, 45])
export const HEX_STAR_SAFE_INDICES = Object.freeze([5, 14, 23, 32, 41, 50])
export const HEX_SAFE_INDICES = Object.freeze(new Set([...HEX_START_SAFE_INDICES, ...HEX_STAR_SAFE_INDICES]))

export const HEX_START_COLOR_BY_INDEX = Object.freeze(
  new Map(HEX_PLAYER_ORDER.map((c, idx) => [idx * 9, c]))
)

function armBasis(sector) {
  const rad = ((90 + sector * 60) * Math.PI) / 180
  const ux = Math.cos(rad)
  const uy = Math.sin(rad)
  const tx = -uy // clockwise tangent pointing toward next arm (sector + 1)
  const ty = ux
  return { rad, ux, uy, tx, ty }
}

function makeHexCell(sector, lane, r, extra = {}) {
  const { ux, uy, tx, ty } = armBasis(sector)
  const dist = HEX_R_INNER + r * HEX_RADIAL_STEP
  const x = HEX_CX + ux * dist + tx * lane * HEX_LANE_W
  const y = HEX_CY + uy * dist + ty * lane * HEX_LANE_W
  const corners = [
    [x + ux * HEX_CELL_HALF_LEN + tx * HEX_CELL_HALF_WID, y + uy * HEX_CELL_HALF_LEN + ty * HEX_CELL_HALF_WID],
    [x + ux * HEX_CELL_HALF_LEN - tx * HEX_CELL_HALF_WID, y + uy * HEX_CELL_HALF_LEN - ty * HEX_CELL_HALF_WID],
    [x - ux * HEX_CELL_HALF_LEN - tx * HEX_CELL_HALF_WID, y - uy * HEX_CELL_HALF_LEN - ty * HEX_CELL_HALF_WID],
    [x - ux * HEX_CELL_HALF_LEN + tx * HEX_CELL_HALF_WID, y - uy * HEX_CELL_HALF_LEN + ty * HEX_CELL_HALF_WID],
  ]
  return Object.freeze({
    sector,
    lane,
    r,
    x,
    y,
    points: corners.map(([px, py]) => `${px.toFixed(3)},${py.toFixed(3)}`).join(' '),
    ...extra,
  })
}

export const HEX_OUTER_TRACK = Object.freeze(
  Array.from({ length: 6 }, (_, k) => {
    const next = (k + 1) % 6
    return [
      makeHexCell(k, 1, 2),
      makeHexCell(k, 1, 1),
      makeHexCell(k, 1, 0),
      makeHexCell(next, -1, 0),
      makeHexCell(next, -1, 1),
      makeHexCell(next, -1, 2),
      makeHexCell(next, -1, 3),
      makeHexCell(next, 0, 3),
      makeHexCell(next, 1, 3),
    ]
  }).flat()
)

export const HEX_SECTORS = Object.freeze(
  HEX_PLAYER_ORDER.map((color, sector) => {
    const { ux, uy, tx, ty } = armBasis(sector)
    const homeLane = Object.freeze([
      makeHexCell(sector, 0, 2, { color }),
      makeHexCell(sector, 0, 1, { color }),
      makeHexCell(sector, 0, 0, { color }),
    ])
    // Yard sits cleanly in the 60-degree wedge between arm k and arm k+1
    const yardRad = ((90 + sector * 60 + 30) * Math.PI) / 180
    const yx = HEX_CX + Math.cos(yardRad) * 5.25
    const yy = HEX_CY + Math.sin(yardRad) * 5.25
    const yardSpots = Object.freeze([
      Object.freeze({ x: yx - 0.42, y: yy - 0.42 }),
      Object.freeze({ x: yx + 0.42, y: yy - 0.42 }),
      Object.freeze({ x: yx - 0.42, y: yy + 0.42 }),
      Object.freeze({ x: yx + 0.42, y: yy + 0.42 }),
    ])
    // Center hexagon wedge triangle for sector k
    const a1 = ((90 + sector * 60 - 30) * Math.PI) / 180
    const a2 = ((90 + sector * 60 + 30) * Math.PI) / 180
    const p1 = [HEX_CX + Math.cos(a1) * HEX_HOME_R, HEX_CY + Math.sin(a1) * HEX_HOME_R]
    const p2 = [HEX_CX + Math.cos(a2) * HEX_HOME_R, HEX_CY + Math.sin(a2) * HEX_HOME_R]
    const trianglePoints = `${p1[0].toFixed(3)},${p1[1].toFixed(3)} ${p2[0].toFixed(3)},${p2[1].toFixed(3)} ${HEX_CX},${HEX_CY}`

    const homeFinishSpots = Object.freeze([
      Object.freeze({ x: HEX_CX + ux * 1.15 - tx * 0.28, y: HEX_CY + uy * 1.15 - ty * 0.28 }),
      Object.freeze({ x: HEX_CX + ux * 1.15 + tx * 0.28, y: HEX_CY + uy * 1.15 + ty * 0.28 }),
      Object.freeze({ x: HEX_CX + ux * 1.56 - tx * 0.4, y: HEX_CY + uy * 1.56 - ty * 0.4 }),
      Object.freeze({ x: HEX_CX + ux * 1.56 + tx * 0.4, y: HEX_CY + uy * 1.56 + ty * 0.4 }),
    ])

    const tipArrowCell = HEX_OUTER_TRACK[((sector + 5) % 6) * 9 + 7]
    const arrowDeg = 90 + sector * 60 - 90
    return Object.freeze({
      color,
      sector,
      homeLane,
      yardCenter: Object.freeze({ x: yx, y: yy }),
      yardRadius: 1.18,
      yardSpots,
      trianglePoints,
      homeFinishSpots,
      arrowCenter: Object.freeze({ x: tipArrowCell.x, y: tipArrowCell.y, deg: arrowDeg }),
    })
  })
)

const HEX_SECTOR_BY_COLOR = Object.freeze(
  Object.fromEntries(HEX_SECTORS.map((s) => [s.color, s]))
)

export function getBoardMetrics(boardMode = 'classic4') {
  if (boardMode === 'hex6') {
    return {
      mode: 'hex6',
      trackLength: HEX_TRACK_LENGTH,
      maxOuterStep: HEX_MAX_OUTER_STEP,
      homeLaneLength: HEX_HOME_LANE_LENGTH,
      homeStep: HOME_STEP,
    }
  }
  return {
    mode: 'classic4',
    trackLength: TRACK_LENGTH,
    maxOuterStep: MAX_OUTER_STEP,
    homeLaneLength: HOME_LANE_LENGTH,
    homeStep: HOME_STEP,
  }
}

export function boardModeForCount(count) {
  return Number(count) >= 5 ? 'hex6' : 'classic4'
}

export function isSafeTrackIndex(trackIndex, boardMode = 'classic4') {
  if (boardMode === 'hex6') return HEX_SAFE_INDICES.has(trackIndex)
  return SAFE_TRACK_INDICES.has(trackIndex)
}

export function getTrackIndexForStep(color, step, boardMode = 'classic4') {
  const cfg = PLAYER_COLORS[color]
  if (!cfg) return null
  const m = getBoardMetrics(boardMode)
  if (step < 0 || step > m.maxOuterStep) return null
  const start = boardMode === 'hex6' ? cfg.hexStartIndex : cfg.startIndex
  return (start + step) % m.trackLength
}

export function getTokenCenter(color, tokenIndex, step, boardMode = 'classic4') {
  if (boardMode === 'hex6') {
    const sector = HEX_SECTOR_BY_COLOR[color]
    if (!sector) return { x: HEX_CX, y: HEX_CY }
    if (step < 0) return sector.yardSpots[tokenIndex % TOKENS_PER_PLAYER]
    if (step === HOME_STEP) return sector.homeFinishSpots[tokenIndex % TOKENS_PER_PLAYER]
    if (step > HEX_MAX_OUTER_STEP) {
      const idx = Math.min(HEX_HOME_LANE_LENGTH - 1, Math.max(0, step - HEX_MAX_OUTER_STEP - 1))
      return { x: sector.homeLane[idx].x, y: sector.homeLane[idx].y }
    }
    const trackIdx = getTrackIndexForStep(color, step, 'hex6')
    const cell = HEX_OUTER_TRACK[trackIdx]
    return cell ? { x: cell.x, y: cell.y } : { x: HEX_CX, y: HEX_CY }
  }

  const cfg = PLAYER_COLORS[color]
  if (!cfg) return { x: 7.5, y: 7.5 }
  if (step < 0) {
    const spot = cfg.yardSpots[tokenIndex % TOKENS_PER_PLAYER]
    return { x: spot[0] + 0.5, y: spot[1] + 0.5 }
  }
  if (step === HOME_STEP) {
    const spot = cfg.homeFinishSpots[tokenIndex % TOKENS_PER_PLAYER]
    return { x: spot[0], y: spot[1] }
  }
  if (step > MAX_OUTER_STEP) {
    const laneIdx = Math.min(HOME_LANE_LENGTH - 1, step - MAX_OUTER_STEP - 1)
    const [col, row] = cfg.homeLane[laneIdx]
    return { x: col + 0.5, y: row + 0.5 }
  }
  const trackIdx = (cfg.startIndex + step) % TRACK_LENGTH
  const [col, row] = OUTER_TRACK[trackIdx]
  return { x: col + 0.5, y: row + 0.5 }
}

export function getTokenStackKey(color, tokenIndex, step, boardMode = 'classic4') {
  const m = getBoardMetrics(boardMode)
  if (step < 0) return `yard:${color}:${tokenIndex}`
  if (step === HOME_STEP) return `home:${color}:${tokenIndex}`
  if (step > m.maxOuterStep) return `lane:${color}:${step}`
  return `track:${getTrackIndexForStep(color, step, boardMode)}`
}

export function getStackOffset(index, count) {
  if (count <= 1) return { dx: 0, dy: 0, scale: 1 }
  if (count === 2) {
    return index === 0 ? { dx: -0.18, dy: -0.06, scale: 0.84 } : { dx: 0.18, dy: 0.08, scale: 0.84 }
  }
  if (count === 3) {
    const pts = [
      { dx: 0, dy: -0.2 },
      { dx: -0.2, dy: 0.15 },
      { dx: 0.2, dy: 0.15 },
    ]
    return { ...pts[index % 3], scale: 0.76 }
  }
  const angle = (Math.PI * 2 * index) / count - Math.PI / 4
  const radius = count <= 4 ? 0.22 : 0.25
  return {
    dx: Math.cos(angle) * radius,
    dy: Math.sin(angle) * radius,
    scale: count <= 4 ? 0.72 : 0.62,
  }
}

/** Returns default seat colors for 2..6 players. */
export function getSeatsForCount(playerCount) {
  const n = Number(playerCount)
  if (n <= 2) return ['red', 'yellow']
  if (n === 3) return ['red', 'green', 'yellow']
  if (n === 4) return ['red', 'green', 'yellow', 'blue']
  if (n === 5) return ['red', 'green', 'yellow', 'blue', 'purple']
  return ['red', 'green', 'yellow', 'blue', 'purple', 'orange']
}
