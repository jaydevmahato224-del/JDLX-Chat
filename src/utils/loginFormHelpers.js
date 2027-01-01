/**
 * Pure validation, formatting, and presentation helpers shared by ChatLogin.
 * Keeps password policy and phone/identifier normalization consistent and unit-testable.
 */

export const GENDER_OPTIONS = Object.freeze([
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
  { value: 'other', label: 'Other' },
  { value: 'prefer_not_to_say', label: 'Prefer not to say' },
])

export const SIGNUP_STEPS = Object.freeze([
  { id: 'name', label: 'Name' },
  { id: 'username', label: 'Handle' },
  { id: 'dob', label: 'Birthday' },
  { id: 'gender', label: 'About' },
  { id: 'contact', label: 'Contact' },
  { id: 'security', label: 'Password' },
])

const EMAIL_PROVIDER_RE = /(gmail|yahoo|hotmail|outlook|icloud|proton|rediff)/i
// Match the chat API, including Gmail aliases with an empty mailbox key.
const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i

export function splitFullName(fullName) {
  const clean = String(fullName || '').trim().replace(/\s+/g, ' ')
  if (!clean) return { firstName: '', lastName: '' }
  const spaceIndex = clean.indexOf(' ')
  if (spaceIndex === -1) return { firstName: clean, lastName: '' }
  return {
    firstName: clean.slice(0, spaceIndex),
    lastName: clean.slice(spaceIndex + 1).trim(),
  }
}

export function joinFullName(firstName, lastName) {
  return [String(firstName || '').trim(), String(lastName || '').trim()]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
}

export function isReservedOrEmailProviderUsername(value) {
  const clean = String(value || '').trim().toLowerCase()
  if (!clean) return false
  return clean === 'jdlx_team' || EMAIL_PROVIDER_RE.test(clean)
}

export function getEmailValidationError(email) {
  const clean = String(email || '').trim().toLowerCase()
  if (!EMAIL_RE.test(clean) || /^\.*(?:\+[^@]*)?@(?:gmail|googlemail)\.com$/.test(clean)) {
    return 'Please enter a valid email address.'
  }
  return null
}

export function getUsernameValidationError(username) {
  const clean = String(username || '').trim().toLowerCase()
  if (clean.length < 3 || clean.length > 30 || !/^[a-z0-9_]{3,30}$/.test(clean) || !/[a-z]/.test(clean)) {
    return 'Use 3–30 characters for your username and include at least one letter.'
  }
  if (EMAIL_PROVIDER_RE.test(clean)) {
    return 'Username cannot contain email service names (e.g. gmail, yahoo).'
  }
  if (clean === 'jdlx_team') {
    return 'This username is reserved for JDLX Chat Team.'
  }
  return null
}

