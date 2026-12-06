import { afterEach, describe, expect, it, vi } from 'vitest';

import { resolveProviderRequestLimits } from './provider-request-limits.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

function clearEnv(): void {
  vi.stubEnv('LOOPMEM_LLM_TIMEOUT_MS', '');
  vi.stubEnv('LOOPMEM_EMBEDDING_TIMEOUT_MS', '');
  vi.stubEnv('LOOPMEM_PROVIDER_MAX_RETRIES', '');
}

describe('resolveProviderRequestLimits', () => {
  it('declares the defaults: 60 s for chat, 30 s for embeddings, 2 retries', () => {
    clearEnv();
    expect(resolveProviderRequestLimits('llm')).toEqual({ timeoutMs: 60_000, maxRetries: 2 });
    expect(resolveProviderRequestLimits('embedding')).toEqual({ timeoutMs: 30_000, maxRetries: 2 });
  });

  it('prefers the constructor option over the environment', () => {
    vi.stubEnv('LOOPMEM_LLM_TIMEOUT_MS', '1000');
    vi.stubEnv('LOOPMEM_PROVIDER_MAX_RETRIES', '5');
    expect(resolveProviderRequestLimits('llm')).toEqual({ timeoutMs: 1_000, maxRetries: 5 });
    expect(resolveProviderRequestLimits('llm', { timeoutMs: 2_000, maxRetries: 0 })).toEqual({
      timeoutMs: 2_000,
      maxRetries: 0,
    });
  });

  it.each([
    ['LOOPMEM_LLM_TIMEOUT_MS', '0'],
    ['LOOPMEM_EMBEDDING_TIMEOUT_MS', 'soon'],
    ['LOOPMEM_PROVIDER_MAX_RETRIES', '-1'],
  ])('refuses %s=%s', (name, value) => {
    clearEnv();
    vi.stubEnv(name, value);
    const kind = name === 'LOOPMEM_EMBEDDING_TIMEOUT_MS' ? 'embedding' : 'llm';
    expect(() => resolveProviderRequestLimits(kind)).toThrow(new RegExp(`${name} must be an integer`));
  });

  it('refuses a timeout option below 1 ms', () => {
    expect(() => resolveProviderRequestLimits('llm', { timeoutMs: 0 })).toThrow(/timeoutMs must be an integer/);
  });
});
