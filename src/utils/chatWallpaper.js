import { computeScaledImageDimensions } from './imageCompression.js'

export const WALLPAPER_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif']
const MAX_PHOTO_BYTES = 24 * 1024 * 1024

export function wallpaperKey(roomId) {
  return roomId == null ? null : 'wallpaper:' + roomId
}

export function clampPercent(value, upper = 100) {
  return Math.min(upper, Math.max(0, value))
}

export function readWallpaperPhoto(record) {
  if (typeof record?.image !== 'string' || !record.image.startsWith('data:image/jpeg;base64,')) return null
  return {
    image: record.image,
    dim: Number.isFinite(record.dim) ? clampPercent(record.dim, 80) : 30,
    blur: record.blur === true,
    x: Number.isFinite(record.x) ? clampPercent(record.x) : 50,
    y: Number.isFinite(record.y) ? clampPercent(record.y) : 50,
  }
}

// Match object-fit: cover. Only the cropped axis can move.
export function moveWallpaper(start, dx, dy) {
  const { width, height, naturalWidth, naturalHeight, x, y } = start
  const scale = Math.max(width / naturalWidth, height / naturalHeight)
  const overflowX = naturalWidth * scale - width
  const overflowY = naturalHeight * scale - height
  return {
    x: overflowX > 1 ? clampPercent(x - 100 * dx / overflowX) : x,
    y: overflowY > 1 ? clampPercent(y - 100 * dy / overflowY) : y,
  }
}

// Always re-encode locally. No metadata, upload, persistent object URL or
// image bytes in the contacts dictionary that is decrypted at startup.
export async function prepareWallpaper(file) {
  if (!WALLPAPER_TYPES.includes(file.type)) throw new Error('Choose a JPG, PNG, WebP or AVIF photo.')
  if (file.size > MAX_PHOTO_BYTES) throw new Error('Choose a photo smaller than 24 MB.')
  const source = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = source
    await img.decode()
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { alpha: false })
    const render = (maxDimension, quality) => {
      const { width, height } = computeScaledImageDimensions(img.naturalWidth, img.naturalHeight, { maxDimension })
      canvas.width = width
      canvas.height = height
      ctx.imageSmoothingQuality = 'high'
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, width, height)
      ctx.drawImage(img, 0, 0, width, height)
      return canvas.toDataURL('image/jpeg', quality)
    }
    let image = render(1920, 0.86)
    if (image.length > 900000) image = render(1440, 0.78)
    const photo = readWallpaperPhoto({ image })
    if (!photo) throw new Error()
    return photo
  } catch {
    throw new Error('Could not open this photo. Try a different image.')
  } finally {
    URL.revokeObjectURL(source)
  }
}
