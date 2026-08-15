import assert from 'node:assert/strict';
import test from 'node:test';

import { buildForwardTargets } from './features/chat/forwardTargets.js';

test('forwarding targets include only established dialogs and saved contacts', () => {
  const targets = buildForwardTargets({
    chatPartners: ['bob', 'diana', 'stranger'],
    historyPartners: ['bob'],
    contacts: [{
      username: 'diana',
      display_name: 'Diana',
      avatar_url: 'data:image/png;base64,iVBORw0KGgo=',
      is_online: true,
    }],
    userCache: { bob: 'Bob', stranger: 'Stranger' },
    userProfiles: {
      bob: {
        username: 'bob',
        display_name: 'Bobby',
        avatar_url: 'data:image/png;base64,iVBORw0KGgoAAA=',
        is_online: false,
      },
    },
    currentUsername: 'alice',
  });

  assert.deepEqual(targets, [
    {
      username: 'bob',
      displayName: 'Bobby',
      avatarUrl: 'data:image/png;base64,iVBORw0KGgoAAA=',
      online: false,
    },
    {
      username: 'diana',
      displayName: 'Diana',
      avatarUrl: 'data:image/png;base64,iVBORw0KGgo=',
      online: true,
    },
  ]);
});

test('forwarding target search matches names and usernames', () => {
  const targets = buildForwardTargets({
    historyPartners: ['bob', 'diana'],
    userCache: { bob: 'Bob', diana: 'Диана' },
    currentUsername: 'alice',
    query: '@diana',
  });

  assert.deepEqual(targets.map(({ username }) => username), ['diana']);
});
