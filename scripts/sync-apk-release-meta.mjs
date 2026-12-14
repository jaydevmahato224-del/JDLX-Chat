#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { CHAT_WEBSITE } from '../src/utils/chatWebsite.js'
import { checkGradleVersion, readApkInfo } from './apk-release.mjs'

const apkPath = resolve(process.argv[2] || 'android/app/build/outputs/apk/release/app-release.apk')
const releaseMetaPath = resolve('public/downloads/apk-release.json')
const outputPath = resolve(process.argv[3] || releaseMetaPath)
const apk = await readApkInfo(apkPath)
checkGradleVersion(apk)

// The build stages a pair. A standalone sync may only describe the public APK.
if (outputPath === releaseMetaPath &&
    !readFileSync(apkPath).equals(readFileSync('public/downloads/official-chat.apk'))) {
  throw new Error('Official download differs from the build. Run npm run android:apk to publish both files.')
}

// Preserve the existing notes, download URL and update policy. Never silently
// replace malformed release settings with defaults.
const current = existsSync(releaseMetaPath) ? JSON.parse(readFileSync(releaseMetaPath, 'utf8')) : {}
if (!current || typeof current !== 'object' || Array.isArray(current)) {
  throw new Error('Invalid apk-release.json')
}
const updated = {
  ...current,
  ...apk,
  channel: current.channel || 'production',
  releasedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  downloadUrl: current.downloadUrl || `${CHAT_WEBSITE}/downloads/official-chat.apk`,
}

writeFileSync(outputPath, `${JSON.stringify(updated, null, 2)}\n`, 'utf8')
console.log(`Prepared apk-release.json for v${apk.versionName} (code ${apk.versionCode}, ${apk.sizeBytes} bytes)`)
