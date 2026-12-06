import * as Sentry from '@sentry/react'

/**
 * Initialize Sentry crash reporting.
 * Reads DSN from VITE_SENTRY_DSN env var. No-op if not configured.
 */
export function initSentry() {
  const dsn = import.meta.env.VITE_SENTRY_DSN
  if (!dsn) return

  Sentry.init({
    dsn,
    tracesSampleRate: 0.1,
    environment: import.meta.env.MODE || 'production',
    release: import.meta.env.VITE_APP_VERSION || '1.0.0',
    beforeSend(event, hint) {
      // Never send sensitive data (passwords, tokens) to Sentry
      if (event.request && event.request.data) {
        const data = event.request.data
        if (data.password || data.current_password || data.new_password) {
          data.password = '[REDACTED]'
          data.current_password = '[REDACTED]'
          data.new_password = '[REDACTED]'
        }
      }
      return event
    },
  })
}
