export const KEY_ENVELOPE_V2_ITERATIONS = 600_000;

const KEY_ENVELOPE_V2_MAX_ITERATIONS = 2_000_000;
const KEY_ENVELOPE_V2_SALT_BYTES = 16;
const AES_GCM_IV_BYTES = 12;
const KEY_ENVELOPE_V2_AAD = new TextEncoder().encode('VØIDEN:key-envelope:v2');
const E2EE_KEY_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getWebCrypto() {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Web Crypto API недоступен');
  }
  return globalThis.crypto;
}

export const arrayBufferToBase64 = (buffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)));

export const base64ToArrayBuffer = (base64) => {
  if (!base64) throw new Error('Передан пустой Base64');
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)).buffer;
};

export async function getPublicKeyFingerprint(publicKey) {
  if (
    publicKey?.kty !== 'EC' ||
    publicKey?.crv !== 'P-256' ||
    typeof publicKey.x !== 'string' ||
    typeof publicKey.y !== 'string' ||
    !publicKey.x ||
    !publicKey.y
  ) {
    throw new Error('Недопустимый публичный E2EE-ключ');
  }

  const canonicalKey = JSON.stringify({
    crv: publicKey.crv,
    kty: publicKey.kty,
    x: publicKey.x,
    y: publicKey.y,
  });
  const digest = await getWebCrypto().subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonicalKey),
  );
  return Array.from(new Uint8Array(digest), (byte) => (
    byte.toString(16).padStart(2, '0')
  )).join('');
}

export function formatPublicKeyFingerprint(fingerprint) {
  if (!/^[a-f0-9]{64}$/.test(fingerprint)) {
    throw new Error('Недопустимый отпечаток публичного ключа');
  }
  return fingerprint.toUpperCase().match(/.{1,8}/g).join(' ');
}

export function normalizeE2EEKeyId(keyId) {
  if (typeof keyId !== 'string' || !E2EE_KEY_ID_PATTERN.test(keyId)) {
    throw new Error('Недопустимый идентификатор E2EE-ключа');
  }
  return keyId.toLowerCase();
}

export function getMessageKeyReferences(message, currentUsername) {
  const version = message?.version ?? 1;
  if (version === 1) return null;
  if (version !== 2) {
    throw new Error('Неподдерживаемая версия E2EE-пакета');
  }
  if (
    typeof currentUsername !== 'string' ||
    !currentUsername ||
    typeof message.from !== 'string' ||
    typeof message.to !== 'string'
  ) {
    throw new Error('Некорректные участники E2EE-пакета');
  }

  if (message.from === currentUsername) {
    return {
      myKeyId: normalizeE2EEKeyId(message.sender_key_id),
      partnerKeyId: normalizeE2EEKeyId(message.recipient_key_id),
      partnerUsername: message.to,
    };
  }
  if (message.to === currentUsername) {
    return {
      myKeyId: normalizeE2EEKeyId(message.recipient_key_id),
      partnerKeyId: normalizeE2EEKeyId(message.sender_key_id),
      partnerUsername: message.from,
    };
  }

  throw new Error('E2EE-пакет не принадлежит активному аккаунту');
}

async function deriveWrappingKey(password, salt, iterations, usages) {
  const webCrypto = getWebCrypto();
  const baseKey = await webCrypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return webCrypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usages
  );
}

export async function createKeyEnvelopeV2(privateKeyPkcs8, password) {
  const webCrypto = getWebCrypto();
  const salt = webCrypto.getRandomValues(
    new Uint8Array(KEY_ENVELOPE_V2_SALT_BYTES)
  );
  const iv = webCrypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
  const wrappingKey = await deriveWrappingKey(
    password,
    salt,
    KEY_ENVELOPE_V2_ITERATIONS,
    ['encrypt']
  );
  const ciphertext = await webCrypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: KEY_ENVELOPE_V2_AAD,
      tagLength: 128,
    },
    wrappingKey,
    privateKeyPkcs8
  );

  return {
    version: 2,
    kdf: {
      name: 'PBKDF2',
      hash: 'SHA-256',
      iterations: KEY_ENVELOPE_V2_ITERATIONS,
      salt: arrayBufferToBase64(salt.buffer),
    },
    cipher: {
      name: 'AES-GCM',
      iv: arrayBufferToBase64(iv.buffer),
      ciphertext: arrayBufferToBase64(ciphertext),
    },
  };
}

