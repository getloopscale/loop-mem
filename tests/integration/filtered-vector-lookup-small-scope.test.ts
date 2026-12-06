/**
 * A scope that holds a small share of a table still finds its own nearest rows when the
 * planner serves the lookup from the table's global HNSW index.
 *
 * Two lookups order by distance with a scope filter and a small LIMIT: the semantic recall
 * cache (`PgvectorRecallCacheStore.get`) and the eviction long-tail signal
 * (`PgNearestNeighborProvider.nearest`). On a skewed table the planner picks the global HNSW
 * index for both, and a plain HNSW scan returns the `hnsw.ef_search` nearest rows of the whole
 * table before the scope filter runs. When rows of other scopes are nearer, the filter leaves
 * nothing: the cache misses an entry it holds, and the eviction pass sees a memory with
 * neighbours as fully isolated. `benchmarks/tenant-skew-ann.bench.ts` measures the curve; this
 * file pins the failure with crafted vectors so it is deterministic.
 *
 * The NON-VACUOUS cases prove the fixture reaches the failure: the old statement plans on the
 * HNSW index and, run as is, returns nothing for the target scope.
 *
 * Skipped when LOOPMEM_PG_URI is missing.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';

import { PgNearestNeighborProvider, runMigrations } from 'loopmem';

import { PgvectorRecallCacheStore } from '../../packages/core/src/infrastructure/db/recall-cache/pgvector-recall-cache-store.js';
import { deriveScopeKey } from '../../packages/core/src/infrastructure/db/recall-cache/scope-key.js';
import { withLocalSettingsForRead } from '../../packages/core/src/infrastructure/db/hnsw-iterative-scan.js';
import { transactionPool } from '../../packages/core/src/infrastructure/db/transaction-pool.js';

const ROOT_PG_URI = process.env['LOOPMEM_PG_URI'] ?? '';
const ISOLATED_DB = 'loopmem_filtered_vector_lookup_small_scope';
const PG_URI = ROOT_PG_URI.replace(/\/[^/]*$/, `/${ISOLATED_DB}`);
const DIM = 8;
const WS = 'ws-skew';
/** Rows of the dense scope, all nearer to the query than anything in the target scope. */
const DENSE_ROWS = 6000;
/** Rows of the target scope: one close match and the rest far from the query. */
const TARGET_ROWS = 2000;
const DEFAULT_EF_SEARCH = 40;

function norm(v: readonly number[]): number[] {
  const m = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / m);
}

function literal(v: readonly number[]): string {
  return `[${v.join(',')}]`;
}

/** Seeded uniform source (mulberry32), so the rows are distinct and the same on every run. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = seeded(192);
function jitter(scale: number): number {
  return (random() * 2 - 1) * scale;
}

const QUERY = norm([1, 0, 0, 0, 0, 0, 0, 0]);
/** Cosine 0.9 to QUERY: above the cache threshold (0.8), behind every dense row. */
const CLOSE_MATCH = norm([0.9, Math.sqrt(1 - 0.81), 0, 0, 0, 0, 0, 0]);

function denseVector(): number[] {
  return norm([1, 0, 0.01 + Math.abs(jitter(0.05)), jitter(0.05), jitter(0.05), 0, 0, 0]);
}

/** Far from QUERY (cosine below 0.3): fills the target scope without competing for the top. */
function farVector(): number[] {
  return norm([0.2, 0, 0, 0, 1, jitter(0.3), jitter(0.3), jitter(0.3)]);
}

