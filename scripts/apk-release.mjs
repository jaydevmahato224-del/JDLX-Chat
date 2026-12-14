import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
// Use Capacitor's pinned manifest reader so web builds need no Android SDK.
import { readAndroidManifest } from 'native-run/dist/android/utils/apk.js'

export async function readApkInfo(path) {
  const { attributes } = await readAndroidManifest(path)
  const value = name => attributes.find(attr => attr.name === name)?.typedValue?.value
  const appId = value('package')
  const versionCode = value('versionCode')
  const versionName = value('versionName')
  if (appId !== 'in.jdlxmobile.chat' || !Number.isInteger(versionCode) || versionCode <= 0 ||
      typeof versionName !== 'string' || !versionName.trim()) {
    throw new Error('Expected a versioned JDLX Chat APK')
  }
  const bytes = readFileSync(path)
  return {
    appId, versionCode, versionName,
    sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }
}

function assertApkMatches(apk, expected, source) {
  for (const [key, value] of Object.entries(expected)) {
    if (apk[key] !== value) {
      throw new Error(`APK ${key} (${apk[key]}) differs from ${source} (${value}). Run npm run android:apk to rebuild and sync.`)
    }
  }
}

export function checkGradleVersion(apk) {
  const gradle = readFileSync('android/app/build.gradle', 'utf8')
  assertApkMatches(apk, {
    appId: gradle.match(/^\s*applicationId\s+["']([^"']+)["']/m)?.[1],
    versionCode: Number(gradle.match(/^\s*versionCode\s+(\d+)\b/m)?.[1]),
    versionName: gradle.match(/^\s*versionName\s+["']([^"']+)["']/m)?.[1],
  }, 'android/app/build.gradle')
}

export async function verifyApkRelease(directory) {
  const apk = await readApkInfo(join(directory, 'official-chat.apk'))
  const release = JSON.parse(readFileSync(join(directory, 'apk-release.json'), 'utf8'))
  const { appId, versionName, versionCode, sizeBytes, sha256 } = release
  assertApkMatches(apk, { appId, versionName, versionCode, sizeBytes, sha256 }, 'apk-release.json')
  return apk
}
