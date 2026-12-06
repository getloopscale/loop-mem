import type { Pool, PoolClient } from 'pg';

import { runInTx } from './pg-tx.js';
import { transactionClient } from './transaction-pool.js';

/**
 * pgvector (>= 0.8) settings for a scope-filtered `ORDER BY distance LIMIT n` that the planner may
 * serve from a table-wide HNSW index.
 *
 * A plain HNSW scan returns the `hnsw.ef_search` nearest rows of the whole index and applies the
 * WHERE clause afterwards. A scope whose rows sit behind nearer rows of other scopes then gets
 * fewer than `n` rows back, often none (#192). With `hnsw.iterative_scan = strict_order` the index
 * keeps walking, in exact distance order, until `n` rows pass the filter or
 * `hnsw.max_scan_tuples` is reached. `hnsw.ef_search = 100` widens each step: on
 * docs/benchmarks/tenant-skew-ann.md it took the nearest-neighbour lookup from 92% to 100% of
 * anchors answered exactly for a scope holding 5% of the table, and the planner, which prices the
 * wider search, moved that scope to the exact btree path. The planner still picks the btree for a
 * small scope either way.
 */
export const FILTERED_HNSW_SCAN_SETTINGS: Readonly<Record<string, string>> = {
  'hnsw.iterative_scan': 'strict_order',
  'hnsw.ef_search': '100',
};

/**
 * Runs the read-only `work` with `settings` applied to its statements only.
 *
 * Alone, it opens a transaction and sets the values with `set_config(..., true)`, which the
 * transaction's end discards. Inside a caller's transaction it works under a savepoint and rolls
 * back to it afterwards: that discards the settings, and `work` reads, so nothing else is lost.
 */
export async function withLocalSettingsForRead<T>(
  pool: Pool,
  settings: Readonly<Record<string, string>>,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const names = Object.keys(settings);
  const values = names.map((name) => settings[name] as string);
  const apply = (client: PoolClient) =>
    client.query(`SELECT set_config(name, value, true) FROM unnest($1::text[], $2::text[]) AS s(name, value)`, [names, values]);
  if (transactionClient(pool) === undefined) {
    return runInTx(pool, async (client) => {
      await apply(client);
      return work(client);
    });
  }
  return runInTx(pool, async (client) => {
    await client.query('SAVEPOINT loopmem_local_settings');
    try {
      await apply(client);
      return await work(client);
    } finally {
      await client.query('ROLLBACK TO SAVEPOINT loopmem_local_settings');
      await client.query('RELEASE SAVEPOINT loopmem_local_settings');
    }
  });
}
