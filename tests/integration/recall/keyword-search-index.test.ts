/**
 * The BM25 leg of recall reads a stored tsvector through a GIN index instead of
 * tokenizing every row of the scope on each call.
 *
 * Two properties, measured on a scope of a few thousand rows:
 *
 * - The plan of the exact statement `keywordSearch` sends never evaluates
 *   `to_tsvector(... memories.text)` and reaches the candidate rows through the GIN index.
 * - The ranks are unchanged: they equal Okapi BM25 computed from `to_tsvector(text)` at
 *   query time over the whole scope, which is what the search returned before the index.
 */
import { PgvectorStore } from 'loopmem';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createIsolatedDb } from '../_helpers/isolated-db.js';

const PG_URI = process.env['LOOPMEM_PG_URI'];
const USER = 'bm25-index-user';
const ROWS = 3_000;

/** BM25 straight from the text, over the whole scope: the definition the ranks must keep. */
const REFERENCE_BM25 = `
  WITH q AS (SELECT array_agg(DISTINCT lexeme) AS lexemes FROM unnest(to_tsvector('english', $1))),
  docs AS (
    SELECT id, to_tsvector('english', text) AS tsv FROM memories
     WHERE t_invalid IS NULL AND (expires_at IS NULL OR expires_at > NOW()) AND workspace_id = 'default' AND user_id = $2
  ),
  doc_len AS (
    SELECT d.id, COALESCE(SUM(COALESCE(array_length(u.positions, 1), 1)), 0)::float8 AS dl
      FROM docs d LEFT JOIN LATERAL unnest(d.tsv) u ON true GROUP BY d.id
  ),
  stats AS (SELECT COUNT(*)::float8 AS n, COALESCE(AVG(dl), 0)::float8 AS avgdl FROM doc_len),
  terms AS (
    SELECT d.id, u.lexeme, COALESCE(array_length(u.positions, 1), 1)::float8 AS tf
      FROM docs d, q, unnest(d.tsv) u WHERE u.lexeme = ANY(q.lexemes)
  ),
  df AS (SELECT lexeme, COUNT(*)::float8 AS df FROM terms GROUP BY lexeme)
  SELECT t.id,
         SUM(ln(1 + (s.n - f.df + 0.5) / (f.df + 0.5)) * t.tf * (1.2 + 1)
             / (t.tf + 1.2 * (1 - 0.75 + 0.75 * l.dl / NULLIF(s.avgdl, 0)))) AS rank
    FROM terms t JOIN df f USING (lexeme) JOIN doc_len l ON l.id = t.id CROSS JOIN stats s
   GROUP BY t.id
   ORDER BY rank DESC, t.id`;

interface CapturedQuery {
  readonly sql: string;
  readonly params: readonly unknown[];
}

describe.skipIf(PG_URI === undefined || PG_URI === '')('keywordSearch uses the full-text index', () => {
  let setupPool: pg.Pool;
  let dropDb: (() => Promise<void>) | undefined;
  const captured: CapturedQuery[] = [];
  let store: PgvectorStore;

  beforeAll(async () => {
    const iso = await createIsolatedDb({ embeddingDim: 1536 });
    setupPool = iso.setupPool;
    dropDb = iso.dropDb;

    // A few rows that match the query terms, several thousand that do not.
    await setupPool.query(
      `INSERT INTO memories (text, hash, embedding, payload, user_id)
       SELECT CASE
                WHEN g % 600 = 0 THEN 'Painted the garden fence green, then painted the shed ' || g
                WHEN g % 750 = 1 THEN 'Gardening on Sunday with the neighbours ' || g
                WHEN g % 997 = 2 THEN 'and the of'
                ELSE 'Weekly status note number ' || g || ' about the build pipeline and the release train'
              END,
              'hash-' || g,
              array_fill(0.01::real, ARRAY[1536])::vector,
              '{}'::jsonb,
              $1
         FROM generate_series(1, $2) AS g`,
      [USER, ROWS],
    );
    await setupPool.query('ANALYZE memories');

    // Records the statement keywordSearch sends, then runs it.
    const recordingPool = {
      query: (sql: string, params: unknown[]) => {
        captured.push({ sql, params });
        return setupPool.query(sql, params);
      },
    } as unknown as pg.Pool;
    store = new PgvectorStore(recordingPool, { embeddingDim: 1536 });
  }, 60_000);

  afterAll(async () => {
    if (dropDb !== undefined) await dropDb();
  });

  it('returns the BM25 ranks computed from the text over the whole scope', async () => {
    const query = 'painting the garden';
    const results = await store.keywordSearch(query, 50, { workspace_id: 'default', user_id: USER });
    const reference = await setupPool.query<{ id: string; rank: number }>(REFERENCE_BM25, [query, USER]);

    expect(reference.rows.length).toBeGreaterThan(0);
    expect(results?.map((r) => r.id)).toEqual(reference.rows.map((r) => r.id));
    reference.rows.forEach((row, i) => {
      expect(Number(results?.[i]?.score)).toBeCloseTo(Number(row.rank), 9);
    });
  });

  it('returns nothing for a query made only of stop words', async () => {
    const results = await store.keywordSearch('the and of', 10, { workspace_id: 'default', user_id: USER });
    expect(results).toEqual([]);
  });

  it('plans the search without tokenizing memories.text', async () => {
    captured.length = 0;
    await store.keywordSearch('painting the garden', 10, { workspace_id: 'default', user_id: USER });
    const statement = captured.at(-1);
    if (statement === undefined) throw new Error('keywordSearch sent no statement');

    const explained = await setupPool.query<{ 'QUERY PLAN': unknown }>(
      `EXPLAIN (VERBOSE, FORMAT JSON) ${statement.sql}`,
      [...statement.params],
    );
    const plan = JSON.stringify(explained.rows[0]?.['QUERY PLAN']);

    expect(plan).toContain('search_tsv @@');
    expect(plan).not.toMatch(/to_tsvector\('english'::regconfig, \w+\.text\)/);
  });

  it('matches query terms with a predicate the GIN index can serve', async () => {
    // Which access path wins depends on the scope size and the statistics; what must hold is
    // that the index is usable for the predicate keywordSearch writes.
    const client = await setupPool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL enable_seqscan = off');
      await client.query('SET LOCAL enable_indexscan = off');
      const explained = await client.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN SELECT id FROM memories WHERE search_tsv @@ loopmem_any_lexeme_tsquery($1)`,
        ['painting the garden'],
      );
      const plan = explained.rows.map((r) => r['QUERY PLAN']).join('\n');
      expect(plan).toContain('Bitmap Index Scan on memories_search_tsv_gin_idx');
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});
