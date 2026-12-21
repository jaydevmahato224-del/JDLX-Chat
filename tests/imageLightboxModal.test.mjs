import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { installDomShims, loadJsxModule, renderComponent } from './helpers/renderReact.mjs'
import {
  advanceVisualRotation,
  clampZoom,
  classifySwipeGesture,
  computeDismissDragVisuals,
  computeLightboxViewportBox,
  computePinchZoom,
  computeStageMediaBounds,
  computeTapZoomTarget,
} from '../src/utils/imageViewerHelpers.js'
import { syncNativeTheme } from '../src/utils/nativePlugins.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

function baseLightboxProps(overrides = {}) {
  return {
    selectedPreviewImage: 'https://cdn.example.com/photo-1.jpg',
    setSelectedPreviewImage: () => {},
    previewImages: [
      { id: 101, url: 'https://cdn.example.com/photo-1.jpg', sender_name: 'Ravi', caption: 'Mountain trip sunrise' },
      { id: 102, url: 'https://cdn.example.com/photo-2.jpg', sender_name: 'Ravi', caption: 'Campfire evening' },
    ],
    previewIndex: 0,
    isClosingPreview: false,
    lightboxDialogRef: { current: null },
    activeConversation: { id: 1, contact_name: 'Ravi' },
    chatUser: { id: 7, profile_image: 'https://cdn.example.com/me.jpg' },
    previewZoom: 1,
    setPreviewZoom: () => {},
    panOffset: { x: 0, y: 0 },
    setPanOffset: () => {},
    previewRotation: 0,
    setPreviewRotation: () => {},
    downloadingPreview: false,
    isFullscreen: false,
    toggleFullscreen: () => {},
    previewImageFailed: false,
    setPreviewImageFailed: () => {},
    isPanningRef: { current: false },
    panStartRef: { current: { x: 0, y: 0 } },
    swipeTouchStartRef: { current: { x: 0, y: 0, active: false } },
    touchDistRef: { current: null },
    handleClosePreview: () => {},
    handleNextPreview: () => {},
    handlePrevPreview: () => {},
    handleJumpToPreview: () => {},
    handleCopyMedia: () => {},
    handleDownloadMedia: () => {},
    onForwardPreviewImage: () => {},
    isLight: false,
    ...overrides,
  }
}

test('ImageLightboxModal renders Dark & Bright themes, WhatsApp floating controls, filmstrip, and bound-checked arrows', async (t) => {
  installDomShims(t, { isDark: false })
  const { default: ImageLightboxModal } = await loadJsxModule('src/components/ImageLightboxModal.jsx')

  // Unselected image returns empty markup
  assert.equal(renderComponent(ImageLightboxModal, baseLightboxProps({ selectedPreviewImage: '' })), '')

  // Bright theme at index 0 (only Next arrow, not Previous)
  const brightHtml = renderComponent(ImageLightboxModal, baseLightboxProps({ isLight: true, previewIndex: 0 }))
  assert.match(brightHtml, /role="dialog"/)
  assert.match(brightHtml, /aria-label="Photo viewer"/)
  assert.match(brightHtml, /rgba\(248,\s*250,\s*252,\s*0\.98\)/)
  assert.match(brightHtml, /text-slate-900/)
  assert.match(brightHtml, /px-0 py-0 sm:px-16 sm:py-16/)
  assert.match(brightHtml, /rounded-none sm:rounded-2xl/)
  assert.match(brightHtml, /aria-label="Forward photo"/)
  assert.match(brightHtml, /aria-label="Download photo"/)
  assert.match(brightHtml, /aria-label="More photo options"/)
  assert.match(brightHtml, /1 \/ 2/)
  assert.match(brightHtml, /View photo 1 of 2/)
  assert.match(brightHtml, /View photo 2 of 2/)
  assert.match(brightHtml, /Mountain trip sunrise/)
  assert.match(brightHtml, /draggable="false"/)
  assert.doesNotMatch(brightHtml, /aria-label="Previous photo"/)
  assert.match(brightHtml, /aria-label="Next photo"/)
  assert.match(brightHtml, /aria-label="Next photo"[^>]*class="[^"]*opacity-95/)

  // Dark theme at index 1 with active zoom & rotation
  const darkZoomedHtml = renderComponent(
    ImageLightboxModal,
    baseLightboxProps({ isLight: false, previewIndex: 1, previewZoom: 2.25, previewRotation: 90 }),
  )
  assert.match(darkZoomedHtml, /rgba\(5,\s*5,\s*8,\s*0\.98\)/)
  assert.match(darkZoomedHtml, /225%/)
  assert.match(darkZoomedHtml, /aria-label="Reset view"/)
  assert.match(darkZoomedHtml, /aria-label="Previous photo"/)
  assert.doesNotMatch(darkZoomedHtml, /aria-label="Next photo"/)
  assert.match(darkZoomedHtml, /Campfire evening/)
})

