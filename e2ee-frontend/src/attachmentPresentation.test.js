import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getVoiceAttachmentMimeType,
  isPlayableVoiceMessage,
  isPreviewableImage,
} from './attachmentPresentation.js';

test('only safe raster image types can be previewed', () => {
  assert.equal(isPreviewableImage({ type: 'image/jpeg' }), true);
  assert.equal(isPreviewableImage({ type: 'IMAGE/PNG' }), true);
  assert.equal(isPreviewableImage({ type: 'image/webp' }), true);
  assert.equal(isPreviewableImage({ type: 'image/svg+xml' }), false);
  assert.equal(isPreviewableImage({ type: 'text/plain' }), false);
  assert.equal(isPreviewableImage(), false);
});

test('only generated audio attachments are rendered as voice messages', () => {
  assert.equal(
    isPlayableVoiceMessage({ type: 'audio/webm', name: 'voice-safe-id.webm' }),
    true,
  );
  assert.equal(
    getVoiceAttachmentMimeType({
      type: 'audio/webm;codecs=opus',
      name: 'voice-safe-id.webm',
    }),
    'audio/webm',
  );
  assert.equal(
    getVoiceAttachmentMimeType({
      type: 'application/octet-stream',
      name: 'voice-safe-id.webm',
    }),
    'audio/webm',
  );
  assert.equal(
    isPlayableVoiceMessage({ type: 'audio/webm', name: 'recording.webm' }),
    false,
  );
  assert.equal(
    isPlayableVoiceMessage({ type: 'text/plain', name: 'voice-note.txt' }),
    false,
  );
});
