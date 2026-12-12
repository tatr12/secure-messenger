import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getVoiceAttachmentMimeType,
  isPlayableVoiceMessage,
  isPreviewableImage,
  isPreviewableVideo,
} from './attachmentPresentation.js';

test('only safe raster image types can be previewed', () => {
  assert.equal(isPreviewableImage({ type: 'image/jpeg' }), true);
  assert.equal(isPreviewableImage({ type: 'IMAGE/PNG' }), true);
  assert.equal(isPreviewableImage({ type: 'image/webp' }), true);
  assert.equal(isPreviewableImage({ type: 'image/svg+xml' }), false);
  assert.equal(isPreviewableImage({ type: 'text/plain' }), false);
  assert.equal(isPreviewableImage(), false);
});

test('only allowed video formats receive an inline player', () => {
  assert.equal(isPreviewableVideo({ type: 'video/mp4' }), true);
  assert.equal(isPreviewableVideo({ type: 'video/webm; codecs=vp9' }), true);
  assert.equal(isPreviewableVideo({ type: 'video/quicktime' }), true);
  assert.equal(isPreviewableVideo({ type: 'video/x-msvideo' }), false);
  assert.equal(isPreviewableVideo({ type: 'application/pdf' }), false);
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
