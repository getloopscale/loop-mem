/**
 * Unit tests for the person partition rule (#338): the pure selection that gives every person a
 * question names, and the speaker when the speaker has a clause of their own, a share of top-K.
 */
import { describe, expect, test } from 'vitest';

import { selectByPerson, speakerHasOwnClause, type PartitionCandidate } from './person-partition.js';

/** Builds a composite-ordered pool; `semantic` defaults to a descending value so rank order holds. */
function pool(ids: readonly string[], semantic: Record<string, number> = {}): PartitionCandidate[] {
  return ids.map((id, i) => ({ id, semantic: semantic[id] ?? 0.9 - i * 0.01 }));
}

function links(entries: Record<string, readonly string[]>): ReadonlyMap<string, readonly string[]> {
  return new Map(Object.entries(entries));
}

describe('speakerHasOwnClause', () => {
  test('a first person in its own clause opens the speaker group', () => {
    expect(speakerHasOwnClause('What is my dentist, and what is the dentist of my aunt Philippa?', ['philippa'])).toBe(true);
  });

  test('a first person that only qualifies the named relative does not open it', () => {
    expect(speakerHasOwnClause('What is the dentist of my aunt Philippa?', ['philippa'])).toBe(false);
  });

  test('a Portuguese question splits on "e" like the English one splits on "and"', () => {
    expect(speakerHasOwnClause('Qual é o meu dentista e qual é o dentista da minha tia Filipa?', ['filipa'])).toBe(true);
  });

  test('a question with no first person never opens it', () => {
    expect(speakerHasOwnClause('Who is the dentist of Philippa?', ['philippa'])).toBe(false);
  });
});

describe('selectByPerson', () => {
  const question = 'What is my dentist, and what is the dentist of my aunt Philippa?';

  test('a both-people question keeps the speaker fact that ranks below the top-K cut', () => {
    const ranked = pool(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'own']);
    const linked = links({ p1: ['philippa'], p2: ['philippa'], p3: ['philippa'], p4: ['philippa'], p5: ['philippa'], p6: ['philippa'] });

    const result = selectByPerson({ question, ranked, named: ['philippa'], linkedKeys: linked, topK: 5 });

    expect(result.groups).toBe(2);
    expect(result.ids).toContain('own');
    expect(result.ids).toHaveLength(5);
  });

  test('a question about the relative alone returns the plain top-K', () => {
    const ranked = pool(['p1', 'own', 'p2', 'p3', 'p4', 'p5']);
    const linked = links({ p1: ['philippa'], p2: ['philippa'], p3: ['philippa'], p4: ['philippa'], p5: ['philippa'] });

    const result = selectByPerson({
      question: 'What is the dentist of my aunt Philippa?',
      ranked,
      named: ['philippa'],
      linkedKeys: linked,
      topK: 5,
    });

    expect(result.groups).toBe(1);
    expect(result.ids).toEqual(['p1', 'own', 'p2', 'p3', 'p4']);
  });

  test('inside a group the member closest to the question by cosine is taken first', () => {
    // Quota is ceil(2 / 2) = 1 per group, so each group contributes only its first member.
    const ranked = pool(['p1', 'p2', 'p3', 'own'], { p1: 0.4, p2: 0.3, p3: 0.8, own: 0.5 });
    const linked = links({ p1: ['philippa'], p2: ['philippa'], p3: ['philippa'] });

    const result = selectByPerson({ question, ranked, named: ['philippa'], linkedKeys: linked, topK: 2 });

    expect([...result.ids].sort()).toEqual(['own', 'p3']);
  });

  test('when the groups run out the rest of top-K comes from the composite order', () => {
    const ranked = pool(['p1', 'p2', 'x1', 'own', 'x2']);
    const linked = links({ p1: ['philippa'], p2: ['philippa'], x1: ['wilhelmina'] });

    const result = selectByPerson({
      question: 'Who is the dentist of Philippa?',
      ranked,
      named: ['philippa', 'wilhelmina'],
      linkedKeys: linked,
      topK: 5,
    });

    expect(result.ids).toHaveLength(5);
    expect(result.groups).toBe(2);
  });

  test('the selected ids come back in composite order', () => {
    const ranked = pool(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'own']);
    const linked = links({ p1: ['philippa'], p2: ['philippa'], p3: ['philippa'], p4: ['philippa'], p5: ['philippa'], p6: ['philippa'] });

    const result = selectByPerson({ question, ranked, named: ['philippa'], linkedKeys: linked, topK: 5 });

    const order = ranked.map((c) => c.id);
    expect(result.ids).toEqual([...result.ids].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
  });

  test('no more than five groups take part', () => {
    const named = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'];
    const ranked = pool(['m1', 'm2', 'm3', 'm4', 'm5', 'm6']);
    const linked = links({ m1: ['a1'], m2: ['a2'], m3: ['a3'], m4: ['a4'], m5: ['a5'], m6: ['a6'] });

    const result = selectByPerson({ question: 'Ask about a1 a2 a3 a4 a5 a6', ranked, named, linkedKeys: linked, topK: 5 });

    expect(result.groups).toBe(5);
    expect(result.ids).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
  });

  test('an empty pool returns nothing', () => {
    const result = selectByPerson({ question, ranked: [], named: ['philippa'], linkedKeys: links({}), topK: 5 });

    expect(result.ids).toEqual([]);
  });
});
