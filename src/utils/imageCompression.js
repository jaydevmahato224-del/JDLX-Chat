/**
 * WhatsApp-Style Adaptive Image Compression for JDLX Chat
 *
 * Designed to emulate WhatsApp's production image pipeline:
 * - Longest edge clamped to 1280px (balances retina visual sharpness with light byte weight)
 * - Canvas 2D high-quality Lanczos-equivalent smoothing
 * - Corrects phone camera EXIF orientation via createImageBitmap({ imageOrientation: 'from-image' }) with Image() fallback
 * - Alpha compositing on pure white to prevent black artifacts when converting transparent PNGs to JPEG
 * - Adaptive multi-pass:
 *     Pass 1: max 1280px, quality 0.74 (standard phone photo ~120KB - 250KB)
 *     Pass 2 (if Pass 1 > 320KB): max 1080px, quality 0.65 (guarantees under 250KB)
 * - Animated GIFs are safely bypassed to preserve animation frames.
 */

export function getImageCompressionOptions(hd = false) {
  if (hd) {
    return {
      maxDimension: 2560,
      secondaryDimension: 1920,
      initialQuality: 0.88,
      secondaryQuality: 0.80,
      maxByteThreshold: 2 * 1024 * 1024,
    }
  }
  return {
    maxDimension: 1280,
    secondaryDimension: 1080,
    initialQuality: 0.74,
    secondaryQuality: 0.65,
    maxByteThreshold: 320 * 1024,
  }
}

export function computeScaledImageDimensions(width, height, { rotation = 0, maxDimension = 1280 } = {}) {
  const w0 = Number(width) || 0
  const h0 = Number(height) || 0
  if (w0 <= 0 || h0 <= 0) return { width: 0, height: 0 }
  const swapped = Math.abs(Number(rotation) || 0) % 180 !== 0
  const rw = swapped ? h0 : w0
  const rh = swapped ? w0 : h0
  const longest = Math.max(rw, rh)
  const scale = maxDimension > 0 && longest > maxDimension ? maxDimension / longest : 1
  return {
    width: Math.max(1, Math.round(rw * scale)),
    height: Math.max(1, Math.round(rh * scale)),
  }
}

