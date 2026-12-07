/**
 * #242 — `RecallOptions.entityBoostUnlinked` through the recall pipeline, with stubbed stores. A
 * precise fact that has no entity link at all ranks below generic facts linked to the person the
 * question names, because only the linked ones get the entity boost. With the option, the missing
 * link counts as unknown instead of as a mismatch, and the semantic order decides.
 */
import { describe, expect, test } from 'vitest';

import type { Embedder } from '../dip/embedder.js';
import type { VectorStore, VectorStoreResult } from '../dip/vector-store.js';
import type { Filters } from '../scope.js';

import { runRetrievalPipeline, type RetrievalDeps } from './pipeline.js';

const embedder: Embedder = {
  embed: async () => [0.1, 0.2, 0.3],
  embedBatch: async (texts: readonly string[]) => texts.map(() => [0.1, 0.2, 0.3]),
};

const FILTERS: Filters = { user_id: 'priya_scope' };
const QUESTION = 'What pet did Priya adopt last spring?';
const GENERIC = ['g1', 'g2', 'g3', 'g4', 'g5', 'g6'];

const RESULTS: VectorStoreResult[] = [
  { id: 'precise', score: 0.62, payload: { text: 'A guinea pig named Oscar was adopted last spring' } },
  ...GENERIC.map((id, i) => ({ id, score: 0.5 - i * 0.01, payload: { text: `Priya generic fact ${id}` } })),
  { id: 'other', score: 0.55, payload: { text: 'Tomasz adopted a parrot' } },
];

const vectorStore = {
  search: async () => RESULTS,
  keywordSearch: async () => [],
} as unknown as VectorStore;

const entityBoostStore: NonNullable<RetrievalDeps['entityBoostStore']> = {
  linkedKeysForMemories: async () =>
    new Map<string, readonly string[]>([...GENERIC.map((id) => [id, ['priya']] as const), ['other', ['tomasz']]]),
};

describe('runRetrievalPipeline with entityBoostUnlinked (#242)', () => {
  test('with the option turned off the unlinked precise fact ranks below every linked generic fact', async () => {
    const deps: RetrievalDeps = { vectorStore, embedder, entityBoostStore };

    const out = await runRetrievalPipeline(QUESTION, FILTERS, deps, { topK: 5, entityBoostUnlinked: false });

    expect(out.map((m) => m.id)).toEqual(['g1', 'g2', 'g3', 'g4', 'g5']);
  });

  test('by default the unlinked precise fact ranks first', async () => {
    const deps: RetrievalDeps = { vectorStore, embedder, entityBoostStore };

    const out = await runRetrievalPipeline(QUESTION, FILTERS, deps, { topK: 5 });

    expect(out[0]?.id).toBe('precise');
  });

  test('with the option the unlinked precise fact ranks first', async () => {
    const deps: RetrievalDeps = { vectorStore, embedder, entityBoostStore };

    const out = await runRetrievalPipeline(QUESTION, FILTERS, deps, { topK: 5, entityBoostUnlinked: true });

    expect(out[0]?.id).toBe('precise');
  });

  test('with the option a fact linked only to a person the question does not name stays unboosted', async () => {
    const deps: RetrievalDeps = { vectorStore, embedder, entityBoostStore };

    const out = await runRetrievalPipeline(QUESTION, FILTERS, deps, { topK: 8, entityBoostUnlinked: true });

    expect(out.map((m) => m.id).at(-1)).toBe('other');
  });

  test('with no entity store the option changes nothing', async () => {
    const deps: RetrievalDeps = { vectorStore, embedder };

    const plain = await runRetrievalPipeline(QUESTION, FILTERS, deps, { topK: 8, entityBoostUnlinked: false });
    const withOption = await runRetrievalPipeline(QUESTION, FILTERS, deps, { topK: 8, entityBoostUnlinked: true });

    expect(withOption.map((m) => m.id)).toEqual(plain.map((m) => m.id));
  });
});
