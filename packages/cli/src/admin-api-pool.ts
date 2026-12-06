/**
 * The connection the admin key API (`/v1/admin/keys/*`) runs on.
 *
 * The admin API mints credentials and, for a platform key, creates the workspace
 * the new key targets. With `LOOPMEM_ADMIN_PG_URI` set it runs on its own pool,
 * authenticated as `loopmem_admin`: migration 0042 grants that role the key table
 * and workspace creation, and no privilege on memory data. Unset, it stays on the
 * request connection, which is what every deployment did before the role existed.
 *
 * The role must still be contained by the row level security policies. A
 * superuser or a BYPASSRLS role would create any workspace row with no context
 * at all, so the boot refuses it, the same way the request pool guard does.
 *
 * @see docs/security/database-roles.md
 * @see packages/core/src/infrastructure/db/migrations/0042_admin_role_grants.sql
 */
import type { measureRequestPosture } from 'loopmem';
import type { Pool } from 'pg';

/** What the catalog says about the role of a connection. */
export type AdminPoolPosture = Awaited<ReturnType<typeof measureRequestPosture>>;

export interface OpenAdminApiPoolOptions {
  /** `LOOPMEM_ADMIN_PG_URI`, or undefined when the deployment did not set it. */
  readonly adminUri: string | undefined;
  /** The raw request pool, used when no admin URI is configured. */
  readonly requestPool: Pool;
  readonly createPool: (connectionString: string) => Pool;
  readonly measure: (pool: Pool) => Promise<AdminPoolPosture>;
}

export interface AdminApiPool {
  readonly pool: Pool;
  /** The role of the dedicated admin pool; undefined when the request pool is reused. */
  readonly role: string | undefined;
}

/**
 * Opens the admin API pool, or returns the request pool when no admin URI is set.
 *
 * @throws {Error} when the admin URI authenticates as a superuser or a BYPASSRLS role.
 *   The pool it opened is closed before the error is thrown.
 */
export async function openAdminApiPool(options: OpenAdminApiPoolOptions): Promise<AdminApiPool> {
  if (options.adminUri === undefined) {
    return { pool: options.requestPool, role: undefined };
  }
  const pool = options.createPool(options.adminUri);
  try {
    const posture = await options.measure(pool);
    const reason = posture.superuser ? 'is a SUPERUSER' : posture.bypassRls ? 'has BYPASSRLS' : undefined;
    if (reason !== undefined) {
      throw new Error(
        `LOOPMEM_ADMIN_PG_URI authenticates as "${posture.role}", which ${reason}. Such a role ignores ` +
          'row level security, so the admin key API could create any workspace row and read any ' +
          'tenant data. Point LOOPMEM_ADMIN_PG_URI at loopmem_admin (NOSUPERUSER NOBYPASSRLS, ' +
          'granted by migration 0042), or unset it to keep the admin API on the request connection.',
      );
    }
    return { pool, role: posture.role };
  } catch (err) {
    await pool.end().catch(() => undefined);
    throw err;
  }
}
