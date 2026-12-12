import assert from 'node:assert/strict';
import test from 'node:test';

import { buildCallSignal, parseIncomingCallSignal } from './callProtocol.js';

const CALL_ID = '12345678-1234-4234-9234-123456789abc';

test('call signalling serializes only the expected offer fields', () => {
  assert.deepEqual(
    buildCallSignal({
      type: 'call_offer',
      callId: CALL_ID.toUpperCase(),
      to: ' Bob ',
      sdp: { type: 'offer', sdp: 'v=0', untrusted: 'ignored' },
      media: 'video',
    }),
    {
      type: 'call_offer',
      call_id: CALL_ID,
      to: 'bob',
      sdp: { type: 'offer', sdp: 'v=0' },
      media: 'video',
    },
  );
});

test('call signalling keeps old audio calls compatible and rejects unknown media', () => {
  const audioOffer = buildCallSignal({
    type: 'call_offer',
    callId: CALL_ID,
    to: 'bob',
    sdp: { type: 'offer', sdp: 'v=0' },
  });
  assert.equal(audioOffer?.media, 'audio');

  assert.equal(
    buildCallSignal({
      type: 'call_offer',
      callId: CALL_ID,
      to: 'bob',
      sdp: { type: 'offer', sdp: 'v=0' },
      media: 'screen',
    }),
    null,
  );
});

test('call signalling rejects malformed candidates and unexpected peer data', () => {
  assert.equal(
    buildCallSignal({
      type: 'call_ice_candidate',
      callId: CALL_ID,
      to: 'bob',
      candidate: { candidate: 'candidate:1', sdpMLineIndex: -1 },
    }),
    null,
  );
  assert.equal(
    parseIncomingCallSignal({
      type: 'call_answer',
      call_id: CALL_ID,
      from: 'alice',
      to: 'bob',
      sdp: { type: 'offer', sdp: 'v=0' },
    }),
    null,
  );
});
