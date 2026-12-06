/**
 * Every package the published `loopmem` code imports is declared by `packages/core/package.json`.
 *
 * Inside the monorepo an undeclared import still resolves through the root `node_modules`, so
 * the suite passes while the packed tarball fails on its first `import` (getloopscale/loop-mem#350:
 * `croner` was declared only at the root). This reads the imports of `packages/core/src` and
 * checks each external package against the core manifest.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

const CORE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'packages', 'core');

interface Manifest {
  readonly name: string;
  readonly dependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(path);
    // The *-conformance.ts files are vitest suites for adapter authors to run. No entry of the
    // package's exports map reaches them, so an import of loopmem never loads vitest.
    return /\.ts$/.test(entry.name) && !/(\.(test|spec|test-d)|-conformance)\.ts$/.test(entry.name) ? [path] : [];
  });
}

/** The package a bare specifier names: `@scope/name` or `name`, without a subpath. */
function packageOf(specifier: string): string {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
}

function importedPackages(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const specifiers = [
    ...text.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]/gm),
    ...text.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm),
    ...text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g),
  ].map((m) => m[1]!);
  return specifiers
    .filter((s) => !s.startsWith('.') && !s.startsWith('node:') && !builtinModules.includes(s))
    .map(packageOf);
}

describe('packages/core declares what it imports', () => {
  const manifest = JSON.parse(readFileSync(join(CORE, 'package.json'), 'utf8')) as Manifest;
  const declared = new Set([
    manifest.name,
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {}),
  ]);

  test('every external package imported by packages/core/src is a dependency of packages/core', () => {
    const missing = new Map<string, string[]>();
    for (const file of sourceFiles(join(CORE, 'src'))) {
      for (const pkg of importedPackages(file)) {
        if (declared.has(pkg)) continue;
        missing.set(pkg, [...(missing.get(pkg) ?? []), file.slice(CORE.length + 1)]);
      }
    }
    expect(Object.fromEntries(missing)).toEqual({});
  });
});
