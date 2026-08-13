import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getSessionRefreshDelay,
  listActiveSessions,
  refreshSession,
  revokeDeviceSession,
  revokeOtherSessions,
  revokeSession,
  SessionApiError,
} from './sessionApi.js';

test('session refresh uses only the HttpOnly cookie transport', async () => {
  let request;
  const data = await refreshSession(async (url, options) => {
    request = { url, options };
    return {
      ok: true,
      status: 200,
      async json() {
        return { access_token: 'new-access', expires_in: 900 };
      },
    };
  });

  assert.equal(data.access_token, 'new-access');
  assert.equal(request.url, '/session/refresh');
  assert.equal(request.options.credentials, 'same-origin');
  assert.equal(request.options.headers, undefined);
  assert.equal(request.options.cache, 'no-store');
});

test('session refresh reports an authorization failure', async () => {
  await assert.rejects(
    refreshSession(async () => ({ ok: false, status: 401 })),
    (error) => error instanceof SessionApiError && error.status === 401,
  );
});

test('logout revokes the cookie session and sends the current access token', async () => {
  let request;
  await revokeSession('current-access', async (url, options) => {
    request = { url, options };
    return { ok: true, status: 204 };
  });

  assert.equal(request.url, '/session/logout');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.credentials, 'same-origin');
  assert.equal(request.options.keepalive, true);
  assert.equal(request.options.headers.Authorization, 'Bearer current-access');
});

test('active sessions use an access token and do not allow cached data', async () => {
  let request;
  const sessions = await listActiveSessions('current-access', async (url, options) => {
    request = { url, options };
    return {
      ok: true,
      status: 200,
      async json() {
        return [{ id: 'session-1', current: true }];
      },
    };
  });

  assert.deepEqual(sessions, [{ id: 'session-1', current: true }]);
  assert.equal(request.url, '/sessions');
  assert.equal(request.options.headers.Authorization, 'Bearer current-access');
  assert.equal(request.options.cache, 'no-store');
});

test('a selected device session can be revoked without affecting the current one', async () => {
  let request;
  await revokeDeviceSession('current-access', 'other/device', async (url, options) => {
    request = { url, options };
    return { ok: true, status: 204 };
  });

  assert.equal(request.url, '/sessions/other%2Fdevice');
  assert.equal(request.options.method, 'DELETE');
  assert.equal(request.options.headers.Authorization, 'Bearer current-access');
  assert.equal(request.options.cache, 'no-store');
});

test('ending other sessions returns only the revoked session ids', async () => {
  let request;
  const revokedIds = await revokeOtherSessions('current-access', async (url, options) => {
    request = { url, options };
    return {
      ok: true,
      status: 200,
      async json() {
        return { revoked_session_ids: ['session-2', 'session-3'] };
      },
    };
  });

  assert.deepEqual(revokedIds, ['session-2', 'session-3']);
  assert.equal(request.url, '/sessions/revoke-others');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.headers.Authorization, 'Bearer current-access');
  assert.equal(request.options.cache, 'no-store');
});

test('session device actions reject an absent access token', async () => {
  await assert.rejects(
    listActiveSessions(''),
    (error) => error instanceof SessionApiError && error.status === 401,
  );
});

test('refresh is scheduled one minute before access token expiry', () => {
  assert.equal(getSessionRefreshDelay(900), 840_000);
  assert.equal(getSessionRefreshDelay(30), 1_000);
  assert.equal(getSessionRefreshDelay(undefined), 60_000);
});
