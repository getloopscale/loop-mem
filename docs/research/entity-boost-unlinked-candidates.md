# Entity boost credit for unlinked candidates: pre-registration

Issue: #242. Written on 2026-12-06, before either arm ran on the case set below. The decision rule
in this document is also code (`packages/eval/src/stages/entity-boost-unlinked/scoring.ts`,
`CRITERIA` and `judgeRun`), and the report of a run applies it.

## Background

The recall entity boost adds `entityBoost(1) = 0.40` to the score numerator of every candidate
linked to an entity the question names. In #242, on the frozen LoCoMo ingestion, the question
"What pet does Caroline have?" in Caroline's scope ranked the answer fourth by cosine and outside
the top 30 of the system. The answer had no row in `memory_entities`, while 209 of the 399
memories of the scope were linked to `Caroline` and got the boost.

Two attempts lowered the boost of an entity linked to a large share of the scope: a specificity
weight, then a linear curve below one match. Both failed their criteria on LoCoMo: hit@30 rose, but
MRR and multi-hop hit@10 fell. The hypothesis recorded on the issue is that the owner's name still
separates memories about the owner from memories about the other speaker, so rarity among the
candidates does not measure usefulness. LoCoMo is reserved for the final measurement, and the curve
will not be tuned on it again.

#243 (in `develop`) links a new fact to the entities its scope already has when its text names
them (`MemoryEntityStore.linkNamedExisting`). A fact like the one in the repro now gets its link.
The facts still left without any link are those whose text names no entity of the scope, for
example a fact written without its subject. On `judge-cases-named-facts-two.json`, facts with no
entity link went from 30 of 120 to 0 or 1 of 120 after that change (reported on #243). How many
remain in a conversational ingestion like LoCoMo is not known.

One candidate signal was whether the question names the entity explicitly. Recall already requires
that: an entity counts for a question only when its key occurs as a whole word in the question text
(`entityKeysNamedIn`). The one exception is the speaker alias, which appends `user` to questions
that say "user", "usuário" or "você". In LoCoMo every question names its person, so that signal
alone would not change the ranking of the repro.

## Hypothesis and the new signal

The signal is on the candidate side: whether the candidate has any entity link at all. Today a
candidate with no link is scored like one linked to a different person. The first is missing
evidence, the second is evidence against.

**Rule under test.** When the question names an entity that boosts at least one candidate, a
candidate with no entity link gets `entityBoost(1)`, the boost of a single matched entity. A
candidate linked only to entities the question does not name gets nothing, as today. A question
that names no linked entity is ranked as today. Candidates that match two question entities keep
`entityBoost(2)`, which is higher.

**Hypothesis.** This lifts precise facts that have no entity link back to their semantic rank,
without lowering facts linked to the named person (they keep their boost and only gain unlinked
neighbours) and without lowering questions that need two facts. It keeps the separation from facts
about the other person that the failed attempts lost.

**Prediction.** On questions whose answer is an unlinked fact, hit@10 and MRR go up. On questions
whose answers are linked facts, hit@10, hit@30 and MRR do not go down beyond the limits below.

## Arms

| Arm | Call |
| --- | --- |
| Base (B) | `scope.recall(question, { topK: 30 })` |
| Experimental (X) | `scope.recall(question, { topK: 30, entityBoostUnlinked: true })` |

Both arms run in the same process over the same stored memories. Each distinct text is embedded
once per repetition and reused, so both arms rank with identical vectors and differ only by the
option. `topK: 30` is the depth of the repro. Every other option keeps its default (threshold 0.1,
no diversify, no rerank, no partition, no recall cache).

## Case set

`packages/eval/src/stages/entity-boost-unlinked/cases.json`, built by `generate-cases.ts` from the
hand-written fact cards in `cards.ts` with seed 7301955. A unit test checks that the committed file
is exactly what the seed produces. Nothing in it comes from LoCoMo, and no person name of LoCoMo is
used.

Each of the 10 scopes copies the shape of one speaker's memories in a two-person conversation:
66 memories, of which 36 name and are linked to the scope owner, 18 name and are linked to the
other person, and 12 name nobody and have no entity link. Every card is a durable fact in a named
form ("{S} adopted a ferret named Biscuit in March."), a form without the person ("A ferret named
Biscuit was adopted in March.") and a question that names the person. Each scope draws 66 of the
120 cards, so scopes rank different mixes.

Links come from the write path's own `linkEntities`, fed the entities an extraction call would
return: the person as `PERSON` and, for 30 cards, a proper name in the fact as `OTHER`. Unlinked
facts get no entity, and the link-by-name step of #243 runs after every write, as in production.
Facts are written verbatim (`infer: false`), so no chat model is involved.

| Kind | Questions | Answer |
| --- | --- | --- |
| `unlinked-owner` | 50 | one unlinked fact; the question names the owner |
| `linked-owner` | 50 | one fact linked to the owner; the question names the owner |
| `linked-other` | 30 | one fact linked to the other person; the question names that person |
| `two-fact` | 30 | two linked facts, asked in one question (20 owner plus other, 10 owner plus owner) |
| `control` | 20 | one fact linked to the owner; the question names no entity of the scope |

`two-fact` questions join two card questions ("What pet did Priya adopt in March, and where does
Tomasz live?"). They stand in for the multi-hop questions that the earlier attempts lost: the
question names one or two people, and the second fact has to survive the boost given to the first
person's facts. Both answers are linked facts, so the experimental arm cannot help them; it can only
lower them.

The generator and a unit test reject a set where an unlinked fact names an entity of its scope (the
link-by-name step would link it), where a linked fact does not name what it is linked to, or where a
question names a person its kind does not allow. The run also reads the stored links back after the
writes and marks the run invalid if any differs from the case file.

`cases-smoke.json` (2 scopes, other names, seed 1194773) exists only to check the plumbing in CI
before the measured run. Its numbers are not used for any decision.

## Procedure

Three repetitions. Each one creates a fresh database, writes all facts, links them, reads the links
back, then asks every question once per arm. Embeddings are `text-embedding-3-small` at 1536
dimensions, Postgres is `pgvector/pgvector:0.8.7-pg18`, and the code is the commit the workflow
`entity-boost-unlinked.yml` runs on. The embedding cache does not carry over between repetitions,
so the three repetitions show how much provider-side variation in the vectors moves the result.

## Metrics

For one question, the rank of a target is its 1-based position in the 30 results, or absent. The
reciprocal rank (RR) is `1/rank`, 0 when absent; for a `two-fact` question it is the mean over the
two targets. hit@k means every target of the question is in the first k results. Per kind, per arm:
MRR, hit@1, hit@5, hit@10 and hit@30. Per kind, paired: questions won (miss in B, hit in X) and
lost (hit in B, miss in X) at each k, questions whose RR rose or fell, and the exact sign test on
the hit@10 wins and losses (one-sided for the primary, two-sided reported for all).

## Decision rule

Applied to each repetition, in this order.

1. **Valid.** Every stored link matches the case file, and every `control` question gets the same
   list in both arms. Otherwise the repetition is invalid.
2. **The set shows the defect.** In arm B, MRR of `linked-owner` minus MRR of `unlinked-owner` is
   at least 0.10. Otherwise the repetition is inconclusive: the base ranking does not demote
   unlinked answers here, so the set cannot test the rule.
3. **Primary, `unlinked-owner` (50 questions).** hit@10 wins minus losses at least 5, one-sided
   exact sign test p at most 0.05, and MRR gain at least 0.05.
4. **Guards, `linked-owner` (50), `linked-other` (30) and `two-fact` (30), each on its own.** hit@10
   losses at most hit@10 wins, hit@30 losses at most hit@30 wins, and MRR drop at most 0.01.
5. **Guard over all 160 scored questions** (every kind except `control`). MRR of X at least MRR of
   B, and hit@10 losses at most hit@10 wins.

A repetition passes when 1 to 5 hold. The comparison passes only when all three repetitions pass.
If any repetition is invalid, the comparison is invalid; otherwise, if any is inconclusive, it is
inconclusive; otherwise, if any fails, it fails.

Why these numbers. Five net wins with no loss is the smallest count whose one-sided sign test is
below 0.05 (p = 0.031). The guards allow no net loss in hit@10 or hit@30, which is the rule the
owner set for this round: the change enters only if it wins without making the other cases worse.
The MRR limit of 0.01 lets one target in a group of 50 move from rank 1 to rank 2 (RR 1 to 0.5,
MRR minus 0.01) and nothing more; in a group of 30 the same move already fails. The gap of 0.10 in
step 2 is a judgement made before any run, not derived from data: below it the base arm does not
demote unlinked answers enough for a gain to mean much.

## What each outcome leads to

- **Pass.** `RecallOptions.entityBoostUnlinked` stays in the product, off by default. Turning it on
  by default needs the final LoCoMo measurement with the same guards (MRR, overall and multi-hop
  hit@10, hit@30) and the owner's decision.
- **Fail.** The option does not enter `develop`; the commit that adds it is reverted on
  `workspace`. The result and the failed criterion go to #242.
- **Inconclusive.** No code enters. The finding is that a base ranking with the #243 links does not
  demote unlinked answers on this kind of data, which weakens the case for any fix on the ranking
  side. A new attempt needs a new set and a new pre-registration.
- **Invalid.** The defect in the harness or in the option gets a failing test and a fix. One rerun
  on the same set is allowed only when the fix does not touch the ranking rule; the invalid run's
  report is published next to the rerun.

The set is spent after the measured run, whatever the outcome. It will not be used to choose
between variants of the rule.

## Cost

No chat model runs. Embeddings per repetition: 840 distinct texts among the facts, entity names and
questions, 44,213 characters counted from the case file. At the list price of US$ 0.02
per million tokens for `text-embedding-3-small` and an overestimate of 3 characters per token, one
repetition costs about US$ 0.0003 and three about US$ 0.001. The run stops before an embedding call would take its
estimated spend past `COST_CAP_USD` (US$ 0.25 in the workflow).

## Limits known before the run

- The facts are synthetic, English only, and one sentence each. Real extracted facts are longer and
  less regular.
- The links are the ones the case file declares, passed through the real linking code. They are
  not what `gpt-4o-mini` would extract from these facts.
- How much the option helps the product depends on how many memories end up with no link at all
  after #243. That share is not measured here.
- A fact linked only to a non-person entity (a pet's name, a place) and not to its person counts
  as linked to something else, so the rule gives it nothing. This set does not test that case.
- `two-fact` questions are a proxy for multi-hop. They do not need reasoning across the two facts.
- One embedding model and one list depth (30). The result says nothing about other models.

## Amendments

None. Any change made after this document is committed and before the measured run is listed
here with its date and reason.

## Result

The full run went once on the company forge (run 1615, workspace at `6774486b`), three repetitions on `cases.json`, `text-embedding-3-small`, 2,523 texts embedded for about 0.0009 USD. All three repetitions passed every criterion, and the three reports are identical.

| Group | Questions | MRR, base to experimental | hit@10, base to experimental | hit@10 wins and losses |
| --- | --- | --- | --- | --- |
| unlinked-owner | 50 | 0.356 to 0.820 | 26 to 41 | 15 and 0, one-sided sign test p = 0.00003 |
| linked-owner | 50 | 0.960 to 0.960 | 50 to 50 | 0 and 0 |
| linked-other | 30 | 1.000 to 1.000 | 30 to 30 | 0 and 0 |
| two-fact | 30 | 0.744 to 0.744 | 30 to 30 | 0 and 0 |
| control | 20 | identical lists in both arms | | |
| all scored | 160 | 0.738 to 0.883 | 136 to 151 | 15 and 0 |

No target moved down in any group. As written above, the option stays in the product, off by default. Turning it on by default needs the final measurement on LoCoMo and the owner's decision. This set now counts as seen.

## LoCoMo measurement

Run once on 2026-12-06, on the LoCoMo ingestion that was kept frozen for this purpose (`snap-research/locomo` at `3eb6f2c5`, 10 conversations, 1,540 scored questions, category 5 excluded). The replay stage reads the stored memories and asks every question in both arms with `topK: 30`, once per speaker scope; the replay code is outside the repository and ran on tag `v0.60.0`, after migrating a copy of the database to that version. No chat model ran. For each question, the rank is the best 1-based position of a memory whose source turn is an evidence turn of the question, over both speaker lists; MRR is the mean of 1/rank, 0 when no such memory is in the list.

| Group | Questions | MRR, base to experimental | hit@10 wins and losses | hit@30 wins and losses |
| --- | --- | --- | --- | --- |
| all scored | 1,540 | 0.2667 to 0.2668 | 3 and 0 (two-sided sign test p = 0.25) | 1 and 0 |
| multi-hop (1) | 282 | 0.425 to 0.425 | 0 and 0 | 0 and 0 |
| temporal (2) | 321 | 0.277 to 0.278 | 1 and 0 | 0 and 0 |
| open-domain (3) | 96 | 0.230 to 0.224 | 0 and 0 | 0 and 0 |
| single-hop (4) | 841 | 0.214 to 0.214 | 2 and 0 | 1 and 0 |

Eleven questions changed rank: four moved up (14 to 3, 22 to 3, absent to 6, 2 to 1) and seven moved down by one or two positions (16 to 18, 27 to 29 twice, 1 to 2 twice, 8 to 10, 8 to 9). The guards named above (overall MRR, overall and multi-hop hit@10, hit@30) did not drop, so the option is on by default from the release after 0.60.0, as the owner decided before the run. The gain on LoCoMo is small and not significant; the case for the change is the synthetic set, where unlinked answers were the defect under test. Multi-hop MRR fell by 0.00004 and open-domain MRR by 0.005; neither is a guard, and both are recorded here so a later measurement can watch them. The ingestion now counts as seen.
