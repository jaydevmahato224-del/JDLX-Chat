// Browsers expose only permitted outputs, and no standardized Bluetooth flag.
// Ignore anonymous devices and avoid guessing between unrelated headsets.
export function webCallOutputs(devices) {
  const outputs = devices.filter((d) => d.kind === 'audiooutput' && d.deviceId && d.label)
  const bluetooth = outputs.filter((d) =>
    /bluetooth|\bBT\b|hands[ -]?free|\bHFP\b|airpods|galaxy buds|pixel buds|oneplus buds|earbuds/i.test(d.label) &&
    !/television|\bTV\b|soundbar|speakerphone/i.test(d.label)
  )
  const preferred = bluetooth.find((d) => d.deviceId === 'communications') ||
    bluetooth.find((d) => d.deviceId === 'default')
  const handsFree = bluetooth.filter((d) => /hands[ -]?free|\bHFP\b/i.test(d.label))
  const headset = preferred || (bluetooth.length === 1 ? bluetooth[0] : null) ||
    (handsFree.length === 1 ? handsFree[0] : null)
  const builtIn = outputs.filter((d) => !bluetooth.includes(d) && !['default', 'communications'].includes(d.deviceId))
  return {
    headset: headset?.deviceId || '',
    loud: builtIn.find((d) => /built[ -]?in speaker|internal speaker|phone speaker|^speakers? \(realtek/i.test(d.label))?.deviceId || '',
    ear: builtIn.find((d) => /earpiece|phone receiver/i.test(d.label))?.deviceId || '',
  }
}

// Only the remote call audio element is routed. Never change the microphone,
// ring tones, or system settings. Device IDs stay in memory for this call.
export function createWebCallOutput(getSink) {
  let active = false
  let manual = false
  let video = false
  let mode = 'loud'
  let target = mode
  let outputs = {}
  let generation = 0
  let scan = 0
  let selection = 0
  let routed = false
  let writes = Promise.resolve()

  function snapshot() {
    return {
      routeManaged: active, mode, hasHeadset: Boolean(outputs.headset),
      headsetType: outputs.headset ? 'bluetooth' : '',
    }
  }

  function apply(next, version) {
    // Serialize sink changes so a slow Bluetooth request cannot undo a later
    // speaker tap. A stopped call always restores the shared sink to default.
    const choice = ++selection
    const current = () => version === generation && selection === choice
    const id = outputs[next] || ''
    target = next
    routed = true
    const run = async () => {
      if (!current()) return null
      const sink = getSink()
      if (!sink?.setSinkId) {
        target = mode
        return snapshot()
      }
      try {
        if (sink.sinkId !== id) await sink.setSinkId(id)
        if (!current()) return null
        mode = next
      } catch {
        if (!current()) return null
        // A disappeared device may leave the audio element pointing at a
        // silent sink. Restore browser routing if the new output is denied.
        if (sink.sinkId && !outputs.headset) {
          try { await sink.setSinkId('') } catch { /* OS controls playback */ }
        }
        if (!current()) return null
        if (!outputs.headset || (mode === 'headset' && sink.sinkId !== outputs.headset)) {
          mode = video ? 'loud' : 'ear'
        }
      }
      target = mode
      return snapshot()
    }
    writes = writes.then(run, run)
    return writes
  }

  async function refresh(starting = false) {
    const version = generation
    const query = ++scan
    const devices = globalThis.navigator?.mediaDevices
    if (!devices?.enumerateDevices || !globalThis.HTMLMediaElement?.prototype?.setSinkId) return null
    let listed
    try { listed = await devices.enumerateDevices() } catch { return null }
    if (version !== generation || scan !== query || !Array.isArray(listed)) return null
    const previous = outputs.headset
    outputs = webCallOutputs(listed)
    if (!active) return snapshot()
    if (outputs.headset && (starting || previous !== outputs.headset || !routed) && (!manual || target === 'headset')) {
      return apply('headset', version)
    }
    // The headset can disappear before setSinkId resolves. Queue the fallback
    // behind that pending write even when the previous output was still loud.
    if (!outputs.headset && target === 'headset') {
      manual = false
      return apply(video ? 'loud' : 'ear', version)
    }
    if (manual && outputs.headset && (starting || !routed)) return apply(mode, version)
    return snapshot()
  }

  return {
    refresh,
    start(isVideo, requested, explicit) {
      generation++
      active = true
      video = isVideo
      mode = requested
      target = requested
      manual = explicit
      return refresh(true)
    },
    select(next) {
      if (!active) return null
      manual = true
      if (next === 'headset' && !outputs.headset) return snapshot()
      if (!outputs.headset && !routed) {
        mode = next
        target = next
        return snapshot()
      }
      return apply(next, generation)
    },
    subscribe(onChange) {
      const devices = globalThis.navigator?.mediaDevices
      if (!devices?.addEventListener) return () => {}
      let disposed = false
      const update = () => refresh().then((data) => {
        if (!disposed && data) onChange(data)
      }).catch(() => {})
      devices.addEventListener('devicechange', update)
      return () => {
        disposed = true
        devices.removeEventListener('devicechange', update)
      }
    },
    stop() {
      generation++
      active = false
      manual = false
      mode = 'loud'
      target = mode
      outputs = {}
      if (!routed) return
      routed = false
      const reset = async () => {
        const sink = getSink()
        if (sink?.sinkId) await sink.setSinkId('')
      }
      writes = writes.then(reset, reset).catch(() => {})
      return writes
    },
  }
}
