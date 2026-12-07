/**
 * The world remark check on the write path (#311), an experiment kept off by default: with
 * `worldRemarkCheck`, the facts a write is about to store go through one more call, and those it
 * names as remarks about the world are not stored. Without it the write makes no such call.
 */
import { describe, expect, test, vi } from 'vitest';

import { MAX_EMBEDDING_DIM } from './constants.js';
import type { Embedder } from './dip/embedder.js';
import type { LLM } from './dip/llm.js';
import type { Message } from './message.js';
import { runExtractionPipeline } from './extraction/pipeline.js';
import { WORLD_REMARK_CHECK_PROMPT } from './extraction/world-remark-check.js';
import { createLocalMemory } from '../infrastructure/db/factory.js';
import { InMemoryVectorStore } from '../infrastructure/db/in-memory-store.js';

const unit = (): number[] => new Array<number>(MAX_EMBEDDING_DIM).fill(0).map((_, i) => (i === 0 ? 1 : 0));
const embedder: Embedder = {
  embed: vi.fn(async () => unit()),
  embedBatch: vi.fn(async (texts: readonly string[]) => texts.map(() => unit())),
};
const said = 'I have worked as a nurse for ten years, and it is amazing how much medicine has changed.';
const isCheck = (messages: readonly Message[]): boolean => messages[0]?.content === WORLD_REMARK_CHECK_PROMPT;

/** Extracts two facts; the world remark check, when asked, names the second. */
function llmWith(): { llm: LLM; checks: () => number } {
  let checks = 0;
  const llm: LLM = {
    generateResponse: vi.fn(async (messages: readonly Message[]) => {
      if (isCheck(messages)) {
        checks += 1;
        return { facts: [{ n: 1, kind: 'life', person: 'works as a nurse' }, { n: 2, kind: 'remark', person: '' }] };
      }
      return {
        memory: [
          { id: '0', text: 'user has worked as a nurse for ten years', evidence: { kind: 'stated', durability: 'durable', source_quote: 'I have worked as a nurse for ten years' } },
          { id: '1', text: 'user observes that medicine has changed a lot', evidence: { kind: 'stated', durability: 'durable', source_quote: 'it is amazing how much medicine has changed' } },
        ],
      };
    }),
    generateChat: vi.fn(async () => ({ role: 'assistant' as const, content: '' })),
  };
  return { llm, checks: () => checks };
}

describe('runExtractionPipeline world remark check', () => {
  test('is off by default: no check call, and both facts are stored', async () => {
    const { llm, checks } = llmWith();
    const items = await runExtractionPipeline([{ role: 'user', content: said }], { user_id: 'nora' },
      { vectorStore: new InMemoryVectorStore(), embedder, llm });
    expect(checks()).toBe(0);
    expect(items.map((item) => item.text)).toEqual(['user has worked as a nurse for ten years', 'user observes that medicine has changed a lot']);
  });

  test('when on, a fact the check names as a remark about the world is not stored', async () => {
    const { llm, checks } = llmWith();
    const items = await runExtractionPipeline([{ role: 'user', content: said }], { user_id: 'nora' },
      { vectorStore: new InMemoryVectorStore(), embedder, llm, worldRemarkCheck: true });
    expect(checks()).toBe(1);
    expect(items.map((item) => item.text)).toEqual(['user has worked as a nurse for ten years']);
  });

  test('createLocalMemory passes the option to the write path, and leaves it off when not given', async () => {
    const on = llmWith();
    const withCheck = await createLocalMemory({ vectorStore: new InMemoryVectorStore(), embedder, llm: on.llm, entityBoost: false, worldRemarkCheck: true });
    const off = llmWith();
    const withoutCheck = await createLocalMemory({ vectorStore: new InMemoryVectorStore(), embedder, llm: off.llm, entityBoost: false });
    try {
      expect((await withCheck.user('nora').remember(said)).map((item) => item.text)).toEqual(['user has worked as a nurse for ten years']);
      expect(await withoutCheck.user('nora').remember(said)).toHaveLength(2);
      expect(on.checks()).toBe(1);
      expect(off.checks()).toBe(0);
    } finally {
      await withCheck.dispose();
      await withoutCheck.dispose();
    }
  });
});
