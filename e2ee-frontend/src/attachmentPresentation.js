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

export function isPreviewableImage(attachment) {
  return PREVIEWABLE_IMAGE_TYPES.has(
    String(attachment?.type ?? '').trim().toLowerCase(),
  );
}

export function isPlayableVoiceMessage(attachment) {
  const type = String(attachment?.type ?? '').trim().toLowerCase();
  const name = String(attachment?.name ?? '').trim().toLowerCase();
  return PLAYABLE_AUDIO_TYPES.has(type) && name.startsWith('voice-');
}
