/**
 * Tenant isolation behind a transaction pooler.
 *
 * `rls-enforcement` proves the policies bind when the service owns its connections.
 * This file proves the workspace of a request still reaches every statement when a
 * PgBouncer in transaction mode sits in between, where a client connection maps to a
 * different server connection at each transaction. A workspace kept as a session setting
 * does not survive that: the statement after it can run where the setting was never made,
 * or where another request made its own.
 *
 * The pooler is real (see `_helpers/transaction-pooler.ts`) and holds two server
 * connections, so the requests below cannot each get one.
 */
import { tenantScopedPool, withWorkspaceScope } from 'loopmem';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { APP_PASSWORD, APP_ROLE } from '../global-setup.js';
import { createIsolatedDb, type IsolatedDb } from '../_helpers/isolated-db.js';
import {
  POOLER_SERVER_CONNECTIONS,
  startTransactionPooler,
  type TransactionPooler,
} from '../_helpers/transaction-pooler.js';

const WORKSPACES = ['ws-pooled-a', 'ws-pooled-b'] as const;
const ROWS_PER_WORKSPACE = 3;
const INTERLEAVED_REQUESTS = 200;
const READ_BOTH = `SELECT workspace_id FROM reflection_counters WHERE workspace_id = ANY($1)`;

let db: IsolatedDb;
let pooler: TransactionPooler;
let pooledRaw: pg.Pool;
let scoped: pg.Pool;

function ownRows(workspace: string, statements = 1): string[] {
  return Array.from({ length: ROWS_PER_WORKSPACE * statements }, () => workspace);
}

