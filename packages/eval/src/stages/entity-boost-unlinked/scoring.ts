/**
 * Case schema, form checks, ranking metrics and the pre-registered decision rule of the
 * unlinked-candidate entity boost comparison (#242). The rule and its numbers are written in
 * `docs/research/entity-boost-unlinked-candidates.md`; this module is its executable form, so the
 * report of a run says pass or fail by the same arithmetic the document fixes.
 */
import { entityKeysNamedIn, normalizeEntityKey } from 'loopmem';
import { z } from 'zod';

export const QUESTION_KINDS = ['unlinked-owner', 'linked-owner', 'linked-other', 'two-fact', 'control'] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

const memorySchema = z.object({
  key: z.string().min(1),
  text: z.string().min(1),
  /** Who the stored fact is linked to: the scope owner, the other person, or nothing at all. */
  link: z.enum(['owner', 'other', 'none']),
  /** The entities the simulated extraction call returned for this fact. */
  entities: z.array(z.object({ name: z.string().min(1), type: z.string().min(1) })),
});

const questionSchema = z.object({
  key: z.string().min(1),
  kind: z.enum(QUESTION_KINDS),
  query: z.string().min(1),
  targets: z.array(z.string().min(1)).min(1).max(2),
});

export const caseFileSchema = z.object({
  seed: z.number().int(),
  scopes: z.array(z.object({
    id: z.string().regex(/^[a-z][a-z0-9-]*$/),
    owner: z.string().min(1),
    other: z.string().min(1),
    memories: z.array(memorySchema).min(1),
    questions: z.array(questionSchema).min(1),
  })).min(1),
});
export type CaseFile = z.infer<typeof caseFileSchema>;
export type CaseScope = CaseFile['scopes'][number];

/** The tokens recall treats as the speaker; a case must never depend on them. */
const SPEAKER_KEYS = ['user', 'assistant'];

/**
 * Checks that a case file says what it claims: linked facts name the people and objects they are
 * linked to, unlinked facts name no entity of their scope (so the write path's link-by-name step
 * cannot link them), and each question names exactly the people its kind says. Returns the
 * violations; an empty list means the file is well formed.
 */
export function caseViolations(cases: CaseFile): string[] {
  const violations: string[] = [];
  const scopeIds = new Set<string>();
  for (const scope of cases.scopes) {
    const at = (what: string) => `${scope.id}: ${what}`;
    if (scopeIds.has(scope.id)) violations.push(at('duplicate scope id'));
    scopeIds.add(scope.id);
    const ownerKey = normalizeEntityKey(scope.owner);
    const otherKey = normalizeEntityKey(scope.other);
    const declaredKeys = [...new Set(scope.memories.flatMap((m) => m.entities.map((e) => normalizeEntityKey(e.name))))];
    const memories = new Map(scope.memories.map((m) => [m.key, m]));
    if (memories.size !== scope.memories.length) violations.push(at('duplicate memory key'));
    if (new Set(scope.memories.map((m) => m.text)).size !== scope.memories.length) violations.push(at('duplicate memory text'));

    for (const m of scope.memories) {
      const named = entityKeysNamedIn(m.text, [...declaredKeys, ...SPEAKER_KEYS]);
      if (m.link === 'none') {
        if (m.entities.length > 0) violations.push(at(`${m.key} is unlinked but declares entities`));
        if (named.length > 0) violations.push(at(`${m.key} is unlinked but names ${named.join(', ')}`));
        continue;
      }
      const personKey = m.link === 'owner' ? ownerKey : otherKey;
      const personDeclared = m.entities.some((e) => normalizeEntityKey(e.name) === personKey && e.type === 'PERSON');
      if (!personDeclared) violations.push(at(`${m.key} is linked to ${m.link} but does not declare that PERSON`));
      for (const e of m.entities) {
        if (entityKeysNamedIn(m.text, [normalizeEntityKey(e.name)]).length === 0) violations.push(at(`${m.key} declares ${e.name} but does not name it`));
      }
      const wrongPerson = m.link === 'owner' ? otherKey : ownerKey;
      if (named.includes(wrongPerson)) violations.push(at(`${m.key} names the person it is not linked to`));
    }

    for (const q of scope.questions) {
      const named = new Set(entityKeysNamedIn(q.query, [...declaredKeys, ...SPEAKER_KEYS]));
      const targets = q.targets.map((key) => memories.get(key));
      if (targets.some((t) => t === undefined)) {
        violations.push(at(`${q.key} targets a memory that does not exist`));
        continue;
      }
      const links = targets.map((t) => t!.link);
      const expect = (cond: boolean, what: string) => { if (!cond) violations.push(at(`${q.key} (${q.kind}): ${what}`)); };
      switch (q.kind) {
        case 'unlinked-owner':
          expect(q.targets.length === 1 && links[0] === 'none', 'needs one unlinked target');
          expect(named.size === 1 && named.has(ownerKey), 'must name the owner and nothing else');
          break;
        case 'linked-owner':
          expect(q.targets.length === 1 && links[0] === 'owner', 'needs one target linked to the owner');
          expect(named.size === 1 && named.has(ownerKey), 'must name the owner and nothing else');
          break;
        case 'linked-other':
          expect(q.targets.length === 1 && links[0] === 'other', 'needs one target linked to the other person');
          expect(named.size === 1 && named.has(otherKey), 'must name the other person and nothing else');
          break;
        case 'two-fact': {
          expect(q.targets.length === 2 && links.every((l) => l !== 'none'), 'needs two linked targets');
          const people = new Set(links.map((l) => (l === 'owner' ? ownerKey : otherKey)));
          expect([...named].every((k) => people.has(k)) && [...people].every((k) => named.has(k)), 'must name exactly the people of its targets');
          break;
        }
        case 'control':
          expect(named.size === 0, 'must name no entity of the scope');
          break;
      }
    }
  }
  return violations;
}

