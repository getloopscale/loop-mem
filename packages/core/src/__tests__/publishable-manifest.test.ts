// The npm package `loopmem` is a library that customers run on their own Postgres,
// so it ships under MIT, and npm renders its README from this package directory.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const PKG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function manifest(): { license?: string } {
  return JSON.parse(readFileSync(resolve(PKG_DIR, 'package.json'), 'utf8')) as { license?: string };
}

describe('loopmem package manifest', () => {
  it('is licensed MIT', () => {
    expect(manifest().license).toBe('MIT');
  });

  it('ships a LICENSE and a README from the package directory', () => {
    expect(existsSync(resolve(PKG_DIR, 'LICENSE'))).toBe(true);
    expect(existsSync(resolve(PKG_DIR, 'README.md'))).toBe(true);
  });
});
