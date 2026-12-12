export class ChannelsApiError extends Error {
  constructor(message, status = null) {
    super(message);
    this.name = 'ChannelsApiError';
    this.status = status;
  }
}

function channelHeaders(accessToken, { json = false } = {}) {
  if (!accessToken) {
    throw new ChannelsApiError('Active session token required', 401);
  }
  return {
    Authorization: `Bearer ${accessToken}`,
    ...(json ? { 'Content-Type': 'application/json' } : {}),
  };
}

function channelPath(slug) {
  const cleanSlug = String(slug || '').trim();
  if (!cleanSlug) throw new ChannelsApiError('Channel slug required');
  return `/channels/${encodeURIComponent(cleanSlug)}`;
}

async function parseChannelResponse(response, fallbackMessage) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ChannelsApiError(
      payload.detail || fallbackMessage,
      response.status,
    );
  }
  return payload;
}

export async function listPublicChannels(
  accessToken,
  { query = '', limit = 20 } = {},
  fetchImpl = globalThis.fetch,
) {
  const search = new URLSearchParams({ limit: String(limit) });
  if (query.trim()) search.set('query', query.trim());
  const response = await fetchImpl(`/channels?${search.toString()}`, {
    headers: channelHeaders(accessToken),
    cache: 'no-store',
  });
  const channels = await parseChannelResponse(
    response,
    'Не удалось загрузить каналы',
  );
  if (!Array.isArray(channels)) {
    throw new ChannelsApiError('Сервер вернул некорректный список каналов');
  }
  return channels;
}

export async function listMyChannels(accessToken, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl('/channels/mine', {
    headers: channelHeaders(accessToken),
    cache: 'no-store',
  });
  const channels = await parseChannelResponse(
    response,
    'Не удалось загрузить ваши каналы',
  );
  if (!Array.isArray(channels)) {
    throw new ChannelsApiError('Сервер вернул некорректный список каналов');
  }
  return channels;
}

export async function createChannel(
  accessToken,
  data,
  fetchImpl = globalThis.fetch,
) {
  const response = await fetchImpl('/channels', {
    method: 'POST',
    headers: channelHeaders(accessToken, { json: true }),
    cache: 'no-store',
    body: JSON.stringify(data),
  });
  return parseChannelResponse(response, 'Не удалось создать канал');
}

export async function subscribeToChannel(
  accessToken,
  slug,
  fetchImpl = globalThis.fetch,
) {
  const response = await fetchImpl(`${channelPath(slug)}/subscribe`, {
    method: 'POST',
    headers: channelHeaders(accessToken),
    cache: 'no-store',
  });
  return parseChannelResponse(response, 'Не удалось подписаться на канал');
}

export async function unsubscribeFromChannel(
  accessToken,
  slug,
  fetchImpl = globalThis.fetch,
) {
  const response = await fetchImpl(`${channelPath(slug)}/subscribe`, {
    method: 'DELETE',
    headers: channelHeaders(accessToken),
    cache: 'no-store',
  });
  if (response.status === 204) return;
  await parseChannelResponse(response, 'Не удалось отписаться от канала');
}

export async function listChannelPosts(
  accessToken,
  slug,
  { beforeId = null, limit = 30 } = {},
  fetchImpl = globalThis.fetch,
) {
  const search = new URLSearchParams({ limit: String(limit) });
  if (beforeId) search.set('before_id', String(beforeId));
  const response = await fetchImpl(`${channelPath(slug)}/posts?${search}`, {
    headers: channelHeaders(accessToken),
    cache: 'no-store',
  });
  const posts = await parseChannelResponse(
    response,
    'Не удалось загрузить публикации',
  );
  if (!Array.isArray(posts)) {
    throw new ChannelsApiError('Сервер вернул некорректную ленту публикаций');
  }
  return posts;
}

export async function publishChannelPost(
  accessToken,
  slug,
  data,
  fetchImpl = globalThis.fetch,
) {
  const response = await fetchImpl(`${channelPath(slug)}/posts`, {
    method: 'POST',
    headers: channelHeaders(accessToken, { json: true }),
    cache: 'no-store',
    body: JSON.stringify(data),
  });
  return parseChannelResponse(response, 'Не удалось опубликовать запись');
}

export async function toggleChannelPostReaction(
  accessToken,
  slug,
  postId,
  reaction,
  fetchImpl = globalThis.fetch,
) {
  if (!Number.isInteger(postId) || postId < 1) {
    throw new ChannelsApiError('Channel post id required');
  }
  if (!['like', 'dislike'].includes(reaction)) {
    throw new ChannelsApiError('Unsupported channel post reaction');
  }
  const response = await fetchImpl(`${channelPath(slug)}/posts/${postId}/reaction`, {
    method: 'PUT',
    headers: channelHeaders(accessToken, { json: true }),
    cache: 'no-store',
    body: JSON.stringify({ reaction }),
  });
  return parseChannelResponse(response, 'Не удалось обновить реакцию');
}

export async function fetchChannelPostImage(accessToken, slug, postId, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl(`${channelPath(slug)}/posts/${encodeURIComponent(postId)}/image`, {
    headers: channelHeaders(accessToken),
    cache: 'no-store',
  });
  if (!response.ok) throw new ChannelsApiError('Фото недоступно', response.status);
  return response.blob();
}
