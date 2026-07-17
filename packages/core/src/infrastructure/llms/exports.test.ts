/**
 * Subpath export smoke test for `loopmem/llms` + `.../stub` +
 * `.../openai` (adapters-openai-cycle-2 § T2.1 extension).
 *
 */
import { describe, it, expect } from 'vitest';

import { OpenAILLM as FromOpenAI } from './openai.js';
import { DeterministicStubLLM as FromStub } from './stub.js';

import { DeterministicStubLLM, OpenAILLM } from './index.js';

describe('loopmem/llms subpath', () => {
  it('barrel re-exports DeterministicStubLLM', () => {
    expect(DeterministicStubLLM).toBeDefined();
  });

  it('barrel export equals direct stub import', () => {
    expect(DeterministicStubLLM).toBe(FromStub);
  });

  it('barrel re-exports OpenAILLM (adapters-openai-cycle-2 § T2.1)', () => {
    expect(OpenAILLM).toBeDefined();
  });

  it('OpenAILLM barrel export equals direct openai import', () => {
    expect(OpenAILLM).toBe(FromOpenAI);
  });
});
