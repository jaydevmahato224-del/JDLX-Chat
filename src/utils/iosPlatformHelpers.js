export const IOS_THEME_LOCK_NOTICE = {
  eyebrow: 'Not Available on iOS Web',
  title: 'Light & System Themes Unavailable on This Device',
  message:
    'Light & System appearance modes are not available on iOS website / Apple PWA on your device. Dark appearance stays active for the best notch display — download our Android APK app to unlock all themes and native features.',
  detail:
    'Obsidian Dark is locked automatically on iPhone & iPad to avoid a dark notch bar over a bright header.',
}

export function isIOSDevice(nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (!nav) return false
  const ua = String(nav.userAgent || '')
  const platform = String(nav.platform || '')
  const maxTouchPoints = Number(nav.maxTouchPoints || 0)
  return (
    /iPad|iPhone|iPod/i.test(ua) ||
    ((/MacIntel|Macintosh/i.test(platform) || /Macintosh/i.test(ua)) && maxTouchPoints > 1)
  )
}
