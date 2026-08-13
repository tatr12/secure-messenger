import assert from 'node:assert/strict';
import test from 'node:test';

import { isPreviewableImage } from './attachmentPresentation.js';

test('only safe raster image types can be previewed', () => {
  assert.equal(isPreviewableImage({ type: 'image/jpeg' }), true);
  assert.equal(isPreviewableImage({ type: 'IMAGE/PNG' }), true);
  assert.equal(isPreviewableImage({ type: 'image/webp' }), true);
  assert.equal(isPreviewableImage({ type: 'image/svg+xml' }), false);
  assert.equal(isPreviewableImage({ type: 'text/plain' }), false);
  assert.equal(isPreviewableImage(), false);
});