/** 1-based rank of `id` in `list`, or null when absent. */
export function rankOf(id: string, list: readonly string[]): number | null {
  const index = list.indexOf(id);
  return index === -1 ? null : index + 1;
}

/** Reciprocal rank of one question: the mean over its targets, an absent target counting 0. */
export function reciprocalRank(ranks: readonly (number | null)[]): number {
  if (ranks.length === 0) return 0;
  return ranks.reduce<number>((sum, r) => sum + (r === null ? 0 : 1 / r), 0) / ranks.length;
}

/** Every target is within the first `k` results. */
export function hitAt(k: number, ranks: readonly (number | null)[]): boolean {
  return ranks.length > 0 && ranks.every((r) => r !== null && r <= k);
}

/** One question answered by both arms over the same stored memories. */
export interface PairedRow {
  readonly scope: string;
  readonly question: string;
  readonly kind: QuestionKind;
  readonly base: readonly (number | null)[];
  readonly experimental: readonly (number | null)[];
  /** The two arms returned the same ids in the same order. */
  readonly identical: boolean;
}

/**
 * Exact binomial sign test on discordant pairs: the probability, with p = 0.5, of at least
 * `wins` successes in `wins + losses` trials. One-sided, for "the experimental arm wins more".
 */
export function signTestOneSided(wins: number, losses: number): number {
  const n = wins + losses;
  if (n === 0) return 1;
  let tail = 0;
  for (let k = wins; k <= n; k += 1) tail += binomial(n, k);
  return tail / 2 ** n;
}

/** Two-sided exact sign test (doubled smaller tail, capped at 1). */
export function signTestTwoSided(wins: number, losses: number): number {
  return Math.min(1, 2 * signTestOneSided(Math.max(wins, losses), Math.min(wins, losses)));
}

function binomial(n: number, k: number): number {
  let result = 1;
  for (let i = 1; i <= k; i += 1) result = (result * (n - k + i)) / i;
  return result;
}

export const HIT_LEVELS = [1, 5, 10, 30] as const;

export interface GroupSummary {
  readonly questions: number;
  readonly mrr: { readonly base: number; readonly experimental: number };
  readonly hits: Record<`at${(typeof HIT_LEVELS)[number]}`, { readonly base: number; readonly experimental: number; readonly wins: number; readonly losses: number }>;
  /** Questions whose reciprocal rank went up or down. */
  readonly moved: { readonly up: number; readonly down: number };
  readonly signTestHit10: { readonly oneSided: number; readonly twoSided: number };
  readonly identicalLists: number;
}

export function summarizeGroup(rows: readonly PairedRow[]): GroupSummary {
  const n = rows.length;
  const mean = (f: (r: PairedRow) => number) => (n === 0 ? 0 : rows.reduce((s, r) => s + f(r), 0) / n);
  const hits = Object.fromEntries(HIT_LEVELS.map((k) => {
    const base = rows.filter((r) => hitAt(k, r.base)).length;
    const experimental = rows.filter((r) => hitAt(k, r.experimental)).length;
    const wins = rows.filter((r) => !hitAt(k, r.base) && hitAt(k, r.experimental)).length;
    const losses = rows.filter((r) => hitAt(k, r.base) && !hitAt(k, r.experimental)).length;
    return [`at${String(k)}`, { base, experimental, wins, losses }];
  })) as GroupSummary['hits'];
  const delta = rows.map((r) => reciprocalRank(r.experimental) - reciprocalRank(r.base));
  return {
    questions: n,
    mrr: { base: mean((r) => reciprocalRank(r.base)), experimental: mean((r) => reciprocalRank(r.experimental)) },
    hits,
    moved: { up: delta.filter((d) => d > 1e-12).length, down: delta.filter((d) => d < -1e-12).length },
    signTestHit10: {
      oneSided: signTestOneSided(hits.at10.wins, hits.at10.losses),
      twoSided: signTestTwoSided(hits.at10.wins, hits.at10.losses),
    },
    identicalLists: rows.filter((r) => r.identical).length,
  };
}

export type RunSummary = Record<QuestionKind | 'allScored', GroupSummary>;

