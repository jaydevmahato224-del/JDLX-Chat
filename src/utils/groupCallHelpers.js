// Pure mesh group-call helpers (no React/store imports) so the pairing and
// limit logic can be unit-tested in Node like the other call helpers.
//
// Mesh model: every joined pair holds its own RTCPeerConnection. The lower
// user id always offers first for initial pairing, so both sides agree on
// the offerer without extra signalling and glare cannot happen then.
// Renegotiation (e.g. video toggled mid-call) is initiated by the side that
// changed its tracks, guarded by signalingState === 'stable' at send time.

// Invite-time participant caps (including the initiator). Limits apply when
// people are *invited* (WhatsApp-style picker), never when they answer —
// everyone who was invited can always join successfully.
export const GROUP_CALL_LIMITS = { video: 4, voice: 6 }

export function groupCallMaxParticipants(callType) {
  return GROUP_CALL_LIMITS[callType === 'video' ? 'video' : 'voice']
}

export function isGroupCallOfferer(myId, peerId) {
  if (myId == null || peerId == null || myId === '' || peerId === '') return false
  const a = Number(myId)
  const b = Number(peerId)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false
  return a < b
}

export function groupCallPairKey(a, b) {
  const x = Number(a)
  const y = Number(b)
  return x < y ? `${x}:${y}` : `${y}:${x}`
}

export function groupCallActiveParticipantCount(participants = []) {
  return participants.filter((p) => p?.state === 'invited' || p?.state === 'joined').length
}

export function canInviteToGroupCall(participants, callType, newCount = 1) {
  return groupCallActiveParticipantCount(participants) + newCount <= groupCallMaxParticipants(callType)
}

export function groupCallGridKind(count) {
  const n = Math.max(1, Number(count) || 1)
  if (n === 1) return 'single'
  if (n === 2) return 'dual'
  if (n <= 4) return 'grid'
  return 'grid-scroll'
}

// Defensively pull group invites out of a /calls/incoming payload and
// normalize them for the group-call store/UI.
export function extractGroupInvites(incomingData) {
  const list = incomingData?.group_calls
  if (!Array.isArray(list)) return []
  return list
    .filter((g) => g && g.group_call_id != null && g.room_id != null)
    .map((g) => ({
      groupCallId: g.group_call_id,
      roomId: g.room_id,
      callType: g.call_type === 'video' ? 'video' : 'voice',
      initiatorId: g.initiator_id ?? null,
      initiatorName: g.initiator_name || 'Someone',
      initiatorAvatar: g.initiator_avatar || null,
      groupName: g.group_name || 'Group',
      participants: Array.isArray(g.participants) ? g.participants : [],
    }))
}
