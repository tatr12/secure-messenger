import assert from 'node:assert/strict';
import test from 'node:test';

import {
  decryptAttachmentCiphertext,
  encryptAttachmentFile,
  MAX_ATTACHMENT_BYTES,
  normalizeAttachmentMetadata,
  sanitizeAttachmentName,
} from './attachmentCrypto.js';

const ATTACHMENT_ID = '12345678-1234-4234-9234-123456789abc';

function makeFile(bytes, overrides = {}) {
  const source = Uint8Array.from(bytes);
  return {
    name: 'report.txt',
    type: 'text/plain',
    size: source.byteLength,
    async arrayBuffer() {
      return source.slice().buffer;
    },
    ...overrides,
  };
}

test('attachment ciphertext decrypts only with its authenticated metadata', async () => {
  const file = makeFile([1, 2, 3, 4, 5]);
  const encrypted = await encryptAttachmentFile(file, ATTACHMENT_ID);
  const plaintext = await decryptAttachmentCiphertext(
    encrypted.ciphertext,
    encrypted.metadata,
  );

  assert.deepEqual(Array.from(new Uint8Array(plaintext)), [1, 2, 3, 4, 5]);

  const wrongId = {
    ...encrypted.metadata,
    id: '22345678-1234-4234-9234-123456789abc',
  };
  await assert.rejects(
    decryptAttachmentCiphertext(encrypted.ciphertext, wrongId),
  );
});

test('attachment metadata is normalized before rendering or download', () => {
  const normalized = normalizeAttachmentMetadata({
    protocol: 'voiden.attachment',
    version: 1,
    id: ATTACHMENT_ID,
    cipher: 'AES-GCM',
    key: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    iv: 'AAAAAAAAAAAAAAAA',
    name: '../private\\report.txt',
    type: 'TEXT/PLAIN',
    size: 12,
  });

  assert.equal(normalized.name, '.._private_report.txt');
  assert.equal(normalized.type, 'text/plain');
  assert.equal(sanitizeAttachmentName('  '), 'attachment.bin');
});

test('audio codecs are removed from encrypted attachment MIME metadata', async () => {
  const encrypted = await encryptAttachmentFile(
    makeFile([1, 2, 3], {
      name: 'voice-safe-id.webm',
      type: 'audio/webm;codecs=opus',
    }),
    ATTACHMENT_ID,
  );

  assert.equal(encrypted.metadata.type, 'audio/webm');
});

test('encrypted video keeps its normalized media type inside the envelope', async () => {
  const encrypted = await encryptAttachmentFile(
    makeFile([1, 2, 3], {
      name: 'clip.mp4',
      type: 'video/mp4; codecs=avc1.42E01E',
    }),
    ATTACHMENT_ID,
  );

  assert.equal(encrypted.metadata.name, 'clip.mp4');
  assert.equal(encrypted.metadata.type, 'video/mp4');
});

test('empty and oversized attachments are rejected before upload', async () => {
  await assert.rejects(
    encryptAttachmentFile(makeFile([]), ATTACHMENT_ID),
    /пустой файл/,
  );
  await assert.rejects(
    encryptAttachmentFile(
      makeFile([1], { size: MAX_ATTACHMENT_BYTES + 1 }),
      ATTACHMENT_ID,
    ),
    /превышает 5 МБ/,
  );
});
