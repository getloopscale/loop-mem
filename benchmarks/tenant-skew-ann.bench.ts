/**
 * Tenant-skew ANN benchmark: how vector search quality and latency behave for a workspace that
 * holds 50%, 5%, 0.5% and 0.05% of the rows of a table shared by many workspaces, behind one
 * global HNSW index per table (migrations 0000 and 0010).
 *
 * Every arm answers the same seeded queries and is scored against an exact ground truth computed
 * with index scans disabled (a sequential scan sorted by cosine distance), so recall@10 = 1.0 means
 * the arm returned the exact top 10 of the workspace.
 *
 * Arms over `memories` (the table recall reads):
 *   - current:            the real `PgvectorStore.search` (scope rows first, exact sort).
 *   - planner:            the plain `WHERE workspace_id = $1 ORDER BY distance LIMIT 10`, planner free.
 *   - hnsw:               the same query forced onto the global HNSW index (post-filter).
 *   - hnsw+relaxed/strict: forced HNSW with `hnsw.iterative_scan` (pgvector >= 0.8) set by SET LOCAL.
 *   - planner+strict:     the plain query with `hnsw.iterative_scan = strict_order`, planner free.
 *   - partition:          a copy of the rows in a table partitioned by hash(workspace_id) into
 *                         BENCH_PARTITIONS buckets with one HNSW index per partition, forced onto HNSW,
 *                         with and without iterative scan.
 * The other two places a scoped query orders by distance with LIMIT run through the real classes:
 *   - nearest-neighbor:   `PgNearestNeighborProvider.nearest` (eviction long-tail signal).
 *   - recall-cache:       `PgvectorRecallCacheStore.get` (semantic recall cache lookup).
 *
 * Data: BENCH_ROWS vectors of BENCH_DIM dimensions from a seeded Gaussian mixture of 64 shared
 * centers. Every workspace draws from all centers, so a workspace's rows are interleaved with
 * everyone else's in the vector space (the case HNSW post-filtering handles worst, and the common
 * one: tenants ask about the same kinds of things). Queries are a center plus the same noise.
 *
 * Usage (the bench creates and drops its own database next to the one in the URI):
 *   LOOPMEM_PG_URI=postgres://loopmem:loopmem@localhost:5432/loopmem \
 *     pnpm exec tsx benchmarks/tenant-skew-ann.bench.ts
 * Env: BENCH_ROWS (100000), BENCH_DIM (128), BENCH_QUERIES (100), BENCH_SEED (20261206),
 *      BENCH_PARTITIONS (64), BENCH_OUT (write the JSON result there).
 */
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

import pg from 'pg';

import { PgNearestNeighborProvider, PgvectorStore, runMigrations } from '../packages/core/src/index.js';
import { PgvectorRecallCacheStore } from '../packages/core/src/infrastructure/db/recall-cache/pgvector-recall-cache-store.js';
import { deriveScopeKey } from '../packages/core/src/infrastructure/db/recall-cache/scope-key.js';

const ADMIN_URI = process.env['LOOPMEM_PG_URI'];
if (ADMIN_URI === undefined || ADMIN_URI === '') {
  console.error('SKIP: LOOPMEM_PG_URI not set');
  process.exit(0);
}

const ROWS = Number(process.env['BENCH_ROWS'] ?? 100_000);
const DIM = Number(process.env['BENCH_DIM'] ?? 128);
const QUERIES = Number(process.env['BENCH_QUERIES'] ?? 100);
const SEED = Number(process.env['BENCH_SEED'] ?? 20261206);
const PARTITIONS = Number(process.env['BENCH_PARTITIONS'] ?? 64);
const OUT = process.env['BENCH_OUT'];
const K = 10;
const CENTERS = 64;
const NOISE = 0.05;
/** Rows of each workspace that is not a measured one. */
const FILLER_SIZE = 50;
/** The recall cache keeps at most this many rows per scope (DEFAULT_MAX_SIZE_PER_SCOPE). */
const CACHE_SCOPE_CAP = 1000;
const BENCH_DB = 'loopmem_tenant_skew_bench';

