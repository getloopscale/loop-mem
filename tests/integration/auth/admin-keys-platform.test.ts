/**
 * REST e2e — Model B slice 1: platform-admin workspace-targeted mint + the
 * cross-workspace isolation the gateway relies on (per-key, provider-enforced).
 *
 * Exercises the ACTUAL HTTP path: createServer → requireScope (admin gate, which
 * a memory:platform-admin key satisfies via scopeSatisfies) → createKeyHandler
 * with an explicit workspace_id → auto-provision + bind. Then proves a key bound
 * to ws-A cannot read ws-B's memories (the confused-deputy defense-in-depth).
 *
 * The server is wired the way `run-server.ts` wires it when `LOOPMEM_ADMIN_PG_URI`
 * is set: the admin API on `loopmem_admin`, the credential verifier and the
 * members repository on `loopmem_app`, the stores on `tenantScopedPool` over the
 * application role. No statement under test runs as a superuser, so a missing
 * grant or a policy refusal shows up here as the 500 a deployment would see.
 *
 * The admin role is also held to least privilege: it reaches the key table and
 * may create workspace rows, and it cannot read a single memory.
 *
 * Run against real Postgres + pgvector (gated by LOOPMEM_PG_URI).
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';

import { createLocalMemory, PgvectorStore, tenantScopedPool } from 'loopmem';
import { DeterministicStubEmbedder } from 'loopmem/embedders/stub';
import type { LLM, LLMResponse, Memory, Message } from 'loopmem';
import { createPostgresMembersRepository, createServer } from 'loopmem-api';
import { ApiKeyAuthVerifier } from '../../../packages/api/src/server/auth/api-key-verifier.js';

import { createIsolatedDb, type IsolatedDb } from '../_helpers/isolated-db.js';

const PG_URI = process.env['LOOPMEM_PG_URI'];

const stubLlm: LLM = {
  generateResponse: () => Promise.resolve('[]'),
  generateChat: (_m: readonly Message[]): Promise<LLMResponse> =>
    Promise.resolve({ content: '[]', role: 'assistant' }),
};

/**
 * Seed a platform-admin key bound to a control-plane workspace.
 *
 * Two pools for two kinds of table: `workspaces` is scoped (written with the
 * context pinned to the row's own id) and `loopscale_api_keys` is not.
 */
async function seedPlatformKey(db: IsolatedDb, token: string): Promise<void> {
  await db
    .poolPinnedTo('ws-platform')
    .query(`INSERT INTO workspaces (id, name) VALUES ('ws-platform','ws-platform') ON CONFLICT (id) DO NOTHING`);
  await db.pool.query(
    `INSERT INTO loopscale_api_keys (id, subject, tenant_id, workspace_id, key_name, key_hash, key_prefix, scopes)
     VALUES ($1, 'platform', 'self', 'ws-platform', 'platform-key', $2, $3, $4::jsonb)`,
    [
      `apk-${randomUUID().slice(0, 16)}`,
      createHash('sha256').update(token).digest('hex'),
      token.slice(0, 12),
      JSON.stringify(['memory:platform-admin']),
    ],
  );
}

