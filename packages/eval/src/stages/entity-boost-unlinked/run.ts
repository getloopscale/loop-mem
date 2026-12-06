/**
 * Live run of the unlinked-candidate entity boost comparison (#242), pre-registered in
 * `docs/research/entity-boost-unlinked-candidates.md`.
 *
 * Per repetition: a fresh Postgres database, every fact of the case file written verbatim
 * (`infer: false`, no chat model), each linked to the entities the case file declares through the
 * write path's own `linkEntities` (which also runs the link-by-name step of #243), then every
 * question recalled twice over the same stored memories: the base arm `recall(q, { topK: 30 })`
 * and the experimental arm with `entityBoostUnlinked: true`. Within a repetition each distinct
 * text is embedded once, so both arms rank with identical vectors and differ only by the option.
 *
 * No chat model is called: the LLM handed to the memory throws if anything asks it. Embeddings go
 * straight to the provider, and the run stops before an embedding call would take the estimated
 * spend past COST_CAP_USD.
 *
 * Env: LOOPMEM_PG_URI (admin URI), ENTITY_UNLINKED_OUT (report path), OPENAI_API_KEY.
 * Optional: ENTITY_UNLINKED_CASES (`cases.json`, the measured set, or `cases-smoke.json`),
 * ENTITY_UNLINKED_REPETITIONS (default 3), ENTITY_UNLINKED_DB (default loopmem_entity_unlinked),
 * COST_CAP_USD (default 0.25), and ENTITY_UNLINKED_EMBEDDER: `openai` (default, the measurement),
 * `local` (all-MiniLM-L6-v2 on the machine, no key) or `stub` (hash vectors). The last two only check
 * the plumbing; the report says their numbers are not a measurement.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import pg from 'pg';

import {
  createLocalMemory,
  linkEntities,
  normalizeEntityKey,
  PgMemoryEntityStore,
  PgvectorStore,
  runMigrations,
  type Embedder,
  type LLM,
} from 'loopmem';
import { OpenAICompatibleEmbedder } from 'loopmem/embedders/openai-compatible';
import { LocalTransformerEmbedder } from 'loopmem/embedders/local';
import { DeterministicStubEmbedder } from 'loopmem/embedders/stub';

import {
  caseFileSchema,
  caseViolations,
  judgeRepetitions,
  judgeRun,
  rankOf,
  summarizeRun,
  type CaseScope,
  type PairedRow,
  type RunVerdict,
} from './scoring.js';

/** Fixed by the pre-registration: the list depth of the issue's repro. */
const TOP_K = 30;
const EMBEDDING_MODEL = 'text-embedding-3-small';
/** List price of text-embedding-3-small, US$ per million tokens (OpenAI pricing page). */
const EMBEDDING_USD_PER_MILLION_TOKENS = 0.02;
/** English averages about four characters per token; three overestimates the spend on purpose. */
const CHARACTERS_PER_TOKEN_ESTIMATE = 3;

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is required`);
  return value;
}

function positiveNumberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number, got '${raw}'`);
  return value;
}

const outPath = requiredEnv('ENTITY_UNLINKED_OUT');
const embedderKind = process.env['ENTITY_UNLINKED_EMBEDDER'] ?? 'openai';
if (embedderKind !== 'openai' && embedderKind !== 'local' && embedderKind !== 'stub') {
  throw new Error(`ENTITY_UNLINKED_EMBEDDER must be openai, local or stub, got '${embedderKind}'`);
}
const measuring = embedderKind === 'openai';
const apiKey = measuring ? requiredEnv('OPENAI_API_KEY') : '';
/** all-MiniLM-L6-v2 has 384 dimensions; the other two use 1536. */
const EMBEDDING_DIM = embedderKind === 'local' ? 384 : 1536;
const adminUri = process.env['LOOPMEM_PG_URI'] ?? 'postgresql://loopmem:loopmem@localhost:5442/loopmem';
const dbName = process.env['ENTITY_UNLINKED_DB'] ?? 'loopmem_entity_unlinked';
if (!/^[a-z_][a-z0-9_]*$/.test(dbName)) throw new Error(`ENTITY_UNLINKED_DB must be a plain identifier, got '${dbName}'`);
const caseFile = process.env['ENTITY_UNLINKED_CASES'] ?? 'cases.json';
if (caseFile !== 'cases.json' && caseFile !== 'cases-smoke.json') throw new Error(`ENTITY_UNLINKED_CASES must be cases.json or cases-smoke.json, got '${caseFile}'`);
const repetitions = positiveNumberEnv('ENTITY_UNLINKED_REPETITIONS', 3);
if (!Number.isInteger(repetitions)) throw new Error('ENTITY_UNLINKED_REPETITIONS must be an integer');
const costCapUsd = positiveNumberEnv('COST_CAP_USD', 0.25);

