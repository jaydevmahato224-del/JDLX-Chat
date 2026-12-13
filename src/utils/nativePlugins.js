import { Capacitor } from '@capacitor/core'
import { SplashScreen } from '@capacitor/splash-screen'
import { StatusBar } from '@capacitor/status-bar'
import { Keyboard } from '@capacitor/keyboard'

/**
 * Initialize native Capacitor plugins for the Android APK.
 * No-op on web/browser.
 */
export async function initNativePlugins() {
  if (!Capacitor.isNativePlatform()) return

  try {
    // Status bar: dark content, brand background color
    await StatusBar.setStyle({ style: 'DARK' })
    await StatusBar.setBackgroundColor({ color: '#09090b' })
  } catch {
    /* status bar not available */
  }

  try {
    // Keyboard: resize body so inputs stay visible above the soft keyboard
    await Keyboard.setResizeMode({ mode: 'body' })
    await Keyboard.setStyle({ style: 'DARK' })
  } catch {
    /* keyboard plugin not available */
  }

  try {
    // Wait a paint frame so the WebView animated splash is on-screen before
    // cross-fading out the static native Android launch drawable.
    if (typeof requestAnimationFrame === 'function') {
      await new Promise((resolve) => requestAnimationFrame(() => resolve()))
    }
    await SplashScreen.hide({ fadeOutDuration: 220 })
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
