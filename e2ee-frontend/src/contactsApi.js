export class ContactsApiError extends Error {
  constructor(message, status = null) {
    super(message);
    this.name = 'ContactsApiError';
    this.status = status;
  }
}

function contactHeaders(accessToken) {
  if (!accessToken) {
    throw new ContactsApiError('Active session token required', 401);
  }
  return { Authorization: `Bearer ${accessToken}` };
}

async function parseContactResponse(response, fallbackMessage) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ContactsApiError(
      payload.detail || fallbackMessage,
      response.status,
    );
  }
  return payload;
}

export async function listContacts(accessToken, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl('/contacts', {
    headers: contactHeaders(accessToken),
    cache: 'no-store',
  });
  const contacts = await parseContactResponse(
    response,
    'Не удалось загрузить контакты',
  );
  if (!Array.isArray(contacts)) {
    throw new ContactsApiError('Сервер вернул некорректный список контактов');
  }
  return contacts;
}

export async function addContact(
  accessToken,
  username,
  fetchImpl = globalThis.fetch,
) {
  if (!username) throw new ContactsApiError('Contact username required');
  const response = await fetchImpl(`/contacts/${encodeURIComponent(username)}`, {
    method: 'POST',
    headers: contactHeaders(accessToken),
    cache: 'no-store',
  });
  return parseContactResponse(response, 'Не удалось добавить контакт');
}

export async function removeContact(
  accessToken,
  username,
  fetchImpl = globalThis.fetch,
) {
  if (!username) throw new ContactsApiError('Contact username required');
  const response = await fetchImpl(`/contacts/${encodeURIComponent(username)}`, {
    method: 'DELETE',
    headers: contactHeaders(accessToken),
    cache: 'no-store',
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new ContactsApiError(
      payload.detail || 'Не удалось удалить контакт',
      response.status,
    );
  }
}
