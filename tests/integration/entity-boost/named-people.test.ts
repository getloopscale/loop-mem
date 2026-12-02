/**
 * #338 — `namedPeople` against real Postgres + pgvector: the read the person partition uses to
 * learn which people a recall query names. Proves the type filter, the word rule, the speaker
 * tokens, superseded entities and the scope predicate on real rows.
 */
import { randomUUID } from 'node:crypto';

import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { PgMemoryEntityStore } from 'loopmem';

import { createIsolatedDb, type IsolatedDb } from '../_helpers/isolated-db.js';

const WORKSPACE = 'default';

let db: IsolatedDb;
let scopedPool: pg.Pool;
let store: PgMemoryEntityStore;

/** Seeds one entity row and returns its id. */
async function seedEntity(
  pool: pg.Pool,
  opts: { type: string; normalizedKey: string; userId: string; workspaceId?: string; supersededBy?: string },
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO entities (id, workspace_id, name, embedding, payload, type, normalized_key, user_id, superseded_by)
     VALUES ($1, $2, $3, $4::vector, '{}'::jsonb, $5, $6, $7, $8)`,
    [
      id,
      opts.workspaceId ?? WORKSPACE,
      opts.normalizedKey.replace(/_/g, ' '),
      `[${Array(384).fill(0).join(',')}]`,
      opts.type,
      opts.normalizedKey,
      opts.userId,
      opts.supersededBy ?? null,
    ],
  );
  return id;
}

beforeAll(async () => {
  db = await createIsolatedDb({ embeddingDim: 384 });
  scopedPool = db.poolPinnedTo(WORKSPACE);
  store = new PgMemoryEntityStore(scopedPool);
}, 180_000);

afterAll(async () => {
  await db?.dropDb();
});

describe('namedPeople', () => {
  test('returns a person the text names', async () => {
    const userId = randomUUID();
    await seedEntity(scopedPool, { type: 'PERSON', normalizedKey: 'philippa', userId });

    const named = await store.namedPeople({ text: 'What is the dentist of my aunt Philippa?', filters: { user_id: userId } });

    expect(named).toEqual(['philippa']);
  });

  test('ignores a named entity that is not a person', async () => {
    const userId = randomUUID();
    await seedEntity(scopedPool, { type: 'ORG', normalizedKey: 'beacon_fibre', userId });

    const named = await store.namedPeople({ text: 'Is Beacon Fibre my provider?', filters: { user_id: userId } });

    expect(named).toEqual([]);
  });

  test('matches whole words only', async () => {
    const userId = randomUUID();
    await seedEntity(scopedPool, { type: 'PERSON', normalizedKey: 'ana', userId });

    const named = await store.namedPeople({ text: 'Where does Mariana live?', filters: { user_id: userId } });

    expect(named).toEqual([]);
  });

  test('never returns the speaker token', async () => {
    const userId = randomUUID();
    await seedEntity(scopedPool, { type: 'PERSON', normalizedKey: 'user', userId });

    const named = await store.namedPeople({ text: 'What does the user drive?', filters: { user_id: userId } });

    expect(named).toEqual([]);
  });

  test('skips a superseded person', async () => {
    const userId = randomUUID();
    const live = await seedEntity(scopedPool, { type: 'PERSON', normalizedKey: 'bertrand_lima', userId });
    await seedEntity(scopedPool, { type: 'PERSON', normalizedKey: 'bertrand', userId, supersededBy: live });

    const named = await store.namedPeople({ text: 'Where does Bertrand work?', filters: { user_id: userId } });

    expect(named).toEqual([]);
  });

  test('does not return a person from another user scope', async () => {
    const owner = randomUUID();
    await seedEntity(scopedPool, { type: 'PERSON', normalizedKey: 'gwendolen', userId: owner });

    const named = await store.namedPeople({ text: 'Where does Gwendolen live?', filters: { user_id: randomUUID() } });

    expect(named).toEqual([]);
  });
});