const cases = caseFileSchema.parse(JSON.parse(readFileSync(new URL(`./${caseFile}`, import.meta.url), 'utf8')));
const violations = caseViolations(cases);
if (violations.length > 0) throw new Error(`${caseFile} is malformed:\n${violations.join('\n')}`);

/** Nothing in this run may reach a chat model; a call means the setup is wrong. */
const refusingLlm: LLM = {
  generateResponse: () => Promise.reject(new Error('entity-boost-unlinked: a chat call was attempted')),
  generateChat: () => Promise.reject(new Error('entity-boost-unlinked: a chat call was attempted')),
};

const spend = { texts: 0, characters: 0 };
const estimatedUsd = (characters: number) =>
  (Math.ceil(characters / CHARACTERS_PER_TOKEN_ESTIMATE) / 1_000_000) * EMBEDDING_USD_PER_MILLION_TOKENS;

const provider: Embedder = embedderKind === 'stub'
  ? new DeterministicStubEmbedder()
  : embedderKind === 'local'
    ? new LocalTransformerEmbedder()
    : new OpenAICompatibleEmbedder({ apiKey, baseUrl: 'https://api.openai.com/v1', model: EMBEDDING_MODEL, dimensions: EMBEDDING_DIM });

/** One vector per distinct text for the whole repetition, with the spend checked before each call. */
function cachingEmbedder(): Embedder {
  const cache = new Map<string, readonly number[]>();
  const fetchMissing = async (texts: readonly string[]): Promise<void> => {
    const missing = [...new Set(texts.filter((t) => !cache.has(t)))];
    if (missing.length === 0) return;
    const characters = missing.reduce((n, t) => n + t.length, 0);
    if (estimatedUsd(spend.characters + characters) > costCapUsd) {
      throw new Error(`embedding spend would pass COST_CAP_USD ${String(costCapUsd)} (estimated from ${String(spend.characters + characters)} characters)`);
    }
    spend.texts += missing.length;
    spend.characters += characters;
    const vectors = await provider.embedBatch(missing);
    missing.forEach((t, i) => cache.set(t, vectors[i]!));
  };
  return {
    embed: async (text) => { await fetchMissing([text]); return cache.get(text)!; },
    embedBatch: async (texts) => { await fetchMissing(texts); return texts.map((t) => cache.get(t)!); },
  };
}

