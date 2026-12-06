import type { Tracer } from '@opentelemetry/api';
import { z } from 'zod';

import type { LLM } from '../dip/llm.js';
import { emitEvent } from '../memory-event.js';
import type { Message } from '../message.js';

/**
 * An experiment, off unless `ExtractionDeps.worldRemarkCheck` is true: a narrow look at the facts
 * a write is about to store, asking which of them only record a remark the person made about the
 * world.
 *
 * "It seems like fashion just keeps repeating itself every few decades." was stored as "user
 * observes that fashion keeps repeating itself every few decades" in about a third of the writes
 * (#311). The fact is true to what was said and tells nothing about the person's life. Rules
 * added to the extraction prompt for other slips each fixed one case and broke another (#298,
 * #302, #306), so this is a call of its own, with one question, and the extraction prompt is
 * unchanged. It only removes facts; it never adds or rewrites one. Whether it stays depends on
 * the pre-registered measurement in docs/research/world-remark-check-preregistration.md.
 */
export const WORLD_REMARK_CHECK_PROMPT = [
  'You read what a person wrote to an assistant that keeps long-term memories about them, and a',
  'numbered list of facts drawn from it.',
  'Name the facts that only record a remark, a wonder or a general opinion the person voiced about',
  'the world (nature, history, science, society, technology, how things are or tend to be) and say',
  'nothing about the person\'s own life.',
  'Finding something about the world curious, strange, surprising or impressive is such a remark,',
  'not a taste of the person.',
  'A fact tells something about the person\'s life when it gives who they are, where they live or',
  'work, their family, health, pets or belongings, what they do, did or regularly do, what they like',
  'or dislike, what they plan, are weighing or are going through. Never name such a fact, even when',
  'it also mentions the world.',
  'Reply with JSON: {"remarks": [<the numbers of the facts that only record a remark about the',
  'world>]}. When there is none, reply {"remarks": []}.',
].join(' ');

const ResponseSchema = z.object({ remarks: z.array(z.number().int()) });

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
    remarks = new Set(ResponseSchema.parse(typeof raw === 'string' ? JSON.parse(raw) : raw).remarks);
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
