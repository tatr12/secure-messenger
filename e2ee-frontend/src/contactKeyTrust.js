const CONTACT_KEY_TRUST_PREFIX = 'voiden:contact-key-trust:v1';
const FINGERPRINT_PATTERN = /^[a-f0-9]{64}$/;

function normalizeUsername(username) {
  if (typeof username !== 'string' || !username.trim()) {
    throw new Error('Имя пользователя обязательно для проверки ключа');
  }
  return username.trim().toLowerCase();
}

function normalizeFingerprint(fingerprint) {
  const normalized = String(fingerprint || '').toLowerCase();
  if (!FINGERPRINT_PATTERN.test(normalized)) {
    throw new Error('Недопустимый отпечаток публичного ключа');
  }
  return normalized;
}

function trustStorageKey(ownerUsername, partnerUsername) {
  return [
    CONTACT_KEY_TRUST_PREFIX,
    encodeURIComponent(normalizeUsername(ownerUsername)),
    encodeURIComponent(normalizeUsername(partnerUsername)),
  ].join(':');
}

function readTrust(storage, key) {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (
      value?.version !== 1 ||
      !FINGERPRINT_PATTERN.test(value.fingerprint) ||
      (value.verifiedAt !== null && typeof value.verifiedAt !== 'string')
    ) {
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

function writeTrust(storage, key, value) {
  try {
    storage?.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function trustState(fingerprint, entry) {
  if (!entry) {
    return {
      status: 'unverified',
      fingerprint,
      previousFingerprint: null,
      verifiedAt: null,
    };
  }

  if (entry.fingerprint === fingerprint) {
    return {
      status: entry.verifiedAt ? 'verified' : 'unverified',
      fingerprint,
      previousFingerprint: null,
      verifiedAt: entry.verifiedAt,
    };
  }

  return {
    status: entry.verifiedAt ? 'changed' : 'unverified',
    fingerprint,
    previousFingerprint: entry.fingerprint,
    verifiedAt: entry.verifiedAt,
  };
}

export function getContactKeyTrust(
  ownerUsername,
  partnerUsername,
  fingerprint,
  { storage = globalThis.localStorage } = {},
) {
  const normalizedFingerprint = normalizeFingerprint(fingerprint);
  const key = trustStorageKey(ownerUsername, partnerUsername);
  return trustState(normalizedFingerprint, readTrust(storage, key));
}

export function observeContactKey(
  ownerUsername,
  partnerUsername,
  fingerprint,
  { storage = globalThis.localStorage, now = new Date().toISOString() } = {},
) {
  const normalizedFingerprint = normalizeFingerprint(fingerprint);
  const key = trustStorageKey(ownerUsername, partnerUsername);
  const entry = readTrust(storage, key);
  const currentState = trustState(normalizedFingerprint, entry);

  if (entry?.verifiedAt && entry.fingerprint !== normalizedFingerprint) {
    return currentState;
  }

  if (!entry || entry.fingerprint !== normalizedFingerprint) {
    writeTrust(storage, key, {
      version: 1,
      fingerprint: normalizedFingerprint,
      firstSeenAt: now,
      verifiedAt: null,
    });
  }

  return currentState;
}

export function verifyContactKey(
  ownerUsername,
  partnerUsername,
  fingerprint,
  { storage = globalThis.localStorage, now = new Date().toISOString() } = {},
) {
  const normalizedFingerprint = normalizeFingerprint(fingerprint);
  const key = trustStorageKey(ownerUsername, partnerUsername);
  const entry = readTrust(storage, key);
  const verifiedEntry = {
    version: 1,
    fingerprint: normalizedFingerprint,
    firstSeenAt: entry?.fingerprint === normalizedFingerprint
      ? entry.firstSeenAt
      : now,
    verifiedAt: now,
  };

  if (!writeTrust(storage, key, verifiedEntry)) {
    throw new Error('Не удалось сохранить проверку ключа на устройстве');
  }
  return trustState(normalizedFingerprint, verifiedEntry);
}
