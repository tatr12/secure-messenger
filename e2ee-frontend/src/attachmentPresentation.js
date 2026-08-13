const PREVIEWABLE_IMAGE_TYPES = new Set([
  'image/avif',
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export function isPreviewableImage(attachment) {
  return PREVIEWABLE_IMAGE_TYPES.has(
    String(attachment?.type ?? '').trim().toLowerCase(),
  );
}
