/**
 * The committed case files are the ones the seed produces and say what they claim, and the
 * decision rule of the pre-registration gives the verdict its numbers call for (#242).
 */
import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import { generateCases, MEASURED, ROLE_COUNTS, SMOKE } from './generate-cases.js';
import {
  caseFileSchema,
  caseViolations,
  hitAt,
  judgeRepetitions,
  judgeRun,
  rankOf,
  reciprocalRank,
  signTestOneSided,
  signTestTwoSided,
  summarizeRun,
  type CaseFile,
  type PairedRow,
  type QuestionKind,
} from './scoring.js';

const load = (file: string): CaseFile => caseFileSchema.parse(JSON.parse(readFileSync(new URL(`./${file}`, import.meta.url), 'utf8')));

describe('entity-boost-unlinked case files', () => {
  test.each([MEASURED, SMOKE])('$file is exactly what its seed generates', (set) => {
    expect(load(set.file)).toEqual(generateCases(set.seed, set.pairs));
  });

  test.each([MEASURED, SMOKE])('$file has no form violation', (set) => {
    expect(caseViolations(load(set.file))).toEqual([]);
  });

  test('the measured set has the pre-registered size per question kind', () => {
    const cases = load(MEASURED.file);
    const count = (kind: QuestionKind) => cases.scopes.reduce((n, s) => n + s.questions.filter((q) => q.kind === kind).length, 0);
    expect(cases.scopes).toHaveLength(10);
    expect(count('unlinked-owner')).toBe(50);
    expect(count('linked-owner')).toBe(50);
    expect(count('linked-other')).toBe(30);
    expect(count('two-fact')).toBe(30);
    expect(count('control')).toBe(20);
    expect(cases.scopes.every((s) => s.memories.filter((m) => m.link === 'none').length === ROLE_COUNTS.unlinkedOwnerTarget + ROLE_COUNTS.unlinkedDistractor)).toBe(true);
  });

  test('the two sets share no person', () => {
    const people = (cases: CaseFile) => cases.scopes.flatMap((s) => [s.owner, s.other]);
    const measured = new Set(people(load(MEASURED.file)));
    expect(people(load(SMOKE.file)).filter((p) => measured.has(p))).toEqual([]);
  });

  test('an unlinked fact that names an entity of its scope is a violation', () => {
    const cases = load(SMOKE.file);
    const scope = cases.scopes[0]!;
    const unlinked = scope.memories.find((m) => m.link === 'none')!;
    const broken: CaseFile = {
      ...cases,
      scopes: [{ ...scope, memories: scope.memories.map((m) => (m === unlinked ? { ...m, text: `${scope.owner} ${m.text}` } : m)) }],
    };
    expect(caseViolations(broken).some((v) => v.includes(`${unlinked.key} is unlinked but names`))).toBe(true);
  });
});

describe('ranking metrics', () => {
  test('rank, reciprocal rank and hit@k over one or two targets', () => {
    expect(rankOf('b', ['a', 'b'])).toBe(2);
    expect(rankOf('z', ['a', 'b'])).toBeNull();
    expect(reciprocalRank([2])).toBe(0.5);
    expect(reciprocalRank([1, null])).toBe(0.5);
    expect(hitAt(10, [3, 10])).toBe(true);
    expect(hitAt(10, [3, 11])).toBe(false);
    expect(hitAt(10, [3, null])).toBe(false);
  });

  test('the exact sign test matches the binomial tail', () => {
    expect(signTestOneSided(5, 0)).toBeCloseTo(1 / 32, 10);
    expect(signTestOneSided(0, 0)).toBe(1);
    expect(signTestOneSided(8, 2)).toBeCloseTo(56 / 1024, 10);
    expect(signTestTwoSided(8, 2)).toBeCloseTo(112 / 1024, 10);
  });
});

const row = (kind: QuestionKind, base: (number | null)[], experimental: (number | null)[]): PairedRow => ({
  scope: 's',
  question: 'q',
  kind,
  base,
  experimental,
  identical: kind === 'control',
});

/** A run where the arm lifts eight unlinked targets into the top 10 and changes nothing else. */
function passingRows(): PairedRow[] {
  return [
    ...Array.from({ length: 8 }, () => row('unlinked-owner', [20], [2])),
    ...Array.from({ length: 2 }, () => row('unlinked-owner', [3], [3])),
    ...Array.from({ length: 10 }, () => row('linked-owner', [1], [1])),
    ...Array.from({ length: 5 }, () => row('linked-other', [2], [2])),
    ...Array.from({ length: 5 }, () => row('two-fact', [1, 4], [1, 4])),
    ...Array.from({ length: 3 }, () => row('control', [1], [1])),
  ];
}

describe('judgeRun (pre-registered decision rule)', () => {
  test('a clear gain with untouched guards passes', () => {
    expect(judgeRun(summarizeRun(passingRows()), []).verdict).toBe('pass');
  });

  test('one net hit@10 loss on two-fact questions fails the run', () => {
    const rows = [...passingRows(), row('two-fact', [1, 9], [1, 12])];
    const verdict = judgeRun(summarizeRun(rows), []);
    expect(verdict.verdict).toBe('fail');
    expect(verdict.reasons.some((r) => r.startsWith('guard two-fact: hit@10'))).toBe(true);
  });

  test('an MRR drop above 0.01 on linked-owner questions fails even without a hit@10 loss', () => {
    const rows = passingRows().map((r) => (r.kind === 'linked-owner' ? { ...r, experimental: [2] } : r));
    expect(judgeRun(summarizeRun(rows), []).reasons.some((r) => r.startsWith('guard linked-owner: MRR fell'))).toBe(true);
  });

  test('fewer than five net hit@10 wins on unlinked targets fails the primary', () => {
    const rows = passingRows().map((r, i) => (r.kind === 'unlinked-owner' && i < 4 ? { ...r, experimental: [20] } : r));
    expect(judgeRun(summarizeRun(rows), []).reasons.some((r) => r.startsWith('primary: net hit@10 wins 4'))).toBe(true);
  });

  test('a base arm that already ranks unlinked targets well is inconclusive', () => {
    const rows = passingRows().map((r) => (r.kind === 'unlinked-owner' ? { ...r, base: [1], experimental: [1] } : r));
    expect(judgeRun(summarizeRun(rows), []).verdict).toBe('inconclusive');
  });

  test('a control question whose lists differ makes the run invalid', () => {
    const rows = [...passingRows(), { ...row('control', [1], [2]), identical: false }];
    expect(judgeRun(summarizeRun(rows), []).verdict).toBe('invalid');
  });

  test('a stored link that differs from the case file makes the run invalid', () => {
    expect(judgeRun(summarizeRun(passingRows()), ['scope-a m03: expected no link']).verdict).toBe('invalid');
  });

  test('every repetition must pass', () => {
    const pass = { verdict: 'pass' as const, reasons: [] };
    const fail = { verdict: 'fail' as const, reasons: [] };
    expect(judgeRepetitions([pass, pass, pass])).toBe('pass');
    expect(judgeRepetitions([pass, fail, pass])).toBe('fail');
    expect(judgeRepetitions([fail, { verdict: 'invalid', reasons: [] }])).toBe('invalid');
    expect(judgeRepetitions([])).toBe('invalid');
  });
});
