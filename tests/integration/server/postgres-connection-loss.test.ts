/**
 * `loopmem server` survives Postgres closing its idle connections.
 *
 * In node-postgres an idle pooled client that receives an error emits `'error'` on the
 * pool. With no listener that event is an uncaught exception and the process exits. A
 * Postgres restart, a failover or an administrator terminating sessions all do this to
 * every idle client at once.
 *
 * The test is only meaningful with an IDLE client in the pool. `pg.Pool` opens no socket
 * until the first query, so terminating backends on a fresh server touches nothing and the
 * process survives trivially. The precondition is therefore asserted, not assumed: the
 * server's own role must hold an idle session in `pg_stat_activity` before it is killed.
 *
 * Survival alone is not enough either. A listener that swallows the error and leaves the
 * pool unusable would pass it, so the test also requires the next database probe to answer
 * 200 from the same process.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { APP_ROLE } from '../global-setup.js';
import { createIsolatedDb } from '../_helpers/isolated-db.js';

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '../../../..');
const CLI_DIST = resolve(REPO_ROOT, 'dist/agent-tools/cli.js');
const PG_URI = process.env['LOOPMEM_PG_URI'];

function freePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const server = createNetServer();
    server.once('error', rejectPort);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        if (address === null || typeof address === 'string') {
          rejectPort(new Error('could not reserve a local port'));
        } else {
          resolvePort(address.port);
        }
      });
    });
  });
}

async function waitFor<T>(
  what: string,
  probe: () => Promise<T | undefined>,
  timeoutMs: number,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value !== undefined) return value;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timed out after ${String(timeoutMs)}ms waiting for ${what}`);
}

async function healthDbStatus(port: number): Promise<number | undefined> {
  try {
    const res = await fetch(`http://127.0.0.1:${String(port)}/v1/health/db`);
    return res.status;
  } catch {
    return undefined;
  }
}

function isAlive(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null;
}

describe.skipIf(PG_URI === undefined || PG_URI === '' || !existsSync(CLI_DIST))(
  'loopmem server keeps serving after Postgres terminates its idle connections',
  () => {
    let child: ChildProcess | undefined;
    let stderr = '';
    let dropDb: (() => Promise<void>) | undefined;
    let setupPool: pg.Pool | undefined;
    let dbName = '';
    let port = 0;

    beforeAll(async () => {
      const iso = await createIsolatedDb();
      dropDb = iso.dropDb;
      setupPool = iso.setupPool;
      dbName = new URL(iso.setupUri).pathname.slice(1);
      port = await freePort();

      child = spawn(
        process.execPath,
        [CLI_DIST, 'server', '--port', String(port), '--host', '127.0.0.1'],
        {
          env: {
            ...process.env,
            // No provider call is made by this test; the key only lets the boot proceed.
            OPENAI_API_KEY: 'sk-fake-test-key-for-boot',
            LOOPMEM_PG_URI: iso.uri,
            LOOPMEM_MIGRATE_PG_URI: iso.setupUri,
            LOOPMEM_RECALL_TRACE: 'false',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf-8');
      });
    }, 30_000);

    afterAll(async () => {
      if (child !== undefined && isAlive(child)) {
        const closed = new Promise((r) => child?.once('close', r));
        child.kill('SIGTERM');
        await closed;
      }
      if (dropDb !== undefined) await dropDb();
    });

    test('an idle request connection is terminated; same process answers the next DB probe', async () => {
      if (child === undefined || setupPool === undefined) throw new Error('setup did not run');
      const server = child;
      const admin = setupPool;

      await waitFor(
        `/v1/health/db to answer 200 (stderr so far: ${stderr})`,
        async () => ((await healthDbStatus(port)) === 200 ? true : undefined),
        20_000,
      );

      // Precondition: the server's pool holds an idle client. Without it nothing below
      // exercises the path that used to kill the process.
      const idlePids = await waitFor(
        'an idle session of the request role',
        async () => {
          const res = await admin.query<{ pid: number }>(
            `SELECT pid FROM pg_stat_activity
              WHERE datname = $1 AND usename = $2 AND state = 'idle'`,
            [dbName, APP_ROLE],
          );
          return res.rows.length > 0 ? res.rows.map((r) => r.pid) : undefined;
        },
        10_000,
      );
      expect(idlePids.length).toBeGreaterThan(0);
      const pidBefore = server.pid;

      const terminated = await admin.query<{ ok: boolean }>(
        'SELECT pg_terminate_backend(pid) AS ok FROM unnest($1::int[]) AS pid',
        [idlePids],
      );
      expect(terminated.rows.every((r) => r.ok)).toBe(true);

      // Give the pool time to receive the termination and emit 'error'.
      await new Promise((r) => setTimeout(r, 1_500));

      expect(isAlive(server), `server exited; stderr:\n${stderr}`).toBe(true);
      expect(server.pid).toBe(pidBefore);
      expect(await healthDbStatus(port)).toBe(200);
      // The loss is reported, not swallowed: the operator sees which pool lost a client.
      expect(stderr).toMatch(/idle Postgres connection in pool "request" failed/);
    }, 60_000);
  },
);
