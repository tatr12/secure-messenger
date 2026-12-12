export async function uploadEncryptedAttachment(
  accessToken,
  recipient,
  attachmentId,
  ciphertext,
  fetchImpl = fetch,
) {
  if (!accessToken) throw new Error('Отсутствует токен сессии');
  if (!recipient || !attachmentId) {
    throw new Error('Не указан получатель или вложение');
  }

  const response = await fetchImpl(
    `/attachments/${encodeURIComponent(attachmentId)}?recipient=${encodeURIComponent(recipient)}`,
    {
      method: 'POST',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/octet-stream',
      },
      body: ciphertext,
    },
  );
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(
      error.detail || `Не удалось загрузить вложение: HTTP ${response.status}`,
    );
  }
  return response.json();
}

export async function fetchEncryptedAttachment(
  accessToken,
  attachmentId,
  fetchImpl = fetch,
) {
  if (!accessToken) throw new Error('Отсутствует токен сессии');
  if (!attachmentId) throw new Error('Не указано вложение');

  const response = await fetchImpl(
    `/attachments/${encodeURIComponent(attachmentId)}`,
    {
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!response.ok) {
    throw Object.assign(
      new Error(`Не удалось скачать вложение: HTTP ${response.status}`),
      { status: response.status },
    );
  }
  return response.arrayBuffer();
}

export async function deleteEncryptedAttachment(
  accessToken,
  attachmentId,
  fetchImpl = fetch,
) {
  if (!accessToken) throw new Error('Отсутствует токен сессии');
  if (!attachmentId) throw new Error('Не указано вложение');

  const response = await fetchImpl(
    `/attachments/${encodeURIComponent(attachmentId)}`,
    {
      method: 'DELETE',
      cache: 'no-store',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!response.ok && response.status !== 404) {
    throw new Error(`Не удалось удалить вложение: HTTP ${response.status}`);
  }
  return true;
}
