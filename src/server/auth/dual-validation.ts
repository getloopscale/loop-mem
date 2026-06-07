/**
 * dualValidationAuth — Camada 3 Hono middleware that routes Bearer
 * tokens based on prefix-shape: `loopscale_live_*` → ApiKeyAuthVerifier
 * (SHA-256 lookup); else → OidcAuthVerifier (RFC 7662 introspection).
 *
 * Plan: `loopmem-faang-auth-lifecycle` § T3.1 + ADR D1 (ADR-0013).
 *
 * **EC-1 absorption (fallthrough policy):** when a token has the
 * `loopscale_live_` prefix BUT fails the shape regex
 * (`/^loopscale_live_[A-Za-z0-9_-]{40,}$/` — prefix + at least 40 base64url
 * chars), the middleware logs `prefix_collision_detected` AND falls
 * through to the OIDC verifier. This handles the rare case where an
 * external OIDC issuer happens to mint tokens starting with the
 * `loopscale_live_` literal — without fallthrough, legitimate consumers
 * would be silently 401'd.
 *
 * @see .claude/knowledge-base/plans/loopmem-faang-auth-lifecycle-plan.md § T3.1
 * @see .claude/knowledge-base/reviews/loopmem-faang-auth-lifecycle-edge-cases-2026-06-07.md § EC-1
 */
import type { MiddlewareHandler } from 'hono';

import type { AuthVerifier } from '../../core/dip/auth-verifier.js';

/** EC-1 — shape regex: prefix + at least 40 base64url chars (loopscale_live_* canonical 43). */
const LOOPSCALE_LIVE_SHAPE = /^loopscale_live_[A-Za-z0-9_-]{40,}$/;
const LOOPSCALE_LIVE_PREFIX = 'loopscale_live_';

export interface DualValidationOptions {
  /** Verifier for loopscale_live_* keys (typically ApiKeyAuthVerifier). */
  readonly apiKey?: AuthVerifier;
  /** Verifier for non-loopscale_live_ Bearers (typically OidcAuthVerifier). */
  readonly oidc?: AuthVerifier;
  /** Injection seam for tests; defaults to console.warn. */
  readonly logWarn?: (msg: string, details: Record<string, unknown>) => void;
}

function extractBearer(header: string | undefined): string | null {
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? (match[1] ?? null) : null;
}

export function dualValidationAuth(opts: DualValidationOptions): MiddlewareHandler {
  const logWarn = opts.logWarn ?? ((msg, details) => {
    // eslint-disable-next-line no-console
    console.warn(msg, details);
  });

  return async (c, next) => {
    const token = extractBearer(c.req.header('authorization') ?? c.req.header('Authorization'));
    if (!token) {
      return c.json({ code: 'AUTH_REQUIRED', message: 'Authorization header is required.' }, 401);
    }

    // Path A — loopscale_live_* shape: route to ApiKeyAuthVerifier.
    if (token.startsWith(LOOPSCALE_LIVE_PREFIX)) {
      if (LOOPSCALE_LIVE_SHAPE.test(token)) {
        if (opts.apiKey && (await opts.apiKey.verify(token))) {
          await next();
          return;
        }
        return c.json({ code: 'INVALID_TOKEN', message: 'API key not recognized.' }, 401);
      }
      // EC-1: prefix collision but shape mismatch — log + fall through to OIDC
      logWarn('prefix_collision_detected', {
        tokenPrefix: token.slice(0, 10),
        reason: 'loopscale_live_ prefix but shape regex mismatch; falling through to OIDC verifier',
      });
      // Fall through below.
    }

    // Path B — OIDC introspection.
    if (opts.oidc && (await opts.oidc.verify(token))) {
      await next();
      return;
    }
    return c.json({ code: 'INVALID_TOKEN', message: 'Token not recognized.' }, 401);
  };
}
