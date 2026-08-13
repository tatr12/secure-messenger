import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getContactKeyTrust,
  observeContactKey,
  verifyContactKey,
} from './contactKeyTrust.js';

const firstFingerprint = 'a'.repeat(64);
const secondFingerprint = 'b'.repeat(64);

function createMemoryStorage() {
  const values = new Map();
  return {
    getItem(key) {
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      values.set(key, value);
    },
  };
}

test('a newly observed public key remains unverified', () => {
  const storage = createMemoryStorage();

  const trust = observeContactKey('alice', 'bob', firstFingerprint, {
    storage,
    now: '2026-08-13T10:00:00.000Z',
  });

  assert.deepEqual(trust, {
    status: 'unverified',
    fingerprint: firstFingerprint,
    previousFingerprint: null,
    verifiedAt: null,
  });
});

test('verification is scoped to the owner and contact, not a shared account state', () => {
  const storage = createMemoryStorage();
  const now = '2026-08-13T10:00:00.000Z';

  const verified = verifyContactKey('alice', 'bob', firstFingerprint, {
    storage,
    now,
  });
  const otherOwner = observeContactKey('charlie', 'bob', firstFingerprint, {
    storage,
    now,
  });

  assert.equal(verified.status, 'verified');
  assert.equal(verified.verifiedAt, now);
  assert.equal(otherOwner.status, 'unverified');
});

test('a replacement of a verified key is reported and never overwrites trust', () => {
  const storage = createMemoryStorage();
  verifyContactKey('alice', 'bob', firstFingerprint, {
    storage,
    now: '2026-08-13T10:00:00.000Z',
  });

  const changed = observeContactKey('alice', 'bob', secondFingerprint, {
    storage,
    now: '2026-08-13T11:00:00.000Z',
  });
  const stillChanged = observeContactKey('alice', 'bob', secondFingerprint, {
    storage,
    now: '2026-08-13T12:00:00.000Z',
  });
  const sendingTrust = getContactKeyTrust('alice', 'bob', secondFingerprint, {
    storage,
  });

  assert.equal(changed.status, 'changed');
  assert.equal(changed.previousFingerprint, firstFingerprint);
  assert.equal(stillChanged.status, 'changed');
  assert.equal(stillChanged.previousFingerprint, firstFingerprint);
  assert.equal(sendingTrust.status, 'changed');
  assert.equal(sendingTrust.previousFingerprint, firstFingerprint);
});

test('an explicit verification accepts a replacement only after the user confirms it', () => {
  const storage = createMemoryStorage();
  verifyContactKey('alice', 'bob', firstFingerprint, { storage });

  const verified = verifyContactKey('alice', 'bob', secondFingerprint, {
    storage,
    now: '2026-08-13T11:00:00.000Z',
  });
  const current = observeContactKey('alice', 'bob', secondFingerprint, { storage });

  assert.equal(verified.status, 'verified');
  assert.equal(current.status, 'verified');
  assert.equal(current.previousFingerprint, null);
});

test('verification is not reported as successful when public trust data cannot be stored', () => {
  const unavailableStorage = {
    getItem() {
      return null;
    },
    setItem() {
      throw new Error('Storage is unavailable');
    },
  };

  assert.throws(
    () => verifyContactKey('alice', 'bob', firstFingerprint, {
      storage: unavailableStorage,
    }),
    /Не удалось сохранить проверку ключа на устройстве/,
  );
});