describe.skipIf(ROOT_PG_URI === '')('filtered vector lookups find a small scope behind a dense one', () => {
  let pool: pg.Pool;

  beforeAll(async () => {
    const adminPool = new pg.Pool({ connectionString: ROOT_PG_URI.replace(/\/[^/]*$/, '/postgres') });
    await adminPool.query(`DROP DATABASE IF EXISTS ${ISOLATED_DB} WITH (FORCE)`);
    await adminPool.query(`CREATE DATABASE ${ISOLATED_DB}`);
    await adminPool.end();
    pool = new pg.Pool({ connectionString: PG_URI });
    await runMigrations(pool, { embeddingDim: DIM });
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    const adminPool = new pg.Pool({ connectionString: ROOT_PG_URI.replace(/\/[^/]*$/, '/postgres') });
    await adminPool.query(`DROP DATABASE IF EXISTS ${ISOLATED_DB} WITH (FORCE)`);
    await adminPool.end();
  });

  describe('recall cache lookup', () => {
    const target = { kind: 'user' as const, userId: 'target' };
    const targetKey = deriveScopeKey(target, WS);
    const denseKey = deriveScopeKey({ kind: 'user', userId: 'dense' }, WS);
    const oldGetSql = `SELECT (1 - (query_embedding <=> $2::vector)) AS similarity FROM recall_cache
       WHERE scope_key = $1 AND (1 - (query_embedding <=> $2::vector)) >= $3
         AND (expires_at IS NULL OR expires_at > NOW())
       ORDER BY query_embedding <=> $2::vector ASC LIMIT 1`;

    beforeAll(async () => {
      const rows: { key: string; v: number[] }[] = [];
      for (let i = 0; i < DENSE_ROWS; i += 1) rows.push({ key: denseKey, v: denseVector() });
      rows.push({ key: targetKey, v: CLOSE_MATCH });
      for (let i = 1; i < TARGET_ROWS; i += 1) rows.push({ key: targetKey, v: farVector() });
      for (let off = 0; off < rows.length; off += 500) {
        const chunk = rows.slice(off, off + 500);
        await pool.query(
          `INSERT INTO recall_cache (scope_key, query_embedding, result_set, workspace_id)
           SELECT k, v::vector, '[]'::jsonb, $3 FROM unnest($1::text[], $2::text[]) AS t(k, v)`,
          [chunk.map((r) => r.key), chunk.map((r) => literal(r.v)), WS],
        );
      }
      // The planner's choice depends on table statistics; production gets them from autovacuum.
      await pool.query('ANALYZE recall_cache');
    }, 120_000);

    it('returns the close match of the target scope', async () => {
      const store = new PgvectorRecallCacheStore(pool);
      const hit = await store.get(QUERY, target, WS);
      expect(hit?.similarity).toBeCloseTo(0.9, 5);
    });

    it('NON-VACUOUS: the old lookup plans on the global HNSW index and misses', async () => {
      const args = [targetKey, literal(QUERY), 0.8];
      const plan = (await pool.query<{ 'QUERY PLAN': string }>(`EXPLAIN ${oldGetSql}`, args)).rows
        .map((r) => r['QUERY PLAN'])
        .join('\n');
      expect(plan).toMatch(/recall_cache_scope_hnsw_idx/);
      const { rows } = await pool.query(oldGetSql, args);
      expect(rows).toEqual([]);
    });
  });

  describe('eviction nearest neighbour', () => {
    let anchorId = '';
    const oldNearestSql = `WITH self AS (SELECT embedding FROM memories WHERE id = $1)
      SELECT m.id FROM memories m
       WHERE m.user_id = $2 AND m.id <> $1 AND m.t_invalid IS NULL AND m.workspace_id = $3
       ORDER BY m.embedding <=> (SELECT embedding FROM self) ASC LIMIT 1`;

    beforeAll(async () => {
      const rows: { user: string; v: number[]; hash: string }[] = [];
      for (let i = 0; i < DENSE_ROWS; i += 1) rows.push({ user: 'dense', v: denseVector(), hash: `dense-${String(i)}` });
      rows.push({ user: 'target', v: QUERY, hash: 'anchor' });
      rows.push({ user: 'target', v: CLOSE_MATCH, hash: 'close' });
      for (let i = 2; i < TARGET_ROWS; i += 1) rows.push({ user: 'target', v: farVector(), hash: `far-${String(i)}` });
      for (let off = 0; off < rows.length; off += 500) {
        const chunk = rows.slice(off, off + 500);
        await pool.query(
          `INSERT INTO memories (text, hash, embedding, payload, user_id, workspace_id)
           SELECT h, h, v::vector, '{}'::jsonb, u, $4 FROM unnest($1::text[], $2::text[], $3::text[]) AS t(h, v, u)`,
          [chunk.map((r) => r.hash), chunk.map((r) => literal(r.v)), chunk.map((r) => r.user), WS],
        );
      }
      await pool.query('ANALYZE memories');
      const ids = await pool.query<{ id: string }>(`SELECT id FROM memories WHERE hash = 'anchor'`);
      anchorId = ids.rows[0]?.id ?? '';
    }, 120_000);

    it('finds a neighbour in the same scope instead of reporting the memory as isolated', async () => {
      // The HNSW walk is approximate: on the benchmark it returned the exact nearest row for 94%
      // of the anchors of a scope holding 5% of the table. What it must never do again is come
      // back empty, which made `distance()` report MAX_ISOLATION_DISTANCE (1) for a memory whose
      // scope has 2000 rows, one of them at distance 0.1.
      const provider = new PgNearestNeighborProvider(pool);
      const nearest = await provider.nearest(anchorId, { kind: 'user', userId: 'target' }, WS);
      expect(nearest).not.toBeNull();
      const { rows } = await pool.query<{ user_id: string }>('SELECT user_id FROM memories WHERE id = $1', [nearest?.id]);
      expect(rows[0]?.user_id).toBe('target');
      expect(nearest?.distance).toBeLessThan(1);
    });

    it('NON-VACUOUS: the old lookup plans on the global HNSW index and finds nothing', async () => {
      const args = [anchorId, 'target', WS];
      const plan = (await pool.query<{ 'QUERY PLAN': string }>(`EXPLAIN ${oldNearestSql}`, args)).rows
        .map((r) => r['QUERY PLAN'])
        .join('\n');
      expect(plan).toMatch(/memories_embedding_hnsw_idx/);
      const { rows: nearer } = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM memories WHERE user_id = 'dense' AND (embedding <=> $1::vector) < 0.1`,
        [literal(QUERY)],
      );
      expect(Number(nearer[0]?.n)).toBeGreaterThan(DEFAULT_EF_SEARCH);
      const { rows } = await pool.query(oldNearestSql, args);
      expect(rows).toEqual([]);
    });
  });

  describe('local settings', () => {
    it('leave a caller transaction with the values it had', async () => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SET LOCAL hnsw.ef_search = 55`);
        const inside = await withLocalSettingsForRead(transactionPool(client), { 'hnsw.ef_search': '100' }, async (c) =>
          (await c.query<{ v: string }>(`SELECT current_setting('hnsw.ef_search') AS v`)).rows[0]?.v,
        );
        const after = (await client.query<{ v: string }>(`SELECT current_setting('hnsw.ef_search') AS v`)).rows[0]?.v;
        await client.query('COMMIT');
        expect(inside).toBe('100');
        expect(after).toBe('55');
      } finally {
        client.release();
      }
    });
  });
});
