/**
 * Public subpath `loopmem/reranker-local` — local cross-encoder
 * reranker. Surfaces `CrossEncoderReranker` (the default `Reranker` impl,
 * cross-encoder via `@xenova/transformers`) so consumers can:
 *   - Wire it into `createLocalMemory({ reranker })`, then opt in per recall
 *     via `recall({ rerank: {} })`.
 *
 * Mirrors the `embedders/local` + `cache-pg` subpath-isolation precedent
 * (plan ADR D5 — the default `loopmem` barrel does NOT pull this
 * module, nor `@xenova/transformers`, transitively).
 *
 * @see .claude/knowledge-base/plans/cross-encoder-reranker-plan.md § T3.2 + ADR D5
 * @see package.json#exports."./reranker-local"
 */

export {
  CrossEncoderReranker,
  type CrossEncoderRerankerOptions,
} from './cross-encoder.js';
