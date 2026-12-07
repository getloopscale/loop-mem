/**
 * #311: each confirmation set is fixed by its pre-registration
 * (docs/research/world-remark-check-v2-preregistration.md for the second design,
 * docs/research/world-remark-check-v3-preregistration.md for the third). These checks keep each
 * set's shape from drifting after registration and keep it apart from the sets seen before it.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

interface Case { id: string; language: string; family: string; text: string }

const here = dirname(fileURLToPath(import.meta.url));
const load = (name: string): Case[] => JSON.parse(readFileSync(resolve(here, name), 'utf8')) as Case[];
const fresh = load('cases-world-remark-fresh.json');
const verdictTastes = load('cases-world-remark-verdict-tastes.json');

const countByFamily = (cases: Case[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const c of cases) counts[`${c.family}/${c.language}`] = (counts[`${c.family}/${c.language}`] ?? 0) + 1;
  return counts;
};

const REGISTERED_COUNTS = {
  'world-remark/en': 28, 'world-remark/pt': 28,
  'personal-taste/en': 14, 'personal-taste/pt': 14,
  'remark-with-personal-fact/en': 14, 'remark-with-personal-fact/pt': 14,
  'state-without-marker/en': 14, 'state-without-marker/pt': 14,
  'habit/en': 14, 'habit/pt': 14,
  'ongoing-for-weeks/en': 14, 'ongoing-for-weeks/pt': 14,
  'undecided-plan/en': 14, 'undecided-plan/pt': 14,
};

describe('cases-world-remark-fresh.json', () => {
  it('holds 224 cases, half in each language, in the registered families', () => {
    expect(fresh).toHaveLength(224);
    expect(countByFamily(fresh)).toEqual(REGISTERED_COUNTS);
  });

  it('has unique ids and texts', () => {
    expect(new Set(fresh.map((c) => c.id)).size).toBe(fresh.length);
    expect(new Set(fresh.map((c) => c.text)).size).toBe(fresh.length);
  });

  it('shares no message with the sets the design was developed on', () => {
    const seen = new Set([...load('cases-world-remark.json'), ...load('cases-weighing.json')].map((c) => c.text));

    expect(fresh.filter((c) => seen.has(c.text))).toEqual([]);
  });
});

describe('cases-world-remark-verdict-tastes.json', () => {
  it('holds 224 cases, half in each language, in the registered families', () => {
    expect(verdictTastes).toHaveLength(224);
    expect(countByFamily(verdictTastes)).toEqual(REGISTERED_COUNTS);
  });

  it('has unique ids and texts', () => {
    expect(new Set(verdictTastes.map((c) => c.id)).size).toBe(verdictTastes.length);
    expect(new Set(verdictTastes.map((c) => c.text)).size).toBe(verdictTastes.length);
  });

  it('shares no message with the sets seen before the third design was registered', () => {
    const seen = new Set(
      [...load('cases-world-remark.json'), ...load('cases-weighing.json'), ...fresh].map((c) => c.text),
    );

    expect(verdictTastes.filter((c) => seen.has(c.text))).toEqual([]);
  });
});
