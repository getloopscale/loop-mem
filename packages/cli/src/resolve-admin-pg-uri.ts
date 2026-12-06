/**
 * Resolves the connection of the admin key API (`LOOPMEM_ADMIN_PG_URI`).
 *
 * It points at `loopmem_admin`, the role migration 0042 grants the key table and
 * workspace creation to, with no privilege on memory data. Optional: unset, the
 * admin API keeps running on `LOOPMEM_PG_URI`.
 *
 * Resolved through the same layered config as the main URI, like
 * `LOOPMEM_WORKER_PG_URI`.
 *
 * @see ./admin-api-pool.ts
 */
import { loadConfig, type LoadConfigOptions } from 'loopmem/config';

/** Resolve the admin API DB URI via the layered resolver, or undefined when unset. */
export function resolveAdminPgUri(opts?: LoadConfigOptions): string | undefined {
  const value = loadConfig(opts ?? {}).value['LOOPMEM_ADMIN_PG_URI'];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
