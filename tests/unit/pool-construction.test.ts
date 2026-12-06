/**
 * Every Postgres pool of the shipped packages is built by `createPgPool`.
 *
 * A pool built with `new Pool(...)` has no `'error'` listener, so a Postgres restart ends
 * the process with an uncaught exception, and its bounds are whatever node-postgres ships.
 * Both defects came from pools constructed ad hoc in each package; this check keeps a new
 * one from coming back. The eval harness is not shipped and is not scanned.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '../../..');
const SHIPPED_SOURCES = ['core', 'api', 'cli', 'mcp', 'agent-core'].map((p) =>
  join(REPO_ROOT, 'packages', p, 'src'),
);
const FACTORY = join(REPO_ROOT, 'packages/core/src/infrastructure/db/pg-pool.ts');
const DIRECT_CONSTRUCTION = /new\s+(?:pg\.)?Pool\s*\(/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === '__tests__' || entry.name === 'fixtures' ? [] : sourceFiles(path);
    }
    const isSource = entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts');
    const isTest = /\.test(-d)?\.ts$/.test(entry.name);
    return isSource && !isTest ? [path] : [];
  });
}

describe('Postgres pool construction', () => {
  it('goes through createPgPool in every shipped package', () => {
    const offenders = SHIPPED_SOURCES.flatMap(sourceFiles)
      .filter((file) => file !== FACTORY)
      .flatMap((file) =>
        readFileSync(file, 'utf-8')
          .split('\n')
          .map((line, index) => ({ line, index }))
          .filter(({ line }) => DIRECT_CONSTRUCTION.test(line) && !line.trim().startsWith('*'))
          .map(({ index }) => `${relative(REPO_ROOT, file)}:${String(index + 1)}`),
      );
    expect(offenders).toEqual([]);
  });
});
