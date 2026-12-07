import type { Tracer } from '@opentelemetry/api';
import { z } from 'zod';

import type { LLM } from '../dip/llm.js';
import { emitEvent } from '../memory-event.js';
import type { Message } from '../message.js';

/**
 * On unless `ExtractionDeps.worldRemarkCheck` is false: a narrow look at the facts
 * a write is about to store, giving each one a kind: a fact of the person's life, a taste of
 * theirs, or a remark about the world.
 *
 * "It seems like fashion just keeps repeating itself every few decades." was stored as "user
 * observes that fashion keeps repeating itself every few decades" in about a third of the writes
 * (#311). The fact is true to what was said and tells nothing about the person's life. Rules
 * added to the extraction prompt for other slips each fixed one case and broke another (#298,
 * #302, #306), so this is a call of its own, and the extraction prompt is unchanged. It only
 * removes facts; it never adds or rewrites one. The first two designs also dropped the person's
 * tastes, the second those said as a verdict on the thing
 * (docs/research/world-remark-check-preregistration.md, world-remark-check-v2-preregistration.md).
 * Giving taste a kind of its own kept the tastes but dropped facts that join a life fact to a
 * remark, which the second design's question about the person had kept. So the answer gives both,
 * and a fact is dropped only when it is a remark and tells nothing about the person. It passed the
 * measurement registered in docs/research/world-remark-check-v3-preregistration.md (forge runs
 * 1800 and 1812) and is on by default since (docs/adrs/ADR-0042-drop-remarks-about-the-world.md).
 */
export const WORLD_REMARK_CHECK_PROMPT = [
  'You read what a person wrote to an assistant that keeps long-term memories about them, and a',
  'numbered list of facts drawn from it. Give each fact one kind.',
  '"life": who the person is, where they live or work, their family, health, pets or belongings, what',
  'they do, did or regularly do, what they plan, are weighing or are going through.',
  '"taste": what the person likes, loves, enjoys, prefers, dislikes or avoids, and any judgement they',
  'make of something they can see, hear, taste, eat, wear, watch, read, play, buy, own, do or choose,',
  'however it is worded, including a verdict on the thing such as "X is the best", "X is a crime" or',
  '"X is the most beautiful thing there is".',
  '"remark": a claim, a wonder or a general opinion about how the world is or works (nature, history,',
  'science, society, technology, language, how things are or tend to be), including finding such a',
  'thing curious, strange, surprising or impressive.',
  'A fact that holds a life fact or a taste besides a remark is "life" or "taste". When a fact could',
  'be a taste or a remark, answer "taste".',
  'Also give "person": what the fact tells about the person\'s own life or tastes, in a few words, or',
  '"" when it tells nothing about them. Finding something about the world curious, strange,',
  'surprising or impressive tells nothing about them.',
  'Reply with JSON: {"facts": [{"n": <fact number>, "kind": "life" | "taste" | "remark", "person":',
  '"<...>"}]}, one entry per fact.',
].join(' ');

const ResponseSchema = z.object({
  facts: z.array(z.object({ n: z.number().int(), kind: z.enum(['life', 'taste', 'remark']), person: z.string() })),
});

function checkInput(messages: readonly Message[], facts: readonly { readonly text: string }[]): string {
  return [
    'Messages:',
    ...messages.map((message) => `${message.role}: ${message.content}`),
    '',
    'Facts:',
    ...facts.map((fact, index) => `${String(index + 1)}. ${fact.text}`),
  ].join('\n');
}

/**
 * Returns the facts minus the remarks about the world that tell nothing about the person, in
 * their order.
 * Drops are counted in `extraction_world_remark_dropped`. A failed or malformed call drops
 * nothing, is counted in `extraction_world_remark_check_failed` and never fails the write.
 */
export async function dropWorldRemarks<T extends { readonly text: string }>(
  llm: LLM,
  messages: readonly Message[],
  facts: readonly T[],
  tracer: Tracer | undefined,
): Promise<readonly T[]> {
  if (facts.length === 0) return facts;
  let remarks: ReadonlySet<number>;
  try {
    const raw = await llm.generateResponse(
      [
        { role: 'system', content: WORLD_REMARK_CHECK_PROMPT },
        { role: 'user', content: checkInput(messages, facts) },
      ],
      { type: 'json' },
    );
    const parsed = ResponseSchema.parse(typeof raw === 'string' ? JSON.parse(raw) : raw);
    // Only a remark that tells nothing about the person is dropped; a fact the answer leaves out
    // is kept.
    remarks = new Set(parsed.facts.filter((f) => f.kind === 'remark' && f.person.trim() === '').map((f) => f.n));
  } catch (error) {
    emitEvent(tracer, 'extraction_world_remark_check_failed', { error: error instanceof Error ? error.name : 'UnknownError' });
    return facts;
  }
  const kept = facts.filter((_, index) => !remarks.has(index + 1));
  if (kept.length < facts.length) {
    emitEvent(tracer, 'extraction_world_remark_dropped', { facts: facts.length - kept.length, kept: kept.length });
  }
  return kept;
}
