/**
 * Lightweight React subscription hook for the singleton Vibe player controller.
 * Keeps playback completely isolated from `useChatStore`.
 */

import { useSyncExternalStore } from 'react'
import { requestVibeStreamUrl, resolveMusic } from './vibeApi'
import { vibePlayer } from './vibePlayerController'

// Bind the real authenticated stream token requester once at module load.
vibePlayer._setRequestStream(requestVibeStreamUrl, resolveMusic)

const subscribe = (listener) => vibePlayer.subscribe(listener)
const getSnapshot = () => vibePlayer.getState()

export function useVibePlayerState() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

// A timeupdate should repaint the progress controls, not the entire catalogue.
let catalogueState
const catalogueSnapshot = () => {
  const state = getSnapshot()
  if (!catalogueState || Object.keys(catalogueState).some(key => state[key] !== catalogueState[key])) {
    const { currentTrack, status, offline, error, isRefreshingUrl, queue, sheetOpen } = state
    catalogueState = { currentTrack, status, offline, error, isRefreshingUrl, queue, sheetOpen }
  }
  return catalogueState
}

export function useVibeCatalogueState() {
  return useSyncExternalStore(subscribe, catalogueSnapshot, catalogueSnapshot)
}

export { vibePlayer }
