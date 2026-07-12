/**
 * 8-phase write pipeline — T4.3 of v0-1-local-runtime plan v1.3.
 *
 * Port of the upstream `addToVectorStore`
 * (.claude/knowledge-base/references/REDACTED/reference TS port/src/oss/src/memory/index.ts:562-994) per blueprint
 * ADR D1 + plan ADR D1.0. Phases are named verbatim from the upstream code
 * comments at L588 / L606 / L626 / L695 / L716 / L783 / L851 / L976.
 *
 * Phase 0: context gather (system prompt + custom instructions)
 * Phase 1: existing retrieval + UUID→int mapping
 * Phase 2: LLM extraction (single call; Zod parse with EC-10 fallback)
 * Phase 3: batch embed (per-row fallback on batch failure)
 * Phase 4-5: dedup (MD5 hash check) + payload composition
 * Phase 6: batch persist (per-row fallback)
 * Phase 6.5: batch history persist (when historyManager present)
 * Phase 7: entity linking (deferred to v0.2; flag-gated via entityBoost config)
 * Phase 8: save messages (deferred to v0.2; historyManager.saveMessages optional)
 *
 * @see .claude/knowledge-base/plans/v0-1-local-runtime-plan.md § T4.3 + ADR D1.0
 * @see .claude/knowledge-base/references/REDACTED/reference TS port/src/oss/src/memory/index.ts:562-994
 */
import { randomUUID } from 'node:crypto';

import type { Tracer } from '@opentelemetry/api';

import { hashFact } from '../dedup.js';
import type { Embedder } from '../dip/embedder.js';
import type { EntityExtractor } from '../dip/entity-extractor.js';
import type { HistoryBatchRecord, HistoryManager } from '../dip/history-manager.js';
import type { LLM } from '../dip/llm.js';
import type { MemoryEntityStore } from '../dip/memory-entity-store.js';
import type { MemoryGraphStore } from '../dip/memory-graph-store.js';
import type { InsertOutcome, VectorStore } from '../dip/vector-store.js';
import { InvalidScope } from '../errors.js';
import { lemmatizeForBm25 } from '../lemmatization.js';
import { emitEvent } from '../memory-event.js';
import type { MemoryItem } from '../memory-item.js';
import type { Message } from '../message.js';
import { ONTOLOGY_FALLBACK_TYPE, type Ontology } from '../ontology.js';
import type { RememberOptions } from '../options.js';
import type { Filters, Scope } from '../scope.js';

import { linkEntities, type RelationTriple } from './entity-linking.js';
import { correctEntityRelationLanguage } from './label-language.js';
import { detectInputLanguage } from './language.js';
import { AdditiveExtractionSchema, generateAdditiveExtractionPrompt } from './prompt.js';
import { DEFAULT_CATEGORY_TAXONOMY, classifyCategorySource } from './taxonomy.js';
import type { AutoCategorizeConfig } from './taxonomy.js';

/**
 * Fail-soft bound for an LLM-emitted auto-category (auto-categorization-write-pipeline
 * EC-1/EC-2/EC-5): trim, then accept only 1-64 chars. A non-string, empty, whitespace-only,
 * or oversized value returns `null` (dropped) — NEVER throws (unlike the operator path).
 */
function boundedAutoCategory(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length >= 1 && trimmed.length <= 64 ? trimmed : null;
}

/**
 * domain-ontologies T2.2 (ADR D2) — coerce LLM-extracted entity types to the
 * ontology vocabulary. Out-of-vocab types map to `OTHER` + emit
 * `ontology_type_coerced` (Princípio 3). Pure: returns a NEW array, no mutation.
 * Entities with no `type` are left untouched (downstream defaults them).
 */
export function applyOntologyToEntities(
  entities: readonly { name: string; type?: string | undefined }[],
  ontology: Ontology,
  tracer: Tracer | undefined,
): readonly { name: string; type?: string | undefined }[] {
  const allowed = new Set(ontology.entityTypes);
  return entities.map((e) => {
    if (e.type === undefined || allowed.has(e.type)) {
      return e;
    }
    emitEvent(tracer, 'ontology_type_coerced', {
      ontology: ontology.name,
      from: e.type,
      to: ONTOLOGY_FALLBACK_TYPE,
      entity: e.name,
    });
    return { ...e, type: ONTOLOGY_FALLBACK_TYPE };
  });
}

