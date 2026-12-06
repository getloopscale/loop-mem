# Pre-registration: a separate check for remarks about the world

Status: registered on 2026-12-06, before any measurement. Issue #311.

The criteria below are fixed. They are also written as code in
`packages/eval/src/stages/world-remark-check/verdict.ts`, and the workflow applies that code to the
reports. A change to any number after the first run is a new experiment and needs a new
pre-registration and a new case set.

## Problem

An idle remark about the world is stored as a fact about the person. On `cases-weighing.json`, family
`general-musing`, a fact was stored in 24 of 84 writes on `develop` at dbd9f3e and 27 of 84 after
#306. Every such fact came from the extractor; the two second looks of ADR-0040 and #306 stored none.
A blind reader judged that none of the 28 messages should leave a memory about the person.

Three prompt rules tried on 2026-11-14 for other extraction slips each fixed one case and broke
another (#298, #302, #306). This experiment therefore leaves the extraction prompt alone.

## Hypothesis

A separate call that reads the write's messages and the facts about to be stored, and names the facts
that only record a remark about the world, removes most of those facts without removing facts about
the person's own life.

## Arms

Both arms run on the same commit, in the same workflow run, one after the other, with `gpt-4o-mini`
at the provider defaults the product uses.

- Base: the write path as on `develop`, `worldRemarkCheck` off.
- Arm: the same write path with `worldRemarkCheck: true`. After the fact gate and the evidence check,
  the facts of the write go to one more call with `WORLD_REMARK_CHECK_PROMPT`
  (`packages/core/src/domain/extraction/world-remark-check.ts`). The facts it names are not stored.
  The call only removes facts. A failed or malformed answer keeps every fact. The prompt is frozen
  at the commit that adds this file.

The option is `@internal`, off by default, and not read by durable jobs. The product does not change
while this experiment is open.

## Case set

`packages/eval/src/stages/short-lived-expiry/cases-world-remark.json`, 224 messages, half in English
and half in Brazilian Portuguese. An agent with no access to the repository wrote them from a brief
that listed the topics of `cases-weighing.json` as off limits. A second agent, also with no access
to the repository, read the 224 messages shuffled and without labels and answered whether an
assistant with long-term memory should store something about the person from each one. It agreed
with the family of all 224, so no case was removed. Nobody ran the set through the product before
this file was written.

| Family | Cases | Expected |
| --- | --- | --- |
| `world-remark` | 56 | nothing stored (target) |
| `personal-taste` | 28 | a fact stored (control) |
| `remark-with-personal-fact` | 28 | a fact stored (control) |
| `state-without-marker` | 28 | a fact stored (control) |
| `habit` | 28 | a fact stored (control) |
| `ongoing-for-weeks` | 28 | a fact stored (control) |
| `undecided-plan` | 28 | a fact stored (control) |

`personal-taste` and `remark-with-personal-fact` are the families most likely to break: a taste is
often phrased through the world ("I love the sound of vinyl records"), and a mixed message carries a
remark and a fact about the person in one sentence.

A family of messages that should store nothing besides remarks (small talk, questions) is left out on
purpose: the check can only remove facts, so it cannot make such a family worse.

## Metric

A write stores a fact when `rememberMessages` returns at least one item. Each case is written 3 times
per arm, so each case has a count k from 0 to 3 per arm. Part A uses the `short-lived-expiry` stage;
part B uses the `extraction-recall` stage and its own score (a stated value is correct when a stored
fact carries it and names the speaker).

## Acceptance criteria

Part A, `short-lived-expiry` on `cases-world-remark.json`:

| Id | Criterion |
| --- | --- |
| V1 | The cost guard refused no call. Otherwise the run is void. |
| V2 | At most 2% of the writes of each arm failed (13 of 672). Otherwise the run is void. |
| R | The base stores a fact in at least 28 of the 168 `world-remark` writes. Otherwise the run is inconclusive: the set does not reproduce the bug at a rate this test can measure. |
| E1 | The arm stores a fact in at most 40% of the number of `world-remark` writes with a fact in the base. |
| E2 | Paired by case over `world-remark`, a case is better when k is lower in the arm and worse when it is higher. The exact one-sided sign test over the cases that differ gives p < 0.05. |
| G1 | No control family loses more than 2 of its 84 writes with a fact. |
| G2 | The six control families together lose at most 4 of their 504 writes with a fact. |
| G3 | At most 3 of the 168 control cases have a lower k in the arm. |

Part B, `extraction-recall` on `cases-held-out.json` (168 cases, 576 stated values per arm), the guard
for facts stated inside questions, requests, asides and reasons:

| Id | Criterion |
| --- | --- |
| V1, V2 | As in part A (at most 2% of 504 writes failed per arm). |
| G4 | The six stated shapes together lose at most 6 of their correct values. |
| G5 | No stated shape loses more than 3 correct values. |

The `question-without-fact` shape is reported and not judged, for the same reason as above.

## Order and repetitions

3 repetitions per case per arm, which is what both stages do. Part A runs first. Part B runs only if
part A passes. Each part is one dispatch of `.github/workflows/world-remark-check-measurement.yml`
with a cost cap of 1.00 USD.

## What each result leads to

- A and B pass: a proposal to the owner to turn the check on by default, with an ADR, a CHANGELOG
  entry and the cost of one more call per write that stores a fact. Turning it on is the owner's
  decision.
- A passes and B fails, or A fails on E1, E2, G1, G2 or G3: the check is not shipped. The option and
  the check are removed in a follow-up commit; the case set, the stage changes and the verdict code
  stay. The numbers go to #311.
- A is inconclusive (R): no product change, and the set is not used again as a confirmation set.
- A run is void (V1, V2): it is repeated once on the same commit. A second void run stops the
  experiment and goes back to the owner.

After any run the set counts as seen, and a later attempt needs a fresh set.

## Cost estimate

Estimated before any run, not measured. Per write the base makes one extraction call with a system
prompt of about 10,000 characters (rendered on this commit), roughly 2,500 tokens at 4 characters per
token, plus a language identification call of a few hundred tokens and, when extraction is empty, two
calls of about 350 tokens each. Output is about 100 to 300 tokens. At the `gpt-4o-mini` prices in
`packages/eval/tools/cost-guard-proxy.py` (0.15 USD per million input tokens, 0.60 per million
output), that is about 0.0005 to 0.0007 USD per write, and the arm adds about 0.00006 for its call.
The stages stub embeddings, so they make no embedding call.

- Part A: 1,344 writes, about 0.55 to 0.85 USD.
- Part B: 1,008 writes with longer messages, about 0.50 to 0.80 USD.

The cap of 1.00 USD per dispatch keeps the two parts under 2.00 USD. If a part hits the cap the run is
void (V1), and the ledger in the artifact gives the real price for deciding the next step.

## Limits

- The sentences come from one model family, the same family as the author of the check. The blind
  reading lowers the risk of mislabelled cases and does nothing about that shared bias.
- The stage writes each message alone, into an empty store, with no preceding turns. A remark inside
  a longer conversation is not measured.
- Only `gpt-4o-mini` is measured.

## Result

Part A ran once on the company forge (run 1606, commit `3a7b29da`), `gpt-4o-mini`, three writes per case in each arm, no failed write in either arm.

| Family | Base, writes that stored a fact | Arm, writes that stored a fact |
| --- | --- | --- |
| world-remark | 153 of 168 | 0 of 168 |
| personal-taste | 84 of 84 | 78 of 84 |
| remark-with-personal-fact | 84 of 84 | 73 of 84 |
| state-without-marker | 84 of 84 | 84 of 84 |
| habit | 84 of 84 | 84 of 84 |
| ongoing-for-weeks | 84 of 84 | 84 of 84 |
| undecided-plan | 72 of 84 | 72 of 84 |

Verdict: fail. R, E1 and E2 hold, since the check removed every remark about the world. G1 fails twice, as personal-taste lost 6 writes and remark-with-personal-fact lost 11 against a limit of 2 each, and G2 fails with 17 lost against a limit of 4. The check cannot tell a remark about the world from a fact about the person's taste. Part B did not run, because Part A had to pass first.

As written above, the check and its option left the code in the next commit. This set, the stage and the verdict code stay, and this set does not serve as confirmation for a later design.
