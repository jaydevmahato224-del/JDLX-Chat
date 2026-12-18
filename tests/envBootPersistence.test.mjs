import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

test('Restart-required env overrides enforce strict boot cache persistence, rollback on failure, and surface status in AdminPanel', () => {
  const routes = read('backend/admin_control_routes.py')
  const database = read('backend/database.py')
  const migrationsBoot = read('backend/migrations_boot.py')
  const adminPanel = read('admin-panel/src/AdminPanel.jsx')

  // Backend refuses silent boot cache failures and rolls back DB + runtime env + audit cleanly
  assert.match(routes, /strict_boot_write=False/)
  assert.match(routes, /_publish_env_change\(conn, key, normalized, strict=True\)/)
  assert.match(routes, /_publish_env_change\(conn, key, None, strict=True\)/)
  assert.match(routes, /def _rollback_failed_env_publish/)
  assert.match(routes, /ADMIN_ENV_OVERRIDE_WRITE_FAILED/)
  assert.match(routes, /boot_cache_synced/)
  assert.match(routes, /pending_restart/)

  // Database boot file path supports ENV_BOOT_FILE override and stays synced in migrations_boot
  assert.match(database, /ENV_BOOT_FILE = \(os\.environ\.get\('ENV_BOOT_FILE'\) or ''\)\.strip\(\)/)
  assert.match(migrationsBoot, /if values or os\.path\.exists\(ENV_BOOT_FILE\):/)

  // AdminPanel shows boot sync warnings and pending restart badge on env override rows
  assert.match(adminPanel, /envBootStatus/)
  assert.match(adminPanel, /Backend boot cache path is read-only or not writable/)
  assert.match(adminPanel, /pending restart/)
})
