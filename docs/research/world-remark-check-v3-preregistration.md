# Pre-registration: the world remark check, third design

Status: registered on 2026-12-07, before any run on the confirmation set. Issue #311. Both parts
passed on 2026-12-07 (forge runs 1800 and 1812); see Results and ADR-0042.

The second design failed its pre-registered measurement (`world-remark-check-v2-preregistration.md`,
forge run 1727): it removed every remark about the world and also 7 writes that held the person's
taste, all of them tastes said as a verdict on the thing ("Pineapple on pizza is a crime, I won't go
near it."). This document registers a third design and a fresh set to confirm it on. The acceptance
criteria and their numbers are the ones of the first pre-registration, unchanged, and the code that
applies them is the same `packages/eval/src/stages/world-remark-check/verdict.ts`.

## What changed in the design

The check answers two things for each fact. The first is a kind: `life` (who the person is, where
they live or work, family, health, belongings, what they do, plan or are going through), `taste`
(what they like or dislike, and any judgement of something they can see, hear, eat, wear, watch,
own, do or choose, including a verdict on the thing such as "X is a crime"), or `remark` (a claim,
a wonder or a general opinion about how the world is or works). The second is `person`: what the
fact tells about the person's own life or tastes, in a few words, or empty. A fact is dropped only
when its kind is `remark` and `person` is empty. A fact the answer leaves out is kept, and an
answer without `person` keeps every fact. The prompt is `WORLD_REMARK_CHECK_PROMPT` in
`packages/core/src/domain/extraction/world-remark-check.ts`, frozen at the commit that adds this
file.

Everything else is as in the first pre-registration: one more call after the fact gate and the
evidence check, the option `worldRemarkCheck` internal and off by default, a failed or malformed
answer keeps every fact, durable jobs do not read the option.

## Development, before this registration

Both earlier sets were used for development: `cases-world-remark.json` (seen since the first
design) and `cases-world-remark-fresh.json` (seen since run 1727). Neither decides anything; the
numbers are reported so a reader knows what the design was shaped on. Every run is three writes per
case and arm on `gpt-4o-mini`, with no failed write in either arm.

The design went through two versions. The first asked for the kind alone (commit `22b7838d`):

| Family, writes that stored a fact | Seen set, run 1738 (base, check on) | v2 set, run 1737 (base, check on) |
| --- | --- | --- |
| world-remark | 153, 6 of 168 | 160, 0 of 168 |
| personal-taste | 84, 84 of 84 | 84, 84 of 84 |
| remark-with-personal-fact | 84, 81 of 84 | 84, 71 of 84 |
| undecided-plan | 71, 72 of 84 | 81, 78 of 84 |
| state-without-marker, habit, ongoing-for-weeks | 84, 84 of 84 each | 84, 84 of 84 each |

It kept every taste but dropped facts that join a life fact to a remark, which the second design had
kept: "user usa marcapasso e acha impressionante como esses aparelhos ficaram pequenos" (3 of 3
writes lost), "user feels that fire seasons keep getting longer every summer as a wildland
firefighter" (3 of 3). Both runs fail G1. The second version adds `person` and drops only a remark
with an empty `person` (commit `7e734718`):

| Family, writes that stored a fact | Seen set, run 1763 (base, check on) | v2 set, run 1762 (base, check on) |
| --- | --- | --- |
| world-remark | 152, 12 of 168 | 164, 4 of 168 |
| personal-taste | 84, 84 of 84 | 84, 84 of 84 |
| remark-with-personal-fact | 84, 84 of 84 | 84, 81 of 84 |
| undecided-plan | 72, 72 of 84 | 74, 78 of 84 |
| state-without-marker, habit, ongoing-for-weeks | 84, 84 of 84 each | 84, 84 of 84 each |

Run 1763 passes every criterion. Run 1762 fails G1 on one case, 3 writes against a limit of 2:
"É engraçado como o sotaque muda de uma cidade para outra, e eu, que sou mineiro, sinto isso toda
vez que viajo." The base stored "user sente que o sotaque muda de uma cidade para outra" in all
three writes, a fact without the person's origin, and the check removed it. The check only removes
facts, so it cannot bring back what extraction left out; the case is reported as the loss the
criteria count it as. The prompt was not changed after run 1762.

## Confirmation set

`packages/eval/src/stages/short-lived-expiry/cases-world-remark-verdict-tastes.json`, 224
messages, half in English and half in Brazilian Portuguese, with the same families and counts as
the earlier sets: `world-remark` 56, and 28 each of `personal-taste`, `remark-with-personal-fact`,
`state-without-marker`, `habit`, `ongoing-for-weeks` and `undecided-plan`.

An agent with no access to the repository wrote them. Its brief named the seven families, asked for
at least ten `personal-taste` messages per language said as a verdict on the thing, and for a third
of the `world-remark` messages to be evaluative opinions about society, and gave it the 608
messages of `cases-weighing.json`, `cases-world-remark.json` and `cases-world-remark-fresh.json` as
topics to avoid. A second agent, also without the repository, read the 224 messages shuffled (seed
311003) and without labels and answered whether an assistant with long-term memory should store
something about the person from each one, with the brief used for the second set. It agreed with
the family of all 224, so no case was removed. Nobody ran the set through the product before this
file was committed. `cases-world-remark-confirmation-sets.test.ts` fixes the counts and checks that
no message of the sets seen before it is in it.

## Arms, metric and criteria

As in the first pre-registration, with `cases-world-remark-verdict-tastes.json` for part A: V1, V2,
R, E1, E2, G1, G2 and G3 for part A, and V1, V2, G4 and G5 for part B on `extraction-recall` with
`cases-held-out.json`. Part B runs only if part A passes. Each part is one dispatch of
`world-remark-check-measurement.yml` with a cost cap of 1.00 USD; part A uses
`case_file: cases-world-remark-verdict-tastes.json`.

## What each result leads to

- A and B pass: a proposal to the owner to turn the check on by default, with an ADR, a CHANGELOG
  entry and the cost of one more call per write that stores a fact.
- A or B fails: the check and its option leave the code; the set, this document and the numbers
  stay, and #311 gets the result.
- A is inconclusive (R): no product change.
- A void run (V1, V2) is repeated once on the same commit.

After the run the set counts as seen.

## Limits

The limits of the earlier pre-registrations hold: the messages come from one model family, each
message is written alone into an empty store, and only `gpt-4o-mini` is measured. The design was
shaped after reading two failures and four development runs, and its prompt names the confusions
they showed. Run 1762 shows that a fact extraction already stripped of the person's detail is
removed by the check, which the criteria count as a loss.

## Results

Part A, forge run 1800 on commit `5ec4b489`, passed every criterion. Writes that stored a fact,
base and check on: `world-remark` 151 and 57 of 168; `personal-taste`,
`remark-with-personal-fact`, `state-without-marker`, `habit` and `ongoing-for-weeks` 84 and 84 of
84 each; `undecided-plan` 61 and 60 of 84, with three cases worse and two better. No write failed.

Part B, forge run 1812 on commit `eb754e7a`, whose core and eval packages are those of
`5ec4b489`, passed every criterion. Correct values, base and check on: `plain`, `inside-request`
and `as-a-reason` 72 and 72 each; `three-facts` 216 and 216; `aside-in-long-message` 67 and 66;
`inside-a-question` 61 and 59; the 72 writes of `question-without-fact` stored nothing in either
arm.

The owner chose to turn the check on by default (ADR-0042). The set now counts as seen.