const MEASURED = [
  { workspace: 'ws-share-50', fraction: 0.5 },
  { workspace: 'ws-share-5', fraction: 0.05 },
  { workspace: 'ws-share-2', fraction: 0.02 },
  { workspace: 'ws-share-1', fraction: 0.01 },
  { workspace: 'ws-share-0.5', fraction: 0.005 },
  { workspace: 'ws-share-0.2', fraction: 0.002 },
  { workspace: 'ws-share-0.05', fraction: 0.0005 },
] as const;

// ---------------------------------------------------------------- seeded data

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = mulberry32(SEED);
function gaussian(): number {
  const u = Math.max(random(), Number.EPSILON);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
}

function normalize(v: Float64Array): Float64Array {
  let s = 0;
  for (const x of v) s += x * x;
  const n = Math.sqrt(s) || 1;
  return v.map((x) => x / n);
}

const centers: Float64Array[] = Array.from({ length: CENTERS }, () =>
  normalize(Float64Array.from({ length: DIM }, gaussian)),
);

function sampleVector(noise = NOISE): Float64Array {
  const c = centers[Math.floor(random() * CENTERS)] as Float64Array;
  return normalize(c.map((x) => x + gaussian() * noise));
}

function literal(v: ArrayLike<number>): string {
  return `[${Array.from(v, (x) => x.toFixed(6)).join(',')}]`;
}

function rowId(i: number): string {
  return `00000000-0000-4000-8000-${i.toString(16).padStart(12, '0')}`;
}

/** Workspace of every row, shuffled so heap order says nothing about the tenant. */
function assignWorkspaces(): string[] {
  const owners: string[] = [];
  for (const m of MEASURED) {
    for (let i = 0; i < Math.round(ROWS * m.fraction); i += 1) owners.push(m.workspace);
  }
  let filler = 0;
  while (owners.length < ROWS) {
    const ws = `ws-filler-${String(filler)}`;
    for (let i = 0; i < FILLER_SIZE && owners.length < ROWS; i += 1) owners.push(ws);
    filler += 1;
  }
  for (let i = owners.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [owners[i], owners[j]] = [owners[j] as string, owners[i] as string];
  }
  return owners;
}

// ---------------------------------------------------------------- measurement helpers

interface ArmResult {
  readonly arm: string;
  readonly table: string;
  readonly workspace: string;
  readonly fraction: number;
  readonly scopeRows: number;
  /** What `quality` counts: recall@10 for a search, a correct answer rate for a LIMIT 1 lookup. */
  readonly metric: 'recall@10' | 'correct nearest' | 'correct hit';
  readonly quality: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  /** Recall cache only: p95 of lookups that find nothing (the common case). */
  readonly missP95Ms?: number;
  readonly plan: string;
}

function percentile(xs: readonly number[], p: number): number {
  const sorted = [...xs].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx] ?? Number.NaN;
}

function recall(got: readonly string[], truth: readonly string[]): number {
  if (truth.length === 0) return 1;
  const t = new Set(truth);
  return got.filter((id) => t.has(id)).length / truth.length;
}

