import test from 'node:test'
import assert from 'node:assert/strict'
import {
  computeScaledImageDimensions,
  formatMediaByteSize,
  getImageCompressionOptions,
} from '../src/utils/imageCompression.js'

test('getImageCompressionOptions separates Standard and HD compression profiles', () => {
  const std = getImageCompressionOptions(false)
  assert.equal(std.maxDimension, 1280)
  assert.equal(std.secondaryDimension, 1080)
  assert.equal(std.maxByteThreshold, 320 * 1024)

  const hd = getImageCompressionOptions(true)
  assert.equal(hd.maxDimension, 2560)
  assert.equal(hd.secondaryDimension, 1920)
  assert.ok(hd.initialQuality > std.initialQuality)
  assert.ok(hd.maxByteThreshold > std.maxByteThreshold)
})

test('computeScaledImageDimensions handles rotation and never upscales smaller images', () => {
  assert.deepEqual(
    computeScaledImageDimensions(4000, 3000, { rotation: 0, maxDimension: 1280 }),
    { width: 1280, height: 960 }
  )
  assert.deepEqual(
    computeScaledImageDimensions(4000, 3000, { rotation: 90, maxDimension: 1280 }),
    { width: 960, height: 1280 }
  )
  assert.deepEqual(
    computeScaledImageDimensions(4000, 3000, { rotation: 0, maxDimension: 2560 }),
    { width: 2560, height: 1920 }
  )
  // Small images keep original dimensions
  assert.deepEqual(
    computeScaledImageDimensions(800, 600, { rotation: 270, maxDimension: 1280 }),
    { width: 600, height: 800 }
  )
  // GIF / unlimited (maxDimension = 0) preserves dimensions
  assert.deepEqual(
    computeScaledImageDimensions(1920, 1080, { rotation: 0, maxDimension: 0 }),
    { width: 1920, height: 1080 }
  )
  assert.deepEqual(computeScaledImageDimensions(0, 0), { width: 0, height: 0 })
})

test('formatMediaByteSize formats bytes, KB, and MB accurately', () => {
  assert.equal(formatMediaByteSize(0), '')
  assert.equal(formatMediaByteSize(512), '512 B')
  assert.equal(formatMediaByteSize(184 * 1024), '184 KB')
  assert.equal(formatMediaByteSize(1.5 * 1024 * 1024), '1.5 MB')
})
