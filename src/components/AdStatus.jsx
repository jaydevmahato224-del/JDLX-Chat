import { useEffect, useState } from 'react'
import { readAdStatus } from '../utils/adManager'

const labels = {
  'not-started': 'Not started',
  started: 'Starting…',
  callback: 'Ready',
  'watchdog-ready': 'Init callback delayed',
  idle: 'No request yet',
  loading: 'Loading…',
  cancelled: 'Stopped before loading',
  filled: 'Loaded',
  impression: 'Impression reported',
  'no-fill': 'No fill from Start.io',
  'http-204': 'No fill (HTTP 204)',
  empty: 'Empty response',
  'no-response': 'No response',
  'no-details': 'SDK sent no reason',
  'invalid-ad': 'Invalid ad content',
  webview: 'WebView failed',
  busy: 'Already loading',
  transport: 'No HTTP status',
  timeout: 'Timed out',
  network: 'Network error',
  dns: 'DNS lookup failed',
  tls: 'Secure connection failed',
  size: 'Not enough space',
  'app-id': 'App ID error',
  disabled: 'Ad serving disabled',
  failed: 'Other SDK failure',
  error: 'App or SDK error',
}

function resultLabel(result) {
  if (labels[result]) return labels[result]
  if (/^http-[1-5]\d{2}$/.test(result)) return `HTTP ${result.slice(5)}`
  return 'Unknown'
}

function StatusRows() {
  const [status, setStatus] = useState(null)
  useEffect(() => {
    let active = true
    let timer
    async function refresh() {
      const next = await readAdStatus()
      if (!active) return
      setStatus(next)
      timer = setTimeout(refresh, 2000)
    }
    refresh()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [])

  if (!status) return <p>Reading ad status…</p>
  const { screen, server, sdk } = status
  const rows = [
    ['This screen', screen],
    ['Server settings', server],
    ['Start.io', sdk ? labels[sdk.init] : 'Android plugin unavailable'],
  ]
  if (sdk) {
    rows.push(
      ['Chat list card', resultLabel(sdk.native)],
      ['Chat list banner', resultLabel(sdk.listBanner)],
      ['About banner', resultLabel(sdk.aboutBanner)],
      ['Ad view on screen', sdk.onScreen ? 'Yes' : 'No'],
    )
  }
  return (
    <>
      <dl className="space-y-1.5">
        {rows.map(([key, value]) => (
          <div key={key} className="flex justify-between gap-3">
            <dt className="opacity-75">{key}</dt>
            <dd className="text-right font-medium">{value ?? 'Unknown'}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 opacity-75">Last results this session. A cancelled retry keeps the previous result.</p>
    </>
  )
}

export default function AdStatus({ isLight }) {
  const [open, setOpen] = useState(false)
  return (
    <details
      onToggle={event => setOpen(event.currentTarget.open)}
      className={`mt-2 border-t text-xs ${isLight ? 'border-slate-200 text-slate-700' : 'border-white/10 text-zinc-200'}`}
    >
      <summary className="cursor-pointer py-2.5 font-semibold">Ad status</summary>
      {open && <StatusRows />}
    </details>
  )
}
