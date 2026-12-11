/**
 * T1.6 RED — Domain-error → HTTP envelope mapping.
 *
 * Pure-function `mapDomainErrorToResponse(err: unknown)` translates any
 * thrown error into a `{ status, body: { code, message, field? } }` shape.
 * Wired into `app.onError` via a thin Hono adapter (T1.6 GREEN).
 *
 * EC-23 absorption: pg-shaped errors (`code` + `severity` string fields)
 * fall to the default 500 branch — raw `err.message` (e.g. `relation
 * memories does not exist`) is NEVER echoed in the response body.
 *
 * EC-24 absorption: `Bearer <token>` substrings inside `err.message` are
 * redacted via `/bearer\s+\S+/gi` BEFORE the error reaches console.error
 * (so audit logs never carry leaked credentials).
 *
 * @see Plan loopmem-standalone-p0 § T1.6 + EC-23 + EC-24
 */
import {
  ContentTooLargeError,
  InvalidScope,
  MemoryNotFound,
} from 'loopmem/contract';
import type { Memory } from 'loopmem/contract';
import { createJsonLogger, getLogger, setLogger } from 'loopmem';
import { describe, expect, test } from 'vitest';

import { mapDomainErrorToResponse, ProviderCredentialRejected } from '../errors.js';
import { createServer } from '../index.js';

describe('T1.6 — mapDomainErrorToResponse', () => {
  test('19. InvalidScope error returns 422 with code: INVALID_SCOPE', () => {
    const { status, body } = mapDomainErrorToResponse(new InvalidScope('userId required'));
    expect(status).toBe(422);
    expect(body.code).toBe('INVALID_SCOPE');
    expect(typeof body.message).toBe('string');
  });

  test('20. MemoryNotFound error returns 404 with code: MEMORY_NOT_FOUND', () => {
    const { status, body } = mapDomainErrorToResponse(new MemoryNotFound('mem_abc'));
    expect(status).toBe(404);
    expect(body.code).toBe('MEMORY_NOT_FOUND');
  });

  test('21. Unknown error returns 500 without stack trace or raw message in body', () => {
    const raw = new Error('boom\n  at Object.<anonymous> (foo.ts:1:1)');
    const { status, body } = mapDomainErrorToResponse(raw);
    expect(status).toBe(500);
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(body.message).not.toContain('boom');
    expect(body.message).not.toContain('at Object');
    expect(body).not.toHaveProperty('stack');
  });

  test('22. pg-shaped error message NOT echoed in response body (EC-23)', () => {
    // Duck-typed pg native error — DO NOT import `pg` (ADR D11 boundary).
    const pgError = Object.assign(new Error('relation memories does not exist'), {
      code: '42P01',
      severity: 'ERROR',
    });
    const { status, body } = mapDomainErrorToResponse(pgError);
    expect(status).toBe(500);
    expect(body.message).not.toContain('relation memories does not exist');
    expect(body.code).toBe('INTERNAL_ERROR');
  });

  test('23. Error envelope shape: { code, message, field? } across all mapped errors', () => {
    const samples = [
      mapDomainErrorToResponse(new InvalidScope('x')),
      mapDomainErrorToResponse(new MemoryNotFound('m')),
      mapDomainErrorToResponse(new ContentTooLargeError(8_000, 10_000)),
      mapDomainErrorToResponse(new Error('?')),
    ];
    for (const { body } of samples) {
      expect(typeof body.code).toBe('string');
      expect(typeof body.message).toBe('string');
      // field is optional — when present, MUST be string
      if (body.field !== undefined) {
        expect(typeof body.field).toBe('string');
      }
    }
  });

  test('24. Bearer token in error.message is redacted before logging (EC-24)', () => {
    const original = getLogger();
    const lines: string[] = [];
    setLogger(createJsonLogger({ write: (line) => lines.push(line) }));
    try {
      mapDomainErrorToResponse(new Error('upstream failed for Bearer sk-secret-abc123'));
      expect(lines).toHaveLength(1);
      const joined = lines.join(' ');
      expect(joined).not.toContain('sk-secret-abc123');
      expect(joined).toMatch(/bearer\s+\[REDACTED\]/i);
    } finally {
      setLogger(original);
    }
  });
});

describe('ProviderCredentialRejected', () => {
  test('maps to 503 PROVIDER_CREDENTIAL_REJECTED with a message that names the status and no key', () => {
    const { status, body } = mapDomainErrorToResponse(new ProviderCredentialRejected(403));
    expect(status).toBe(503);
    expect(body.code).toBe('PROVIDER_CREDENTIAL_REJECTED');
    expect(body.message).toContain('HTTP 403');
    expect(body.message).not.toMatch(/sk-/);
  });
});

describe('a model provider that rejects the credential during a request (#367)', () => {
  // Shaped like the openai SDK's AuthenticationError and PermissionDeniedError: an Error whose
  // `status` is the provider's HTTP status and whose message can echo the key.
  function providerError(status: number): Error {
    return Object.assign(new Error(`${String(status)} Incorrect API key provided: sk-fake-1234`), {
      status,
      headers: {},
    });
  }

  test.each([401, 403] as const)('a provider %i maps to 503 PROVIDER_CREDENTIAL_REJECTED without the key', (status) => {
    const mapped = mapDomainErrorToResponse(providerError(status));
    expect(mapped.status).toBe(503);
    expect(mapped.body.code).toBe('PROVIDER_CREDENTIAL_REJECTED');
    expect(mapped.body.message).toContain(`HTTP ${String(status)}`);
    expect(JSON.stringify(mapped.body)).not.toContain('sk-');
  });

  test('a rejection wrapped as the cause of another error maps the same way', () => {
    const wrapped = new Error('embed request failed', { cause: providerError(401) });
    expect(mapDomainErrorToResponse(wrapped).body.code).toBe('PROVIDER_CREDENTIAL_REJECTED');
  });

  test('other provider statuses keep their current mapping', () => {
    expect(mapDomainErrorToResponse(providerError(400)).status).toBe(500);
    expect(mapDomainErrorToResponse(providerError(429)).status).toBe(500);
  });

  test('POST /v1/reflect answers 503 PROVIDER_CREDENTIAL_REJECTED when the LLM rejects the key', async () => {
    const scoped = { reflect: () => Promise.reject(providerError(401)) };
    const tier = () => scoped;
    const memory = {
      withWorkspace: () => ({ user: tier, session: tier, agent: tier }),
      user: tier,
      session: tier,
      agent: tier,
    } as unknown as Memory;
    const res = await createServer({ memory }).fetch(
      new Request('http://localhost/v1/reflect', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ agentId: 'a1' }),
      }),
    );
    expect(res.status).toBe(503);
    const body = (await res.json()) as { code: string; message: string };
    expect(body.code).toBe('PROVIDER_CREDENTIAL_REJECTED');
    expect(body.message).not.toContain('sk-');
  });

  test('the server log names the status and never the provider message', () => {
    const lines: string[] = [];
    const original = getLogger();
    setLogger(createJsonLogger({ write: (line: string) => lines.push(line) }));
    try {
      mapDomainErrorToResponse(providerError(401));
    } finally {
      setLogger(original);
    }
    const joined = lines.join('\n');
    expect(joined).toContain('401');
    expect(joined).not.toContain('sk-');
  });
});
