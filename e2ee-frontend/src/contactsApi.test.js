import assert from 'node:assert/strict';
import test from 'node:test';

import {
  addContact,
  ContactsApiError,
  listContacts,
  removeContact,
} from './contactsApi.js';

test('contacts list uses the active bearer token and no-store', async () => {
  let request;
  const contacts = await listContacts('session-token', async (url, options) => {
    request = { url, options };
    return {
      ok: true,
      async json() {
        return [{ username: 'bob' }];
      },
    };
  });

  assert.equal(request.url, '/contacts');
  assert.equal(request.options.headers.Authorization, 'Bearer session-token');
  assert.equal(request.options.cache, 'no-store');
  assert.deepEqual(contacts, [{ username: 'bob' }]);
});

test('adding and removing contacts use authenticated scoped routes', async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    return {
      ok: true,
      async json() {
        return { username: 'bob', display_name: 'Bob' };
      },
    };
  };

  const contact = await addContact('session-token', 'bob smith', fetchImpl);
  await removeContact('session-token', 'bob smith', fetchImpl);

  assert.equal(requests[0].url, '/contacts/bob%20smith');
  assert.equal(requests[0].options.method, 'POST');
  assert.equal(requests[1].url, '/contacts/bob%20smith');
  assert.equal(requests[1].options.method, 'DELETE');
  assert.equal(requests[0].options.headers.Authorization, 'Bearer session-token');
  assert.equal(requests[1].options.cache, 'no-store');
  assert.equal(contact.username, 'bob');
});

test('contact actions reject an absent active session token', async () => {
  await assert.rejects(listContacts(''), ContactsApiError);
  await assert.rejects(addContact('', 'bob'), ContactsApiError);
  await assert.rejects(removeContact('', 'bob'), ContactsApiError);
});
