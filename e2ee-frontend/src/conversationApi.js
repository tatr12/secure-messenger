export class ConversationApiError extends Error {
  constructor(message, status = null) {
    super(message);
    this.name = 'ConversationApiError';
    this.status = status;
  }
}

function requireAccessToken(accessToken) {
  if (!accessToken) {
    throw new ConversationApiError('Active session token required', 401);
  }
}

async function sendDeleteRequest(accessToken, path, fetchImpl = globalThis.fetch) {
  requireAccessToken(accessToken);
  const response = await fetchImpl(path, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
  if (response.ok) return true;

  const payload = await response.json().catch(() => ({}));
  throw new ConversationApiError(
    payload.detail || `Conversation action failed: HTTP ${response.status}`,
    response.status,
  );
}

export function hideMessageForSelf(accessToken, messageId, fetchImpl) {
  if (!Number.isInteger(messageId) || messageId < 1) {
    throw new ConversationApiError('Message id required');
  }
  return sendDeleteRequest(
    accessToken,
    `/messages/${messageId}/self`,
    fetchImpl,
  );
}

export function clearConversationForSelf(accessToken, partner, fetchImpl) {
  if (!partner) throw new ConversationApiError('Chat partner required');
  return sendDeleteRequest(
    accessToken,
    `/messages/conversations/${encodeURIComponent(partner)}/self`,
    fetchImpl,
  );
}

export function deleteConversationForBoth(accessToken, partner, fetchImpl) {
  if (!partner) throw new ConversationApiError('Chat partner required');
  return sendDeleteRequest(
    accessToken,
    `/messages/conversations/${encodeURIComponent(partner)}/both`,
    fetchImpl,
  );
}