function normalizeHandlePart(raw) {
  return String(raw || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
}

function finalizeCandidate(raw, suffix = '') {
  const sfx = String(suffix || '').replace(/[^a-z0-9_]/g, '').toLowerCase()
  const maxBaseLen = Math.max(1, 30 - sfx.length)
  let base = normalizeHandlePart(raw).slice(0, maxBaseLen).replace(/_+$/g, '')
  let candidate = `${base}${sfx}`.replace(/_+/g, '_').replace(/^_+|_+$/g, '')
  if (candidate.length > 30) {
    candidate = candidate.slice(0, 30).replace(/_+$/g, '')
  }
  if (candidate.length < 3 || !/[a-z]/.test(candidate)) return ''
  if (!/^[a-z0-9_]{3,30}$/.test(candidate)) return ''
  if (isReservedOrEmailProviderUsername(candidate)) return ''
  return candidate
}

/**
 * Generates clean, valid, human-friendly username suggestions derived from the
 * user's name (falling back to email prefix or generic word for non-Latin input).
 * Filters out reserved names and email-provider words to mirror backend rules.
 */
export function buildUsernameCandidates(
  firstName,
  lastName = '',
  { email = '', extraSeeds = null, count = 8, randomFn = Math.random } = {}
) {
  const firstRaw = normalizeHandlePart(firstName).split('_')[0] || ''
  const lastTokens = normalizeHandlePart(lastName).split('_').filter(Boolean)
  const lastRaw = lastTokens[lastTokens.length - 1] || ''
  const emailLocal = String(email || '').includes('@')
    ? normalizeHandlePart(String(email).split('@')[0])
    : ''

  const bases = []
  const pushBase = (val) => {
    const clean = normalizeHandlePart(val)
    if (clean && /[a-z]/.test(clean) && !isReservedOrEmailProviderUsername(clean)) {
      bases.push(clean)
    }
  }

  if (firstRaw && lastRaw) {
    pushBase(`${firstRaw}_${lastRaw}`)
    pushBase(`${firstRaw}${lastRaw}`)
    pushBase(`${firstRaw}_${lastRaw[0]}`)
    pushBase(`${firstRaw}${lastRaw[0]}`)
  }
  if (firstRaw) pushBase(firstRaw)
  if (lastRaw && lastRaw.length >= 3) pushBase(lastRaw)
  if (emailLocal && emailLocal.length >= 3) pushBase(emailLocal)
  if (bases.length === 0) pushBase('chat_user')

  const seen = new Set()
  const out = []
  const add = (raw, suffix = '') => {
    if (out.length >= count) return
    const c = finalizeCandidate(raw, suffix)
    if (!c || seen.has(c)) return
    seen.add(c)
    out.push(c)
  }

  // Prefer clean, digit-free name combinations first.
  for (const base of bases) {
    add(base)
  }

  // Append short, memorable numeric variants so common names always find a free handle.
  const seeds = Array.isArray(extraSeeds) && extraSeeds.length > 0
    ? extraSeeds
    : [
        String(Math.floor(10 + randomFn() * 89)),
        String(Math.floor(100 + randomFn() * 899)),
        String(Math.floor(1000 + randomFn() * 8999)),
        String(Math.floor(11 + randomFn() * 88)),
        String(Math.floor(200 + randomFn() * 799)),
      ]

  const primaryBase = bases[0]
  const altBase = bases[1] || bases[0]
  for (let i = 0; i < seeds.length && out.length < count; i += 1) {
    add(i % 2 === 0 ? primaryBase : altBase, seeds[i])
    if (out.length < count && firstRaw && firstRaw.length >= 3) {
      add(firstRaw, `_${seeds[i]}`)
    }
  }

  let fallbackAttempt = 0
  while (out.length < count && fallbackAttempt < 20) {
    fallbackAttempt += 1
    add(primaryBase, String(Math.floor(1000 + randomFn() * 8999)))
  }

  return out
}

/**
 * Routes backend/validation error messages back to the step containing that field
 * so users are never stranded on the final step reading a hidden field's error.
 */
export function getSignupStepForError(message) {
  const text = String(message || '').toLowerCase()
  if (!text) return null
  if (/full\s*name|at least 2 characters/.test(text)) return 0
  if (/username|@handle|handle|jdlx_team|email service names/.test(text)) return 1
  if (/date of birth|birth|calendar date|at least 13|under 13|parent|guardian|13–17/.test(text)) return 2
  if (/gender/.test(text)) return 3
  if (/mobile|phone|10-digit|email/.test(text)) return 4
  if (/password|terms/.test(text)) return 5
  return null
}

function shortFirstName(raw) {
  const clean = String(raw || '').trim().split(/\s+/)[0] || ''
  if (clean.length < 2) return ''
  return clean.length > 14 ? clean.slice(0, 14) : clean
}

/**
 * Local, privacy-safe Buddy guidance state & Hinglish microcopy for each step
 * of the multi-step signup wizard. Never echoes email, phone, or password.
 */
export function getSignupBuddyGuide({
  stepId = 'name',
  firstName = '',
  fullNameValid = false,
  usernameStatus = null,
  autoSuggesting = false,
  dobStatus = null,
  parentPermission = false,
  gender = '',
  email = '',
  phone = '',
  password = '',
  termsAgreed = false,
  isGoogleSignup = false,
  submitting = false,
  errorMsg = '',
} = {}) {
  const name = shortFirstName(firstName)

  if (submitting) {
    return {
      state: 'celebrate',
      expression: 'excited',
      tone: 'success',
      cueKey: 'submitting',
      message: name
        ? `Account bana raha hoon, ${name}… bas ek second!`
        : 'Account bana raha hoon… bas ek second!',
    }
  }

  if (errorMsg) {
    return {
      state: 'ouch',
      expression: 'ouch',
      tone: 'error',
      cueKey: `err-${stepId}`,
      message: 'Oops! Ek chhota sa check dekh lo, fir aage badhte hain.',
    }
  }

  if (stepId === 'name') {
    if (isGoogleSignup && fullNameValid) {
      return {
        state: 'greet',
        expression: 'happy',
        tone: 'success',
        cueKey: 'name-google',
        message: name
          ? `Hey ${name}! Naam check karke Continue dabao.`
          : 'Naam check karke Continue dabao!',
      }
    }
    if (fullNameValid) {
      return {
        state: 'celebrate',
        expression: 'happy',
        tone: 'success',
        cueKey: 'name-ok',
        message: name
          ? `Nice name, ${name}! Chalo agla step dekhte hain ✨`
          : 'Mast naam hai! Chalo agla step dekhte hain ✨',
      }
    }
    if (firstName.trim().length === 1) {
      return {
        state: 'curious',
        expression: 'curious',
        tone: 'neutral',
        cueKey: 'name-short',
        message: 'Bas ek letter aur likh do!',
      }
    }
    return {
      state: 'greet',
      expression: 'happy',
      tone: 'neutral',
      cueKey: 'name-empty',
      message: 'Hiii! Pehle apna naam batao — bas 1 minute lagega!',
    }
  }

  if (stepId === 'username') {
    if (autoSuggesting) {
      return {
        state: 'search',
        expression: 'curious',
        tone: 'neutral',
        cueKey: 'user-autosuggest',
        message: name
          ? `${name} ke liye unique @handle dhoondh raha hoon…`
          : 'Tumhare liye unique @handle dhoondh raha hoon…',
      }
    }
    if (usernameStatus?.checking) {
      return {
        state: 'search',
        expression: 'curious',
        tone: 'neutral',
        cueKey: 'user-checking',
        message: 'Check kar raha hoon ye @handle free hai ya nahi…',
      }
    }
    if (usernameStatus?.available === true) {
      return {
        state: 'wink',
        expression: 'wink',
        tone: 'success',
        cueKey: 'user-ok',
        message: 'Ye @handle available hai! Pasand na ho to change kar lo.',
      }
    }
    if (usernameStatus?.available === false) {
      return {
        state: 'think',
        expression: 'curious',
        tone: 'warn',
        cueKey: 'user-taken',
        message: 'Ye wala le liya kisi ne — neeche suggestion try karo!',
      }
    }
    if (usernameStatus?.message) {
      return {
        state: 'idle',
        expression: 'default',
        tone: 'neutral',
        cueKey: 'user-offline',
        message: 'Live check slow hai — submit pe confirm kar lenge!',
      }
    }
    return {
      state: 'guide',
      expression: 'happy',
      tone: 'neutral',
      cueKey: 'user-idle',
      message: 'Apna @handle choose karo ya niche se ek tap karo!',
    }
  }

  if (stepId === 'dob') {
    if (dobStatus?.blockedUnder13) {
      return {
        state: 'innocent',
        expression: 'curious',
        tone: 'warn',
        cueKey: 'dob-under13',
        message: 'Sorry buddy! JDLX Chat sirf 13+ users ke liye hai.',
      }
    }
    if (dobStatus?.valid && dobStatus?.requiresParentPermission) {
      if (parentPermission) {
        return {
          state: 'celebrate',
          expression: 'happy',
          tone: 'success',
          cueKey: 'dob-teen-ok',
          message: 'Awesome! Birthday wish save kar lunga 🎂 Chalo aage badho!',
        }
      }
      return {
        state: 'guide',
        expression: 'happy',
        tone: 'neutral',
        cueKey: 'dob-teen-ask',
        message: 'Bas parent/guardian permission tick karke aage badho!',
      }
    }
    if (dobStatus?.valid) {
      return {
        state: 'celebrate',
        expression: 'excited',
        tone: 'success',
        cueKey: 'dob-ok',
        message: 'Cake day note kar liya! Birthday pe special wish milega 🎂',
      }
    }
    return {
      state: 'guide',
      expression: 'happy',
      tone: 'neutral',
      cueKey: 'dob-empty',
      message: 'Apni birthday batao — private rahegi aur wish bhi bhejunga 🎂',
    }
  }

  if (stepId === 'gender') {
    if (gender) {
      return {
        state: 'celebrate',
        expression: 'happy',
        tone: 'success',
        cueKey: 'gender-ok',
        message: 'Done! Ab bas 2 chhote steps bache hain ✨',
      }
    }
    return {
      state: 'curious',
      expression: 'default',
      tone: 'neutral',
      cueKey: 'gender-empty',
      message: 'Bas ek quick tap! Ye sirf profile ke liye hai.',
    }
  }

  if (stepId === 'contact') {
    const emailOk = !getEmailValidationError(email)
    const phoneLen = String(phone || '').replace(/\D/g, '').length
    const phoneOk = phoneLen === 10
    if (emailOk && phoneOk) {
      return {
        state: 'wink',
        expression: 'wink',
        tone: 'success',
        cueKey: 'contact-ok',
        message: 'Ekdum sahi! Ab last step — password set karo.',
      }
    }
    if (isGoogleSignup) {
      return {
        state: 'guide',
        expression: 'happy',
        tone: 'neutral',
        cueKey: 'contact-google',
        message: phoneLen > 0 && !phoneOk
          ? `Bas ${10 - phoneLen} digit aur daal do!`
          : 'Email verified hai! Ab apna 10-digit number daalo.',
      }
    }
    if (email.trim() && !emailOk) {
      return {
        state: 'think',
        expression: 'curious',
        tone: 'warn',
        cueKey: 'contact-email-invalid',
        message: 'Email address thoda check kar lo (example@mail.com).',
      }
    }
    if (phoneLen > 0 && !phoneOk) {
      return {
        state: 'think',
        expression: 'curious',
        tone: 'neutral',
        cueKey: 'contact-phone-progress',
        message: `Bahut achhe! Bas ${10 - phoneLen} digit aur daalo.`,
      }
    }
    return {
      state: 'guide',
      expression: 'default',
      tone: 'neutral',
      cueKey: 'contact-empty',
      message: 'Email aur +91 mobile — taaki dost aasani se dhoondh sakein.',
    }
  }

  // stepId === 'security'
  const pwErr = getPasswordPolicyError(password)
  if (!password) {
    return {
      state: 'guide',
      expression: 'default',
      tone: 'neutral',
      cueKey: 'pw-empty',
      message: 'Last step! Strong password banao (A-Z, a-z, 0-9).',
    }
  }
  if (pwErr) {
    const reqs = getPasswordRequirements(password)
    const missing = !reqs.minLength
      ? 'Kam se kam 8 characters daalo.'
      : !reqs.hasUpper
        ? 'Ek capital letter (A-Z) add karo.'
        : !reqs.hasLower
          ? 'Ek small letter (a-z) add karo.'
          : 'Ek number (0-9) add karo.'
    return {
      state: 'think',
      expression: 'curious',
      tone: 'warn',
      cueKey: 'pw-weak',
      message: missing,
    }
  }
  if (!termsAgreed) {
    return {
      state: 'innocent',
      expression: 'happy',
      tone: 'success',
      cueKey: 'pw-ok-terms',
      message: 'Strong password! Bas Terms accept karke join kar lo.',
    }
  }
  return {
    state: 'love',
    expression: 'excited',
    tone: 'success',
    cueKey: 'all-ready',
    message: name
      ? `Sab ready, ${name}! Create account dabao 🎉`
      : 'Sab ready hai! Create account dabao 🎉',
  }
}

export function getPasswordRequirements(password) {
  const pw = password || ''
  return {
    minLength: Array.from(pw).length >= 8,
    hasUpper: /[A-Z]/.test(pw),
    hasLower: /[a-z]/.test(pw),
    hasNumber: /\p{Nd}/u.test(pw),
  }
}

export function getPasswordStrength(password) {
  if (!password) return { score: 0, label: '', color: '', textColor: '', hint: '' }
  const error = getPasswordPolicyError(password)
  const length = Array.from(password).length

  if (error && length < 8) {
    return {
      score: 1,
      label: 'Weak',
      color: 'bg-rose-500',
      textColor: 'text-rose-500',
      hint: error,
    }
  }
  if (error) {
    return {
      score: 2,
      label: 'Fair',
      color: 'bg-amber-500',
      textColor: 'text-amber-500',
      hint: error,
    }
  }
  if (length < 12 && !/[^\p{L}\p{N}]/u.test(password)) {
    return {
      score: 3,
      label: 'Good',
      color: 'bg-emerald-500',
      textColor: 'text-emerald-500',
      hint: 'Meets all password requirements.',
    }
  }
  return {
    score: 4,
    label: 'Strong',
    color: 'bg-emerald-400',
    textColor: 'text-emerald-400',
    hint: 'Meets all password requirements.',
  }
}

/**
 * Mirrors backend password rules: 8+ chars, uppercase, lowercase, and number.
 * Returns null when compliant or a user-facing error message otherwise.
 */
export function getPasswordPolicyError(password) {
  const reqs = getPasswordRequirements(password)
  if (!reqs.minLength) return 'Password must be at least 8 characters long.'
  if (!reqs.hasUpper) return 'Password must include at least one uppercase letter.'
  if (!reqs.hasLower) return 'Password must include at least one lowercase letter.'
  if (!reqs.hasNumber) return 'Password must include at least one number.'
  return null
}

/**
 * Normalize Indian mobile input by stripping leading 0 / 91 country prefix
 * before clamping to 10 digits.
 */
function stripPhonePrefix(rawValue) {
  let digits = String(rawValue || '').replace(/\D/g, '')
  if (digits.startsWith('0091')) return digits.slice(4)
  if (digits.startsWith('0')) digits = digits.replace(/^0/, '')
  if (digits.startsWith('91') && (digits.length === 12 || /^\s*\+91/.test(rawValue))) return digits.slice(2)
  return digits
}

export function normalizeIndianPhoneDigits(rawValue) {
  return stripPhonePrefix(rawValue).slice(0, 10)
}

export function formatIndianPhone(value) {
  const digits = String(value || '').replace(/\D/g, '').slice(0, 10)
  if (digits.length > 5) {
    return `${digits.slice(0, 5)} ${digits.slice(5)}`
  }
  return digits
}

export function getIdentifierType(value) {
  const clean = (value || '').trim()
  if (!clean) return null
  if (!getEmailValidationError(clean)) {
    return { kind: 'email', label: 'Email', color: 'text-sky-500' }
  }
  if (/^[+\d().\s-]+$/.test(clean) && stripPhonePrefix(clean).length === 10) {
    return { kind: 'phone', label: 'Mobile (India)', color: 'text-emerald-500' }
  }
  if (/^@?[a-zA-Z0-9_]{3,30}$/.test(clean) && /[a-z]/i.test(clean)) {
    return { kind: 'username', label: 'Username', color: 'text-amber-500' }
  }
  return null
}
