/**
 * Timeout and retry count of every call to an OpenAI-compatible provider.
 *
 * The openai SDK waits 10 minutes per attempt by default and retries twice, so a provider
 * that accepts the connection and never answers held a remember, recall or reflect for up to
 * half an hour, together with its database connection. These limits are explicit instead.
 * The SDK still does the retrying (408, 409, 429, 5xx and connection failures, with
 * exponential backoff); the longest a call can take is about `(maxRetries + 1) * timeoutMs`
 * plus the backoff between attempts.
 *
 * Precedence: constructor option, then environment, then the default below.
 */

/** Per-attempt timeout and retry count handed to the openai client. */
export interface ProviderRequestLimits {
  readonly timeoutMs: number;
  readonly maxRetries: number;
}

/** Optional overrides accepted by the provider adapters' constructors. */
export interface ProviderRequestLimitOptions {
  /** Milliseconds one attempt may take before the client aborts it. */
  readonly timeoutMs?: number;
  /** Attempts after the first one, for errors the SDK treats as retryable. */
  readonly maxRetries?: number;
}

/** Chat completions (extraction, judging, consolidation). Env: `LOOPMEM_LLM_TIMEOUT_MS`. */
export const DEFAULT_LLM_TIMEOUT_MS = 60_000;
/** Embedding calls. Env: `LOOPMEM_EMBEDDING_TIMEOUT_MS`. */
export const DEFAULT_EMBEDDING_TIMEOUT_MS = 30_000;
/** The SDK default, written down. Env: `LOOPMEM_PROVIDER_MAX_RETRIES`. */
export const DEFAULT_PROVIDER_MAX_RETRIES = 2;

const TIMEOUT_ENV = { llm: 'LOOPMEM_LLM_TIMEOUT_MS', embedding: 'LOOPMEM_EMBEDDING_TIMEOUT_MS' } as const;
const DEFAULT_TIMEOUT = { llm: DEFAULT_LLM_TIMEOUT_MS, embedding: DEFAULT_EMBEDDING_TIMEOUT_MS } as const;

function checked(name: string, value: number, minimum: number): number {
  if (!Number.isInteger(value) || value < minimum) {
    throw new RangeError(`${name} must be an integer of at least ${String(minimum)}; got ${String(value)}`);
  }
  return value;
}

function fromEnv(name: string, minimum: number): number | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < minimum) {
    throw new RangeError(`${name} must be an integer of at least ${String(minimum)}; got ${JSON.stringify(raw)}`);
  }
  return value;
}

/**
 * Resolves the limits for one kind of provider call.
 *
 * @throws {RangeError} when an option or a set environment variable is out of range: a timeout
 *   below 1 ms or a negative retry count.
 */
export function resolveProviderRequestLimits(
  kind: 'llm' | 'embedding',
  options: ProviderRequestLimitOptions = {},
): ProviderRequestLimits {
  const timeoutMs =
    options.timeoutMs !== undefined
      ? checked('timeoutMs', options.timeoutMs, 1)
      : (fromEnv(TIMEOUT_ENV[kind], 1) ?? DEFAULT_TIMEOUT[kind]);
  const maxRetries =
    options.maxRetries !== undefined
      ? checked('maxRetries', options.maxRetries, 0)
      : (fromEnv('LOOPMEM_PROVIDER_MAX_RETRIES', 0) ?? DEFAULT_PROVIDER_MAX_RETRIES);
  return { timeoutMs, maxRetries };
}