export async function decryptKeyEnvelope(keyEnvelope, password, username) {
  const webCrypto = getWebCrypto();

  if (keyEnvelope?.version === 1) {
    if (!username) throw new Error('Не указано имя пользователя для старого ключа');

    const salt = new TextEncoder().encode(`${username}_key_enc`);
    const wrappingKey = await deriveWrappingKey(password, salt, 10_000, ['decrypt']);
    return webCrypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: base64ToArrayBuffer(keyEnvelope.iv),
      },
      wrappingKey,
      base64ToArrayBuffer(keyEnvelope.ciphertext)
    );
  }

  if (
    keyEnvelope?.version !== 2 ||
    keyEnvelope.kdf?.name !== 'PBKDF2' ||
    keyEnvelope.kdf?.hash !== 'SHA-256' ||
    keyEnvelope.cipher?.name !== 'AES-GCM'
  ) {
    throw new Error('Неподдерживаемый формат контейнера ключа');
  }

  const iterations = keyEnvelope.kdf.iterations;
  if (
    !Number.isInteger(iterations) ||
    iterations < KEY_ENVELOPE_V2_ITERATIONS ||
    iterations > KEY_ENVELOPE_V2_MAX_ITERATIONS
  ) {
    throw new Error('Недопустимые параметры KDF');
  }

  const salt = new Uint8Array(base64ToArrayBuffer(keyEnvelope.kdf.salt));
  const iv = new Uint8Array(base64ToArrayBuffer(keyEnvelope.cipher.iv));
  if (salt.byteLength < KEY_ENVELOPE_V2_SALT_BYTES || iv.byteLength !== AES_GCM_IV_BYTES) {
    throw new Error('Недопустимые параметры шифрования');
  }

  const wrappingKey = await deriveWrappingKey(password, salt, iterations, ['decrypt']);
  return webCrypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: KEY_ENVELOPE_V2_AAD,
      tagLength: 128,
    },
    wrappingKey,
    base64ToArrayBuffer(keyEnvelope.cipher.ciphertext)
  );
}

export async function importVerifiedPrivateKey(privateKeyPkcs8, publicKey) {
  const webCrypto = getWebCrypto();
  const algorithm = { name: 'ECDH', namedCurve: 'P-256' };
  const validationKey = await webCrypto.subtle.importKey(
    'pkcs8',
    privateKeyPkcs8,
    algorithm,
    true,
    ['deriveBits', 'deriveKey']
  );
  const privateJwk = await webCrypto.subtle.exportKey('jwk', validationKey);

  if (privateJwk.x !== publicKey?.x || privateJwk.y !== publicKey?.y) {
    throw new Error('Приватный ключ не соответствует публичному ключу аккаунта');
  }

  return webCrypto.subtle.importKey(
    'pkcs8',
    privateKeyPkcs8,
    algorithm,
    false,
    ['deriveBits', 'deriveKey']
  );
}

export async function generateE2EEKeyMaterial(password) {
  const webCrypto = getWebCrypto();
  const generatedKeys = await webCrypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits', 'deriveKey'],
  );
  const publicKey = await webCrypto.subtle.exportKey('jwk', generatedKeys.publicKey);
  const privateKeyPkcs8 = await webCrypto.subtle.exportKey(
    'pkcs8',
    generatedKeys.privateKey,
  );

  try {
    const [keyEnvelope, privateKey] = await Promise.all([
      createKeyEnvelopeV2(privateKeyPkcs8, password),
      importVerifiedPrivateKey(privateKeyPkcs8, publicKey),
    ]);
    return { publicKey, keyEnvelope, privateKey };
  } finally {
    new Uint8Array(privateKeyPkcs8).fill(0);
  }
}

export async function unlockKeyEnvelope({
  keyEnvelope,
  password,
  username,
  publicKey,
}) {
  const privateKeyPkcs8 = await decryptKeyEnvelope(
    keyEnvelope,
    password,
    username
  );

  try {
    const privateKey = await importVerifiedPrivateKey(
      privateKeyPkcs8,
      publicKey
    );
    const migratedEnvelope = keyEnvelope.version === 1
      ? await createKeyEnvelopeV2(privateKeyPkcs8, password)
      : null;

    return { privateKey, migratedEnvelope };
  } finally {
    new Uint8Array(privateKeyPkcs8).fill(0);
  }
}

async function validatePublicE2EEKeyRecord(record, expectedKeyId = null) {
  const keyId = normalizeE2EEKeyId(record?.key_id);
  if (expectedKeyId && keyId !== normalizeE2EEKeyId(expectedKeyId)) {
    throw new Error('Сервер вернул другой E2EE-ключ');
  }
  if (!['active', 'retired', 'revoked'].includes(record?.status)) {
    throw new Error('Сервер вернул ключ с недопустимым статусом');
  }

  const fingerprint = await getPublicKeyFingerprint(record.public_key);
  return { ...record, key_id: keyId, fingerprint };
}

export async function fetchActivePublicE2EEKey(username) {
  if (typeof username !== 'string' || !username) {
    throw new Error('Не указан контакт для E2EE-ключа');
  }

  const response = await fetch(
    `/user/${encodeURIComponent(username)}/e2ee-keys/active`,
    { cache: 'no-store' },
  );
  if (!response.ok) {
    throw new Error('Не удалось получить активный E2EE-ключ контакта');
  }

  const key = await validatePublicE2EEKeyRecord(await response.json());
  if (key.status !== 'active') {
    throw new Error('Сервер вернул неактивный E2EE-ключ контакта');
  }
  return key;
}

