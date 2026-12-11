/**
 * Since the world remark check came back on by default (f59c2a4d, ADR-0042), every write that
 * yields facts makes one more LLM call after extraction. Extraction stubs that queue answers or
 * read a call by position answer that call here, so their queue and their call indexes keep
 * counting extraction calls only.
 */
import { WORLD_REMARK_CHECK_PROMPT } from '../../../packages/core/src/domain/extraction/world-remark-check.js';

/** True for a call of the world remark check that runs after extraction. */
export const isWorldRemarkCheck = (messages: readonly { readonly content: string }[]): boolean =>
  messages[0]?.content === WORLD_REMARK_CHECK_PROMPT;

/** The answer a stub gives to the check: no fact is a remark, so every fact is kept. */
export const NO_REMARKS = { facts: [] } as const;