export interface ExtractionDeps {
  readonly vectorStore: VectorStore;
  readonly embedder: Embedder;
  readonly llm: LLM;
  readonly historyManager?: HistoryManager;
  readonly tracer?: Tracer;
  readonly customInstructions?: string;
  /** entity-extraction-nodes-slice1 T3.1 — Phase 7 node ports. BOTH must be present
   *  for node linking to run (the factory threads them only when entityBoost !== false). */
  readonly entityExtractor?: EntityExtractor;
  readonly memoryEntityStore?: MemoryEntityStore;
  /** entity-relation-extraction-slice2 T2.2 — Phase 7 edge port. Threaded the same
   *  way as the node ports; relations come from the LLM (infer:true path only). */
  readonly memoryGraphStore?: MemoryGraphStore;
  /** domain-ontologies T2.2 (Item 15) — optional domain ontology. When present,
   *  its vocab is injected into the extraction prompt + the LLM's entity types
   *  are validated post-parse (out-of-vocab → OTHER, observable). */
  readonly ontology?: Ontology;
  /** auto-categorization-write-pipeline T3.1 — default-on model-derived category.
   *  When enabled (the default) and the caller supplied no `options.category`, the
   *  LLM-emitted per-fact `category` is written to `payload['category']` (trimmed +
   *  1-64 bounded, fail-soft). A caller category always overrides. */
  readonly autoCategorize?: AutoCategorizeConfig;
}

type Payload = Record<string, string | number | boolean | null>;

/**
 * Extract plain text from an LLM `generateResponse` result. The LLM DIP returns a
 * bare string (most stubs) OR a `{ text }` object (OpenAILLM text-mode wraps the
 * content — see infrastructure/llms/openai.ts). Used by the EG-4 language-correction
 * guard, which needs the rewritten fact as a string. Returns '' when neither shape
 * yields a string (caller treats '' as "no correction" → keeps the original).
 */
function extractResponseText(raw: unknown): string {
  if (typeof raw === 'string') {
    return raw;
  }
  if (raw !== null && typeof raw === 'object' && typeof (raw as { text?: unknown }).text === 'string') {
    return (raw as { text: string }).text;
  }
  return '';
}

function scopeFromFilters(filters: Filters): Scope {
  if (filters.user_id !== undefined) {
    return { kind: 'user', userId: filters.user_id };
  }
  if (filters.session_id !== undefined) {
    return { kind: 'session', sessionId: filters.session_id };
  }
  if (filters.agent_id !== undefined) {
    return { kind: 'agent', agentId: filters.agent_id };
  }
  // Plan v1.3 enforces non-empty scope at the factory boundary (EC-13); here we trust the caller.
  return { kind: 'user', userId: '' };
}

function buildPayload(text: string, hash: string, filters: Filters, metadata: Payload | undefined): Payload {
  const out: Payload = { text, hash };
  // multi-tenant-workspace-isolation T3.1: carry the workspace into the payload
  // so the store insert hoists it to the workspace_id column. Sourced from the
  // Principal-bound filters (ADR D3), never from caller metadata.
  if (filters.workspace_id !== undefined) {
    out['workspace_id'] = filters.workspace_id;
  }
  if (filters.user_id !== undefined) {
    out['user_id'] = filters.user_id;
  }
  if (filters.session_id !== undefined) {
    out['session_id'] = filters.session_id;
  }
  if (filters.agent_id !== undefined) {
    out['agent_id'] = filters.agent_id;
  }
  if (metadata !== undefined) {
    for (const [k, v] of Object.entries(metadata)) {
      out[k] = v;
    }
  }
  return out;
}

