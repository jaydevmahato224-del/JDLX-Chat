import assert from 'node:assert/strict'
import test from 'node:test'
import {
  moveWallpaper, prepareWallpaper, readWallpaperPhoto, wallpaperKey,
} from '../src/utils/chatWallpaper.js'

test('wallpaper settings are room-specific and accept only a local JPEG', () => {
  assert.equal(wallpaperKey(null), null)
  assert.equal(wallpaperKey(42), wallpaperKey('42'))
  assert.notEqual(wallpaperKey(42), '42')
  assert.notEqual(wallpaperKey(42), 'nickname:room:42')
  assert.notEqual(wallpaperKey(42), wallpaperKey(4))
  assert.equal(readWallpaperPhoto({ image: 'https://example.com/photo.jpg' }), null)
  assert.equal(readWallpaperPhoto({ image: 'data:image/svg+xml;base64,xxx' }), null)
  const image = 'data:image/jpeg;base64,/9j/2Q=='
  assert.deepEqual(readWallpaperPhoto({ image, dim: 90, x: -50, y: Infinity, blur: 'true' }),
    { image, dim: 80, x: 0, y: 50, blur: false })
  assert.deepEqual(readWallpaperPhoto({ image, dim: 0, blur: true }),
    { image, dim: 0, x: 50, y: 50, blur: true })
})

test('wallpaper drag uses the visible crop and never uncovers a blank edge', () => {
  const start = { width: 200, height: 200, x: 50, y: 50, naturalWidth: 800, naturalHeight: 400 }
  assert.deepEqual(moveWallpaper(start, 50, -40), { x: 25, y: 50 })
  assert.deepEqual(moveWallpaper(start, 900, 0), { x: 0, y: 50 })
  const tall = { ...start, naturalWidth: 200 }
  assert.deepEqual(moveWallpaper(tall, 30, -1000), { x: 50, y: 100 })
  assert.deepEqual(moveWallpaper({ ...start, height: 100 }, 500, 500), { x: 50, y: 50 })
})

test('reject unsupported or oversized gallery files before decoding', async () => {
  await assert.rejects(prepareWallpaper({ type: 'video/mp4' }), /Choose a JPG/)
  await assert.rejects(prepareWallpaper({ type: 'image/png', size: 25 * 1024 ** 2 }), /24 MB/)
})
