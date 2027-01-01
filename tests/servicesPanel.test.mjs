import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

// Static audit for the Admin Panel → Services inventory wiring.
// The live behavior (auth, probe mapping, secret hygiene) is covered by
// backend/tests/test_services_status.py; this pins the frontend contract
// so the section cannot silently disappear or lose its role gate.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

test('admin API exposes the services-status endpoint', () => {
  const api = read('admin-panel/src/adminApi.js')
  assert.match(api, /export async function getServicesStatus\(\)/)
  assert.match(api, /adminJson\('\/admin\/services-status'\)/)
})

test('backend registers the services-status route behind admin auth', () => {
  const routes = read('backend/admin_control_routes.py')
  assert.match(routes, /@admin_control_bp\.route\('\/admin\/services-status', methods=\['GET'\]\)/)
  assert.match(routes, /@admin_token_required\s+def admin_services_status/)
  // Presence booleans only: the report builder must never read secret
  // values into the payload (sentinel-tested in the backend suite).
  const report = routes.slice(routes.indexOf('def _build_services_report'))
  assert.equal(report.includes('SUPABASE_JWT_SECRET\'])\n'), false)
})

test('Admin Panel has a role-gated Services section with live refresh', () => {
  const panel = read('admin-panel/src/AdminPanel.jsx')
  const nav = read('admin-panel/src/navConfig.js')
  assert.match(nav, /\{ id: 'services', label: 'Services', icon: Globe[, ]/)
  assert.match(nav, /sectionId === 'services'\) return SETTINGS_ROLES\.has\(role\)/)
  assert.match(panel, /canUseSection\('services', adminRole\)/)
  assert.match(panel, /getServicesStatus/)
  assert.match(panel, /activeSection === 'services'/)
  assert.match(panel, /setInterval\(loadServices, 60000\)/)
  assert.match(panel, /Connected Services/)
  assert.match(panel, /Open dashboard/)
})