function toMemoryItem(id: string, text: string, hash: string, scope: Scope, metadata: Payload, now: Date): MemoryItem {
  // v1.1 T2.1: surface attributed_to on the DTO. Reads from payload because
  // both the LLM-extraction path AND the verbatim path route attribution
  // through the payload key BEFORE this conversion.
  const attributedToRaw = metadata['attributed_to'];
  const attributedTo = typeof attributedToRaw === 'string' ? attributedToRaw : undefined;
  // principles-alignment-hardening T2.1 / EC-6 — hoist confirmation_count from
  // the projected payload (pgvector-store search/get/list now SELECT it) to
  // MemoryItem.confirmationCount. Recall-returned items now surface the
  // Princípio 1 (CLAUDE.md § IMPORTANTE) confirmação signal.
  const confirmationCountRaw = metadata['confirmation_count'];
  const confirmationCount = typeof confirmationCountRaw === 'number' ? confirmationCountRaw : undefined;
  return {
    id,
    text,
    hash,
    scope,
    createdAt: now,
    updatedAt: now,
    metadata,
    tValid: now,
    tInvalid: null,
    ...(attributedTo !== undefined ? { attributedTo } : {}),
    ...(confirmationCount !== undefined ? { confirmationCount } : {}),
  };
}

/**
 * `infer: false` fast-path (upstream reference index.ts:568-586).
 * Each message becomes one verbatim memory; no LLM call, no entity store.
 */
async function runInferFalsePath(
  messages: readonly Message[],
  filters: Filters,
  deps: ExtractionDeps,
  options: RememberOptions | undefined,
): Promise<readonly MemoryItem[]> {
  const scope = scopeFromFilters(filters);
  const items: MemoryItem[] = [];
  const vectors: (readonly number[])[] = [];
  const ids: string[] = [];
  const payloads: Payload[] = [];
  for (const msg of messages) {
    if (msg.content.length === 0) {
      continue;
    }
    const id = randomUUID();
    const hash = hashFact(msg.content);
    const vector = await deps.embedder.embed(msg.content);
    const now = new Date();
    const metadata = options?.metadata ?? {};
    const payload = buildPayload(msg.content, hash, filters, metadata);
    // v1.1 T2.1 + EC-2: verbatim path attribution. RememberOptions.attributedTo
    // routes through the payload to the column hoist in pgvector-store.
    if (options?.attributedTo !== undefined) {
      payload['attributed_to'] = options.attributedTo;
    }
    // themory-category-filter-server-side T3.3 — verbatim path category.
    // EC-2 length check ran at pipeline entry; here we just propagate. Routes
    // to payload['category'] so the pgvector-store hoist promotes it to the
    // top-level `category` column on INSERT.
    if (options?.category !== undefined) {
      payload['category'] = options.category;
    }
    items.push(toMemoryItem(id, msg.content, hash, scope, payload, now));
    vectors.push(vector);
    ids.push(id);
    payloads.push(payload);
  }
  if (vectors.length > 0) {
    const outcomes = await deps.vectorStore.insert(vectors, ids, payloads);
    const persisted = patchItemsWithOutcomes(items, outcomes);
    // item-2 fix (2026-06-20): verbatim writes now also extract + link entities
    // (Phase 7 shared helper). FAIL-SOFT — a remember({infer:false}) never fails
    // because entity linking failed. Uses the patched ids so links point at the
    // authoritative (post-UPSERT) memory id.
    await linkEntities(persisted, filters, deps, deps.tracer);
    return persisted;
  }
  return items;
}

/**
 * principles-alignment-hardening T2.1 — patch MemoryItem instances with
 * UPSERT outcomes from the vector store. Surfaces Princípio 1 (confirmação)
 * + Princípio 3 (rejectedAsDuplicate IGNORE auditability) on the DTO.
 *
 * Pairing is POSITIONAL by input order: outcomes[i] corresponds to items[i].
 * This handles the ON CONFLICT DO UPDATE case where PgvectorStore's
 * RETURNING projects the EXISTING row's id (not the random id we attempted
 * to INSERT) — positional pairing preserves the consumer's expectation that
 * "I asked for fact X; here is what the store knows about it (existing id +
 * post-bump count + dedup flag)".
 *
 * When `outcomes.length !== items.length` (e.g., per-row fallback dropped
 * some rows), items beyond the outcomes length are returned unpatched.
 */
