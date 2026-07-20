/**
 * Build/version metadata endpoint: `GET /v1/version` (auth-exempt).
 *
 * Surfaces the package identity plus the build-time provenance injected via
 * env (`LOOPMEM_VERSION` / `LOOPMEM_GIT_SHA` / `LOOPMEM_BUILD_TIME`) so a
 * deployed image can report exactly which commit + build it is running. All
 * three fall back to honest sentinels (`dev` / `unknown`) when not wired, and
 * `node` reflects the live runtime. Env is read via bracket notation per the
 * repo's `noUncheckedIndexedAccess` strictness.
 *
 * @see Plan claude-code-memory-integration-plan § M6 T1.1
 */
import type { Context } from 'hono';

export function versionHandler(c: Context): Response {
  return c.json(
    {
      name: 'loopmem',
      version: process.env['LOOPMEM_VERSION'] ?? 'dev',
      git_sha: process.env['LOOPMEM_GIT_SHA'] ?? 'unknown',
      built_at: process.env['LOOPMEM_BUILD_TIME'] ?? 'unknown',
      node: process.version,
    },
    200,
  );
}
