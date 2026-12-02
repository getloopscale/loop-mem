/**
 * #338 — `recall({ partitionByPerson })` through `createLocalMemory`: the option bypasses the
 * recall cache (its key does not encode the option, so a hit would serve a plain top-K and a
 * miss would store a partitioned one under a partition-blind key), reaches the configured
 * entity store, and fails loud when the entity graph is turned off.
 */
import { describe, expect, test, vi } from 'vitest';

import { MAX_EMBEDDING_DIM } from '../../domain/constants.js';
import type { Embedder } from '../../domain/dip/embedder.js';
import type { LLM } from '../../domain/dip/llm.js';
import type { CachedResult, RecallCacheStore } from '../../domain/dip/recall-cache-store.js';
import type { MemoryItemWithScore } from '../../domain/memory-item.js';
import type { Scope } from '../../domain/scope.js';
import type { MemoryEntityStore } from '../../domain/dip/memory-entity-store.js';
import { PersonPartitionNotConfigured } from '../../domain/errors.js';

import { InMemoryVectorStore } from './in-memory-store.js';
import { createLocalMemory } from './index.js';

const validVector = (): readonly number[] =>
  new Array<number>(MAX_EMBEDDING_DIM).fill(0).map((_, i) => (i === 0 ? 0.1 : 0));

const makeEmbedder = (): Embedder => ({
  embed: vi.fn(async () => validVector()),
  embedBatch: vi.fn(async (texts: readonly string[]) => texts.map(() => validVector())),
});

const makeLlm = (): LLM => ({
  generateResponse: vi.fn(async () => ({ memory: [{ id: '0', text: 'fact' }] })),
  generateChat: vi.fn(async () => ({ role: 'assistant' as const, content: '' })),
});

interface SpyCache extends RecallCacheStore {
  getCalls: number;
  setCalls: number;
}

function makeSpyCache(seed?: CachedResult): SpyCache {
  const cache: SpyCache = {
    getCalls: 0,
    setCalls: 0,
    async get(_embedding: readonly number[], _scope: Scope) {
      cache.getCalls += 1;
      return seed;
    },
    async set(
      _embedding: readonly number[],
      _scope: Scope,
      _results: readonly MemoryItemWithScore[],
      _ttlSeconds: number,
    ) {
      cache.setCalls += 1;
    },
    async invalidateScope() {
      return 1;
    },
    async clearExpired() {
      return 0;
    },
  };
  return cache;
}

/** An entity store whose read side names one person; writes are inert. */
function makeEntityStore(): MemoryEntityStore & { namedCalls: number } {
  const store = {
    namedCalls: 0,
    upsertAndLink: async () => undefined,
    list: async () => [],
    supersedeEntity: async () => false,
    forgetEntity: async () => ({ entitiesRemoved: 0, linksRemoved: 0, edgesRemoved: 0 }),
    linkedKeysForMemories: async () => new Map<string, readonly string[]>(),
    namedPeople: async () => {
      store.namedCalls += 1;
      return ['philippa'];
    },
  };
  return store;
}

describe('recall({ partitionByPerson }) wiring (#338)', () => {
  test('the partition bypasses the recall cache', async () => {
    const cache = makeSpyCache();
    const memory = await createLocalMemory({
      vectorStore: new InMemoryVectorStore(),
      embedder: makeEmbedder(),
      llm: makeLlm(),
      recallCache: cache,
      memoryEntityStore: makeEntityStore(),
    });
    await memory.user('alice').remember('My dentist is Dr. Whitcombe');

    await memory.user('alice').recall('my dentist and the dentist of Philippa', { partitionByPerson: true });

    expect(cache.getCalls).toBe(0);
    expect(cache.setCalls).toBe(0);
  });

  test('the partition reads the configured entity store', async () => {
    const store = makeEntityStore();
    const memory = await createLocalMemory({
      vectorStore: new InMemoryVectorStore(),
      embedder: makeEmbedder(),
      llm: makeLlm(),
      memoryEntityStore: store,
    });
    await memory.user('alice').remember('My dentist is Dr. Whitcombe');

    await memory.user('alice').recall('my dentist and the dentist of Philippa', { partitionByPerson: true });

    expect(store.namedCalls).toBe(1);
  });

  test('entityBoost false makes the partition throw PersonPartitionNotConfigured', async () => {
    const memory = await createLocalMemory({
      vectorStore: new InMemoryVectorStore(),
      embedder: makeEmbedder(),
      llm: makeLlm(),
      memoryEntityStore: makeEntityStore(),
      entityBoost: false,
    });

    await expect(memory.user('alice').recall('Philippa', { partitionByPerson: true })).rejects.toThrow(
      PersonPartitionNotConfigured,
    );
  });
});
