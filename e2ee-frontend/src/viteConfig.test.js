import assert from 'node:assert/strict';
import test from 'node:test';

import createViteConfig from '../vite.config.js';

test('development proxy forwards authenticated attachment, contact, and channel requests', () => {
  const config = createViteConfig({ mode: 'test' });

  assert.equal(
    config.server.proxy['/attachments'],
    'http://127.0.0.1:8000',
  );
  assert.equal(
    config.server.proxy['/contacts'],
    'http://127.0.0.1:8000',
  );
  assert.equal(
    config.server.proxy['/messages'],
    'http://127.0.0.1:8000',
  );
  assert.equal(
    config.server.proxy['/channels'],
    'http://127.0.0.1:8000',
  );
});