test('ImageLightboxModal renders broken-image recovery card and protected avatar mode accurately', async (t) => {
  installDomShims(t, { isDark: true })
  const { default: ImageLightboxModal } = await loadJsxModule('src/components/ImageLightboxModal.jsx')

  const failedHtml = renderComponent(
    ImageLightboxModal,
    baseLightboxProps({
      previewImages: [{ id: 1, url: 'https://cdn.example.com/photo-1.jpg' }],
      previewImageFailed: true,
      isLight: true,
    }),
  )
  assert.match(failedHtml, /Could not load image/)
  assert.match(failedHtml, /Try again/)
  assert.doesNotMatch(failedHtml, /View photo 1 of 1/)

  // Confirmed missing media shows honest device+server wording and resend CTA.
  const unavailableHtml = renderComponent(
    ImageLightboxModal,
    baseLightboxProps({
      previewImages: [{
        id: 1,
        url: 'https://cdn.example.com/photo-1.jpg',
        sender_name: 'Ravindra',
        error_code: 'not_found',
        message: { id: 1, user_id: 99, sender_type: 'user', sender_name: 'Ravindra', media_url: 'https://cdn.example.com/photo-1.jpg' },
      }],
      previewImageFailed: true,
      onRequestResendMedia: () => {},
      isLight: false,
    }),
  )
  assert.match(unavailableHtml, /Image unavailable on this device/)
  assert.match(unavailableHtml, /Ask Ravindra to resend/)
  assert.match(unavailableHtml, /Check again/)
  assert.match(unavailableHtml, /disabled=""[^>]*aria-label="Forward photo"/)
  assert.match(unavailableHtml, /disabled=""[^>]*aria-label="Download photo"/)

  const avatarHtml = renderComponent(
    ImageLightboxModal,
    baseLightboxProps({
      selectedPreviewImage: 'https://cdn.example.com/me.jpg',
      previewImages: [{ id: 'my-avatar', url: 'https://cdn.example.com/me.jpg', is_avatar: true }],
      previewIndex: 0,
      isLight: false,
    }),
  )
  assert.match(avatarHtml, /Protected/)
  assert.match(avatarHtml, /Screenshots &amp; Downloads Disabled/)
  assert.match(avatarHtml, /aria-label="Rotate 90 degrees"/)
  assert.doesNotMatch(avatarHtml, /aria-label="Download photo"/)
  assert.doesNotMatch(avatarHtml, /aria-label="Forward photo"/)
})

test('ImageLightboxModal gesture helpers enforce zoom, pan, pinch, swipe, rotation, and viewport rules', () => {
  assert.equal(clampZoom(0.2), 1)
  assert.equal(clampZoom(9.9), 3.5)
  assert.equal(computePinchZoom(1, 100, 200), 2)

  const zoomed = computeTapZoomTarget({
    clientX: 280,
    clientY: 200,
    rect: { left: 40, top: 60, width: 300, height: 400 },
    currentZoom: 1,
    viewportWidth: 390,
    viewportHeight: 844,
  })
  assert.equal(zoomed.zoom, 2.25)
  assert.ok(zoomed.panOffset.x !== 0 || zoomed.panOffset.y !== 0)

  const reset = computeTapZoomTarget({ currentZoom: 2.25 })
  assert.deepEqual(reset, { zoom: 1, panOffset: { x: 0, y: 0 } })

  assert.equal(classifySwipeGesture({ dx: -95, dy: 5, velocityX: -0.6, canBrowse: true }), 'next')
  assert.equal(classifySwipeGesture({ dx: 95, dy: 5, velocityX: 0.6, canBrowse: true }), 'prev')
  assert.equal(classifySwipeGesture({ dx: 5, dy: 120, velocityY: 0.7, canBrowse: true }), 'dismiss')
  assert.equal(advanceVisualRotation(270, 0), 360)
  assert.equal(advanceVisualRotation(90, 0), 0)

  const drag = computeDismissDragVisuals(130)
  assert.ok(drag.scale < 1 && drag.backdropOpacity < 1)

  const vp = computeLightboxViewportBox({
    innerWidth: 390,
    innerHeight: 844,
    visualViewport: { width: 390, height: 480, offsetLeft: 0, offsetTop: 0 },
  })
  assert.equal(vp.useVisualBox, true)
  assert.equal(vp.isCompactHeight, true)

  const bounds = computeStageMediaBounds({ stageWidth: 390, stageHeight: 700, rotation: 90, isAvatar: false })
  assert.deepEqual(bounds, { maxWidth: 700, maxHeight: 390 })
})

test('App, ChatConversation, and syncNativeTheme synchronize Bright/Dark theme cleanly', async (t) => {
  installDomShims(t, { isDark: false })
  await assert.doesNotReject(() => syncNativeTheme(true))
  await assert.doesNotReject(() => syncNativeTheme(false))

  const app = read('src/App.jsx')
  const conv = read('src/pages/ChatConversation.jsx')
  assert.match(app, /syncNativeTheme\(isDark\)/)
  assert.match(app, /classList\.toggle\('light', !isDark\)/)
  assert.match(conv, /<ImageLightboxModal[\s\S]*?isLight=\{isLight\}/)
  assert.match(conv, /isLight \? 'light bg-\[#f6f7f9\]/)
})
