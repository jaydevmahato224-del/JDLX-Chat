/* global __JDLX_ANDROID_BUILD__, __JDLX_PLAY_BUILD__, __JDLX_PLAY_RELEASE__ */
// Only injected by Android/Play builds. Client storage, URL parameters and
// remote APK settings cannot switch a running app between distributors.
export const IS_ANDROID_BUILD = typeof __JDLX_ANDROID_BUILD__ !== 'undefined' && __JDLX_ANDROID_BUILD__
export const IS_PLAY_BUILD = typeof __JDLX_PLAY_BUILD__ !== 'undefined' && __JDLX_PLAY_BUILD__
export const PLAY_RELEASE = IS_PLAY_BUILD ? __JDLX_PLAY_RELEASE__ : null
export const PLAY_LISTING = 'https://play.google.com/store/apps/details?id=in.jdlxmobile.chat'
