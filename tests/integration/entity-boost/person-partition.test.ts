/**
 * #338 — the person partition through the public recall API on real Postgres + pgvector: a
 * both-people question keeps the speaker's own fact, which the plain top-K drops under six facts
 * about the named relative. Rows are seeded directly so the test does not depend on an LLM.
 */
import { randomUUID } from 'node:crypto';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createLocalMemory, PgMemoryEntityStore, PgvectorStore } from 'loopmem';
import type { Memory } from 'loopmem';
import { DeterministicStubEmbedder } from 'loopmem/embedders/stub';

import { createIsolatedDb, type IsolatedDb } from '../_helpers/isolated-db.js';

const USER = 'u-person-partition';
const WORKSPACE = 'default';
const QUESTION = 'What is my dentist, and what is the dentist of my aunt Philippa?';

let db: IsolatedDb;
let scopedPool: pg.Pool;
let memory: Memory;
let ownId = '';

async function seed(text: string, vec: readonly number[]): Promise<string> {
  const id = randomUUID();
  await scopedPool.query(
    `INSERT INTO memories (id, workspace_id, user_id, text, hash, embedding, payload)
     VALUES ($1, $2, $3, $4, $5, $6::vector, '{}'::jsonb)`,
    [id, WORKSPACE, USER, text, randomUUID(), `[${vec.join(',')}]`],
  );
  return id;
}

beforeAll(async () => {
  const embedder = new DeterministicStubEmbedder();
  const qv = [...(await embedder.embed(QUESTION))];
  const dim = qv.length;
  db = await createIsolatedDb({ embeddingDim: dim });
  scopedPool = db.poolPinnedTo(WORKSPACE);
  memory = await createLocalMemory({
    vectorStore: new PgvectorStore(scopedPool, { embeddingDim: dim }),
    embedder,
    memoryEntityStore: new PgMemoryEntityStore(scopedPool),
  });

  // A vector at cosine g to the question (Gram-Schmidt against a non-parallel direction).
  const dot = (a: readonly number[], b: readonly number[]): number => a.reduce((s, x, i) => s + x * (b[i] as number), 0);
  const aux = qv.map((x, i) => (i === 0 ? x + 1 : x));
  const proj = dot(aux, qv) / dot(qv, qv);
  const orth = aux.map((x, i) => x - proj * (qv[i] as number));
  const qNorm = Math.sqrt(dot(qv, qv));
  const oNorm = Math.sqrt(dot(orth, orth));
  const at = (g: number): number[] => qv.map((x, i) => g * (x / qNorm) + Math.sqrt(1 - g * g) * ((orth[i] as number) / oNorm));

  const { rows } = await scopedPool.query<{ id: string }>(
    `INSERT INTO entities (id, workspace_id, user_id, name, embedding, payload, type, normalized_key)
     VALUES ($1, $2, $3, 'Philippa', $4::vector, '{}'::jsonb, 'PERSON', 'philippa') RETURNING id`,
    [randomUUID(), WORKSPACE, USER, `[${Array(dim).fill(0).join(',')}]`],
  );
  const philippa = rows[0]?.id;
  for (const fact of ['dentist is Dr. Adeyemi', 'lives in Antofagasta', 'studied architecture', 'drinks hibiscus tea', 'trains at Forca Viva', 'drives a Micra']) {
    const id = await seed(`user's aunt Philippa ${fact}`, at(0.9));
    await scopedPool.query('INSERT INTO memory_entities (memory_id, entity_id) VALUES ($1, $2)', [id, philippa]);
  }
  ownId = await seed("user's dentist is Dr. Whitcombe", at(0.6));
}, 300_000);

afterAll(async () => {
  await db?.dropDb();
});

describe('person partition through the public recall API (#338)', () => {
  test('the plain top-5 drops the speaker fact', async () => {
    const ids = (await memory.user(USER).recall(QUESTION, { topK: 5 })).map((r) => r.id);

    expect(ids).not.toContain(ownId);
  });

  test('the partitioned top-5 keeps the speaker fact', async () => {
    const ids = (await memory.user(USER).recall(QUESTION, { topK: 5, partitionByPerson: true })).map((r) => r.id);

    expect(ids).toContain(ownId);
    expect(ids).toHaveLength(5);
  });
});
