/**
 * `createPgPool` against a real Postgres: the statement timeout reaches the server, and a
 * pool whose idle client was terminated keeps working.
 */
import { createPgPool } from 'loopmem';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createIsolatedDb } from './_helpers/isolated-db.js';

const PG_URI = process.env['LOOPMEM_PG_URI'];

describe.skipIf(PG_URI === undefined || PG_URI === '')('createPgPool (real Postgres)', () => {
  let setupUri = '';
  let setupPool: pg.Pool | undefined;
  let dropDb: (() => Promise<void>) | undefined;

  beforeAll(async () => {
    const iso = await createIsolatedDb();
    setupUri = iso.setupUri;
    setupPool = iso.setupPool;
    dropDb = iso.dropDb;
  });

  afterAll(async () => {
    if (dropDb !== undefined) await dropDb();
  });

  it('applies statement_timeout to every connection and cancels a longer statement', async () => {
    const pool = createPgPool({ connectionString: setupUri, label: 'timeout-test', statementTimeoutMs: 200 });
    try {
      const shown = await pool.query<{ statement_timeout: string }>('SHOW statement_timeout');
      expect(shown.rows[0]?.statement_timeout).toBe('200ms');
      await expect(pool.query('SELECT pg_sleep(2)')).rejects.toMatchObject({ code: '57014' });
    } finally {
      await pool.end();
    }
  });

  it('leaves the server default when no statement timeout is given', async () => {
    const pool = createPgPool({ connectionString: setupUri, label: 'no-timeout-test' });
    try {
      const shown = await pool.query<{ statement_timeout: string }>('SHOW statement_timeout');
      expect(shown.rows[0]?.statement_timeout).toBe('0');
    } finally {
      await pool.end();
    }
  });

  it('answers the next query after its idle client is terminated', async () => {
    if (setupPool === undefined) throw new Error('setup did not run');
    const errors: Error[] = [];
    const pool = createPgPool({
      connectionString: setupUri,
      label: 'restart-test',
      onIdleClientError: (err) => errors.push(err),
    });
    try {
      const { rows } = await pool.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      expect(pool.idleCount).toBe(1);
      const pid = rows[0]?.pid;

      await setupPool.query('SELECT pg_terminate_backend($1)', [pid]);
      const deadline = Date.now() + 5_000;
      while (errors.length === 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }

      expect(errors).toHaveLength(1);
      expect((errors[0] as { code?: string }).code).toBe('57P01');
      const after = await pool.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      expect(after.rows[0]?.pid).not.toBe(pid);
    } finally {
      await pool.end();
    }
  });
});