describe('tenant isolation holds behind a transaction pooler', () => {
  beforeAll(async () => {
    db = await createIsolatedDb();
    const seed = db.crossWorkspacePool('seeds rows in each of two workspaces');
    for (const ws of WORKSPACES) {
      for (let i = 0; i < ROWS_PER_WORKSPACE; i += 1) {
        await seed.query(
          `INSERT INTO reflection_counters (workspace_id, scope_user_id, count)
           VALUES ($1, $2, 1)`,
          [ws, `user-${String(i)}-of-${ws}`],
        );
      }
    }

    pooler = await startTransactionPooler(db.uri, APP_ROLE, APP_PASSWORD);
    pooledRaw = new pg.Pool({ connectionString: pooler.uri, max: 20 });
    scoped = tenantScopedPool(new pg.Pool({ connectionString: pooler.uri, max: 20 }));
  }, 120_000);

  afterAll(async () => {
    await pooledRaw?.end();
    await scoped?.end();
    pooler?.stop();
    await db?.dropDb();
  });

  it('the pooler really shares server connections between clients (guards against a vacuous suite)', async () => {
    const pids = await Promise.all(
      Array.from({ length: 20 }, async () => {
        const { rows } = await pooledRaw.query<{ pid: number }>(`SELECT pg_backend_pid() AS pid`);
        return rows[0]?.pid;
      }),
    );
    const distinct = new Set(pids);
    expect(distinct.size).toBeGreaterThan(0);
    expect(distinct.size).toBeLessThanOrEqual(POOLER_SERVER_CONNECTIONS);

    const role = await pooledRaw.query<{ bypass: boolean; superuser: boolean }>(
      `SELECT rolbypassrls AS bypass, rolsuper AS superuser FROM pg_roles WHERE rolname = current_user`,
    );
    expect(role.rows[0]).toEqual({ bypass: false, superuser: false });
  });

  it('interleaved requests of two workspaces each read all of their rows and none of the other', async () => {
    const results = await Promise.all(
      Array.from({ length: INTERLEAVED_REQUESTS }, async (_, i) => {
        const ws = WORKSPACES[i % WORKSPACES.length] as string;
        const seen = await withWorkspaceScope(ws, async () => {
          const { rows } = await scoped.query<{ workspace_id: string }>(READ_BOTH, [
            [...WORKSPACES],
          ]);
          return rows;
        });
        return { ws, seen };
      }),
    );

    const foreign = results.filter((r) => r.seen.some((row) => row.workspace_id !== r.ws));
    const incomplete = results.filter(
      (r) => r.seen.filter((row) => row.workspace_id === r.ws).length !== ROWS_PER_WORKSPACE,
    );
    expect(foreign.length, 'requests that read a row of the other workspace').toBe(0);
    expect(incomplete.length, 'requests that did not read all of their own rows').toBe(0);
  });

  it('a caller transaction on a checked-out connection keeps its workspace for every statement', async () => {
    const results = await Promise.all(
      Array.from({ length: 40 }, async (_, i) => {
        const ws = WORKSPACES[i % WORKSPACES.length] as string;
        return withWorkspaceScope(ws, async () => {
          const client = await scoped.connect();
          try {
            await client.query('BEGIN');
            const first = await client.query<{ workspace_id: string }>(READ_BOTH, [[...WORKSPACES]]);
            const second = await client.query<{ workspace_id: string }>(READ_BOTH, [[...WORKSPACES]]);
            await client.query('COMMIT');
            return { ws, rows: [...first.rows, ...second.rows] };
          } finally {
            client.release();
          }
        });
      }),
    );
    for (const r of results) {
      expect(r.rows.map((row) => row.workspace_id)).toEqual(ownRows(r.ws, 2));
    }
  });

  it('standalone statements on a checked-out connection each carry the workspace', async () => {
    const results = await Promise.all(
      Array.from({ length: 40 }, async (_, i) => {
        const ws = WORKSPACES[i % WORKSPACES.length] as string;
        return withWorkspaceScope(ws, async () => {
          const client = await scoped.connect();
          try {
            const first = await client.query<{ workspace_id: string }>(READ_BOTH, [[...WORKSPACES]]);
            const second = await client.query<{ workspace_id: string }>(READ_BOTH, [[...WORKSPACES]]);
            return { ws, rows: [...first.rows, ...second.rows] };
          } finally {
            client.release();
          }
        });
      }),
    );
    for (const r of results) {
      expect(r.rows.map((row) => row.workspace_id)).toEqual(ownRows(r.ws, 2));
    }
  });

  it('a transaction that names another workspace after BEGIN runs under the one it named', async () => {
    // The shape of the admin handlers: they open a transaction on a scoped
    // connection and set the target workspace themselves.
    const rows = await withWorkspaceScope(WORKSPACES[0], async () => {
      const client = await scoped.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SELECT set_config('app.workspace_id', $1, true)`, [WORKSPACES[1]]);
        const read = await client.query<{ workspace_id: string }>(READ_BOTH, [[...WORKSPACES]]);
        await client.query('COMMIT');
        return read.rows;
      } finally {
        client.release();
      }
    });
    expect(rows.map((row) => row.workspace_id)).toEqual(ownRows(WORKSPACES[1]));
  });

  it('a failed statement rolls its transaction back and the next request still reads its rows', async () => {
    await expect(
      withWorkspaceScope(WORKSPACES[0], () =>
        scoped.query(`SELECT 1 FROM table_that_does_not_exist`),
      ),
    ).rejects.toThrow(/does not exist/);

    const { rows } = await withWorkspaceScope(WORKSPACES[1], () =>
      scoped.query<{ workspace_id: string }>(READ_BOTH, [[...WORKSPACES]]),
    );
    expect(rows.map((row) => row.workspace_id)).toEqual(ownRows(WORKSPACES[1]));
  });

  it('no workspace is left on the server connections after the requests end', async () => {
    const settings = await Promise.all(
      Array.from({ length: 20 }, async () => {
        const { rows } = await pooledRaw.query<{ workspace: string | null }>(
          `SELECT current_setting('app.workspace_id', true) AS workspace`,
        );
        return rows[0]?.workspace ?? '';
      }),
    );
    expect(settings.filter((value) => value !== '')).toEqual([]);

    const { rows } = await pooledRaw.query(`SELECT 1 FROM reflection_counters`);
    expect(rows).toHaveLength(0);
  });
});