export function summarizeRun(rows: readonly PairedRow[]): RunSummary {
  const byKind = Object.fromEntries(QUESTION_KINDS.map((kind) => [kind, summarizeGroup(rows.filter((r) => r.kind === kind))]));
  return { ...byKind, allScored: summarizeGroup(rows.filter((r) => r.kind !== 'control')) } as RunSummary;
}

/**
 * The thresholds fixed in the pre-registration, before any run. Changing one after a run starts
 * makes the run void; the document says why each number is what it is.
 */
export const CRITERIA = {
  /** In the base arm, unlinked targets must rank clearly worse than linked ones, or the set does not show the defect. */
  manipulationMrrGap: 0.10,
  primary: { minNetHit10Wins: 5, maxOneSidedP: 0.05, minMrrGain: 0.05 },
  /** Per guard kind: no net hit@10 or hit@30 loss, and MRR may fall by at most this much. */
  guardMaxMrrDrop: 0.01,
  guardKinds: ['linked-owner', 'linked-other', 'two-fact'] as const,
} as const;

export type Verdict = 'pass' | 'fail' | 'inconclusive' | 'invalid';

export interface RunVerdict {
  readonly verdict: Verdict;
  readonly reasons: readonly string[];
}

/**
 * Applies the pre-registered rule to one run. `writeProblems` are the stored links that differ
 * from what the case file declares; any of them, or any control question whose lists differ,
 * makes the run invalid, because then the arms did not compare what the document says.
 */
export function judgeRun(summary: RunSummary, writeProblems: readonly string[]): RunVerdict {
  const reasons: string[] = [];
  const control = summary.control;
  if (writeProblems.length > 0) reasons.push(`invalid: ${String(writeProblems.length)} stored links differ from the case file`);
  if (control.identicalLists !== control.questions) {
    reasons.push(`invalid: ${String(control.questions - control.identicalLists)} control questions got different lists`);
  }
  if (reasons.length > 0) return { verdict: 'invalid', reasons };

  const gap = summary['linked-owner'].mrr.base - summary['unlinked-owner'].mrr.base;
  if (gap < CRITERIA.manipulationMrrGap) {
    return { verdict: 'inconclusive', reasons: [`base MRR gap linked-owner minus unlinked-owner is ${gap.toFixed(3)}, below ${String(CRITERIA.manipulationMrrGap)}: the set does not show the defect`] };
  }

  const primary = summary['unlinked-owner'];
  const net = primary.hits.at10.wins - primary.hits.at10.losses;
  if (net < CRITERIA.primary.minNetHit10Wins) reasons.push(`primary: net hit@10 wins ${String(net)} < ${String(CRITERIA.primary.minNetHit10Wins)}`);
  if (primary.signTestHit10.oneSided > CRITERIA.primary.maxOneSidedP) {
    reasons.push(`primary: one-sided sign test p ${primary.signTestHit10.oneSided.toFixed(4)} > ${String(CRITERIA.primary.maxOneSidedP)}`);
  }
  const gain = primary.mrr.experimental - primary.mrr.base;
  if (gain < CRITERIA.primary.minMrrGain) reasons.push(`primary: MRR gain ${gain.toFixed(3)} < ${String(CRITERIA.primary.minMrrGain)}`);

  for (const kind of CRITERIA.guardKinds) {
    const g = summary[kind];
    if (g.hits.at10.losses > g.hits.at10.wins) reasons.push(`guard ${kind}: hit@10 ${String(g.hits.at10.wins)} won, ${String(g.hits.at10.losses)} lost`);
    if (g.hits.at30.losses > g.hits.at30.wins) reasons.push(`guard ${kind}: hit@30 ${String(g.hits.at30.wins)} won, ${String(g.hits.at30.losses)} lost`);
    const drop = g.mrr.base - g.mrr.experimental;
    if (drop > CRITERIA.guardMaxMrrDrop) reasons.push(`guard ${kind}: MRR fell ${drop.toFixed(3)} > ${String(CRITERIA.guardMaxMrrDrop)}`);
  }
  const all = summary.allScored;
  if (all.mrr.experimental < all.mrr.base) reasons.push(`guard all: MRR ${all.mrr.base.toFixed(3)} -> ${all.mrr.experimental.toFixed(3)}`);
  if (all.hits.at10.losses > all.hits.at10.wins) reasons.push(`guard all: hit@10 ${String(all.hits.at10.wins)} won, ${String(all.hits.at10.losses)} lost`);

  return reasons.length === 0 ? { verdict: 'pass', reasons: ['every criterion met'] } : { verdict: 'fail', reasons };
}

/** The verdict over all repetitions: invalid beats inconclusive beats fail; pass needs every run to pass. */
export function judgeRepetitions(verdicts: readonly RunVerdict[]): Verdict {
  if (verdicts.length === 0) return 'invalid';
  for (const v of ['invalid', 'inconclusive', 'fail'] as const) if (verdicts.some((r) => r.verdict === v)) return v;
  return 'pass';
}
