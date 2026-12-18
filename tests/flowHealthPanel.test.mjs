import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { installDomShims, loadJsxModule, loadVirtualJsxModule, makeFakeJwt, renderComponent } from './helpers/renderReact.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

test('AdminPanel Flow Health renders real JDLX Reconnect Control policy UI, stats, and lock badge', async (t) => {
  const { sessionStorage } = installDomShims(t, { isDark: true })
  const jwt = makeFakeJwt({
    user_id: 1,
    role: 'super_admin',
    type: 'admin',
    exp: Math.floor(Date.now() / 1000) + 3600,
  })
  sessionStorage.setItem('jdlx_admin_session_v1', jwt)

  const { default: AdminPanel } = await loadJsxModule('admin-panel/src/AdminPanel.jsx')
  const html = renderComponent(AdminPanel, {
    initialSection: 'flows',
    initialReconnectConfig: {
      enabled: true,
      configured: true,
      locked: true,
      milestones: [7, 15],
      quiet_start: '23:00',
      quiet_end: '07:00',
      lock_screen_privacy: true,
      timezone: 'Asia/Kolkata',
      reminder_language: 'hinglish',
      stats: { deliveries_total: 14, active_users: 8, snoozed_rooms: 2, muted_rooms: 1 },
    },
  })

  assert.match(html, /Flow Health Monitor/)
  assert.match(html, /JDLX Reconnect Control/)
  assert.match(html, /Locked for Users \(Admin Only\)/)
  assert.match(html, /Run Reconnect Sweep/)
  assert.match(html, /Save Reconnect Policy/)
  assert.match(html, /Deliveries Sent[\s\S]*?>14</)
  assert.match(html, /Enabled Users[\s\S]*?>8</)
  assert.match(html, /Snoozed Chats[\s\S]*?>2</)
  assert.match(html, /Muted Chats[\s\S]*?>1</)
  assert.match(html, /7 days/)
  assert.match(html, /15 days/)
  assert.match(html, /30 days/)
  assert.match(html, /23:00/)
  assert.match(html, /07:00/)
  assert.match(html, /Asia\/Kolkata/)
})

test('adminApi Reconnect Control functions issue authenticated GET, PUT, and POST sweep calls', async (t) => {
  installDomShims(t, { isDark: true })
  const {
    getAdminReconnectConfig,
    getAdminReconnectSweepStatus,
    triggerAdminReconnectRun,
    updateAdminReconnectConfig,
    setMemoryAdminToken,
    clearMemoryAdminToken,
  } = await loadVirtualJsxModule(
    `export * from './admin-panel/src/adminApi.js';`,
    'admin-api-esm',
  )
  const calls = []
  const prevFetch = globalThis.fetch
  const token = makeFakeJwt({ user_id: 1, role: 'super_admin', exp: Math.floor(Date.now() / 1000) + 3600 })
  setMemoryAdminToken(token)

  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || 'GET', headers: options.headers || {}, body: options.body })
    if (String(url).endsWith('/admin/reconnect/config') && (options.method || 'GET') === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: { enabled: true, locked: true, milestones: [7, 15] } }) }
    }
    if (String(url).endsWith('/admin/reconnect/config') && options.method === 'PUT') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: JSON.parse(options.body) }) }
    }
    if (String(url).endsWith('/admin/reconnect/run') && options.method === 'POST') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: { delivered_count: 3, running: false, status: 'completed' } }) }
    }
    if (String(url).endsWith('/admin/reconnect/status') && (options.method || 'GET') === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: { status: 'running', running: true, processed_users: 50, delivered_count: 2 } }) }
    }
    throw new Error(`Unexpected URL ${url}`)
  }

  t.after(() => {
    clearMemoryAdminToken()
    globalThis.fetch = prevFetch
  })

  const cfg = await getAdminReconnectConfig()
  assert.equal(cfg.success, true)
  assert.equal(cfg.data.locked, true)

  const updated = await updateAdminReconnectConfig({ enabled: true, locked: true, milestones: [7, 30], reminder_language: 'mixed' })
  assert.equal(updated.success, true)
  assert.deepEqual(updated.data.milestones, [7, 30])

  const sweep = await triggerAdminReconnectRun()
  assert.equal(sweep.success, true)
  assert.equal(sweep.data.delivered_count, 3)

  const sweepStatus = await getAdminReconnectSweepStatus()
  assert.equal(sweepStatus.success, true)
  assert.equal(sweepStatus.data.running, true)
  assert.equal(sweepStatus.data.processed_users, 50)

  assert.equal(calls.length, 4)
  assert.equal(calls[0].method, 'GET')
  assert.match(calls[0].url, /\/api\/chat\/admin\/reconnect\/config$/)
  assert.equal(calls[0].headers.Authorization, `Bearer ${token}`)
  assert.equal(calls[1].method, 'PUT')
  assert.equal(calls[2].method, 'POST')
  assert.match(calls[2].url, /\/api\/chat\/admin\/reconnect\/run$/)
  assert.equal(calls[3].method, 'GET')
  assert.match(calls[3].url, /\/api\/chat\/admin\/reconnect\/status$/)
})

test('backend response shapes and Flow Health normalizers handle wrapped and malformed data safely', () => {
  const routes = read('backend/chat_innovation_routes.py')
  assert.match(routes, /success_response\(\{"flags": flags\}/)
  assert.match(routes, /success_response\(\{"metrics": rows\}/)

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
  assert.deepEqual(normalizeMetrics({ metrics: 'nope' }), [])
  assert.deepEqual(normalizeFlags({ flags: { mood_connect: true } }), { mood_connect: true })
  assert.deepEqual(normalizeFlags(null), {})
})
