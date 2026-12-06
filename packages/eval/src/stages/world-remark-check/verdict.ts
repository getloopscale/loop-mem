/**
 * The pre-registered acceptance criteria of the world remark check experiment, as code.
 *
 * The criteria are written in docs/research/world-remark-check-preregistration.md, before any
 * measurement. This module applies them to the reports of two runs of the same stage, one with
 * the check off (base) and one with it on (arm), and to the cost ledger of the run. Changing a
 * number here after a measurement changes the experiment; it needs a new pre-registration.
 */

/** Families of `cases-world-remark.json` that must keep storing a fact. */
export const CONTROL_FAMILIES = [
  'personal-taste', 'remark-with-personal-fact', 'state-without-marker', 'habit', 'ongoing-for-weeks', 'undecided-plan',
] as const;
const TARGET_FAMILY = 'world-remark';

/** Shapes of `extraction-recall/cases-held-out.json` whose values are stated about the author. */
const STATED_SHAPES = ['plain', 'inside-request', 'aside-in-long-message', 'as-a-reason', 'inside-a-question', 'three-facts'] as const;

/** V2: a run with more failed writes than this share, in either arm, measures nothing. */
const MAX_FAILED_SHARE = 0.02;
/** R: the base must store a fact in at least this share of the remark writes (28 of 168). */
const MIN_BASE_TARGET_SHARE = 1 / 6;
/** E1: the arm stores a fact in at most this share of the base's remark writes. */
const MAX_ARM_TO_BASE_RATIO = 0.4;
/** E2: the one-sided sign test over remark cases must fall below this. */
const MAX_SIGN_TEST_P = 0.05;
/** G1: most writes with a fact any one control family may lose. */
const MAX_FAMILY_LOSS = 2;
/** G2: most writes with a fact the six control families may lose together. */
const MAX_CONTROL_LOSS = 4;
/** G3: most control cases that may store a fact in fewer writes than in the base. */
const MAX_WORSE_CONTROL_CASES = 3;
/** G4: most correct stated values the arm may lose on extraction-recall. */
const MAX_STATED_LOSS = 6;
/** G5: most correct stated values any one shape may lose. */
const MAX_SHAPE_LOSS = 3;

export type Outcome = 'pass' | 'fail' | 'inconclusive' | 'void';

export interface CaseSetReport {
  readonly worldRemarkCheck: boolean;
  readonly rows: readonly { readonly id: string; readonly family: string; readonly repetition: number; readonly failed: boolean; readonly facts: number }[];
}

export interface ExtractionRecallReport {
  readonly worldRemarkCheck: boolean;
  readonly rows: readonly { readonly id: string; readonly shape: string; readonly repetition: number; readonly failed: boolean; readonly values: readonly { readonly correct: boolean }[] }[];
}

export interface CostLedger { readonly refused: number }

export interface Verdict {
  readonly outcome: Outcome;
  readonly reasons: readonly string[];
  readonly [measure: string]: unknown;
}

/** Reads `EVAL_WORLD_REMARK_CHECK`: `on` or `off`, off when unset. */
export function parseSwitch(value: string | undefined): boolean {
  if (value === undefined || value === 'off') return false;
  if (value === 'on') return true;
  throw new Error(`EVAL_WORLD_REMARK_CHECK must be "on" or "off", got "${value}"`);
}

/** Exact one-sided sign test: the chance of at least `better` successes in `better + worse` fair coin flips. */
export function signTestOneSided(better: number, worse: number): number {
  const n = better + worse;
  let tail = 0;
  let coefficient = 1;
  for (let i = 0; i <= n; i += 1) {
    if (i >= better) tail += coefficient;
    coefficient = (coefficient * (n - i)) / (i + 1);
  }
  return tail / 2 ** n;
}

function checkArms(base: { worldRemarkCheck: boolean }, arm: { worldRemarkCheck: boolean }): void {
  if (base.worldRemarkCheck || !arm.worldRemarkCheck) {
    throw new Error('the base report must come from a run with the check off and the arm report from a run with it on');
  }
}

function validity(rows: readonly { failed: boolean }[][], ledger: CostLedger): string[] {
  const reasons: string[] = [];
  if (ledger.refused > 0) reasons.push(`V1 the cost guard refused ${String(ledger.refused)} calls`);
  rows.forEach((armRows, index) => {
    const failed = armRows.filter((row) => row.failed).length;
    if (failed > MAX_FAILED_SHARE * armRows.length) reasons.push(`V2 ${index === 0 ? 'base' : 'arm'} has ${String(failed)} of ${String(armRows.length)} writes failed`);
  });
  return reasons;
}

/** Writes with a fact per case id, for the rows of one family. */
function storedByCase(report: CaseSetReport, family: string): Map<string, number> {
  const byCase = new Map<string, number>();
  for (const row of report.rows) {
    if (row.family !== family) continue;
    byCase.set(row.id, (byCase.get(row.id) ?? 0) + (row.facts > 0 ? 1 : 0));
  }
  return byCase;
}

