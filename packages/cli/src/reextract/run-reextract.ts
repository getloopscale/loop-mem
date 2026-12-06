/**
 * `loopmem reextract` composition root (M13 T3.2, #111 — blueprint ADR D3).
 *
 * THIN flag-mapper over the deterministic engine (./engine.ts), mirroring the
 * `loopmem import claude-code` precedent. Env-fail discipline reuses the shared
 * `assertEnvOrExit` specs (single source of truth for the stderr strings).
 * Dry-run needs ONLY the DB (zero LLM calls by contract) — OPENAI_API_KEY is
 * asserted exclusively on the real run.
 *
 * Exit codes: 0 = clean; 1 = partial failures (LLM skips — resume retries);
 * 2 = config/env (via assertEnvOrExit).
 */
import { rmSync } from 'node:fs';

import { trace } from '@opentelemetry/api';
import { createPgPool, PgMemoryEntityStore, PgMemoryGraphStore } from 'loopmem';
import type { Embedder, LLM } from 'loopmem';
import {
  assertEnvOrExit,
  buildEmbedder,
  OPENAI_API_KEY_ENV_SPEC,
  PG_URI_ENV_SPEC,
  resolveEmbedderKind,
  resolvePgPoolEnv,
} from 'loopmem-agent-core';

import { runReextract, type ReextractReport } from './engine.js';

export interface ReextractCliOptions {
  readonly dryRun?: boolean;
  readonly resume?: boolean;
  readonly restart?: boolean;
  readonly limit?: string;
  readonly concurrency?: string;
  readonly json?: boolean;
  readonly retireMechanism?: boolean;
  readonly commit?: boolean;
}

const CHECKPOINT_PATH = '.reextract-checkpoint.json';

/** Placeholder providers for dry-run: the engine's dry-run path returns before
 *  any extraction, so these must never be reached — throwing keeps that honest. */
function throwingProviders(): { llm: LLM; embedder: Embedder } {
  const boom = (): never => {
    throw new Error('reextract dry-run must never call a provider');
  };
  return {
    llm: { generateResponse: boom, generateChat: boom },
    embedder: { embed: boom, embedBatch: boom },
  };
}

function parsePositiveInt(value: string | undefined, flag: string, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    process.stderr.write(`Error: ${flag} expects a positive integer, got '${value}'.\n`);
    process.exit(2);
  }
  return n;
}

function renderHuman(report: ReextractReport): string {
  const skips = Object.entries(report.skipped)
    .map(([k, v]) => `  ${k}: ${String(v)}`)
    .join('\n');
  return [
    'loopmem reextract — report',
    `  targets: ${String(report.targets)}`,
    `  processed: ${String(report.processed)}`,
    `  entities superseded: ${String(report.entitiesSuperseded)}`,
    `  entities newly linked: ${String(report.entitiesCreated)}`,
    `  llm calls: ${String(report.llmCalls)} (~${String(report.estTokens)} est. tokens)`,
    `  duration: ${String(Math.round(report.durationMs / 1000))}s`,
    skips.length > 0 ? `  skipped:\n${skips}` : '  skipped: none',
  ].join('\n');
}

export async function runReextractCli(opts: ReextractCliOptions): Promise<number> {
  assertEnvOrExit([PG_URI_ENV_SPEC]);
  // m13-noise-retirement T1.1: `--commit` only means something under
  // `--retire-mechanism` — reject the stray flag loudly (#252 discipline).
  if (opts.commit === true && opts.retireMechanism !== true) {
    process.stderr.write('Error: --commit requires --retire-mechanism.\n');
    process.exit(2);
  }
  // /review F-dom-cli-1 (HIGH): contradictory flags NEVER resolve toward
  // destruction — an explicit --dry-run beats --commit by failing closed (#252).
  if (opts.dryRun === true && opts.commit === true) {
    process.stderr.write('Error: --dry-run and --commit are contradictory; drop one.\n');
    process.exit(2);
  }
  if (opts.retireMechanism === true) {
    const retirePool = createPgPool({
      connectionString: process.env['LOOPMEM_PG_URI'] ?? '',
      label: 'reextract-retire',
      ...resolvePgPoolEnv(),
    });
    try {
      const { retireMechanism } = await import('./retire.js');
      // /review F-arch-7/F-dom-obs-1/F-wire-1: wire the OTel tracer at the CLI
      // composition root so reextract_noise_retired actually fires in the
      // deployed artifact (global no-op tracer when no provider is registered —
      // zero cost). Mirrors the `loopmem server` app.ts:70 precedent.
      const tracer = trace.getTracer('loopmem-cli/reextract', '0.1.0');
      const report = await retireMechanism({ pool: retirePool, tracer }, { commit: opts.commit === true });
      process.stdout.write(
        opts.json === true
          ? `${JSON.stringify(report)}\n`
          : `loopmem reextract --retire-mechanism — ${report.dryRun ? 'DRY-RUN' : 'COMMIT'}\n` +
            `  candidates: ${String(report.candidates)}\n  retired: ${String(report.retired)}\n` +
            `  links removed: ${String(report.linksRemoved)}\n  edges removed: ${String(report.edgesRemoved)}\n`,
      );
      return 0;
    } finally {
      await retirePool.end();
    }
  }
  const dryRun = opts.dryRun === true;
  if (!dryRun) assertEnvOrExit([OPENAI_API_KEY_ENV_SPEC]);

  if (opts.restart === true) {
    // Explicit operator decision — the corrupted-checkpoint error points here.
    rmSync(CHECKPOINT_PATH, { force: true });
  }

  const pool = createPgPool({
    connectionString: process.env['LOOPMEM_PG_URI'] ?? '',
    label: 'reextract',
    ...resolvePgPoolEnv(),
  });
  try {
    const { llm, embedder } = dryRun
      ? throwingProviders()
      : {
          embedder: await buildEmbedder(resolveEmbedderKind()),
          llm: new (await import('loopmem/llms/openai')).OpenAILLM(),
        };

    const limit = opts.limit !== undefined ? parsePositiveInt(opts.limit, '--limit', 0) : undefined;
    const report = await runReextract(
      {
        pool,
        llm,
        embedder,
        memoryEntityStore: new PgMemoryEntityStore(pool),
        memoryGraphStore: new PgMemoryGraphStore(pool),
        // /review F-arch-7/F-dom-obs-1/F-wire-1: real tracer so
        // reextract_chunk_done + ontology_type_coerced fire in production.
        tracer: trace.getTracer('loopmem-cli/reextract', '0.1.0'),
        checkpointPath: CHECKPOINT_PATH,
      },
      {
        dryRun,
        resume: opts.resume === true,
        concurrency: parsePositiveInt(opts.concurrency, '--concurrency', 5),
        chunkSize: 25,
        chunkMaxBytes: 512 * 1024,
        ...(limit !== undefined ? { limit } : {}),
      },
    );

    process.stdout.write(
      opts.json === true ? `${JSON.stringify(report)}\n` : `${renderHuman(report)}\n`,
    );
    // Partial failures → exit 1 so operators/scripts see the incomplete run
    // (the checkpoint excludes the failed ids — `--resume` retries them).
    // /review F-arch-6/F-dom-db-3: sum EVERY target_failed_* class, not just llm.
    const failed = Object.entries(report.skipped)
      .filter(([k]) => k.startsWith('target_failed_'))
      .reduce((acc, [, v]) => acc + v, 0);
    return failed > 0 ? 1 : 0;
  } finally {
    await pool.end();
  }
}
