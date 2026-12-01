import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { rateLimitMiddleware } from './rate-limit.js';

/**
 * The bindings `@hono/node-server` hands every request: the Node request, whose socket
 * carries the peer address. A test passes them as the third argument of `app.request`.
 */
function nodeBindings(remoteAddress: string): { incoming: { socket: { remoteAddress: string } } } {
  return { incoming: { socket: { remoteAddress } } };
}

function appWithWriteLimit(): Hono {
  const app = new Hono();
  app.use('*', rateLimitMiddleware('write'));
  app.post('/v1/memories', (c) => c.json({ ok: true }));
  return app;
}

describe('rateLimitMiddleware keys an anonymous client by its socket address', () => {
  beforeEach(() => {
    vi.stubEnv('LOOPMEM_RATE_LIMIT_WRITES', '1');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test('a client over its limit does not block a client at another address', async () => {
    const app = appWithWriteLimit();
    await app.request('/v1/memories', { method: 'POST' }, nodeBindings('203.0.113.10'));

    const blocked = await app.request('/v1/memories', { method: 'POST' }, nodeBindings('203.0.113.10'));
    const other = await app.request('/v1/memories', { method: 'POST' }, nodeBindings('203.0.113.20'));

    expect(blocked.status).toBe(429);
    expect(other.status).toBe(200);
  });

  test('an IPv4-mapped IPv6 address shares the bucket of the IPv4 address', async () => {
    const app = appWithWriteLimit();
    await app.request('/v1/memories', { method: 'POST' }, nodeBindings('203.0.113.10'));

    const mapped = await app.request('/v1/memories', { method: 'POST' }, nodeBindings('::ffff:203.0.113.10'));

    expect(mapped.status).toBe(429);
  });
});
