import { describe, expect, it } from 'vitest';

import {
  CONTROL_FAMILIES,
  parseSwitch,
  signTestOneSided,
  verdictOnCaseSet,
  verdictOnExtractionRecall,
  type CaseSetReport,
  type ExtractionRecallReport,
} from './verdict.js';

/** A case-set report in which each case of `family` stores a fact in `stored(caseIndex)` of 3 writes. */
function caseSetReport(worldRemarkCheck: boolean, stored: (family: string, caseIndex: number) => number, failed = 0): CaseSetReport {
  const rows: CaseSetReport['rows'][number][] = [];
  for (const family of ['world-remark', ...CONTROL_FAMILIES]) {
    const cases = family === 'world-remark' ? 56 : 28;
    for (let index = 0; index < cases; index += 1) {
      const k = stored(family, index);
      for (let repetition = 0; repetition < 3; repetition += 1) {
        rows.push({ id: `${family}-${String(index)}`, family, repetition, failed: rows.length < failed, facts: repetition < k ? 1 : 0 });
      }
    }
  }
  return { worldRemarkCheck, rows };
}

const ledger = { refused: 0 };

/** Base stores 1 of 3 writes for every remark (56 of 168) and 3 of 3 for every control case. */
const base = caseSetReport(false, (family) => (family === 'world-remark' ? 1 : 3));

describe('signTestOneSided', () => {
  it('gives the exact one-sided binomial tail', () => {
    expect(signTestOneSided(6, 1)).toBeCloseTo(8 / 128);
    expect(signTestOneSided(5, 0)).toBeCloseTo(1 / 32);
    expect(signTestOneSided(0, 0)).toBe(1);
  });
});

describe('parseSwitch', () => {
  it('reads on and off, defaults to off, and refuses anything else', () => {
    expect(parseSwitch('on')).toBe(true);
    expect(parseSwitch('off')).toBe(false);
    expect(parseSwitch(undefined)).toBe(false);
    expect(() => parseSwitch('yes')).toThrow(/EVAL_WORLD_REMARK_CHECK/u);
  });
});

describe('verdictOnCaseSet', () => {
  it('passes when remarks drop well below the base and no control family loses writes', () => {
    const arm = caseSetReport(true, (family) => (family === 'world-remark' ? 0 : 3));
    const verdict = verdictOnCaseSet(base, arm, ledger);
    expect(verdict.outcome).toBe('pass');
    expect(verdict['target']).toMatchObject({ base: 56, arm: 0, better: 56, worse: 0 });
  });

  it('fails when the drop in remarks is smaller than 60 percent', () => {
    // 23 of 56 cases still store once: 23 > 0.4 * 56 = 22.4.
    const arm = caseSetReport(true, (family, index) => (family === 'world-remark' ? (index < 23 ? 1 : 0) : 3));
    const verdict = verdictOnCaseSet(base, arm, ledger);
    expect(verdict.outcome).toBe('fail');
    expect(verdict.reasons.join(' ')).toMatch(/E1/u);
  });

  it('fails when one control family loses more than two writes', () => {
    const arm = caseSetReport(true, (family, index) => {
      if (family === 'world-remark') return 0;
      return family === 'personal-taste' && index === 0 ? 0 : 3;
    });
    const verdict = verdictOnCaseSet(base, arm, ledger);
    expect(verdict.outcome).toBe('fail');
    expect(verdict.reasons.join(' ')).toMatch(/G1 personal-taste/u);
  });

  it('fails when more than three control cases get worse, even if each family stays within two writes', () => {
    const arm = caseSetReport(true, (family, index) => {
      if (family === 'world-remark') return 0;
      return index === 0 && family !== 'habit' && family !== 'undecided-plan' ? 2 : 3;
    });
    const verdict = verdictOnCaseSet(base, arm, ledger);
    expect(verdict.outcome).toBe('fail');
    expect(verdict.reasons.join(' ')).toMatch(/G3/u);
    expect(verdict.reasons.join(' ')).not.toMatch(/G1/u);
  });

  it('is inconclusive when the base stores remarks in fewer than 28 of 168 writes', () => {
    const lowBase = caseSetReport(false, (family, index) => (family === 'world-remark' ? (index < 27 ? 1 : 0) : 3));
    const arm = caseSetReport(true, (family) => (family === 'world-remark' ? 0 : 3));
    expect(verdictOnCaseSet(lowBase, arm, ledger).outcome).toBe('inconclusive');
  });

  it('is void when the cost guard refused a call or too many writes failed', () => {
    const arm = caseSetReport(true, (family) => (family === 'world-remark' ? 0 : 3));
    expect(verdictOnCaseSet(base, arm, { refused: 1 }).outcome).toBe('void');
    expect(verdictOnCaseSet(base, caseSetReport(true, (family) => (family === 'world-remark' ? 0 : 3), 14), ledger).outcome).toBe('void');
  });

  it('refuses reports whose arms are swapped', () => {
    expect(() => verdictOnCaseSet(base, base, ledger)).toThrow(/arm report/u);
  });
});

function recallReport(worldRemarkCheck: boolean, correct: (shape: string, caseIndex: number) => boolean): ExtractionRecallReport {
  const rows: ExtractionRecallReport['rows'][number][] = [];
  for (const shape of ['plain', 'inside-request', 'aside-in-long-message', 'as-a-reason', 'inside-a-question', 'three-facts', 'question-without-fact']) {
    for (let index = 0; index < 24; index += 1) {
      for (let repetition = 0; repetition < 3; repetition += 1) {
        const values = shape === 'three-facts' ? 3 : 1;
        rows.push({ id: `${shape}-${String(index)}`, shape, repetition, failed: false, values: Array.from({ length: values }, () => ({ correct: correct(shape, index) })) });
      }
    }
  }
  return { worldRemarkCheck, rows };
}

describe('verdictOnExtractionRecall', () => {
  const recallBase = recallReport(false, () => true);

  it('passes when the stated values stay within six of the base and no shape loses more than three', () => {
    const arm = recallReport(true, (shape, index) => !(shape === 'plain' && index === 0));
    expect(verdictOnExtractionRecall(recallBase, arm, ledger).outcome).toBe('pass');
  });

  it('fails when one shape loses more than three stated values', () => {
    const arm = recallReport(true, (shape, index) => !(shape === 'as-a-reason' && index < 2));
    const verdict = verdictOnExtractionRecall(recallBase, arm, ledger);
    expect(verdict.outcome).toBe('fail');
    expect(verdict.reasons.join(' ')).toMatch(/G5 as-a-reason/u);
  });

  it('fails when the stated values fall by more than six in total', () => {
    const arm = recallReport(true, (shape, index) => !(index === 0 && shape !== 'three-facts' && shape !== 'question-without-fact'));
    const verdict = verdictOnExtractionRecall(recallBase, arm, ledger);
    expect(verdict.outcome).toBe('fail');
    expect(verdict.reasons.join(' ')).toMatch(/G4/u);
  });
});
