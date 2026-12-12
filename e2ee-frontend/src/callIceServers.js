const ICE_URL_PATTERN = /^(?:stun|stuns|turn|turns):/i;
const MAX_ICE_SERVERS = 2;
const MAX_ICE_URLS_PER_SERVER = 8;

export class CallIceServersError extends Error {
  constructor(message, status = null) {
    super(message);
    this.name = 'CallIceServersError';
    this.status = status;
  }
}

function requireAccessToken(accessToken) {
  if (!accessToken) {
    throw new CallIceServersError('Active session token required', 401);
  }
}

function normalizeUrls(urls) {
  if (!Array.isArray(urls) || !urls.length || urls.length > MAX_ICE_URLS_PER_SERVER) {
    return [];
  }
  const normalized = urls
    .map((url) => String(url || '').trim())
    .filter((url) => url && url.length <= 512 && ICE_URL_PATTERN.test(url));
  return normalized.length === urls.length ? normalized : [];
}

export function normalizeCallIceServers(payload) {
  if (!Array.isArray(payload?.ice_servers)) return [];
  return payload.ice_servers
    .slice(0, MAX_ICE_SERVERS)
    .map((server) => {
      const urls = normalizeUrls(server?.urls);
      if (!urls.length) return null;
      const username = String(server?.username || '');
      const credential = String(server?.credential || '');
      if ((username && !credential) || (!username && credential)) return null;
      return username
        ? { urls, username, credential }
        : { urls };
    })
    .filter(Boolean);
}

export async function requestCallIceServers(
  accessToken,
  fetchImpl = globalThis.fetch,
) {
  requireAccessToken(accessToken);
  const response = await fetchImpl('/me/call-ice', {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new CallIceServersError(
      payload.detail || 'Не удалось получить настройки соединения для звонка.',
      response.status,
    );
  }
  return normalizeCallIceServers(payload);
}
