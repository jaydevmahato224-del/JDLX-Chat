import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

// Exercise the real npm entry points in a disposable project. Only the SDK,
// Gradle and web sync are substituted so the tests need no keys or emulator.
function setupProject(t) {
  const root = mkdtempSync(join(tmpdir(), 'jdlx-apk-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  function write(relativePath, contents, mode = 0o644) {
    const path = join(root, relativePath)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, contents, { mode })
  }

  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  pkg.scripts['android:sync'] = 'mkdir -p dist/downloads && cp public/downloads/official-chat.apk dist/downloads/official-chat.apk'
  write('package.json', JSON.stringify(pkg))
  mkdirSync(join(root, 'scripts'))
  copyFileSync(new URL('../scripts/build-android-apk.sh', import.meta.url), join(root, 'scripts/build-android-apk.sh'))
  write('android/gradlew', `#!/bin/sh
set -eu
case "$1" in
  assembleDebug) variant=debug ;;
  assembleRelease) variant=release ;;
  *) exit 1 ;;
esac
dir="app/build/outputs/apk/$variant"
mkdir -p "$dir"
echo "$variant" > "$dir/app-$variant.apk"
`, 0o755)
  write('android/keystore.properties', '')
  write('sdk/build-tools/35/apksigner', `#!/bin/sh
test "$1" = verify && test "$(cat "$2")" = release && test "$FAIL_VERIFY" != yes
`, 0o755)
  const downloads = ['public/downloads', 'backend/static/downloads', 'dist/downloads']
    .map(dir => join(root, dir, 'official-chat.apk'))
  for (const download of downloads) {
    mkdirSync(dirname(download), { recursive: true })
    writeFileSync(download, 'previous signed release\n')
  }
  return {
    root,
    run(script, env = {}) {
      execFileSync('npm', ['run', script], {
        cwd: root,
        env: { ...process.env, ANDROID_HOME: join(root, 'sdk'), ...env },
        stdio: ['ignore', 'ignore', 'inherit'],
      })
    },
    checkDownloads(expected) {
      for (const path of downloads) assert.equal(readFileSync(path, 'utf8'), expected)
    },
  }
}

test('debug builds only publish an APK in the Android debug output', t => {
  const project = setupProject(t)
  rmSync(join(project.root, 'android/keystore.properties'))
  project.run('android:apk:debug')
  assert.equal(readFileSync(join(project.root, 'android/app/build/outputs/apk/debug/app-debug.apk'), 'utf8'), 'debug\n')
  project.checkDownloads('previous signed release\n')
})

test('a verified release updates all official download copies', t => {
  const project = setupProject(t)
  project.run('android:apk')
  project.checkDownloads('release\n')
})

test('an unsigned or unverified release keeps existing downloads available', t => {
  const project = setupProject(t)
  assert.throws(() => project.run('android:apk', { FAIL_VERIFY: 'yes' }), { status: 1 })
  project.checkDownloads('previous signed release\n')
  rmSync(join(project.root, 'android/keystore.properties'))
  assert.throws(() => project.run('android:apk'), { status: 1 })
  project.checkDownloads('previous signed release\n')
})