async function freshDatabase(): Promise<pg.Pool> {
  const admin = new pg.Pool({ connectionString: adminUri });
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${dbName}`);
  } finally {
    await admin.end();
  }
  const uri = new URL(adminUri);
  uri.pathname = `/${dbName}`;
  return new pg.Pool({ connectionString: uri.toString() });
}

/** The stored links that differ from what the case file declares for this scope. */
function linkProblems(scope: CaseScope, ids: ReadonlyMap<string, string>, linked: ReadonlyMap<string, readonly string[]>): string[] {
  const ownerKey = normalizeEntityKey(scope.owner);
  const otherKey = normalizeEntityKey(scope.other);
  const problems: string[] = [];
  for (const m of scope.memories) {
    const keys = linked.get(ids.get(m.key)!) ?? [];
    const at = `${scope.id} ${m.key}`;
    if (m.link === 'none' && keys.length > 0) problems.push(`${at}: expected no link, found ${keys.join(', ')}`);
    if (m.link === 'owner' && (!keys.includes(ownerKey) || keys.includes(otherKey))) problems.push(`${at}: expected the owner only, found ${keys.join(', ')}`);
    if (m.link === 'other' && (!keys.includes(otherKey) || keys.includes(ownerKey))) problems.push(`${at}: expected the other person only, found ${keys.join(', ')}`);
  }
  return problems;
}

interface RepetitionReport {
  readonly repetition: number;
  readonly writeProblems: readonly string[];
  readonly summary: ReturnType<typeof summarizeRun>;
  readonly verdict: RunVerdict;
  readonly rows: readonly (PairedRow & { query: string; baseTop: readonly string[]; experimentalTop: readonly string[] })[];
}

async function runRepetition(repetition: number): Promise<RepetitionReport> {
  const pool = await freshDatabase();
  try {
    await runMigrations(pool, { embeddingDim: EMBEDDING_DIM });
    const embedder = cachingEmbedder();
    const entityStore = new PgMemoryEntityStore(pool);
    const memory = await createLocalMemory({
      vectorStore: new PgvectorStore(pool, { embeddingDim: EMBEDDING_DIM }),
      embedder,
      llm: refusingLlm,
      embeddingDim: EMBEDDING_DIM,
      memoryEntityStore: entityStore,
      messageLog: false,
    });
    const writeProblems: string[] = [];
    const rows: RepetitionReport['rows'][number][] = [];
    for (const scope of cases.scopes) {
      const scoped = memory.user(scope.id);
      const ids = new Map<string, string>();
      for (const m of scope.memories) {
        const [item] = await scoped.remember(m.text, { infer: false });
        if (item === undefined) throw new Error(`${scope.id}/${m.key}: remember stored nothing`);
        ids.set(m.key, item.id);
        // The write path's own linking step, fed the entities an extraction call would return.
        await linkEntities([{ id: item.id, text: item.text }], { user_id: scope.id }, { embedder, memoryEntityStore: entityStore }, undefined, undefined, m.entities);
      }
      const linked = await entityStore.linkedKeysForMemories({ memoryIds: [...ids.values()], filters: { user_id: scope.id } });
      writeProblems.push(...linkProblems(scope, ids, linked));
      const keyOf = new Map([...ids].map(([key, id]) => [id, key]));
      for (const q of scope.questions) {
        const base = (await scoped.recall(q.query, { topK: TOP_K })).map((i) => i.id);
        const experimental = (await scoped.recall(q.query, { topK: TOP_K, entityBoostUnlinked: true })).map((i) => i.id);
        const targetIds = q.targets.map((key) => ids.get(key)!);
        rows.push({
          scope: scope.id,
          question: q.key,
          kind: q.kind,
          query: q.query,
          base: targetIds.map((id) => rankOf(id, base)),
          experimental: targetIds.map((id) => rankOf(id, experimental)),
          identical: JSON.stringify(base) === JSON.stringify(experimental),
          baseTop: base.slice(0, 10).map((id) => keyOf.get(id) ?? id),
          experimentalTop: experimental.slice(0, 10).map((id) => keyOf.get(id) ?? id),
        });
      }
      console.log(`[entity-boost-unlinked] repetition ${String(repetition)} ${scope.id}: ${String(scope.memories.length)} memories, ${String(scope.questions.length)} questions`);
    }
    const summary = summarizeRun(rows);
    return { repetition, writeProblems, summary, verdict: judgeRun(summary, writeProblems), rows };
  } finally {
    await pool.end();
  }
}

const reports: RepetitionReport[] = [];
for (let r = 1; r <= repetitions; r += 1) reports.push(await runRepetition(r));

const verdict = judgeRepetitions(reports.map((r) => r.verdict));
const result = {
  config: {
    caseFile,
    seed: cases.seed,
    repetitions,
    topK: TOP_K,
    embedder: measuring ? EMBEDDING_MODEL : `${embedderKind} (plumbing check, not a measurement)`,
    arms: { base: `recall(q, { topK: ${String(TOP_K)} })`, experimental: `recall(q, { topK: ${String(TOP_K)}, entityBoostUnlinked: true })` },
  },
  verdict: measuring ? verdict : `not a measurement (${embedderKind} embedder); the rule would say ${verdict}`,
  verdicts: reports.map((r) => ({ repetition: r.repetition, ...r.verdict })),
  embeddings: { texts: spend.texts, characters: spend.characters, estimatedUsd: estimatedUsd(spend.characters), capUsd: costCapUsd },
  repetitions: reports,
};
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(result, null, 2));
console.log(JSON.stringify({ verdict: result.verdict, verdicts: result.verdicts, embeddings: result.embeddings, summary: reports.map((r) => r.summary) }, null, 2));