function patchItemsWithOutcomes(
  items: readonly MemoryItem[],
  outcomes: readonly InsertOutcome[],
): readonly MemoryItem[] {
  if (outcomes.length === 0) {
    return items;
  }
  return items.map((item, i) => {
    const outcome = outcomes[i];
    if (outcome === undefined) {
      return item;
    }
    return {
      ...item,
      // Overwrite id with the store's authoritative value: identical for fresh
      // inserts, but the EXISTING row's id when ON CONFLICT bumped instead.
      id: outcome.id,
      confirmationCount: outcome.confirmationCount,
      rejectedAsDuplicate: outcome.rejectedAsDuplicate,
    };
  });
}

/** Phase 3: batch embed with per-row fallback on batch failure. */
async function embedBatchWithFallback(
  texts: readonly string[],
  embedder: Embedder,
  tracer: Tracer | undefined,
): Promise<readonly (readonly number[])[]> {
  emitEvent(tracer, 'embedding_batch_started', { count: texts.length });
  try {
    const vectors = await embedder.embedBatch(texts);
    emitEvent(tracer, 'embedding_batch_completed', { count: texts.length });
    return vectors;
  } catch {
    emitEvent(tracer, 'embedding_batch_fallback', { count: texts.length });
    const out: (readonly number[])[] = [];
    for (const text of texts) {
      try {
        const vec = await embedder.embed(text);
        // T2.2 — reject zero-dim vectors from corrupting the vector store.
        if (vec.length === 0) {
          emitEvent(tracer, 'embed_zero_dim_skipped');
          out.push([]);
        } else {
          out.push(vec);
        }
      } catch {
        out.push([]);
      }
    }
    return out;
  }
}

/** Phase 6: batch persist with per-row fallback. Returns per-id outcomes
 * surfacing UPSERT semantics for principles-alignment-hardening T2.1 wrap. */
async function persistWithFallback(
  vectorStore: VectorStore,
  vectors: readonly (readonly number[])[],
  ids: readonly string[],
  payloads: readonly Payload[],
  tracer: Tracer | undefined,
): Promise<readonly InsertOutcome[]> {
  emitEvent(tracer, 'persist_started', { count: ids.length });
  try {
    const outcomes = await vectorStore.insert(vectors, ids, payloads);
    emitEvent(tracer, 'persist_completed', { count: ids.length });
    return outcomes;
  } catch {
    emitEvent(tracer, 'persist_fallback', { count: ids.length });
    const outcomes: InsertOutcome[] = [];
    for (let i = 0; i < ids.length; i += 1) {
      try {
        const single = await vectorStore.insert(
          [vectors[i] as readonly number[]],
          [ids[i] as string],
          [payloads[i] as Payload],
        );
        outcomes.push(...single);
      } catch {
        // Log + skip; do not poison the batch
      }
    }
    return outcomes;
  }
}

/**
 * Main entry point. Runs the 8-phase write pipeline + returns the persisted MemoryItems.
 */
