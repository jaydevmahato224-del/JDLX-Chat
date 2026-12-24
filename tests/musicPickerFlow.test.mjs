import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const page = readFileSync(new URL('../src/pages/ChatConversation.jsx', import.meta.url), 'utf8')
const sheet = readFileSync(new URL('../src/vibe/MusicSheet.jsx', import.meta.url), 'utf8')
const plugin = readFileSync(new URL('../android/app/src/main/java/in/jdlxmobile/chat/AppPermissionsPlugin.java', import.meta.url), 'utf8')
const manifest = readFileSync(new URL('../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8')

test('attachment Music tile opens the in-app music menu with a device-audio action', () => {
  assert.match(page, /openMusic\('chat', \{ roomId: activeRoomId, onDeviceAudio: handleDeviceAudioPick \}\)/)
  assert.match(page, /const handleDeviceAudioPick = useCallback\(async \(\) => \{/)
  // Device picker still uses the shared hidden file input as an audio file.
  assert.match(page, /fileInputRef\.current\.accept = 'audio\/\*'/)
  assert.match(page, /fileInputRef\.current\.click\(\)/)
  // The menu offers the device action inside the music sheet.
  assert.match(sheet, /panel\.onDeviceAudio/)
  assert.match(sheet, /Send from device/)
})

test('APK asks for media-audio permission before the picker; denial never blocks SAF', () => {
  assert.match(page, /if \(isCapacitorNative\(\)\) \{/)
  assert.match(page, /await requestSingleAppPermission\('mediaAudio'\)/)
  // Picker opens after the permission attempt regardless of its outcome.
  const handler = page.slice(page.indexOf('const handleDeviceAudioPick'), page.indexOf('const handleSelectConversation'))
  assert.ok(handler.indexOf('requestSingleAppPermission') < handler.indexOf("fileInputRef.current.click()"))
  assert.match(plugin, /ALIAS_MEDIA_AUDIO = "mediaAudio"/)
  assert.match(plugin, /Manifest\.permission\.READ_MEDIA_AUDIO/)
  assert.match(plugin, /Build\.VERSION_CODES\.TIRAMISU/)
  assert.match(manifest, /android\.permission\.READ_MEDIA_AUDIO/)
})

test('existing Vibe tile and flag gating are untouched', () => {
  assert.match(page, /const withMusic = !isTeamSystemIdentity\(activeConversation\) && \(featureFlags\.music_share \|\| featureFlags\.music_listen\)/)
  assert.match(page, /openMusic\('chat', \{ roomId: activeRoomId \}\)/)
})