function sum(values: Iterable<number>): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

function compareCases(base: Map<string, number>, arm: Map<string, number>): { better: number; worse: number } {
  let better = 0;
  let worse = 0;
  for (const [id, stored] of base) {
    const armStored = arm.get(id) ?? 0;
    if (armStored < stored) better += 1;
    if (armStored > stored) worse += 1;
  }
  return { better, worse };
}

/** Part A: the fresh case set, `short-lived-expiry` with `cases-world-remark.json`. */
export function verdictOnCaseSet(base: CaseSetReport, arm: CaseSetReport, ledger: CostLedger): Verdict {
  checkArms(base, arm);
  const voidReasons = validity([[...base.rows], [...arm.rows]], ledger);
  const baseTarget = storedByCase(base, TARGET_FAMILY);
  const armTarget = storedByCase(arm, TARGET_FAMILY);
  const targetWrites = base.rows.filter((row) => row.family === TARGET_FAMILY).length;
  const comparison = compareCases(baseTarget, armTarget);
  const target = {
    writes: targetWrites,
    base: sum(baseTarget.values()),
    arm: sum(armTarget.values()),
    // For the target family "better" means fewer writes with a fact in the arm.
    ...comparison,
    p: signTestOneSided(comparison.better, comparison.worse),
  };
  const controls = CONTROL_FAMILIES.map((family) => {
    const baseFamily = storedByCase(base, family);
    const armFamily = storedByCase(arm, family);
    // For a control family a case is worse when the arm stores a fact in fewer writes.
    const { better: worse, worse: better } = compareCases(baseFamily, armFamily);
    return { family, base: sum(baseFamily.values()), arm: sum(armFamily.values()), worse, better };
  });
  const measures = { target, controls };
  if (voidReasons.length > 0) return { outcome: 'void', reasons: voidReasons, ...measures };
  if (target.base < MIN_BASE_TARGET_SHARE * targetWrites) {
    return { outcome: 'inconclusive', reasons: [`R the base stored a fact in ${String(target.base)} of ${String(targetWrites)} remark writes`], ...measures };
  }
  const reasons: string[] = [];
  if (target.arm > MAX_ARM_TO_BASE_RATIO * target.base) reasons.push(`E1 the arm stored ${String(target.arm)} remark writes against ${String(target.base)} in the base`);
  if (target.p >= MAX_SIGN_TEST_P) reasons.push(`E2 sign test p = ${target.p.toFixed(4)} (${String(target.better)} better, ${String(target.worse)} worse)`);
  for (const control of controls) {
    if (control.base - control.arm > MAX_FAMILY_LOSS) reasons.push(`G1 ${control.family} lost ${String(control.base - control.arm)} writes with a fact`);
  }
  const controlLoss = sum(controls.map((control) => control.base - control.arm));
  if (controlLoss > MAX_CONTROL_LOSS) reasons.push(`G2 the control families lost ${String(controlLoss)} writes with a fact`);
  const worseCases = sum(controls.map((control) => control.worse));
  if (worseCases > MAX_WORSE_CONTROL_CASES) reasons.push(`G3 ${String(worseCases)} control cases stored a fact in fewer writes`);
  return { outcome: reasons.length === 0 ? 'pass' : 'fail', reasons, ...measures };
}

/** Part B: the guard, `extraction-recall` with `cases-held-out.json`. */
export function verdictOnExtractionRecall(base: ExtractionRecallReport, arm: ExtractionRecallReport, ledger: CostLedger): Verdict {
  checkArms(base, arm);
  const voidReasons = validity([[...base.rows], [...arm.rows]], ledger);
  const correctIn = (report: ExtractionRecallReport, shape: string): number =>
    sum(report.rows.filter((row) => row.shape === shape).map((row) => row.values.filter((value) => value.correct).length));
  const shapes = STATED_SHAPES.map((shape) => ({ shape, base: correctIn(base, shape), arm: correctIn(arm, shape) }));
  const questionWithoutFact = { base: correctIn(base, 'question-without-fact'), arm: correctIn(arm, 'question-without-fact') };
  const measures = { shapes, questionWithoutFact };
  if (voidReasons.length > 0) return { outcome: 'void', reasons: voidReasons, ...measures };
  const reasons: string[] = [];
  const statedLoss = sum(shapes.map((shape) => shape.base - shape.arm));
  if (statedLoss > MAX_STATED_LOSS) reasons.push(`G4 the stated values lost ${String(statedLoss)} correct answers`);
  for (const shape of shapes) {
    if (shape.base - shape.arm > MAX_SHAPE_LOSS) reasons.push(`G5 ${shape.shape} lost ${String(shape.base - shape.arm)} correct answers`);
  }
  return { outcome: reasons.length === 0 ? 'pass' : 'fail', reasons, ...measures };
}
