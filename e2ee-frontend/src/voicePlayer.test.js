import assert from 'node:assert/strict';
import test from 'node:test';

import { analyzeVoiceSignal, formatVoicePlaybackTime } from './voicePlayer.js';

test('voice player formats elapsed and total playback time', () => {
  assert.equal(formatVoicePlaybackTime(0), '0:00');
  assert.equal(formatVoicePlaybackTime(67.9), '1:07');
  assert.equal(formatVoicePlaybackTime(-5), '0:00');
});

test('voice analysis distinguishes silent audio from a quiet recording', () => {
  const analyze = (...samples) => analyzeVoiceSignal({
    numberOfChannels: 1,
    length: samples.length,
    getChannelData: () => Float32Array.from(samples),
  }, 2);

  assert.equal(analyze(0, 0).hasSignal, false);
  assert.equal(analyze(0, 0.0008).hasSignal, true);
});
