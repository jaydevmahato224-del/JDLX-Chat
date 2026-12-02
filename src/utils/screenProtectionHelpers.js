/**
 * Pure policy helpers for screen capture protection vs blur-blanking behavior.
 * Kept framework-free so Node tests can verify clipboard & debounce rules directly.
 */

export const BLUR_BLANK_DEBOUNCE_MS = 350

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
