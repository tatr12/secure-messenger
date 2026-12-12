export const CHAT_IMAGE_DRAG_TYPE = 'application/x-voiden-chat-image';

const rasterTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

export async function prepareChannelImage(blob) {
  if (!blob?.size || !rasterTypes.has(blob.type)) {
    throw new Error('Выберите изображение JPEG, PNG или WebP.');
  }
  if (blob.size > 10 * 1024 * 1024) throw new Error('Максимальный размер исходного фото — 10 МБ.');
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height));
    const context = canvas.getContext('2d');
    for (const reduction of [1, 0.75, 0.5, 0.3]) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale * reduction));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale * reduction));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/webp', 0.82);
      if (data.length < 699_000) return data;
    }
    throw new Error('Не удалось уменьшить фото до 512 КБ.');
  } finally {
    bitmap.close();
  }
}

export function acceptsAttachmentDrop(transfer, { chatImage = false } = {}) {
  const types = transfer?.types ?? [];
  return types.includes('Files') || (chatImage && types.includes(CHAT_IMAGE_DRAG_TYPE));
}
