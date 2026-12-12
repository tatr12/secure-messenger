import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildCallHistory,
  formatCallHistoryDate,
} from './callHistory.js';

const CALL_ID = '12345678-1234-4234-8234-123456789abc';

test('call history uses completed calls and finds the other participant', () => {
  const calls = buildCallHistory([
    {
      id: 'start',
      type: 'call',
      from: 'alice',
      to: 'bob',
      call: { phase: 'started', mediaType: 'audio' },
      createdAt: '2026-08-15T09:00:00Z',
    },
    {
      id: 'outgoing-end',
      type: 'call',
      from: 'alice',
      to: 'bob',
      time: '09:03',
      createdAt: '2026-08-15T09:03:00Z',
      call: {
        callId: CALL_ID,
        phase: 'ended',
        mediaType: 'audio',
        durationSeconds: 180,
        durationLabel: '3:00',
      },
    },
    {
      id: 'incoming-end',
      type: 'call',
      from: 'charlie',
      to: 'alice',
      time: '10:05',
      createdAt: '2026-08-15T10:05:00Z',
      call: {
        phase: 'ended',
        mediaType: 'video',
        durationSeconds: 20,
        durationLabel: '0:20',
      },
    },
  ], 'alice');

  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], {
    id: 'incoming-end',
    callId: null,
    peer: 'charlie',
    direction: 'incoming',
    mediaType: 'video',
    durationSeconds: 20,
    durationLabel: '0:20',
    endedAt: '2026-08-15T10:05:00Z',
    time: '10:05',
  });
  assert.equal(calls[1].peer, 'bob');
  assert.equal(calls[1].direction, 'outgoing');
  assert.equal(calls[1].callId, CALL_ID);
});

test('call history date keeps a safe fallback for legacy records', () => {
  assert.equal(formatCallHistoryDate(null, '12:00'), '12:00');
  assert.match(
    formatCallHistoryDate('2026-08-15T09:03:00Z'),
    /15 авг\./,
  );
});
