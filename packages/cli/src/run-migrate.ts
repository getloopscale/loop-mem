/**
 * `loopmem migrate` composition root — applies pending Drizzle migrations
 * against `LOOPMEM_PG_URI`. Thin wrapper around `runMigrations(pool)` for
 * operator ergonomics; the underlying drizzle journal already provides:
 *  - **EC-35**: each migration runs inside its own SQL transaction (Drizzle
 *    default); a partially-applied migration is rolled back atomically.
 *  - **EC-36**: idempotent on re-run. Subsequent invocations against an
 *    already-migrated DB are SQL-level no-ops (Drizzle journal-lock skips
 *    entries whose hash is already recorded in `__drizzle_migrations`).
 *
 * EC-7 reuse: identical `LOOPMEM_PG_URI` hard-fail discipline as runMcpServer
 * and runServer — exit 2 + stderr example URI when env var missing.
 *
 * DIP discipline: src/agent-tools/run-migrate.ts IS the composition root for
 * this subcommand (architecture.md § 3) — it directly imports `pg` + the
 * src/local/ migration runner.
 *
 * @see Plan loopmem-standalone-p0 § T2.4 + EC-35 + EC-36
 */
import { createPgPool, runMigrations } from 'loopmem';
import { embeddingDimForKind, resolveEmbedderKind } from 'loopmem-agent-core';


export async function runMigrate(): Promise<void> {
  const pgUri = process.env['LOOPMEM_PG_URI'];
  if (pgUri === undefined || pgUri.length === 0) {
    process.stderr.write(
      'Error: LOOPMEM_PG_URI required. Set it to a postgres connection string (e.g., postgres://user:pass@host:5432/dbname).\n',
    );
    process.exit(2);
    return;
  }

  // No statement timeout here: an index build on a large table may take minutes.
  const pool = createPgPool({ connectionString: pgUri, label: 'migrate', max: 2 });
  try {
    // Embedder-aware (F-wire-1): the migration embedding dimension MUST match the
    // selected embedder (LOOPMEM_EMBEDDER: local 384 / openai 1536 / compatible configurable), so a
    // standalone `loopmem migrate` provisions the same schema the server/mcp boot
    // would. Without this, `loopmem migrate` left the schema at the shipped
    // vector(1536) default and a subsequent local-embedder (384) consumer failed
    // every insert on a dimension mismatch.
    await runMigrations(pool, { embeddingDim: embeddingDimForKind(resolveEmbedderKind()) });
    process.stdout.write('loopmem migrate: migrations applied successfully.\n');
  } catch (err) {
    process.stderr.write(
      `loopmem migrate: migrations failed (${err instanceof Error ? err.message : String(err)})\n`,
    );
    await pool.end().catch(() => undefined);
    process.exit(1);
    return;
  }
  await pool.end();
}
