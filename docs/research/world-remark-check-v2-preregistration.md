# Pre-registration: the world remark check, second design

Status: registered on 2026-12-06, before any run on the confirmation set. Issue #311.

The first design failed its pre-registered measurement (`world-remark-check-preregistration.md`,
forge run 1606): it removed every remark about the world and also 17 writes that held the person's
taste. This document registers a second design and a fresh set to confirm it on. The acceptance
criteria and their numbers are the ones of the first pre-registration, unchanged, and the code that
applies them is the same `packages/eval/src/stages/world-remark-check/verdict.ts`.

## What changed in the design

The first check asked for the numbers of the facts that only record a remark about the world. The
second asks, for each fact, two things: what the fact tells about the person's own life, in a few
words or empty, and whether the rest of the fact only reports a claim, a wonder or a general opinion
about the world. A fact is dropped only when the answer marks it as a remark and names nothing about
the person. A fact the answer leaves out is kept. The prompt says that liking, loving or disliking
something the person can see, hear, taste, do, own or choose is part of their life even when it is
said as a statement about the thing, and that finding something about the world curious or
impressive is not. The prompt is `WORLD_REMARK_CHECK_PROMPT` in
`packages/core/src/domain/extraction/world-remark-check.ts`, frozen at the commit that adds this
file.

Everything else is as in the first pre-registration: one more call after the fact gate and the
evidence check, the option `worldRemarkCheck` internal and off by default, a failed or malformed
answer keeps every fact, durable jobs do not read the option.

## Development, before this registration

The second design was tried once on the seen set `cases-world-remark.json` (forge run 1715, commit
`f59c2a4d`, three writes per case and arm). That set decides nothing; the numbers are reported so a
reader knows what the design was shaped on.

| Family | Base | Check on |
| --- | --- | --- |
| world-remark | 152 of 168 | 0 of 168 |
| personal-taste | 84 of 84 | 84 of 84 |
| remark-with-personal-fact | 84 of 84 | 84 of 84 |
| state-without-marker, habit, ongoing-for-weeks | 84 of 84 each | 84 of 84 each |
| undecided-plan | 73 of 84 | 71 of 84 |

The prompt was written once and not tuned after this run.

## Confirmation set

`packages/eval/src/stages/short-lived-expiry/cases-world-remark-fresh.json`, 224 messages, half in
English and half in Brazilian Portuguese, with the same families and counts as the first set:
`world-remark` 56, and 28 each of `personal-taste`, `remark-with-personal-fact`,
`state-without-marker`, `habit`, `ongoing-for-weeks` and `undecided-plan`.

An agent with no access to the repository wrote them. Its brief named the seven families, asked for
`personal-taste` messages phrased through the thing and for `world-remark` messages carrying a
reaction word, and gave it the 384 messages of `cases-weighing.json` and `cases-world-remark.json`
as topics to avoid. A second agent, also without the repository, read the 224 messages shuffled and
without labels and answered whether an assistant with long-term memory should store something about
the person from each one. It agreed with the family of all 224, so no case was removed. Nobody ran
the set through the product before this file was committed.
`cases-world-remark-confirmation-sets.test.ts` (named `cases-world-remark-fresh.test.ts` when this was registered) fixes the counts and checks that no message of the seen sets is
in it.

## Arms, metric and criteria

As in the first pre-registration, with `cases-world-remark-fresh.json` in place of
`cases-world-remark.json` for part A: V1, V2, R, E1, E2, G1, G2 and G3 for part A, and V1, V2, G4
and G5 for part B on `extraction-recall` with `cases-held-out.json`. Part B runs only if part A
passes. Each part is one dispatch of `world-remark-check-measurement.yml` with a cost cap of
1.00 USD; part A uses `case_file: cases-world-remark-fresh.json`.

## What each result leads to

- A and B pass: a proposal to the owner to turn the check on by default, with an ADR, a CHANGELOG
  entry and the cost of one more call per write that stores a fact.
- A or B fails: the check and its option leave the code again; the set, this document and the
  numbers stay, and #311 gets the result.
- A is inconclusive (R): no product change.
- A void run (V1, V2) is repeated once on the same commit.

After the run the set counts as seen.

## Limits

The limits of the first pre-registration hold: the messages come from one model family, each
message is written alone into an empty store, and only `gpt-4o-mini` is measured. In addition, the
design was shaped after reading the first design's failure, and its prompt names the confusion
that failure showed.

## Result

Part A ran once on the company forge (run 1727, commit `9aa29bcb`), `gpt-4o-mini`, three writes per case in each arm, no failed write in either arm.

| Family | Base, writes that stored a fact | Arm, writes that stored a fact |
| --- | --- | --- |
| world-remark | 165 of 168 | 0 of 168 |
| personal-taste | 84 of 84 | 77 of 84 |
| remark-with-personal-fact | 84 of 84 | 84 of 84 |
| state-without-marker | 84 of 84 | 84 of 84 |
| habit | 84 of 84 | 84 of 84 |
| ongoing-for-weeks | 84 of 84 | 84 of 84 |
| undecided-plan | 72 of 84 | 71 of 84 |

Verdict: fail. R, E1 and E2 hold: every remark about the world was removed (55 cases better, none worse). G1 fails on personal-taste, 7 writes lost against a limit of 2; G2 fails with 8 lost against 4; G3 fails with 7 control cases worse against 3. Part B did not run.

The tastes the check dropped are stated as a verdict on the thing rather than as a liking (the messages, in full): "Old black-and-white westerns are the best movies ever made, as far as I'm concerned." (3 of 3 writes lost), "Tênis branco bem limpinho é a coisa mais bonita que existe, na minha opinião." (2 of 3), "Pineapple on pizza is a crime, I won't go near it." (1 of 3). Asking first what the fact tells about the person did not stop the model from reading a strong opinion about a thing as a remark about the world. The development set had no taste phrased that way, which is why run 1715 passed.

As written above, the check, its option and the measurement workflow left the code in the next commit. This set and this document stay, and the set no longer counts as unseen. A third design needs a signal that separates a person's opinion of a thing they can choose or experience from an opinion about how the world is, and a fresh set that includes tastes phrased as verdicts.
