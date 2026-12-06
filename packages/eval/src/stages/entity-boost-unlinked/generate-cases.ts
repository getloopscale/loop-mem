/**
 * Builds the case files of the unlinked-candidate entity boost comparison (#242) from the fact
 * cards, deterministically from a seed. No model is called. Run once and commit the output before
 * any measurement:
 *
 *   npx tsx --tsconfig tsconfig.json src/stages/entity-boost-unlinked/generate-cases.ts
 *
 * Each scope mimics one speaker's memories of a two-person conversation: most facts name the scope
 * owner, a third name the other person, and some name nobody and have no entity link. The roles
 * below are fixed by the pre-registration (`docs/research/entity-boost-unlinked-candidates.md`).
 */
import { writeFileSync } from 'node:fs';

import { FACT_CARDS, type FactCard } from './cards.js';
import { caseFileSchema, caseViolations, type CaseFile, type CaseScope } from './scoring.js';

/** Cards per role in one scope; the sum is the number of memories per scope. */
export const ROLE_COUNTS = {
  unlinkedOwnerTarget: 5,
  unlinkedDistractor: 7,
  linkedOwnerTarget: 5,
  linkedOtherTarget: 3,
  twoFactOwnerOther: 2,
  twoFactOwnerOwner: 1,
  control: 2,
  ownerDistractor: 25,
  otherDistractor: 13,
} as const;

/** Owner and other person of each scope. None of these names occurs in LoCoMo. */
const PAIRS: readonly (readonly [string, string])[] = [
  ['Priya', 'Tomasz'], ['Ingrid', 'Mateo'], ['Yusuf', 'Leilani'], ['Bartosz', 'Odile'], ['Kwame', 'Svetlana'],
  ['Rafferty', 'Noemi'], ['Hiroshi', 'Delphine'], ['Anselm', 'Marisol'], ['Thandiwe', 'Casimir'], ['Ophelia', 'Dariusz'],
  ['Wilhelmina', 'Ebenezer'], ['Zoltan', 'Perpetua'],
];

/** mulberry32: a small, seedable PRNG, so the same seed always gives the same file. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

const withName = (template: string, name: string) => template.replaceAll('{S}', name);

/** "What pet did Priya adopt?" + "Where does Tomasz live?" -> one question asking both. */
function joinQuestions(first: string, second: string): string {
  return `${first.replace(/\?$/, '')}, and ${second.charAt(0).toLowerCase()}${second.slice(1)}`;
}

function buildScope(owner: string, other: string, random: () => number): CaseScope {
  const total = Object.values(ROLE_COUNTS).reduce((a, b) => a + b, 0)
    + ROLE_COUNTS.twoFactOwnerOther + ROLE_COUNTS.twoFactOwnerOwner;
  const cards = shuffled(FACT_CARDS, random).slice(0, total);
  if (cards.length < total) throw new Error(`need ${String(total)} cards, the pool has ${String(FACT_CARDS.length)}`);
  let next = 0;
  const take = (n: number): FactCard[] => { const out = cards.slice(next, next + n); next += n; return out; };

  const memories: CaseScope['memories'][number][] = [];
  const questions: CaseScope['questions'][number][] = [];
  const add = (card: FactCard, link: 'owner' | 'other' | 'none'): string => {
    const key = `m${String(memories.length + 1).padStart(2, '0')}`;
    if (link === 'none') {
      memories.push({ key, text: card.bare, link, entities: [] });
    } else {
      const person = link === 'owner' ? owner : other;
      const entities = [{ name: person, type: 'PERSON' }, ...(card.object === undefined ? [] : [{ name: card.object, type: 'OTHER' }])];
      memories.push({ key, text: withName(card.named, person), link, entities });
    }
    return key;
  };
  const ask = (kind: CaseScope['questions'][number]['kind'], query: string, targets: string[]) => {
    questions.push({ key: `q${String(questions.length + 1).padStart(2, '0')}`, kind, query, targets });
  };

  for (const card of take(ROLE_COUNTS.unlinkedOwnerTarget)) ask('unlinked-owner', withName(card.question, owner), [add(card, 'none')]);
  for (const card of take(ROLE_COUNTS.unlinkedDistractor)) add(card, 'none');
  for (const card of take(ROLE_COUNTS.linkedOwnerTarget)) ask('linked-owner', withName(card.question, owner), [add(card, 'owner')]);
  for (const card of take(ROLE_COUNTS.linkedOtherTarget)) ask('linked-other', withName(card.question, other), [add(card, 'other')]);
  for (let i = 0; i < ROLE_COUNTS.twoFactOwnerOther; i += 1) {
    const [a, b] = take(2) as [FactCard, FactCard];
    ask('two-fact', joinQuestions(withName(a.question, owner), withName(b.question, other)), [add(a, 'owner'), add(b, 'other')]);
  }
  for (let i = 0; i < ROLE_COUNTS.twoFactOwnerOwner; i += 1) {
    const [a, b] = take(2) as [FactCard, FactCard];
    ask('two-fact', joinQuestions(withName(a.question, owner), withName(b.question, owner)), [add(a, 'owner'), add(b, 'owner')]);
  }
  for (const card of take(ROLE_COUNTS.control)) ask('control', withName(card.question, 'this person'), [add(card, 'owner')]);
  for (const card of take(ROLE_COUNTS.ownerDistractor)) add(card, 'owner');
  for (const card of take(ROLE_COUNTS.otherDistractor)) add(card, 'other');

  // Write order is shuffled so no role sits in one block; keys keep the role order above.
  return { id: `scope-${owner.toLowerCase()}`, owner, other, memories: shuffled(memories, random), questions };
}

export function generateCases(seed: number, pairs: readonly (readonly [string, string])[]): CaseFile {
  const random = prng(seed);
  const cases: CaseFile = { seed, scopes: pairs.map(([owner, other]) => buildScope(owner, other, random)) };
  const violations = caseViolations(caseFileSchema.parse(cases));
  if (violations.length > 0) throw new Error(`generated cases are malformed:\n${violations.join('\n')}`);
  return cases;
}

/** The pre-registered set: ten scopes. */
export const MEASURED = { file: 'cases.json', seed: 7_301_955, pairs: PAIRS.slice(0, 10) } as const;
/** Two scopes with other names and seed, for a plumbing check before the measured run only. */
export const SMOKE = { file: 'cases-smoke.json', seed: 1_194_773, pairs: PAIRS.slice(10, 12) } as const;

if (process.argv[1]?.endsWith('generate-cases.ts') === true) {
  for (const set of [MEASURED, SMOKE]) {
    const cases = generateCases(set.seed, set.pairs);
    writeFileSync(new URL(`./${set.file}`, import.meta.url), `${JSON.stringify(cases, null, 2)}\n`);
    console.log(`${set.file}: ${String(cases.scopes.length)} scopes, ${String(cases.scopes.reduce((n, s) => n + s.memories.length, 0))} memories, ${String(cases.scopes.reduce((n, s) => n + s.questions.length, 0))} questions`);
  }
}
