import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

// Regression audit for the Flow Health crash (ERR-UI on section open).
// Backend contracts: GET /features -> { flags: {...} } and
// GET /admin/innovation-analytics -> { metrics: [...] }. The panel used to
// store those wrapper objects directly, so metrics.filter(...) and the
// analytics .map(...) threw and the error boundary took over the whole app.
// The loaders must normalize both shapes (and accept bare shapes), and
// computeFlowHealth must never assume an array.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

test('backend response shapes the panel must tolerate', () => {
  const routes = read('backend/chat_innovation_routes.py')
  assert.match(routes, /success_response\(\{"flags": flags\}/)
  assert.match(routes, /success_response\(\{"metrics": rows\}/)
})

test('flow loaders normalize wrapper objects before touching state', () => {
  const panel = read('src/pages/AdminPanel.jsx')
  assert.match(panel, /result\.data\?\.metrics \?\? result\.data/)
  assert.match(panel, /Array\.isArray\(rawMetrics\) \? rawMetrics : \[\]/)
  assert.match(panel, /result\.data\?\.flags \?\? result\.data/)
  assert.match(panel, /computeFlowHealth[\s\S]*?Array\.isArray\(innovationAnalytics\) \? innovationAnalytics : \[\]/)
})

test('normalization logic yields arrays/objects for both backend shapes', () => {
  const normalizeMetrics = (data) => {
    const raw = data?.metrics ?? data
    return Array.isArray(raw) ? raw : []
  }
  const normalizeFlags = (data) => {
    const raw = data?.flags ?? data
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  }
  const rows = [{ feature_key: 'mood_connect', total_count: 7 }]
  assert.deepEqual(normalizeMetrics({ metrics: rows }), rows)
  assert.deepEqual(normalizeMetrics(rows), rows)
  assert.deepEqual(normalizeMetrics(null), [])
  assert.deepEqual(normalizeMetrics({ unexpected: true }), [])
  assert.deepEqual(normalizeMetrics({ metrics: 'nope' }), [])
  assert.deepEqual(normalizeFlags({ flags: { mood_connect: true } }), { mood_connect: true })
  assert.deepEqual(normalizeFlags({ mood_connect: true }), { mood_connect: true })
  assert.deepEqual(normalizeFlags(null), {})
  // The exact expression that used to crash must now compute hits safely.
  const metrics = normalizeMetrics({ metrics: rows })
  const hits = metrics.filter((m) => m.feature_key === 'mood_connect')
    .reduce((sum, m) => sum + Number(m.total_count || 0), 0)
  assert.equal(hits, 7)
})

test('AdminPanel Flow Health includes centralized JDLX Reconnect Control', () => {
  const panel = read('src/pages/AdminPanel.jsx')
  const api = read('src/utils/adminApi.js')
  assert.match(api, /export async function getAdminReconnectConfig/)
  assert.match(api, /export async function updateAdminReconnectConfig/)
  assert.match(api, /export async function triggerAdminReconnectRun/)
  assert.match(panel, /JDLX Reconnect Control/)
  assert.match(panel, /Save Reconnect Policy/)
  assert.match(panel, /Run Reconnect Sweep/)
})
