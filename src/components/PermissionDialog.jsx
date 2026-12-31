import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ImageDown, ShieldAlert } from 'lucide-react'
import { isCapacitorNative } from '../config'
import { openNativeAppSettings } from '../utils/appPermissions'
import { registerNativeBackHandler } from '../utils/nativeBackHandler'

const access = {
  gallery: ['Gallery', 'Allow storage access to save this file in your gallery.'],
  microphone: ['Microphone', 'Allow microphone access to use voice features.'],
  camera: ['Camera', 'Allow camera access to use video.'],
  video: ['Camera and microphone', 'Allow camera and microphone access for this video call.'],
  contacts: ['Contacts', 'Allow access to find friends from your phonebook.'],
  notifications: ['Notifications', 'Allow notifications to receive message and call alerts.'],
}

export default function PermissionDialog({ request, isLight }) {
  const { finish } = request
  const dialog = useRef(null)
  const settingsOpened = useRef(false)
  const [settingsFailed, setSettingsFailed] = useState(false)
  const { kind, title, detail, primary, download, audioOnly, checkGranted } = request
  const [label, purpose] = access[kind]
  const native = isCapacitorNative()

  useEffect(() => {
    const node = dialog.current
    settingsOpened.current = false
    if (node.showModal) node.showModal()
    else node.setAttribute('open', '')
    const cancel = () => {
      finish('cancel')
      return true
    }
    const unregister = registerNativeBackHandler(cancel)
    const onKey = (event) => {
      // Do not also dismiss the lightbox or start another download.
      event.stopImmediatePropagation()
      if (event.key === 'Escape') {
        event.preventDefault()
        cancel()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      unregister()
      window.removeEventListener('keydown', onKey, true)
      node.close?.()
    }
  }, [finish])

  useEffect(() => {
    if (!native || !checkGranted) return
    let disposed = false
    let listener
    const resume = async () => {
      if (!settingsOpened.current || document.hidden) return
      try {
        if (await checkGranted() && !disposed) finish('allow')
      } catch { /* The Allow button can still retry manually. */ }
    }
    document.addEventListener('visibilitychange', resume)
    import('@capacitor/app').then(({ App }) => App.addListener('resume', resume))
      .then((handle) => {
        if (disposed) handle.remove()
        else listener = handle
      }).catch(() => {})
    return () => {
      disposed = true
      listener?.remove().catch(() => {})
      document.removeEventListener('visibilitychange', resume)
    }
  }, [native, checkGranted, finish])

  const openSettings = async () => {
    settingsOpened.current = true
    const opened = await openNativeAppSettings()
    if (!opened) settingsOpened.current = false
    setSettingsFailed(!opened)
  }

  const Icon = title && !request.denied && !request.disclosure ? ImageDown : ShieldAlert
  const button = 'w-full min-h-11 px-4 rounded-2xl text-sm font-bold cursor-pointer active:scale-[.98]'
  const secondary = isLight ? 'bg-slate-100 hover:bg-slate-200' : 'bg-white/10 hover:bg-white/15'
  return createPortal(
    <dialog
      ref={dialog}
      aria-labelledby="access-title"
      aria-describedby="access-detail"
      role={request.denied || !title ? 'alertdialog' : 'dialog'}
      onCancel={(event) => { event.preventDefault(); finish('cancel') }}
      className={`fixed inset-0 m-auto w-[min(360px,90vw)] rounded-3xl p-5 border shadow-2xl backdrop:bg-black/65 backdrop:backdrop-blur-sm ${isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-[#17191f] border-white/10 text-white'}`}
    >
      <div className="flex items-center gap-3">
        <span className="rounded-2xl bg-amber-400/15 p-3">
          <Icon className={isLight ? 'text-amber-700' : 'text-amber-300'} size={22} />
        </span>
        <h2 id="access-title" className="text-lg text-inherit font-bold leading-tight">{title || `${label} access needed`}</h2>
      </div>
      <p id="access-detail" className={`my-4 text-sm leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
        {detail || purpose + (checkGranted
          ? ' If no prompt appears, enable Storage in Android settings. Come back to finish saving.'
          : native
            ? ' If no prompt appears, enable access in Android settings, then tap Allow.'
            : ' If no prompt appears, enable access in your browser’s site settings or device settings, then tap Allow.')}
      </p>
      {settingsFailed && <p role="alert" className="mb-3 text-sm">Open Settings → Apps → JDLX Chat to change access.</p>}
      <div className="space-y-2">
        <button type="button" onClick={() => finish('allow')} className={`${button} bg-[#facc15] hover:bg-amber-300 text-[#171204]`}>{primary || 'Allow'}</button>
        {native && !request.disclosure && <button type="button" onClick={openSettings} className={`${button} ${secondary}`}>Open settings</button>}
        {download && <button type="button" onClick={() => finish('download')} className={`${button} ${secondary}`}>Download instead</button>}
        {audioOnly && <button type="button" onClick={() => finish('audio')} className={`${button} ${secondary}`}>Continue with audio only</button>}
        <button type="button" onClick={() => finish('cancel')} className={button}>Cancel</button>
      </div>
    </dialog>,
    document.body
  )
}