/** First plan node that touches the table, e.g. "Index Scan using memories_embedding_hnsw_idx". */
function planNode(lines: readonly string[], target = /Scan/): string {
  const hit = lines.find((l) => /Scan/.test(l) && target.test(l)) ?? lines[0] ?? '';
  return hit.replace(/^[\s>-]*/, '').replace(/\s+\(cost.*$/, '').replace(/ on \S+ \S+$/, '');
}

type Settings = Readonly<Record<string, string>>;

async function inTx<T>(pool: pg.Pool, settings: Settings, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const [k, v] of Object.entries(settings)) await client.query(`SET LOCAL ${k} = '${v}'`);
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Disables every path except an index scan, so an ORDER BY distance LIMIT must take the HNSW index. */
const FORCE_INDEX: Settings = { enable_seqscan: 'off', enable_bitmapscan: 'off', enable_sort: 'off' };

async function main(): Promise<void> {
  const admin = new pg.Pool({ connectionString: (ADMIN_URI as string).replace(/\/[^/]*$/, '/postgres') });
  await admin.query(`DROP DATABASE IF EXISTS ${BENCH_DB} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${BENCH_DB}`);
  await admin.end();
  const pool = new pg.Pool({ connectionString: (ADMIN_URI as string).replace(/\/[^/]*$/, `/${BENCH_DB}`), max: 2 });
  const { rows: ver } = await pool.query<{ v: string }>(`SELECT current_setting('server_version') AS v`);
  await runMigrations(pool, { embeddingDim: DIM });
  const { rows: ext } = await pool.query<{ extversion: string }>(`SELECT extversion FROM pg_extension WHERE extname = 'vector'`);
  console.error(`postgres ${String(ver[0]?.v)}, pgvector ${String(ext[0]?.extversion)}, rows=${String(ROWS)} dim=${String(DIM)} queries=${String(QUERIES)} seed=${String(SEED)}`);

  // ------------------------------------------------------------ seed memories
  const owners = assignWorkspaces();
  const vectors: Float64Array[] = Array.from({ length: ROWS }, () => sampleVector());
  await pool.query('DROP INDEX IF EXISTS memories_embedding_hnsw_idx');
  const BATCH = 500;
  for (let off = 0; off < ROWS; off += BATCH) {
    const values: string[] = [];
    const params: string[] = [];
    for (let i = off; i < Math.min(ROWS, off + BATCH); i += 1) {
      const p = params.length;
      values.push(`($${String(p + 1)}::uuid,$${String(p + 2)},$${String(p + 3)},$${String(p + 4)}::vector,$${String(p + 5)}::jsonb,$${String(p + 6)},$${String(p + 7)})`);
      const ws = owners[i] as string;
      params.push(rowId(i), `fact ${String(i)}`, `h${String(i)}`, literal(vectors[i] as Float64Array), JSON.stringify({ text: `fact ${String(i)}` }), `user-${ws}`, ws);
    }
    await pool.query(
      `INSERT INTO memories (id, text, hash, embedding, payload, user_id, workspace_id) VALUES ${values.join(',')}`,
      params,
    );
  }
  let t0 = performance.now();
  // Same DDL as migration 0000 (pgvector defaults m = 16, ef_construction = 64).
  await pool.query('CREATE INDEX memories_embedding_hnsw_idx ON memories USING hnsw (embedding vector_cosine_ops)');
  console.error(`memories HNSW build: ${(performance.now() - t0).toFixed(0)} ms`);
  await pool.query('ANALYZE memories');

  // ------------------------------------------------------------ partitioned copy
  t0 = performance.now();
  await pool.query(
    `CREATE TABLE bench_memories_by_workspace_hash (id uuid NOT NULL, workspace_id text NOT NULL, t_invalid timestamptz, embedding vector(${String(DIM)}) NOT NULL)
       PARTITION BY HASH (workspace_id)`,
  );
  for (let p = 0; p < PARTITIONS; p += 1) {
    await pool.query(
      `CREATE TABLE bench_memories_by_workspace_hash_${String(p)} PARTITION OF bench_memories_by_workspace_hash
         FOR VALUES WITH (MODULUS ${String(PARTITIONS)}, REMAINDER ${String(p)})`,
    );
  }
  await pool.query(`INSERT INTO bench_memories_by_workspace_hash SELECT id, workspace_id, t_invalid, embedding FROM memories`);
  await pool.query(`CREATE INDEX ON bench_memories_by_workspace_hash USING hnsw (embedding vector_cosine_ops)`);
  await pool.query('ANALYZE bench_memories_by_workspace_hash');
  console.error(`partitioned copy (${String(PARTITIONS)} buckets) + per-partition HNSW: ${(performance.now() - t0).toFixed(0)} ms`);

  // ------------------------------------------------------------ recall cache rows
  // A scope keeps at most CACHE_SCOPE_CAP rows, so a workspace's rows are split into chunks of that
  // size, one user scope per chunk. The cache then holds ROWS rows, one per memory.
  await pool.query('DROP INDEX IF EXISTS recall_cache_scope_hnsw_idx');
  await pool.query(
    `INSERT INTO recall_cache (scope_key, query_embedding, result_set, threshold_used, workspace_id)
     SELECT 'ws:' || workspace_id || '|user:' || user_id || '-' || ((row_number() OVER (PARTITION BY workspace_id ORDER BY id) - 1) / ${String(CACHE_SCOPE_CAP)}),
            embedding, '[]'::jsonb, 0.8, workspace_id
       FROM memories`,
  );
  await pool.query('CREATE INDEX recall_cache_scope_hnsw_idx ON recall_cache USING hnsw (query_embedding vector_cosine_ops)');
  await pool.query('ANALYZE recall_cache');

  const store = new PgvectorStore(pool, { embeddingDim: DIM });
  const nearest = new PgNearestNeighborProvider(pool);
  const cache = new PgvectorRecallCacheStore(pool);
  const results: ArmResult[] = [];

  const plainSql = `SELECT id FROM memories WHERE workspace_id = $1 AND t_invalid IS NULL ORDER BY embedding <=> $2::vector LIMIT ${String(K)}`;
  const partitionSql = `SELECT id FROM bench_memories_by_workspace_hash WHERE workspace_id = $1 AND t_invalid IS NULL ORDER BY embedding <=> $2::vector LIMIT ${String(K)}`;

  for (const m of MEASURED) {
    const scopeRows = owners.filter((o) => o === m.workspace).length;
    const queries = Array.from({ length: QUERIES }, () => literal(sampleVector()));
    const truth: string[][] = [];
    for (const q of queries) {
      const ids = await inTx(pool, { enable_indexscan: 'off', enable_bitmapscan: 'off' }, async (c) =>
        (await c.query<{ id: string }>(plainSql, [m.workspace, q])).rows.map((r) => r.id),
      );
      truth.push(ids);
    }

    const sqlArm = async (arm: string, table: string, sql: string, settings: Settings, expectHnsw: boolean): Promise<void> => {
      const plan = await inTx(pool, settings, async (c) =>
        (await c.query<{ 'QUERY PLAN': string }>(`EXPLAIN ${sql}`, [m.workspace, queries[0]])).rows.map((r) => r['QUERY PLAN']),
      );
      const node = planNode(plan);
      if (expectHnsw && !/Index Scan using \S*(hnsw|embedding)\S*/.test(plan.join('\n'))) {
        throw new Error(`arm ${arm} was meant to run on the HNSW index but planned: ${plan.join(' | ')}`);
      }
      await inTx(pool, settings, (c) => c.query(sql, [m.workspace, queries[0]])); // warm
      const times: number[] = [];
      let sum = 0;
      for (let i = 0; i < QUERIES; i += 1) {
        const ids = await inTx(pool, settings, async (c) => {
          const s = performance.now();
          const r = await c.query<{ id: string }>(sql, [m.workspace, queries[i]]);
          times.push(performance.now() - s);
          return r.rows.map((x) => x.id);
        });
        sum += recall(ids, truth[i] as string[]);
      }
      results.push({ arm, table, workspace: m.workspace, fraction: m.fraction, scopeRows, metric: 'recall@10', quality: sum / QUERIES, p50Ms: percentile(times, 0.5), p95Ms: percentile(times, 0.95), plan: node });
    };

    // current: the real store path
    {
      const vecs = queries.map((q) => JSON.parse(q) as number[]);
      await store.search(vecs[0] as number[], K, { workspace_id: m.workspace });
      const times: number[] = [];
      let sum = 0;
      for (let i = 0; i < QUERIES; i += 1) {
        const s = performance.now();
        const got = await store.search(vecs[i] as number[], K, { workspace_id: m.workspace });
        times.push(performance.now() - s);
        sum += recall(got.map((r) => r.id), truth[i] as string[]);
      }
      results.push({ arm: 'current (PgvectorStore.search)', table: 'memories', workspace: m.workspace, fraction: m.fraction, scopeRows, metric: 'recall@10', quality: sum / QUERIES, p50Ms: percentile(times, 0.5), p95Ms: percentile(times, 0.95), plan: 'CTE scope scan + exact sort' });
    }
    await sqlArm('planner', 'memories', plainSql, {}, false);
    await sqlArm('hnsw ef40', 'memories', plainSql.replace('workspace_id = $1', "(workspace_id || '') = $1"), { ...FORCE_INDEX }, true);
    await sqlArm('hnsw ef100', 'memories', plainSql.replace('workspace_id = $1', "(workspace_id || '') = $1"), { ...FORCE_INDEX, 'hnsw.ef_search': '100' }, true);
    await sqlArm('hnsw ef40 + relaxed_order', 'memories', plainSql.replace('workspace_id = $1', "(workspace_id || '') = $1"), { ...FORCE_INDEX, 'hnsw.iterative_scan': 'relaxed_order' }, true);
    await sqlArm('hnsw ef40 + strict_order', 'memories', plainSql.replace('workspace_id = $1', "(workspace_id || '') = $1"), { ...FORCE_INDEX, 'hnsw.iterative_scan': 'strict_order' }, true);
    await sqlArm('hnsw ef40 + strict_order, max_scan_tuples 100000', 'memories', plainSql.replace('workspace_id = $1', "(workspace_id || '') = $1"), { ...FORCE_INDEX, 'hnsw.iterative_scan': 'strict_order', 'hnsw.max_scan_tuples': '100000' }, true);
    await sqlArm('planner + strict_order', 'memories', plainSql, { 'hnsw.iterative_scan': 'strict_order' }, false);
    await sqlArm(`partition x${String(PARTITIONS)} hnsw ef40`, 'by-hash', partitionSql, { ...FORCE_INDEX }, true);
    await sqlArm(`partition x${String(PARTITIONS)} hnsw ef40 + strict_order`, 'by-hash', partitionSql, { ...FORCE_INDEX, 'hnsw.iterative_scan': 'strict_order' }, true);

    // nearest-neighbor: real provider, member rows of the workspace as the anchor
    {
      const members: string[] = [];
      for (let i = 0; i < ROWS && members.length < QUERIES; i += 1) if (owners[i] === m.workspace) members.push(rowId(i));
      const nnSql = `WITH self AS (SELECT embedding FROM memories WHERE id = $1)
        SELECT m.id, m.embedding <=> (SELECT embedding FROM self) AS distance FROM memories m
         WHERE m.user_id = $2 AND m.id <> $1 AND m.t_invalid IS NULL AND m.workspace_id = $3
         ORDER BY m.embedding <=> (SELECT embedding FROM self) ASC LIMIT 1`;
      const user = `user-${m.workspace}`;
      const exactNnSql = `WITH self AS (SELECT embedding FROM memories WHERE id = $1),
        scoped AS MATERIALIZED (SELECT m.id, m.embedding FROM memories m
          WHERE m.user_id = $2 AND m.id <> $1 AND m.t_invalid IS NULL AND m.workspace_id = $3)
        SELECT s.id, s.embedding <=> (SELECT embedding FROM self) AS distance FROM scoped s
         ORDER BY s.embedding <=> (SELECT embedding FROM self) ASC LIMIT 1`;
      const truth: (string | undefined)[] = [];
      for (const id of members) {
        truth.push(await inTx(pool, { enable_indexscan: 'off', enable_bitmapscan: 'off' }, async (c) =>
          (await c.query<{ id: string }>(nnSql, [id, user, m.workspace])).rows[0]?.id,
        ));
      }
      const nnArm = async (arm: string, run: (id: string) => Promise<string | undefined>, planSql: string, settings: Settings): Promise<void> => {
        const plan = await inTx(pool, settings, async (c) =>
          (await c.query<{ 'QUERY PLAN': string }>(`EXPLAIN ${planSql}`, [members[0], user, m.workspace])).rows.map((r) => r['QUERY PLAN']),
        );
        const times: number[] = [];
        let correct = 0;
        for (let i = 0; i < members.length; i += 1) {
          const s = performance.now();
          const got = await run(members[i] as string);
          times.push(performance.now() - s);
          if (got !== undefined && got === truth[i]) correct += 1;
        }
        results.push({ arm, table: 'memories', workspace: m.workspace, fraction: m.fraction, scopeRows, metric: 'correct nearest', quality: correct / members.length, p50Ms: percentile(times, 0.5), p95Ms: percentile(times, 0.95), plan: planNode(plan, / on (memories m|scoped s)\b/) });
      };
      const nnViaSql = (sql: string, settings: Settings) => (id: string) =>
        inTx(pool, settings, async (c) => (await c.query<{ id: string }>(sql, [id, user, m.workspace])).rows[0]?.id);
      await nnArm('current (PgNearestNeighborProvider.nearest)', async (id) => (await nearest.nearest(id, { kind: 'user', userId: user }, m.workspace))?.id, nnSql, { 'hnsw.iterative_scan': 'strict_order' });
      await nnArm('nearest, plain HNSW (lookup before the fix)', nnViaSql(nnSql, {}), nnSql, {});
      await nnArm('nearest + strict_order, ef_search 100', nnViaSql(nnSql, { 'hnsw.iterative_scan': 'strict_order', 'hnsw.ef_search': '100' }), nnSql, { 'hnsw.iterative_scan': 'strict_order', 'hnsw.ef_search': '100' });
      await nnArm('nearest scope first, exact', nnViaSql(exactNnSql, {}), exactNnSql, {});
    }

    // recall cache: hits are a query a hair away from a cached row of the scope; misses are fresh
    // queries, which almost never clear the 0.8 similarity threshold against this mixture.
    {
      const scopeKey = `ws:${m.workspace}|user:user-${m.workspace}-0`;
      const scope = { kind: 'user' as const, userId: `user-${m.workspace}-0` };
      if (deriveScopeKey(scope, m.workspace) !== scopeKey) throw new Error('scope key derivation drifted from the bench');
      const { rows: cached } = await pool.query<{ v: string }>(
        `SELECT query_embedding::text AS v FROM recall_cache WHERE scope_key = $1 ORDER BY id LIMIT $2`,
        [scopeKey, QUERIES],
      );
      const { rows: cnt } = await pool.query<{ n: string }>(`SELECT count(*)::text AS n FROM recall_cache WHERE scope_key = $1`, [scopeKey]);
      const hits = cached.map((row) => Array.from(normalize(Float64Array.from(JSON.parse(row.v) as number[], (x) => x + gaussian() * 0.01))));
      const misses = cached.map(() => Array.from(sampleVector()));
      const globalSql = `SELECT (1 - (query_embedding <=> $2::vector)) AS similarity FROM recall_cache
         WHERE scope_key = $1 AND (1 - (query_embedding <=> $2::vector)) >= $3 AND (expires_at IS NULL OR expires_at > NOW())
         ORDER BY query_embedding <=> $2::vector ASC LIMIT 1`;
      const scopedSql = `WITH scoped AS MATERIALIZED (
           SELECT query_embedding FROM recall_cache WHERE scope_key = $1 AND (expires_at IS NULL OR expires_at > NOW())
         )
         SELECT (1 - (query_embedding <=> $2::vector)) AS similarity FROM scoped
          WHERE (1 - (query_embedding <=> $2::vector)) >= $3
          ORDER BY query_embedding <=> $2::vector ASC LIMIT 1`;
      const truth: (number | undefined)[] = [];
      for (const q of [...hits, ...misses]) {
        truth.push(await inTx(pool, { enable_indexscan: 'off', enable_bitmapscan: 'off' }, async (c) =>
          (await c.query<{ similarity: number }>(globalSql, [scopeKey, literal(q), 0.8])).rows[0]?.similarity,
        ));
      }
      const expectedHits = truth.slice(0, hits.length).filter((t) => t !== undefined).length;
      const cacheArm = async (arm: string, run: (q: number[]) => Promise<number | undefined>, planSql: string, settings: Settings): Promise<void> => {
        const plan = await inTx(pool, settings, async (c) =>
          (await c.query<{ 'QUERY PLAN': string }>(`EXPLAIN ${planSql}`, [scopeKey, literal(hits[0] as number[]), 0.8])).rows.map((r) => r['QUERY PLAN']),
        );
        await run(hits[0] as number[]);
        const hitTimes: number[] = [];
        const missTimes: number[] = [];
        let correct = 0;
        for (let i = 0; i < hits.length + misses.length; i += 1) {
          const q = (i < hits.length ? hits[i] : misses[i - hits.length]) as number[];
          const s = performance.now();
          const got = await run(q);
          (i < hits.length ? hitTimes : missTimes).push(performance.now() - s);
          const t = truth[i];
          if (i < hits.length && t !== undefined && got !== undefined && Math.abs(got - t) < 1e-6) correct += 1;
          if (i >= hits.length && t === undefined && got !== undefined) throw new Error(`${arm}: hit where the exact search has none`);
        }
        results.push({
          arm, table: 'recall_cache', workspace: `${m.workspace} scope 0`, fraction: Number(cnt[0]?.n) / ROWS, scopeRows: Number(cnt[0]?.n),
          metric: 'correct hit', quality: expectedHits === 0 ? 1 : correct / expectedHits,
          p50Ms: percentile(hitTimes, 0.5), p95Ms: percentile(hitTimes, 0.95), missP95Ms: percentile(missTimes, 0.95), plan: planNode(plan),
        });
      };
      await cacheArm('current (PgvectorRecallCacheStore.get)', async (q) => (await cache.get(q, scope, m.workspace))?.similarity, scopedSql, {});
      const viaSql = (sql: string, settings: Settings) => (q: number[]) =>
        inTx(pool, settings, async (c) => (await c.query<{ similarity: number }>(sql, [scopeKey, literal(q), 0.8])).rows[0]?.similarity);
      await cacheArm('cache + strict_order', viaSql(globalSql, { 'hnsw.iterative_scan': 'strict_order' }), globalSql, { 'hnsw.iterative_scan': 'strict_order' });
      await cacheArm('cache, plain HNSW (lookup before the fix)', viaSql(globalSql, {}), globalSql, {});
    }
    console.error(`measured ${m.workspace}`);
  }

  await pool.end();

  const header = '| arm | table | share | scope rows | metric | value | p50 ms | p95 ms | miss p95 ms | plan |\n|---|---|---|---|---|---|---|---|---|---|';
  const lines = results.map(
    (r) => `| ${r.arm} | ${r.table} | ${(r.fraction * 100).toFixed(2)}% | ${String(r.scopeRows)} | ${r.metric} | ${r.quality.toFixed(3)} | ${r.p50Ms.toFixed(2)} | ${r.p95Ms.toFixed(2)} | ${r.missP95Ms === undefined ? '' : r.missP95Ms.toFixed(2)} | ${r.plan} |`,
  );
  console.log([header, ...lines].join('\n'));
  if (OUT !== undefined) {
    writeFileSync(OUT, `${JSON.stringify({ postgres: ver[0]?.v, pgvector: ext[0]?.extversion, rows: ROWS, dim: DIM, queries: QUERIES, seed: SEED, partitions: PARTITIONS, results }, null, 2)}\n`);
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
