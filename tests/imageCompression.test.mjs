import test from 'node:test'
import assert from 'node:assert/strict'
import {
  computeScaledImageDimensions,
  formatMediaByteSize,
  getImageCompressionOptions,
  readImageHeaderDimensions,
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

test('readImageHeaderDimensions parses PNG/GIF/JPEG headers without decoding', () => {
  // PNG: signature + IHDR (width BE32 @16, height BE32 @20)
  const png = new Uint8Array(33)
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  png.set([0x49, 0x48, 0x44, 0x52], 12) // IHDR
  png[18] = 0x0f; png[19] = 0xa0; png[22] = 0x0b; png[23] = 0xb8 // 4000x3000 (BE32)
  assert.deepEqual(readImageHeaderDimensions(png), { width: 4000, height: 3000 })

  // GIF89a: width/height LE16 @6/8
  const gif = new Uint8Array(13)
  gif.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0)
  gif[6] = 0x40; gif[7] = 0x01; gif[8] = 0xc8; gif[9] = 0x00 // 320x200
  assert.deepEqual(readImageHeaderDimensions(gif), { width: 320, height: 200 })

  // JPEG: SOI + APP0(JFIF) + SOF0 (precision, height BE16, width BE16)
  const jpeg = new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x0b, 0xb8, 0x0f, 0xa0, 0x01, 0x01, 0x11, 0x00,
  ])
  assert.deepEqual(readImageHeaderDimensions(jpeg), { width: 4000, height: 3000 })

  // JPEG with EXIF orientation 6 (rotate 90 CW): dimensions swap like
  // createImageBitmap({imageOrientation:'from-image'}) would report.
  const exif = new Uint8Array([
    0xff, 0xd8,
    // APP1 Exif: 'Exif\0\0' + TIFF(II, 42, IFD0@8) 1 entry: tag 0x0112 SHORT 1 value 6
    0xff, 0xe1, 0x00, 0x22,
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    0x01, 0x00,
    0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x0b, 0xb8, 0x0f, 0xa0, 0x01, 0x01, 0x11, 0x00,
  ])
  assert.deepEqual(readImageHeaderDimensions(exif), { width: 3000, height: 4000 })

  // Unknown / truncated data falls back (null), incl. SOS before any SOF.
  assert.equal(readImageHeaderDimensions(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0x00, 0x08])), null)
  assert.equal(readImageHeaderDimensions(new Uint8Array([1, 2, 3])), null)
  assert.equal(readImageHeaderDimensions(png.slice(0, 10)), null)
  assert.equal(readImageHeaderDimensions(null), null)
})

test('formatMediaByteSize formats bytes, KB, and MB accurately', () => {
  assert.equal(formatMediaByteSize(0), '')
  assert.equal(formatMediaByteSize(512), '512 B')
  assert.equal(formatMediaByteSize(184 * 1024), '184 KB')
  assert.equal(formatMediaByteSize(1.5 * 1024 * 1024), '1.5 MB')
})
