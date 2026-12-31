import * as Sentry from '@sentry/react'

/**
 * Initialize Sentry crash reporting.
 * Reads DSN from VITE_SENTRY_DSN env var. No-op if not configured.
 *
 * Safety contract: every entry point here is fail-safe. A missing or
 * malformed DSN, or any SDK failure, must never break app startup or any
 * other flow — reporting simply stays off. Events are scrubbed before
 * sending so passwords, tokens, URLs, request bodies and user identity
 * never leave the device.
 */

let sentryInitialized = false

const SENSITIVE_KEY_PATTERN = /password|passwd|token|secret|authorization|cookie|api[_-]?key/i

export function isSentryEnabled() {
  return sentryInitialized
}

export function isValidSentryDsn(dsn) {
  if (typeof dsn !== 'string') return false
  const value = dsn.trim()
  if (!value) return false
  try {
    const url = new URL(value)
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      Boolean(url.username) &&
      Boolean(url.host) &&
      /\/\d+/.test(url.pathname)
    )
  } catch {
    return false
  }
}

export function scrubSensitiveText(text) {
  if (typeof text !== 'string') return text
  return text
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/https?:\/\/\S+/gi, '[REDACTED_URL]')
    .replace(
      /\b(password|passwd|pwd|refresh[_-]?token|access[_-]?token|auth[_-]?token|chat[_-]?token|token|secret|authorization|api[_-]?key)\b(\s*[:=]\s*)\S+/gi,
      '$1$2[REDACTED]',
    )
    .replace(/[A-Za-z0-9_-]{40,}/g, '[REDACTED]')
}

export function scrubSentryEvent(event) {
  try {
    if (!event || typeof event !== 'object') return event
    event.user = undefined
    // Console, navigation and request breadcrumbs can carry private text,
    // deep links and query strings that never appear in the error itself.
    delete event.breadcrumbs
    if (event.request && typeof event.request === 'object') {
      delete event.request.data
      delete event.request.cookies
      delete event.request.query_string
      if (typeof event.request.url === 'string') {
        event.request.url = scrubSensitiveText(event.request.url)
      }
      if (event.request.headers && typeof event.request.headers === 'object') {
        for (const key of Object.keys(event.request.headers)) {
          if (/authorization|cookie/i.test(key)) {
            event.request.headers[key] = '[REDACTED]'
          }
        }
      }
    }
    if (event.extra && typeof event.extra === 'object') {
      for (const key of Object.keys(event.extra)) {
        if (SENSITIVE_KEY_PATTERN.test(key)) {
          event.extra[key] = '[REDACTED]'
        } else if (event.extra[key] && typeof event.extra[key] === 'object') {
          delete event.extra[key]
        } else if (typeof event.extra[key] === 'string') {
          event.extra[key] = scrubSensitiveText(event.extra[key])
        }
      }
    }
    if (Array.isArray(event.exception?.values)) {
      for (const value of event.exception.values) {
        if (value && typeof value.value === 'string') {
          value.value = scrubSensitiveText(value.value)
        }
      }
    }
    if (typeof event.message === 'string') {
      event.message = scrubSensitiveText(event.message)
    } else if (event.message && typeof event.message.message === 'string') {
      event.message.message = scrubSensitiveText(event.message.message)
    }
    return event
  } catch {
    return null
  }
}

export function initSentry() {
  try {
    if (sentryInitialized) return
    const dsn = import.meta.env?.VITE_SENTRY_DSN
    if (!isValidSentryDsn(dsn)) return

    Sentry.init({
      dsn: dsn.trim(),
      sendDefaultPii: false,
      tracesSampleRate: 0,
      environment: import.meta.env?.MODE || 'production',
      release: import.meta.env?.VITE_APP_VERSION || '1.0.0',
      beforeSend(event) {
        return scrubSentryEvent(event)
      },
    })
    sentryInitialized = true
  } catch {
    sentryInitialized = false
  }
}

/**
 * Report an error to Sentry without ever throwing into the caller.
 * Returns true when the error was handed to the SDK, false when reporting
 * is disabled or the report could not be queued.
 */
export function captureSafeException(error, extra) {
  try {
    if (!sentryInitialized || !error) return false
    Sentry.captureException(error, extra && typeof extra === 'object' ? { extra } : undefined)
    return true
  } catch {
    return false
  }
}

/**
 * Forward native Android crash reports (saved on-device by
 * NativeCrashReporter) to Sentry, then clear them. Fire-and-forget:
 * never rejects, never blocks startup. When Sentry is not configured the
 * stored reports are left untouched so a later build that sets a DSN can
 * still deliver them.
 */
export async function flushPendingNativeCrashes() {
  try {
    if (!sentryInitialized) return 0
    const { Capacitor, registerPlugin } = await import('@capacitor/core')
    if (!Capacitor.isNativePlatform()) return 0
    const CallBridge = registerPlugin('CallBridge')
    const result = await CallBridge.getPendingCrashReports()
    const reports = Array.isArray(result?.reports) ? result.reports : []
    if (!reports.length) return 0

    let delivered = 0
    for (const report of reports) {
      try {
        const text = typeof report === 'string' ? report : JSON.stringify(report || '')
        Sentry.captureMessage('Native Android crash', {
          level: 'fatal',
          extra: { native_crash_report: text.slice(0, 8000) },
        })
        delivered += 1
      } catch {
        /* keep going with the remaining reports */
      }
    }
    if (delivered > 0) {
      try {
        await CallBridge.clearPendingCrashReports()
      } catch {
        /* clearing is best-effort */
      }
    }
    return delivered
  } catch {
    return 0
  }
}
