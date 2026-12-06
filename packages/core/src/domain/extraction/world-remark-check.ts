import type { Tracer } from '@opentelemetry/api';
import { z } from 'zod';

import type { LLM } from '../dip/llm.js';
import { emitEvent } from '../memory-event.js';
import type { Message } from '../message.js';

/**
 * An experiment, off unless `ExtractionDeps.worldRemarkCheck` is true: a narrow look at the facts
 * a write is about to store, asking of each one what it tells about the person's own life and
 * whether the rest only records a remark about the world.
 *
 * "It seems like fashion just keeps repeating itself every few decades." was stored as "user
 * observes that fashion keeps repeating itself every few decades" in about a third of the writes
 * (#311). The fact is true to what was said and tells nothing about the person's life. Rules
 * added to the extraction prompt for other slips each fixed one case and broke another (#298,
 * #302, #306), so this is a call of its own, and the extraction prompt is unchanged. It only
 * removes facts; it never adds or rewrites one. The first design asked only which facts were
 * remarks and also dropped the person's tastes (docs/research/world-remark-check-preregistration.md);
 * this one drops a fact only when the answer names nothing about the person. Whether it stays
 * depends on docs/research/world-remark-check-v2-preregistration.md.
 */
export const WORLD_REMARK_CHECK_PROMPT = [
  'You read what a person wrote to an assistant that keeps long-term memories about them, and a',
  'numbered list of facts drawn from it. Answer two things for each fact.',
  '"person": what the fact tells about the person\'s own life, in a few words, or "" when it tells',
  'nothing. Their own life is who they are, where they live or work, their family, health, pets or',
  'belongings, what they do, did or regularly do, what they like, love, enjoy, prefer, dislike or',
  'avoid, and what they plan, are weighing or are going through.',
  'Liking, loving or disliking something the person can see, hear, taste, do, own or choose is part',
  'of their life, even when it is said as a statement about the thing ("vinyl records sound warmer,',
  'I love them").',
  'Finding something about the world curious, strange, surprising or impressive is not part of',
  'their life: "person" is "" for it.',
  '"remark": true when the rest of the fact only reports a claim, a wonder or a general opinion about',
  'the world (nature, history, science, society, technology, how things are or tend to be).',
  'Reply with JSON: {"facts": [{"n": <fact number>, "person": "<...>", "remark": <true or false>}]},',
  'one entry per fact.',
].join(' ');

const ResponseSchema = z.object({
  facts: z.array(z.object({ n: z.number().int(), person: z.string(), remark: z.boolean() })),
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
 * Returns the facts minus those the check names as remarks about the world, in their order.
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
    // A fact is dropped only when the answer says it is a remark AND names nothing about the
    // person's life; a fact the answer leaves out is kept.
    remarks = new Set(parsed.facts.filter((f) => f.remark && f.person.trim() === '').map((f) => f.n));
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
