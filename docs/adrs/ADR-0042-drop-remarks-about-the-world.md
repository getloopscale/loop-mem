# ADR-0042: A write drops the facts that only record a remark about the world

Status: Accepted (2026-12-07). Issue #311.

## Context

Extraction stores what a person says about the world as a fact about them. "It seems like fashion
just keeps repeating itself every few decades." became "user observes that fashion keeps
repeating itself every few decades" in about a third of the writes. The fact is true to what was
said and tells nothing about the person, and it competes in recall with what does. Rules added to
the extraction prompt for other slips each fixed one case and broke another (#298, #302, #306),
so the fix is a call of its own after extraction, which only removes facts.

Two earlier designs failed their pre-registered measurements by also dropping the person's tastes
(`docs/research/world-remark-check-preregistration.md`,
`docs/research/world-remark-check-v2-preregistration.md`).

## Decision

After the fact gate and the evidence check, a write that stores at least one fact makes one more
call (`WORLD_REMARK_CHECK_PROMPT` in `packages/core/src/domain/extraction/world-remark-check.ts`).
For each fact the answer gives a kind (`life`, `taste` or `remark`) and `person`, what the fact
tells about the person in a few words or empty. A fact is not stored when its kind is `remark` and
`person` is empty.

- On by default. `createLocalMemory({ worldRemarkCheck: false })` turns it off.
- A write attributed to the assistant (`attributedTo: 'assistant'`) is not checked: the
  measurement covered only messages people wrote.
- A failed or malformed answer keeps every fact, and a fact the answer leaves out is kept.
- Durable jobs go through the same write path and run it too.

## Evidence

Pre-registered in `docs/research/world-remark-check-v3-preregistration.md` before any run on its
confirmation set; three writes per case and arm on `gpt-4o-mini`; both parts passed every
criterion (Observed).

| Part A, run 1800, 224 new messages | Writes that stored a fact, base | Check on |
| --- | --- | --- |
| world-remark (168 writes) | 151 | 57 |
| personal-taste, remark-with-personal-fact, state-without-marker, habit, ongoing-for-weeks (84 each) | 84 | 84 |
| undecided-plan (84) | 61 | 60 (3 lost, 2 gained) |

| Part B, run 1812, `cases-held-out.json` | Correct values, base | Check on |
| --- | --- | --- |
| plain, inside-request, as-a-reason (72 each) | 72 | 72 |
| three-facts (216) | 216 | 216 |
| aside-in-long-message (72) | 67 | 66 |
| inside-a-question (72) | 61 | 59 |
| question without a fact, writes that stored nothing (72) | 72 | 72 |

## Consequences

- One more `gpt-4o-mini` call on every write that stores a fact: about 500 input tokens and a few
  dozen output tokens, near 0.0001 USD at list price (Inferred from the prompt length; the run's
  cost ledger does not split the arms), and the latency of one more call on the write path.
- A remark the person made stays in the raw message log, so `searchMessages` still finds it.
- A fact that extraction already stripped of the person's detail is removed with the remark, which
  the criteria count as a loss (run 1762 in the pre-registration).
- The measurement covers `gpt-4o-mini` only, and each message was written alone into an empty
  store.
