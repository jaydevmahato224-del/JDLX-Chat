/**
 * Pure policy helpers for screen capture protection vs blur-blanking behavior.
 * Kept framework-free so Node tests can verify clipboard & debounce rules directly.
 */

export const BLUR_BLANK_DEBOUNCE_MS = 350

// Both the synchronous cover and the dismissible React screen are public
// surfaces. Keep their text independent of contact, room and account data.
export const SHIELD_TEXT = {
  brand: 'JDLX Chat',
  status: 'Privacy Shield active',
  title: 'Your screen is hidden',
  description: 'Screenshots and screen recordings are restricted here to protect your privacy.',
}

/**
 * Clipboard replacement must only fire on genuine screenshot/capture signals
 * (PrintScreen key or Android's ScreenCaptureCallback), never on ordinary
 * tab switches, focus changes, permission dialogs, file pickers, or keyboard chords.
 */
export const CAPTURE_CLIPBOARD_SOURCES = new Set([
  'printscreen',
  'android_system_capture',
])

export function shouldOverwriteClipboardForCaptureSource(source) {
  return CAPTURE_CLIPBOARD_SOURCES.has(String(source || '').toLowerCase())
}