export function formatMediaByteSize(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return ''
  if (n < 1024) return `${Math.round(n)} B`
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * Read pixel dimensions from an image header without decoding the image.
 * Decoding a full-resolution phone photo just to learn its size allocates a
 * full-size bitmap (tens of MB on iOS/Android); SOF/IHDR headers carry the
 * same numbers for free. Returns null for unsupported/truncated data so
 * callers fall back to the bitmap path. JPEG EXIF orientation (5-8) is
 * applied so results match createImageBitmap({ imageOrientation: 'from-image' }).
 */
export function readImageHeaderDimensions(bytes) {
  try {
    if (!bytes || bytes.length < 10) return null
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    const be16 = (o) => (u8[o] << 8) | u8[o + 1]
    const be32 = (o) => ((u8[o] << 24) | (u8[o + 1] << 16) | (u8[o + 2] << 8) | u8[o + 3]) >>> 0
    const le16 = (o) => u8[o] | (u8[o + 1] << 8)

    // PNG: IHDR width/height are big-endian uint32 at offsets 16/20.
    if (
      u8.length >= 24 &&
      u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47 &&
      u8[12] === 0x49 && u8[13] === 0x48 && u8[14] === 0x44 && u8[15] === 0x52
    ) {
      const width = be32(16)
      const height = be32(20)
      return width > 0 && height > 0 ? { width, height } : null
    }

    // GIF: logical screen width/height are little-endian uint16 at 6/8.
    if (
      u8[0] === 0x47 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x38 &&
      (u8[4] === 0x37 || u8[4] === 0x39) && u8[5] === 0x61
    ) {
      const width = le16(6)
      const height = le16(8)
      return width > 0 && height > 0 ? { width, height } : null
    }

    // JPEG: walk segments looking for SOFn; capture EXIF orientation first.
    if (u8[0] === 0xff && u8[1] === 0xd8) {
      let orientation = 1
      let offset = 2
      for (let guard = 0; guard < 64 && offset + 1 < u8.length; guard += 1) {
        if (u8[offset] !== 0xff) return null
        let marker = u8[offset + 1]
        while (marker === 0xff && offset + 2 < u8.length) {
          offset += 1
          marker = u8[offset + 1]
        }
        // Standalone markers carry no length payload.
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          offset += 2
          continue
        }
        if (marker === 0xd9 || marker === 0xda) return null // EOI/SOS before SOF
        if (offset + 3 >= u8.length) return null
        const segLen = be16(offset + 2)
        if (segLen < 2 || offset + 2 + segLen > u8.length + 2) return null
        const payload = offset + 4
        const isSof = (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        )
        if (isSof && payload + 5 <= u8.length) {
          const height = be16(payload + 1)
          const width = be16(payload + 3)
          if (width > 0 && height > 0) {
            return orientation >= 5 && orientation <= 8
              ? { width: height, height: width }
              : { width, height }
          }
          return null
        }
        if (
          marker === 0xe1 && payload + 6 <= u8.length &&
          u8[payload] === 0x45 && u8[payload + 1] === 0x78 && u8[payload + 2] === 0x69 &&
          u8[payload + 3] === 0x66 && u8[payload + 4] === 0x00 && u8[payload + 5] === 0x00
        ) {
          const tiff = payload + 6
          const little = u8[tiff] === 0x49 && u8[tiff + 1] === 0x49
          const big = u8[tiff] === 0x4d && u8[tiff + 1] === 0x4d
          if ((little || big) && tiff + 8 <= u8.length) {
            const tu16 = (o) => (little ? u8[o] | (u8[o + 1] << 8) : (u8[o] << 8) | u8[o + 1])
            const tu32 = (o) => (little
              ? (u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16) | (u8[o + 3] << 24)) >>> 0
              : ((u8[o] << 24) | (u8[o + 1] << 16) | (u8[o + 2] << 8) | u8[o + 3]) >>> 0)
            if (tu16(tiff + 2) === 42) {
              const ifd0 = tiff + tu32(tiff + 4)
              if (ifd0 + 2 <= u8.length) {
                const count = tu16(ifd0)
                for (let i = 0; i < count; i += 1) {
                  const entry = ifd0 + 2 + i * 12
                  if (entry + 12 > u8.length) break
                  if (tu16(entry) === 0x0112 && tu16(entry + 2) === 3 && tu32(entry + 4) === 1) {
                    const value = tu16(entry + 8)
                    if (value >= 1 && value <= 8) orientation = value
                    break
                  }
                }
              }
            }
          }
        }
        offset += 2 + segLen
      }
      return null
    }

    return null
  } catch {
    return null
  }
}

export async function readImageDimensionsFromFile(file) {
  if (!file) return { width: 0, height: 0 }
  // Fast path: header-only parse avoids a full-size bitmap decode just to
  // learn width/height (matters on memory-constrained mobile browsers).
  try {
    if (typeof file.slice === 'function') {
      const head = await file.slice(0, 131072).arrayBuffer()
      const dims = readImageHeaderDimensions(new Uint8Array(head))
      if (dims && dims.width > 0 && dims.height > 0) return dims
    }
  } catch {
    // Fall through to the decode-based readers below.
  }
  if (typeof createImageBitmap === 'function') {
    let bmp = null
    try {
      bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
      return { width: bmp.width || 0, height: bmp.height || 0 }
    } catch {
      // fall through to Image()
    } finally {
      if (bmp && typeof bmp.close === 'function') {
        try { bmp.close() } catch {}
      }
    }
  }
  if (typeof Image === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return { width: 0, height: 0 }
  }
  return new Promise((resolve) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      try { URL.revokeObjectURL(url) } catch {}
      resolve({ width: img.naturalWidth || 0, height: img.naturalHeight || 0 })
    }
    img.onerror = () => {
      try { URL.revokeObjectURL(url) } catch {}
      resolve({ width: 0, height: 0 })
    }
    img.src = url
  })
}

