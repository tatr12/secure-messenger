export const CALL_SIGNAL_TYPES = new Set([
  'call_offer',
  'call_answer',
  'call_ice_candidate',
  'call_end',
]);

export const CALL_END_REASONS = new Set([
  'busy',
  'cancelled',
  'ended',
  'rejected',
]);

export const CALL_MEDIA_TYPES = new Set(['audio', 'video']);

const CALL_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeUsername(value) {
  const username = String(value || '').trim().toLowerCase();
  return username && username.length <= 255 ? username : '';
}

function normalizeCallMedia(value) {
  if (value == null) return 'audio';
  return CALL_MEDIA_TYPES.has(value) ? value : '';
}

function normalizeSessionDescription(value, expectedType) {
  if (
    !value ||
    value.type !== expectedType ||
    typeof value.sdp !== 'string' ||
    !value.sdp.trim() ||
    value.sdp.length > 16_000
  ) return null;
  return { type: expectedType, sdp: value.sdp };
}

function normalizeIceCandidate(value) {
  if (
    !value ||
    typeof value.candidate !== 'string' ||
    !value.candidate.trim() ||
    value.candidate.length > 2_000 ||
    (value.sdpMid != null && (
      typeof value.sdpMid !== 'string' || value.sdpMid.length > 64
    )) ||
    !Number.isInteger(value.sdpMLineIndex) ||
    value.sdpMLineIndex < 0 ||
    value.sdpMLineIndex > 32 ||
    (value.usernameFragment != null && (
      typeof value.usernameFragment !== 'string' ||
      value.usernameFragment.length > 128
    ))
  ) return null;

  return {
    candidate: value.candidate,
    sdpMid: value.sdpMid ?? null,
    sdpMLineIndex: value.sdpMLineIndex,
    usernameFragment: value.usernameFragment ?? null,
  };
}

export function buildCallSignal({
  type,
  callId,
  to,
  sdp,
  candidate,
  reason,
  media,
}) {
  const target = normalizeUsername(to);
  if (!CALL_SIGNAL_TYPES.has(type) || !CALL_ID_PATTERN.test(callId) || !target) {
    return null;
  }

  const packet = { type, call_id: callId.toLowerCase(), to: target };
  if (type === 'call_offer') {
    const description = normalizeSessionDescription(sdp, 'offer');
    const callMedia = normalizeCallMedia(media);
    return description && callMedia
      ? { ...packet, sdp: description, media: callMedia }
      : null;
  }
  if (type === 'call_answer') {
    const description = normalizeSessionDescription(sdp, 'answer');
    return description ? { ...packet, sdp: description } : null;
  }
  if (type === 'call_ice_candidate') {
    const iceCandidate = normalizeIceCandidate(candidate);
    return iceCandidate ? { ...packet, candidate: iceCandidate } : null;
  }
  return CALL_END_REASONS.has(reason) ? { ...packet, reason } : null;
}

export function parseIncomingCallSignal(packet) {
  if (!packet || typeof packet !== 'object') return null;
  const from = normalizeUsername(packet.from);
  const normalized = buildCallSignal({
    type: packet.type,
    callId: packet.call_id,
    to: packet.to,
    sdp: packet.sdp,
    candidate: packet.candidate,
    reason: packet.reason,
    media: packet.media,
  });
  return from && normalized ? { ...normalized, from } : null;
}
