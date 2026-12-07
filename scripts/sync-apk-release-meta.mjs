#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const apkPath = resolve(process.argv[2] || 'android/app/build/outputs/apk/release/app-release.apk')
const gradlePath = resolve('android/app/build.gradle')
const releaseMetaPath = resolve('public/downloads/apk-release.json')

const gradleSrc = readFileSync(gradlePath, 'utf8')
const codeMatch = gradleSrc.match(/versionCode\s+(\d+)/)
const nameMatch = gradleSrc.match(/versionName\s+["']([^"']+)["']/)
if (!codeMatch || !nameMatch) {
  throw new Error('Could not read versionCode/versionName from android/app/build.gradle')
}

const versionCode = Number.parseInt(codeMatch[1], 10)
const versionName = nameMatch[1].trim()
const sizeBytes = statSync(apkPath).size
const sha256 = createHash('sha256').update(readFileSync(apkPath)).digest('hex')

let current = {}
try {
  current = JSON.parse(readFileSync(releaseMetaPath, 'utf8'))
} catch {
  current = {}
}

const updated = {
  ...current,
  appId: current.appId || 'in.jdlxmobile.chat',
  versionName,
  versionCode,
  channel: current.channel || 'production',
  releasedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  sizeBytes,
  sha256,
  downloadUrl: current.downloadUrl || 'https://jdlx-chat.vercel.app/downloads/official-chat.apk',
  fallbackDownloadUrl: current.fallbackDownloadUrl || 'https://chat.jdlxmobile.in/downloads/official-chat.apk',
}

writeFileSync(releaseMetaPath, `${JSON.stringify(updated, null, 2)}\n`, 'utf8')
console.log(`Synced apk-release.json: v${versionName} (code ${versionCode}, ${sizeBytes} bytes)`)