export async function fetchPublicE2EEKey(username, keyId) {
  if (typeof username !== 'string' || !username) {
    throw new Error('Не указан контакт для E2EE-ключа');
  }
  const normalizedKeyId = normalizeE2EEKeyId(keyId);
  const response = await fetch(
    `/user/${encodeURIComponent(username)}/e2ee-keys/${normalizedKeyId}`,
    { cache: 'no-store' },
  );
  if (!response.ok) {
    throw new Error('Не удалось получить исторический E2EE-ключ контакта');
  }
  return validatePublicE2EEKeyRecord(await response.json(), normalizedKeyId);
}

function validateKeyEnvelopePayload(payload, expectedKeyId = null) {
  const returnedKeyId = normalizeE2EEKeyId(payload?.key_id);
  if (expectedKeyId && returnedKeyId !== normalizeE2EEKeyId(expectedKeyId)) {
    throw new Error('Сервер вернул другой контейнер E2EE-ключа');
  }
  if (!['active', 'retired', 'revoked'].includes(payload?.status)) {
    throw new Error('Сервер вернул контейнер ключа с недопустимым статусом');
  }
  return { ...payload, key_id: returnedKeyId };
}

export async function fetchKeyEnvelope(accessToken, keyId = null) {
  if (!accessToken) throw new Error('Отсутствует токен сессии');

  const normalizedKeyId = keyId ? normalizeE2EEKeyId(keyId) : null;
  const path = normalizedKeyId
    ? `/me/e2ee-keys/${normalizedKeyId}/key-envelope`
    : '/me/key-envelope';

  const response = await fetch(path, {
    cache: 'no-store',
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!response.ok) {
    throw new Error('Не удалось получить контейнер ключа');
  }

  return validateKeyEnvelopePayload(await response.json(), normalizedKeyId);
}

export async function fetchKeyEnvelopes(accessToken) {
  if (!accessToken) throw new Error('Отсутствует токен сессии');

  const response = await fetch('/me/e2ee-keys/key-envelopes', {
    cache: 'no-store',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    throw new Error('Не удалось получить контейнеры E2EE-ключей');
  }

  const payload = await response.json();
  if (!Array.isArray(payload)) {
    throw new Error('Сервер вернул некорректный список E2EE-ключей');
  }
  return payload.map((keyEnvelope) => validateKeyEnvelopePayload(keyEnvelope));
}

export async function updateKeyEnvelope(accessToken, password, keyEnvelope) {
  if (!accessToken) throw new Error('Отсутствует токен сессии');

  const response = await fetch('/me/key-envelope', {
    method: 'PUT',
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ password, key_envelope: keyEnvelope }),
  });

  if (!response.ok) {
    throw new Error('Не удалось обновить защиту контейнера ключа');
  }

  return response.json();
}

export async function rotateE2EEKey(
  accessToken,
  password,
  publicKey,
  keyEnvelope,
) {
  if (!accessToken) throw new Error('Отсутствует токен сессии');

  const response = await fetch('/me/e2ee-keys/rotate', {
    method: 'POST',
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      password,
      public_key: publicKey,
      key_envelope: keyEnvelope,
    }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.detail || 'Не удалось обновить E2EE-ключ');
    error.status = response.status;
    throw error;
  }

  const activeKey = await validatePublicE2EEKeyRecord(payload.active_key);
  if (activeKey.status !== 'active') {
    throw new Error('Сервер не активировал новый E2EE-ключ');
  }
  const expectedFingerprint = await getPublicKeyFingerprint(publicKey);
  if (activeKey.fingerprint !== expectedFingerprint) {
    throw new Error('Сервер вернул другой E2EE-ключ');
  }

  return {
    activeKey,
    retiredKeyId: normalizeE2EEKeyId(payload.retired_key_id),
  };
}

export async function decryptMessagePacket(
  msg,
  myPrivateKey,
  currentUsername,
  partnerData = null,
) {
  try {
    const webCrypto = getWebCrypto();
    const partner = msg.from === currentUsername ? msg.to : msg.from;
    let resolvedPartnerData = partnerData;

    if (!resolvedPartnerData) {
      const res = await fetch(`/user/${partner}`);
      if (!res.ok) throw new Error('Не удалось получить публичный ключ контакта');
      resolvedPartnerData = await res.json();
    }
    const partnerPublicKey = await webCrypto.subtle.importKey(
      'jwk',
      resolvedPartnerData.public_key,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      []
    );
    const aesKey = await webCrypto.subtle.deriveKey(
      { name: 'ECDH', public: partnerPublicKey },
      myPrivateKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    const decryptedRaw = await webCrypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToArrayBuffer(msg.iv) },
      aesKey,
      base64ToArrayBuffer(msg.ciphertext)
    );

    return new TextDecoder().decode(decryptedRaw);
  } catch {
    return '[Ошибка расшифровки пакета]';
  }
}