function mint(app: ReturnType<typeof createServer>, platformToken: string, body: unknown): Promise<Response> {
  return Promise.resolve(
    app.request('/v1/admin/keys', {
      method: 'POST',
      headers: { authorization: `Bearer ${platformToken}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

if (PG_URI === undefined || PG_URI === '') {
  describe.skip('Model B platform mint (LOOPMEM_PG_URI not set)', () => {
    test('placeholder', () => {
      /* no-op */
    });
  });
} else {
  describe('Model B: platform-admin workspace-targeted mint as loopmem_admin (REST e2e)', () => {
    let db: IsolatedDb;
    /** Key rows carry no row level security; the application role reads them back. */
    let pool: pg.Pool;
    /** Reads workspace and memory rows of several tenants to check what the mint did. */
    let inspect: pg.Pool;
    let app: ReturnType<typeof createServer>;
    const platformToken = `loopscale_live_${randomUUID()}${randomUUID()}`;
    const BOOTSTRAP_TOKEN = 'bootstrap-token-32-chars-minimum!!';

    beforeAll(async () => {
      db = await createIsolatedDb();
      pool = db.pool;
      inspect = db.crossWorkspacePool('checks the workspaces and memories the platform mint produced');
      await seedPlatformKey(db, platformToken);
      const memory: Memory = await createLocalMemory({
        vectorStore: new PgvectorStore(tenantScopedPool(db.pool)),
        embedder: new DeterministicStubEmbedder(),
        llm: stubLlm,
      });
      app = createServer({
        memory,
        authVerifier: new ApiKeyAuthVerifier(db.pool),
        adminApi: { pool: db.adminPool, bootstrapToken: BOOTSTRAP_TOKEN },
        membersRepository: createPostgresMembersRepository(db.pool),
      });
    }, 30_000);

    afterAll(async () => {
      await db?.dropDb();
    });

    test('the admin API runs as loopmem_admin, a role the policies contain', async () => {
      const { rows } = await db.adminPool.query<{ role: string; superuser: boolean; bypass: boolean }>(
        `SELECT current_user AS role, rolsuper AS superuser, rolbypassrls AS bypass
           FROM pg_roles WHERE rolname = current_user`,
      );

      expect(rows[0]).toEqual({ role: 'loopmem_admin', superuser: false, bypass: false });
    });

    test('platform-admin mints into a new workspace, auto-provisioning it', async () => {
      const res = await mint(app, platformToken, {
        name: 'gw-tn-alpha',
        scopes: ['memory:read', 'memory:write', 'memory:delete'],
        workspace_id: 'tn-alpha',
      });
      expect(res.status).toBe(200);
      const ws = await inspect.query<{ id: string }>(`SELECT id FROM workspaces WHERE id = 'tn-alpha'`);
      expect(ws.rows).toHaveLength(1);
      const key = await pool.query<{ workspace_id: string }>(
        `SELECT workspace_id FROM loopscale_api_keys WHERE key_name = 'gw-tn-alpha'`,
      );
      expect(key.rows[0]?.workspace_id).toBe('tn-alpha');
    });

    test('auto-provision is idempotent under concurrency (one workspaces row)', async () => {
      const wsId = 'tn-concurrent';
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          mint(app, platformToken, {
            name: `gw-${wsId}-${String(i)}`,
            scopes: ['memory:read'],
            workspace_id: wsId,
          }),
        ),
      );
      for (const r of results) expect(r.status).toBe(200);
      const ws = await inspect.query<{ n: string }>(`SELECT count(*)::text AS n FROM workspaces WHERE id = $1`, [wsId]);
      expect(ws.rows[0]?.n).toBe('1');
    });

    test('END-TO-END confused-deputy closure: keys MINTED via the platform path isolate cross-workspace', async () => {
      // HIGH (/review): drive the data path with keys produced by the REAL mint
      // path (not side-loaded), so the full chain mint → workspace-bind → isolate
      // is proven as one flow. Mint K_A (tn-x) and K_B (tn-y) via the platform key.
      const mintKey = async (ws: string): Promise<string> => {
        const res = await mint(app, platformToken, {
          name: `gw-${ws}`,
          scopes: ['memory:read', 'memory:write', 'memory:delete'],
          workspace_id: ws,
        });
        expect(res.status).toBe(200);
        return ((await res.json()) as { secret: string }).secret;
      };
      const secretA = await mintKey('tn-x');
      const secretB = await mintKey('tn-y');
      const userId = `u-${randomUUID()}`;
      const sharedText = 'cross workspace canary minted';
      // tn-y remembers via its minted key.
      const rememberB = await app.request('/v1/remember', {
        method: 'POST',
        headers: { authorization: `Bearer ${secretB}`, 'content-type': 'application/json' },
        body: JSON.stringify({ userId, text: sharedText, infer: false }),
      });
      expect(rememberB.status).toBe(201);
      // tn-x recall for the same user+text → empty (provider-enforced isolation
      // from the credential the platform mint bound it to).
      const recallA = await app.request('/v1/recall', {
        method: 'POST',
        headers: { authorization: `Bearer ${secretA}`, 'content-type': 'application/json' },
        body: JSON.stringify({ userId, query: sharedText, threshold: 0 }),
      });
      expect(recallA.status).toBe(200);
      expect(((await recallA.json()) as { results: unknown[] }).results).toHaveLength(0);
      // tn-y recall → sees its own row (proves the canary is findable in its ws).
      const recallB = await app.request('/v1/recall', {
        method: 'POST',
        headers: { authorization: `Bearer ${secretB}`, 'content-type': 'application/json' },
        body: JSON.stringify({ userId, query: sharedText, threshold: 0 }),
      });
      expect(((await recallB.json()) as { results: unknown[] }).results.length).toBeGreaterThan(0);
    });

    test('cross-workspace forget cannot delete another workspace memory (scoped-forget → 404)', async () => {
      // HIGH (/review): extend isolation proof beyond read to the mutating verb.
      const secretA = ((await (await mint(app, platformToken, { name: 'fa', scopes: ['memory:read', 'memory:write', 'memory:delete'], workspace_id: 'tn-fa' })).json()) as { secret: string }).secret;
      const secretB = ((await (await mint(app, platformToken, { name: 'fb', scopes: ['memory:read', 'memory:write', 'memory:delete'], workspace_id: 'tn-fb' })).json()) as { secret: string }).secret;
      const userId = `u-${randomUUID()}`;
      const r = await app.request('/v1/remember', {
        method: 'POST',
        headers: { authorization: `Bearer ${secretB}`, 'content-type': 'application/json' },
        body: JSON.stringify({ userId, text: 'forget canary', infer: false }),
      });
      expect(r.status).toBe(201);
      const memId = ((await r.json()) as { items: { id: string }[] }).items[0]?.id;
      expect(memId).toBeTruthy();
      // tn-A tries to scoped-forget tn-B's memory id → 404 (no existence leak).
      const del = await app.request(`/v1/scopes/user/${userId}/memories/${memId as string}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${secretA}` },
      });
      expect(del.status).toBe(404);
      // Confirm it still exists in tn-B.
      const stillThere = await inspect.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM memories WHERE id = $1 AND workspace_id = 'tn-fb' AND t_invalid IS NULL`,
        [memId],
      );
      expect(stillThere.rows[0]?.n).toBe('1');
    });

    test('EC-3: bootstrap-token mint with a target workspace_id provisions + binds', async () => {
      // Bootstrap is implicit platform-admin (first-key bootstrap, possibly the
      // gateway platform key). It must be able to target + provision a workspace.
      const res = await app.request('/v1/admin/keys', {
        method: 'POST',
        headers: { authorization: `Bearer ${BOOTSTRAP_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'bootstrap-platform', scopes: ['memory:platform-admin'], workspace_id: 'tn-bootstrap' }),
      });
      expect(res.status).toBe(200);
      const ws = await inspect.query<{ id: string }>(`SELECT id FROM workspaces WHERE id = 'tn-bootstrap'`);
      expect(ws.rows).toHaveLength(1);
      const key = await pool.query<{ workspace_id: string }>(
        `SELECT workspace_id FROM loopscale_api_keys WHERE key_name = 'bootstrap-platform'`,
      );
      expect(key.rows[0]?.workspace_id).toBe('tn-bootstrap');
    });

    test('EC-5: a memory:platform-admin key passes the memory:admin-gated lifecycle route (not 403)', async () => {
      // Proves the scopeSatisfies implication flows through requireScope end-to-end:
      // the gateway's platform key can list/rotate/revoke the keys it minted.
      const res = await app.request('/v1/admin/keys/list', {
        method: 'GET',
        headers: { authorization: `Bearer ${platformToken}` },
      });
      expect(res.status).not.toBe(403);
      expect(res.status).toBe(200);
    });

    test('list, rotate, lineage and revoke answer as loopmem_admin', async () => {
      const minted = await mint(app, platformToken, { name: 'gw-lifecycle', scopes: ['memory:read'], workspace_id: 'tn-life' });
      expect(minted.status).toBe(200);
      const { id } = (await minted.json()) as { id: string };
      const auth = { authorization: `Bearer ${platformToken}` };

      expect((await app.request('/v1/admin/keys/list', { headers: auth })).status).toBe(200);
      expect((await app.request(`/v1/admin/keys/${id}/rotate`, { method: 'POST', headers: auth })).status).toBe(200);
      expect((await app.request(`/v1/admin/keys/${id}/lineage`, { headers: auth })).status).toBe(200);
      expect((await app.request(`/v1/admin/keys/${id}`, { method: 'DELETE', headers: auth })).status).toBe(204);
    });

    test('the admin role cannot read the memories of a workspace it provisioned', async () => {
      const minted = await mint(app, platformToken, {
        name: 'gw-tn-private',
        scopes: ['memory:read', 'memory:write'],
        workspace_id: 'tn-private',
      });
      expect(minted.status).toBe(200);
      const secret = ((await minted.json()) as { secret: string }).secret;
      const remembered = await app.request('/v1/remember', {
        method: 'POST',
        headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
        body: JSON.stringify({ userId: `u-${randomUUID()}`, text: 'admin must not read this', infer: false }),
      });
      expect(remembered.status).toBe(201);

      // The context names the workspace, so a policy would admit the row: what
      // refuses here is the missing table privilege, not row level security.
      const client = await db.adminPool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SELECT set_config('app.workspace_id', 'tn-private', true)`);
        await expect(client.query(`SELECT text FROM memories`)).rejects.toThrow(
          /permission denied for table memories/,
        );
      } finally {
        await client.query('ROLLBACK').catch(() => undefined);
        client.release();
      }
    });

    test('the admin role holds privileges only on the tables the admin API touches', async () => {
      const { rows } = await db.adminPool.query<{ table_name: string; privileges: string }>(
        `SELECT c.relname AS table_name,
                concat_ws(',',
                  CASE WHEN has_table_privilege(c.oid, 'SELECT') THEN 'SELECT' END,
                  CASE WHEN has_table_privilege(c.oid, 'INSERT') THEN 'INSERT' END,
                  CASE WHEN has_table_privilege(c.oid, 'UPDATE') THEN 'UPDATE' END,
                  CASE WHEN has_table_privilege(c.oid, 'DELETE') THEN 'DELETE' END,
                  CASE WHEN has_any_column_privilege(c.oid, 'SELECT')
                        AND NOT has_table_privilege(c.oid, 'SELECT') THEN 'SELECT(columns)' END,
                  CASE WHEN has_any_column_privilege(c.oid, 'UPDATE')
                        AND NOT has_table_privilege(c.oid, 'UPDATE') THEN 'UPDATE(columns)' END
                ) AS privileges
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
          ORDER BY c.relname`,
      );
      const granted = Object.fromEntries(
        rows.filter((r) => r.privileges !== '').map((r) => [r.table_name, r.privileges]),
      );

      expect(granted).toEqual({
        admin_config: 'SELECT,UPDATE(columns)',
        loopscale_api_keys: 'SELECT,INSERT,UPDATE',
        workspace_users: 'SELECT',
        workspaces: 'INSERT,SELECT(columns)',
      });
    });

    // Last on purpose: it consumes the bootstrap token the tests above rely on.
    test('the bootstrap token mints the first admin key and is consumed, as loopmem_admin', async () => {
      const first = await app.request('/v1/admin/keys', {
        method: 'POST',
        headers: { authorization: `Bearer ${BOOTSTRAP_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'first-admin', scopes: ['memory:admin'] }),
      });
      expect(first.status).toBe(200);

      const flag = await pool.query<{ bootstrap_consumed: boolean }>(
        `SELECT bootstrap_consumed FROM admin_config WHERE id = 1`,
      );
      expect(flag.rows[0]?.bootstrap_consumed).toBe(true);
    });
  });
}
