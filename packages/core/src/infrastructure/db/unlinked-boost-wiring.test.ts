/**
 * #242 — the unlinked-candidate boost is on by default, so a plain recall and one with
 * `entityBoostUnlinked: true` rank the same way and share the recall cache. Turning it off with
 * `entityBoostUnlinked: false` bypasses the cache: the key does not encode the option, so a hit
 * would serve the default ranking and a miss would store the other ranking under a key a plain
 * recall also reads.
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
  test('turning the option off bypasses the recall cache', async () => {
    const cache = makeSpyCache();
    const memory = await createLocalMemory({
      vectorStore: new InMemoryVectorStore(),
      embedder: makeEmbedder(),
      llm: makeLlm(),
      recallCache: cache,
    });
    await memory.user('priya').remember('Priya adopted a guinea pig');

    await memory.user('priya').recall('What pet did Priya adopt?', { entityBoostUnlinked: false });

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

  test('turning the option on explicitly reads the cache like a plain recall', async () => {
    const cache = makeSpyCache();
    const memory = await createLocalMemory({
      vectorStore: new InMemoryVectorStore(),
      embedder: makeEmbedder(),
      llm: makeLlm(),
      recallCache: cache,
    });
    await memory.user('priya').remember('Priya adopted a guinea pig');

    await memory.user('priya').recall('What pet did Priya adopt?', { entityBoostUnlinked: true });

    expect(cache.getCalls).toBe(1);
  });
});
