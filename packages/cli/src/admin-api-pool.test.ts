/**
 * Which connection the admin key API runs on, decided without a database.
 *
 * The posture is measured against real roles in
 * tests/integration/auth/admin-keys-platform.test.ts; here the rule is what is under test.
 */
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openAdminApiPool, type AdminPoolPosture } from './admin-api-pool.js';
import { resolveAdminPgUri } from './resolve-admin-pg-uri.js';

const ADMIN_URI = 'postgres://loopmem_admin:secret@db/loopmem';

function fakePool(): Pool & { end: ReturnType<typeof vi.fn> } {
  return { end: vi.fn(() => Promise.resolve()) } as unknown as Pool & { end: ReturnType<typeof vi.fn> };
}

function posture(over: Partial<AdminPoolPosture> = {}): AdminPoolPosture {
  return { role: 'loopmem_admin', superuser: false, bypassRls: false, ...over };
}

describe('openAdminApiPool', () => {
  it('runs the admin API on the request pool when LOOPMEM_ADMIN_PG_URI is unset', async () => {
    const requestPool = fakePool();
    const createPool = vi.fn();

    const opened = await openAdminApiPool({ adminUri: undefined, requestPool, createPool, measure: vi.fn() });

    expect(opened).toEqual({ pool: requestPool, role: undefined });
    expect(createPool).not.toHaveBeenCalled();
  });

  it('opens a separate pool on the admin URI and reports its role', async () => {
    const adminPool = fakePool();
    const createPool = vi.fn(() => adminPool);

    const opened = await openAdminApiPool({
      adminUri: ADMIN_URI,
      requestPool: fakePool(),
      createPool,
      measure: () => Promise.resolve(posture()),
    });

    expect(createPool).toHaveBeenCalledWith(ADMIN_URI);
    expect(opened).toEqual({ pool: adminPool, role: 'loopmem_admin' });
  });

  it.each([
    ['a superuser', posture({ role: 'loopmem', superuser: true }), /SUPERUSER/],
    ['a BYPASSRLS role', posture({ role: 'ops', bypassRls: true }), /BYPASSRLS/],
  ])('refuses %s and closes the pool it opened', async (_label, measured, reason) => {
    const adminPool = fakePool();

    const opening = openAdminApiPool({
      adminUri: ADMIN_URI,
      requestPool: fakePool(),
      createPool: () => adminPool,
      measure: () => Promise.resolve(measured),
    });

    await expect(opening).rejects.toThrow(reason);
    await expect(opening).rejects.toThrow(/LOOPMEM_ADMIN_PG_URI/);
    expect(adminPool.end).toHaveBeenCalledTimes(1);
  });
});

describe('resolveAdminPgUri', () => {
  const dir = (): string => mkdtempSync(join(tmpdir(), 'admin-pg-uri-'));

  it('reads LOOPMEM_ADMIN_PG_URI from the environment', () => {
    expect(resolveAdminPgUri({ cwd: dir(), home: dir(), env: { LOOPMEM_ADMIN_PG_URI: ADMIN_URI } })).toBe(ADMIN_URI);
  });

  it('treats an unset or empty value as absent', () => {
    expect(resolveAdminPgUri({ cwd: dir(), home: dir(), env: {} })).toBeUndefined();
    expect(resolveAdminPgUri({ cwd: dir(), home: dir(), env: { LOOPMEM_ADMIN_PG_URI: '' } })).toBeUndefined();
  });
});
