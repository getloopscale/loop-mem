/**
 * Domain-error → HTTP envelope mapping (T1.6).
 *
 * Pure function: `mapDomainErrorToResponse(err: unknown)` translates any
 * thrown error into `{ status, body: { code, message, field? } }`. Wired
 * into `app.onError` via a thin Hono adapter (`src/server/app.ts`).
 *
 * EC-23 absorption: ANY error that's not mapped explicitly falls through to
 * the 500 INTERNAL_ERROR branch with a sanitized body. Raw `err.message`
 * (e.g. pg's `relation memories does not exist`) is NEVER echoed in the
 * response body. The unredacted message IS captured via `console.error`
 * for operator diagnosability — AFTER passing through `redactSecrets()`.
 *
 * EC-24 absorption: `redactSecrets()` strips `Bearer <token>` substrings
 * (case-insensitive per RFC 9110 §5.1 + OWASP logging guide) BEFORE any
 * value reaches `console.error`. Scope is bearer-only at P0; AWS keys /
 * Authorization headers / password fields are YAGNI and risk false
 * positives on legitimate memory content.
 *
 * @see Plan loopmem-standalone-p0 § T1.6 + ADR D11 + EC-23 + EC-24
 */
import { getLogger } from 'loopmem';
import {
  BiTemporalNotSupportedLocally,
  ContentTooLargeError,
  EmbedderError,
  EmptyScopeError,
  InvalidScope,
  IdempotencyConflict,
  MemoryJobUnavailable,
  InvalidSkillError,
  MemoryNotFound,
  MemoryStoreError,
  MessageLogNotConfigured,
  MissingScopeError,
  WorkspaceMismatch,
} from 'loopmem/contract';

export interface ErrorEnvelope {
  readonly code: string;
  readonly message: string;
  readonly field?: string;
}

export interface MappedErrorResponse {
  readonly status: number;
  readonly body: ErrorEnvelope;
}

/**
 * The model provider (embedder or LLM) rejected the server's credential with HTTP 401 or 403, so
 * the server runs degraded: the routes that need the provider answer 503 with this cause until the
 * provider accepts the credential again. The message names the HTTP status only, never the key or
 * the provider's own message, which can echo the key.
 */
export class ProviderCredentialRejected extends Error {
  override readonly name = 'ProviderCredentialRejected' as const;
  readonly code = 'PROVIDER_CREDENTIAL_REJECTED' as const;

  constructor(readonly providerStatus: 401 | 403) {
    super(
      `The model provider rejected the configured credential (HTTP ${String(providerStatus)}). ` +
        'Operations that need the embedder or the LLM are unavailable until the credential is fixed.',
    );
    Object.setPrototypeOf(this, ProviderCredentialRejected.prototype);
  }
}

/** How many `cause` links are followed when looking for a provider's HTTP status. */
const MAX_CAUSE_DEPTH = 5;

/**
 * The provider's HTTP status when the error, or one of its causes, is a provider client error
 * that rejected the credential (401 or 403), otherwise undefined. The openai SDK, which also talks
 * to every OpenAI-compatible provider, puts the HTTP status on the error as `status`. The same
 * rule decides the warm-up's rejection in the CLI (`credentialRejectionStatus`), so a key the
 * provider refuses gets one answer whether the warm-up or a request meets it first (#367).
 */
function providerCredentialRejectionStatus(err: unknown): 401 | 403 | undefined {
  let current: unknown = err;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH && current instanceof Error; depth++) {
    const status = (current as { status?: unknown }).status;
    if (status === 401 || status === 403) return status;
    current = current.cause;
  }
  return undefined;
}

const BEARER_TOKEN_PATTERN = /bearer\s+\S+/gi;

export function redactSecrets(input: string): string {
  return input.replace(BEARER_TOKEN_PATTERN, 'Bearer [REDACTED]');
}

function logSanitized(err: unknown): void {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  // EC-24 — redact BEFORE handing to console.error; logs are the only
  // place the original (sanitized) message survives. console.error is the
  // canonical structured-log sink for server boundary errors in the absence
  // of a wired OTel log signal (planned but out-of-scope for P0 / T1.6).
  getLogger().error({ error: redactSecrets(raw) }, '[loopmem] request failed');
}

export function mapDomainErrorToResponse(err: unknown): MappedErrorResponse {
  if (err instanceof MemoryJobUnavailable) return { status: 409, body: { code: 'JOB_UNAVAILABLE', message: err.message } };
  if (err instanceof IdempotencyConflict) return { status: 409, body: { code: 'IDEMPOTENCY_CONFLICT', message: err.message } };
  // Not logged per request: the server logs the rejection once, when the warm-up meets it.
  if (err instanceof ProviderCredentialRejected) return { status: 503, body: { code: err.code, message: err.message } };
  const rejectedStatus = providerCredentialRejectionStatus(err);
  if (rejectedStatus !== undefined) {
    // A request met the rejection (an LLM call with a local embedder never runs at warm-up). The
    // provider's own message is not logged, because OpenAI echoes part of the key in it.
    getLogger().error({ providerStatus: rejectedStatus }, '[loopmem] model provider rejected the credential');
    const rejected = new ProviderCredentialRejected(rejectedStatus);
    return { status: 503, body: { code: rejected.code, message: rejected.message } };
  }
  // Log first so even mapped errors leave an audit trail; redaction is applied.
  logSanitized(err);

  if (err instanceof InvalidScope || err instanceof EmptyScopeError || err instanceof MissingScopeError) {
    return { status: 422, body: { code: 'INVALID_SCOPE', message: 'Scope validation failed.' } };
  }
  if (err instanceof MemoryNotFound || err instanceof WorkspaceMismatch) {
    // WorkspaceMismatch → 404 (NOT 403/500): a cross-workspace target must not
    // leak its existence in another tenant (ADR D6 + OWASP IDOR). Defense-in-depth
    // behind the scoped-skill forget() workspace guard (skills-write-surface /review).
    return { status: 404, body: { code: 'MEMORY_NOT_FOUND', message: 'Memory not found.' } };
  }
  if (err instanceof ContentTooLargeError) {
    return { status: 413, body: { code: 'CONTENT_TOO_LARGE', message: 'Payload exceeds maximum allowed size.' } };
  }
  if (err instanceof BiTemporalNotSupportedLocally) {
    return {
      status: 501,
      body: { code: 'NOT_IMPLEMENTED', message: 'Feature not available on this runtime.' },
    };
  }
  if (err instanceof MessageLogNotConfigured) {
    return { status: 501, body: { code: 'MESSAGE_LOG_DISABLED', message: 'This server runs without the raw message log.' } };
  }
  if (err instanceof InvalidSkillError) {
    return { status: 422, body: { code: 'INVALID_SKILL', message: 'Skill payload validation failed.' } };
  }
  if (err instanceof MemoryStoreError || err instanceof EmbedderError) {
    return {
      status: 503,
      body: { code: 'SERVICE_UNAVAILABLE', message: 'Upstream service unavailable. Retry later.' },
    };
  }
  // Default: anything else (pg native errors, unknown throws) → 500 sanitized.
  // Message verbatim matches the pre-T1.6 EC-10 envelope (no trailing period)
  // so the T1.2 regression test `body.message === 'Internal server error'`
  // continues to pass without scope creep.
  return { status: 500, body: { code: 'INTERNAL_ERROR', message: 'Internal server error' } };
}
