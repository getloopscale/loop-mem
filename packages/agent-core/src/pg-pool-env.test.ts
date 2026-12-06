import { afterEach, describe, expect, it, vi } from 'vitest';

import { resolvePgPoolEnv } from './pg-pool-env.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('resolvePgPoolEnv', () => {
  it('uses the declared defaults and no statement timeout when nothing is set', () => {
    vi.stubEnv('LOOPMEM_PG_POOL_MAX', '');
    vi.stubEnv('LOOPMEM_PG_IDLE_TIMEOUT_MS', '');
    vi.stubEnv('LOOPMEM_PG_STATEMENT_TIMEOUT_MS', '');
    expect(resolvePgPoolEnv()).toEqual({ max: 10, idleTimeoutMillis: 30_000 });
  });

  it('reads the three variables', () => {
    vi.stubEnv('LOOPMEM_PG_POOL_MAX', '25');
    vi.stubEnv('LOOPMEM_PG_IDLE_TIMEOUT_MS', '5000');
    vi.stubEnv('LOOPMEM_PG_STATEMENT_TIMEOUT_MS', '30000');
    expect(resolvePgPoolEnv()).toEqual({ max: 25, idleTimeoutMillis: 5_000, statementTimeoutMs: 30_000 });
  });

  it('treats a statement timeout of 0 as no limit', () => {
    vi.stubEnv('LOOPMEM_PG_STATEMENT_TIMEOUT_MS', '0');
    expect(resolvePgPoolEnv()).not.toHaveProperty('statementTimeoutMs');
  });

  it.each([
    ['LOOPMEM_PG_POOL_MAX', '0'],
    ['LOOPMEM_PG_POOL_MAX', 'ten'],
    ['LOOPMEM_PG_IDLE_TIMEOUT_MS', '-1'],
    ['LOOPMEM_PG_STATEMENT_TIMEOUT_MS', '1.5'],
  ])('refuses %s=%s instead of falling back to the default', (name, value) => {
    vi.stubEnv(name, value);
    expect(() => resolvePgPoolEnv()).toThrow(new RegExp(`${name} must be an integer`));
  });
});
