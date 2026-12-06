/**
 * @internal Operator settings for the Postgres pools of `loopmem server`, `loopmem worker`,
 * `loopmem mcp` and the CLI verbs. NOT part of a public API surface.
 *
 * - `LOOPMEM_PG_POOL_MAX`: connections per request pool. Default 10.
 * - `LOOPMEM_PG_IDLE_TIMEOUT_MS`: close a connection idle for this long. Default 30 000.
 * - `LOOPMEM_PG_STATEMENT_TIMEOUT_MS`: server-side `statement_timeout`. Default unset (no
 *   limit). It travels as a startup parameter, which PgBouncer 1.26 refuses by default, so
 *   it is opt-in; behind PgBouncer set it on the database role instead.
 *
 * Migration pools never take the statement timeout: an index build on a large table is
 * expected to run for minutes.
 *
 * A set but invalid value fails the boot. Falling back to the default would hide the typo
 * the operator just made.
 */
import { createPgPool, runMigrations } from 'loopmem';
import type { Pool } from 'pg';

/** Pool settings resolved from the environment. `statementTimeoutMs` is absent when unset. */
export interface PgPoolEnvSettings {
  readonly max: number;
  readonly idleTimeoutMillis: number;
  readonly statementTimeoutMs?: number;
}

export const DEFAULT_PG_POOL_MAX = 10;
export const DEFAULT_PG_IDLE_TIMEOUT_MS = 30_000;

function readInteger(name: string, minimum: number): number | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < minimum) {
    throw new RangeError(
      `${name} must be an integer of at least ${String(minimum)}; got ${JSON.stringify(raw)}`,
    );
  }
  return value;
}

/**
 * Reads the pool settings from `process.env`.
 *
 * @throws {RangeError} when a variable is set to something other than an integer in range.
 */
export function resolvePgPoolEnv(): PgPoolEnvSettings {
  const max = readInteger('LOOPMEM_PG_POOL_MAX', 1) ?? DEFAULT_PG_POOL_MAX;
  const idleTimeoutMillis = readInteger('LOOPMEM_PG_IDLE_TIMEOUT_MS', 0) ?? DEFAULT_PG_IDLE_TIMEOUT_MS;
  const statementTimeoutMs = readInteger('LOOPMEM_PG_STATEMENT_TIMEOUT_MS', 0);
  return {
    max,
    idleTimeoutMillis,
    ...(statementTimeoutMs !== undefined && statementTimeoutMs > 0 ? { statementTimeoutMs } : {}),
  };
}

/**
 * Runs the migrations for a process that serves from `pool` and migrates over the same
 * connection string. With a statement timeout configured the migrations go through a
 * one-connection pool without it, closed afterwards; otherwise they reuse `pool`.
 */
export async function runMigrationsOutsideStatementTimeout(
  pool: Pool,
  opts: {
    readonly connectionString: string;
    readonly label: string;
    readonly embeddingDim: number;
    readonly poolEnv: PgPoolEnvSettings;
  },
): Promise<void> {
  if (opts.poolEnv.statementTimeoutMs === undefined) {
    await runMigrations(pool, { embeddingDim: opts.embeddingDim });
    return;
  }
  const migratePool = createPgPool({ connectionString: opts.connectionString, label: opts.label, max: 1 });
  try {
    await runMigrations(migratePool, { embeddingDim: opts.embeddingDim });
  } finally {
    await migratePool.end();
  }
}
