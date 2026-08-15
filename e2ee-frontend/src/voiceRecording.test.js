import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createVoiceFileName,
  formatRecordingDuration,
  getVoiceSignalLevel,
  hasVoiceSignal,
  MAX_VOICE_RECORDING_MS,
  selectVoiceMimeType,
  voiceFileExtension,
} from './voiceRecording.js';

test('voice recording selects the first browser-supported audio codec', () => {
  assert.equal(
    selectVoiceMimeType((type) => type === 'audio/ogg;codecs=opus'),
    'audio/ogg;codecs=opus',
  );
  assert.equal(selectVoiceMimeType(() => false), '');
});

test('voice filenames keep a safe extension without user-supplied names', () => {
  assert.equal(voiceFileExtension('audio/mp4'), 'm4a');
  assert.equal(createVoiceFileName('audio/ogg;codecs=opus', 'voice-1'), 'voice-voice-1.ogg');
});

test('recording duration is formatted for the composer UI', () => {
  assert.equal(formatRecordingDuration(0), '0:00');
  assert.equal(formatRecordingDuration(65_999), '1:05');
});

test('voice recording has a bounded in-memory duration', () => {
  assert.equal(MAX_VOICE_RECORDING_MS, 240_000);
});

test('voice signal meter ignores silence and detects a microphone signal', () => {
  assert.equal(getVoiceSignalLevel(new Uint8Array([128, 128, 128])), 0);
  assert.equal(hasVoiceSignal(0), false);
  assert.equal(
    hasVoiceSignal(getVoiceSignalLevel(new Uint8Array([64, 192]))),
    true,
  );
});
