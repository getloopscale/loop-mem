/**
 * T4.1 — THE GOAL TEST for p0-api-sdk-mcp-correctness-audit plan v1.1.
 *
 * Single test file aggregating ≥ 30 assertions across the 5 sub-goals
 * declared in the plan's `## Goal` SMART statement. Per EC-10 absorption,
 * assertions are organized in 6 nested `describe` blocks so failure
 * attribution surfaces the broken sub-goal in the first vitest output
 * line — no grep-the-stacktrace debug pass needed.
 *
 * The test delegates to the same shape gates as the per-task sentinels
 * (T0.1, T1.1, T1.3, T2.1, T2.2, T3.1) so a failure here ALWAYS surfaces
 * in the upstream sentinel too — but THE GOAL TEST is the single contract
 * the plan's verdict cites.
 *
 * @see .claude/knowledge-base/plans/p0-api-sdk-mcp-correctness-audit-plan.md § Goal + T4.1
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import { walkStaticImports, toRelativePaths } from './_helpers/static-walk.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..', '..');
// Publishable package = loopmem (packages/core), the only non-private workspace
// package. npm pack runs HERE (clean JSON; root would emit build stdout noise).
const PACKAGE_DIR = join(REPO_ROOT, 'packages', 'core');
const NPM_BIN_PATH = '<HOME>/.nvm/versions/node/v20.19.2/bin/npm';
const NPM = existsSync(NPM_BIN_PATH) ? NPM_BIN_PATH : 'npm';
const require_ = createRequire(import.meta.url);

function isInstalled(pkg: string): boolean {
  try {
    require_.resolve(pkg);
    return true;
  } catch {
    return false;
  }
}

/**
 * Map old src/-relative paths to their new packages/ locations.
 * The importFromSource helper resolves subpath entry points to the
 * correct package directory after the workspace restructure.
 */
const SOURCE_PATH_MAP: Record<string, string[]> = {
  'index.ts': ['packages', 'core', 'src', 'index.ts'],
  'core/index.ts': ['packages', 'core', 'src', 'domain', 'index.ts'],
  'agent-tools/index.ts': ['packages', 'cli', 'src', 'index.ts'],
  'local/recall-cache/index.ts': ['packages', 'core', 'src', 'infrastructure', 'db', 'recall-cache', 'index.ts'],
  'rerankers/index.ts': ['packages', 'core', 'src', 'infrastructure', 'rerankers', 'index.ts'],
  'adaptive/index.ts': ['packages', 'core', 'src', 'infrastructure', 'adaptive', 'index.ts'],
  'embedders/index.ts': ['packages', 'core', 'src', 'infrastructure', 'embedders', 'index.ts'],
  'embedders/local.ts': ['packages', 'core', 'src', 'infrastructure', 'embedders', 'local.ts'],
  'embedders/openai.ts': ['packages', 'core', 'src', 'infrastructure', 'embedders', 'openai.ts'],
  'embedders/stub.ts': ['packages', 'core', 'src', 'infrastructure', 'embedders', 'stub.ts'],
  'embedders/ollama.ts': ['packages', 'core', 'src', 'infrastructure', 'embedders', 'ollama.ts'],
  'embedders/voyage.ts': ['packages', 'core', 'src', 'infrastructure', 'embedders', 'voyage.ts'],
  'embedders/google.ts': ['packages', 'core', 'src', 'infrastructure', 'embedders', 'google.ts'],
  'embedders/registry.ts': ['packages', 'core', 'src', 'infrastructure', 'embedders', 'registry.ts'],
  'llms/index.ts': ['packages', 'core', 'src', 'infrastructure', 'llms', 'index.ts'],
  'llms/openai.ts': ['packages', 'core', 'src', 'infrastructure', 'llms', 'openai.ts'],
  'llms/stub.ts': ['packages', 'core', 'src', 'infrastructure', 'llms', 'stub.ts'],
  'server/index.ts': ['packages', 'api', 'src', 'server', 'index.ts'],
  'loopzero/index.ts': ['packages', 'core', 'src', 'infrastructure', 'loopzero', 'index.ts'],
};

async function importFromSource(relPath: string): Promise<Record<string, unknown>> {
  const mapped = SOURCE_PATH_MAP[relPath];
  const absPath = mapped
    ? join(REPO_ROOT, ...mapped)
    : join(REPO_ROOT, 'packages', 'core', 'src', ...relPath.split('/'));
  return (await import(absPath)) as Record<string, unknown>;
}

const XENOVA_OK = isInstalled('@xenova/transformers');
const OPENAI_OK = isInstalled('openai');

