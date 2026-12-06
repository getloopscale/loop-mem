/**
 * #338 — the opt-in person partition stage (`RecallOptions.partitionByPerson`). Reads which
 * people the query names and which of them each pool member is linked to, then reshapes top-K
 * with {@link selectByPerson}. The selection rule and its constants live in `person-partition.ts`.
 */
import type { Tracer } from '@opentelemetry/api';

import { emitEvent } from '../../memory-event.js';
import type { Filters } from '../../scope.js';
import { selectByPerson } from '../person-partition.js';
import type { RetrievalDeps } from '../retrieval-deps.js';

import type { Candidate, ScoredRow } from './threshold-filter.js';

/** The pool the rule was measured on: `max(topK * 4, 60)` composite-ordered candidates. */
export function partitionPoolSize(topK: number): number {
  return Math.max(topK * 4, 60);
}

/**
 * @param scored - threshold survivors in composite order.
 * @param candidates - the assembled candidates, for each member's cosine to the query.
 * @returns the selected rows, in composite order, at most `topK`.
 */
export async function applyPersonPartitionStage(
  query: string,
  scored: readonly ScoredRow[],
  candidates: ReadonlyMap<string, Candidate>,
  filters: Filters,
  store: NonNullable<RetrievalDeps['personPartitionStore']>,
  topK: number,
  tracer: Tracer | undefined,
): Promise<readonly ScoredRow[]> {
  const pool = scored.slice(0, partitionPoolSize(topK));
  const named = await store.namedPeople({ text: query, filters });
  // No named person means at most the speaker group: the plain top-K, with no link lookup.
  const linkedKeys =
    named.length === 0
      ? new Map<string, readonly string[]>()
      : await store.linkedKeysForMemories({ memoryIds: pool.map((row) => row.id), filters });
  const { ids, groups } = selectByPerson({
    question: query,
    ranked: pool.map((row) => ({ id: row.id, semantic: candidates.get(row.id)?.semantic ?? 0 })),
    named,
    linkedKeys,
    topK,
  });
  emitEvent(tracer, 'recall_partitioned', { groups, pool_size: pool.length });
  const keep = new Set(ids);
  return pool.filter((row) => keep.has(row.id));
}