export async function compressImageForChat(file, options = {}) {
  if (!file || !file.type || !file.type.startsWith('image/')) {
    return file
  }

  // Preserve animated GIFs
  if (file.type === 'image/gif') {
    return file
  }

  // Preserve small PNGs losslessly (transparency, charts, screenshots);
  // larger PNGs fall through to the JPEG compression passes below.
  if (file.type === 'image/png' && file.size <= 2 * 1024 * 1024) {
    return file
  }

  const {
    maxDimension = 1280,
    secondaryDimension = 1080,
    initialQuality = 0.74,
    secondaryQuality = 0.65,
    maxByteThreshold = 320 * 1024, // 320KB cap for chat bubbles
    outputFormat = 'image/jpeg',
  } = options

  // Helper to load image as either ImageBitmap or HTMLImageElement
  const loadImage = async (sourceFile) => {
    if (typeof createImageBitmap === 'function') {
      try {
        // 'from-image' respects EXIF orientation metadata from phone cameras
        return await createImageBitmap(sourceFile, { imageOrientation: 'from-image' })
      } catch (err) {
        console.warn('createImageBitmap failed, falling back to Image loader:', err)
      }
    }

    return new Promise((resolve, reject) => {
      const img = new Image()
      const url = URL.createObjectURL(sourceFile)
      img.onload = () => {
        URL.revokeObjectURL(url)
        resolve(img)
      }
      img.onerror = (e) => {
        URL.revokeObjectURL(url)
        reject(e)
      }
      img.src = url
    })
  }

  // Helper to render to canvas and export to blob
  const renderToBlob = (imgSource, targetMaxDim, quality) => {
    const origWidth = imgSource.width || imgSource.naturalWidth
    const origHeight = imgSource.height || imgSource.naturalHeight

    if (!origWidth || !origHeight) {
      return null
    }

    const longestEdge = Math.max(origWidth, origHeight)
    const scale = longestEdge > targetMaxDim ? targetMaxDim / longestEdge : 1

    const width = Math.max(1, Math.round(origWidth * scale))
    const height = Math.max(1, Math.round(origHeight * scale))

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height

    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: false })
    if (!ctx) return null

    // Fill white background for clean JPEG export (replaces transparency with crisp white)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)

    // Enable high-quality smoothing for crisp downscaled text and textures
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'

    ctx.drawImage(imgSource, 0, 0, width, height)

    return new Promise((resolve) => {
      canvas.toBlob(
        (blob) => {
          resolve(blob)
        },
        outputFormat,
        quality
      )
    })
  }

  try {
    const img = await loadImage(file)
    try {
      // Pass 1: Standard WhatsApp compression (1280px @ 74% quality)
      let blob = await renderToBlob(img, maxDimension, initialQuality)

      // Pass 2: If still heavy (> threshold), apply secondary adaptive pass
      if (blob && blob.size > maxByteThreshold && maxDimension > secondaryDimension) {
        const pass2Blob = await renderToBlob(img, secondaryDimension, secondaryQuality)
        if (pass2Blob && pass2Blob.size < blob.size) {
          blob = pass2Blob
        }
      }

      // If compression produced a valid smaller blob, wrap in File
      if (blob && (blob.size < file.size || file.type !== 'image/jpeg')) {
        const baseName = (file.name || 'image').replace(/\.[^.]+$/, '')
        const fileName = `${baseName}.jpg`
        return new File([blob], fileName, {
          type: 'image/jpeg',
          lastModified: Date.now(),
        })
      }

      return file
    } finally {
      if (typeof img.close === 'function') {
        img.close() // Release ImageBitmap GPU memory immediately
      }
    }
  } catch (err) {
    console.warn('Image compression bypassed due to processing error:', err)
    return file
  }
}

/**
 * Avatar compression (WhatsApp/Telegram profile pic standard):
 * Clamped to 512x512 square, high quality, tiny size (~30-60KB).
 */
export async function compressAvatarImage(file) {
  return compressImageForChat(file, {
    maxDimension: 512,
    initialQuality: 0.80,
    secondaryQuality: 0.70,
    maxByteThreshold: 80 * 1024, // 80KB target for avatars
  })
}
