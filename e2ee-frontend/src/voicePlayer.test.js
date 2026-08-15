import assert from 'node:assert/strict';
import test from 'node:test';

import { formatVoicePlaybackTime } from './voicePlayer.js';

test('voice player formats elapsed and total playback time', () => {
  assert.equal(formatVoicePlaybackTime(0), '0:00');
  assert.equal(formatVoicePlaybackTime(67.9), '1:07');
  assert.equal(formatVoicePlaybackTime(-5), '0:00');
});
