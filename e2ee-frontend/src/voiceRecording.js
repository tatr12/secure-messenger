const VOICE_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/ogg;codecs=opus',
  'audio/mp4',
];

export const MAX_VOICE_RECORDING_MS = 4 * 60 * 1000;

export function selectVoiceMimeType(isTypeSupported) {
  if (typeof isTypeSupported !== 'function') return '';
  return VOICE_MIME_CANDIDATES.find((type) => isTypeSupported(type)) || '';
}

export function voiceFileExtension(mimeType) {
  const type = String(mimeType || '').split(';', 1)[0].toLowerCase();
  if (type === 'audio/ogg') return 'ogg';
  if (type === 'audio/mp4') return 'm4a';
  return 'webm';
}

export function createVoiceFileName(mimeType, identifier) {
  const safeIdentifier = String(
    identifier || globalThis.crypto?.randomUUID?.() || Date.now(),
  ).replace(/[^a-z0-9-]/gi, '');
  return `voice-${safeIdentifier || 'message'}.${voiceFileExtension(mimeType)}`;
}

export function formatRecordingDuration(milliseconds) {
  const totalSeconds = Math.max(0, Math.floor(Number(milliseconds || 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}
