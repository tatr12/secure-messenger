const PREVIEWABLE_IMAGE_TYPES = new Set([
  'image/avif',
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const PLAYABLE_AUDIO_TYPES = new Set([
  'audio/aac',
  'audio/m4a',
  'audio/mp4',
  'audio/ogg',
  'audio/webm',
  'audio/wav',
]);

const PREVIEWABLE_VIDEO_TYPES = new Set([
  'video/mp4',
  'video/ogg',
  'video/quicktime',
  'video/webm',
]);

const LEGACY_VOICE_FILE_TYPES = new Map([
  ['webm', 'audio/webm'],
  ['ogg', 'audio/ogg'],
  ['m4a', 'audio/mp4'],
  ['wav', 'audio/wav'],
]);

function normalizeMediaType(value) {
  return String(value ?? '').split(';', 1)[0].trim().toLowerCase();
}

export function getVoiceAttachmentMimeType(attachment) {
  const type = normalizeMediaType(attachment?.type);
  if (PLAYABLE_AUDIO_TYPES.has(type)) return type;

  const name = String(attachment?.name ?? '').trim().toLowerCase();
  const legacyMatch = /^voice-[a-z0-9-]+\.(webm|ogg|m4a|wav)$/.exec(name);
  return type === 'application/octet-stream' && legacyMatch
    ? LEGACY_VOICE_FILE_TYPES.get(legacyMatch[1])
    : '';
}

export function isPreviewableImage(attachment) {
  return PREVIEWABLE_IMAGE_TYPES.has(normalizeMediaType(attachment?.type));
}

export function isPreviewableVideo(attachment) {
  return PREVIEWABLE_VIDEO_TYPES.has(normalizeMediaType(attachment?.type));
}

export function isPlayableVoiceMessage(attachment) {
  const name = String(attachment?.name ?? '').trim().toLowerCase();
  return Boolean(getVoiceAttachmentMimeType(attachment)) && name.startsWith('voice-');
}
