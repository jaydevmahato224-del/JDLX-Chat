/**
 * Pure Date-of-Birth validation, age eligibility, birthday detection,
 * English wish copy, and real-physics celebration particle helpers.
 *
 * All calendar math runs in local time so birthdays and 13th-birthday checks
 * never shift by a day due to UTC offset.
 */

export const MIN_SIGNUP_AGE = 13
export const MAX_SIGNUP_AGE = 120

export const MONTH_OPTIONS = Object.freeze([
  { value: '01', label: 'January', short: 'Jan' },
  { value: '02', label: 'February', short: 'Feb' },
  { value: '03', label: 'March', short: 'Mar' },
  { value: '04', label: 'April', short: 'Apr' },
  { value: '05', label: 'May', short: 'May' },
  { value: '06', label: 'June', short: 'Jun' },
  { value: '07', label: 'July', short: 'Jul' },
  { value: '08', label: 'August', short: 'Aug' },
  { value: '09', label: 'September', short: 'Sep' },
  { value: '10', label: 'October', short: 'Oct' },
  { value: '11', label: 'November', short: 'Nov' },
  { value: '12', label: 'December', short: 'Dec' },
])

const CONFETTI_COLORS = Object.freeze([
  '#facc15', '#f59e0b', '#fb7185', '#34d399', '#38bdf8', '#a78bfa', '#fef08a', '#fb923c',
])

const BALLOON_COLORS = Object.freeze([
  '#facc15', '#fb7185', '#34d399', '#38bdf8', '#a78bfa', '#fb923c',
])

const ISO_DOB_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export function isLeapYear(year) {
  const y = Number(year)
  if (!Number.isInteger(y)) return false
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
}

export function daysInMonth(year, month) {
  const m = Number(month)
  const y = Number(year) || 2000
  if (!Number.isInteger(m) || m < 1 || m > 12) return 31
  if (m === 2) return isLeapYear(y) ? 29 : 28
  return [4, 6, 9, 11].includes(m) ? 30 : 31
}

export function parseDobParts(dobStr) {
  const match = ISO_DOB_RE.exec(String(dobStr || '').trim())
  if (!match) return { year: '', month: '', day: '' }
  return { year: match[1], month: match[2], day: match[3] }
}

/**
 * Formats separate day/month/year inputs into a validated ISO YYYY-MM-DD date.
 * Returns '' if incomplete or not a real calendar date (e.g. Feb 30).
 */
