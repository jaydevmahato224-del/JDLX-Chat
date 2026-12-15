import { exportStatusVideo } from './statusVideoExport'

// One worker per export. The owner terminates it on completion or logout.
self.onmessage = async ({ data: { file, clip, crop } }) => {
  let last = -1
  try {
    const result = await exportStatusVideo(file, {
      clip, crop, signal: new AbortController().signal,
      onProgress(ratio) {
        const progress = Math.floor(ratio * 100)
        if (progress > last) {
          last = progress
          self.postMessage({ progress })
        }
      },
    })
    self.postMessage({ result })
  } catch {
    self.postMessage({ failed: true })
  }
}
