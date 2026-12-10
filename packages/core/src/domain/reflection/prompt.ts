/**
 * Reflection prompt builder per plan v0-4a-reflection-pipeline § T4.1 + ADR D11.
 *
 * Prompt structure (per blueprint Q5 + D11 — system-reminder pattern from the upstream v4 reflection cycle):
 *   System: "You are a reflection helper..." + scope-specific framing.
 *   User: source memories enumerated with IDs (UUID-as-int per the upstream anti-hallucination convention).
 *
 * Format constraint: every derived insight MUST cite at least one source ID
 * from the enumerated set. The model MUST NOT invent IDs (per plan D7 fail-fast
 * via T4.2 provenance validator).
 *
 */
import type { MemoryItem } from '../memory-item.js';
import type { Message } from '../message.js';
import type { Scope } from '../scope.js';

function scopeIdentifier(scope: Scope): string {
  switch (scope.kind) {
    case 'user':
      return `user "${scope.userId}"`;
    case 'session':
      return `session "${scope.sessionId}"${scope.userId !== undefined ? ` (user "${scope.userId}")` : ''}`;
    case 'agent':
      return `agent "${scope.agentId}"${scope.userId !== undefined ? ` (user "${scope.userId}")` : ''}`;
    case 'repo':
      // v0.6 (EC-4): RepoScope identifier for LLM prompt formatting in the
      // skills/consolidate flow per plan T4.1.
      return `repo "${scope.repoId}"`;
  }
}

function reflectionInstructions(scope: Scope): string {
  const subject = scopeIdentifier(scope);
  const lines: string[] = [];
  lines.push('You are a reflection helper for a personal memory system.');
  lines.push(
    `You are reviewing the recent memories of ${subject}. Your job is to consolidate ` +
      'overlapping or related observations into higher-order insights.',
  );
  lines.push('');
  lines.push('RULES (NON-NEGOTIABLE):');
  lines.push('  - Cite source memory IDs verbatim. Invent NO ids.');
  lines.push('  - Every output is an inference, never an independently verified operational record.');
  lines.push('  - Preserve uncertainty. A passing choice or tentative statement is not a lasting preference.');
  lines.push('  - Repeated summaries of the same source are not independent supporting evidence.');
  lines.push('  - Respect each source attribution. Assistant-authored claims about the user are not user-confirmed facts.');
  lines.push('  - Do not combine sources from different speakers into a claim attributed to one speaker.');
  lines.push('  - Every derived insight MUST reference at least one source ID via "derived_from".');
  lines.push('  - Return STRICT JSON: an array of objects { "text": string, "derived_from": string[] }.');
  lines.push('  - If no consolidation is possible (memories are unrelated), return an empty array [].');
  return lines.join('\n');
}

function reflectionSources(sourceMemories: readonly MemoryItem[]): string {
  const lines: string[] = [];
  lines.push(`SOURCE MEMORIES (${String(sourceMemories.length)} total):`);
  for (const m of sourceMemories) {
    const evidence = m.evidence === undefined ? 'unknown' : JSON.stringify(m.evidence);
    lines.push(
      `  - id="${m.id}" attributed_to="${m.attributedTo ?? 'unknown'}" evidence=${evidence}: ${m.text}`,
    );
  }
  lines.push('');
  lines.push('Respond with the JSON array. No prose, no preamble.');
  return lines.join('\n');
}

/**
 * Build the chat messages for one reflection call: the instructions as the system message and
 * the source memories as the user message. Providers such as Gemini's OpenAI-compatible endpoint
 * refuse a request that has no user message (#368), and the memories are data, not instructions.
 */
export function buildReflectionMessages(
  scope: Scope,
  sourceMemories: readonly MemoryItem[],
): readonly Message[] {
  return [
    { role: 'system', content: reflectionInstructions(scope) },
    { role: 'user', content: reflectionSources(sourceMemories) },
  ];
}

/**
 * Build the reflection prompt as one string: the system and user content of
 * {@link buildReflectionMessages} joined by a blank line. Kept for the prompt-shape tests.
 *
 * @returns prompt text ending with a JSON-array-expected directive.
 */
export function buildReflectionPrompt(
  scope: Scope,
  sourceMemories: readonly MemoryItem[],
): string {
  return buildReflectionMessages(scope, sourceMemories)
    .map((m) => m.content)
    .join('\n\n');
}
