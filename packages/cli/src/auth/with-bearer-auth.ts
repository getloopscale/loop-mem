/**
 * withBearerAuth — wraps a node:http handler with the same dual-validation
 * Bearer gate shipped by `src/server/auth/dual-validation.ts` (T3.1, Hono
 * surface) — REUSING the prefix-routing decision logic verbatim. The MCP
 * streamable-HTTP transport is raw `node:http`, NOT Hono, so we cannot
 * compose the Hono middleware directly; this wrapper is the node:http
 * adapter that preserves the SAME contract.
 *
 * Auth decision tree (identical to dual-validation.ts):
 *
 *   Authorization: Bearer <token>
 *     ├─ if token matches /^loopscale_live_[A-Za-z0-9_-]{40,}$/  → apiKey verifier
 *     ├─ if loopscale_live_ prefix but shape mismatch (EC-1)     → log warn + fall through to oidc
 *     └─ else (JWT-like / opaque)                            → oidc verifier
 *
 * On failure, emits 401 + RFC 6750 § 3 well-formed `WWW-Authenticate`
 * header (EC-10) including `resource_metadata` per the MCP spec — points
 * MCP clients at the `/.well-known/oauth-protected-resource` endpoint
 * (T4.2) for issuer auto-discovery.
 *
 * @see src/server/auth/dual-validation.ts — the Hono twin (REST surface)
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

import type { AuthVerifier } from 'loopmem/contract';

/** EC-1 — shape regex: prefix + at least 40 base64url chars (loopscale_live_* canonical 43). */
const LOOPSCALE_LIVE_SHAPE = /^loopscale_live_[A-Za-z0-9_-]{40,}$/;
const LOOPSCALE_LIVE_PREFIX = 'loopscale_live_';

/** RFC 9728 default well-known path. Operators MAY override per-deployment. */
const DEFAULT_RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource';
/** Default realm advertised in `WWW-Authenticate`. */
const DEFAULT_REALM = 'loopmcp';

export interface BearerAuthOptions {
  /** Verifier for loopscale_live_* keys (typically ApiKeyAuthVerifier). */
  readonly apiKey?: AuthVerifier;
  /** Verifier for non-loopscale_live_ Bearers (typically OidcAuthVerifier). */
  readonly oidc?: AuthVerifier;
  /** Realm advertised in `WWW-Authenticate` (default "loopmcp"). */
  readonly realm?: string;
  /** Path advertised as `resource_metadata` per RFC 9728. Default `/.well-known/oauth-protected-resource`. */
  readonly resourceMetadataPath?: string;
  /** Injection seam for tests; defaults to console.warn. */
  readonly logWarn?: (msg: string, details: Record<string, unknown>) => void;
}

function extractBearer(headerValue: string | string[] | undefined): string | null {
  const header = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? (match[1] ?? null) : null;
}

type ErrorKind = 'missing_token' | 'invalid_token';

function buildWwwAuthenticate(
  realm: string,
  resourceMetadataPath: string,
  error: ErrorKind,
  description: string,
): string {
  // RFC 6750 § 3 — Bearer scheme + auth-param list. MCP spec adds
  // `resource_metadata` as the RFC 9728 discovery hint for clients.
  return (
    `Bearer realm="${realm}", ` +
    `error="${error}", ` +
    `error_description="${description}", ` +
    `resource_metadata="${resourceMetadataPath}"`
  );
}

function send401(
  res: ServerResponse,
  realm: string,
  resourceMetadataPath: string,
  error: ErrorKind,
  description: string,
): void {
  res.statusCode = 401;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('WWW-Authenticate', buildWwwAuthenticate(realm, resourceMetadataPath, error, description));
  res.end(
    JSON.stringify({
      code: error === 'missing_token' ? 'AUTH_REQUIRED' : 'INVALID_TOKEN',
      message: description,
    }),
  );
}

/**
 * Wrap a node:http request handler so that requests carrying a valid Bearer
 * token (per the prefix-routing rules above) pass through to `delegate`;
 * everything else short-circuits at 401 with a well-formed `WWW-Authenticate`
 * challenge. Idempotent + side-effect free on the request object.
 */
export function withBearerAuth(
  delegate: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>,
  opts: BearerAuthOptions,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const realm = opts.realm ?? DEFAULT_REALM;
  const resourceMetadataPath = opts.resourceMetadataPath ?? DEFAULT_RESOURCE_METADATA_PATH;
  const logWarn =
    opts.logWarn ??
    ((msg, details): void => {
      // eslint-disable-next-line no-console
      console.warn(msg, details);
    });

  return async (req, res) => {
    // B2 absorption (themory-issue-3.md): CORS preflight is unauthenticated
    // by design — gating OPTIONS with Bearer breaks browser-mode clients
    // (Cursor browser, MCP Inspector, future dashboards). Respond 204 with
    // permissive Access-Control-Allow-* headers BEFORE the auth check. CLI
    // clients (Claude Code, Cline) don't issue OPTIONS so this is purely
    // additive — no regression risk on the existing 401 path.
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      // nosemgrep: javascript.express.security.cors-misconfiguration.cors-misconfiguration -- reviewed: unauthenticated preflight; Bearer-token auth (no cookies / no Access-Control-Allow-Credentials), so a reflected Origin cannot enable credentialed cross-origin theft (B2 / themory-issue-3).
      res.setHeader('Access-Control-Allow-Origin', req.headers['origin'] ?? '*');
      res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        req.headers['access-control-request-headers'] ?? 'Authorization, Content-Type, Accept, Mcp-Session-Id',
      );
      res.setHeader('Access-Control-Max-Age', '600');
      res.end();
      return;
    }

    const token = extractBearer(req.headers['authorization']);
    if (!token) {
      send401(res, realm, resourceMetadataPath, 'missing_token', 'Authorization header is required.');
      return;
    }

    // Path A — loopscale_live_* prefix routing
    if (token.startsWith(LOOPSCALE_LIVE_PREFIX)) {
      if (LOOPSCALE_LIVE_SHAPE.test(token)) {
        if (opts.apiKey && (await opts.apiKey.verify(token))) {
          await delegate(req, res);
          return;
        }
        send401(res, realm, resourceMetadataPath, 'invalid_token', 'API key not recognized.');
        return;
      }
      // EC-1: prefix-collision shape mismatch — log + fall through to OIDC.
      logWarn('prefix_collision_detected', {
        tokenPrefix: token.slice(0, 10),
        reason: 'loopscale_live_ prefix but shape regex mismatch; falling through to OIDC verifier',
      });
      // fall-through to Path B
    }

    // Path B — OIDC introspection
    if (opts.oidc && (await opts.oidc.verify(token))) {
      await delegate(req, res);
      return;
    }
    send401(res, realm, resourceMetadataPath, 'invalid_token', 'Token not recognized.');
  };
}
