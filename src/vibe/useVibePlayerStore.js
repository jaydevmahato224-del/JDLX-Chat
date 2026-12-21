/**
 * Lightweight React subscription hook for the singleton Vibe player controller.
 * Keeps playback completely isolated from `useChatStore`.
 */

import { useSyncExternalStore } from 'react'
import { requestVibeStreamUrl } from './vibeApi'
import { vibePlayer } from './vibePlayerController'

// Bind the real authenticated stream token requester once at module load.
vibePlayer._setRequestStream(requestVibeStreamUrl)

const subscribe = (listener) => vibePlayer.subscribe(listener)
const getSnapshot = () => vibePlayer.getState()

export function useVibePlayerState() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export { vibePlayer }
