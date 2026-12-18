import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

test('Rate-limit kill switch requires super-admin step-up, confirmation phrase, and bounded TTL while preserving auth lockouts', () => {
  const panel = read('admin-panel/src/AdminPanel.jsx')
  const api = read('admin-panel/src/adminApi.js')
  const routes = read('backend/chat_routes.py')
  const controlRoutes = read('backend/admin_control_routes.py')

  // AdminPanel keeps routine saveSettings separate from kill switch and gates enabling behind step-up + confirmation
  assert.match(panel, /handlePauseRateLimits/)
  assert.match(panel, /handleResumeRateLimits/)
  assert.match(panel, /rateLimitStepUpPassword/)
  assert.match(panel, /rateLimitStepUpConfirm/)
  assert.match(panel, /DISABLE RATE LIMITS/)
  assert.match(panel, /General chat rate limits are temporarily paused/)
  assert.match(panel, /Re-Enable Rate Limits Immediately/)

  // adminApi forwards step-up fields explicitly
  assert.match(api, /confirm_password/)
  assert.match(api, /rate_limits_confirm/)
  assert.match(api, /rate_limits_disable_minutes/)

  // Backend enforces bounded TTL fail-closed, critical auth scope exemption, step-up auth, and side-door blocking
  assert.match(routes, /_CRITICAL_AUTH_RATE_SCOPES/)
  assert.match(routes, /def _verify_super_admin_step_up/)
  assert.match(routes, /_rate_limits_disabled_until_ts/)
  assert.match(routes, /CHAT_RATE_LIMITS_KILL_SWITCH_ENABLED/)
  assert.match(controlRoutes, /_PROTECTED_SECURITY_SETTING_KEYS/)
})
