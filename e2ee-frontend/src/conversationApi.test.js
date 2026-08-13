import assert from 'node:assert/strict';
import test from 'node:test';

import {
  clearConversationForSelf,
  deleteConversationForBoth,
  hideMessageForSelf,
} from './conversationApi.js';

test('conversation deletion actions are authenticated and never cached', async () => {
  const calls = [];
  const fetchImpl = async (path, options) => {
    calls.push({ path, options });
    return { ok: true };
  };

  await hideMessageForSelf('token', 42, fetchImpl);
  await clearConversationForSelf('token', 'voiden_bob', fetchImpl);
  await deleteConversationForBoth('token', 'voiden_bob', fetchImpl);

  assert.deepEqual(
    calls.map(({ path }) => path),
    [
      '/messages/42/self',
      '/messages/conversations/voiden_bob/self',
      '/messages/conversations/voiden_bob/both',
    ],
  );
  assert.ok(calls.every(({ options }) => (
    options.method === 'DELETE' &&
    options.cache === 'no-store' &&
    options.headers.Authorization === 'Bearer token'
  )));
});
