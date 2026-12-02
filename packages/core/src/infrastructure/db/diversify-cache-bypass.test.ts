/**
 * #342 — recall({ diversify }) MUST bypass the recall cache. The cache key is the scope plus the
 * query embedding and does not encode `diversify`, so a hit would serve a plain ranking to a
 * diversified request and a miss would store the MMR order under a key a plain recall hits.
 */
import { describe, expect, test, vi } from 'vitest';

import { MAX_EMBEDDING_DIM } from '../../domain/constants.js';
import type { Embedder } from '../../domain/dip/embedder.js';
import type { LLM } from '../../domain/dip/llm.js';
import type { CachedResult, RecallCacheStore } from '../../domain/dip/recall-cache-store.js';
import type { MemoryItemWithScore } from '../../domain/memory-item.js';
import type { Scope } from '../../domain/scope.js';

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

describe('diversify bypasses the recall cache (#342)', () => {
  test('a diversified recall neither reads nor writes the cache', async () => {
    const cache = makeSpyCache();
    const memory = await createLocalMemory({
      vectorStore: new InMemoryVectorStore(),
      embedder: makeEmbedder(),
      llm: makeLlm(),
      recallCache: cache,
    });

    await memory.user('alice').recall('coffee', { diversify: { lambda: 0.5 } });

    expect(cache.getCalls).toBe(0);
    expect(cache.setCalls).toBe(0);
  });

  test('a plain recall still uses the cache', async () => {
    const cache = makeSpyCache();
    const memory = await createLocalMemory({
      vectorStore: new InMemoryVectorStore(),
      embedder: makeEmbedder(),
      llm: makeLlm(),
      recallCache: cache,
    });

    await memory.user('alice').recall('coffee');

    expect(cache.getCalls).toBe(1);
  });
});
