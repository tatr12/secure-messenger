const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
const MAX_AVATAR_DATA_URL_LENGTH = 700_000;
const AVATAR_EDGE = 512;

function loadImage(sourceUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Не удалось прочитать выбранное фото'));
    image.src = sourceUrl;
  });
}

export async function prepareAvatarDataUrl(file) {
  if (!file?.type?.startsWith('image/')) {
    throw new Error('Выберите изображение из галереи');
  }
  if (!Number.isFinite(file.size) || file.size < 1 || file.size > MAX_SOURCE_BYTES) {
    throw new Error('Размер исходной фотографии не должен превышать 5 МБ');
  }

  const sourceUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(sourceUrl);
    const scale = Math.min(
      1,
      AVATAR_EDGE / Math.max(image.naturalWidth, image.naturalHeight),
    );
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Браузер не поддерживает обработку изображения');
    context.drawImage(image, 0, 0, width, height);

    const avatarDataUrl = canvas.toDataURL('image/jpeg', 0.84);
    if (avatarDataUrl.length > MAX_AVATAR_DATA_URL_LENGTH) {
      throw new Error('Фото слишком детализировано. Выберите другое изображение');
    }
    return avatarDataUrl;
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

export function isSafeAvatarDataUrl(value) {
  return /^data:image\/(jpeg|png|webp);base64,[a-z0-9+/]+=*$/i.test(value || '');
}