export function formatDobIso(yearRaw, monthRaw, dayRaw) {
  const yStr = String(yearRaw || '').replace(/\D/g, '')
  const mStr = String(monthRaw || '').replace(/\D/g, '')
  const dStr = String(dayRaw || '').replace(/\D/g, '')
  if (yStr.length !== 4 || !mStr || !dStr) return ''
  const year = Number(yStr)
  const month = Number(mStr)
  const day = Number(dStr)
  if (year < 1900 || month < 1 || month > 12 || day < 1) return ''
  if (day > daysInMonth(year, month)) return ''
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function formatDobDisplay(dobStr) {
  const { year, month, day } = parseDobParts(dobStr)
  if (!year || !month || !day) return ''
  const iso = formatDobIso(year, month, day)
  if (!iso) return ''
  const mObj = MONTH_OPTIONS[Number(month) - 1]
  return `${Number(day)} ${mObj?.short || month} ${year}`
}

export function calculateAgeFromDob(dobStr, today = new Date()) {
  const { year, month, day } = parseDobParts(dobStr)
  const iso = formatDobIso(year, month, day)
  if (!iso) return null
  const y = Number(year)
  const m = Number(month)
  const d = Number(day)
  const tY = today.getFullYear()
  const tM = today.getMonth() + 1
  const tD = today.getDate()
  if (y > tY || (y === tY && (m > tM || (m === tM && d > tD)))) return null
  let age = tY - y
  if (tM < m || (tM === m && tD < d)) age -= 1
  return age
}

export function validateSignupDob(dobStr, today = new Date()) {
  const clean = String(dobStr || '').trim()
  if (!clean) {
    return {
      valid: false,
      iso: '',
      age: null,
      requiresParentPermission: false,
      blockedUnder13: false,
      error: 'Please enter your complete date of birth.',
    }
  }
  const { year, month, day } = parseDobParts(clean)
  const iso = formatDobIso(year, month, day)
  if (!iso) {
    return {
      valid: false,
      iso: '',
      age: null,
      requiresParentPermission: false,
      blockedUnder13: false,
      error: 'Please enter a valid calendar date of birth.',
    }
  }
  const age = calculateAgeFromDob(iso, today)
  if (age === null) {
    return {
      valid: false,
      iso,
      age: null,
      requiresParentPermission: false,
      blockedUnder13: false,
      error: 'Date of birth cannot be in the future.',
    }
  }
  if (age > MAX_SIGNUP_AGE) {
    return {
      valid: false,
      iso,
      age,
      requiresParentPermission: false,
      blockedUnder13: false,
      error: 'Please enter a valid birth year.',
    }
  }
  if (age < MIN_SIGNUP_AGE) {
    return {
      valid: false,
      iso,
      age,
      requiresParentPermission: false,
      blockedUnder13: true,
      error: 'Children under 13 cannot create or use a JDLX Chat account, even with permission.',
    }
  }
  return {
    valid: true,
    iso,
    age,
    requiresParentPermission: age < 18,
    blockedUnder13: false,
    error: null,
  }
}

export function isBirthdayToday(dobStr, today = new Date()) {
  const { year, month, day } = parseDobParts(dobStr)
  const iso = formatDobIso(year, month, day)
  if (!iso) return { isBirthday: false, isLeapDayFallback: false }
  const m = Number(month)
  const d = Number(day)
  const tY = today.getFullYear()
  const tM = today.getMonth() + 1
  const tD = today.getDate()
  if (m === tM && d === tD) {
    return { isBirthday: true, isLeapDayFallback: false }
  }
  if (m === 2 && d === 29 && !isLeapYear(tY) && tM === 2 && tD === 28) {
    return { isBirthday: true, isLeapDayFallback: true }
  }
  return { isBirthday: false, isLeapDayFallback: false }
}

export function getBirthdayStorageKey(userId, year) {
  return `jdlx_bday_wished_${String(userId)}_${String(year)}`
}

function birthdayStorage() {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

// A WebView may deny storage or be over quota. Remember dismissals in this
// document too. Only reminder keys and expiry times belong here, never DOB.
const wished = new Set()
const snoozedUntil = new Map()

export function shouldShowBirthdayWish({ user, today = new Date(), storage = birthdayStorage(), replay = false } = {}) {
  const dob = user?.date_of_birth
  const userId = user?.id
  if (!userId || !dob) return { show: false }
  const { isBirthday, isLeapDayFallback } = isBirthdayToday(dob, today)
  if (!isBirthday) return { show: false }
  const year = today.getFullYear()
  if (!replay) {
    const key = getBirthdayStorageKey(userId, year)
    if (wished.has(key)) return { show: false }
    try {
      if (storage?.getItem(key) === '1') return { show: false }
    } catch {
      // The in-memory check above still applies.
    }
  }
  // The Feb 28 greeting celebrates the upcoming anniversary. The separate
  // eligibility calculation still uses the actual birth date.
  const age = year - Number(parseDobParts(dob).year)
  const firstName = String(user?.name || '').trim().split(/\s+/)[0] || ''
  return {
    show: true,
    year,
    age,
    firstName: firstName.length > 18 ? firstName.slice(0, 18) : firstName,
    isLeapDayFallback,
  }
}

export function markBirthdayWished(userId, year, storage = birthdayStorage()) {
  if (!userId || !year) return
  const key = getBirthdayStorageKey(userId, year)
  wished.add(key)
  try {
    storage?.setItem(key, '1')
  } catch {
    // Ignore storage quota/privacy failures.
  }
}

export const DOB_PROMPT_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000

export function getDobPromptSnoozeKey(userId) {
  return `jdlx_dob_prompt_snooze_${String(userId)}`
}

/**
 * Returns true when an existing signed-in user has no saved date_of_birth
 * and hasn't snoozed the reminder inside the current 7-day cooldown window.
 */
export function shouldShowDobSetupPrompt({ user, nowMs = Date.now(), storage = birthdayStorage() } = {}) {
  // Partial refresh responses and the offline cache omit this private field.
  // Wait for an explicit empty value from the authenticated profile.
  if (!user?.id || (user.date_of_birth !== null && user.date_of_birth !== '')) return false
  const key = getDobPromptSnoozeKey(user.id)
  if (snoozedUntil.get(key) > nowMs) return false
  try {
    const raw = storage?.getItem(key)
    const until = Number(raw)
    if (Number.isFinite(until) && until > nowMs) return false
  } catch {
    // Storage unavailable — fall through to showing once this session.
  }
  return true
}

export function snoozeDobSetupPrompt(userId, nowMs = Date.now(), storage = birthdayStorage()) {
  if (!userId) return
  const key = getDobPromptSnoozeKey(userId)
  snoozedUntil.set(key, nowMs + DOB_PROMPT_SNOOZE_MS)
  try {
    storage?.setItem(key, String(nowMs + DOB_PROMPT_SNOOZE_MS))
  } catch {
    // Ignore storage failures.
  }
}

export function clearDobSetupPromptSnooze(userId, storage = birthdayStorage()) {
  if (!userId) return
  const key = getDobPromptSnoozeKey(userId)
  snoozedUntil.delete(key)
  try {
    storage?.removeItem(key)
  } catch {
    // Ignore storage failures.
  }
}

/**
 * Days from `today` (local midnight) until the user's next birthday.
 * Returns 0 on birthday, 1 on birthday eve, or null if DOB is invalid.
 * Leap-day (Feb 29) birthdays celebrate on Feb 28 in non-leap years.
 */
export function getDaysUntilNextBirthday(dobStr, today = new Date()) {
  const { year, month, day } = parseDobParts(dobStr)
  if (!formatDobIso(year, month, day)) return null
  const m = Number(month)
  const d = Number(day)
  const startToday = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const resolveForYear = (yr) => {
    const resolvedDay = m === 2 && d === 29 && !isLeapYear(yr) ? 28 : d
    return new Date(yr, m - 1, resolvedDay)
  }
  let target = resolveForYear(startToday.getFullYear())
  if (target < startToday) {
    target = resolveForYear(startToday.getFullYear() + 1)
  }
  return Math.round((target.getTime() - startToday.getTime()) / (24 * 60 * 60 * 1000))
}

export function formatBirthdayCountdown(days) {
  if (days === null || days === undefined || !Number.isFinite(Number(days))) return ''
  const n = Math.max(0, Math.round(Number(days)))
  if (n === 0) return 'Today!'
  if (n === 1) return 'Tomorrow!'
  return `In ${n} days`
}

export function formatOrdinal(num) {
  const n = Math.floor(Number(num))
  if (!Number.isFinite(n) || n <= 0) return ''
  const mod100 = n % 100
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`
  const mod10 = n % 10
  if (mod10 === 1) return `${n}st`
  if (mod10 === 2) return `${n}nd`
  if (mod10 === 3) return `${n}rd`
  return `${n}th`
}

export function getBirthdayWishCopy({ firstName = '', age = null } = {}) {
  const cleanName = String(firstName || '').trim()
  const nameSuffix = cleanName ? `, ${cleanName}` : ''
  const ordinal = age && age >= MIN_SIGNUP_AGE && age <= MAX_SIGNUP_AGE ? formatOrdinal(age) : ''
  return {
    badge: ordinal ? `${ordinal} Birthday Celebration` : 'Happy Birthday',
    headline: ordinal
      ? `Happy ${ordinal} Birthday${nameSuffix}!`
      : `Happy Birthday${nameSuffix}!`,
    message: cleanName
      ? `Wishing you a joyful year ahead filled with good vibes, warm smiles, and moments worth remembering. We are so happy to have you on JDLX Chat, ${cleanName}!`
      : 'Wishing you a joyful year ahead filled with good vibes, warm smiles, and moments worth remembering. So glad to have you on JDLX Chat!',
    buddyGreeting: cleanName
      ? `Hey ${cleanName}! Happy Birthday! Go ahead, make a wish and blow out the candles!`
      : 'Hey friend! Happy Birthday! Go ahead, make a wish and blow out the candles!',
    buddyWishGranted: 'Yay! Your wish is flying sky-high — may every single dream come true this year!',
    buddyTapLines: Object.freeze([
      'Woohoo! Confetti party all day long!',
      'Boop! You deserve the biggest slice of cake!',
      'Sending you extra good vibes today!',
      'Try tossing me around — I am celebrating!',
    ]),
    buddyTossLines: Object.freeze([
      'Wheee! Best birthday bounce ever!',
      'Whoa, flying high on birthday energy!',
      'Haha, easy there — still holding my party hat!',
    ]),
  }
}

export function createConfettiBurst({
  originX = 0,
  originY = 0,
  count = 42,
  baseAngleRad = -Math.PI / 2,
  spreadRad = Math.PI * 0.65,
  powerMin = 240,
  powerMax = 580,
  rand = Math.random,
} = {}) {
  const out = []
  for (let i = 0; i < count; i += 1) {
    const angle = baseAngleRad + (rand() - 0.5) * spreadRad
    const speed = powerMin + rand() * (powerMax - powerMin)
    const maxLife = 2.4 + rand() * 1.9
    out.push({
      kind: 'confetti',
      x: originX,
      y: originY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      width: 6 + rand() * 6,
      height: 4 + rand() * 5,
      color: CONFETTI_COLORS[Math.floor(rand() * CONFETTI_COLORS.length) % CONFETTI_COLORS.length],
      angle: rand() * Math.PI * 2,
      spin: (rand() - 0.5) * 14,
      flutterPhase: rand() * Math.PI * 2,
      flutterSpeed: 5 + rand() * 5,
      drag: 0.985 - rand() * 0.012,
      gravity: 440 + rand() * 180,
      life: 0,
      maxLife,
      alpha: 1,
    })
  }
  return out
}

export function createSparkleBurst({
  originX = 0,
  originY = 0,
  count = 14,
  powerMin = 80,
  powerMax = 240,
  rand = Math.random,
} = {}) {
  const out = []
  for (let i = 0; i < count; i += 1) {
    const angle = (Math.PI * 2 * i) / Math.max(1, count) + (rand() - 0.5) * 0.35
    const speed = powerMin + rand() * (powerMax - powerMin)
    out.push({
      kind: 'sparkle',
      x: originX,
      y: originY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 40,
      radius: 2 + rand() * 3.5,
      color: i % 2 === 0 ? '#fde047' : '#ffffff',
      life: 0,
      maxLife: 0.55 + rand() * 0.45,
      alpha: 1,
    })
  }
  return out
}

export function createCandleSmoke({ originX = 0, originY = 0, count = 12, rand = Math.random } = {}) {
  const out = []
  for (let i = 0; i < count; i += 1) {
    out.push({
      kind: 'smoke',
      x: originX + (rand() - 0.5) * 18,
      y: originY + (rand() - 0.5) * 4,
      vx: (rand() - 0.5) * 26,
      vy: -(48 + rand() * 52),
      radius: 4 + rand() * 5,
      color: 'rgba(226, 232, 240, 0.72)',
      life: 0,
      maxLife: 1.1 + rand() * 0.8,
      alpha: 0.75,
    })
  }
  return out
}

export function createBalloonSet({ width = 390, height = 844, count = 7, rand = Math.random } = {}) {
  const out = []
  for (let i = 0; i < count; i += 1) {
    const radius = 22 + rand() * 14
    out.push({
      id: i,
      x: Math.max(radius + 10, Math.min(width - radius - 10, rand() * width)),
      y: height * (0.28 + rand() * 0.88),
      vx: (rand() - 0.5) * 16,
      vy: -(24 + rand() * 24),
      radius,
      color: BALLOON_COLORS[i % BALLOON_COLORS.length],
      swayPhase: rand() * Math.PI * 2,
      swayFreq: 0.9 + rand() * 0.8,
      swayAmp: 14 + rand() * 14,
      popped: false,
    })
  }
  return out
}

export function stepBirthdayParticles(particles, dt, { height = 844 } = {}) {
  const safeDt = Math.max(0, Math.min(0.05, Number(dt) || 0))
  const next = []
  for (let i = 0; i < particles.length; i += 1) {
    const p = particles[i]
    p.life += safeDt
    if (p.life >= p.maxLife) continue
    if (p.kind === 'confetti') {
      const dragPow = Math.pow(p.drag, safeDt * 60)
      p.vx *= dragPow
      p.vy = p.vy * dragPow + p.gravity * safeDt
      p.flutterPhase += p.flutterSpeed * safeDt
      p.x += (p.vx + Math.sin(p.flutterPhase) * 28) * safeDt
      p.y += p.vy * safeDt
      p.angle += p.spin * safeDt
      p.alpha = Math.max(0, 1 - Math.pow(p.life / p.maxLife, 1.8))
      if (p.y > height + 40) continue
    } else if (p.kind === 'sparkle') {
      p.vx *= Math.pow(0.92, safeDt * 60)
      p.vy = p.vy * Math.pow(0.92, safeDt * 60) + 180 * safeDt
      p.x += p.vx * safeDt
      p.y += p.vy * safeDt
      p.alpha = Math.max(0, 1 - p.life / p.maxLife)
    } else if (p.kind === 'smoke') {
      p.vx += Math.sin(p.life * 5) * 14 * safeDt
      p.x += p.vx * safeDt
      p.y += p.vy * safeDt
      p.radius += 12 * safeDt
      p.alpha = Math.max(0, 0.72 * (1 - p.life / p.maxLife))
    }
    next.push(p)
  }
  return next
}

export function stepBalloons(balloons, dt, { width = 390, height = 844, time = 0, rand = Math.random } = {}) {
  const safeDt = Math.max(0, Math.min(0.05, Number(dt) || 0))
  for (let i = 0; i < balloons.length; i += 1) {
    const b = balloons[i]
    if (b.popped) continue
    const sway = Math.sin(time * b.swayFreq + b.swayPhase) * b.swayAmp
    b.x += (b.vx + sway) * safeDt
    b.y += b.vy * safeDt

    if (b.x - b.radius < 8) {
      b.x = 8 + b.radius
      b.vx = Math.abs(b.vx) * 0.85
    } else if (b.x + b.radius > width - 8) {
      b.x = width - 8 - b.radius
      b.vx = -Math.abs(b.vx) * 0.85
    }

    if (b.y + b.radius * 2 < -20) {
      b.y = height + b.radius + rand() * 80
      b.x = Math.max(b.radius + 12, Math.min(width - b.radius - 12, rand() * width))
    }
  }
  return balloons
}