describe('THE GOAL TEST — p0-api-sdk-mcp-correctness-audit (≥ 30 assertions)', () => {
  // ────────────────────────────────────────────────────────────────────
  describe('Sub-goal 1: API correctness (public exports surface)', () => {
    const rootContent = readFileSync(join(REPO_ROOT, 'packages', 'core', 'src', 'index.ts'), 'utf8');
    const contractContent = readFileSync(join(REPO_ROOT, 'packages', 'core', 'src', 'domain', 'index.ts'), 'utf8');

    // Baseline refreshed 8 → 9 (2026-06-15). The barrel was regrouped from 8 to 9 export
    // STATEMENTS by the intentional `standardize-project-structure` reorg (commit ab62443,
    // T3.5: reorganize into domain/ + infrastructure/) — a shipped, intentional change, NOT
    // an accidental new export. Verified the 9 statements are all legitimate public API
    // (factory createMemory/createLocalMemory/runMigrations, config types, stores, schema,
    // stubs, + `export * from ./domain`). This is a brittle line-count proxy; the real
    // API-correctness checks (no `any`, paper-names, subpath smoke) live in the sibling tests.
    test('1. src/index.ts declares 17 export statements (+ preset overload)', () => {
      // 17 = 15 (prior baseline) + 1 pre-existing M1 graph edge-level export (commit
      // b0de550, not reconciled at the time) + 1 create-memory-preset export
      // (`CreateMemoryPresetConfig` type + `InvalidPresetConfig` value on one export
      // statement). All legitimate public API; brittle line-count proxy reconciled.
      const lines = rootContent.split('\n').filter((l) => l.startsWith('export '));
      expect(lines.length).toBe(17);
    });

    test('2. src/core/index.ts declares 58 export statements (+ auto-categorization taxonomy)', () => {
      // 58 = 56 (prior baseline) + 2 pre-existing auto-categorization exports
      // (DEFAULT_CATEGORY_TAXONOMY/classifyCategorySource value + AutoCategorizeConfig/
      // CategorySource type, v0.33 cycle, not reconciled at the time). All legitimate
      // public API; brittle line-count proxy reconciled opportunistically.
      const lines = contractContent.split('\n').filter((l) => l.startsWith('export '));
      expect(lines.length).toBe(58);
    });

    test('3. src/index.ts contains zero `any` occurrences (public-surface floor)', () => {
      const count = (rootContent.match(/\bany\b/g) ?? []).length;
      expect(count).toBe(0);
    });

    test('4. src/core/index.ts contains zero `any` occurrences (contract-surface floor)', () => {
      const count = (contractContent.match(/\bany\b/g) ?? []).length;
      expect(count).toBe(0);
    });

    test('5. src/index.ts has JSDoc + @see on every export statement (T1.1)', () => {
      // T1.1 sentinel already exercises this; here we just smoke-check
      // for the 8 @see references that should be present.
      const seeCount = (rootContent.match(/@see\s+\./g) ?? []).length;
      expect(seeCount).toBeGreaterThanOrEqual(8);
    });

    test('6. src/core/index.ts has JSDoc + @see on every export statement (T1.2)', () => {
      // T1.2 sentinel already exercises this; smoke-check 41 @see refs.
      const seeCount = (contractContent.match(/@see\s+\./g) ?? []).length;
      expect(seeCount).toBeGreaterThanOrEqual(41);
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe('Sub-goal 2: SDK functional / subpath smoke imports (13 subpaths)', () => {
    test('7. `.` (root) smoke-imports', async () => {
      const mod = await importFromSource('index.ts');
      expect(Object.keys(mod).length).toBeGreaterThan(0);
    });

    test('8. `./contract` smoke-imports', async () => {
      const mod = await importFromSource('core/index.ts');
      expect(Object.keys(mod).length).toBeGreaterThan(0);
    });

    test('9. `./agent-tools` smoke-imports', async () => {
      const mod = await importFromSource('agent-tools/index.ts');
      expect(Object.keys(mod).length).toBeGreaterThan(0);
    });

    test('10. `./cache-pg` smoke-imports', async () => {
      const mod = await importFromSource('local/recall-cache/index.ts');
      expect(Object.keys(mod).length).toBeGreaterThan(0);
    });

    test('11. `./embedders` smoke-imports', async () => {
      const mod = await importFromSource('embedders/index.ts');
      expect(Object.keys(mod).length).toBeGreaterThan(0);
    });

    test.skipIf(!XENOVA_OK)('12. `./embedders/local` smoke-imports (xenova installed)', async () => {
      const mod = await importFromSource('embedders/local.ts');
      expect(Object.keys(mod).length).toBeGreaterThan(0);
    });

    test.skipIf(!OPENAI_OK)('13. `./embedders/openai` smoke-imports (openai SDK installed)', async () => {
      const mod = await importFromSource('embedders/openai.ts');
      expect(Object.keys(mod).length).toBeGreaterThan(0);
    });

    test.skipIf(!XENOVA_OK)('17. `./reranker-local` smoke-imports (xenova installed)', async () => {
      const mod = await importFromSource('rerankers/index.ts');
      expect(typeof mod['CrossEncoderReranker']).toBe('function');
    });

    test('17e. `./adaptive-local` smoke-imports (key-free, no SDK)', async () => {
      const mod = await importFromSource('adaptive/index.ts');
      expect(typeof mod['HeuristicAdaptiveRetrievalPolicy']).toBe('function');
    });

    test('14. `./embedders/stub` smoke-imports', async () => {
      const mod = await importFromSource('embedders/stub.ts');
      expect(Object.keys(mod).length).toBeGreaterThan(0);
    });

    test('15. `./llms` smoke-imports', async () => {
      const mod = await importFromSource('llms/index.ts');
      expect(Object.keys(mod).length).toBeGreaterThan(0);
    });

    test.skipIf(!OPENAI_OK)('16. `./llms/openai` smoke-imports (openai SDK installed)', async () => {
      const mod = await importFromSource('llms/openai.ts');
      expect(Object.keys(mod).length).toBeGreaterThan(0);
    });

    test('17. `./llms/stub` smoke-imports', async () => {
      const mod = await importFromSource('llms/stub.ts');
      expect(Object.keys(mod).length).toBeGreaterThan(0);
    });

    // embedder-registry (Item 24) — 4 new subpaths. Fetch-based adapters + the
    // registry need NO SDK, so they smoke-import unconditionally.
    test('17a. `./embedders/ollama` smoke-imports', async () => {
      const mod = await importFromSource('embedders/ollama.ts');
      expect(typeof mod['OllamaEmbedder']).toBe('function');
    });

    test('17b. `./embedders/voyage` smoke-imports', async () => {
      const mod = await importFromSource('embedders/voyage.ts');
      expect(typeof mod['VoyageEmbedder']).toBe('function');
    });

    test('17c. `./embedders/google` smoke-imports', async () => {
      const mod = await importFromSource('embedders/google.ts');
      expect(typeof mod['GoogleEmbedder']).toBe('function');
    });

    test('17d. `./embedders/registry` smoke-imports', async () => {
      const mod = await importFromSource('embedders/registry.ts');
      expect(typeof mod['createEmbedder']).toBe('function');
    });

    test('18. `./server` smoke-imports', async () => {
      const mod = await importFromSource('server/index.ts');
      expect(Object.keys(mod).length).toBeGreaterThan(0);
    });

    test('19. `./loopzero` smoke-imports', async () => {
      const mod = await importFromSource('loopzero/index.ts');
      expect(Object.keys(mod).length).toBeGreaterThan(0);
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe('Sub-goal 3: Bundle isolation (9 subpath impl files)', () => {
    const visited = walkStaticImports(join(REPO_ROOT, 'packages', 'core', 'src', 'index.ts'), REPO_ROOT);
    const reachable = new Set(toRelativePaths(visited, REPO_ROOT));

    const NINE_IMPL_FILES = [
      'packages/core/src/infrastructure/db/recall-cache/pgvector-recall-cache-store.ts',
      'packages/api/src/server/index.ts',
      'packages/cli/src/index.ts',
      'packages/core/src/infrastructure/embedders/index.ts',
      'packages/core/src/infrastructure/embedders/local.ts',
      'packages/core/src/infrastructure/embedders/openai.ts',
      'packages/core/src/infrastructure/llms/index.ts',
      'packages/core/src/infrastructure/llms/openai.ts',
      'packages/core/src/infrastructure/loopzero/index.ts',
    ];

    for (let i = 0; i < NINE_IMPL_FILES.length; i++) {
      const impl = NINE_IMPL_FILES[i]!;
      test(`${String(20 + i)}. default barrel does NOT statically reach ${impl}`, () => {
        expect(reachable.has(impl)).toBe(false);
      });
    }
  });

  // ────────────────────────────────────────────────────────────────────
  describe('Sub-goal 4: Paper-name policy compliance (5 tokens × 0 hits in packages/**/src/**)', () => {
    // Counts paper/marketing-name hits in domain code. EXCLUDES `**/benchmarks/**`
    // per ADR-0017 (vendor benchmark adapters legitimately name the third-party product
    // they benchmark — e.g. REDACTEDBenchmarkAdapter — which is the adapter's subject, not
    // paper-name bias in domain code). The ban stays in force everywhere else in src/.
    function countToken(token: string): number {
      const result = spawnSync(
        'bash',
        ['-c', `grep -rE "\\b${token}\\b" packages/*/src/ --include="*.ts" 2>/dev/null | grep -v "knowledge-base" | grep -v "/benchmarks/" | wc -l`],
        { cwd: REPO_ROOT, encoding: 'utf8' },
      );
      return parseInt(result.stdout.trim(), 10);
    }

    test('29. `REDACTED` paper-name count in src/**/*.ts is 0', () => {
      expect(countToken('REDACTED')).toBe(0);
    });

    // Resolved 2026-06-15 (ADR-0017): `REDACTED` is 0 in DOMAIN code (benchmarks/ exempt — the
    // vendor adapters legitimately name the product they benchmark). The single domain-code
    // `vector-based hybrid` JSDoc ref (mcp/tools/remember-schema.ts) was cleaned to neutral wording.
    test('30. `REDACTED` paper-name count in src/ (excl. benchmarks/) is 0', () => {
      expect(countToken('REDACTED')).toBe(0);
    });

    test('31. `REDACTED` paper-name count in src/**/*.ts is 0', () => {
      expect(countToken('REDACTED')).toBe(0);
    });

    test('32. `REDACTED` paper-name count in src/**/*.ts is 0', () => {
      expect(countToken('REDACTED')).toBe(0);
    });

    test('33. `REDACTED` paper-name count in src/**/*.ts is 0', () => {
      expect(countToken('REDACTED')).toBe(0);
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe('Sub-goal 5: REST stub removal + MCP availability', () => {
    const runServerContent = readFileSync(
      join(REPO_ROOT, 'packages', 'cli', 'src', 'run-server.ts'),
      'utf8',
    );
    const runMcpContent = readFileSync(
      join(REPO_ROOT, 'packages', 'mcp', 'src', 'run-mcp-server.ts'),
      'utf8',
    );

    test('34. run-server.ts no longer imports StubLLM (T3.2)', () => {
      expect(runServerContent).not.toMatch(/import\b.*\bStubLLM\b/);
    });

    test('35. run-server.ts no longer imports DeterministicStubEmbedder (T3.2)', () => {
      expect(runServerContent).not.toMatch(/import\b.*\bDeterministicStubEmbedder\b/);
    });

    test('36. run-server.ts hard-fails on missing OPENAI_API_KEY (T3.2)', () => {
      expect(runServerContent).toMatch(/OPENAI_API_KEY required/);
    });

    test('37. run-mcp-server.ts hard-fails on missing OPENAI_API_KEY (e43d801 reference)', () => {
      expect(runMcpContent).toMatch(/OPENAI_API_KEY required/);
    });

    test('38. dist/agent-tools/cli.js exists (T3.3 MCP boot prerequisite)', () => {
      expect(existsSync(join(REPO_ROOT, 'dist', 'agent-tools', 'cli.js'))).toBe(true);
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe('npm pack manifest hygiene (packages/core, src-only)', () => {
    // ADR D1-a (src-only) + D2-a (no npm bin; CLI via Docker), owner decision 2026-06-15:
    // pack the publishable loopmem (packages/core); paths are package-relative.
    const result = spawnSync(NPM, ['pack', '--dry-run', '--json'], {
      cwd: PACKAGE_DIR,
      encoding: 'utf8',
      timeout: 60_000,
    });
    const parsed = JSON.parse(result.stdout) as ReadonlyArray<{
      name: string;
      files: ReadonlyArray<{ path: string }>;
      entryCount: number;
    }>;
    const pack = parsed[0]!;
    const paths = pack.files.map((f) => f.path);

    test('39. npm pack ships ≥ 100 entries (tolerant per EC-12)', () => {
      expect(pack.entryCount).toBeGreaterThanOrEqual(100);
    });

    test('40. npm pack EXCLUDES every __tests__/** path (no test-leak)', () => {
      const leaks = paths.filter((p) => p.includes('/__tests__/'));
      expect(leaks).toHaveLength(0);
    });

    test('41. npm pack ships the src barrel + migrations (src-only publish shape)', () => {
      expect(paths).toContain('src/index.ts');
      const sql = paths.filter((p) => p.endsWith('.sql'));
      expect(sql.length).toBeGreaterThan(0);
    });

    test('42. npm pack name is loopmem (publishing identity)', () => {
      expect(pack.name).toBe('loopmem');
    });
  });
});