export async function runExtractionPipeline(
  messages: readonly Message[],
  filters: Filters,
  deps: ExtractionDeps,
  options?: RememberOptions,
): Promise<readonly MemoryItem[]> {
  const tracer = deps.tracer;

  // themory-category-filter-server-side T3.3 / EC-2 — SDK-layer boundary check
  // BEFORE branch dispatch. Mirrors the v1.1 asOf NaN check at src/local/index.ts:580
  // per architecture.md § 8 (validate at boundaries). REST already enforces 1-64
  // chars via zod min(1).max(64); this is defense-in-depth for direct SDK callers
  // (LoopZero agent loops, tests, migration scripts) who don't transit REST.
  if (options?.category !== undefined) {
    const cat = options.category;
    if (cat.length === 0 || cat.length > 64) {
      throw new InvalidScope(
        `category must be 1-64 chars (got ${String(cat.length)})`,
      );
    }
  }

  // infer:false fast-path
  if (options?.infer === false) {
    return runInferFalsePath(messages, filters, deps, options);
  }

  // ============================================================
  // Phase 0: context gather (system prompt + custom instructions)
  // ============================================================
  emitEvent(tracer, 'extraction_started');

  // ============================================================
  // Phase 1: existing retrieval + UUID→int mapping
  // ============================================================
  // For v0.1 we keep this minimal: query the store for recent in-scope memories
  // to provide LLM context. The integer→UUID mapping is owned by the prompt composer.
  const existingResults = await deps.vectorStore.list(filters, 5);
  const existingItems: MemoryItem[] = existingResults[0].map((r) => {
    const text = String(r.payload['text'] ?? '');
    const hash = String(r.payload['hash'] ?? r.id);
    const now = new Date();
    return toMemoryItem(r.id, text, hash, scopeFromFilters(filters), { ...r.payload }, now);
  });

  // ============================================================
  // Phase 2: LLM extraction (single call; Zod parse with EC-10 fallback)
  // ============================================================
  // EG-4 fixes-cycle-1 (D1): deterministically detect the input language and inject
  // the EXPLICIT target-language name into the extraction prompt. A concrete "write in
  // English" instruction is followed far more reliably than the model self-detecting
  // (live-test 2026-06-23: self-detect stored English inputs as Portuguese facts).
  const detectedLanguage = detectInputLanguage(messages.map((m) => m.content).join('\n'));
  // auto-categorization-write-pipeline T3.1 — default-on (ADR D3). When enabled, the
  // taxonomy is injected into the prompt so the LLM emits a per-fact category.
  const autoCategorizeEnabled = deps.autoCategorize?.enabled !== false;
  const autoCategorizeTaxonomy = deps.autoCategorize?.taxonomy ?? DEFAULT_CATEGORY_TAXONOMY;
  const { prompt } = generateAdditiveExtractionPrompt(
    existingItems,
    messages,
    deps.customInstructions,
    deps.ontology,
    detectedLanguage ?? undefined,
    autoCategorizeEnabled ? autoCategorizeTaxonomy : undefined,
  );
  let extracted: readonly { id: string; text: string; attributed_to?: string | undefined; category?: string | undefined; linked_memory_ids?: string[] | undefined }[];
  // slice2 T2.2 — relation triples from the SAME extraction call (response-level).
  let relations: readonly RelationTriple[] | undefined;
  // multilingual nodes: the LLM is the PRIMARY node source (compromise is an
  // English-only fallback). Surface names preserved in the input language/script.
  let llmEntities: readonly { name: string; type?: string | undefined }[] | undefined;
  try {
    const raw = await deps.llm.generateResponse(
      [
        { role: 'system', content: prompt },
        { role: 'user', content: messages.map((m) => `${m.role}: ${m.content}`).join('\n') },
      ],
      { type: 'json' },
    );
    const obj: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
    // Defensive coercion: even though the system prompt asks for string ids,
    // gpt-4o-mini (and likely others) sometimes returns `linked_memory_ids:
    // [1, 2]` (number[]) — Zod then rejects with "Expected string, received
    // number" and the whole extraction silently returns []. Normalize before
    // parse so the schema stays strict but the most common LLM divergence is
    // self-healing. See /tmp/themory-issue-2.md (team report 2026-06-08) for
    // empirical isolation script + 4-model evidence.
    if (obj !== null && typeof obj === 'object' && Array.isArray((obj as { memory?: unknown }).memory)) {
      for (const item of (obj as { memory: unknown[] }).memory) {
        if (item !== null && typeof item === 'object' && Array.isArray((item as { linked_memory_ids?: unknown }).linked_memory_ids)) {
          (item as { linked_memory_ids: unknown[] }).linked_memory_ids =
            (item as { linked_memory_ids: unknown[] }).linked_memory_ids.map(String);
        }
      }
    }
    const parsed = AdditiveExtractionSchema.parse(obj);
    extracted = parsed.memory;
    relations = parsed.relations;
    llmEntities = parsed.entities;
    emitEvent(tracer, 'extraction_completed', { facts: extracted.length });

    // EG-4 fixes-cycle-1 (D3): fail-soft post-extraction language guard + correction.
    // The explicit language injection (D1) reduces but does not eliminate residual
    // translation by gpt-4o-mini (the extraction prompt's own multilingual examples
    // prime the model). DETECTION IS AGGREGATE, NOT per-fact: franc-min mis-classifies
    // a single short fact (e.g. "Sarah ama escalada." → Somali), so the guard detects
    // the language of the JOINED fact text — long enough for franc to reliably flag the
    // wrong-language case (Portuguese facts for an English input). When franc cannot
    // confidently map the joined facts (short / exotic mis-detect of genuine English →
    // null), no correction runs and the facts are kept as-is. On a confident mismatch,
    // each fact gets a FOCUSED corrective rewrite ("rewrite in {name}") — translation is
    // a task LLMs perform reliably, unlike the abstract "don't translate" constraint.
    // Every detection emits `extraction_language_mismatch` (Princípio 3). FAIL-SOFT: the
    // guard NEVER drops a fact and NEVER fails remember(); on any error it keeps the
    // original text. Runs sequentially over the (typically 1-3) facts — no concurrency.
    if (detectedLanguage !== null && extracted.length > 0) {
      try {
        const lang = detectedLanguage;
        const factsLanguage = detectInputLanguage(extracted.map((f) => f.text).join(' '));
        if (factsLanguage !== null && factsLanguage.iso6391 !== lang.iso6391) {
          const result: { id: string; text: string; attributed_to?: string | undefined; category?: string | undefined; linked_memory_ids?: string[] | undefined }[] = [];
          let correctedCount = 0;
          for (const fact of extracted) {
            let text = fact.text;
            try {
              const rewritten = await deps.llm.generateResponse(
                [
                  {
                    role: 'system',
                    content: `Rewrite the user's text in ${lang.name}, preserving the exact meaning and any proper names. Output ONLY the rewritten text — no quotes, no preface, no commentary.`,
                  },
                  { role: 'user', content: fact.text },
                ],
                { type: 'text' },
              );
              // The LLM DIP returns a bare string (stubs) OR `{ text }` (OpenAILLM
              // text-mode wraps the content — openai.ts). Extract robustly.
              const candidate = extractResponseText(rewritten).trim();
              if (candidate.length > 0) {
                text = candidate;
                correctedCount += 1;
              }
            } catch {
              // fail-soft: keep the original fact text on any correction error.
            }
            result.push({ ...fact, text });
          }
          // Observable whenever a wrong-language fact set was DETECTED (the EG-4
          // residual stays observable even if a correction returned empty —
          // `corrected < fact_count`). NOT emitted when languages match (no-op).
          emitEvent(tracer, 'extraction_language_mismatch', {
            input_language: lang.iso6391,
            facts_language: factsLanguage.iso6391,
            fact_count: extracted.length,
            corrected: correctedCount,
          });
          if (correctedCount > 0) {
            extracted = result;
          }
        }
      } catch {
        // fail-soft: a guard error must NEVER affect remember().
      }
    }
  } catch (err) {
    // T2.1 — differentiate LLM network errors (propagate) from parse/validation
    // errors (return [] with OTel event). Per ADR D3 + EC-6: classify by error
    // TYPE (instanceof), NOT by message content.
    const isParse = err instanceof SyntaxError                    // JSON.parse failure
      || (err !== null && typeof err === 'object' && 'issues' in err);  // ZodError shape
    process.stderr.write(
      `[themory] extraction_failed (${isParse ? 'parse' : 'network'}): ${err instanceof Error ? err.message : String(err)}\n`,
    );
    if (!isParse) {
      // Network / LLM provider errors propagate — caller decides retry policy.
      emitEvent(tracer, 'extraction_failed');
      throw err;
    }
    emitEvent(tracer, 'extraction_parse_failure');
    return [];
  }

  // domain-ontologies T2.2 (ADR D2) — when an ontology is configured, validate
  // the LLM's entity types against the domain vocabulary: out-of-vocab → OTHER
  // + emit `ontology_type_coerced` (Princípio 3 observability). Fail-soft: an
  // ontology error degrades to the raw entities — it NEVER fails remember().
  if (deps.ontology !== undefined && llmEntities !== undefined) {
    try {
      llmEntities = applyOntologyToEntities(llmEntities, deps.ontology, tracer);
    } catch {
      // degrade to raw entities (fail-soft); coercion is best-effort enrichment.
    }
  }

  if (extracted.length === 0) {
    // principles-alignment-hardening T3.1 — Princípio 3 IGNORE auditability per ADR D2.
    // LLM returned drafts=[]; before this commit remember() returned []
    // indistinguishably from "no input". emitEvent surfaces the IGNORE decision
    // to OTel dashboards. EC-5 absorption: emitEvent is no-op when tracer === undefined.
    const inputLength = messages.reduce((acc, m) => acc + m.content.length, 0);
    const scopeTier: string =
      filters.session_id !== undefined ? 'session' :
      filters.agent_id !== undefined ? 'agent' :
      filters.user_id !== undefined ? 'user' : 'none';
    emitEvent(tracer, 'extraction_zero_facts', {
      input_length: inputLength,
      scope_tier: scopeTier,
    });
    return [];
  }

  // ============================================================
  // Phase 3: batch embed (per-row fallback)
  // ============================================================
  const texts = extracted.map((e) => e.text);
  const vectors = await embedBatchWithFallback(texts, deps.embedder, tracer);

  // ============================================================
  // Phase 4-5: dedup + payload composition
  // ============================================================
  // principles-alignment-hardening T1.1 — app-level dedup against DB state
  // (`existingPayloads` Set) was REMOVED in favor of the DB-level composite
  // UPSERT (PgvectorStore ON CONFLICT per ADR D5). The DB constraint handles
  // cross-batch dedup correctly and surfaces the outcome via InsertOutcome
  // (confirmationCount + rejectedAsDuplicate) so consumers SEE the bump
  // instead of receiving silent []. The dedup_skipped event still fires for
  // WITHIN-batch duplicates (the LLM extraction emitting the same fact twice
  // in one drafts list).
  const inBatchHashes = new Set<string>();

  const scope = scopeFromFilters(filters);
  const metadata = options?.metadata ?? {};

  const survivingIds: string[] = [];
  const survivingVectors: (readonly number[])[] = [];
  const survivingPayloads: Payload[] = [];
  const survivingItems: MemoryItem[] = [];

  for (let i = 0; i < extracted.length; i += 1) {
    const text = extracted[i]?.text ?? '';
    const vector = vectors[i] ?? [];
    if (vector.length === 0) {
      continue; // embed failed for this row; skip
    }
    const hash = hashFact(text);
    if (inBatchHashes.has(hash)) {
      // Within-batch duplicate (same fact emitted twice by the LLM in one call).
      emitEvent(tracer, 'dedup_skipped', { hash });
      continue;
    }
    inBatchHashes.add(hash);
    const id = randomUUID();
    const now = new Date();
    const payload = buildPayload(text, hash, filters, metadata);
    payload['text_lemmatized'] = lemmatizeForBm25(text).join(' ');
    // v1.1 T2.1 + EC-1 closed: LLM-emitted attributed_to propagates into
    // payload here so the pgvector-store hoist writes it to the column.
    // Pre-v1.1 this line was MISSING — extracted[i].attributed_to was discarded
    // at payload composition (the bug EC-1 documents). T2.1 closes it for new
    // writes; historical rows remain NULL per ADR D2 Consequences.
    const llmAttributedTo = extracted[i]?.attributed_to;
    if (llmAttributedTo !== undefined) {
      payload['attributed_to'] = llmAttributedTo;
    }
    // auto-categorization-write-pipeline T3.1 (supersedes the category-filter
    // operator-only decision, ADR D1). Operator category ALWAYS wins (verbatim,
    // already 1-64-validated at entry). Otherwise, when auto-categorization is
    // enabled, the LLM-emitted per-fact category is trimmed + 1-64-bounded and
    // written FAIL-SOFT (EC-1/EC-2/EC-5): an oversized / empty / whitespace-only
    // value is DROPPED (never throws InvalidScope — that is the operator path).
    if (options?.category !== undefined) {
      payload['category'] = options.category;
    } else if (autoCategorizeEnabled) {
      const autoCategory = boundedAutoCategory(extracted[i]?.category);
      if (autoCategory !== null) {
        payload['category'] = autoCategory;
        emitEvent(tracer, 'category_auto_assigned', {
          source: classifyCategorySource(autoCategory, autoCategorizeTaxonomy),
          fact_count: 1,
        });
      }
    }
    survivingIds.push(id);
    survivingVectors.push(vector);
    survivingPayloads.push(payload);
    survivingItems.push(toMemoryItem(id, text, hash, scope, payload, now));
  }

  if (survivingIds.length === 0) {
    return [];
  }

  // ============================================================
  // Phase 6: batch persist (per-row fallback)
  // ============================================================
  const persistOutcomes = await persistWithFallback(
    deps.vectorStore,
    survivingVectors,
    survivingIds,
    survivingPayloads,
    tracer,
  );
  // principles-alignment-hardening T2.1 — patch surviving items with UPSERT
  // outcomes (confirmationCount + rejectedAsDuplicate) per ADR D1 + D4.
  const patchedItems = patchItemsWithOutcomes(survivingItems, persistOutcomes);
  // Replace the surviving items array in place so downstream history persist /
  // entity link / return path see the patched DTOs.
  survivingItems.length = 0;
  survivingItems.push(...(patchedItems as MemoryItem[]));

  // ============================================================
  // Phase 6.5: batch history persist
  // ============================================================
  if (deps.historyManager !== undefined) {
    const records: HistoryBatchRecord[] = survivingItems.map((item) => ({
      memoryId: item.id,
      previousValue: null,
      newValue: item.text,
      action: 'remember',
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    }));
    try {
      if (deps.historyManager.batchAddHistory !== undefined) {
        await deps.historyManager.batchAddHistory(records);
      } else {
        for (const r of records) {
          await deps.historyManager.addHistory(
            r.memoryId,
            r.previousValue,
            r.newValue,
            r.action,
            r.createdAt,
            r.updatedAt,
          );
        }
      }
      emitEvent(tracer, 'history_persisted', { count: records.length });
    } catch (err: unknown) {
      // T2.3 — surface history persist failure instead of silently swallowing.
      // Still non-fatal per the upstream pattern (history failure must not block write),
      // but now observable via OTel + stderr.
      const msg = err instanceof Error ? err.message : String(err);
      emitEvent(tracer, 'history_persist_failed', { error: msg });
      // eslint-disable-next-line no-console
      console.warn(`[themory] history persist failed: ${msg}`);
    }
  }

  // ============================================================
  // EG-5: normalize entity/relation LABELS to the input language BEFORE persist.
  // The EG-4 fact guard fixes memory[].text; the labels (entities[] names +
  // relations[] verbs) still drift (live-test 2026-06-23). Always-on when the input
  // language was detected + labels exist (detect-gating is unreliable for mixed short
  // labels — see label-language.ts). FAIL-SOFT: never drops a node/edge, never fails
  // remember(); runs before linkEntities so the PERSISTED nodes/edges + their dedup
  // keys are in the input language (Princípio 2).
  // ============================================================
  if (detectedLanguage !== null && (llmEntities !== undefined || relations !== undefined)) {
    try {
      const labelFix = await correctEntityRelationLanguage(deps.llm, llmEntities, relations, detectedLanguage);
      llmEntities = labelFix.entities;
      relations = labelFix.relations;
      if (labelFix.corrected > 0) {
        emitEvent(tracer, 'extraction_label_language_mismatch', {
          input_language: detectedLanguage.iso6391,
          label_count: labelFix.labelCount,
          corrected: labelFix.corrected,
        });
      }
    } catch {
      // fail-soft: label correction must NEVER affect remember().
    }
  }

  // ============================================================
  // Phase 7: entity + relation linking (slice1 T3.1 + slice2 T2.2) — FAIL-SOFT.
  // Shared helper in entity-linking.ts; passes the LLM `relations` so edges link
  // after nodes. The infer:false fast-path calls linkEntities WITHOUT relations.
  // ============================================================
  await linkEntities(survivingItems, filters, deps, tracer, relations, llmEntities);

  // Phase 8: save messages — deferred to v0.2 (historyManager.saveMessages optional)

  return survivingItems;
}
