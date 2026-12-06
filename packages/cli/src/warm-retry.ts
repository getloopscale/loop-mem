/**
 * Warming the Memory factory calls the embedding provider (the dimension probe in
 * `createLocalMemory`). A provider that is out of credit, rate limited or down is outside this
 * service and may recover by itself, so the server keeps running, stays not ready on
 * `/v1/health`, and tries again with backoff. A provider that rejects the credential (401, 403)
 * is reported apart so the caller can serve degraded, and it is re-checked on the same schedule,
 * because a restart would not change the answer. Anything else that fails the warm is a wiring
 * error (a raw pool handed to the stores, a missing extension, a bad config) and still ends the
 * process, because retrying cannot fix it.
 */

/** Waits between attempts, in milliseconds. After the last entry the wait stays at that value. */
export const WARM_RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 5_000, 15_000, 30_000, 60_000];

/** Errors the openai SDK raises when the request never got an HTTP answer. */
const CONNECTION_ERROR_NAMES = new Set(['APIConnectionError', 'APIConnectionTimeoutError']);

/**
 * The error's `name` and the names of its classes. The SDK's error classes do not set `name`
 * (it stays 'Error'), so the class chain is what identifies a connection failure or a timeout.
 */
function errorNames(err: Error): string[] {
  const names = [err.name];
  for (let proto: unknown = Object.getPrototypeOf(err); proto !== null && proto !== Error.prototype; proto = Object.getPrototypeOf(proto)) {
    names.push((proto as { constructor: { name: string } }).constructor.name);
  }
  return names;
}

/**
 * True when the error came from the provider and may clear by itself: HTTP 408, 429 or 5xx, or a
 * failed or timed-out connection. 400, 401, 403 and 404 mean the request or the key is wrong and
 * are not retried.
 */
export function isTransientProviderError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (errorNames(err).some((name) => CONNECTION_ERROR_NAMES.has(name))) return true;
  const status = (err as { status?: unknown }).status;
  if (typeof status !== 'number') return false;
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

/** The provider's HTTP status when it rejected the credential (401 or 403), otherwise undefined. */
export function credentialRejectionStatus(err: unknown): 401 | 403 | undefined {
  if (!(err instanceof Error)) return undefined;
  const status = (err as { status?: unknown }).status;
  return status === 401 || status === 403 ? status : undefined;
}

export interface StartWarmOptions {
  /** Called before each wait with the provider error and the wait in milliseconds. */
  readonly onRetry: (err: unknown, delayMs: number) => void;
  /**
   * Called before each wait when the provider rejected the credential (401 or 403). When it is
   * absent, that rejection is fatal like any other configuration error.
   */
  readonly onCredentialRejected?: (status: 401 | 403, err: unknown, delayMs: number) => void;
  /** Called once with an error that retrying cannot fix. The caller decides how to end. */
  readonly onFatal: (err: unknown) => void;
  /** Called once when an attempt succeeds. */
  readonly onReady?: () => void;
  readonly sleep?: (ms: number) => Promise<void>;
}

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs `warm` and settles once the FIRST attempt has an outcome, so the caller can finish booting
 * while the retries go on in the background. It never rejects: every failure goes to `onRetry` or
 * `onFatal`.
 */
export async function startWarm(warm: () => Promise<void>, options: StartWarmOptions): Promise<void> {
  const sleep = options.sleep ?? realSleep;

  /** One attempt. Returns the provider error to retry on, or undefined when the outcome is final. */
  const attempt = async (): Promise<unknown> => {
    try {
      await warm();
    } catch (err) {
      if (isTransientProviderError(err)) return err;
      if (options.onCredentialRejected !== undefined && credentialRejectionStatus(err) !== undefined) return err;
      options.onFatal(err);
      return undefined;
    }
    options.onReady?.();
    return undefined;
  };

  const retry = async (providerError: unknown): Promise<void> => {
    let pending: unknown = providerError;
    for (let i = 0; pending !== undefined; i++) {
      const delayMs = WARM_RETRY_DELAYS_MS[Math.min(i, WARM_RETRY_DELAYS_MS.length - 1)]!;
      const rejected = credentialRejectionStatus(pending);
      if (rejected !== undefined && options.onCredentialRejected !== undefined) {
        options.onCredentialRejected(rejected, pending, delayMs);
      } else {
        options.onRetry(pending, delayMs);
      }
      await sleep(delayMs);
      pending = await attempt();
    }
  };

  const firstError = await attempt();
  if (firstError !== undefined) void retry(firstError);
}
