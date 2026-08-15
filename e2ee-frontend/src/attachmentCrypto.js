import {
  arrayBufferToBase64,
  base64ToArrayBuffer,
} from './crypto.js';

export const ATTACHMENT_PROTOCOL = 'voiden.attachment';
export const ATTACHMENT_VERSION = 1;
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

const AES_KEY_BYTES = 32;
const AES_GCM_IV_BYTES = 12;
const AES_GCM_TAG_BYTES = 16;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MIME_TYPE_PATTERN = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i;

function normalizeMimeType(value) {
  const rawType = String(value ?? '').split(';', 1)[0].trim().slice(0, 100);
  return MIME_TYPE_PATTERN.test(rawType)
    ? rawType.toLowerCase()
    : 'application/octet-stream';
}

function getWebCrypto() {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Web Crypto API недоступен');
  }
  return globalThis.crypto;
}

function attachmentAdditionalData(attachmentId) {
  return new TextEncoder().encode(
    `VØIDEN:attachment:v${ATTACHMENT_VERSION}:${attachmentId}`,
  );
}

export function formatAttachmentSize(size) {
  if (size < 1024) return `${size} Б`;
  if (size < 1024 * 1024) return `${Math.ceil(size / 1024)} КБ`;
  return `${(size / (1024 * 1024)).toFixed(1)} МБ`;
}

export function sanitizeAttachmentName(value) {
  const safeCharacters = Array.from(String(value ?? ''), (character) => {
    const codePoint = character.codePointAt(0);
    return codePoint < 32 ||
      codePoint === 127 ||
      character === '/' ||
      character === '\\' ||
      character === ':'
      ? '_'
      : character;
  }).join('');
  const sanitized = safeCharacters
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return sanitized || 'attachment.bin';
}

export function normalizeAttachmentMetadata(value) {
  if (
    value?.protocol !== ATTACHMENT_PROTOCOL ||
    value.version !== ATTACHMENT_VERSION ||
    !UUID_PATTERN.test(value.id) ||
    value.cipher !== 'AES-GCM' ||
    !Number.isInteger(value.size) ||
    value.size < 1 ||
    value.size > MAX_ATTACHMENT_BYTES
  ) return null;

  let keyBytes;
  let ivBytes;
  try {
    keyBytes = new Uint8Array(base64ToArrayBuffer(value.key));
    ivBytes = new Uint8Array(base64ToArrayBuffer(value.iv));
  } catch {
    return null;
  }
  const hasValidKeyMaterial = (
    keyBytes.byteLength !== AES_KEY_BYTES ||
    ivBytes.byteLength !== AES_GCM_IV_BYTES
  ) === false;
  keyBytes.fill(0);
  ivBytes.fill(0);
  if (!hasValidKeyMaterial) return null;

  const type = normalizeMimeType(value.type);

  return {
    protocol: ATTACHMENT_PROTOCOL,
    version: ATTACHMENT_VERSION,
    id: value.id.toLowerCase(),
    cipher: 'AES-GCM',
    key: value.key,
    iv: value.iv,
    name: sanitizeAttachmentName(value.name),
    type,
    size: value.size,
  };
}

export async function encryptAttachmentFile(file, attachmentId) {
  if (!UUID_PATTERN.test(attachmentId)) {
    throw new Error('Недопустимый идентификатор вложения');
  }
  if (!Number.isInteger(file?.size) || file.size < 1) {
    throw new Error('Нельзя отправить пустой файл');
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    throw new Error('Размер файла превышает 5 МБ');
  }

  const webCrypto = getWebCrypto();
  const key = await webCrypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );
  const iv = webCrypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
  const plaintext = await file.arrayBuffer();
  let rawKey;

  try {
    if (plaintext.byteLength !== file.size) {
      throw new Error('Размер выбранного файла изменился');
    }
    const ciphertext = await webCrypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: attachmentAdditionalData(attachmentId),
        tagLength: 128,
      },
      key,
      plaintext,
    );
    rawKey = await webCrypto.subtle.exportKey('raw', key);

    return {
      ciphertext,
      metadata: {
        protocol: ATTACHMENT_PROTOCOL,
        version: ATTACHMENT_VERSION,
        id: attachmentId.toLowerCase(),
        cipher: 'AES-GCM',
        key: arrayBufferToBase64(rawKey),
        iv: arrayBufferToBase64(iv.buffer),
        name: sanitizeAttachmentName(file.name),
        type: normalizeMimeType(file.type),
        size: file.size,
      },
    };
  } finally {
    new Uint8Array(plaintext).fill(0);
    if (rawKey) new Uint8Array(rawKey).fill(0);
  }
}

export async function decryptAttachmentCiphertext(ciphertext, metadata) {
  const normalized = normalizeAttachmentMetadata(metadata);
  if (!normalized) throw new Error('Метаданные вложения повреждены');
  if (ciphertext.byteLength !== normalized.size + AES_GCM_TAG_BYTES) {
    throw new Error('Размер зашифрованного вложения не совпадает');
  }

  const webCrypto = getWebCrypto();
  const rawKey = base64ToArrayBuffer(normalized.key);
  let key;
  try {
    key = await webCrypto.subtle.importKey(
      'raw',
      rawKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    );
  } finally {
    new Uint8Array(rawKey).fill(0);
  }
  const plaintext = await webCrypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: base64ToArrayBuffer(normalized.iv),
      additionalData: attachmentAdditionalData(normalized.id),
      tagLength: 128,
    },
    key,
    ciphertext,
  );
  if (plaintext.byteLength !== normalized.size) {
    new Uint8Array(plaintext).fill(0);
    throw new Error('Размер расшифрованного вложения не совпадает');
  }
  return plaintext;
}
