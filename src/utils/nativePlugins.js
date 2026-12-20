import { Capacitor } from '@capacitor/core'
import { SplashScreen } from '@capacitor/splash-screen'
import { StatusBar } from '@capacitor/status-bar'
import { Keyboard } from '@capacitor/keyboard'

function resolveInitialNativeDark() {
  try {
    const saved = localStorage.getItem('jdlx_chat_theme')
    if (saved === 'light') return false
    if (saved === 'dark') return true
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches
    }
  } catch {
    /* ignore storage errors */
  }
  return true
}

/**
 * Keep Android StatusBar & Keyboard appearance synchronized with Bright/Dark theme.
 * No-op on web/browser.
 */
export async function syncNativeTheme(isDark = true) {
  if (!Capacitor.isNativePlatform()) return
  try {
    await StatusBar.setStyle({ style: isDark ? 'DARK' : 'LIGHT' })
    await StatusBar.setBackgroundColor({ color: isDark ? '#09090b' : '#f6f7f9' })
  } catch {
    /* status bar not available */
  }
  try {
    await Keyboard.setStyle({ style: isDark ? 'DARK' : 'LIGHT' })
  } catch {
    /* keyboard plugin not available */
  }
}

/**
 * Initialize native Capacitor plugins for the Android APK.
 * No-op on web/browser.
 */
export async function initNativePlugins() {
  if (!Capacitor.isNativePlatform()) return

  const isDark = resolveInitialNativeDark()
  // Sync chrome and keyboard resize mode concurrently so native splash dismissal
  // waits only for the first painted WebView frame, not sequential IPC calls.
  syncNativeTheme(isDark).catch(() => {})
  try {
    Keyboard.setResizeMode({ mode: 'body' }).catch(() => {})
  } catch {
    /* keyboard plugin not available */
  }

  try {
    // Wait a paint frame so the WebView splash is on-screen before
    // cross-fading out the static native Android launch drawable.
    if (typeof requestAnimationFrame === 'function') {
      await new Promise((resolve) => requestAnimationFrame(() => resolve()))
    }
    await SplashScreen.hide({ fadeOutDuration: 120 })
  } catch {
    /* splash screen not available */
  }
}

/**
 * Explicitly raise the Android IME soft keyboard after programmatic composer focus
 * (e.g. swipe-to-reply or action-menu reply). No-op on web/iOS browsers.
 */
export async function showNativeKeyboard() {
  if (!Capacitor.isNativePlatform()) return
  if (typeof Capacitor.getPlatform === 'function' && Capacitor.getPlatform() !== 'android') return
  try {
    await Keyboard.show()
  } catch {
    /* keyboard plugin not available */
  }
}
