import { sameId } from './ids.js'
import { formatMessageTime, parseUtcDate } from './chatUiHelpers.js'

const exactTimeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
})

function resolveCallDate(value) {
  if (!value) return null
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value * 1000
    const d = new Date(ms)
    return Number.isNaN(d.getTime()) ? null : d
  }
  const str = String(value).trim()
  if (/^\d{9,16}(?:\.\d+)?$/.test(str)) {
    const num = Number(str)
    if (Number.isFinite(num) && num > 0) {
      const ms = num > 1e12 ? num : num * 1000
      const d = new Date(ms)
      return Number.isNaN(d.getTime()) ? null : d
    }
  }
  return parseUtcDate(str)
}

export function resolveCallTimestampMs(call) {
  const isoDate = resolveCallDate(call?.started_at_iso)
  if (isoDate) return isoDate.getTime()
  const epochDate = resolveCallDate(call?.started_at)
  if (epochDate) return epochDate.getTime()
  const fallbackDate = resolveCallDate(call?.answered_at_iso || call?.answered_at || call?.ended_at_iso || call?.ended_at)
  return fallbackDate ? fallbackDate.getTime() : 0
}

export function formatCallClockTime(value) {
  const d = resolveCallDate(value)
  return d ? formatMessageTime(d.toISOString()) : ''
}

export function formatCallExactTime(value) {
  const d = resolveCallDate(value)
  if (!d) return ''
  try {
    return exactTimeFormatter.format(d)
  } catch {
    return ''
  }
}

export function formatCallDurationShort(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  if (total <= 0) return ''
  const hrs = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m`
  }
  if (mins > 0) {
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`
  }
  return `${secs}s`
}

export function resolveEndedCallOutcome({
  serverCall = null,
  currentCall = null,
  myUserId = null,
  fallbackOutcome = null,
} = {}) {
  const outgoing = currentCall
    ? sameId(currentCall.callerId, myUserId)
    : sameId(serverCall?.caller_id, myUserId)
  const serverReason = String(serverCall?.end_reason || '').trim().toLowerCase()
  const wasConnected = Boolean(
    currentCall?.state === 'active' ||
    serverCall?.state === 'active' ||
    serverCall?.answered_at ||
    serverCall?.answer_sdp ||
    serverReason === 'completed'
  )

  if (wasConnected) return 'completed'
  if (serverReason === 'declined') return 'declined'
  if (serverReason === 'cancelled') return outgoing ? 'cancelled' : 'missed'
  if (serverReason === 'no_answer') return outgoing ? 'no_answer' : 'missed'
  if (fallbackOutcome) return fallbackOutcome
  return outgoing ? 'no_answer' : 'missed'
}

export function buildCallPresentation(call) {
  const isVideo = call?.call_type === 'video'
  const isOutgoing = call?.direction === 'outgoing'
  const kindLabel = isVideo ? 'Video Call' : 'Voice Call'
  const outcome = String(call?.outcome || 'missed')
  const durationSeconds = Math.max(0, Number(call?.duration_seconds) || 0)
  const durationLabel = formatCallDurationShort(durationSeconds)

  const startedInput =
    call?.started_at_iso ||
    call?.started_at ||
    call?.answered_at_iso ||
    call?.answered_at ||
    call?.ended_at_iso ||
    call?.ended_at
  const answeredInput = call?.answered_at_iso || call?.answered_at
  const endedInput = call?.ended_at_iso || call?.ended_at

  const startedTimeLabel = formatCallClockTime(startedInput)
  const answeredTimeLabel = formatCallClockTime(answeredInput)
  const endedTimeLabel = formatCallClockTime(endedInput)

  const startedExactLabel = formatCallExactTime(startedInput)
  const answeredExactLabel = formatCallExactTime(answeredInput)
  const endedExactLabel = formatCallExactTime(endedInput)

  const startedDate = resolveCallDate(startedInput)
  const answeredDate = resolveCallDate(answeredInput)
  const ringSec =
    startedDate && answeredDate && answeredDate.getTime() > startedDate.getTime()
      ? Math.round((answeredDate.getTime() - startedDate.getTime()) / 1000)
      : 0
  const ringDelayLabel = ringSec > 0 ? formatCallDurationShort(ringSec) : ''

  let tone = 'neutral'
  let title = `${isOutgoing ? 'Outgoing' : 'Incoming'} ${kindLabel}`
  let subtitle = ''
  let statusLabel = 'Ended'
  let statusBadge = 'Ended'

  if (outcome === 'ringing') {
    tone = 'live'
    title = isOutgoing ? `Calling… (${kindLabel})` : `Incoming ${kindLabel}`
    subtitle = isOutgoing ? 'Ringing…' : 'Incoming call…'
    statusLabel = 'Ringing'
    statusBadge = 'Ringing'
  } else if (outcome === 'in_progress') {
    tone = 'live'
    title = `${kindLabel} in progress`
    subtitle = durationLabel ? `Live · ${durationLabel}` : 'Ongoing call'
    statusLabel = 'In progress'
    statusBadge = 'Live'
  } else if (outcome === 'completed') {
    tone = 'completed'
    title = `${isOutgoing ? 'Outgoing' : 'Incoming'} ${kindLabel}`
    subtitle = durationLabel ? `Connected · ${durationLabel}` : 'Connected'
    statusLabel = 'Answered'
    statusBadge = durationLabel || 'Answered'
  } else if (outcome === 'missed') {
    tone = 'missed'
    title = `Missed ${kindLabel}`
    subtitle = 'No answer'
    statusLabel = 'Missed'
    statusBadge = 'Missed'
  } else if (outcome === 'declined') {
    tone = 'missed'
    title = `${kindLabel} Declined`
    subtitle = isOutgoing ? 'Declined by recipient' : 'Declined'
    statusLabel = 'Declined'
    statusBadge = 'Declined'
  } else if (outcome === 'cancelled') {
    tone = 'neutral'
    title = `Cancelled ${kindLabel}`
    subtitle = 'Cancelled before answer'
    statusLabel = 'Cancelled'
    statusBadge = 'Cancelled'
  } else {
    tone = 'neutral'
    title = `${kindLabel} · No Answer`
    subtitle = 'Not answered'
    statusLabel = 'No answer'
    statusBadge = 'No answer'
  }

  let timelineSummary = ''
  if (outcome === 'ringing' || outcome === 'in_progress') {
    timelineSummary = startedTimeLabel ? `${isOutgoing ? 'Started' : 'Call'} ${startedTimeLabel}` : 'Live now'
  } else if (startedTimeLabel && endedTimeLabel) {
    timelineSummary = `${isOutgoing ? 'Started' : 'Call'} ${startedTimeLabel} · Disconnected ${endedTimeLabel}`
  } else if (startedTimeLabel) {
    timelineSummary = `${isOutgoing ? 'Started' : 'Call'} ${startedTimeLabel}`
  } else if (endedTimeLabel) {
    timelineSummary = `Disconnected ${endedTimeLabel}`
  }

  return {
    isVideo,
    isOutgoing,
    outcome,
    tone,
    title,
    subtitle,
    statusLabel,
    statusBadge,
    durationLabel,
    ringDelayLabel,
    startedTimeLabel,
    answeredTimeLabel,
    endedTimeLabel,
    startedExactLabel,
    answeredExactLabel,
    endedExactLabel,
    timelineSummary,
  }
}

