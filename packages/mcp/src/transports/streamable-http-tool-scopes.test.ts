/**
 * #213: behind the OAuth gate, a token sees only the tools its scopes grant, and a call to any
 * other tool is refused before it reaches a handler. The verifier is a table, as in
 * `streamable-http-oauth.test.ts`; the token rules live in `auth/oauth-resource-server.test.ts`.
 */
import { request } from 'node:http';

import { describe, expect, it } from 'vitest';

import type { AccessTokenVerifier } from '../auth/oauth-resource-server.js';
import { loadResourceServerConfig } from '../auth/oauth-resource-server.js';
import { McpServer } from '../server.js';

import { connectStreamableHttp } from './streamable-http.js';

const SCOPES: Record<string, readonly string[]> = {
  'tok-read': ['memory:read'],
  'tok-all': ['memory:read', 'memory:write', 'memory:delete'],
  'tok-none': ['openid'],
};

const verifier: AccessTokenVerifier = {
  verify: (token) => {
    const scopes = SCOPES[token];
    return Promise.resolve(
      scopes === undefined
        ? { ok: false, kind: 'invalid', reason: 'unknown test token' }
        : { ok: true, principal: { tenantId: 'tn-A', subject: 'alice', scopes } },
    );
  },
};

const oauth = {
  config: loadResourceServerConfig({
    LOOPMCP_RESOURCE: 'https://app.test.example/mcp/memory',
    LOOPSCALE_OAUTH_ISSUER: 'https://auth.test.example/',
  }),
  verifier,
  logWarn: (): void => undefined,
};

interface Reply {
  readonly sessionId: string | undefined;
  readonly message: { result?: Record<string, unknown>; error?: { code: number; message: string } };
}

/** Posts one JSON-RPC message and reads the one reply, sent as JSON or as one SSE event. */
function post(port: number, body: unknown, headers: Record<string, string>): Promise<Reply> {
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path: '/',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2025-06-18',
          'content-length': Buffer.byteLength(payload),
          ...headers,
        },
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => { text += chunk; });
        res.on('end', () => {
          const raw = res.headers['mcp-session-id'];
          const data = text.split('\n').find((line) => line.startsWith('data: '));
          const json = data !== undefined ? data.slice('data: '.length) : text;
          try {
            // A notification is answered with 202 and no body.
            resolve({ sessionId: Array.isArray(raw) ? raw[0] : raw, message: json === '' ? {} : (JSON.parse(json) as Reply['message']) });
          } catch (err) {
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        });
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
};

async function withSession<T>(token: string, fn: (call: (body: unknown) => Promise<Reply>) => Promise<T>): Promise<T> {
  const handle = await connectStreamableHttp(() => new McpServer({ name: 'loopmem', version: 'test' }), {
    port: 0,
    host: '127.0.0.1',
    oauth,
  });
  try {
    const auth = { authorization: `Bearer ${token}` };
    const init = await post(handle.port, INITIALIZE, auth);
    const session = { ...auth, 'mcp-session-id': init.sessionId! };
    await post(handle.port, { jsonrpc: '2.0', method: 'notifications/initialized' }, session);
    return await fn((body) => post(handle.port, body, session));
  } finally {
    await handle.close();
  }
}

const listedNames = (reply: Reply): string[] =>
  ((reply.message.result?.['tools'] ?? []) as { name: string }[]).map((t) => t.name);

describe('tool access by token scope', () => {
  it('lists only the reading tools to a memory:read token', async () => {
    const names = await withSession('tok-read', (call) => call({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }));

    expect(listedNames(names)).toEqual([
      'recall', 'episodes', 'search_messages', 'explain_recall', 'get_memory', 'list_entities',
    ]);
  });

  it('lists every tool to a token holding the three memory scopes', async () => {
    const reply = await withSession('tok-all', (call) => call({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }));

    expect(listedNames(reply)).toHaveLength(14);
  });

  it('lists no tool to a token without a memory scope', async () => {
    const reply = await withSession('tok-none', (call) => call({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }));

    expect(listedNames(reply)).toEqual([]);
  });

  it('refuses a call to a tool the token does not grant, naming the scope it needs', async () => {
    const reply = await withSession('tok-read', (call) =>
      call({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'forget', arguments: { id: 'm-1' } } }),
    );

    expect(reply.message.error?.message).toContain('memory:delete');
    expect(reply.message.result).toBeUndefined();
  });

  it('lets a call to a granted tool through to the server', async () => {
    // No memory backend is configured here, so the call reaches the server and gets its answer.
    const reply = await withSession('tok-read', (call) =>
      call({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'recall', arguments: { query: 'x' } } }),
    );

    expect(reply.message.error).toBeUndefined();
    expect(JSON.stringify(reply.message.result)).toContain('Memory backend not configured');
  });
});
