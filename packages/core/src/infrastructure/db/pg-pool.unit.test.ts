import { describe, expect, it, vi } from 'vitest';

import { createPgPool } from './pg-pool.js';

// No socket is opened: `pg.Pool` connects lazily, and these tests never query.
const URI = 'postgres://user:secret@127.0.0.1:1/db';

describe('createPgPool', () => {
  it('reports an idle client error instead of throwing it', async () => {
    const onIdleClientError = vi.fn();
    const pool = createPgPool({ connectionString: URI, label: 'request', onIdleClientError });
    const err = Object.assign(new Error('terminating connection due to administrator command'), {
      code: '57P01',
    });

    // With no listener, EventEmitter#emit('error') throws: that throw is what ended the process.
    expect(() => pool.emit('error', err)).not.toThrow();
    expect(onIdleClientError).toHaveBeenCalledWith(err, 'request');
    await pool.end();
  });

  it('writes the pool label and the error code to stderr by default, never the URI', async () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const pool = createPgPool({ connectionString: URI, label: 'worker' });
      pool.emit('error', Object.assign(new Error('connection lost'), { code: '57P01' }));
      const line = String(write.mock.calls.at(-1)?.[0]);
      expect(line).toContain('idle Postgres connection in pool "worker" failed (57P01 connection lost)');
      expect(line).not.toContain('secret');
      await pool.end();
    } finally {
      write.mockRestore();
    }
  });

  it('declares its bounds and passes statement_timeout only when asked', async () => {
    const plain = createPgPool({ connectionString: URI, label: 'a' });
    expect(plain.options).toMatchObject({
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      maxLifetimeSeconds: 3_600,
    });
    expect(plain.options).not.toHaveProperty('statement_timeout');

    const bounded = createPgPool({
      connectionString: URI,
      label: 'b',
      max: 4,
      idleTimeoutMillis: 1_000,
      statementTimeoutMs: 15_000,
    });
    expect(bounded.options).toMatchObject({ max: 4, idleTimeoutMillis: 1_000, statement_timeout: 15_000 });
    await Promise.all([plain.end(), bounded.end()]);
  });

  it.each([
    [{ max: 0 }, /max must be at least 1/],
    [{ max: 2.5 }, /max must be a non-negative integer/],
    [{ statementTimeoutMs: -1 }, /statementTimeoutMs must be a non-negative integer/],
    [{ label: ' ' }, /label must name the pool/],
  ])('refuses %o', (override, message) => {
    expect(() => createPgPool({ connectionString: URI, label: 'x', ...override })).toThrow(message);
  });
});
