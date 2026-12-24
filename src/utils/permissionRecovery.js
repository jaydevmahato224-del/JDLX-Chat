import { useEffect, useState } from 'react'

// Only a user action can retry a denied request. Keep the pending action in
// its caller so the dialog never receives a file, a stream or contact data.
let present = null

export function registerPermissionPrompt(show) {
  present = show
  return () => {
    if (present === show) present = null
  }
}

export function askForAccess(kind, options = {}) {
  if (!present) return Promise.resolve('cancel')
  return new Promise((resolve) => present({ kind, ...options, resolve }))
}

export function isPermissionError(error) {
  return ['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(error?.name)
}

// For APIs such as getUserMedia and the contact picker that reject on denial.
// Leave cancellations, unsupported hardware and constraint errors to the caller.
export async function retryDeniedAccess(action, kind, { isCurrent = () => true, audioOnly } = {}) {
  for (;;) {
    try {
      return await action()
    } catch (error) {
      if (!isPermissionError(error) || !isCurrent()) throw error
      const choice = await askForAccess(kind, { isCurrent, audioOnly: Boolean(audioOnly) })
      if (!isCurrent()) throw error
      if (choice === 'audio' && audioOnly) return audioOnly()
      if (choice !== 'allow') throw error
    }
  }
}

export function usePermissionPrompt() {
  const [request, setRequest] = useState(null)
  useEffect(() => {
    let pending
    const unregister = registerPermissionPrompt((next) => {
      if (pending) return next.resolve('cancel')
      pending = next
      setRequest({
        ...next,
        finish(choice) {
          if (pending !== next) return
          pending = null
          setRequest(null)
          next.resolve(choice)
        },
      })
    })
    return () => {
      unregister()
      pending?.resolve('cancel')
      pending = null
    }
  }, [])
  // A call may end remotely or the user may leave the recording room
  // while this dialog is open. Discard a stale request with its caller.
  useEffect(() => {
    if (request?.isCurrent && !request.isCurrent()) request.finish('cancel')
  })
  return request
}
