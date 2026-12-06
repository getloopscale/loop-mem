/**
 * Health endpoints: `/v1/health` (liveness), `/v1/health/ready` (readiness: database and model
 * provider) and `/v1/health/db` (the database check alone).
 *
 * - EC-16 (document): no caching; query-each-time. Acceptable for low-frequency
 *   probes. Honest disclosure: a future cycle MAY add caching if probe cost
 *   grows.
 * - EC-17: `/v1/health/db` wraps `dbProbe` in 2s timeout via `Promise.race`.
 *   When `dbProbe` is not provided (no consumer wiring), returns 503 — the
 *   composition root MUST inject the probe (per ADR D11 DIP discipline,
 *   `src/server/` does not import `pg`).
 */
import type { Context } from 'hono';

import type { ProviderCredentialRejected } from '../errors.js';

const DB_PROBE_TIMEOUT_MS = 2_000;

/** Returns why the model provider is unusable, or undefined while it is usable or still warming. */
export type ProviderFailureProbe = () => ProviderCredentialRejected | undefined;

const PROVIDER_CREDENTIAL_REJECTED = 'provider_credential_rejected';

function providerFailureBody(failure: ProviderCredentialRejected) {
  return { status: 'failed', reason: PROVIDER_CREDENTIAL_REJECTED, message: failure.message } as const;
}

export function healthHandler(
  c: Context,
  readinessProbe?: () => boolean,
  providerFailureProbe?: ProviderFailureProbe,
): Response {
  // Liveness stays 200 when the provider rejected the credential: restarting the process does not
  // change the provider's answer and only turns a degraded server into a crash loop (#328). The
  // body names the failure so whoever reads the probe sees the cause.
  const providerFailure = providerFailureProbe?.();
  if (providerFailure !== undefined) {
    return c.json({ status: 'degraded', provider: providerFailureBody(providerFailure) }, 200);
  }
  // EC-33 absorption (T2.3): when the composition root injects a readiness
  // probe (typically: "Memory factory finished warming"), return 503 while
  // the probe returns false. Avoids "container says healthy but Memory not
  // ready" race during cold-start before `loopmem server` is wired in K8s
  // with a readinessProbe pointing here. When no probe injected (legacy
  // composition roots without warm-up async), fall through to 200.
  if (readinessProbe !== undefined && !readinessProbe()) {
    return c.json({ status: 'unavailable', reason: 'warming_up' }, 503);
  }
  return c.json({ status: 'ok' }, 200);
}

export async function healthDbHandler(
  c: Context,
  dbProbe: (() => Promise<void>) | undefined,
): Promise<Response> {
  if (dbProbe === undefined) {
    return c.json({ status: 'unavailable', reason: 'no_probe_configured' }, 503);
  }
  try {
    await Promise.race([
      dbProbe(),
      new Promise<void>((_, reject) =>
        setTimeout(() => reject(new Error('db_probe_timeout')), DB_PROBE_TIMEOUT_MS),
      ),
    ]);
    return c.json({ status: 'ok' }, 200);
  } catch {
    return c.json({ status: 'unavailable' }, 503);
  }
}

/**
 * Readiness: the database answers AND the model provider accepts the credential. A server whose
 * provider rejects its key cannot remember or recall, so it is not ready, even though it stays
 * live and keeps serving the routes that do not need the provider.
 */
export async function healthReadyHandler(
  c: Context,
  dbProbe: (() => Promise<void>) | undefined,
  providerFailureProbe?: ProviderFailureProbe,
): Promise<Response> {
  const providerFailure = providerFailureProbe?.();
  if (providerFailure !== undefined) {
    return c.json(
      { status: 'unavailable', reason: PROVIDER_CREDENTIAL_REJECTED, provider: providerFailureBody(providerFailure) },
      503,
    );
  }
  return healthDbHandler(c, dbProbe);
}
