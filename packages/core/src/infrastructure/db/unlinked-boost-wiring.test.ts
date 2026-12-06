/**
 * #242 — `recall({ entityBoostUnlinked })` through `createLocalMemory` bypasses the recall cache:
 * the cache key does not encode the option, so a hit would serve the plain ranking and a miss
 * would store the changed ranking under a key a plain recall also reads.
 */
import { describe, expect, test, vi } from 'vitest';

import { MAX_EMBEDDING_DIM } from '../../domain/constants.js';
import type { Embedder } from '../../domain/dip/embedder.js';
import type { LLM } from '../../domain/dip/llm.js';
import type { RecallCacheStore } from '../../domain/dip/recall-cache-store.js';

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

function makeSpyCache(): RecallCacheStore & { getCalls: number; setCalls: number } {
  const cache = {
    getCalls: 0,
    setCalls: 0,
    async get() {
      cache.getCalls += 1;
      return undefined;
    },
    async set() {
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

describe('recall({ entityBoostUnlinked }) wiring (#242)', () => {
  test('the option bypasses the recall cache', async () => {
    const cache = makeSpyCache();
    const memory = await createLocalMemory({
      vectorStore: new InMemoryVectorStore(),
      embedder: makeEmbedder(),
      llm: makeLlm(),
      recallCache: cache,
    });
    await memory.user('priya').remember('Priya adopted a guinea pig');

    await memory.user('priya').recall('What pet did Priya adopt?', { entityBoostUnlinked: true });

    expect(cache.getCalls).toBe(0);
    expect(cache.setCalls).toBe(0);
  });

  test('a plain recall still reads the cache', async () => {
    const cache = makeSpyCache();
    const memory = await createLocalMemory({
      vectorStore: new InMemoryVectorStore(),
      embedder: makeEmbedder(),
      llm: makeLlm(),
      recallCache: cache,
    });
    await memory.user('priya').remember('Priya adopted a guinea pig');

    await memory.user('priya').recall('What pet did Priya adopt?');

    expect(cache.getCalls).toBe(1);
  });
});
