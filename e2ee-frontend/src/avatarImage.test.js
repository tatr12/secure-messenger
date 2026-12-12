import assert from 'node:assert/strict';
import test from 'node:test';

import { getAvatarDataUrlPayloadBytes } from './avatarImage.js';

test('avatar payload size is measured in decoded bytes', () => {
  assert.equal(getAvatarDataUrlPayloadBytes('data:image/jpeg;base64,AA=='), 1);
  assert.equal(getAvatarDataUrlPayloadBytes('data:image/jpeg;base64,AAAA'), 3);
  assert.equal(getAvatarDataUrlPayloadBytes('not-a-data-url'), 0);
});
