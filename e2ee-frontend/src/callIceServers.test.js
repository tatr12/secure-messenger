import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CallIceServersError,
  normalizeCallIceServers,
  requestCallIceServers,
} from './callIceServers.js';

test('call ICE settings keep valid public STUN and TURN entries only', () => {
  assert.deepEqual(
    normalizeCallIceServers({
      ice_servers: [
        { urls: ['stun:stun.voiden.example:3478'] },
        {
          urls: ['turns:turn.voiden.example:5349?transport=tcp'],
          username: '4600:alice',
          credential: 'short-lived-credential',
        },
      ],
    }),
    [
      { urls: ['stun:stun.voiden.example:3478'] },
      {
        urls: ['turns:turn.voiden.example:5349?transport=tcp'],
        username: '4600:alice',
        credential: 'short-lived-credential',
      },
    ],
  );
});

test('call ICE settings reject malformed relay data', () => {
  assert.deepEqual(
    normalizeCallIceServers({
      ice_servers: [
        { urls: ['https://not-an-ice-server.example'] },
        { urls: ['turn:turn.voiden.example'], username: 'alice' },
      ],
    }),
    [],
  );
});

test('call ICE settings are requested with an active bearer token and no cache', async () => {
  let request;
  const servers = await requestCallIceServers('access-token', async (url, options) => {
    request = { url, options };
    return {
      ok: true,
      json: async () => ({ ice_servers: [{ urls: ['stun:stun.voiden.example'] }] }),
    };
  });

  assert.equal(request.url, '/me/call-ice');
  assert.equal(request.options.headers.Authorization, 'Bearer access-token');
  assert.equal(request.options.cache, 'no-store');
  assert.deepEqual(servers, [{ urls: ['stun:stun.voiden.example'] }]);
});

test('call ICE settings require an active session token', async () => {
  await assert.rejects(
    requestCallIceServers(''),
    (error) => error instanceof CallIceServersError && error.status === 401,
  );
});
