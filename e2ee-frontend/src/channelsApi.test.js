import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ChannelsApiError,
  createChannel,
  listChannelPosts,
  listPublicChannels,
  subscribeToChannel,
  toggleChannelPostReaction,
  unsubscribeFromChannel,
} from './channelsApi.js';

test('public channel requests are bearer-authenticated and not cached', async () => {
  let request;
  const channels = await listPublicChannels(
    'session-token',
    { query: 'voiden', limit: 12 },
    async (url, options) => {
      request = { url, options };
      return new Response(JSON.stringify([]), { status: 200 });
    },
  );

  assert.deepEqual(channels, []);
  assert.equal(request.url, '/channels?limit=12&query=voiden');
  assert.equal(request.options.headers.Authorization, 'Bearer session-token');
  assert.equal(request.options.cache, 'no-store');
});

test('channel mutations use JSON with the active bearer token', async () => {
  let request;
  await createChannel(
    'session-token',
    {
      slug: 'voiden_news',
      title: 'VØIDEN News',
      visibility: 'public',
    },
    async (url, options) => {
      request = { url, options };
      return new Response(JSON.stringify({ slug: 'voiden_news' }), { status: 201 });
    },
  );

  assert.equal(request.url, '/channels');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.headers.Authorization, 'Bearer session-token');
  assert.equal(request.options.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(request.options.body), {
    slug: 'voiden_news',
    title: 'VØIDEN News',
    visibility: 'public',
  });
});

test('subscription and publication endpoints encode channel slugs', async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    if (url.includes('/posts')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    return new Response(JSON.stringify({ slug: 'news' }), { status: 200 });
  };

  await subscribeToChannel('token', 'news today', fetchImpl);
  await listChannelPosts('token', 'news today', { beforeId: 9 }, fetchImpl);
  await unsubscribeFromChannel(
    'token',
    'news today',
    async (url, options) => {
      requests.push({ url, options });
      return new Response(null, { status: 204 });
    },
  );

  assert.equal(requests[0].url, '/channels/news%20today/subscribe');
  assert.equal(requests[1].url, '/channels/news%20today/posts?limit=30&before_id=9');
  assert.equal(requests[2].url, '/channels/news%20today/subscribe');
  assert.equal(requests[2].options.method, 'DELETE');
});

test('channel API fails before a request if no active token is present', async () => {
  await assert.rejects(
    listPublicChannels(''),
    (error) => error instanceof ChannelsApiError && error.status === 401,
  );
});

test('post reactions are bearer-authenticated JSON updates', async () => {
  let request;
  const summary = await toggleChannelPostReaction(
    'session-token',
    'news today',
    42,
    'like',
    async (url, options) => {
      request = { url, options };
      return new Response(JSON.stringify({
        likes: 4,
        dislikes: 1,
        my_reaction: 'like',
      }), { status: 200 });
    },
  );

  assert.deepEqual(summary, { likes: 4, dislikes: 1, my_reaction: 'like' });
  assert.equal(request.url, '/channels/news%20today/posts/42/reaction');
  assert.equal(request.options.method, 'PUT');
  assert.equal(request.options.headers.Authorization, 'Bearer session-token');
  assert.deepEqual(JSON.parse(request.options.body), { reaction: 'like' });
});
