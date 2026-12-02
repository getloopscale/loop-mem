/**
 * Unit tests for the opt-in person partition stage of the recall pipeline (#338), with stubbed
 * stores: the stage keeps the speaker's fact a both-people question needs, fails loud when it is
 * asked for without an entity store, refuses to combine with another post-threshold rerank, and
 * over-fetches the pool the rule was measured on.
 */
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { describe, expect, test } from 'vitest';

import type { Embedder } from '../dip/embedder.js';
import type { VectorStore, VectorStoreResult } from '../dip/vector-store.js';
import { PersonPartitionNotConfigured, RerankerConflict } from '../errors.js';
import type { Filters } from '../scope.js';

import { runRetrievalPipeline, type RetrievalDeps } from './pipeline.js';

const embedder: Embedder = {
  embed: async () => [0.1, 0.2, 0.3],
  embedBatch: async (texts: readonly string[]) => texts.map(() => [0.1, 0.2, 0.3]),
};

const FILTERS: Filters = { user_id: 'u1' };
const QUESTION = 'What is my dentist, and what is the dentist of my aunt Philippa?';

/** Six facts about Philippa outrank the speaker's own dentist line. */
const RESULTS: VectorStoreResult[] = [
  ...['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((id, i) => ({ id, score: 0.8 - i * 0.01, payload: { text: `Philippa fact ${id}` } })),
  { id: 'own', score: 0.6, payload: { text: 'My dentist is Dr. Whitcombe' } },
];

function storeReturning(results: readonly VectorStoreResult[], limits: number[] = []): VectorStore {
  return {
    search: async (_vector: readonly number[], limit: number) => {
      limits.push(limit);
      return results;
    },
    keywordSearch: async () => [],
  } as unknown as VectorStore;
}

const partitionStore: NonNullable<RetrievalDeps['personPartitionStore']> = {
  namedPeople: async () => ['philippa'],
  linkedKeysForMemories: async () =>
    new Map(['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((id) => [id, ['philippa']] as const)),
};

describe('runRetrievalPipeline with partitionByPerson (#338)', () => {
  test('a both-people question keeps the speaker fact that ranks below top-K', async () => {
    const deps: RetrievalDeps = { vectorStore: storeReturning(RESULTS), embedder, personPartitionStore: partitionStore };

    const out = await runRetrievalPipeline(QUESTION, FILTERS, deps, { topK: 5, partitionByPerson: true });

    expect(out.map((m) => m.id)).toContain('own');
    expect(out).toHaveLength(5);
  });

  test('without the option the plain top-K is returned', async () => {
    const deps: RetrievalDeps = { vectorStore: storeReturning(RESULTS), embedder, personPartitionStore: partitionStore };

    const out = await runRetrievalPipeline(QUESTION, FILTERS, deps, { topK: 5 });

    expect(out.map((m) => m.id)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
  });

  test('asking for the partition without an entity store throws PersonPartitionNotConfigured', async () => {
    const deps: RetrievalDeps = { vectorStore: storeReturning(RESULTS), embedder };

    await expect(runRetrievalPipeline(QUESTION, FILTERS, deps, { topK: 5, partitionByPerson: true })).rejects.toThrow(
      PersonPartitionNotConfigured,
    );
  });

  test('combining the partition with diversify throws RerankerConflict', async () => {
    const deps: RetrievalDeps = { vectorStore: storeReturning(RESULTS), embedder, personPartitionStore: partitionStore };

    await expect(
      runRetrievalPipeline(QUESTION, FILTERS, deps, { topK: 5, partitionByPerson: true, diversify: { lambda: 0.5 } }),
    ).rejects.toThrow(RerankerConflict);
  });

  test('a partitioned recall emits recall_partitioned with its group count', async () => {
    const exporter = new InMemorySpanExporter();
    const tracer = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }).getTracer('test');
    const deps: RetrievalDeps = { vectorStore: storeReturning(RESULTS), embedder, personPartitionStore: partitionStore, tracer };

    await runRetrievalPipeline(QUESTION, FILTERS, deps, { topK: 5, partitionByPerson: true });

    const span = exporter.getFinishedSpans().find((s) => s.name === 'recall_partitioned');
    expect(span?.attributes['groups']).toBe(2);
  });

  test('the partition over-fetches the 60-member pool it was measured on', async () => {
    const limits: number[] = [];
    const deps: RetrievalDeps = { vectorStore: storeReturning(RESULTS, limits), embedder, personPartitionStore: partitionStore };

    await runRetrievalPipeline(QUESTION, FILTERS, deps, { topK: 5, partitionByPerson: true });

    expect(limits).toEqual([240]);
  });
});
