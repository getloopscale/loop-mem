import { APIConnectionError, APIConnectionTimeoutError } from 'openai';
import { describe, expect, it, vi } from 'vitest';
import { credentialRejectionStatus, isTransientProviderError, startWarm, WARM_RETRY_DELAYS_MS } from '../warm-retry.js';

/** The shape the openai SDK throws: an Error carrying the HTTP status. */
function apiError(status: number, message = `${String(status)} provider error`): Error {
  return Object.assign(new Error(message), { status });
}

function namedError(name: string): Error {
  const err = new Error('connection failed');
  err.name = name;
  return err;
}

describe('isTransientProviderError', () => {
  it.each([429, 500, 502, 503, 408])('treats HTTP %i from the provider as transient', (status) => {
    expect(isTransientProviderError(apiError(status))).toBe(true);
  });

  it.each(['APIConnectionError', 'APIConnectionTimeoutError'])('treats %s as transient', (name) => {
    expect(isTransientProviderError(namedError(name))).toBe(true);
  });

  // The SDK's own error classes leave `name` as 'Error', so a check on `name` alone missed them.
  it('treats the connection errors the openai SDK throws as transient', () => {
    expect(isTransientProviderError(new APIConnectionError({ message: 'connect ECONNREFUSED' }))).toBe(true);
    expect(isTransientProviderError(new APIConnectionTimeoutError())).toBe(true);
  });

  it.each([400, 401, 403, 404])('treats HTTP %i as a configuration error', (status) => {
    expect(isTransientProviderError(apiError(status))).toBe(false);
  });

  it('treats an error without a status as a wiring error', () => {
    expect(isTransientProviderError(new Error('relation "memories" does not exist'))).toBe(false);
  });

  it('treats a thrown non-error as a wiring error', () => {
    expect(isTransientProviderError('boom')).toBe(false);
  });
});

describe('startWarm', () => {
  const noSleep = (): Promise<void> => Promise.resolve();

  it('resolves after a warm that succeeds on the first attempt', async () => {
    const warm = vi.fn().mockResolvedValue(undefined);
    const onFatal = vi.fn();
    await startWarm(warm, { onRetry: vi.fn(), onFatal, sleep: noSleep });
    expect(warm).toHaveBeenCalledTimes(1);
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('reports a wiring error on the first attempt as fatal', async () => {
    const wiring = new Error('raw pool handed to the stores');
    const onFatal = vi.fn();
    await startWarm(vi.fn().mockRejectedValue(wiring), { onRetry: vi.fn(), onFatal, sleep: noSleep });
    expect(onFatal).toHaveBeenCalledWith(wiring);
  });

  it('keeps retrying a provider error until the warm succeeds', async () => {
    const warm = vi
      .fn()
      .mockRejectedValueOnce(apiError(429, '429 You have no credits remaining'))
      .mockRejectedValueOnce(apiError(503))
      .mockResolvedValueOnce(undefined);
    const onRetry = vi.fn();
    const onFatal = vi.fn();
    let settled!: () => void;
    const done = new Promise<void>((r) => (settled = r));

    await startWarm(warm, { onRetry, onFatal, sleep: noSleep, onReady: () => settled() });
    await done;

    expect(warm).toHaveBeenCalledTimes(3);
    expect(onRetry).toHaveBeenNthCalledWith(1, expect.objectContaining({ status: 429 }), WARM_RETRY_DELAYS_MS[0]);
    expect(onRetry).toHaveBeenNthCalledWith(2, expect.objectContaining({ status: 503 }), WARM_RETRY_DELAYS_MS[1]);
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('settles the first attempt without waiting for the retries', async () => {
    const warm = vi.fn().mockRejectedValueOnce(apiError(429)).mockResolvedValue(undefined);
    let wake!: () => void;
    const sleep = (): Promise<void> => new Promise((r) => (wake = r));
    const onReady = vi.fn();

    await startWarm(warm, { onRetry: vi.fn(), onFatal: vi.fn(), sleep, onReady });

    expect(warm).toHaveBeenCalledTimes(1);
    expect(onReady).not.toHaveBeenCalled();
    wake();
    await vi.waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));
  });

  it('stops retrying and reports fatal when a retry hits a wiring error', async () => {
    const wiring = new Error('missing pgvector extension');
    const warm = vi.fn().mockRejectedValueOnce(apiError(429)).mockRejectedValueOnce(wiring);
    const onFatal = vi.fn();
    await startWarm(warm, { onRetry: vi.fn(), onFatal, sleep: noSleep });
    await vi.waitFor(() => expect(onFatal).toHaveBeenCalledWith(wiring));
    expect(warm).toHaveBeenCalledTimes(2);
  });

  it('backs off up to the last delay and stays there', async () => {
    const attempts = WARM_RETRY_DELAYS_MS.length + 2;
    const warm = vi.fn();
    for (let i = 0; i < attempts; i++) warm.mockRejectedValueOnce(apiError(429));
    warm.mockResolvedValue(undefined);
    const onRetry = vi.fn();
    const onReady = vi.fn();
    await startWarm(warm, { onRetry, onFatal: vi.fn(), sleep: noSleep, onReady });
    await vi.waitFor(() => expect(onReady).toHaveBeenCalled());
    const delays = onRetry.mock.calls.map((c) => c[1] as number);
    expect(delays.slice(0, WARM_RETRY_DELAYS_MS.length)).toEqual([...WARM_RETRY_DELAYS_MS]);
    expect(delays.slice(WARM_RETRY_DELAYS_MS.length)).toEqual([
      WARM_RETRY_DELAYS_MS.at(-1),
      WARM_RETRY_DELAYS_MS.at(-1),
    ]);
  });

  it('reports a rejected credential as fatal when the caller does not handle it', async () => {
    const rejected = apiError(401, '401 Incorrect API key provided');
    const onFatal = vi.fn();
    await startWarm(vi.fn().mockRejectedValue(rejected), { onRetry: vi.fn(), onFatal, sleep: noSleep });
    expect(onFatal).toHaveBeenCalledWith(rejected);
  });

  it('reports a rejected credential apart and re-checks it until the provider accepts it', async () => {
    const warm = vi
      .fn()
      .mockRejectedValueOnce(apiError(401))
      .mockRejectedValueOnce(apiError(403))
      .mockResolvedValueOnce(undefined);
    const onRetry = vi.fn();
    const onFatal = vi.fn();
    const onCredentialRejected = vi.fn();
    const onReady = vi.fn();

    await startWarm(warm, { onRetry, onFatal, onCredentialRejected, onReady, sleep: noSleep });
    await vi.waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));

    expect(onCredentialRejected).toHaveBeenNthCalledWith(1, 401, expect.objectContaining({ status: 401 }), WARM_RETRY_DELAYS_MS[0]);
    expect(onCredentialRejected).toHaveBeenNthCalledWith(2, 403, expect.objectContaining({ status: 403 }), WARM_RETRY_DELAYS_MS[1]);
    expect(onRetry).not.toHaveBeenCalled();
    expect(onFatal).not.toHaveBeenCalled();
  });
});

describe('credentialRejectionStatus', () => {
  it.each([401, 403] as const)('returns %i for a provider that rejected the credential', (status) => {
    expect(credentialRejectionStatus(apiError(status))).toBe(status);
  });

  it.each([400, 404, 429, 500])('returns undefined for HTTP %i', (status) => {
    expect(credentialRejectionStatus(apiError(status))).toBeUndefined();
  });

  it('returns undefined for an error without a status', () => {
    expect(credentialRejectionStatus(new Error('boom'))).toBeUndefined();
  });
});
