import assert from 'node:assert/strict';
import test from 'node:test';

import {
  deleteEncryptedAttachment,
  fetchEncryptedAttachment,
  uploadEncryptedAttachment,
} from './attachmentApi.js';

test('encrypted attachment upload uses bearer auth and an opaque body', async () => {
  const ciphertext = Uint8Array.from([1, 2, 3]).buffer;
  let request;
  const payload = await uploadEncryptedAttachment(
    'access-token',
    'bob',
    'attachment-id',
    ciphertext,
    async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        async json() {
          return { id: 'attachment-id', ciphertext_size: 3 };
        },
      };
    },
  );

  assert.equal(request.url, '/attachments/attachment-id?recipient=bob');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.headers.Authorization, 'Bearer access-token');
  assert.equal(
    request.options.headers['Content-Type'],
    'application/octet-stream',
  );
  assert.equal(request.options.body, ciphertext);
  assert.equal(payload.ciphertext_size, 3);
});

test('encrypted attachment download never uses a public URL', async () => {
  let request;
  const ciphertext = await fetchEncryptedAttachment(
    'access-token',
    'attachment-id',
    async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        async arrayBuffer() {
          return Uint8Array.from([4, 5, 6]).buffer;
        },
      };
    },
  );

  assert.equal(request.url, '/attachments/attachment-id');
  assert.equal(request.options.headers.Authorization, 'Bearer access-token');
  assert.deepEqual(Array.from(new Uint8Array(ciphertext)), [4, 5, 6]);
});

test('attachment API rejects missing session tokens', async () => {
  await assert.rejects(
    uploadEncryptedAttachment('', 'bob', 'id', new ArrayBuffer(1)),
    /токен сессии/,
  );
  await assert.rejects(
    fetchEncryptedAttachment('', 'id'),
    /токен сессии/,
  );
  await assert.rejects(
    deleteEncryptedAttachment('', 'id'),
    /токен сессии/,
  );
});

test('encrypted attachment deletion is authenticated and idempotent', async () => {
  let request;
  const deleted = await deleteEncryptedAttachment(
    'access-token',
    'attachment-id',
    async (url, options) => {
      request = { url, options };
      return { ok: false, status: 404 };
    },
  );

  assert.equal(deleted, true);
  assert.equal(request.url, '/attachments/attachment-id');
  assert.equal(request.options.method, 'DELETE');
  assert.equal(request.options.headers.Authorization, 'Bearer access-token');
});
