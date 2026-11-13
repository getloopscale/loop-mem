/**
 * M24 T3.2 (#145) — reflect draft persistence with per-draft provenance
 * quarantine.
 *
 * Extracted from `reflect-orchestrator.ts` (keeping it under the 300-LoC budget).
 * The old path called `validateProvenance`, which THROWS on the first bad draft
 * and aborts the whole reflect — the M23 bench hit this twice. Per Rule 8
 * (recoverable vs unrecoverable), one hallucinated `derivedFrom` id must not
 * discard the otherwise-good drafts: skip it (emit `reflection_draft_quarantined`
 * + a counter, Princípio 3) and persist the valid drafts.
 */
import { metrics, type Counter, type Tracer } from '@opentelemetry/api';

import type { Embedder } from '../../domain/dip/embedder.js';
import type { VectorStoreResult } from '../../domain/dip/vector-store.js';
import { DerivedMemorySourcesUnavailableError } from '../../domain/errors.js';
import { emitEvent } from '../../domain/memory-event.js';
import { evidenceFromPayload } from '../../domain/memory-evidence.js';
import type { MemoryItem } from '../../domain/memory-item.js';
import { isDraftProvenanceValid } from '../../domain/reflection/provenance.js';
import type { DerivedMemoryDraft } from '../../domain/reflection/types.js';
import type { Scope } from '../../domain/scope.js';

/** The store surface reflect draft-persistence consumes. */
export interface VectorStoreWithDerivedInsert {
  get?(memoryId: string): Promise<VectorStoreResult | null>;
  insertDerivedMemory(args: {
    text: string;
    hash: string;
    embedding: readonly number[];
    derivedFrom: readonly string[];
    attributedTo?: string;
    scope: {
      workspaceId?: string | null;
      userId?: string | null;
      sessionId?: string | null;
      agentId?: string | null;
    };
  }): Promise<string>;
}

interface CounterTuple {
  readonly userId: string | null;
  readonly sessionId: string | null;
  readonly agentId: string | null;
}

const QUARANTINE_COUNTER = 'loopscale.memory.reflection.draft_quarantined';
let quarantineCounter: Counter | undefined;
function getQuarantineCounter(): Counter {
  quarantineCounter ??= metrics.getMeter('loopmem').createCounter(QUARANTINE_COUNTER);
  return quarantineCounter;
}

/**
 * Embed + persist every provenance-valid draft; quarantine the invalid ones.
 * Returns the persisted items plus the quarantine count. Never throws on a bad
 * draft — an all-invalid batch simply persists nothing (caller returns a
 * no-consolidation result).
 */
export async function persistDraftsWithQuarantine(args: {
  readonly drafts: readonly DerivedMemoryDraft[];
  readonly sourceIds: readonly string[];
  readonly sourceMemories: readonly MemoryItem[];
  readonly embedder: Embedder;
  readonly store: VectorStoreWithDerivedInsert;
  readonly scope: Scope;
  readonly counterTuple: CounterTuple;
  readonly workspaceId: string | null;
  readonly tracer: Tracer | undefined;
}): Promise<{ readonly persisted: MemoryItem[]; readonly quarantined: number }> {
  const { drafts, sourceIds, sourceMemories, embedder, store, scope, counterTuple, workspaceId, tracer } = args;
  const sourceById = new Map(sourceMemories.map((memory) => [memory.id, memory]));
  const persisted: MemoryItem[] = [];
  let quarantined = 0;

  for (let i = 0; i < drafts.length; i += 1) {
    const draft = drafts[i];
    if (draft === undefined) {
      continue;
    }
    if (!isDraftProvenanceValid(draft, sourceIds)) {
      quarantined += 1;
      getQuarantineCounter().add(1);
      emitEvent(tracer, 'reflection_draft_quarantined', {
        scope_tier: scope.kind,
        draft_index: i,
      });
      continue;
    }
    const embedding = await embedder.embed(draft.text);
    const hash = `derived-${String(Date.now())}-${String(Math.random()).slice(2, 8)}`;
    const citedSources = draft.derivedFrom.map((sourceId) => sourceById.get(sourceId));
    const sourceAttributions = citedSources.map((source) => source?.attributedTo);
    const attributedTo = sourceAttributions[0];
    const hasUniformAttribution =
      attributedTo !== undefined &&
      sourceAttributions.every((sourceAttribution) => sourceAttribution === attributedTo);
    let id: string;
    try {
      id = await store.insertDerivedMemory({
        text: draft.text,
        hash,
        embedding,
        derivedFrom: draft.derivedFrom,
        ...(hasUniformAttribution ? { attributedTo } : {}),
        // The reflection-derived row stays in the SAME workspace as its sources.
        scope: { ...counterTuple, workspaceId },
      });
    } catch (err) {
      // The source set is revalidated transactionally by the store. A concurrent
      // supersession/expiry after the LLM read is a per-draft race: quarantine
      // this derived statement, keep processing independent drafts, and surface
      // the decision. Database, embedding and unknown errors still fail loudly.
      if (!(err instanceof DerivedMemorySourcesUnavailableError)) {
        throw err;
      }
      quarantined += 1;
      getQuarantineCounter().add(1);
      emitEvent(tracer, 'reflection_draft_quarantined', {
        scope_tier: scope.kind,
        draft_index: i,
        reason: 'source_unavailable',
      });
      continue;
    }
    const row = await store.get?.(id);
    const metadata = row?.payload ?? { kind: 'derived' };
    const persistedAttribution = metadata['attributed_to'];
    persisted.push({
      id,
      text: draft.text,
      hash,
      scope,
      metadata,
      ...(typeof persistedAttribution === 'string'
        ? { attributedTo: persistedAttribution }
        : {}),
      evidence: { kind: 'inferred' },
      createdAt: new Date(),
      updatedAt: new Date(),
      tValid: new Date(),
      tInvalid: null,
      ...evidenceFromPayload(metadata),
    });
  }

  return { persisted, quarantined };
}
