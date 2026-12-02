/**
 * Person partition of top-K (#338), the selection behind `RecallOptions.partitionByPerson`.
 *
 * A question that asks about the speaker and a named relative at once ("my dentist, and the
 * dentist of my aunt Philippa") used to get a top-K filled by the relative's facts: the name
 * gives every one of them a lexical and entity signal, and the speaker's single matching fact
 * ranks below the cut. The partition splits the ranked pool into one group per person the
 * question names, plus the speaker when the speaker has a clause of their own, and gives each
 * group a share of top-K.
 *
 * The rule and its constants were fixed before the evaluation set was generated and measured on
 * it (pre-registration H306-H308, issue #338). Changing any of them means measuring again:
 *
 * - at most {@link MAX_GROUPS} groups take part;
 * - each group may place `ceil(topK / groups)` members, taken round-robin, groups ordered by
 *   their best composite rank;
 * - inside a group, members are taken by cosine similarity to the question, not by composite
 *   score (the composite favours whichever member repeats the name, not the one that answers);
 * - unused slots are filled from the composite order;
 * - with fewer than two groups the result is the plain top-K.
 *
 * Sources for the mechanism: coverage over sub-questions (Tu et al., arXiv 2610.40314), the
 * per-subquery retrieval of Cognee's `hybrid_decomposition_retriever`, and the over-fetched pool
 * of Mem0's search.
 */
import { entityKeysNamedIn } from '../entity-key.js';

/** Upper bound on the groups that share top-K (pre-registered, #338). */
export const MAX_GROUPS = 5;

/** One ranked pool member: its id and its cosine similarity to the question. */
export interface PartitionCandidate {
  readonly id: string;
  readonly semantic: number;
}

const FIRST_PERSON = /(?<![\p{L}\p{N}])(?:i|me|my|mine|myself|eu|mim|meu|minha|meus|minhas|comigo)(?![\p{L}\p{N}])/iu;
const CLAUSE_BREAK = /[,;?.!]|(?<![\p{L}\p{N}])(?:and|or|e|ou)(?![\p{L}\p{N}])/iu;

/**
 * True when some clause of the question has a first-person pronoun and names none of the named
 * people (by the word rule the entity boost uses). A pronoun that shares its clause with a named person only qualifies that person ("my
 * aunt Philippa") and does not make the speaker a subject of the question.
 *
 * @param named - entity keys of the people the question names.
 */
export function speakerHasOwnClause(question: string, named: readonly string[]): boolean {
  return question
    .split(CLAUSE_BREAK)
    .some((clause) => FIRST_PERSON.test(clause) && entityKeysNamedIn(clause, named).length === 0);
}

/**
 * Picks top-K from a composite-ordered pool so that each named person, and the speaker when the
 * speaker has a clause of their own, gets a share.
 *
 * @param params.ranked - the pool in composite order (best first).
 * @param params.named - entity keys of the people the question names.
 * @param params.linkedKeys - memory id to the entity keys linked to it.
 * @returns the selected ids in composite order, and how many groups took part.
 */
export function selectByPerson(params: {
  readonly question: string;
  readonly ranked: readonly PartitionCandidate[];
  readonly named: readonly string[];
  readonly linkedKeys: ReadonlyMap<string, readonly string[]>;
  readonly topK: number;
}): { readonly ids: readonly string[]; readonly groups: number } {
  const { question, ranked, named, linkedKeys, topK } = params;
  const links = (id: string, key: string): boolean => linkedKeys.get(id)?.includes(key) ?? false;
  const byCosine = (list: readonly PartitionCandidate[]): PartitionCandidate[] =>
    [...list].sort((a, b) => b.semantic - a.semantic);

  const groups = named.map((key) => byCosine(ranked.filter((c) => links(c.id, key))));
  if (speakerHasOwnClause(question, named)) {
    groups.push(byCosine(ranked.filter((c) => !named.some((key) => links(c.id, key)))));
  }
  const live = groups.slice(0, MAX_GROUPS);
  if (live.length < 2) {
    return { ids: ranked.slice(0, topK).map((c) => c.id), groups: live.length };
  }

  const rank = new Map(ranked.map((c, i) => [c.id, i]));
  const bestRank = (group: readonly PartitionCandidate[]): number =>
    Math.min(...group.map((c) => rank.get(c.id) ?? Number.POSITIVE_INFINITY));
  live.sort((a, b) => bestRank(a) - bestRank(b));

  const quota = Math.ceil(topK / live.length);
  const chosen = new Set<string>();
  const taken = live.map(() => 0);
  for (let progress = true; progress && chosen.size < topK; ) {
    progress = false;
    for (const [g, group] of live.entries()) {
      if (chosen.size >= topK || (taken[g] ?? 0) >= quota) continue;
      const next = group.find((c) => !chosen.has(c.id));
      if (next !== undefined) {
        chosen.add(next.id);
        taken[g] = (taken[g] ?? 0) + 1;
        progress = true;
      }
    }
  }
  for (const c of ranked) {
    if (chosen.size >= topK) break;
    chosen.add(c.id);
  }
  return { ids: ranked.filter((c) => chosen.has(c.id)).map((c) => c.id), groups: live.length };
}