export function callRecordToTimelineItem(call, peerName = '') {
  const pres = buildCallPresentation(call)
  const startedMs = resolveCallTimestampMs(call)
  const createdAt =
    call?.started_at_iso ||
    (startedMs ? new Date(startedMs).toISOString() : new Date().toISOString())

  return {
    id: `call-${call.id}`,
    _isCallEvent: true,
    _call: call,
    _callMs: startedMs,
    room_id: call.room_id,
    user_id: call.caller_id,
    sender_type: 'call',
    sender_name: pres.isOutgoing ? 'You' : peerName,
    message_type: 'call',
    message: pres.title,
    created_at: createdAt,
    reactions: [],
  }
}

function resolveMessageTimestampMs(msg) {
  if (!msg) return 0
  if (msg._isCallEvent && typeof msg._callMs === 'number') return msg._callMs
  const d = parseUtcDate(msg.created_at)
  return d ? d.getTime() : 0
}

/**
 * Interleave room call records with chat messages in chronological order.
 * When older pages have not yet loaded (`messagesHasMore`), calls older than
 * the earliest loaded message remain hidden until those older messages load,
 * preventing ancient calls from jumping above the first loaded page.
 */
export function mergeRoomCallsWithMessages(
  messages = [],
  roomCalls = [],
  { activeRoomId = null, messagesHasMore = false, peerName = '' } = {}
) {
  const baseMessages = Array.isArray(messages) ? messages : []
  const rawCalls = Array.isArray(roomCalls) ? roomCalls : []
  if (!rawCalls.length) return baseMessages

  const roomFilteredCalls = activeRoomId != null
    ? rawCalls.filter((c) => c && c.id != null && (c.room_id == null || sameId(c.room_id, activeRoomId)))
    : rawCalls.filter((c) => c && c.id != null)
  if (!roomFilteredCalls.length) return baseMessages

  let minMsgMs = 0
  if (messagesHasMore && baseMessages.length > 0) {
    for (const m of baseMessages) {
      const ms = resolveMessageTimestampMs(m)
      if (ms > 0 && (minMsgMs === 0 || ms < minMsgMs)) {
        minMsgMs = ms
      }
    }
  }

  const seenCallIds = new Set()
  const callItems = []
  for (const c of roomFilteredCalls) {
    const key = String(c.id)
    if (seenCallIds.has(key)) continue
    seenCallIds.add(key)
    const callMs = resolveCallTimestampMs(c)
    if (minMsgMs > 0 && callMs > 0 && callMs < minMsgMs) {
      continue
    }
    callItems.push(callRecordToTimelineItem(c, peerName))
  }

  if (!callItems.length) return baseMessages

  const combined = [...baseMessages, ...callItems]
  combined.sort((a, b) => {
    const isAOpt = typeof a.id === 'number' && a.id < 0
    const isBOpt = typeof b.id === 'number' && b.id < 0
    if (isAOpt && !isBOpt) return 1
    if (!isAOpt && isBOpt) return -1

    const timeA = resolveMessageTimestampMs(a)
    const timeB = resolveMessageTimestampMs(b)
    if (timeA !== timeB) return timeA - timeB

    // Stable tie-breaker when timestamps match within the same second.
    const aCallId = a._isCallEvent ? Number(a._call?.id || 0) : 0
    const bCallId = b._isCallEvent ? Number(b._call?.id || 0) : 0
    if (a._isCallEvent && b._isCallEvent) return aCallId - bCallId
    if (a._isCallEvent !== b._isCallEvent) return a._isCallEvent ? 1 : -1
    return Number(a.id || 0) - Number(b.id || 0)
  })
  return combined
}
