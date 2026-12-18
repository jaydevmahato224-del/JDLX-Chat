// The standalone admin panel always runs in a browser (never inside the
// Capacitor WebView), so there is no native back button to intercept.
// This stub keeps the panel's existing effect wiring harmless: registration
// is a no-op and the returned cleanup function does nothing.
export function registerNativeBackHandler() {
  return () => {}
}
